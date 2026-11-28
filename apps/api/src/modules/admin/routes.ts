import type { FastifyInstance } from "fastify";
import { idParamSchema } from "../../lib/validation";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requirePrincipal } from "../../lib/request";
import {
  activateOrganization,
  getPlatformStats,
  listOrganizations,
  suspendOrganization,
} from "./service";
import { listOrganizationsQuerySchema } from "./schemas";

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/stats",
    {
      preHandler: [app.authenticate, app.requireSuperAdmin()],
      schema: { tags: ["Admin"], summary: "Get platform-wide statistics" },
    },
    async (_request, reply) => {
      const stats = await getPlatformStats(app);
      return sendSuccess(reply, stats);
    },
  );

  app.get(
    "/organizations",
    {
      preHandler: [app.authenticate, app.requireSuperAdmin()],
      schema: { tags: ["Admin"], summary: "List every organization on the platform" },
    },
    async (request, reply) => {
      const query = listOrganizationsQuerySchema.parse(request.query);
      const result = await listOrganizations(app, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.post(
    "/organizations/:id/suspend",
    {
      preHandler: [app.authenticate, app.requireSuperAdmin()],
      schema: { tags: ["Admin"], summary: "Suspend an organization" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { id } = idParamSchema.parse(request.params);
      const organization = await suspendOrganization(
        app,
        id,
        principal.userId,
        requestMetadata(request),
      );
      return sendSuccess(reply, organization, { message: "Organization suspended" });
    },
  );

  app.post(
    "/organizations/:id/activate",
    {
      preHandler: [app.authenticate, app.requireSuperAdmin()],
      schema: { tags: ["Admin"], summary: "Reactivate an organization" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { id } = idParamSchema.parse(request.params);
      const organization = await activateOrganization(
        app,
        id,
        principal.userId,
        requestMetadata(request),
      );
      return sendSuccess(reply, organization, { message: "Organization activated" });
    },
  );
}
