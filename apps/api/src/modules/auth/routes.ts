import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { clearAuthCookies, setAuthCookies } from "../../lib/cookies";
import { issueSession } from "../../lib/session";
import { requestMetadata, requirePrincipal } from "../../lib/request";
import { sendSuccess } from "../../lib/http";
import { signAccessToken } from "../../lib/tokens";
import {
  changePassword,
  confirmMfa,
  disableMfa,
  getMe,
  loginUser,
  loginWithMfa,
  logoutSession,
  refreshSession,
  registerUser,
  resendVerification,
  requestPasswordReset,
  resetPassword,
  startMfaSetup,
  updateProfile,
  verifyEmail,
} from "./service";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  mfaConfirmSchema,
  mfaVerifySchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
} from "./schemas";

const tokenQuerySchema = z.object({ token: z.string().min(10).max(2000) });

const authRateLimit = (app: FastifyInstance) => ({
  rateLimit: {
    max: app.config.rateLimit.authMax,
    timeWindow: app.config.rateLimit.authWindow,
  },
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/register",
    { config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Register a new account" } },
    async (request, reply) => {
      const input = registerSchema.parse(request.body);
      const result = await registerUser(app, input, requestMetadata(request));

      setAuthCookies(reply, app.config, {
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken,
        refreshMaxAge: Math.floor((result.tokens.refreshTokenExpiresAt.getTime() - Date.now()) / 1000),
        accessMaxAge: result.tokens.accessTokenExpiresIn,
      });

      return sendSuccess(
        reply,
        {
          user: result.user,
          tokens: {
            accessToken: result.tokens.accessToken,
            refreshToken: result.tokens.refreshToken,
            tokenType: "Bearer",
            expiresIn: result.tokens.accessTokenExpiresIn,
          },
          memberships: result.memberships,
        },
        { status: 201, message: "Account created" },
      );
    },
  );

  app.post(
    "/login",
    { config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Log in with email and password" } },
    async (request, reply) => {
      const input = loginSchema.parse(request.body);
      const result = await loginUser(app, input, requestMetadata(request));

      setAuthCookies(reply, app.config, {
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken,
        refreshMaxAge: Math.floor((result.tokens.refreshTokenExpiresAt.getTime() - Date.now()) / 1000),
        accessMaxAge: result.tokens.accessTokenExpiresIn,
      });

      return sendSuccess(reply, {
        user: result.user,
        tokens: {
          accessToken: result.tokens.accessToken,
          refreshToken: result.tokens.refreshToken,
          tokenType: "Bearer",
          expiresIn: result.tokens.accessTokenExpiresIn,
        },
        memberships: result.memberships,
      });
    },
  );

  app.post(
    "/login/mfa",
    { config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Complete login with an MFA code" } },
    async (request, reply) => {
      const input = mfaVerifySchema.parse(request.body);
      const result = await loginWithMfa(app, input, requestMetadata(request));
      return sendSuccess(reply, {
        user: result.user,
        tokens: {
          accessToken: result.tokens.accessToken,
          refreshToken: result.tokens.refreshToken,
          tokenType: "Bearer",
          expiresIn: result.tokens.accessTokenExpiresIn,
        },
        memberships: result.memberships,
      });
    },
  );

  app.post(
    "/refresh",
    { config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Rotate the refresh token" } },
    async (request, reply) => {
      const input = refreshSchema.parse(request.body ?? {});
      const token = input.refreshToken ?? request.cookies?.["refresh_token"];
      if (!token) {
        return sendSuccess(reply, { error: "missing_refresh_token" }, { status: 400 });
      }

      const result = await refreshSession(app, token, requestMetadata(request));

      setAuthCookies(reply, app.config, {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        accessMaxAge: result.expiresIn,
        refreshMaxAge: app.config.auth.refreshTokenTtlSeconds,
      });

      return sendSuccess(reply, {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        tokenType: "Bearer",
        expiresIn: result.expiresIn,
        user: result.user,
      });
    },
  );

  app.post(
    "/logout",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Revoke the current session" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const input = logoutSchema.parse(request.body ?? {});
      const result = await logoutSession(app, input, principal, requestMetadata(request));
      clearAuthCookies(reply, app.config);
      return sendSuccess(reply, result, { message: "Signed out" });
    },
  );

  app.get(
    "/verify-email",
    { schema: { tags: ["Auth"], summary: "Verify an email address via token" } },
    async (request, reply) => {
      const { token } = tokenQuerySchema.parse(request.query);
      const user = await verifyEmail(app, token);
      return sendSuccess(reply, { user }, { message: "Email verified" });
    },
  );

  app.post(
    "/resend-verification",
    { preHandler: app.authenticate, config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Resend the verification email" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      await resendVerification(app, principal.userId);
      return sendSuccess(reply, { queued: true }, { message: "Verification email queued" });
    },
  );

  app.post(
    "/forgot-password",
    { config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Request a password reset link" } },
    async (request, reply) => {
      const { email } = forgotPasswordSchema.parse(request.body);
      await requestPasswordReset(app, email);
      return sendSuccess(
        reply,
        { queued: true },
        { message: "If the account exists, a reset link has been sent" },
      );
    },
  );

  app.post(
    "/reset-password",
    { config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Reset a password using a token" } },
    async (request, reply) => {
      const input = resetPasswordSchema.parse(request.body);
      await resetPassword(app, input, requestMetadata(request));
      return sendSuccess(reply, { reset: true }, { message: "Password updated" });
    },
  );

  app.post(
    "/change-password",
    { preHandler: app.authenticate, config: authRateLimit(app), schema: { tags: ["Auth"], summary: "Change the current password" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const input = changePasswordSchema.parse(request.body);
      await changePassword(app, principal.userId, input, principal.sessionId);
      return sendSuccess(reply, { updated: true }, { message: "Password changed" });
    },
  );

  app.post(
    "/mfa/setup",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Start MFA (TOTP) enrolment" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const result = await startMfaSetup(app, principal.userId);
      return sendSuccess(reply, result, { message: "Scan the QR code, then confirm with a code" });
    },
  );

  app.post(
    "/mfa/confirm",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Confirm MFA enrolment" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { code } = mfaConfirmSchema.parse(request.body);
      const result = await confirmMfa(app, principal.userId, code);
      return sendSuccess(reply, result, { message: "MFA enabled" });
    },
  );

  app.post(
    "/mfa/disable",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Disable MFA" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { code } = mfaConfirmSchema.parse(request.body);
      const result = await disableMfa(app, principal.userId, code);
      return sendSuccess(reply, result, { message: "MFA disabled" });
    },
  );

  app.get(
    "/me",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Current user, memberships and permissions" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const result = await getMe(app, principal.userId);
      return sendSuccess(reply, result);
    },
  );

  app.patch(
    "/me",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Update the current profile" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const input = updateProfileSchema.parse(request.body);
      const user = await updateProfile(app, principal.userId, input);
      return sendSuccess(reply, { user }, { message: "Profile updated" });
    },
  );

  // Exposes the current access token bound to an explicit organization.
  app.post(
    "/token/organization",
    { preHandler: app.authenticate, schema: { tags: ["Auth"], summary: "Exchange for an organization-scoped access token" } },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { organizationId } = z.object({ organizationId: z.string().uuid() }).parse(request.body);
      if (!principal.sessionId) {
        return sendSuccess(reply, { error: "api_key_sessions_are_fixed" }, { status: 400 });
      }

      const membership = await app.prisma.membership.findUnique({
        where: { userId_organizationId: { userId: principal.userId, organizationId } },
        include: { role: { include: { permissions: { include: { permission: true } } } } },
      });
      if (!membership || membership.status !== "ACTIVE") {
        return sendSuccess(reply, { error: "not_a_member" }, { status: 403 });
      }

      const accessToken = signAccessToken(app.config.auth, {
        userId: principal.userId,
        email: principal.email,
        isSuperAdmin: principal.isSuperAdmin,
        sessionId: principal.sessionId,
        organizationId,
        roleSlug: membership.role.slug,
        permissions: membership.role.permissions.map((rp) => rp.permission.key),
      });

      return sendSuccess(reply, {
        accessToken,
        tokenType: "Bearer",
        expiresIn: app.config.auth.accessTokenTtlSeconds,
        organizationId,
        roleSlug: membership.role.slug,
      });
    },
  );

  // Keeps `issueSession` referenced for future device-bound flows.
  void issueSession;
}
