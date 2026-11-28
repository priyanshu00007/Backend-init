/**
 * Worker entrypoint.
 *
 * Boots the config, the logger, tracing, metrics, the Prisma client and the
 * Redis connection, registers every queue worker and exposes /metrics and
 * /health. SIGINT and SIGTERM trigger a graceful shutdown: the HTTP server
 * stops, the BullMQ workers are closed (in-flight jobs finish), Redis and
 * Prisma are disconnected and the logger is flushed.
 */

import { loadConfig } from "@backendos/config";
import { checkDatabaseHealth, createPrismaClient, disconnectPrisma } from "@backendos/database";
import { createLogger, createWorkerMetrics, initTracing } from "@backendos/observability";
import { JOB_NAMES, QUEUES, type MaintenanceJobData } from "@backendos/shared";
import type Redis from "ioredis";
import { createWorkerContext, type WorkerContext } from "./context";
import { startMetricsServer } from "./http";
import { refreshAllQueueDepths } from "./jobs";
import { createQueueRuntime, type QueueRuntime } from "./queues";
import { buildRedisOptions, connectRedisWithRetry } from "./redis";

const QUEUE_DEPTH_INTERVAL_MS = 15_000;
const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

const MAINTENANCE_TASKS: MaintenanceJobData["task"][] = [
  "prune-sessions",
  "prune-idempotency",
  "prune-audit",
  "requeue-stuck-jobs",
];

async function main(): Promise<void> {
  const config = loadConfig();
  const serviceName = `${config.app.serviceName}-worker`;

  const logger = createLogger({
    level: config.app.logLevel,
    serviceName,
    serviceVersion: config.app.serviceVersion,
    pretty: config.app.logPretty,
  });
  const metrics = createWorkerMetrics(serviceName);

  const tracing = await initTracing({
    enabled: config.observability.tracingEnabled,
    serviceName,
    serviceVersion: config.app.serviceVersion,
    otlpEndpoint: config.observability.otlpEndpoint,
    sampleRatio: config.observability.traceSampleRatio,
    ...(config.observability.otlpHeaders ? { otlpHeaders: config.observability.otlpHeaders } : {}),
  });

  const prisma = createPrismaClient({
    databaseUrl: config.database.url,
    slowQueryMs: config.database.slowQueryMs,
  });

  const databaseHealth = await checkDatabaseHealth(prisma);
  if (!databaseHealth.healthy) {
    logger.fatal({ err: databaseHealth.error }, "the database is not reachable");
    throw new Error("The database is not reachable");
  }

  const redis = await connectRedisWithRetry({ url: config.redis.url, logger });

  const ctx = createWorkerContext({ config, logger, metrics, prisma });
  const runtime: QueueRuntime = createQueueRuntime(ctx, buildRedisOptions(config.redis.url));
  const server = await startMetricsServer(ctx);

  await scheduleMaintenance(ctx);

  const depthTimer = setInterval(() => {
    void refreshAllQueueDepths(ctx);
  }, QUEUE_DEPTH_INTERVAL_MS);
  depthTimer.unref();

  logger.info(
    {
      queues: runtime.workers.map((worker) => worker.queue),
      metricsPort: server.port,
      env: config.app.env,
    },
    "worker started",
  );

  let shuttingDown = false;

  const shutdown = async (reason: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ reason }, "shutting down the worker");

    clearInterval(depthTimer);

    await server.close().catch((error: unknown) => {
      logger.error({ err: error }, "failed to close the metrics server");
    });

    // Closing the workers waits for the jobs that are currently in flight.
    await runtime.close().catch((error: unknown) => {
      logger.error({ err: error }, "failed to close the queue workers");
    });

    await closeRedis(redis);
    await disconnectPrisma(prisma).catch((error: unknown) => {
      logger.error({ err: error }, "failed to disconnect from the database");
    });

    if (tracing) {
      await tracing.shutdown().catch((error: unknown) => {
        logger.error({ err: error }, "failed to shut down tracing");
      });
    }

    logger.info({ reason }, "worker stopped");
    logger.flush();

    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "unhandled promise rejection");
  });
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "uncaught exception");
    void shutdown("uncaughtException");
  });
}

/**
 * Registers the hourly maintenance schedule. BullMQ 5 exposes
 * `upsertJobScheduler`; the repeatable-job API is used as a fallback.
 */
async function scheduleMaintenance(ctx: WorkerContext): Promise<void> {
  const queue = ctx.queues.get(QUEUES.SCHEDULED);
  if (!queue) {
    ctx.logger.error("the scheduled queue is not registered, skipping the maintenance schedule");
    return;
  }

  for (const task of MAINTENANCE_TASKS) {
    const schedulerId = `scheduled-${task}`;

    try {
      if (typeof queue.upsertJobScheduler === "function") {
        await queue.upsertJobScheduler(
          schedulerId,
          { every: MAINTENANCE_INTERVAL_MS },
          { name: JOB_NAMES.SCHEDULED_TASK, data: { task } },
        );
      } else {
        await queue.add(
          JOB_NAMES.SCHEDULED_TASK,
          { task },
          { repeat: { every: MAINTENANCE_INTERVAL_MS } },
        );
      }

      ctx.logger.info({ task, everyMs: MAINTENANCE_INTERVAL_MS }, "maintenance task scheduled");
    } catch (error) {
      ctx.logger.error({ err: error, task }, "failed to schedule the maintenance task");

      try {
        await queue.add(
          JOB_NAMES.SCHEDULED_TASK,
          { task },
          { repeat: { every: MAINTENANCE_INTERVAL_MS } },
        );
        ctx.logger.warn({ task }, "maintenance task scheduled with the repeatable-job fallback");
      } catch (fallbackError) {
        ctx.logger.error({ err: fallbackError, task }, "failed to schedule the maintenance task");
      }
    }
  }
}

async function closeRedis(redis: Redis): Promise<void> {
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`[worker] failed to start: ${message}\n`);
  process.exit(1);
});
