import { AUDIT_ACTIONS, NotFoundError } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import { revokeAllSessions } from "../../lib/session";

export async function listSessions(app: FastifyInstance, userId: string, currentSessionId?: string) {
  const sessions = await app.prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      deviceId: true,
      deviceName: true,
      userAgent: true,
      ipAddress: true,
      createdAt: true,
      lastUsedAt: true,
      expiresAt: true,
    },
  });

  return sessions.map((session) => ({
    ...session,
    current: session.id === currentSessionId,
  }));
}

export async function revokeSession(
  app: FastifyInstance,
  userId: string,
  sessionId: string,
  actorUserId: string,
  meta: { ip?: string; userAgent?: string; requestId?: string },
) {
  const session = await app.prisma.session.findFirst({ where: { id: sessionId, userId } });
  if (!session) throw new NotFoundError("Session");

  await app.prisma.session.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.SESSION_REVOKED,
    resource: "session",
    resourceId: session.id,
    actorUserId,
    request: meta,
  });

  return { revoked: true };
}

export async function revokeOtherSessions(
  app: FastifyInstance,
  userId: string,
  currentSessionId: string | null,
) {
  const count = await revokeAllSessions(app, userId, currentSessionId ?? undefined);
  return { revoked: count };
}

export async function reapExpiredSessions(app: FastifyInstance): Promise<number> {
  const result = await app.prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } }] },
  });
  return result.count;
}
