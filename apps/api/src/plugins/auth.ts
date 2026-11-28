import {
  ForbiddenError,
  UnauthorizedError,
  safeEqual,
  sha256Hex,
} from "@backendos/shared";
import type { AuthPrincipal } from "@backendos/types";
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import { verifyAccessToken } from "../lib/tokens";

const CSRF_SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Extracts a bearer token or API key from the request. */
function extractCredentials(request: FastifyRequest): {
  token?: string;
  source: "header" | "cookie" | "api_key" | "none";
} {
  const authorization = request.headers.authorization;
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    return { token: authorization.slice(7).trim(), source: "header" };
  }

  const apiKeyHeader = request.headers["x-api-key"];
  if (typeof apiKeyHeader === "string" && apiKeyHeader.length > 0) {
    return { token: apiKeyHeader, source: "api_key" };
  }

  if (request.cookies?.["access_token"]) {
    return { token: request.cookies["access_token"], source: "cookie" };
  }

  return { source: "none" };
}

/** Double-submit CSRF check for cookie-authenticated mutations. */
function assertCsrf(request: FastifyRequest): void {
  if (CSRF_SAFE_METHODS.has(request.method)) return;
  const cookieToken = request.cookies?.["csrf_token"];
  const headerToken = request.headers["x-csrf-token"];
  if (
    typeof headerToken !== "string" ||
    typeof cookieToken !== "string" ||
    !safeEqual(headerToken, cookieToken)
  ) {
    throw new ForbiddenError("Invalid or missing CSRF token");
  }
}

async function loadMembershipPermissions(
  app: FastifyInstance,
  userId: string,
  organizationId: string,
): Promise<{ roleSlug: string; permissions: string[] }> {
  const membership = await app.prisma.membership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });

  if (!membership || membership.status !== "ACTIVE") {
    throw new ForbiddenError("You are not an active member of this organization");
  }

  return {
    roleSlug: membership.role.slug,
    permissions: membership.role.permissions.map((rp) => rp.permission.key),
  };
}

async function authenticateApiKey(
  app: FastifyInstance,
  rawKey: string,
): Promise<AuthPrincipal> {
  const keyHash = sha256Hex(rawKey);
  const record = await app.prisma.apiKey.findUnique({
    where: { keyHash },
    include: { user: true },
  });

  if (!record || record.revokedAt) {
    throw new UnauthorizedError("Invalid API key");
  }
  if (record.expiresAt && record.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError("API key has expired");
  }
  if (!record.user || record.user.deletedAt || record.user.status !== "ACTIVE") {
    throw new UnauthorizedError("API key owner is not active");
  }

  // Fire-and-forget usage timestamp; failures must not block the request.
  void app.prisma.apiKey
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined);

  const scopes = Array.isArray(record.scopes)
    ? (record.scopes as unknown[]).filter((s): s is string => typeof s === "string")
    : [];

  const role = await loadMembershipPermissions(app, record.user.id, record.organizationId);

  return {
    userId: record.user.id,
    email: record.user.email,
    sessionId: null,
    isSuperAdmin: record.user.isSuperAdmin,
    organizationId: record.organizationId,
    roleSlug: role.roleSlug,
    permissions: scopes.length > 0 ? scopes : role.permissions,
    apiKeyId: record.id,
    authMethod: "api_key",
  };
}

async function resolvePrincipal(
  app: FastifyInstance,
  request: FastifyRequest,
): Promise<AuthPrincipal | undefined> {
  const credentials = extractCredentials(request);
  if (!credentials.token) return undefined;

  if (credentials.source === "cookie") {
    assertCsrf(request);
  }

  if (credentials.source === "api_key" || credentials.token.startsWith("bk_")) {
    return authenticateApiKey(app, credentials.token);
  }

  let payload;
  try {
    payload = verifyAccessToken(app.config.auth, credentials.token);
  } catch {
    throw new UnauthorizedError("Invalid or expired access token");
  }

  const session = await app.prisma.session.findUnique({ where: { id: payload.sid } });
  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError("Session is no longer valid");
  }

  const user = await app.prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || user.deletedAt) throw new UnauthorizedError("Account not found");
  if (user.status === "SUSPENDED") throw new ForbiddenError("Account is suspended");
  if (user.status === "INACTIVE") throw new ForbiddenError("Account is disabled");

  const requestedOrg = request.headers["x-organization-id"];
  const organizationId =
    typeof requestedOrg === "string" && requestedOrg.length > 0
      ? requestedOrg
      : payload.org;

  let roleSlug: string | undefined;
  let permissions: string[] = payload.permissions ?? [];

  if (organizationId) {
    const membership = await loadMembershipPermissions(app, user.id, organizationId);
    roleSlug = membership.roleSlug;
    permissions = membership.permissions;
    request.organizationId = organizationId;
  }

  return {
    userId: user.id,
    email: user.email,
    sessionId: session.id,
    isSuperAdmin: user.isSuperAdmin,
    ...(organizationId ? { organizationId } : {}),
    ...(roleSlug ? { roleSlug } : {}),
    permissions,
    authMethod: "jwt",
  };
}

export async function registerAuth(app: FastifyInstance): Promise<void> {
  const authenticate: preHandlerHookHandler = async (
    request: FastifyRequest,
    _reply: FastifyReply,
  ) => {
    const principal = await resolvePrincipal(app, request);
    if (!principal) throw new UnauthorizedError();
    request.principal = principal;
  };

  const authenticateOptional: preHandlerHookHandler = async (
    request: FastifyRequest,
    _reply: FastifyReply,
  ) => {
    const principal = await resolvePrincipal(app, request);
    if (principal) request.principal = principal;
  };

  app.decorate("authenticate", authenticate);
  app.decorate("authenticateOptional", authenticateOptional);

  app.decorate("requirePermission", (permission: string): preHandlerHookHandler => {
    return async (request) => {
      const principal = request.principal;
      if (!principal) throw new UnauthorizedError();
      if (principal.isSuperAdmin) return;
      if (!principal.permissions.includes(permission)) {
        throw new ForbiddenError(`Missing required permission: ${permission}`);
      }
    };
  });

  app.decorate("requireRole", (role: string): preHandlerHookHandler => {
    return async (request) => {
      const principal = request.principal;
      if (!principal) throw new UnauthorizedError();
      if (principal.isSuperAdmin) return;
      if (principal.roleSlug !== role) {
        throw new ForbiddenError(`Requires role: ${role}`);
      }
    };
  });

  app.decorate("requireSuperAdmin", (): preHandlerHookHandler => {
    return async (request) => {
      const principal = request.principal;
      if (!principal) throw new UnauthorizedError();
      if (!principal.isSuperAdmin) throw new ForbiddenError("Super admin access required");
    };
  });
}
