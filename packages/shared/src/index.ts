export * from "./errors";
export * from "./response";
export * from "./pagination";
export * from "./crypto";
export * from "./passwords";
export * from "./permissions";
export * from "./payments";
export * from "./queues";
export * from "./templates";
export * from "./redis";

export const API_VERSION = "v1";
export const API_PREFIX = "/api/v1";

export const AUDIT_ACTIONS = {
  AUTH_REGISTER: "auth.register",
  AUTH_LOGIN: "auth.login",
  AUTH_LOGIN_FAILED: "auth.login_failed",
  AUTH_LOGOUT: "auth.logout",
  AUTH_REFRESH: "auth.token_refresh",
  AUTH_PASSWORD_RESET_REQUESTED: "auth.password_reset_requested",
  AUTH_PASSWORD_RESET: "auth.password_reset",
  AUTH_EMAIL_VERIFIED: "auth.email_verified",
  AUTH_MFA_ENABLED: "auth.mfa_enabled",
  USER_CREATED: "user.created",
  USER_UPDATED: "user.updated",
  USER_DELETED: "user.deleted",
  ORG_CREATED: "organization.created",
  ORG_UPDATED: "organization.updated",
  ORG_MEMBER_ADDED: "organization.member_added",
  ORG_MEMBER_REMOVED: "organization.member_removed",
  ROLE_UPDATED: "role.updated",
  API_KEY_CREATED: "api_key.created",
  API_KEY_REVOKED: "api_key.revoked",
  SESSION_REVOKED: "session.revoked",
  PAYMENT_CREATED: "payment.created",
  PAYMENT_VERIFIED: "payment.verified",
  PAYMENT_REFUNDED: "payment.refunded",
  SUBSCRIPTION_UPDATED: "subscription.updated",
  WEBHOOK_ENDPOINT_CREATED: "webhook.endpoint_created",
  WEBHOOK_ENDPOINT_DELETED: "webhook.endpoint_deleted",
  WEBHOOK_REPLAYED: "webhook.replayed",
  FILE_UPLOADED: "file.uploaded",
  FILE_DELETED: "file.deleted",
  ADMIN_ACTION: "admin.action",
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];
