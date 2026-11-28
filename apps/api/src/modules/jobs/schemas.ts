import { ALL_QUEUES, paginationQuerySchema } from "@backendos/shared";
import type { QueueName } from "@backendos/shared";
import { z } from "zod";

export const queueNameSchema = z.enum(ALL_QUEUES as [QueueName, ...QueueName[]]);

export const listJobsQuerySchema = paginationQuerySchema.extend({
  queue: queueNameSchema.optional(),
  status: z.enum(["QUEUED", "ACTIVE", "COMPLETED", "FAILED"]).optional(),
});

export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;
