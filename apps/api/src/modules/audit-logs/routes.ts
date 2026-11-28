import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { idParamSchema } from "../../lib/validation";
import { sendSuccess } from "../../lib/http";
import { getAuditLog, listAuditLogs, resolveAuditScope } from "./service";
import { listAuditLogsQuerySchema } from "./schemas";

export async function auditLogRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.AUDIT_READ)],
      schema: { tags: ["Audit Logs"], summary: "List audit log entries" },
    },
    async (request, reply) => {
      const query = listAuditLogsQuerySchema.parse(request.query);
      const scope = resolveAuditScope(request, query.organizationId);
      const result = await listAuditLogs(app, scope, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.AUDIT_READ)],
      schema: { tags: ["Audit Logs"], summary: "Get an audit log entry" },
    },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const scope = resolveAuditScope(request, undefined);
      const entry = await getAuditLog(app, scope, id);
      return sendSuccess(reply, entry);
    },
  );
}
