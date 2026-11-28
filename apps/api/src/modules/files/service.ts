import { FileVisibility } from "@backendos/database";
import { createStorageDriver } from "@backendos/providers";
import type { StorageDriver } from "@backendos/providers";
import {
  AUDIT_ACTIONS,
  BadRequestError,
  JOB_NAMES,
  NotFoundError,
  QUEUES,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import type { ListFilesQuery, PresignUploadInput } from "./schemas";

const drivers = new WeakMap<FastifyInstance, StorageDriver>();

function driverFor(app: FastifyInstance): StorageDriver {
  const cached = drivers.get(app);
  if (cached) return cached;
  const driver = createStorageDriver(app.config);
  drivers.set(app, driver);
  return driver;
}

export interface UploadedFile {
  filename: string;
  mimetype: string;
  toBuffer(): Promise<Buffer>;
}

/** Tenant id is always part of the key: one bucket, no cross-tenant overlap. */
function objectKey(organizationId: string, filename: string): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "file";
  return `${organizationId}/${Date.now()}-${Math.random().toString(36).slice(2, 12)}-${safe}`;
}

function visibilityOf(value: "PUBLIC" | "PRIVATE"): FileVisibility {
  return value === "PUBLIC" ? FileVisibility.PUBLIC : FileVisibility.PRIVATE;
}

export async function uploadFile(
  app: FastifyInstance,
  organizationId: string,
  userId: string,
  file: UploadedFile,
  visibility: "PUBLIC" | "PRIVATE",
  meta: RequestMetadata,
): Promise<unknown> {
  const body = await file.toBuffer();
  if (body.length === 0) throw new BadRequestError("Uploaded file is empty");
  if (body.length > app.config.storage.maxFileBytes) {
    throw new BadRequestError("Uploaded file exceeds the configured size limit");
  }

  const driver = driverFor(app);
  const key = objectKey(organizationId, file.filename);
  const stored = await driver.put({
    key,
    body,
    contentType: file.mimetype,
    size: body.length,
    visibility,
    metadata: { organizationId, uploadedBy: userId },
  });

  const record = await app.prisma.fileObject.create({
    data: {
      organizationId,
      userId,
      bucket: stored.bucket,
      key: stored.key,
      filename: file.filename,
      mimeType: stored.contentType,
      size: stored.size,
      visibility: visibilityOf(visibility),
      checksum: stored.checksum ?? null,
    },
    select: { id: true, filename: true, mimeType: true, size: true, visibility: true, key: true },
  });

  await app.queues.enqueue(QUEUES.FILES, JOB_NAMES.PROCESS_FILE, {
    fileId: record.id,
    action: "scan",
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.FILE_UPLOADED,
    resource: "file",
    resourceId: record.id,
    actorUserId: userId,
    organizationId,
    metadata: { filename: record.filename, size: record.size },
    request: meta,
  });

  return { ...record, url: driver.publicUrl(record.key) };
}

/** Creates the record first, then returns a time-limited upload URL for it. */
export async function presignUpload(
  app: FastifyInstance,
  organizationId: string,
  userId: string,
  input: PresignUploadInput,
): Promise<unknown> {
  if (input.size > app.config.storage.maxFileBytes) {
    throw new BadRequestError("Requested upload exceeds the configured size limit");
  }

  const driver = driverFor(app);
  const key = objectKey(organizationId, input.filename);
  const record = await app.prisma.fileObject.create({
    data: {
      organizationId,
      userId,
      bucket: driver.bucket,
      key,
      filename: input.filename,
      mimeType: input.mimeType,
      size: input.size,
      visibility: visibilityOf(input.visibility),
    },
    select: { id: true, key: true, filename: true },
  });

  const url = await driver.presignPut(key, 900, input.mimeType);
  return { fileId: record.id, key: record.key, filename: record.filename, url, expiresInSeconds: 900 };
}

export async function listFiles(
  app: FastifyInstance,
  organizationId: string,
  query: ListFilesQuery,
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where = {
    organizationId,
    deletedAt: null,
    ...(query.visibility ? { visibility: query.visibility as FileVisibility } : {}),
    ...(query.mimeType ? { mimeType: query.mimeType } : {}),
    ...(query.search
      ? { filename: { contains: query.search, mode: "insensitive" as const } }
      : {}),
  };
  const { skip, take } = toSkipTake(query);
  const [total, files] = await Promise.all([
    app.prisma.fileObject.count({ where }),
    app.prisma.fileObject.findMany({ where, skip, take, orderBy: { createdAt: "desc" } }),
  ]);
  return { items: files, pagination: buildPaginationMeta(total, query.page, query.limit) };
}

async function scopedFile(app: FastifyInstance, organizationId: string, id: string) {
  const file = await app.prisma.fileObject.findFirst({
    where: { id, organizationId, deletedAt: null },
  });
  if (!file) throw new NotFoundError("File");
  return file;
}

export async function getFile(
  app: FastifyInstance,
  organizationId: string,
  id: string,
): Promise<unknown> {
  return scopedFile(app, organizationId, id);
}

export async function getDownloadUrl(
  app: FastifyInstance,
  organizationId: string,
  id: string,
): Promise<{ url: string; expiresInSeconds: number }> {
  const file = await scopedFile(app, organizationId, id);
  const driver = driverFor(app);
  const publicUrl = file.visibility === FileVisibility.PUBLIC ? driver.publicUrl(file.key) : undefined;
  if (publicUrl) return { url: publicUrl, expiresInSeconds: 0 };
  return { url: await driver.presignGet(file.key, 900), expiresInSeconds: 900 };
}

export async function deleteFile(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  id: string,
  meta: RequestMetadata,
): Promise<{ deleted: boolean }> {
  const file = await scopedFile(app, organizationId, id);
  await app.queues.enqueue(QUEUES.FILES, JOB_NAMES.PROCESS_FILE, {
    fileId: file.id,
    action: "cleanup",
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.FILE_DELETED,
    resource: "file",
    resourceId: file.id,
    actorUserId,
    organizationId,
    metadata: { filename: file.filename },
    request: meta,
  });

  return { deleted: true };
}
