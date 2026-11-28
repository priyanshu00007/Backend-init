import type { PrismaClient } from "@backendos/database";
import type { Logger } from "@backendos/observability";
import type { RequestMetadata } from "@backendos/types";

export interface AuditEntry {
  action: string;
  resource: string;
  resourceId?: string;
  actorUserId?: string;
  organizationId?: string;
  metadata?: Record<string, unknown>;
  request?: RequestMetadata;
}

/**
 * Audit writes must never break the primary operation: failures are logged and
 * swallowed, exactly like typical secondary telemetry.
 */
export async function writeAuditLog(
  prisma: PrismaClient,
  logger: Logger,
  entry: AuditEntry,
): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId ?? null,
        actorUserId: entry.actorUserId ?? null,
        organizationId: entry.organizationId ?? null,
        ipAddress: entry.request?.ip ?? null,
        userAgent: entry.request?.userAgent ?? null,
        requestId: entry.request?.requestId ?? null,
        metadata: (entry.metadata ?? {}) as never,
      },
    });
  } catch (error) {
    logger.warn(
      { err: error, action: entry.action, resource: entry.resource },
      "Failed to write audit log",
    );
  }
}
