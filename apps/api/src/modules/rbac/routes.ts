import { PERMISSIONS, paginationQuerySchema } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import { idParamSchema } from "../../lib/validation";
import { createRole, deleteRole, getRole, listPermissions, listRoles, updateRole } from "./service";
import { createRoleSchema, updateRoleSchema } from "./schemas";

export async function rbacRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/permissions",
    { preHandler: app.authenticate, schema: { tags: ["RBAC"], summary: "List all permission keys" } },
    async (_request, reply) => {
      const permissions = await listPermissions(app);
      return sendSuccess(reply, { items: permissions });
    },
  );

  app.get(
    "/roles",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ROLE_READ)],
      schema: { tags: ["RBAC"], summary: "List roles available to the organization" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = paginationQuerySchema.parse(request.query);
      const result = await listRoles(app, organizationId, query);
      return sendSuccess(
        reply,
        { items: result.items },
        { meta: { requestId: request.id, pagination: result.pagination } },
      );
    },
  );

  app.get(
    "/roles/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ROLE_READ)],
      schema: { tags: ["RBAC"], summary: "Get a role" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const role = await getRole(app, organizationId, id);
      return sendSuccess(reply, role);
    },
  );

  app.post(
    "/roles",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ROLE_MANAGE)],
      schema: { tags: ["RBAC"], summary: "Create a custom role" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = createRoleSchema.parse(request.body);
      const role = await createRole(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, role, { status: 201, message: "Role created" });
    },
  );

  app.patch(
    "/roles/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ROLE_MANAGE)],
      schema: { tags: ["RBAC"], summary: "Update a custom role" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const input = updateRoleSchema.parse(request.body);
      const role = await updateRole(
        app,
        organizationId,
        principal.userId,
        id,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, role, { message: "Role updated" });
    },
  );

  app.delete(
    "/roles/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ROLE_MANAGE)],
      schema: { tags: ["RBAC"], summary: "Delete a custom role" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const result = await deleteRole(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "Role deleted" });
    },
  );
}
