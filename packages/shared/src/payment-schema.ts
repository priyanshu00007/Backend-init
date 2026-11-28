import { z } from "zod";

export const paymentProviderSchema = z.enum(["razorpay", "stripe"]);
export const paymentStatusSchema = z.enum([
  "CREATED",
  "PENDING",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
  "CANCELLED",
]);
export const subscriptionStatusSchema = z.enum([
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "PAUSED",
  "CANCELLED",
  "EXPIRED",
]);

export const createPaymentSchema = z.object({
  provider: paymentProviderSchema,
  amount: z.number().int().positive(),
  currency: z.string().length(3).default("USD"),
  description: z.string().trim().optional(),
});

export const paymentIdempotencySchema = z.object({
  scope: z.string().min(1),
  key: z.string().min(1),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;