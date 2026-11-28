import {
  AUDIT_ACTIONS,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  buildOrderBy,
  buildPaginationMeta,
  randomToken,
  toSkipTake,
} from "@backendos/shared";
import type { PaginationQuery } from "@backendos/shared";
import type { Prisma, PrismaClient } from "@backendos/database";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import { hashPassword } from "../../lib/passwords";
import { revokeAllSessions } from "../../lib/session";
import type { CreateUserInput, UpdateUserInput } from "./schemas";

const userSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  displayName: true,
  avatarUrl: true,
  status: true,
  emailVerifiedAt: true,
  mfaEnabled: true,
  isSuperAdmin: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

export async function listUsers(
  app: FastifyInstance,
  organizationId: string,
  query: PaginationQuery & { role?: string; status?: string },
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    memberships: {
      some: {
        organizationId,
        status: "ACTIVE",
        ...(query.role ? { role: { slug: query.role } } : {}),
      },
    },
    ...(query.status ? { status: query.status as Prisma.EnumUserStatusFilter["equals"] } : {}),
    ...(query.search
      ? {
          OR: [
            { email: { contains: query.search, mode: "insensitive" } },
            { firstName: { contains: query.search, mode: "insensitive" } },
            { lastName: { contains: query.search, mode: "insensitive" } },
            { displayName: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const { skip, take } = toSkipTake(query);
  const orderBy = buildOrderBy(query.sortBy, query.sortOrder, [
    "createdAt",
    "email",
    "lastLoginAt",
    "status",
  ]);

  const [total, users] = await Promise.all([
    app.prisma.user.count({ where }),
    app.prisma.user.findMany({
      where,
      skip,
      take,
      orderBy,
      select: {
        ...userSelect,
        memberships: {
          where: { organizationId },
          select: { role: { select: { slug: true, name: true } }, status: true, createdAt: true },
        },
      },
    }),
  ]);

  return {
    items: users.map((user) => ({
      ...user,
      role: user.memberships[0]?.role ?? null,
      joinedAt: user.memberships[0]?.createdAt ?? null,
      memberships: undefined,
    })),
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

async function findRole(prisma: PrismaClient, organizationId: string, slug: string) {
  const role = await prisma.role.findFirst({
    where: {
      slug,
      OR: [{ organizationId }, { organizationId: null }],
    },
  });
  if (!role) throw new NotFoundError("Role");
  return role;
}

async function assertMember(app: FastifyInstance, organizationId: string, userId: string) {
  const membership = await app.prisma.membership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
  });
  if (!membership) throw new NotFoundError("User");
  return membership;
}

export async function getUser(app: FastifyInstance, organizationId: string, userId: string): Promise<unknown> {
  await assertMember(app, organizationId, userId);
  const user = await app.prisma.user.findUnique({
    where: { id: userId },
    select: {
      ...userSelect,
      memberships: {
        where: { organizationId },
        select: { role: { select: { slug: true, name: true } }, status: true, createdAt: true },
      },
    },
  });
  if (!user) throw new NotFoundError("User");
  return user;
}

export async function createUser(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: CreateUserInput,
  meta: RequestMetadata,
): Promise<unknown> {
  const existing = await app.prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ConflictError("An account with this email already exists");

  const role = await findRole(app.prisma, organizationId, input.roleSlug);
  const passwordHash = await hashPassword(
    input.password ?? `${randomToken(24)}Aa1`,
    app.config.auth.argon2,
  );

  const user = await app.prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        displayName: [input.firstName, input.lastName].filter(Boolean).join(" ") || null,
        status: "PENDING_VERIFICATION",
      },
      select: userSelect,
    });
    await tx.membership.create({
      data: { userId: created.id, organizationId, roleId: role.id },
    });
    return created;
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.USER_CREATED,
    resource: "user",
    resourceId: user.id,
    actorUserId,
    organizationId,
    metadata: { email: user.email, roleSlug: role.slug },
    request: meta,
  });

  return user;
}

export async function updateUser(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  targetUserId: string,
  input: UpdateUserInput,
  meta: RequestMetadata,
): Promise<unknown> {
  await assertMember(app, organizationId, targetUserId);

  if (input.status === "SUSPENDED") {
    await revokeAllSessions(app, targetUserId);
  }

  const user = await app.prisma.user.update({
    where: { id: targetUserId },
    data: {
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    select: userSelect,
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.USER_UPDATED,
    resource: "user",
    resourceId: user.id,
    actorUserId,
    organizationId,
    metadata: { fields: Object.keys(input) },
    request: meta,
  });

  return user;
}

export async function deleteUser(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  targetUserId: string,
  meta: RequestMetadata,
) {
  if (actorUserId === targetUserId) {
    throw new ConflictError("You cannot delete your own account from user administration");
  }

  const membership = await assertMember(app, organizationId, targetUserId);
  const target = await app.prisma.user.findUnique({ where: { id: targetUserId } });
  if (!target) throw new NotFoundError("User");
  if (target.isSuperAdmin) {
    throw new UnauthorizedError("Super admin accounts cannot be deleted here");
  }

  await app.prisma.$transaction(async (tx) => {
    await tx.membership.update({
      where: { id: membership.id },
      data: { status: "SUSPENDED" },
    });
    await tx.user.update({
      where: { id: targetUserId },
      data: { deletedAt: new Date(), status: "INACTIVE" },
    });
    await tx.session.updateMany({
      where: { userId: targetUserId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.USER_DELETED,
    resource: "user",
    resourceId: targetUserId,
    actorUserId,
    organizationId,
    request: meta,
  });

  return { deleted: true };
}

export { userSelect };
