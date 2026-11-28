import {
  AUDIT_ACTIONS,
  ConflictError,
  NotFoundError,
  buildPaginationMeta,
  toSkipTake,
  urlSafeSlug,
} from "@backendos/shared";
import type { Prisma } from "@backendos/database";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import { getSystemRole } from "../../lib/rbac";

export async function createOrganization(
  app: FastifyInstance,
  userId: string,
  input: { name: string; slug?: string },
  meta: RequestMetadata,
): Promise<unknown> {
  const slug = input.slug ?? `${urlSafeSlug(input.name) || "org"}-${Math.random().toString(36).slice(2, 6)}`;
  const existing = await app.prisma.organization.findUnique({ where: { slug } });
  if (existing) throw new ConflictError("An organization with this slug already exists");

  const adminRole = await getSystemRole(app.prisma, "admin");
  if (!adminRole) throw new Error("System roles are not initialised");

  const organization = await app.prisma.$transaction(async (tx) => {
    const created = await tx.organization.create({
      data: { name: input.name, slug },
    });
    await tx.membership.create({
      data: { userId, organizationId: created.id, roleId: adminRole.id },
    });
    return created;
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ORG_CREATED,
    resource: "organization",
    resourceId: organization.id,
    actorUserId: userId,
    organizationId: organization.id,
    request: meta,
  });

  return organization;
}

export async function listOrganizations(app: FastifyInstance, userId: string): Promise<unknown[]> {
  const memberships = await app.prisma.membership.findMany({
    where: { userId, status: "ACTIVE", organization: { deletedAt: null } },
    include: {
      organization: true,
      role: { select: { slug: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return memberships.map((membership) => ({
    ...membership.organization,
    role: membership.role,
    membershipId: membership.id,
    joinedAt: membership.createdAt,
  }));
}

export async function getOrganization(app: FastifyInstance, organizationId: string): Promise<unknown> {
  const organization = await app.prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    include: { _count: { select: { memberships: true, payments: true, webhooks: true } } },
  });
  if (!organization) throw new NotFoundError("Organization");
  return organization;
}

export async function updateOrganization(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: { name?: string; planTier?: string; metadata?: Record<string, unknown> },
  meta: RequestMetadata,
): Promise<unknown> {
  const organization = await app.prisma.organization.update({
    where: { id: organizationId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.planTier !== undefined ? { planTier: input.planTier } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata as never } : {}),
    },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ORG_UPDATED,
    resource: "organization",
    resourceId: organizationId,
    actorUserId,
    organizationId,
    metadata: { fields: Object.keys(input) },
    request: meta,
  });

  return organization;
}

async function resolveRole(app: FastifyInstance, organizationId: string, slug: string) {
  const role = await app.prisma.role.findFirst({
    where: { slug, OR: [{ organizationId }, { organizationId: null }] },
  });
  if (!role) throw new NotFoundError("Role");
  return role;
}

export async function listMembers(
  app: FastifyInstance,
  organizationId: string,
  query: { page: number; limit: number; search?: string },
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const { skip, take } = toSkipTake(query);
  const where = {
    organizationId,
    ...(query.search
      ? {
          user: {
            OR: [
              { email: { contains: query.search, mode: "insensitive" as const } },
              { firstName: { contains: query.search, mode: "insensitive" as const } },
              { lastName: { contains: query.search, mode: "insensitive" as const } },
            ],
          },
        }
      : {}),
  };

  const [total, members] = await Promise.all([
    app.prisma.membership.count({ where }),
    app.prisma.membership.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: "asc" },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            displayName: true,
            avatarUrl: true,
            status: true,
            lastLoginAt: true,
          },
        },
        role: { select: { id: true, slug: true, name: true } },
      },
    }),
  ]);

  return {
    items: members.map((member) => ({
      id: member.id,
      status: member.status,
      joinedAt: member.createdAt,
      user: member.user,
      role: member.role,
    })),
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

export async function addMember(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: { email: string; roleSlug: string },
  meta: RequestMetadata,
): Promise<unknown> {
  const user = await app.prisma.user.findUnique({ where: { email: input.email } });
  if (!user || user.deletedAt) throw new NotFoundError("Account with this email");

  const role = await resolveRole(app, organizationId, input.roleSlug);

  const existing = await app.prisma.membership.findUnique({
    where: { userId_organizationId: { userId: user.id, organizationId } },
  });
  if (existing) throw new ConflictError("This user is already a member of the organization");

  const membership = await app.prisma.membership.create({
    data: { userId: user.id, organizationId, roleId: role.id },
    include: {
      user: { select: { id: true, email: true, displayName: true } },
      role: { select: { id: true, slug: true, name: true } },
    },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ORG_MEMBER_ADDED,
    resource: "membership",
    resourceId: membership.id,
    actorUserId,
    organizationId,
    metadata: { memberUserId: user.id, roleSlug: role.slug },
    request: meta,
  });

  return membership;
}

export async function updateMember(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  memberUserId: string,
  input: { roleSlug: string; status?: "ACTIVE" | "INVITED" | "SUSPENDED" },
  meta: RequestMetadata,
): Promise<unknown> {
  const membership = await app.prisma.membership.findUnique({
    where: { userId_organizationId: { userId: memberUserId, organizationId } },
    include: { role: true },
  });
  if (!membership) throw new NotFoundError("Membership");

  const role = await resolveRole(app, organizationId, input.roleSlug);

  // Guard against removing the last administrator.
  if (membership.role.slug === "admin" && role.slug !== "admin") {
    const admins = await app.prisma.membership.count({
      where: { organizationId, status: "ACTIVE", role: { slug: "admin" } },
    });
    if (admins <= 1) throw new ConflictError("The organization must keep at least one admin");
  }

  const updated = await app.prisma.membership.update({
    where: { id: membership.id },
    data: {
      roleId: role.id,
      ...(input.status ? { status: input.status } : {}),
    },
    include: { role: { select: { slug: true, name: true } } },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ORG_MEMBER_ADDED,
    resource: "membership",
    resourceId: updated.id,
    actorUserId,
    organizationId,
    metadata: { roleSlug: role.slug, status: updated.status },
    request: meta,
  });

  return updated;
}

export async function removeMember(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  memberUserId: string,
  meta: RequestMetadata,
) {
  const membership = await app.prisma.membership.findUnique({
    where: { userId_organizationId: { userId: memberUserId, organizationId } },
    include: { role: true },
  });
  if (!membership) throw new NotFoundError("Membership");

  if (membership.role.slug === "admin") {
    const admins = await app.prisma.membership.count({
      where: { organizationId, status: "ACTIVE", role: { slug: "admin" } },
    });
    if (admins <= 1) throw new ConflictError("The organization must keep at least one admin");
  }

  await app.prisma.membership.delete({ where: { id: membership.id } });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ORG_MEMBER_REMOVED,
    resource: "membership",
    resourceId: membership.id,
    actorUserId,
    organizationId,
    metadata: { memberUserId },
    request: meta,
  });

  return { removed: true };
}

export async function resolveOrganizationAccess(
  app: FastifyInstance,
  userId: string,
  organizationId: string,
): Promise<Prisma.MembershipGetPayload<{ include: { role: { include: { permissions: { include: { permission: true } } } } } }>> {
  const membership = await app.prisma.membership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });
  if (!membership || membership.status !== "ACTIVE") {
    throw new NotFoundError("Organization membership");
  }
  return membership;
}

export { resolveRole };
