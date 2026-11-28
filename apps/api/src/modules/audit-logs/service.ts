import {
  ForbiddenError,
  NotFoundError,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { Prisma } from "@backendos/database";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requirePrincipal } from "../../lib/request";
import type { ListAuditLogsQuery } from "./schemas";

export interface AuditScope {
  /** Absent only for a super admin browsing the whole platform. */
  organizationId?: string;
}

/**
 * Resolves which tenant the caller may read.
 *
 * Regular members only ever see their own organization. A super admin may
 * point at another organization explicitly with `?organizationId=`; without
 * that filter a super admin without an organization context sees every tenant.
 */
export function resolveAuditScope(
  request: FastifyRequest,
  requestedOrganizationId?: string,
): AuditScope {
  const principal = requirePrincipal(request);

  if (requestedOrganizationId) {
    if (!principal.isSuperAdmin) {
      throw new ForbiddenError("Only a super admin may inspect another organization's audit log");
    }
    return { organizationId: requestedOrganizationId };
  }

  const organizationId = request.organizationId ?? principal.organizationId;
  if (organizationId) return { organizationId };
  if (principal.isSuperAdmin) return {};

  throw new ForbiddenError("An organization context is required for this operation");
}

function buildWhere(
  scope: AuditScope,
  query: ListAuditLogsQuery,
): Prisma.AuditLogWhereInput {
  const createdAt: Prisma.DateTimeFilter = {};
  if (query.from) createdAt.gte = query.from;
  if (query.to) createdAt.lte = query.to;

  return {
    ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
    ...(query.action ? { action: query.action } : {}),
    ...(query.resource ? { resource: query.resource } : {}),
    ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
    ...(createdAt.gte || createdAt.lte ? { createdAt } : {}),
  };
}

export async function listAuditLogs(
  app: FastifyInstance,
  scope: AuditScope,
  query: ListAuditLogsQuery,
) {
  const where = buildWhere(scope, query);
  const { skip, take } = toSkipTake(query);

  const [total, entries] = await Promise.all([
    app.prisma.auditLog.count({ where }),
    app.prisma.auditLog.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: "desc" },
      include: {
        actor: {
          select: { id: true, email: true, firstName: true, lastName: true, displayName: true },
        },
      },
    }),
  ]);

  return {
    items: entries,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

export async function getAuditLog(app: FastifyInstance, scope: AuditScope, auditLogId: string) {
  const entry = await app.prisma.auditLog.findFirst({
    where: {
      id: auditLogId,
      ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
    },
    include: {
      actor: {
        select: { id: true, email: true, firstName: true, lastName: true, displayName: true },
      },
    },
  });
  if (!entry) throw new NotFoundError("Audit log entry");
  return entry;
}
