/**
 * Job bookkeeping and metric helpers shared by every queue worker.
 *
 * Every job that reaches a handler is mirrored into the `background_jobs`
 * table: the row is created as QUEUED when processing starts and moved to
 * COMPLETED or FAILED afterwards. The row id is derived deterministically
 * from the BullMQ job id, which makes the bookkeeping itself idempotent:
 * re-running a job never creates a second row.
 */

import { JobStatus, Prisma } from "@backendos/database";
import { sha256Hex, type QueueName } from "@backendos/shared";
import type { Job } from "bullmq";
import type { WorkerContext } from "./context";

/** Prefix used for BullMQ job ids created by the "requeue-stuck-jobs" task. */
export const REQUEUE_JOB_ID_PREFIX = "requeue-";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ERROR_LENGTH = 2000;

export type JobOutcome = "completed" | "failed" | "skipped";

/** Maps an arbitrary seed to a stable UUID (Postgres `uuid` column). */
export function deterministicUuid(seed: string): string {
  const hex = sha256Hex(seed).slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const joined = hex.join("");
  return [
    joined.slice(0, 8),
    joined.slice(8, 12),
    joined.slice(12, 16),
    joined.slice(16, 20),
    joined.slice(20, 32),
  ].join("-");
}

/**
 * Resolves the `background_jobs` row id for a BullMQ job.
 *
 * Re-queued jobs carry the original row id in their BullMQ job id, so the
 * same row is reused instead of creating a duplicate.
 */
export function resolveBackgroundJobId(queue: QueueName, bullJobId: string): string {
  if (bullJobId.startsWith(REQUEUE_JOB_ID_PREFIX)) {
    const candidate = bullJobId.slice(REQUEUE_JOB_ID_PREFIX.length);
    if (UUID_PATTERN.test(candidate)) return candidate;
  }
  return deterministicUuid(`${queue}:${bullJobId}`);
}

/** Converts an arbitrary payload into a value Prisma accepts for `Json`. */
export function toJsonValue(value: unknown): Prisma.InputJsonValue {
  const serialised = JSON.stringify(value ?? {});
  if (serialised === undefined) return {};
  return JSON.parse(serialised) as Prisma.InputJsonValue;
}

export interface JobRecordInput {
  queue: QueueName;
  jobId: string;
  name: string;
  payload: unknown;
  attempts: number;
}

/** Creates (or re-arms) the `background_jobs` row for a job. */
export async function recordJobStart(
  ctx: WorkerContext,
  record: JobRecordInput,
): Promise<string> {
  const id = resolveBackgroundJobId(record.queue, record.jobId);
  const now = new Date();

  await ctx.prisma.backgroundJob.upsert({
    where: { id },
    create: {
      id,
      queue: record.queue,
      jobId: record.jobId,
      name: record.name,
      payload: toJsonValue(record.payload),
      status: JobStatus.QUEUED,
      attempts: record.attempts,
      startedAt: now,
    },
    update: {
      jobId: record.jobId,
      name: record.name,
      payload: toJsonValue(record.payload),
      status: JobStatus.QUEUED,
      attempts: record.attempts,
      lastError: null,
      startedAt: now,
      finishedAt: null,
    },
  });

  return id;
}

export async function recordJobSuccess(
  ctx: WorkerContext,
  id: string,
  attempts: number,
): Promise<void> {
  await ctx.prisma.backgroundJob.update({
    where: { id },
    data: {
      status: JobStatus.COMPLETED,
      attempts,
      finishedAt: new Date(),
      lastError: null,
    },
  });
}

export async function recordJobFailure(
  ctx: WorkerContext,
  id: string,
  attempts: number,
  error: unknown,
): Promise<void> {
  await ctx.prisma.backgroundJob.update({
    where: { id },
    data: {
      status: JobStatus.FAILED,
      attempts,
      finishedAt: new Date(),
      lastError: truncateError(error),
    },
  });
}

/** True when the job already completed successfully (idempotency guard). */
export async function isJobCompleted(ctx: WorkerContext, id: string): Promise<boolean> {
  const existing = await ctx.prisma.backgroundJob.findUnique({
    where: { id },
    select: { status: true },
  });
  return existing?.status === JobStatus.COMPLETED;
}

/** Emits the queue outcome and the processing duration of a job. */
export function recordJobOutcome(
  ctx: WorkerContext,
  queue: QueueName,
  job: string,
  outcome: JobOutcome,
  durationSeconds: number,
): void {
  ctx.metrics.queueJobsTotal.inc({ queue, job, status: outcome });
  ctx.metrics.queueJobDuration.observe({ queue, job }, durationSeconds);
}

/** Refreshes the `queue_depth` gauge for a single queue. */
export async function refreshQueueDepth(ctx: WorkerContext, queue: QueueName): Promise<void> {
  const target = ctx.queues.get(queue);
  if (!target) return;

  try {
    const waiting = await target.getWaitingCount();
    const delayed = await target.getDelayedCount();
    ctx.metrics.queueDepth.set({ queue }, waiting + delayed);
  } catch (error) {
    ctx.logger.warn({ err: error, queue }, "failed to refresh queue depth");
  }
}

/** Refreshes the `queue_depth` gauge for every registered queue. */
export async function refreshAllQueueDepths(ctx: WorkerContext): Promise<void> {
  await Promise.all([...ctx.queues.keys()].map((queue) => refreshQueueDepth(ctx, queue)));
}

export type JobHandler<Data> = (job: Job<Data>, ctx: WorkerContext) => Promise<unknown>;

export interface JobProcessorOptions<Data> {
  ctx: WorkerContext;
  queue: QueueName;
  jobName: string;
  handler: JobHandler<Data>;
}

/**
 * Wraps a handler with the shared bookkeeping, metrics and the idempotency
 * guard. Errors are re-thrown so BullMQ can apply its retry policy.
 */
export function createJobProcessor<Data>(
  options: JobProcessorOptions<Data>,
): (job: Job<Data>) => Promise<unknown> {
  const { ctx, queue, jobName, handler } = options;

  return async (job: Job<Data>): Promise<unknown> => {
    const bullJobId = String(job.id ?? job.name);
    const backgroundJobId = resolveBackgroundJobId(queue, bullJobId);
    const attempts = job.attemptsMade + 1;

    if (await isJobCompleted(ctx, backgroundJobId)) {
      ctx.logger.info(
        { queue, job: jobName, jobId: bullJobId },
        "job already completed, skipping",
      );
      recordJobOutcome(ctx, queue, jobName, "skipped", 0);
      return { skipped: true };
    }

    await recordJobStart(ctx, {
      queue,
      jobId: bullJobId,
      name: String(job.name),
      payload: job.data,
      attempts,
    });

    const startedAt = Date.now();

    try {
      const result = await handler(job, ctx);
      const durationSeconds = (Date.now() - startedAt) / 1000;

      await recordJobSuccess(ctx, backgroundJobId, attempts);
      recordJobOutcome(ctx, queue, jobName, "completed", durationSeconds);
      await refreshQueueDepth(ctx, queue);

      ctx.logger.info(
        { queue, job: jobName, jobId: bullJobId, durationMs: Date.now() - startedAt },
        "job completed",
      );
      return result;
    } catch (error) {
      const durationSeconds = (Date.now() - startedAt) / 1000;

      await recordJobFailure(ctx, backgroundJobId, attempts, error).catch(
        (bookkeepingError: unknown) => {
          ctx.logger.error(
            { err: bookkeepingError, queue, job: jobName, jobId: bullJobId },
            "failed to record job failure",
          );
        },
      );
      recordJobOutcome(ctx, queue, jobName, "failed", durationSeconds);
      await refreshQueueDepth(ctx, queue);

      ctx.logger.error(
        { err: error, queue, job: jobName, jobId: bullJobId, attempts },
        "job failed",
      );
      throw error;
    }
  };
}

function truncateError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > MAX_ERROR_LENGTH ? message.slice(0, MAX_ERROR_LENGTH) : message;
}
