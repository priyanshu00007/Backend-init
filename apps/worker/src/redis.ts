/**
 * Redis connection helpers.
 *
 * BullMQ receives plain connection options and manages its own
 * connections. A dedicated client is used to verify that Redis is reachable
 * before the worker starts.
 */

import { parseRedisUrl } from "@backendos/shared";
import type { Logger } from "@backendos/observability";
import Redis from "ioredis";
import type { RedisOptions } from "bullmq";

export const REDIS_MAX_ATTEMPTS = 5;
export const REDIS_BASE_DELAY_MS = 1000;

/** Builds the BullMQ/ioredis connection options from the REDIS_URL. */
export function buildRedisOptions(url: string): RedisOptions {
  const parsed = parseRedisUrl(url);

  return {
    host: parsed.host,
    port: parsed.port,
    ...(parsed.username ? { username: parsed.username } : {}),
    ...(parsed.password ? { password: parsed.password } : {}),
    db: parsed.db,
    ...(parsed.tls ? { tls: parsed.tls } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  };
}

export interface ConnectRedisOptions {
  url: string;
  logger: Logger;
  attempts?: number;
  baseDelayMs?: number;
}

/**
 * Connects to Redis with an exponential backoff. Throws after the last
 * failed attempt so the caller can exit with a non-zero status.
 */
export async function connectRedisWithRetry(
  options: ConnectRedisOptions,
): Promise<Redis> {
  const maxAttempts = options.attempts ?? REDIS_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? REDIS_BASE_DELAY_MS;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = new Redis({ ...buildRedisOptions(options.url), lazyConnect: true });
    client.on("error", (error: Error) => {
      options.logger.error({ err: error }, "redis connection error");
    });

    try {
      await client.connect();
      await client.ping();
      options.logger.info({ attempt }, "redis connected");
      return client;
    } catch (error) {
      client.disconnect();
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      options.logger.error(
        { err: error, attempt, maxAttempts, delayMs },
        "redis is unavailable, retrying",
      );
      if (attempt >= maxAttempts) break;
      await sleep(delayMs);
    }
  }

  throw new Error(`Redis is unavailable after ${maxAttempts} connection attempts`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
