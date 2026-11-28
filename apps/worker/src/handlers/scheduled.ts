/**
 * Scheduled queue handler.
 *
 * Scheduled jobs are the entry point for recurring work: they dispatch to
 * the very same maintenance handlers that the maintenance queue uses.
 */

import type { ScheduledJobData } from "@backendos/shared";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import {
  DEFAULT_AUDIT_RETENTION_DAYS,
  pruneAuditLogs,
  pruneIdempotencyKeys,
  pruneSessions,
  requeueStuckJobs,
} from "./maintenance";

export async function handleScheduled(
  job: Job<ScheduledJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const task = job.data.task;

  switch (task) {
    case "prune-sessions":
      await pruneSessions(ctx);
      return;
    case "prune-idempotency":
      await pruneIdempotencyKeys(ctx);
      return;
    case "prune-audit":
      await pruneAuditLogs(ctx, DEFAULT_AUDIT_RETENTION_DAYS);
      return;
    case "requeue-stuck-jobs":
      await requeueStuckJobs(ctx);
      return;
    default: {
      const unknown: string = task;
      ctx.logger.warn({ task: unknown }, "ignoring unknown scheduled task");
      return;
    }
  }
}
