import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { idParamSchema } from "../../lib/validation";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import { createUser, deleteUser, getUser, listUsers, updateUser } from "./service";
import {
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
} from "./schemas";

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.USER_READ)],
      schema: { tags: ["Users"], summary: "List users in the active organization" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listUsersQuerySchema.parse(request.query);
      const result = await listUsers(app, organizationId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.USER_READ)],
      schema: { tags: ["Users"], summary: "Get a user by id" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const user = await getUser(app, organizationId, id);
      return sendSuccess(reply, user);
    },
  );

  app.post(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.USER_CREATE)],
      schema: { tags: ["Users"], summary: "Create a user inside the organization" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = createUserSchema.parse(request.body);
      const user = await createUser(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, user, { status: 201, message: "User created" });
    },
  );

  app.patch(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.USER_UPDATE)],
      schema: { tags: ["Users"], summary: "Update a user" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const input = updateUserSchema.parse(request.body);
      const user = await updateUser(
        app,
        organizationId,
        principal.userId,
        id,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, user, { message: "User updated" });
    },
  );

  app.delete(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.USER_DELETE)],
      schema: { tags: ["Users"], summary: "Soft-delete a user" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const result = await deleteUser(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "User deleted" });
    },
  );
}
