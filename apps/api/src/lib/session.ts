import type { FastifyInstance } from "fastify";
import { createRefreshToken, refreshTokenExpiry, signAccessToken } from "./tokens";

export interface SessionUser {
  id: string;
  email: string;
  isSuperAdmin: boolean;
}

export interface IssueSessionOptions {
  organizationId?: string;
  roleSlug?: string;
  permissions?: string[];
  deviceId?: string;
  deviceName?: string;
  ip?: string;
  userAgent?: string;
}

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
  refreshTokenExpiresAt: Date;
}

/**
 * Creates a session row and its token pair. Only the refresh token hash is
 * persisted — the token itself is returned once, to the client.
 */
export async function issueSession(
  app: FastifyInstance,
  user: SessionUser,
  options: IssueSessionOptions = {},
): Promise<IssuedSession> {
  const session = await app.prisma.session.create({
    data: {
      userId: user.id,
      refreshTokenHash: "pending",
      expiresAt: refreshTokenExpiry(app.config.auth),
      deviceId: options.deviceId ?? null,
      deviceName: options.deviceName ?? null,
      ipAddress: options.ip ?? null,
      userAgent: options.userAgent ?? null,
    },
  });

  const refresh = createRefreshToken(app.config.auth, session.id);
  await app.prisma.session.update({
    where: { id: session.id },
    data: { refreshTokenHash: refresh.hash },
  });

  const accessToken = signAccessToken(app.config.auth, {
    userId: user.id,
    email: user.email,
    isSuperAdmin: user.isSuperAdmin,
    sessionId: session.id,
    ...(options.organizationId ? { organizationId: options.organizationId } : {}),
    ...(options.roleSlug ? { roleSlug: options.roleSlug } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
  });

  return {
    sessionId: session.id,
    accessToken,
    refreshToken: refresh.token,
    accessTokenExpiresIn: app.config.auth.accessTokenTtlSeconds,
    refreshTokenExpiresAt: session.expiresAt,
  };
}

/** Revokes every active session of a user (used on password reset / lockout). */
export async function revokeAllSessions(
  app: FastifyInstance,
  userId: string,
  exceptSessionId?: string,
): Promise<number> {
  const result = await app.prisma.session.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

/** Issues an access token bound to a different organization for the same session. */
export function accessTokenForOrganization(
  app: FastifyInstance,
  input: {
    userId: string;
    email: string;
    isSuperAdmin: boolean;
    sessionId: string;
    organizationId: string;
    roleSlug: string;
    permissions: string[];
  },
): string {
  return signAccessToken(app.config.auth, input);
}
