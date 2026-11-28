import { createHmac } from "node:crypto";
import { BadRequestError, ServiceUnavailableError, WebhookSignatureError, safeEqual, sha256Hex } from "@backendos/shared";
import type { AppConfig } from "@backendos/config";
import type {
  ProviderOrder,
  ProviderPayment,
  ProviderRefund,
  ProviderSubscription,
  VerifiedWebhook,
} from "@backendos/types";
import Razorpay from "razorpay";
import type {
  CancelSubscriptionInput,
  CreateCheckoutSessionInput,
  CreateCustomerInput,
  CreateOrderInput,
  CreateSubscriptionInput,
  PaymentAdapter,
} from "../contracts";

/** Razorpay bills subscriptions for a fixed number of billing cycles. */
const RAZORPAY_SUBSCRIPTION_TOTAL_COUNT = 12;

/**
 * Razorpay payment adapter.
 *
 * Razorpay auto-captures orders created with `payment_capture: 1`, so
 * "capture" here means "fetch the payment and confirm its captured state".
 */
export class RazorpayAdapter implements PaymentAdapter {
  readonly provider = "razorpay" as const;
  readonly mode: "test" | "live";
  readonly configured: boolean;

  private readonly client: Razorpay | undefined;
  private readonly webhookSecret: string | undefined;

  constructor(config: AppConfig) {
    this.mode = config.payments.razorpay.mode;
    this.webhookSecret = config.payments.razorpay.webhookSecret;

    const keyId = config.payments.razorpay.keyId;
    const keySecret = config.payments.razorpay.keySecret;
    this.configured = Boolean(keyId && keySecret);
    this.client =
      keyId && keySecret ? new Razorpay({ key_id: keyId, key_secret: keySecret }) : undefined;
  }

  private missingCredentialsMessage(): string {
    return this.mode === "live"
      ? "Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET (and RAZORPAY_WEBHOOK_SECRET for webhooks)."
      : "Razorpay is not configured. Set RAZORPAY_TEST_KEY_ID and RAZORPAY_TEST_KEY_SECRET (and RAZORPAY_TEST_WEBHOOK_SECRET for webhooks).";
  }

  private requireClient(): Razorpay {
    if (!this.client) throw new ServiceUnavailableError(this.missingCredentialsMessage());
    return this.client;
  }

  async createOrder(input: CreateOrderInput): Promise<ProviderOrder> {
    const razorpay = this.requireClient();

    const order = await razorpay.orders.create({
      amount: input.amount,
      currency: input.currency.toUpperCase(),
      ...(input.receipt ? { receipt: input.receipt } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      payment_capture: 1,
    });

    return {
      id: order.id,
      amount: order.amount,
      currency: order.currency.toUpperCase(),
      status: order.status ?? "created",
      receipt: order.receipt,
      raw: order,
    };
  }

  async capture(input: { paymentId: string }): Promise<ProviderPayment> {
    const razorpay = this.requireClient();
    const payment = await razorpay.payments.fetch(input.paymentId);
    return this.toProviderPayment(payment);
  }

  async getPayment(input: { paymentId: string }): Promise<ProviderPayment> {
    const razorpay = this.requireClient();
    const payment = await razorpay.payments.fetch(input.paymentId);
    return this.toProviderPayment(payment);
  }

  async refund(input: { paymentId: string; amount?: number; reason?: string }): Promise<ProviderRefund> {
    const razorpay = this.requireClient();

    // The classic SDK exposes refunds through the payment resource
    // (POST /payments/:id/refund); there is no `refunds.create`.
    const refund = await razorpay.payments.refund(input.paymentId, {
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      speed: "normal",
    });

    return {
      id: refund.id,
      paymentId: input.paymentId,
      amount: refund.amount,
      status: refund.status ?? "processed",
      raw: refund,
    };
  }

  async createCheckoutSession(
    _input: CreateCheckoutSessionInput,
  ): Promise<{ url: string; sessionId?: string }> {
    throw new ServiceUnavailableError(
      "Razorpay does not support hosted checkout sessions; use createOrder with the Razorpay Checkout JS SDK",
    );
  }

  async createCustomer(_input: CreateCustomerInput): Promise<{ id: string; email: string }> {
    throw new ServiceUnavailableError(
      "Razorpay does not provide customer objects; model customers in your own database",
    );
  }

  async createSubscription(input: CreateSubscriptionInput): Promise<ProviderSubscription> {
    const razorpay = this.requireClient();

    const subscription = await razorpay.subscriptions.create({
      plan_id: input.priceId,
      customer_id: input.customerId,
      total_count: RAZORPAY_SUBSCRIPTION_TOTAL_COUNT,
      quantity: input.seats ?? 1,
    });

    return {
      id: subscription.id,
      customerId: subscription.customer_id,
      status: subscription.status ?? "created",
      currentPeriodStart: subscription.current_start
        ? new Date(subscription.current_start * 1000)
        : undefined,
      currentPeriodEnd: subscription.current_end
        ? new Date(subscription.current_end * 1000)
        : undefined,
      cancelAtPeriodEnd: subscription.status === "cancelled",
      raw: subscription,
    };
  }

  async cancelSubscription(input: CancelSubscriptionInput): Promise<ProviderSubscription> {
    const razorpay = this.requireClient();
    const subscription = await razorpay.subscriptions.cancel(input.subscriptionId);

    return {
      id: subscription.id,
      customerId: subscription.customer_id,
      status: subscription.status ?? "cancelled",
      currentPeriodStart: subscription.current_start
        ? new Date(subscription.current_start * 1000)
        : undefined,
      currentPeriodEnd: subscription.current_end
        ? new Date(subscription.current_end * 1000)
        : undefined,
      cancelAtPeriodEnd: true,
      raw: subscription,
    };
  }

  verifyWebhookSignature(input: {
    payload: string | Buffer;
    signature: string;
    timestamp?: string;
  }): boolean {
    if (!this.webhookSecret) return false;
    if (!input.signature) return false;

    const body =
      typeof input.payload === "string" ? input.payload : input.payload.toString("utf8");
    const expected = createHmac("sha256", this.webhookSecret).update(body).digest("hex");
    return safeEqual(expected, input.signature);
  }

  parseWebhookEvent(input: {
    payload: string | Buffer;
    signature: string;
    timestamp?: string;
  }): VerifiedWebhook {
    if (!this.verifyWebhookSignature(input)) {
      throw new WebhookSignatureError("Invalid Razorpay webhook signature");
    }

    const body =
      typeof input.payload === "string" ? input.payload : input.payload.toString("utf8");

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new BadRequestError("Webhook payload is not valid JSON");
    }

    const payload = (parsed ?? {}) as Record<string, unknown>;
    const eventId = typeof payload.id === "string" && payload.id.length > 0
      ? payload.id
      : sha256Hex(body);
    const eventType = typeof payload.event === "string" ? payload.event : "unknown";

    return { eventId, eventType, payload };
  }

  private toProviderPayment(payment: {
    id: string;
    amount: number;
    currency: string;
    status?: string;
    method?: string;
    order_id?: string;
    created_at?: number;
    notes?: Record<string, string | undefined>;
  }): ProviderPayment {
    return {
      id: payment.id,
      orderId: payment.order_id ?? payment.notes?.orderId,
      status: payment.status ?? "unknown",
      amount: payment.amount,
      currency: payment.currency.toUpperCase(),
      method: payment.method,
      capturedAt: payment.created_at ? new Date(payment.created_at * 1000) : undefined,
      raw: payment,
    };
  }
}

/** Creates a Razorpay adapter from the validated application configuration. */
export function createRazorpayAdapter(config: AppConfig): PaymentAdapter {
  return new RazorpayAdapter(config);
}
