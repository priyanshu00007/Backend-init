/**
 * Provider contracts.
 *
 * These interfaces are the seam between the domain layer and every external
 * system (payment gateways, object storage, notification channels). The API
 * and the worker both depend on them, so a provider can be swapped without
 * touching business logic.
 */

import type { Readable } from "node:stream";
import type {
  PaymentProviderName,
  ProviderOrder,
  ProviderPayment,
  ProviderRefund,
  ProviderSubscription,
  VerifiedWebhook,
} from "@backendos/types";

/* -------------------------------------------------------------------------
 * Storage
 * ---------------------------------------------------------------------- */

export type FileVisibilityName = "PUBLIC" | "PRIVATE";

export interface StoredObject {
  key: string;
  bucket: string;
  size: number;
  contentType: string;
  etag?: string;
  checksum?: string;
  /** Absolute URL for public objects, `undefined` for private ones. */
  url?: string;
}

export interface StoragePutInput {
  key: string;
  body: Buffer | Uint8Array | Readable;
  contentType: string;
  size?: number;
  visibility: FileVisibilityName;
  metadata?: Record<string, string>;
}

export interface StorageGetResult {
  body: Buffer;
  contentType: string;
  size: number;
  etag?: string;
}

export interface MultipartPart {
  partNumber: number;
  etag: string;
}

/**
 * Provider-independent object storage.
 *
 * Implementations exist for S3 (and S3-compatible stores such as Cloudflare
 * R2) and for the local filesystem used in development and tests.
 */
export interface StorageDriver {
  readonly name: string;
  readonly bucket: string;
  /** True when objects are served from a public URL without a signature. */
  readonly publicBucket: boolean;

  put(input: StoragePutInput): Promise<StoredObject>;
  get(key: string): Promise<StorageGetResult>;
  getStream(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /** Time-limited download URL. */
  presignGet(key: string, expiresInSeconds?: number): Promise<string>;
  /** Time-limited upload URL. */
  presignPut(key: string, expiresInSeconds?: number, contentType?: string): Promise<string>;
  createMultipartUpload(key: string, contentType: string): Promise<{ uploadId: string }>;
  completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: MultipartPart[],
  ): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
  /** Absolute public URL for a key, when the driver supports public access. */
  publicUrl(key: string): string | undefined;
}

/* -------------------------------------------------------------------------
 * Notifications
 * ---------------------------------------------------------------------- */

export type NotificationChannelName = "EMAIL" | "SMS" | "PUSH" | "IN_APP" | "WEBHOOK";

export interface MessagePayload {
  /** Email address, phone number, device token or webhook URL. */
  to: string;
  subject?: string;
  html?: string;
  text?: string;
  /** Named template rendered by the provider (see @backendos/shared templates). */
  template?: string;
  variables?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

export interface MessageResult {
  provider: string;
  channel: NotificationChannelName;
  status: "sent" | "queued" | "failed";
  providerMessageId?: string;
  error?: string;
}

/** A single notification transport (console, SMTP, SES, Twilio, push, ...). */
export interface MessageDriver {
  readonly channel: NotificationChannelName;
  readonly provider: string;
  send(payload: MessagePayload): Promise<MessageResult>;
}

/** Routes a message to the driver registered for the requested channel. */
export interface NotificationDispatcher {
  send(channel: NotificationChannelName, payload: MessagePayload): Promise<MessageResult>;
}

/* -------------------------------------------------------------------------
 * Payments
 * ---------------------------------------------------------------------- */

export interface CreateOrderInput {
  /** Amount in the currency's minor unit (cents / paise). */
  amount: number;
  currency: string;
  receipt?: string;
  receiptEmail?: string;
  notes?: Record<string, string>;
  metadata?: Record<string, unknown>;
}

export interface CreateCheckoutSessionInput {
  amount: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  productName?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateCustomerInput {
  email: string;
  name?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateSubscriptionInput {
  customerId: string;
  priceId: string;
  seats?: number;
  trialDays?: number;
  metadata?: Record<string, unknown>;
}

export interface CancelSubscriptionInput {
  subscriptionId: string;
  /** Cancel at the end of the current period instead of immediately. */
  cancelAtPeriodEnd?: boolean;
}

/**
 * Payment gateway abstraction.
 *
 * Every provider adapter implements this contract, so the application layer
 * never branches on `if (provider === "stripe")`. Amounts are always in the
 * currency's minor unit.
 */
export interface PaymentAdapter {
  readonly provider: PaymentProviderName;
  /** `test` or `live` — adapters expose only one mode at a time. */
  readonly mode: "test" | "live";
  /** False when credentials are missing; the app then refuses to charge. */
  readonly configured: boolean;

  createOrder(input: CreateOrderInput): Promise<ProviderOrder>;
  capture(input: { paymentId: string }): Promise<ProviderPayment>;
  getPayment(input: { paymentId: string }): Promise<ProviderPayment>;
  refund(input: { paymentId: string; amount?: number; reason?: string }): Promise<ProviderRefund>;
  createCheckoutSession(input: CreateCheckoutSessionInput): Promise<{ url: string; sessionId?: string }>;
  createCustomer(input: CreateCustomerInput): Promise<{ id: string; email: string }>;
  createSubscription(input: CreateSubscriptionInput): Promise<ProviderSubscription>;
  cancelSubscription(input: CancelSubscriptionInput): Promise<ProviderSubscription>;
  /**
   * Verifies the provider signature over the raw request body.
   * Must use a constant-time comparison and reject stale timestamps.
   */
  verifyWebhookSignature(input: {
    payload: string | Buffer;
    signature: string;
    timestamp?: string;
  }): boolean;
  /** Verifies then normalises an incoming provider event. */
  parseWebhookEvent(input: {
    payload: string | Buffer;
    signature: string;
    timestamp?: string;
  }): VerifiedWebhook;
}
