import { z } from "zod";
import { paginationQuerySchema } from "@backendos/shared";

/** Maximum chargeable amount (8 digits), matching the largest common minor unit. */
const MAX_MINOR_AMOUNT = 99_999_999;

const currencySchema = z
  .string()
  .trim()
  .length(3, "Currency must be a 3-letter ISO code")
  .regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter ISO code")
  .transform((value) => value.toUpperCase());

const metadataSchema = z.record(z.unknown()).optional();

export const createPaymentSchema = z.object({
  /** Amount in the currency's minor unit (cents / paise). */
  amount: z.number().int().positive().max(MAX_MINOR_AMOUNT),
  currency: currencySchema.optional(),
  description: z.string().trim().max(255).optional(),
  receiptEmail: z.string().trim().email().max(254).optional(),
  metadata: metadataSchema,
});

export const capturePaymentSchema = z.object({
  paymentId: z.string().uuid("Must be a valid payment identifier"),
});

export const refundPaymentSchema = z.object({
  paymentId: z.string().uuid("Must be a valid payment identifier"),
  /** Amount in the currency's minor unit. Defaults to the full refundable balance. */
  amount: z.number().int().positive().max(MAX_MINOR_AMOUNT).optional(),
  reason: z
    .enum(["duplicate", "fraudulent", "requested_by_customer"])
    .optional(),
});

export const listPaymentsSchema = paginationQuerySchema.extend({
  status: z
    .enum([
      "CREATED",
      "PENDING",
      "AUTHORIZED",
      "CAPTURED",
      "FAILED",
      "REFUNDED",
      "PARTIALLY_REFUNDED",
      "CANCELLED",
    ])
    .optional(),
  provider: z.enum(["razorpay", "stripe"]).optional(),
});

export const checkoutSessionSchema = z.object({
  amount: z.number().int().positive().max(MAX_MINOR_AMOUNT),
  currency: currencySchema.optional(),
  successUrl: z.string().url().max(2048),
  cancelUrl: z.string().url().max(2048),
  productName: z.string().trim().max(200).optional(),
  metadata: metadataSchema,
});

export const webhookParamsSchema = z.object({
  provider: z.enum(["razorpay", "stripe"]),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type CapturePaymentInput = z.infer<typeof capturePaymentSchema>;
export type RefundPaymentInput = z.infer<typeof refundPaymentSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsSchema>;
export type CheckoutSessionInput = z.infer<typeof checkoutSessionSchema>;
