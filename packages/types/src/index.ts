/**
 * Cross-cutting domain types. Deliberately free of runtime dependencies so
 * every package (and the frontend, if needed) can import them.
 */

export type UserRole = "SUPER_ADMIN" | "ADMIN" | "MANAGER" | "USER" | "CUSTOM";

export type SortOrder = "asc" | "desc";

export interface PaginatedResult<T> {
  items: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

/** Decoded access token payload. */
export interface AccessTokenPayload {
  sub: string;
  email: string;
  isSuperAdmin: boolean;
  /** Active organization for tenant-scoped requests. */
  org?: string;
  /** Role slug inside `org`. */
  role?: string;
  permissions?: string[];
  sid: string;
  type: "access";
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
}

export interface RefreshTokenPayload {
  sub: string;
  sid: string;
  type: "refresh";
  iat?: number;
  exp?: number;
}

/** The authenticated caller of a request. */
export interface AuthPrincipal {
  userId: string;
  email: string;
  sessionId: string | null;
  isSuperAdmin: boolean;
  /** Present for JWT sessions. */
  organizationId?: string;
  roleSlug?: string;
  permissions: string[];
  /** Present when authenticated with an API key. */
  apiKeyId?: string;
  authMethod: "jwt" | "api_key";
}

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  principal?: AuthPrincipal;
}

export type PaymentProviderName = "razorpay" | "stripe";

export interface Money {
  /** Minor units (cents / paise). */
  amount: number;
  currency: string;
}

export interface ProviderOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string;
  raw: unknown;
}

export interface ProviderPayment {
  id: string;
  orderId?: string;
  status: string;
  amount: number;
  currency: string;
  method?: string;
  capturedAt?: Date;
  raw: unknown;
}

export interface ProviderRefund {
  id: string;
  paymentId: string;
  amount: number;
  status: string;
  raw: unknown;
}

export interface ProviderSubscription {
  id: string;
  customerId?: string;
  status: string;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd: boolean;
  raw: unknown;
}

export interface VerifiedWebhook {
  /** External event id used for idempotency. */
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
}

export interface RequestMetadata {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}
