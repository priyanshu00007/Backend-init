import { ForbiddenError, UnauthorizedError } from "@backendos/shared";
import type { AuthPrincipal, RequestMetadata } from "@backendos/types";
import type { FastifyRequest } from "fastify";

export function requestMetadata(request: FastifyRequest): RequestMetadata {
  return {
    ip: request.ip,
    userAgent: request.headers["user-agent"],
    requestId: request.id,
  };
}

export function requirePrincipal(request: FastifyRequest): AuthPrincipal {
  if (!request.principal) throw new UnauthorizedError();
  return request.principal;
}

/** Tenant-scoped calls always need an organization; this enforces it. */
export function requireOrganizationId(request: FastifyRequest): string {
  const principal = requirePrincipal(request);
  const organizationId = request.organizationId ?? principal.organizationId;
  if (!organizationId) {
    throw new ForbiddenError("An organization context is required for this operation");
  }
  return organizationId;
}

export function hasPermission(principal: AuthPrincipal, permission: string): boolean {
  return principal.isSuperAdmin || principal.permissions.includes(permission);
}

export function clientIp(request: FastifyRequest): string {
  return request.ip;
}
