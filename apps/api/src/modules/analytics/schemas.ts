import { z } from "zod";

export const trackEventSchema = z.object({
  eventName: z
    .string()
    .trim()
    .min(1, "Event name is required")
    .max(120)
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/,
      "Event names may only contain letters, digits, dots, colons, dashes and underscores",
    ),
  properties: z.record(z.unknown()).optional(),
});

export const analyticsSummaryQuerySchema = z.object({
  /** Size of the window in days when no explicit range is given. */
  days: z.coerce.number().int().min(1).max(365).default(7),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type TrackEventInput = z.infer<typeof trackEventSchema>;
export type AnalyticsSummaryQuery = z.infer<typeof analyticsSummaryQuerySchema>;
