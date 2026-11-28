import type { AppConfig } from "@backendos/config";
import type { PrismaClient } from "@backendos/database";
import type { Logger, MetricsBundle } from "@backendos/observability";
import type { AuthPrincipal } from "@backendos/types";
import type { preHandlerHookHandler } from "fastify";
import type Redis from "ioredis";
import type { QueueRegistry } from "./lib/queues";

declare module "fastify" {
  interface FastifyInstance {
    config: AppConfig;
    logger: Logger;
    prisma: PrismaClient;
    redis: Redis;
    queues: QueueRegistry;
    metrics: MetricsBundle;
    /** Authentication preHandler (401 when the caller is not authenticated). */
    authenticate: preHandlerHookHandler;
    /** Optional authentication: anonymous callers continue without a principal. */
    authenticateOptional: preHandlerHookHandler;
    /** Returns a preHandler that enforces a permission key. */
    requirePermission: (permission: string) => preHandlerHookHandler;
    /** Returns a preHandler that enforces a system role slug. */
    requireRole: (role: string) => preHandlerHookHandler;
    /** Returns a preHandler that requires a platform super admin. */
    requireSuperAdmin: () => preHandlerHookHandler;
  }

  interface FastifyRequest {
    principal?: AuthPrincipal;
    /** Raw JSON body, used for webhook signature verification. */
    rawBody?: string;
    startTime: number;
    organizationId?: string;
  }
}

export {};
