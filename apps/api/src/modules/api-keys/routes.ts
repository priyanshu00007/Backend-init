import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import { apiKeyIdSchema, createApiKeySchema } from "./schemas";
import { createApiKey, listApiKeys, revokeApiKey } from "./service";

export async function apiKeyRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.API_KEY_READ)],
      schema: { tags: ["API Keys"], summary: "List API keys of the organization" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const keys = await listApiKeys(app, organizationId);
      return sendSuccess(reply, { items: keys });
    },
  );

  app.post(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.API_KEY_MANAGE)],
      schema: { tags: ["API Keys"], summary: "Create an API key (secret shown once)" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = createApiKeySchema.parse(request.body);
      const key = await createApiKey(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, key, {
        status: 201,
        message: "API key created — store the key now, it is not shown again",
      });
    },
  );

  app.delete(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.API_KEY_MANAGE)],
      schema: { tags: ["API Keys"], summary: "Revoke an API key" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = apiKeyIdSchema.parse(request.params);
      const result = await revokeApiKey(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "API key revoked" });
    },
  );
}
