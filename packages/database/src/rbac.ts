import type { PrismaClient } from "@prisma/client";
import {
  ALL_PERMISSIONS,
  PERMISSION_DESCRIPTIONS,
  SYSTEM_ROLE_DEFINITIONS,
} from "@backendos/shared";

/**
 * Ensures the permission catalogue and the global system roles exist.
 * Idempotent and safe to call on every boot.
 */
export async function ensureSystemRoles(prisma: PrismaClient): Promise<void> {
  // 1. Permissions
  for (const key of ALL_PERMISSIONS) {
    const meta = PERMISSION_DESCRIPTIONS[key];
    await prisma.permission.upsert({
      where: { key },
      create: { key, description: meta.description, group: meta.group },
      update: { description: meta.description, group: meta.group },
    });
  }

  const permissions = await prisma.permission.findMany();
  const permissionIdByKey = new Map(permissions.map((permission) => [permission.key, permission.id]));

  // 2. Global roles (organizationId: null)
  for (const definition of SYSTEM_ROLE_DEFINITIONS) {
    const role = await prisma.role.upsert({
      where: { organizationId_slug: { organizationId: null, slug: definition.slug } } as never,
      create: {
        slug: definition.slug,
        name: definition.name,
        description: definition.description,
        isSystem: true,
      },
      update: { name: definition.name, description: definition.description, isSystem: true },
    });

    const keys = definition.permissions === "*" ? ALL_PERMISSIONS : definition.permissions;
    const permissionIds = keys
      .map((key) => permissionIdByKey.get(key))
      .filter((id): id is string => Boolean(id));

    // Reconcile: remove permissions that no longer belong, add missing ones.
    await prisma.rolePermission.deleteMany({
      where: { roleId: role.id, permissionId: { notIn: permissionIds } },
    });
    await prisma.rolePermission.createMany({
      data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });
  }
}

export async function getSystemRole(prisma: PrismaClient, slug: string) {
  return prisma.role.findFirst({ where: { slug, organizationId: null } });
}

export async function getRolePermissions(prisma: PrismaClient, roleId: string): Promise<string[]> {
  const rows = await prisma.rolePermission.findMany({
    where: { roleId },
    include: { permission: true },
  });
  return rows.map((row) => row.permission.key);
}
