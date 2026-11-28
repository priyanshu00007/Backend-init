import { paginationQuerySchema } from "@backendos/shared";
import { z } from "zod";
import { uuidSchema } from "../../lib/validation";

/** Event names are dotted identifiers such as `user.created` or `invoice.paid`. */
export const webhookEventNameSchema = z
  .string()
  .trim()
  .min(1, "Event name is required")
  .max(120)
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/,
    "Event names may only contain letters, digits, dots, colons, dashes and underscores",
  );

export const createEndpointSchema = z.object({
  url: z.string().trim().url("Must be a valid URL").max(2048),
  description: z.string().trim().max(280).optional(),
  events: z
    .array(webhookEventNameSchema)
    .min(1, "Subscribe to at least one event")
    .max(50),
  isActive: z.boolean().default(true),
});

export const listEndpointsQuerySchema = paginationQuerySchema.extend({
  isActive: z
    .preprocess((value) => {
      if (value === undefined || value === null || value === "") return undefined;
      if (typeof value === "boolean") return value;
      const normalized = String(value).trim().toLowerCase();
      if (["true", "1", "yes"].includes(normalized)) return true;
      if (["false", "0", "no"].includes(normalized)) return false;
      return undefined;
    }, z.boolean().optional())
    .optional(),
  event: webhookEventNameSchema.optional(),
});

export const listDeliveriesQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(["PENDING", "DELIVERING", "DELIVERED", "RETRYING", "FAILED", "DEAD"])
    .optional(),
  endpointId: uuidSchema.optional(),
});

export const testEndpointSchema = z
  .object({
    payload: z.record(z.unknown()).optional(),
  })
  .default({});

export type CreateEndpointInput = z.infer<typeof createEndpointSchema>;
export type ListEndpointsQuery = z.infer<typeof listEndpointsQuerySchema>;
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;
export type TestEndpointInput = z.infer<typeof testEndpointSchema>;
