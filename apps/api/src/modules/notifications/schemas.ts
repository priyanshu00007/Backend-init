import { paginationQuerySchema } from "@backendos/shared";
import { z } from "zod";

export const notificationChannelSchema = z.enum([
  "EMAIL",
  "SMS",
  "PUSH",
  "IN_APP",
  "WEBHOOK",
]);

export const sendNotificationSchema = z.object({
  userId: z.string().uuid(),
  channel: notificationChannelSchema,
  type: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(4000),
  to: z.string().trim().max(320).optional(),
  data: z.record(z.unknown()).optional(),
});

export const listNotificationsQuerySchema = paginationQuerySchema.extend({
  channel: notificationChannelSchema.optional(),
  status: z.enum(["PENDING", "SENT", "FAILED", "READ"]).optional(),
  unreadOnly: z
    .preprocess((value) => {
      if (value === undefined || value === null || value === "") return undefined;
      if (typeof value === "boolean") return value;
      return String(value).toLowerCase() === "true";
    }, z.boolean().optional())
    .optional(),
});

export type SendNotificationInput = z.infer<typeof sendNotificationSchema>;
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
