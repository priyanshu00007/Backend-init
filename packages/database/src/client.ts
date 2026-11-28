import { PrismaClient } from "@prisma/client";

export interface PrismaFactoryOptions {
  databaseUrl?: string;
  slowQueryMs?: number;
  logQueries?: boolean;
  onSlowQuery?: (info: { durationMs: number; query: string }) => void;
}

/**
 * Centralised Prisma client. Exactly one instance per process: the client owns
 * a connection pool, so creating more than one exhausts database connections.
 */
export function createPrismaClient(options: PrismaFactoryOptions = {}): PrismaClient {
  const client = new PrismaClient({
    ...(options.databaseUrl ? { datasourceUrl: options.databaseUrl } : {}),
    log: options.logQueries
      ? [
          { emit: "event", level: "query" },
          { emit: "stdout", level: "error" },
          { emit: "stdout", level: "warn" },
        ]
      : [
          { emit: "stdout", level: "error" },
          { emit: "stdout", level: "warn" },
        ],
  });

  if (options.logQueries) {
    const eventClient = client as unknown as {
      $on: (event: "query", callback: (event: { duration: number; query: string }) => void) => void;
    };
    eventClient.$on("query", (event) => {
      if (options.slowQueryMs !== undefined && event.duration >= options.slowQueryMs) {
        options.onSlowQuery?.({ durationMs: event.duration, query: event.query });
      }
    });
  }

  return client;
}

const globalCache = globalThis as unknown as { __backendosPrisma?: PrismaClient };

/** Process-wide singleton (safe across hot reloads in development). */
export function getPrismaClient(options: PrismaFactoryOptions = {}): PrismaClient {
  if (!globalCache.__backendosPrisma) {
    globalCache.__backendosPrisma = createPrismaClient(options);
  }
  return globalCache.__backendosPrisma;
}

export async function disconnectPrisma(client?: PrismaClient): Promise<void> {
  const target = client ?? globalCache.__backendosPrisma;
  if (target) {
    await target.$disconnect();
    globalCache.__backendosPrisma = undefined;
  }
}

export interface DatabaseHealth {
  healthy: boolean;
  latencyMs: number;
  error?: string;
}

/** Cheap liveness probe for readiness checks. */
export async function checkDatabaseHealth(client: PrismaClient): Promise<DatabaseHealth> {
  const started = Date.now();
  try {
    await client.$queryRaw`SELECT 1`;
    return { healthy: true, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      healthy: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : "unknown database error",
    };
  }
}

/**
 * Runs `fn` inside a transaction with a bounded retry for serialization
 * failures — required for financial state transitions.
 */
export async function withTransaction<T>(
  client: PrismaClient,
  fn: (tx: PrismaClient) => Promise<T>,
  options: { maxRetries?: number; isolationLevel?: "Serializable" | "ReadCommitted" } = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await client.$transaction(
        (tx) => fn(tx as unknown as PrismaClient),
        options.isolationLevel ? { isolationLevel: options.isolationLevel } : {},
      );
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "";
      const retryable = message.includes("could not serialize") || message.includes("deadlock");
      if (!retryable || attempt === maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
    }
  }

  throw lastError;
}

/** Builds a Prisma `where` fragment for a date range filter. */
export function dateRangeFilter(from?: Date, to?: Date): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  };
}
