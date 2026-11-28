import { BadRequestError, PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import { idParamSchema } from "../../lib/validation";
import {
  listFilesQuerySchema,
  presignUploadSchema,
  uploadQuerySchema,
} from "./schemas";
import {
  deleteFile,
  getDownloadUrl,
  getFile,
  listFiles,
  presignUpload,
  uploadFile,
  type UploadedFile,
} from "./service";

export async function fileRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/upload",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.FILE_UPLOAD)],
      schema: { tags: ["Files"], summary: "Upload a file (multipart/form-data)" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { visibility } = uploadQuerySchema.parse(request.query);
      const file = await request.file();
      if (!file) throw new BadRequestError("A file part is required");
      const uploaded = await uploadFile(
        app,
        organizationId,
        principal.userId,
        {
          filename: file.filename,
          mimetype: file.mimetype,
          toBuffer: () => file.toBuffer(),
        } as UploadedFile,
        visibility,
        requestMetadata(request),
      );
      return sendSuccess(reply, uploaded, { status: 201, message: "File uploaded" });
    },
  );

  app.post(
    "/presign",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.FILE_UPLOAD)],
      schema: { tags: ["Files"], summary: "Create a presigned upload URL" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = presignUploadSchema.parse(request.body);
      const result = await presignUpload(app, organizationId, principal.userId, input);
      return sendSuccess(reply, result, { status: 201, message: "Upload URL created" });
    },
  );

  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.FILE_READ)],
      schema: { tags: ["Files"], summary: "List files" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listFilesQuerySchema.parse(request.query);
      const result = await listFiles(app, organizationId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.FILE_READ)],
      schema: { tags: ["Files"], summary: "Get file metadata" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      return sendSuccess(reply, await getFile(app, organizationId, id));
    },
  );

  app.get(
    "/:id/url",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.FILE_READ)],
      schema: { tags: ["Files"], summary: "Get a download URL for a file" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      return sendSuccess(reply, await getDownloadUrl(app, organizationId, id));
    },
  );

  app.delete(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.FILE_DELETE)],
      schema: { tags: ["Files"], summary: "Delete a file" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const result = await deleteFile(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "File deletion queued" });
    },
  );
}
