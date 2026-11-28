/**
 * Maintenance queue handler.
 *
 * The individual tasks are also used by the scheduled queue, which simply
 * dispatches to the same functions.
 */

import { JobStatus } from "@backendos/database";
import { ALL_QUEUES, DEFAULT_JOB_OPTIONS, type MaintenanceJobData, type QueueName } from "@backendos/shared";
import { UnrecoverableError, type Job } from "bullmq";
import type { WorkerContext } from "../context";
import { REQUEUE_JOB_ID_PREFIX, toJsonValue } from "../jobs";

/** Audit logs older than this are pruned when no explicit age is given. */
export const DEFAULT_AUDIT_RETENTION_DAYS = 90;

/** A background job is considered stuck after this many minutes. */
export const STUCK_JOB_MINUTES = 15;

const MAX_REQUEUED_JOBS = 100;

export async function handleMaintenance(
  job: Job<MaintenanceJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const { task, olderThanDays } = job.data;

  switch (task) {
    case "prune-sessions":
      await pruneSessions(ctx);
      return;
    case "prune-idempotency":
      await pruneIdempotencyKeys(ctx);
      return;
    case "prune-audit":
      await pruneAuditLogs(ctx, olderThanDays ?? DEFAULT_AUDIT_RETENTION_DAYS);
      return;
    case "requeue-stuck-jobs":
      await requeueStuckJobs(ctx);
      return;
    default: {
      const unknown: string = task;
      throw new UnrecoverableError(`Unknown maintenance task: ${unknown}`);
    }
  }
}

/** Deletes sessions that expired or that were revoked. */
export async function pruneSessions(ctx: WorkerContext): Promise<number> {
  const now = new Date();
  const result = await ctx.prisma.session.deleteMany({
    where: {
      OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }],
    },
  });

  ctx.logger.info({ deleted: result.count }, "pruned sessions");
  return result.count;
}

/** Deletes idempotency keys whose retention period elapsed. */
export async function pruneIdempotencyKeys(ctx: WorkerContext): Promise<number> {
  const now = new Date();
  const result = await ctx.prisma.idempotencyKey.deleteMany({
    where: { expiresAt: { lt: now } },
  });

  ctx.logger.info({ deleted: result.count }, "pruned idempotency keys");
  return result.count;
}

/** Deletes audit logs older than the given number of days. */
export async function pruneAuditLogs(ctx: WorkerContext, olderThanDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const result = await ctx.prisma.auditLog.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });

  ctx.logger.info({ deleted: result.count, olderThanDays }, "pruned audit logs");
  return result.count;
}

/**
 * Re-queues background jobs that stayed in ACTIVE state (the worker died
 * while processing them). The re-queued job carries the id of the original
 * `background_jobs` row, so the bookkeeping continues in the same row and
 * repeated maintenance runs never create duplicates.
 */
export async function requeueStuckJobs(ctx: WorkerContext): Promise<number> {
  const cutoff = new Date(Date.now() - STUCK_JOB_MINUTES * 60 * 1000);
  const stuck = await ctx.prisma.backgroundJob.findMany({
    where: { status: JobStatus.ACTIVE, startedAt: { lt: cutoff } },
    orderBy: { startedAt: "asc" },
    take: MAX_REQUEUED_JOBS,
  });

  let requeued = 0;

  for (const row of stuck) {
    if (!isQueueName(row.queue)) {
      ctx.logger.warn({ backgroundJobId: row.id, queue: row.queue }, "unknown queue, skipping");
      continue;
    }

    const queue = ctx.queues.get(row.queue);
    if (!queue) {
      ctx.logger.warn({ backgroundJobId: row.id, queue: row.queue }, "queue is not registered");
      continue;
    }

    const options = DEFAULT_JOB_OPTIONS[row.queue];
    const bullJobId = `${REQUEUE_JOB_ID_PREFIX}${row.id}`;

    await queue.add(row.name, toJsonValue(row.payload), {
      jobId: bullJobId,
      attempts: options.attempts,
      backoff: { type: "exponential", delay: options.backoffMs },
    });

    await ctx.prisma.backgroundJob.update({
      where: { id: row.id },
      data: {
        status: JobStatus.QUEUED,
        jobId: bullJobId,
        lastError: "re-queued by the maintenance task",
        finishedAt: null,
      },
    });

    requeued += 1;
  }

  ctx.logger.info({ requeued }, "re-queued stuck background jobs");
  return requeued;
}

function isQueueName(value: string): value is QueueName {
  return (ALL_QUEUES as string[]).includes(value);
}
