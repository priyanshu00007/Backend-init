import {
  ALL_PERMISSIONS,
  AUDIT_ACTIONS,
  BadRequestError,
  ConflictError,
  NotFoundError,
  buildPaginationMeta,
  toSkipTake,
  urlSafeSlug,
} from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";

export async function listPermissions(app: FastifyInstance) {
  const permissions = await app.prisma.permission.findMany({ orderBy: [{ group: "asc" }, { key: "asc" }] });
  if (permissions.length > 0) return permissions;

  // Fallback for a fresh database before bootstrapping ran.
  return ALL_PERMISSIONS.map((key) => ({
    id: key,
    key,
    group: key.split(":")[0] ?? "general",
    description: key,
    createdAt: new Date(),
  }));
}

export async function listRoles(
  app: FastifyInstance,
  organizationId: string,
  query: { page: number; limit: number },
) {
  const where = { OR: [{ organizationId }, { organizationId: null }] };
  const { skip, take } = toSkipTake(query);

  const [total, roles] = await Promise.all([
    app.prisma.role.count({ where }),
    app.prisma.role.findMany({
      where,
      skip,
      take,
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
      include: {
        permissions: { include: { permission: { select: { key: true } } } },
        _count: { select: { memberships: true } },
      },
    }),
  ]);

  return {
    items: roles.map((role) => ({
      id: role.id,
      slug: role.slug,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      organizationId: role.organizationId,
      permissions: role.permissions.map((rp) => rp.permission.key),
      memberCount: role._count.memberships,
      createdAt: role.createdAt,
    })),
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

export async function getRole(app: FastifyInstance, organizationId: string, roleId: string) {
  const role = await app.prisma.role.findFirst({
    where: { id: roleId, OR: [{ organizationId }, { organizationId: null }] },
    include: { permissions: { include: { permission: true } } },
  });
  if (!role) throw new NotFoundError("Role");
  return {
    ...role,
    permissions: role.permissions.map((rp) => rp.permission.key),
  };
}

async function validatePermissions(app: FastifyInstance, keys: string[]): Promise<string[]> {
  const unique = [...new Set(keys)];
  const found = await app.prisma.permission.findMany({ where: { key: { in: unique } } });
  if (found.length !== unique.length) {
    const known = new Set(found.map((permission) => permission.key));
    throw new BadRequestError(
      "Unknown permissions requested",
      unique.filter((key) => !known.has(key)),
    );
  }
  return found.map((permission) => permission.id);
}

export async function createRole(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: { name: string; description?: string; permissions: string[] },
  meta: RequestMetadata,
) {
  const slug = urlSafeSlug(input.name).replace(/-/g, "_") || `role_${Date.now()}`;
  const existing = await app.prisma.role.findFirst({
    where: { slug, OR: [{ organizationId }, { organizationId: null }] },
  });
  if (existing) throw new ConflictError("A role with this name already exists");

  const permissionIds = await validatePermissions(app, input.permissions);

  const role = await app.prisma.role.create({
    data: {
      slug,
      name: input.name,
      description: input.description ?? null,
      organizationId,
      isSystem: false,
      permissions: { create: permissionIds.map((permissionId) => ({ permissionId })) },
    },
    include: { permissions: { include: { permission: true } } },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ROLE_UPDATED,
    resource: "role",
    resourceId: role.id,
    actorUserId,
    organizationId,
    metadata: { created: true, permissions: input.permissions },
    request: meta,
  });

  return {
    ...role,
    permissions: role.permissions.map((rp) => rp.permission.key),
  };
}

export async function updateRole(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  roleId: string,
  input: { name?: string; description?: string | null; permissions?: string[] },
  meta: RequestMetadata,
) {
  const role = await app.prisma.role.findFirst({
    where: { id: roleId, organizationId, isSystem: false },
  });
  if (!role) throw new NotFoundError("Custom role");

  const permissionIds =
    input.permissions !== undefined ? await validatePermissions(app, input.permissions) : undefined;

  const updated = await app.prisma.$transaction(async (tx) => {
    await tx.role.update({
      where: { id: role.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
    });

    if (permissionIds) {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
        skipDuplicates: true,
      });
    }

    return tx.role.findUniqueOrThrow({
      where: { id: role.id },
      include: { permissions: { include: { permission: true } } },
    });
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ROLE_UPDATED,
    resource: "role",
    resourceId: role.id,
    actorUserId,
    organizationId,
    request: meta,
  });

  return {
    ...updated,
    permissions: updated.permissions.map((rp) => rp.permission.key),
  };
}

export async function deleteRole(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  roleId: string,
  meta: RequestMetadata,
) {
  const role = await app.prisma.role.findFirst({
    where: { id: roleId, organizationId, isSystem: false },
    include: { _count: { select: { memberships: true } } },
  });
  if (!role) throw new NotFoundError("Custom role");
  if (role._count.memberships > 0) {
    throw new ConflictError("Reassign members before deleting this role");
  }

  await app.prisma.role.delete({ where: { id: role.id } });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ROLE_UPDATED,
    resource: "role",
    resourceId: role.id,
    actorUserId,
    organizationId,
    metadata: { deleted: true },
    request: meta,
  });

  return { deleted: true };
}
