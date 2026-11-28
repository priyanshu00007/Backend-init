/**
 * Local type declarations for the `razorpay` package.
 *
 * The published SDK does not expose consumable TypeScript types for the
 * resource methods this adapter relies on, so the surface we use is declared
 * here. Only the members actually called by the adapter are modelled; every
 * response keeps an index signature so raw provider payloads survive.
 */
declare module "razorpay" {
  export interface RazorpayNotes {
    [key: string]: string | undefined;
  }

  export interface RazorpayOrder {
    id: string;
    entity?: string;
    /** Amount in the currency's minor unit (paise). */
    amount: number;
    currency: string;
    receipt?: string;
    status?: string;
    notes?: RazorpayNotes;
    payment_capture?: number;
    created_at?: number;
    [key: string]: unknown;
  }

  export interface RazorpayOrderCreateParams {
    amount: number;
    currency: string;
    receipt?: string;
    notes?: RazorpayNotes;
    /** `1` makes Razorpay capture the payment automatically. */
    payment_capture?: number;
  }

  export interface RazorpayPayment {
    id: string;
    entity?: string;
    /** Amount in the currency's minor unit (paise). */
    amount: number;
    currency: string;
    status?: string;
    method?: string;
    captured?: boolean;
    order_id?: string;
    invoice_id?: string;
    notes?: RazorpayNotes;
    created_at?: number;
    error_code?: string;
    error_description?: string;
    error_reason?: string;
    [key: string]: unknown;
  }

  export interface RazorpayRefund {
    id: string;
    entity?: string;
    /** Amount in the currency's minor unit (paise). */
    amount: number;
    currency?: string;
    payment_id?: string;
    notes?: RazorpayNotes;
    status?: string;
    created_at?: number;
    [key: string]: unknown;
  }

  export interface RazorpayRefundParams {
    amount?: number;
    speed?: "normal" | "optimum";
    notes?: RazorpayNotes;
  }

  export interface RazorpaySubscription {
    id: string;
    entity?: string;
    plan_id?: string;
    customer_id?: string;
    status?: string;
    total_count?: number;
    quantity?: number;
    current_start?: number;
    current_end?: number;
    created_at?: number;
    [key: string]: unknown;
  }

  export interface RazorpaySubscriptionCreateParams {
    plan_id: string;
    customer_id: string;
    total_count?: number;
    quantity?: number;
    notes?: RazorpayNotes;
  }

  export interface RazorpayOrdersResource {
    create(params: RazorpayOrderCreateParams): Promise<RazorpayOrder>;
    fetch(orderId: string): Promise<RazorpayOrder>;
  }

  export interface RazorpayPaymentsResource {
    fetch(paymentId: string): Promise<RazorpayPayment>;
    /** POST /payments/:id/refund — the only refund entry point of the SDK. */
    refund(paymentId: string, params?: RazorpayRefundParams): Promise<RazorpayRefund>;
  }

  export interface RazorpayRefundsResource {
    fetch(refundId: string): Promise<RazorpayRefund>;
  }

  export interface RazorpaySubscriptionsResource {
    create(params: RazorpaySubscriptionCreateParams): Promise<RazorpaySubscription>;
    fetch(subscriptionId: string): Promise<RazorpaySubscription>;
    cancel(subscriptionId: string, cancelAtCycleEnd?: boolean): Promise<RazorpaySubscription>;
  }

  export interface RazorpayConfig {
    key_id?: string;
    key_secret?: string;
    headers?: Record<string, string>;
  }

  export default class Razorpay {
    constructor(config: RazorpayConfig);
    orders: RazorpayOrdersResource;
    payments: RazorpayPaymentsResource;
    refunds: RazorpayRefundsResource;
    subscriptions: RazorpaySubscriptionsResource;
  }
}
