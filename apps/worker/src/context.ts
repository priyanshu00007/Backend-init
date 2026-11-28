/**
 * Shared worker context.
 *
 * Every handler receives the same context object: configuration, logger,
 * metrics, the Prisma client and the queue registry. Provider clients
 * (notification dispatcher, payment adapter, storage driver) are created
 * lazily and memoised, so a provider that is not configured yet only breaks
 * the jobs that actually need it instead of preventing the worker from
 * starting.
 */

import type { AppConfig } from "@backendos/config";
import type { createPrismaClient } from "@backendos/database";
import type { Logger, MetricsBundle } from "@backendos/observability";
import {
  createNotificationDispatcher,
  createPaymentAdapter,
  createStorageDriver,
  type NotificationDispatcher,
  type PaymentAdapter,
  type StorageDriver,
} from "@backendos/providers";
import type { QueueName } from "@backendos/shared";
import type { Queue } from "bullmq";

export type PrismaClient = ReturnType<typeof createPrismaClient>;

export interface WorkerContext {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly metrics: MetricsBundle;
  readonly prisma: PrismaClient;
  /** Registered queues, used for depth metrics and re-queueing. */
  readonly queues: Map<QueueName, Queue>;
  notifications(): NotificationDispatcher;
  payments(): PaymentAdapter;
  storage(): StorageDriver;
}

export interface WorkerContextOptions {
  config: AppConfig;
  logger: Logger;
  metrics: MetricsBundle;
  prisma: PrismaClient;
}

export function createWorkerContext(options: WorkerContextOptions): WorkerContext {
  const queues = new Map<QueueName, Queue>();
  let dispatcher: NotificationDispatcher | undefined;
  let adapter: PaymentAdapter | undefined;
  let driver: StorageDriver | undefined;

  return {
    config: options.config,
    logger: options.logger,
    metrics: options.metrics,
    prisma: options.prisma,
    queues,
    notifications(): NotificationDispatcher {
      if (!dispatcher) {
        dispatcher = createNotificationDispatcher(options.config);
      }
      return dispatcher;
    },
    payments(): PaymentAdapter {
      if (!adapter) {
        adapter = createPaymentAdapter(options.config);
      }
      return adapter;
    },
    storage(): StorageDriver {
      if (!driver) {
        driver = createStorageDriver(options.config);
      }
      return driver;
    },
  };
}
