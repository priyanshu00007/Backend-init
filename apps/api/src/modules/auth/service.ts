import {
  AUDIT_ACTIONS,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  JOB_NAMES,
  QUEUES,
  UnauthorizedError,
  randomToken,
  renderTemplate,
  urlSafeSlug,
} from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import jwt from "jsonwebtoken";
import { writeAuditLog } from "../../lib/audit";
import { hashPassword, verifyPassword } from "../../lib/passwords";
import { getSystemRole } from "../../lib/rbac";
import { issueSession, revokeAllSessions } from "../../lib/session";
import { createRefreshToken, hashRefreshToken, signAccessToken } from "../../lib/tokens";
import { buildOtpAuthUrl, generateTotpSecret, verifyTotpCode } from "../../lib/totp";
import type { LoginInput, RegisterInput } from "./schemas";

export interface PublicUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  status: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  isSuperAdmin: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
}

export interface AuthMembershipSummary {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  roleSlug: string;
  permissions: string[];
}

export function toPublicUser(user: {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  mfaEnabled: boolean;
  isSuperAdmin: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
}): PublicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    status: user.status,
    emailVerified: Boolean(user.emailVerifiedAt),
    mfaEnabled: user.mfaEnabled,
    isSuperAdmin: user.isSuperAdmin,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function signPurposeToken(app: FastifyInstance, userId: string, purpose: string, ttl: number): string {
  return jwt.sign({ sub: userId, type: purpose }, app.config.auth.accessSecret, {
    expiresIn: ttl,
    issuer: app.config.auth.issuer,
    audience: app.config.auth.audience,
  });
}

function verifyPurposeToken(app: FastifyInstance, token: string, purpose: string): string {
  try {
    const decoded = jwt.verify(token, app.config.auth.accessSecret, {
      issuer: app.config.auth.issuer,
      audience: app.config.auth.audience,
    });
    if (typeof decoded === "string" || decoded["type"] !== purpose || typeof decoded.sub !== "string") {
      throw new Error("invalid token");
    }
    return decoded.sub;
  } catch {
    throw new BadRequestError("This link is invalid or has expired");
  }
}

async function membershipsFor(app: FastifyInstance, userId: string): Promise<AuthMembershipSummary[]> {
  const memberships = await app.prisma.membership.findMany({
    where: { userId, status: "ACTIVE", organization: { deletedAt: null } },
    include: {
      organization: true,
      role: { include: { permissions: { include: { permission: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });

  return memberships.map((membership) => ({
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
    organizationSlug: membership.organization.slug,
    roleSlug: membership.role.slug,
    permissions: membership.role.permissions.map((rp) => rp.permission.key),
  }));
}

async function sendVerificationEmail(app: FastifyInstance, user: { id: string; email: string; firstName: string | null }): Promise<void> {
  const token = signPurposeToken(app, user.id, "email_verify", 24 * 60 * 60);
  const url = `${app.config.app.publicUrl}/api/v1/auth/verify-email?token=${encodeURIComponent(token)}`;
  const email = renderTemplate("verify-email", { name: user.firstName ?? "there", url });
  await app.queues.enqueue(QUEUES.EMAIL, JOB_NAMES.SEND_EMAIL, {
    to: user.email,
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
}

export async function registerUser(
  app: FastifyInstance,
  input: RegisterInput,
  meta: RequestMetadata,
): Promise<{ user: PublicUser; tokens: Awaited<ReturnType<typeof issueSession>>; memberships: AuthMembershipSummary[] }> {
  const existing = await app.prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ConflictError("An account with this email already exists");

  const passwordHash = await hashPassword(input.password, app.config.auth.argon2);
  const adminRole = await getSystemRole(app.prisma, "admin");
  const userRole = await getSystemRole(app.prisma, "user");
  if (!adminRole || !userRole) throw new Error("System roles are not initialised");

  const result = await app.prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        displayName: [input.firstName, input.lastName].filter(Boolean).join(" ") || null,
        status: "PENDING_VERIFICATION",
      },
    });

    if (input.organizationName) {
      const baseSlug = urlSafeSlug(input.organizationName) || "org";
      const organization = await tx.organization.create({
        data: {
          name: input.organizationName,
          slug: `${baseSlug}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4)}`,
        },
      });
      await tx.membership.create({
        data: { userId: user.id, organizationId: organization.id, roleId: adminRole.id },
      });
    } else {
      // Give solo users their own workspace so tenant-scoped endpoints work.
      const organization = await tx.organization.create({
        data: {
          name: `${input.firstName ?? "Personal"} Workspace`,
          slug: `${urlSafeSlug(input.email.split("@")[0] ?? "workspace")}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4)}`,
        },
      });
      await tx.membership.create({
        data: { userId: user.id, organizationId: organization.id, roleId: adminRole.id },
      });
    }

    return user;
  });

  const memberships = await membershipsFor(app, result.id);
  const active = memberships[0];

  const tokens = await issueSession(app, result, {
    ...(active ? { organizationId: active.organizationId, roleSlug: active.roleSlug, permissions: active.permissions } : {}),
    ...(input.deviceName ? { deviceName: input.deviceName } : {}),
    ...(meta.ip ? { ip: meta.ip } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  });

  await sendVerificationEmail(app, result);
  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_REGISTER,
    resource: "user",
    resourceId: result.id,
    actorUserId: result.id,
    ...(active ? { organizationId: active.organizationId } : {}),
    request: meta,
  });

  return { user: toPublicUser(result), tokens, memberships };
}

export async function loginUser(
  app: FastifyInstance,
  input: LoginInput,
  meta: RequestMetadata,
): Promise<{ user: PublicUser; tokens: Awaited<ReturnType<typeof issueSession>>; memberships: AuthMembershipSummary[] }> {
  const user = await app.prisma.user.findUnique({ where: { email: input.email } });

  if (!user || user.deletedAt) {
    await writeAuditLog(app.prisma, app.logger, {
      action: AUDIT_ACTIONS.AUTH_LOGIN_FAILED,
      resource: "user",
      metadata: { email: input.email, reason: "unknown_account" },
      request: meta,
    });
    throw new UnauthorizedError("Invalid email or password");
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    throw new ForbiddenError(
      `Account is temporarily locked. Try again after ${user.lockedUntil.toISOString()}`,
    );
  }

  if (user.status === "SUSPENDED") throw new ForbiddenError("Account is suspended");

  const valid = await verifyPassword(user.passwordHash, input.password);
  if (!valid) {
    const attempts = user.failedLoginAttempts + 1;
    const locked = attempts >= app.config.auth.maxLoginAttempts;
    await app.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: attempts,
        lockedUntil: locked
          ? new Date(Date.now() + app.config.auth.lockoutMinutes * 60_000)
          : null,
      },
    });
    await writeAuditLog(app.prisma, app.logger, {
      action: AUDIT_ACTIONS.AUTH_LOGIN_FAILED,
      resource: "user",
      resourceId: user.id,
      actorUserId: user.id,
      metadata: { attempts, locked },
      request: meta,
    });
    throw new UnauthorizedError("Invalid email or password");
  }

  if (user.mfaEnabled) {
    throw new ForbiddenError("MFA verification required", { mfaRequired: true });
  }

  const updated = await app.prisma.user.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
  });

  const memberships = await membershipsFor(app, user.id);
  const active = memberships[0];

  const tokens = await issueSession(app, updated, {
    ...(active ? { organizationId: active.organizationId, roleSlug: active.roleSlug, permissions: active.permissions } : {}),
    ...(input.deviceId ? { deviceId: input.deviceId } : {}),
    ...(input.deviceName ? { deviceName: input.deviceName } : {}),
    ...(meta.ip ? { ip: meta.ip } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_LOGIN,
    resource: "session",
    resourceId: tokens.sessionId,
    actorUserId: user.id,
    ...(active ? { organizationId: active.organizationId } : {}),
    request: meta,
  });

  return { user: toPublicUser(updated), tokens, memberships };
}

/** Login with an MFA code, for accounts with MFA enabled. */
export async function loginWithMfa(
  app: FastifyInstance,
  input: { email: string; password: string; code: string },
  meta: RequestMetadata,
): Promise<{ user: PublicUser; tokens: Awaited<ReturnType<typeof issueSession>>; memberships: AuthMembershipSummary[] }> {
  const user = await app.prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !user.mfaSecret) throw new UnauthorizedError("Invalid credentials");

  const validPassword = await verifyPassword(user.passwordHash, input.password);
  if (!validPassword) throw new UnauthorizedError("Invalid credentials");
  if (!verifyTotpCode(user.mfaSecret, input.code)) {
    await writeAuditLog(app.prisma, app.logger, {
      action: AUDIT_ACTIONS.AUTH_LOGIN_FAILED,
      resource: "user",
      resourceId: user.id,
      actorUserId: user.id,
      metadata: { reason: "invalid_mfa_code" },
      request: meta,
    });
    throw new UnauthorizedError("Invalid authentication code");
  }

  const updated = await app.prisma.user.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
  });
  const memberships = await membershipsFor(app, user.id);
  const active = memberships[0];

  const tokens = await issueSession(app, updated, {
    ...(active ? { organizationId: active.organizationId, roleSlug: active.roleSlug, permissions: active.permissions } : {}),
    ...(meta.ip ? { ip: meta.ip } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_LOGIN,
    resource: "session",
    resourceId: tokens.sessionId,
    actorUserId: user.id,
    metadata: { mfa: true },
    request: meta,
  });

  return { user: toPublicUser(updated), tokens, memberships };
}

export async function refreshSession(
  app: FastifyInstance,
  refreshToken: string,
  meta: RequestMetadata,
): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser;
}> {
  const [sessionId] = refreshToken.split(".");
  if (!sessionId) throw new UnauthorizedError("Invalid refresh token");

  const session = await app.prisma.session.findUnique({
    where: { id: sessionId },
    include: { user: true },
  });

  if (!session || session.revokedAt) throw new UnauthorizedError("Invalid refresh token");
  if (session.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError("Refresh token has expired");
  }
  if (hashRefreshToken(app.config.auth, refreshToken) !== session.refreshTokenHash) {
    // Possible token theft: revoke the whole session.
    await app.prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    throw new UnauthorizedError("Invalid refresh token");
  }
  if (session.user.deletedAt) throw new UnauthorizedError("Account not found");

  // Rotation: the presented token is invalidated immediately.
  const rotated = createRefreshToken(app.config.auth, session.id);
  await app.prisma.session.update({
    where: { id: session.id },
    data: {
      refreshTokenHash: rotated.hash,
      lastUsedAt: new Date(),
      expiresAt: new Date(Date.now() + app.config.auth.refreshTokenTtlSeconds * 1000),
    },
  });

  const memberships = await membershipsFor(app, session.userId);
  const active = memberships[0];

  const accessToken = signAccessToken(app.config.auth, {
    userId: session.userId,
    email: session.user.email,
    isSuperAdmin: session.user.isSuperAdmin,
    sessionId: session.id,
    ...(active
      ? {
          organizationId: active.organizationId,
          roleSlug: active.roleSlug,
          permissions: active.permissions,
        }
      : {}),
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_REFRESH,
    resource: "session",
    resourceId: session.id,
    actorUserId: session.userId,
    request: meta,
  });

  return {
    accessToken,
    refreshToken: rotated.token,
    expiresIn: app.config.auth.accessTokenTtlSeconds,
    user: toPublicUser(session.user),
  };
}

export async function logoutSession(
  app: FastifyInstance,
  input: { refreshToken?: string; allDevices?: boolean },
  principal: { userId: string; sessionId: string | null },
  meta: RequestMetadata,
): Promise<{ revoked: number }> {
  if (input.allDevices) {
    const count = await revokeAllSessions(app, principal.userId);
    return { revoked: count };
  }

  const sessionId = input.refreshToken?.split(".")[0] ?? principal.sessionId;
  if (!sessionId) throw new BadRequestError("No session to revoke");

  await app.prisma.session.updateMany({
    where: { id: sessionId, userId: principal.userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_LOGOUT,
    resource: "session",
    resourceId: sessionId,
    actorUserId: principal.userId,
    request: meta,
  });

  return { revoked: 1 };
}

export async function verifyEmail(app: FastifyInstance, token: string): Promise<PublicUser> {
  const userId = verifyPurposeToken(app, token, "email_verify");
  const user = await app.prisma.user.update({
    where: { id: userId },
    data: { emailVerifiedAt: new Date(), status: "ACTIVE" },
  });
  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_EMAIL_VERIFIED,
    resource: "user",
    resourceId: user.id,
    actorUserId: user.id,
  });
  return toPublicUser(user);
}

export async function resendVerification(app: FastifyInstance, userId: string): Promise<void> {
  const user = await app.prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new UnauthorizedError();
  if (user.emailVerifiedAt) throw new BadRequestError("Email is already verified");
  await sendVerificationEmail(app, user);
}

export async function requestPasswordReset(app: FastifyInstance, email: string): Promise<void> {
  const user = await app.prisma.user.findUnique({ where: { email } });
  // Always resolve successfully to prevent account enumeration.
  if (!user || user.deletedAt) return;

  const token = signPurposeToken(app, user.id, "password_reset", 60 * 60);
  const url = `${app.config.app.publicUrl}/api/v1/auth/reset-password?token=${encodeURIComponent(token)}`;
  const emailBody = renderTemplate("reset-password", { name: user.firstName ?? "there", url });

  await app.queues.enqueue(QUEUES.EMAIL, JOB_NAMES.SEND_EMAIL, {
    to: user.email,
    subject: emailBody.subject,
    html: emailBody.html,
    text: emailBody.text,
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_PASSWORD_RESET_REQUESTED,
    resource: "user",
    resourceId: user.id,
    actorUserId: user.id,
  });
}

export async function resetPassword(
  app: FastifyInstance,
  input: { token: string; password: string },
  meta: RequestMetadata,
): Promise<void> {
  const userId = verifyPurposeToken(app, input.token, "password_reset");
  const passwordHash = await hashPassword(input.password, app.config.auth.argon2);

  await app.prisma.user.update({
    where: { id: userId },
    data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
  });
  await revokeAllSessions(app, userId);

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_PASSWORD_RESET,
    resource: "user",
    resourceId: userId,
    actorUserId: userId,
    request: meta,
  });
}

export async function changePassword(
  app: FastifyInstance,
  userId: string,
  input: { currentPassword: string; newPassword: string },
  currentSessionId: string | null,
): Promise<void> {
  const user = await app.prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new UnauthorizedError();

  const valid = await verifyPassword(user.passwordHash, input.currentPassword);
  if (!valid) throw new UnauthorizedError("Current password is incorrect");

  const passwordHash = await hashPassword(input.newPassword, app.config.auth.argon2);
  await app.prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  // Keep the current device signed in; revoke everything else.
  await revokeAllSessions(app, userId, currentSessionId ?? undefined);
}

export async function startMfaSetup(
  app: FastifyInstance,
  userId: string,
): Promise<{ secret: string; otpauthUrl: string }> {
  const user = await app.prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new UnauthorizedError();

  const secret = generateTotpSecret();
  await app.prisma.user.update({
    where: { id: userId },
    data: { mfaSecret: secret, mfaEnabled: false },
  });

  return {
    secret,
    otpauthUrl: buildOtpAuthUrl(secret, user.email, app.config.app.serviceName),
  };
}

export async function confirmMfa(
  app: FastifyInstance,
  userId: string,
  code: string,
): Promise<{ mfaEnabled: boolean }> {
  const user = await app.prisma.user.findUnique({ where: { id: userId } });
  if (!user?.mfaSecret) throw new BadRequestError("Start MFA setup first");

  if (!verifyTotpCode(user.mfaSecret, code)) {
    throw new BadRequestError("Invalid authentication code");
  }

  await app.prisma.user.update({
    where: { id: userId },
    data: { mfaEnabled: true, status: user.emailVerifiedAt ? "ACTIVE" : user.status },
  });
  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.AUTH_MFA_ENABLED,
    resource: "user",
    resourceId: userId,
    actorUserId: userId,
  });
  return { mfaEnabled: true };
}

export async function disableMfa(
  app: FastifyInstance,
  userId: string,
  code: string,
): Promise<{ mfaEnabled: boolean }> {
  const user = await app.prisma.user.findUnique({ where: { id: userId } });
  if (!user?.mfaSecret) throw new BadRequestError("MFA is not enabled");
  if (!verifyTotpCode(user.mfaSecret, code)) throw new BadRequestError("Invalid authentication code");

  await app.prisma.user.update({
    where: { id: userId },
    data: { mfaEnabled: false, mfaSecret: null },
  });
  return { mfaEnabled: false };
}

export async function getMe(
  app: FastifyInstance,
  userId: string,
): Promise<{ user: PublicUser; memberships: AuthMembershipSummary[]; permissions: string[] }> {
  const user = await app.prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new UnauthorizedError();

  const memberships = await membershipsFor(app, userId);
  const permissions = user.isSuperAdmin
    ? ["*"]
    : (memberships.find((m) => m.organizationId === memberships[0]?.organizationId)?.permissions ?? []);

  return { user: toPublicUser(user), memberships, permissions };
}

export async function updateProfile(
  app: FastifyInstance,
  userId: string,
  input: {
    firstName?: string | null;
    lastName?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  },
): Promise<PublicUser> {
  const user = await app.prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
    },
  });
  return toPublicUser(user);
}

export { membershipsFor, writeAuditLog as audit };
