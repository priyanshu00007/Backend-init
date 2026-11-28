import {
  AUDIT_ACTIONS,
  NotFoundError,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { Prisma } from "@backendos/database";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import type { ListOrganizationsQuery } from "./schemas";

export interface PlatformStats {
  users: number;
  organizations: number;
  payments: number;
  subscriptions: number;
  notifications: number;
  generatedAt: string;
}

/** Platform-wide counters for the super admin dashboard. */
export async function getPlatformStats(app: FastifyInstance): Promise<PlatformStats> {
  const [users, organizations, payments, subscriptions, notifications] = await Promise.all([
    app.prisma.user.count({ where: { deletedAt: null } }),
    app.prisma.organization.count({ where: { deletedAt: null } }),
    app.prisma.payment.count(),
    app.prisma.subscription.count(),
    app.prisma.notification.count(),
  ]);

  return {
    users,
    organizations,
    payments,
    subscriptions,
    notifications,
    generatedAt: new Date().toISOString(),
  };
}

export async function listOrganizations(
  app: FastifyInstance,
  query: ListOrganizationsQuery,
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where: Prisma.OrganizationWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: "insensitive" } },
            { slug: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const { skip, take } = toSkipTake(query);
  const [total, organizations] = await Promise.all([
    app.prisma.organization.count({ where }),
    app.prisma.organization.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: { memberships: true, payments: true, subscriptions: true, webhooks: true },
        },
      },
    }),
  ]);

  return {
    items: organizations,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

async function setOrganizationStatus(
  app: FastifyInstance,
  organizationId: string,
  status: "ACTIVE" | "SUSPENDED",
  actorUserId: string,
  meta: RequestMetadata,
) {
  const existing = await app.prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, status: true },
  });
  if (!existing) throw new NotFoundError("Organization");

  const organization = await app.prisma.organization.update({
    where: { id: organizationId },
    data: { status },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.ADMIN_ACTION,
    resource: "organization",
    resourceId: organization.id,
    actorUserId,
    organizationId: organization.id,
    metadata: { operation: status === "SUSPENDED" ? "suspend" : "activate", previousStatus: existing.status },
    request: meta,
  });

  return organization;
}

export async function suspendOrganization(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  meta: RequestMetadata,
): Promise<unknown> {
  return setOrganizationStatus(app, organizationId, "SUSPENDED", actorUserId, meta);
}

export async function activateOrganization(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  meta: RequestMetadata,
): Promise<unknown> {
  return setOrganizationStatus(app, organizationId, "ACTIVE", actorUserId, meta);
}
