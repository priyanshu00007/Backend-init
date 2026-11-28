import { checkDatabaseHealth } from "@backendos/database";
import type { FastifyInstance } from "fastify";

export interface DependencyCheck {
  status: "up" | "down";
  latencyMs: number;
  error?: string;
}

export interface ReadinessReport {
  ready: boolean;
  checks: {
    database: DependencyCheck;
    redis: DependencyCheck;
  };
}

export interface LivenessReport {
  status: "ok";
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}

const REDIS_PING_TIMEOUT_MS = 2000;

/** Pings Redis with a bounded timeout so a dead Redis cannot stall the probe. */
export async function checkRedisHealth(app: FastifyInstance): Promise<DependencyCheck> {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;

  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("Redis ping timed out")),
        REDIS_PING_TIMEOUT_MS,
      );
    });
    const reply = await Promise.race([app.redis.ping(), timeout]);
    if (reply !== "PONG") {
      return {
        status: "down",
        latencyMs: Date.now() - started,
        error: `Unexpected ping reply: ${reply}`,
      };
    }
    return { status: "up", latencyMs: Date.now() - started };
  } catch (error) {
    return {
      status: "down",
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : "unknown redis error",
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Readiness: every dependency the API needs to serve traffic must be up. */
export async function getReadinessReport(app: FastifyInstance): Promise<ReadinessReport> {
  const [database, redis] = await Promise.all([
    checkDatabaseHealth(app.prisma),
    checkRedisHealth(app),
  ]);

  return {
    ready: database.healthy && redis.status === "up",
    checks: {
      database: {
        status: database.healthy ? "up" : "down",
        latencyMs: database.latencyMs,
        ...(database.error ? { error: database.error } : {}),
      },
      redis,
    },
  };
}

/** Liveness: the process is running and able to answer requests. */
export function getLivenessReport(app: FastifyInstance): LivenessReport {
  return {
    status: "ok",
    service: app.config.app.serviceName,
    version: app.config.app.serviceVersion,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}
