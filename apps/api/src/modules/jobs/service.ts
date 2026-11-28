import {
  ALL_QUEUES,
  BadRequestError,
  ConflictError,
  JOB_NAMES,
  NotFoundError,
  QUEUES,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { JobName, QueueName } from "@backendos/shared";
import type { Prisma } from "@backendos/database";
import type { RequestMetadata } from "@backendos/types";
import type { Queue } from "bullmq";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import type { ListJobsQuery } from "./schemas";

const AUDIT_JOB_RETRIED = "job.retried";

export interface QueueStats {
  queue: QueueName;
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
  paused: number;
  /** Jobs that still have to be processed. */
  depth: number;
}

export function isQueueName(value: string): value is QueueName {
  return (ALL_QUEUES as string[]).includes(value);
}

export function isJobName(value: string): value is JobName {
  return (Object.values(JOB_NAMES) as string[]).includes(value);
}

export async function listJobs(
  app: FastifyInstance,
  query: ListJobsQuery,
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where: Prisma.BackgroundJobWhereInput = {
    ...(query.queue ? { queue: query.queue } : {}),
    ...(query.status ? { status: query.status } : {}),
  };

  const { skip, take } = toSkipTake(query);
  const [total, jobs] = await Promise.all([
    app.prisma.backgroundJob.count({ where }),
    app.prisma.backgroundJob.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: "desc" },
    }),
  ]);

  return {
    items: jobs,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

/** Depth and status counts for every queue the worker consumes. */
export async function getQueueStats(app: FastifyInstance): Promise<QueueStats[]> {
  const registry: Record<QueueName, Queue> = {
    [QUEUES.EMAIL]: app.queues.email as unknown as Queue,
    [QUEUES.NOTIFICATIONS]: app.queues.notifications as unknown as Queue,
    [QUEUES.PAYMENTS]: app.queues.payments as unknown as Queue,
    [QUEUES.WEBHOOKS]: app.queues.webhooks as unknown as Queue,
    [QUEUES.FILES]: app.queues.files,
    [QUEUES.SCHEDULED]: app.queues.scheduled,
    [QUEUES.ANALYTICS]: app.queues.analytics,
    [QUEUES.MAINTENANCE]: app.queues.maintenance as unknown as Queue,
  };

  return Promise.all(
    ALL_QUEUES.map(async (name) => {
      const counts = await registry[name].getJobCounts();
      const waiting = counts.waiting ?? 0;
      const active = counts.active ?? 0;
      const delayed = counts.delayed ?? 0;
      const paused = counts.paused ?? 0;

      return {
        queue: name,
        waiting,
        active,
        delayed,
        paused,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
        depth: waiting + active + delayed + paused,
      };
    }),
  );
}

export async function getJob(app: FastifyInstance, jobId: string): Promise<unknown> {
  const job = await app.prisma.backgroundJob.findUnique({ where: { id: jobId } });
  if (!job) throw new NotFoundError("Background job");
  return job;
}

/** Re-enqueues a failed job on its original queue with its original payload. */
export async function retryJob(
  app: FastifyInstance,
  jobId: string,
  actorUserId: string,
  meta: RequestMetadata,
): Promise<unknown> {
  const job = await app.prisma.backgroundJob.findUnique({ where: { id: jobId } });
  if (!job) throw new NotFoundError("Background job");
  if (job.status !== "FAILED") {
    throw new ConflictError("Only failed jobs can be retried");
  }
  if (!isQueueName(job.queue)) {
    throw new BadRequestError(`Unknown queue for job: ${job.queue}`);
  }
  if (!isJobName(job.name)) {
    throw new BadRequestError(`Unknown job name for job: ${job.name}`);
  }

  const queueJobId = await app.queues.enqueue(job.queue, job.name, job.payload);

  const updated = await app.prisma.backgroundJob.update({
    where: { id: job.id },
    data: {
      status: "QUEUED",
      attempts: 0,
      lastError: null,
      startedAt: null,
      finishedAt: null,
      jobId: queueJobId,
    },
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_JOB_RETRIED,
    resource: "background_job",
    resourceId: job.id,
    actorUserId,
    metadata: { queue: job.queue, name: job.name, queueJobId },
    request: meta,
  });

  return updated;
}
