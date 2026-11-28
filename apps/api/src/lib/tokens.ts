import { randomToken, sha256Hex } from "@backendos/shared";
import type { AccessTokenPayload } from "@backendos/types";
import jwt from "jsonwebtoken";

export interface TokenConfig {
  accessSecret: string;
  issuer: string;
  audience: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  refreshPepper: string;
}

export interface AccessTokenInput {
  userId: string;
  email: string;
  isSuperAdmin: boolean;
  sessionId: string;
  organizationId?: string;
  roleSlug?: string;
  permissions?: string[];
}

export function signAccessToken(config: TokenConfig, input: AccessTokenInput): string {
  const payload: AccessTokenPayload = {
    sub: input.userId,
    email: input.email,
    isSuperAdmin: input.isSuperAdmin,
    sid: input.sessionId,
    type: "access",
    ...(input.organizationId ? { org: input.organizationId } : {}),
    ...(input.roleSlug ? { role: input.roleSlug } : {}),
    ...(input.permissions ? { permissions: input.permissions } : {}),
  };

  return jwt.sign(payload, config.accessSecret, {
    expiresIn: config.accessTokenTtlSeconds,
    issuer: config.issuer,
    audience: config.audience,
    algorithm: "HS256",
  });
}

export function verifyAccessToken(config: TokenConfig, token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, config.accessSecret, {
    issuer: config.issuer,
    audience: config.audience,
    algorithms: ["HS256"],
  });

  if (typeof decoded === "string" || decoded["type"] !== "access") {
    throw new Error("Invalid access token payload");
  }

  return decoded as AccessTokenPayload;
}

export interface RefreshTokenPair {
  /** The opaque token handed to the client. */
  token: string;
  /** SHA-256 hash of the token + pepper, stored in the database. */
  hash: string;
}

/**
 * Refresh tokens are opaque (`<sessionId>.<secret>`) and only their hash is
 * stored, so a database leak cannot be replayed against the API.
 */
export function createRefreshToken(config: TokenConfig, sessionId: string): RefreshTokenPair {
  const secret = randomToken(48);
  const token = `${sessionId}.${secret}`;
  return { token, hash: hashRefreshToken(config, token) };
}

export function hashRefreshToken(config: TokenConfig, token: string): string {
  return sha256Hex(`${token}${config.refreshPepper}`);
}

export function parseRefreshToken(token: string): { sessionId: string } | undefined {
  const [sessionId, secret] = token.split(".");
  if (!sessionId || !secret) return undefined;
  return { sessionId };
}

export function refreshTokenExpiry(config: TokenConfig): Date {
  return new Date(Date.now() + config.refreshTokenTtlSeconds * 1000);
}
