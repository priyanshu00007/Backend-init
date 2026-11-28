/**
 * Analytics queue handler.
 *
 * Stores the event in `analytics_events`. The row id is derived from the
 * BullMQ job id, so a re-run of the same job updates the existing row
 * instead of inserting a duplicate.
 */

import type { AnalyticsJobData } from "@backendos/shared";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import { deterministicUuid, toJsonValue } from "../jobs";

export async function handleAnalytics(
  job: Job<AnalyticsJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const { eventName, organizationId, userId, properties } = job.data;
  const id = deterministicUuid(`analytics:${String(job.id ?? job.name)}`);

  await ctx.prisma.analyticsEvent.upsert({
    where: { id },
    create: {
      id,
      name: eventName,
      ...(organizationId ? { organizationId } : {}),
      ...(userId ? { userId } : {}),
      properties: toJsonValue(properties ?? {}),
    },
    update: {},
  });

  ctx.logger.debug({ eventName, analyticsEventId: id }, "analytics event recorded");
}
