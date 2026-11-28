import { paginationQuerySchema } from "@backendos/shared";
import { z } from "zod";

export const createSubscriptionSchema = z.object({
  planCode: z.string().trim().min(1).max(100),
  priceId: z.string().trim().min(1).max(200),
  customerId: z.string().trim().min(1).max(200).optional(),
  seats: z.number().int().min(1).max(10_000).default(1),
  trialDays: z.number().int().min(0).max(365).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const cancelSubscriptionSchema = z.object({
  cancelAtPeriodEnd: z.boolean().default(true),
});

export const listSubscriptionsQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(["TRIALING", "ACTIVE", "PAST_DUE", "PAUSED", "CANCELLED", "EXPIRED"])
    .optional(),
});

export type CreateSubscriptionInput = z.infer<typeof createSubscriptionSchema>;
export type CancelSubscriptionInput = z.infer<typeof cancelSubscriptionSchema>;
export type ListSubscriptionsQuery = z.infer<typeof listSubscriptionsQuerySchema>;
