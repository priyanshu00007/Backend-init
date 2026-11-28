/**
 * File processing handler.
 *
 * Actions:
 *  - `scan`               verify the stored object and record its checksum
 *  - `cleanup`            delete the object and soft-delete the row
 *  - `generate-thumbnail` unsupported by the storage drivers — recorded as a
 *                         failed result instead of crashing the worker
 */

import { Prisma } from "@backendos/database";
import type { FileObject } from "@backendos/database";
import { createHash } from "node:crypto";
import type { FileProcessingJobData } from "@backendos/shared";
import { UnrecoverableError, type Job } from "bullmq";
import type { WorkerContext } from "../context";

export async function handleFileProcessing(
  job: Job<FileProcessingJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const { fileId, action } = job.data;

  const file = await ctx.prisma.fileObject.findUnique({ where: { id: fileId } });
  if (!file) {
    throw new Error(`File ${fileId} not found`);
  }

  switch (action) {
    case "scan":
      await scanFile(ctx, file);
      return;
    case "cleanup":
      await cleanupFile(ctx, file);
      return;
    case "generate-thumbnail":
      await generateThumbnail(ctx, file);
      return;
    default: {
      const unsupported: string = action;
      throw new UnrecoverableError(`Unsupported file action: ${unsupported}`);
    }
  }
}

async function scanFile(ctx: WorkerContext, file: FileObject): Promise<void> {
  const driver = ctx.storage();
  const exists = await driver.exists(file.key);

  if (!exists) {
    await recordProcessingResult(ctx, file.id, {
      action: "scan",
      status: "FAILED",
      reason: "object is missing in the storage bucket",
    });
    throw new Error(`Stored object "${file.key}" is missing for file ${file.id}`);
  }

  const object = await driver.get(file.key);
  const checksum = checksumOf(object.body);

  await ctx.prisma.fileObject.update({
    where: { id: file.id },
    data: {
      checksum,
      metadata: mergeMetadata(file.metadata, {
        processing: {
          action: "scan",
          status: "OK",
          checksum,
          size: object.size,
          at: new Date().toISOString(),
        },
      }),
    },
  });

  ctx.logger.info({ fileId: file.id, checksum }, "file scanned");
}

async function cleanupFile(ctx: WorkerContext, file: FileObject): Promise<void> {
  if (file.deletedAt) {
    ctx.logger.info({ fileId: file.id }, "file already soft-deleted, skipping");
    return;
  }

  const driver = ctx.storage();
  try {
    await driver.delete(file.key);
  } catch (error) {
    // The object may already be gone — the row still has to be soft-deleted.
    ctx.logger.warn({ err: error, fileId: file.id }, "could not delete the stored object");
  }

  await ctx.prisma.fileObject.update({
    where: { id: file.id },
    data: {
      deletedAt: new Date(),
      metadata: mergeMetadata(file.metadata, {
        processing: {
          action: "cleanup",
          status: "OK",
          at: new Date().toISOString(),
        },
      }),
    },
  });

  ctx.logger.info({ fileId: file.id }, "file cleaned up");
}

async function generateThumbnail(ctx: WorkerContext, file: FileObject): Promise<void> {
  const driver = ctx.storage();
  const reason = `Thumbnail generation is not supported by the "${driver.name}" storage driver`;

  await recordProcessingResult(ctx, file.id, {
    action: "generate-thumbnail",
    status: "FAILED",
    reason,
  });

  // Unrecoverable: retrying can never succeed, but the job and the file row
  // still carry the failed result.
  throw new UnrecoverableError(reason);
}

async function recordProcessingResult(
  ctx: WorkerContext,
  fileId: string,
  result: { action: string; status: "OK" | "FAILED"; reason?: string },
): Promise<void> {
  const file = await ctx.prisma.fileObject.findUnique({
    where: { id: fileId },
    select: { metadata: true },
  });

  await ctx.prisma.fileObject.update({
    where: { id: fileId },
    data: {
      metadata: mergeMetadata(file?.metadata, { processing: { ...result, at: new Date().toISOString() } }),
    },
  });
}

function mergeMetadata(current: unknown, patch: Record<string, unknown>): Prisma.InputJsonValue {
  const base =
    current && typeof current === "object" && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {};
  return JSON.parse(JSON.stringify({ ...base, ...patch })) as Prisma.InputJsonValue;
}

/** SHA-256 checksum of the raw object bytes. */
function checksumOf(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}
