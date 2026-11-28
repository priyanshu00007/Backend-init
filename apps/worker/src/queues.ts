/**
 * Queue worker registration.
 *
 * One BullMQ worker per queue, using the shared retry policy and
 * concurrency from `DEFAULT_JOB_OPTIONS`. The queue instances are kept in
 * the worker context: they provide the depth metrics and are used to
 * re-queue stuck jobs.
 */

import { ALL_QUEUES, DEFAULT_JOB_OPTIONS, JOB_NAMES, QUEUES, type QueueName } from "@backendos/shared";
import { Queue, Worker, type RedisOptions } from "bullmq";
import type { WorkerContext } from "./context";
import { handleAnalytics } from "./handlers/analytics";
import { handleEmail } from "./handlers/email";
import { handleFileProcessing } from "./handlers/files";
import { handleMaintenance } from "./handlers/maintenance";
import { handleNotification } from "./handlers/notifications";
import { handlePayment } from "./handlers/payments";
import { handleScheduled } from "./handlers/scheduled";
import { handleWebhookDelivery } from "./handlers/webhooks";
import { createJobProcessor, type JobHandler } from "./jobs";

export interface ManagedWorker {
  readonly queue: QueueName;
  close: () => Promise<void>;
}

export interface QueueRuntime {
  readonly queues: Map<QueueName, Queue>;
  readonly workers: ManagedWorker[];
  close: () => Promise<void>;
}

export function createQueueRuntime(
  ctx: WorkerContext,
  connection: RedisOptions,
): QueueRuntime {
  const prefix = ctx.config.queues.prefix;
  const queues = new Map<QueueName, Queue>();
  const workers: ManagedWorker[] = [];

  for (const queueName of ALL_QUEUES) {
    const options = DEFAULT_JOB_OPTIONS[queueName];
    const queue = new Queue(queueName, {
      connection,
      prefix,
      defaultJobOptions: {
        attempts: options.attempts,
        backoff: { type: "exponential", delay: options.backoffMs },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });

    queues.set(queueName, queue);
    ctx.queues.set(queueName, queue);
  }

  const register = <Data>(queueName: QueueName, jobName: string, handler: JobHandler<Data>): void => {
    const worker = new Worker<Data, unknown, string>(
      queueName,
      createJobProcessor<Data>({ ctx, queue: queueName, jobName, handler }),
      {
        connection,
        prefix,
        concurrency: DEFAULT_JOB_OPTIONS[queueName].concurrency,
      },
    );

    worker.on("error", (error) => {
      ctx.logger.error({ err: error, queue: queueName }, "queue worker error");
    });
    worker.on("failed", (job, error) => {
      ctx.logger.warn(
        {
          err: error,
          queue: queueName,
          jobId: job?.id,
          jobName: job?.name,
          attemptsMade: job?.attemptsMade,
        },
        "job moved to the failed state",
      );
    });

    workers.push({ queue: queueName, close: () => worker.close() });
  };

  register(QUEUES.EMAIL, JOB_NAMES.SEND_EMAIL, handleEmail);
  register(QUEUES.NOTIFICATIONS, JOB_NAMES.SEND_NOTIFICATION, handleNotification);
  register(QUEUES.PAYMENTS, JOB_NAMES.PROCESS_PAYMENT, handlePayment);
  register(QUEUES.WEBHOOKS, JOB_NAMES.DELIVER_WEBHOOK, handleWebhookDelivery);
  register(QUEUES.FILES, JOB_NAMES.PROCESS_FILE, handleFileProcessing);
  register(QUEUES.ANALYTICS, JOB_NAMES.TRACK_ANALYTICS, handleAnalytics);
  register(QUEUES.MAINTENANCE, JOB_NAMES.MAINTENANCE_TASK, handleMaintenance);
  register(QUEUES.SCHEDULED, JOB_NAMES.SCHEDULED_TASK, handleScheduled);

  return {
    queues,
    workers,
    close: async () => {
      // Closing a worker waits for the jobs that are currently in flight.
      await Promise.all(workers.map((worker) => worker.close()));
      await Promise.all([...queues.values()].map((queue) => queue.close()));
    },
  };
}
