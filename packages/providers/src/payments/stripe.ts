import { ServiceUnavailableError, WebhookSignatureError } from "@backendos/shared";
import type { AppConfig } from "@backendos/config";
import type {
  ProviderOrder,
  ProviderPayment,
  ProviderRefund,
  ProviderSubscription,
  VerifiedWebhook,
} from "@backendos/types";
import Stripe from "stripe";
import type {
  CancelSubscriptionInput,
  CreateCheckoutSessionInput,
  CreateCustomerInput,
  CreateOrderInput,
  CreateSubscriptionInput,
  PaymentAdapter,
} from "../contracts";

/**
 * Stripe pins the API version per request. The value below is the version the
 * adapter is written against; the SDK types only describe its own latest
 * version, so the literal is asserted explicitly.
 */
const STRIPE_API_VERSION = "2024-09-30" as unknown as Stripe.LatestApiVersion;

const STRIPE_REFUND_REASONS = {
  duplicate: "duplicate",
  fraudulent: "fraudulent",
  requested_by_customer: "requested_by_customer",
} as const;

type StripeRefundReason = (typeof STRIPE_REFUND_REASONS)[keyof typeof STRIPE_REFUND_REASONS];

/** Maps an application reason onto the three values Stripe accepts. */
export function mapStripeRefundReason(reason?: string): StripeRefundReason {
  const normalized = (reason ?? "").trim().toLowerCase();
  switch (normalized) {
    case "duplicate":
      return STRIPE_REFUND_REASONS.duplicate;
    case "fraudulent":
    case "fraud":
      return STRIPE_REFUND_REASONS.fraudulent;
    default:
      return STRIPE_REFUND_REASONS.requested_by_customer;
  }
}

/** Stripe metadata only accepts string values. */
function toStripeMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (!metadata) return undefined;
  const entries = Object.entries(metadata)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => [key, String(value)] as const);
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries);
}

/**
 * Stripe payment adapter.
 *
 * Amounts are always passed through unchanged: they are already minor units
 * (cents) as far as this adapter is concerned.
 */
export class StripeAdapter implements PaymentAdapter {
  readonly provider = "stripe" as const;
  readonly mode: "test" | "live";
  readonly configured: boolean;

  private readonly client: Stripe | undefined;
  private readonly webhookSecret: string | undefined;
  private readonly toleranceSeconds: number;

  constructor(config: AppConfig) {
    this.mode = config.payments.stripe.mode;
    this.webhookSecret = config.payments.stripe.webhookSecret;
    this.toleranceSeconds = config.webhooks.toleranceSeconds;

    const secretKey = config.payments.stripe.secretKey;
    this.configured = Boolean(secretKey);
    this.client = secretKey
      ? new Stripe(secretKey, {
          apiVersion: STRIPE_API_VERSION,
          maxNetworkRetries: 2,
          timeout: 20_000,
        })
      : undefined;
  }

  /** Env var names that must be set for the adapter to work. */
  private missingCredentialsMessage(): string {
    return this.mode === "live"
      ? "Stripe is not configured. Set STRIPE_SECRET_KEY (and STRIPE_WEBHOOK_SECRET for webhooks)."
      : "Stripe is not configured. Set STRIPE_TEST_SECRET_KEY (and STRIPE_TEST_WEBHOOK_SECRET for webhooks).";
  }

  private requireClient(): Stripe {
    if (!this.client) throw new ServiceUnavailableError(this.missingCredentialsMessage());
    return this.client;
  }

  async createOrder(input: CreateOrderInput): Promise<ProviderOrder> {
    const stripe = this.requireClient();
    const metadata = toStripeMetadata(input.metadata);

    const intent = await stripe.paymentIntents.create({
      amount: input.amount,
      currency: input.currency.toLowerCase(),
      ...(input.receiptEmail ? { receipt_email: input.receiptEmail } : {}),
      ...(metadata ? { metadata } : {}),
      automatic_payment_methods: { enabled: true },
    });

    return {
      id: intent.id,
      amount: intent.amount,
      currency: intent.currency.toUpperCase(),
      status: intent.status,
      receipt: intent.id,
      raw: intent,
    };
  }

  async capture(input: { paymentId: string }): Promise<ProviderPayment> {
    const stripe = this.requireClient();
    const retrieved = await stripe.paymentIntents.retrieve(input.paymentId);
    const intent =
      retrieved.status === "requires_capture"
        ? await stripe.paymentIntents.capture(input.paymentId)
        : retrieved;

    return this.toProviderPayment(intent);
  }

  async getPayment(input: { paymentId: string }): Promise<ProviderPayment> {
    const stripe = this.requireClient();
    const intent = await stripe.paymentIntents.retrieve(input.paymentId);
    return this.toProviderPayment(intent);
  }

  async refund(input: { paymentId: string; amount?: number; reason?: string }): Promise<ProviderRefund> {
    const stripe = this.requireClient();
    const refund = await stripe.refunds.create({
      payment_intent: input.paymentId,
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      reason: mapStripeRefundReason(input.reason),
    });

    return {
      id: refund.id,
      paymentId: input.paymentId,
      amount: refund.amount,
      status: refund.status ?? "pending",
      raw: refund,
    };
  }

  async createCheckoutSession(
    input: CreateCheckoutSessionInput,
  ): Promise<{ url: string; sessionId?: string }> {
    const stripe = this.requireClient();
    const metadata = toStripeMetadata(input.metadata);

    const session = await stripe.checkout.sessions.create({
      line_items: [
        {
          price_data: {
            currency: input.currency.toLowerCase(),
            unit_amount: input.amount,
            product_data: { name: input.productName ?? "Payment" },
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      ...(metadata ? { metadata } : {}),
    });

    if (!session.url) {
      throw new ServiceUnavailableError("Stripe did not return a checkout URL for this session");
    }

    return { url: session.url, sessionId: session.id };
  }

  async createCustomer(input: CreateCustomerInput): Promise<{ id: string; email: string }> {
    const stripe = this.requireClient();
    const metadata = toStripeMetadata(input.metadata);

    const customer = await stripe.customers.create({
      email: input.email,
      ...(input.name ? { name: input.name } : {}),
      ...(metadata ? { metadata } : {}),
    });

    return { id: customer.id, email: customer.email ?? input.email };
  }

  async createSubscription(input: CreateSubscriptionInput): Promise<ProviderSubscription> {
    const stripe = this.requireClient();
    const metadata = toStripeMetadata(input.metadata);

    const subscription = await stripe.subscriptions.create({
      customer: input.customerId,
      items: [{ price: input.priceId }],
      ...(metadata ? { metadata } : {}),
      ...(input.trialDays !== undefined ? { trial_period_days: input.trialDays } : {}),
    });

    return {
      id: subscription.id,
      customerId:
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer.id,
      status: subscription.status,
      currentPeriodStart: new Date(subscription.current_period_start * 1000),
      currentPeriodEnd: new Date(subscription.current_period_end * 1000),
      cancelAtPeriodEnd: subscription.cancel_at_period_end,
      raw: subscription,
    };
  }

  async cancelSubscription(input: CancelSubscriptionInput): Promise<ProviderSubscription> {
    const stripe = this.requireClient();
    const subscription = await stripe.subscriptions.retrieve(input.subscriptionId);

    const updated = input.cancelAtPeriodEnd
      ? await stripe.subscriptions.update(input.subscriptionId, { cancel_at_period_end: true })
      : await stripe.subscriptions.cancel(input.subscriptionId);

    return {
      id: updated.id,
      customerId:
        typeof updated.customer === "string" ? updated.customer : updated.customer.id,
      status: updated.status,
      currentPeriodStart: new Date(updated.current_period_start * 1000),
      currentPeriodEnd: new Date(updated.current_period_end * 1000),
      cancelAtPeriodEnd: updated.cancel_at_period_end || subscription.cancel_at_period_end,
      raw: updated,
    };
  }

  verifyWebhookSignature(input: {
    payload: string | Buffer;
    signature: string;
    timestamp?: string;
  }): boolean {
    // Signature verification only needs the webhook secret, so it keeps
    // working even when the API key is missing.
    if (!this.webhookSecret) return false;
    if (!input.signature) return false;

    try {
      // The `stripe-signature` header already carries its own timestamp, so the
      // separate `timestamp` argument is intentionally ignored here.
      Stripe.webhooks.constructEvent(
        input.payload,
        input.signature,
        this.webhookSecret,
        this.toleranceSeconds,
      );
      return true;
    } catch {
      return false;
    }
  }

  parseWebhookEvent(input: {
    payload: string | Buffer;
    signature: string;
    timestamp?: string;
  }): VerifiedWebhook {
    if (!this.webhookSecret) {
      throw new WebhookSignatureError("Stripe webhook verification is not configured");
    }

    let event: Stripe.Event;
    try {
      event = Stripe.webhooks.constructEvent(
        input.payload,
        input.signature,
        this.webhookSecret,
        this.toleranceSeconds,
      );
    } catch {
      throw new WebhookSignatureError("Invalid Stripe webhook signature");
    }

    return {
      eventId: event.id,
      eventType: event.type,
      payload: event as unknown as Record<string, unknown>,
    };
  }

  private toProviderPayment(intent: Stripe.PaymentIntent): ProviderPayment {
    const method =
      typeof intent.payment_method === "string"
        ? intent.payment_method
        : (intent.payment_method?.type ?? undefined);

    return {
      id: intent.id,
      orderId: intent.metadata?.orderId ?? undefined,
      status: intent.status,
      amount: intent.amount,
      currency: intent.currency.toUpperCase(),
      method,
      capturedAt: intent.status === "succeeded" ? new Date(intent.created * 1000) : undefined,
      raw: intent,
    };
  }
}

/** Creates a Stripe adapter from the validated application configuration. */
export function createStripeAdapter(config: AppConfig): PaymentAdapter {
  return new StripeAdapter(config);
}
