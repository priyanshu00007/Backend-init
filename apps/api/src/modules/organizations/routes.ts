import { PERMISSIONS, buildPaginationMeta, paginationQuerySchema } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import { signAccessToken } from "../../lib/tokens";
import { idParamSchema, uuidSchema } from "../../lib/validation";
import {
  addMember,
  createOrganization,
  getOrganization,
  listMembers,
  listOrganizations,
  removeMember,
  resolveOrganizationAccess,
  updateMember,
  updateOrganization,
} from "./service";
import {
  addMemberSchema,
  createOrganizationSchema,
  switchOrganizationSchema,
  updateMemberSchema,
  updateOrganizationSchema,
} from "./schemas";

const memberParamSchema = z.object({ userId: uuidSchema });
const listMembersQuerySchema = paginationQuerySchema;

export async function organizationRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    { preHandler: app.authenticate, schema: { tags: ["Organizations"], summary: "List my organizations" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizations = await listOrganizations(app, principal.userId);
      return sendSuccess(reply, { items: organizations });
    },
  );

  app.post(
    "/",
    { preHandler: app.authenticate, schema: { tags: ["Organizations"], summary: "Create an organization" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const input = createOrganizationSchema.parse(request.body);
      const organization = await createOrganization(
        app,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, organization, { status: 201, message: "Organization created" });
    },
  );

  app.get(
    "/current",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_READ)],
      schema: { tags: ["Organizations"], summary: "Get the active organization" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const organization = await getOrganization(app, organizationId);
      return sendSuccess(reply, organization);
    },
  );

  app.patch(
    "/current",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_UPDATE)],
      schema: { tags: ["Organizations"], summary: "Update the active organization" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = updateOrganizationSchema.parse(request.body);
      const organization = await updateOrganization(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, organization, { message: "Organization updated" });
    },
  );

  app.get(
    "/members",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_READ)],
      schema: { tags: ["Organizations"], summary: "List organization members" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listMembersQuerySchema.parse(request.query);
      const result = await listMembers(app, organizationId, query);
      return sendSuccess(
        reply,
        { items: result.items },
        { meta: { requestId: request.id, pagination: result.pagination } },
      );
    },
  );

  app.post(
    "/members",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_MEMBER_INVITE)],
      schema: { tags: ["Organizations"], summary: "Add an existing account to the organization" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = addMemberSchema.parse(request.body);
      const membership = await addMember(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, membership, { status: 201, message: "Member added" });
    },
  );

  app.patch(
    "/members/:userId",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_MEMBER_UPDATE)],
      schema: { tags: ["Organizations"], summary: "Change a member's role or status" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { userId } = memberParamSchema.parse(request.params);
      const input = updateMemberSchema.parse(request.body);
      const membership = await updateMember(
        app,
        organizationId,
        principal.userId,
        userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, membership, { message: "Member updated" });
    },
  );

  app.delete(
    "/members/:userId",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_MEMBER_REMOVE)],
      schema: { tags: ["Organizations"], summary: "Remove a member from the organization" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { userId } = memberParamSchema.parse(request.params);
      const result = await removeMember(
        app,
        organizationId,
        principal.userId,
        userId,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "Member removed" });
    },
  );

  app.post(
    "/switch",
    { preHandler: app.authenticate, schema: { tags: ["Organizations"], summary: "Switch the active organization" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { organizationId } = switchOrganizationSchema.parse(request.body);

      const membership = await resolveOrganizationAccess(app, principal.userId, organizationId);
      if (!principal.sessionId) {
        return sendSuccess(reply, { error: "api_key_sessions_are_fixed" }, { status: 400 });
      }

      const permissions = membership.role.permissions.map((rp) => rp.permission.key);
      const accessToken = signAccessToken(app.config.auth, {
        userId: principal.userId,
        email: principal.email,
        isSuperAdmin: principal.isSuperAdmin,
        sessionId: principal.sessionId,
        organizationId,
        roleSlug: membership.role.slug,
        permissions,
      });

      return sendSuccess(reply, {
        accessToken,
        tokenType: "Bearer",
        expiresIn: app.config.auth.accessTokenTtlSeconds,
        organizationId,
        roleSlug: membership.role.slug,
        permissions,
      });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ORG_READ)],
      schema: { tags: ["Organizations"], summary: "Get an organization by id" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { id } = idParamSchema.parse(request.params);
      await resolveOrganizationAccess(app, principal.userId, id);
      const organization = await getOrganization(app, id);
      return sendSuccess(reply, organization);
    },
  );

  void buildPaginationMeta;
}
