import { PaymentProvider, PaymentStatus, WebhookEventStatus, withTransaction } from "@backendos/database";
import { createPaymentAdapter, createRazorpayAdapter, createStripeAdapter } from "@backendos/providers";
import type { PaymentAdapter } from "@backendos/providers";
import {
  AUDIT_ACTIONS,
  BadRequestError,
  ConflictError,
  NotFoundError,
  PaymentError,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { PaginationQuery, PaymentProviderName } from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import {
  findIdempotentResponse,
  hashRequestBody,
  storeIdempotentResponse,
} from "../../lib/idempotency";
import type {
  CapturePaymentInput,
  CheckoutSessionInput,
  CreatePaymentInput,
  RefundPaymentInput,
} from "./schemas";

/** One adapter per app instance; constructing a vendor SDK is not cheap. */
const adapters = new WeakMap<FastifyInstance, PaymentAdapter>();

function adapterFor(app: FastifyInstance): PaymentAdapter {
  const cached = adapters.get(app);
  if (cached) return cached;
  // createPaymentAdapter throws ServiceUnavailableError naming the missing
  // variable when the configured provider has no credentials.
  const adapter = createPaymentAdapter(app.config);
  adapters.set(app, adapter);
  return adapter;
}

function toProviderEnum(name: PaymentProviderName): PaymentProvider {
  return name === "stripe" ? PaymentProvider.STRIPE : PaymentProvider.RAZORPAY;
}

export function toProviderStatus(status: string): PaymentStatus | undefined {
  const value = status.trim().toLowerCase();
  if (["captured", "paid", "succeeded", "success", "complete", "completed"].includes(value)) {
    return PaymentStatus.CAPTURED;
  }
  if (["authorized", "authorised"].includes(value)) return PaymentStatus.AUTHORIZED;
  if (["pending", "created", "processing"].includes(value)) return PaymentStatus.PENDING;
  if (["failed", "failure", "error", "canceled", "cancelled"].includes(value)) {
    return PaymentStatus.FAILED;
  }
  if (["refunded"].includes(value)) return PaymentStatus.REFUNDED;
  if (["partially_refunded"].includes(value)) return PaymentStatus.PARTIALLY_REFUNDED;
  return undefined;
}

export interface CreatedPayment {
  id: string;
  provider: PaymentProviderName;
  providerOrderId: string;
  amount: number;
  currency: string;
  status: string;
}

/** Creates a provider order and records it as a pending payment row. */
export async function createOrder(
  app: FastifyInstance,
  organizationId: string,
  userId: string,
  input: CreatePaymentInput,
  meta: RequestMetadata,
  idempotencyKey?: string,
): Promise<CreatedPayment> {
  const scope = `payments:${organizationId}`;
  if (idempotencyKey) {
    const previous = await findIdempotentResponse(app.prisma, scope, idempotencyKey);
    if (previous) return previous.body as CreatedPayment;
  }

  const adapter = adapterFor(app);
  const currency = input.currency ?? app.config.payments.currency;
  const order = await adapter.createOrder({
    amount: input.amount,
    currency,
    ...(input.receiptEmail ? { receiptEmail: input.receiptEmail } : {}),
    notes: { ...(input.metadata ?? {}), organizationId },
  });

  const payment = await withTransaction(app.prisma, async (tx) =>
    tx.payment.create({
      data: {
        organizationId,
        userId,
        provider: toProviderEnum(adapter.provider),
        providerOrderId: order.id,
        amount: input.amount,
        currency: order.currency || currency,
        status: toProviderStatus(order.status) ?? PaymentStatus.PENDING,
        description: input.description ?? null,
        idempotencyKey: idempotencyKey ?? null,
        metadata: (input.metadata ?? {}) as never,
      },
      select: { id: true, status: true },
    }),
  );

  const result: CreatedPayment = {
    id: payment.id,
    provider: adapter.provider,
    providerOrderId: order.id,
    amount: input.amount,
    currency: order.currency || currency,
    status: payment.status,
  };

  if (idempotencyKey) {
    await storeIdempotentResponse(
      app.prisma,
      scope,
      idempotencyKey,
      hashRequestBody(input),
      201,
      result,
    );
  }

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.PAYMENT_CREATED,
    resource: "payment",
    resourceId: payment.id,
    actorUserId: userId,
    organizationId,
    metadata: { provider: adapter.provider, amount: input.amount, currency },
    request: meta,
  });

  return result;
}

async function scopedPayment(app: FastifyInstance, organizationId: string, paymentId: string) {
  const payment = await app.prisma.payment.findFirst({ where: { id: paymentId, organizationId } });
  if (!payment) throw new NotFoundError("Payment");
  return payment;
}

/** Re-verifies the amount with the provider before marking a payment captured. */
export async function capture(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: CapturePaymentInput,
  meta: RequestMetadata,
): Promise<unknown> {
  const payment = await scopedPayment(app, organizationId, input.paymentId);
  if (payment.status === PaymentStatus.CAPTURED) {
    throw new ConflictError("Payment is already captured");
  }
  if (
    payment.status === PaymentStatus.FAILED ||
    payment.status === PaymentStatus.REFUNDED ||
    payment.status === PaymentStatus.CANCELLED
  ) {
    throw new ConflictError(`Payment cannot be captured from status ${payment.status}`);
  }

  const adapter = adapterFor(app);
  const reference = payment.providerPaymentId ?? payment.providerOrderId;
  if (!reference) throw new PaymentError("Payment has no provider reference");

  const current = await adapter.getPayment({ paymentId: reference });
  if (current.amount !== payment.amount) {
    // The client never states the amount: only the provider's figure counts.
    throw new PaymentError("Provider amount does not match the stored payment");
  }

  const alreadyCaptured = toProviderStatus(current.status) === PaymentStatus.CAPTURED;
  const captured = alreadyCaptured ? current : await adapter.capture({ paymentId: reference });

  const updated = await withTransaction(app.prisma, async (tx) =>
    tx.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.CAPTURED,
        providerPaymentId: captured.id || payment.providerPaymentId,
        paidAt: captured.capturedAt ?? new Date(),
        failureReason: null,
      },
      select: { id: true, status: true, amount: true, currency: true, paidAt: true },
    }),
  );

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.PAYMENT_VERIFIED,
    resource: "payment",
    resourceId: payment.id,
    actorUserId,
    organizationId,
    metadata: { provider: adapter.provider, amount: payment.amount },
    request: meta,
  });

  return updated;
}

/** Refunds at most the unrefunded balance, re-derived from the stored row. */
export async function refund(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: RefundPaymentInput,
  meta: RequestMetadata,
): Promise<unknown> {
  const payment = await scopedPayment(app, organizationId, input.paymentId);
  if (payment.status !== PaymentStatus.CAPTURED && payment.status !== PaymentStatus.PARTIALLY_REFUNDED) {
    throw new ConflictError("Only captured payments can be refunded");
  }

  const remaining = payment.amount - payment.refundedAmount;
  const amount = input.amount ?? remaining;
  if (amount <= 0 || amount > remaining) {
    throw new BadRequestError("Refund amount exceeds the refundable balance", { remaining });
  }

  const adapter = adapterFor(app);
  const reference = payment.providerPaymentId ?? payment.providerOrderId;
  if (!reference) throw new PaymentError("Payment has no provider reference");

  const result = await adapter.refund({
    paymentId: reference,
    amount,
    ...(input.reason ? { reason: input.reason } : {}),
  });

  const updated = await withTransaction(app.prisma, async (tx) => {
    const refundedAmount = payment.refundedAmount + result.amount;
    return tx.payment.update({
      where: { id: payment.id },
      data: {
        refundedAmount,
        status: refundedAmount >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED,
      },
      select: { id: true, status: true, amount: true, refundedAmount: true, currency: true },
    });
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.PAYMENT_REFUNDED,
    resource: "payment",
    resourceId: payment.id,
    actorUserId,
    organizationId,
    metadata: { amount, providerRefundId: result.id },
    request: meta,
  });

  return updated;
}

export async function createCheckoutSession(
  app: FastifyInstance,
  organizationId: string,
  input: CheckoutSessionInput,
): Promise<unknown> {
  const adapter = adapterFor(app);
  return adapter.createCheckoutSession({
    amount: input.amount,
    currency: input.currency ?? app.config.payments.currency,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    ...(input.productName ? { productName: input.productName } : {}),
    metadata: { ...(input.metadata ?? {}), organizationId },
  });
}

export async function listPayments(
  app: FastifyInstance,
  organizationId: string,
  query: PaginationQuery & { status?: string; provider?: string },
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where = {
    organizationId,
    ...(query.status ? { status: query.status as PaymentStatus } : {}),
    ...(query.provider ? { provider: toProviderEnum(query.provider as PaymentProviderName) } : {}),
  };
  const { skip, take } = toSkipTake(query);
  const [total, payments] = await Promise.all([
    app.prisma.payment.count({ where }),
    app.prisma.payment.findMany({ where, skip, take, orderBy: { createdAt: "desc" } }),
  ]);
  return { items: payments, pagination: buildPaginationMeta(total, query.page, query.limit) };
}

export async function getPayment(
  app: FastifyInstance,
  organizationId: string,
  paymentId: string,
): Promise<unknown> {
  return scopedPayment(app, organizationId, paymentId);
}

/**
 * Verifies and deduplicates an incoming provider event. Provider callbacks are
 * unauthenticated by design — the HMAC signature is the proof of origin.
 */
export async function handleProviderWebhook(
  app: FastifyInstance,
  provider: PaymentProviderName,
  payload: string,
  signature: string,
  timestamp: string | undefined,
  meta: RequestMetadata,
): Promise<{ acknowledged: boolean; duplicate?: boolean; eventType?: string }> {
  const adapter: PaymentAdapter =
    provider === "stripe" ? createStripeAdapter(app.config) : createRazorpayAdapter(app.config);

  if (!signature || !adapter.verifyWebhookSignature({ payload, signature, timestamp })) {
    throw new PaymentError("Invalid provider webhook signature");
  }

  const event = adapter.parseWebhookEvent({ payload, signature, timestamp });
  const enumProvider = toProviderEnum(provider);
  const existing = await app.prisma.webhookEvent.findUnique({
    where: { provider_externalId: { provider: enumProvider, externalId: event.eventId } },
    select: { id: true },
  });
  if (existing) return { acknowledged: true, duplicate: true };

  await app.prisma.webhookEvent.create({
    data: {
      provider: enumProvider,
      externalId: event.eventId,
      eventType: event.eventType,
      payload: event.payload as never,
      status: WebhookEventStatus.RECEIVED,
    },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: `payment.webhook.${provider}`,
    resource: "webhook_event",
    metadata: { provider, eventType: event.eventType, externalId: event.eventId },
    request: meta,
  });

  // Reconciliation happens in the worker so a slow provider never blocks the
  // acknowledgement. The event id makes the job safe to retry.
  return { acknowledged: true, eventType: event.eventType };
}
