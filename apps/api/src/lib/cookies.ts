import { randomToken } from "@backendos/shared";
import type { FastifyReply } from "fastify";
import type { AppConfig } from "@backendos/config";

/**
 * Optional secure-cookie transport for browser clients. Tokens are still
 * returned in the JSON body (mobile / server clients), cookies are additive.
 */
export function setAuthCookies(
  reply: FastifyReply,
  config: AppConfig,
  tokens: { accessToken: string; refreshToken: string; accessMaxAge: number; refreshMaxAge: number },
): void {
  if (!config.auth.cookie.enabled) return;

  const base = {
    path: "/",
    sameSite: "lax" as const,
    secure: config.auth.cookie.secure,
    ...(config.auth.cookie.domain ? { domain: config.auth.cookie.domain } : {}),
  };

  reply.setCookie("access_token", tokens.accessToken, {
    ...base,
    httpOnly: true,
    maxAge: tokens.accessMaxAge,
  });
  reply.setCookie("refresh_token", tokens.refreshToken, {
    ...base,
    httpOnly: true,
    maxAge: tokens.refreshMaxAge,
    path: "/api",
  });

  // Readable by JS on purpose: double-submit CSRF token.
  reply.setCookie("csrf_token", randomToken(24), {
    ...base,
    httpOnly: false,
    maxAge: tokens.refreshMaxAge,
  });
}

export function clearAuthCookies(reply: FastifyReply, config: AppConfig): void {
  if (!config.auth.cookie.enabled) return;
  const base = {
    path: "/",
    sameSite: "lax" as const,
    secure: config.auth.cookie.secure,
    ...(config.auth.cookie.domain ? { domain: config.auth.cookie.domain } : {}),
  };
  reply.clearCookie("access_token", base);
  reply.clearCookie("refresh_token", { ...base, path: "/api" });
  reply.clearCookie("csrf_token", base);
}
