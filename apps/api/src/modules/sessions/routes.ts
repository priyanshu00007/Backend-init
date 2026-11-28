import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requirePrincipal } from "../../lib/request";
import { idParamSchema } from "../../lib/validation";
import { listSessions, revokeOtherSessions, revokeSession } from "./service";

export async function sessionRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    { preHandler: app.authenticate, schema: { tags: ["Sessions"], summary: "List my active sessions" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const sessions = await listSessions(app, principal.userId, principal.sessionId ?? undefined);
      return sendSuccess(reply, { items: sessions });
    },
  );

  app.delete(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.SESSION_REVOKE)],
      schema: { tags: ["Sessions"], summary: "Revoke a session" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { id } = idParamSchema.parse(request.params);
      const target = await app.prisma.session.findUnique({ where: { id } });
      // Users may always revoke their own sessions; admins may revoke within the org.
      const ownsSession = target?.userId === principal.userId;
      if (!ownsSession && !principal.isSuperAdmin) {
        const membership = target
          ? await app.prisma.membership.findUnique({
              where: {
                userId_organizationId: {
                  userId: target.userId,
                  organizationId: principal.organizationId ?? "",
                },
              },
            })
          : null;
        if (!membership) {
          return sendSuccess(reply, { error: "not_allowed" }, { status: 403 });
        }
      }

      const result = await revokeSession(
        app,
        target?.userId ?? principal.userId,
        id,
        principal.userId,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "Session revoked" });
    },
  );

  app.delete(
    "/",
    { preHandler: app.authenticate, schema: { tags: ["Sessions"], summary: "Revoke all other sessions" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const result = await revokeOtherSessions(app, principal.userId, principal.sessionId);
      return sendSuccess(reply, result, { message: "Other sessions revoked" });
    },
  );
}
