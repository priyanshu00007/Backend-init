import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import { loadConfig, type AppConfig } from "@backendos/config";
import { createLogger, createMetrics } from "@backendos/observability";
import { registerRawBody } from "./plugins/raw-body";
import { registerRequestContext } from "./plugins/request-context";
import { registerErrorHandler } from "./plugins/error-handler";
import { registerRedis } from "./plugins/redis";
import { registerPrisma } from "./plugins/prisma";
import { registerSecurity } from "./plugins/security";
import { registerMetricsRoute } from "./plugins/metrics";
import { registerAuth } from "./plugins/auth";
import { registerSwagger } from "./plugins/swagger";
import { sendSuccess } from "./lib/http";
import { authRoutes } from "./modules/auth/routes";
import { userRoutes } from "./modules/users/routes";
import { organizationRoutes } from "./modules/organizations/routes";
import { rbacRoutes } from "./modules/rbac/routes";
import { sessionRoutes } from "./modules/sessions/routes";
import { apiKeyRoutes } from "./modules/api-keys/routes";
import { paymentRoutes } from "./modules/payments/routes";
import { subscriptionRoutes } from "./modules/subscriptions/routes";
import { fileRoutes } from "./modules/files/routes";
import { notificationRoutes } from "./modules/notifications/routes";
import { webhookRoutes } from "./modules/webhooks/routes";
import { auditLogRoutes } from "./modules/audit-logs/routes";
import { analyticsRoutes } from "./modules/analytics/routes";
import { jobRoutes } from "./modules/jobs/routes";
import { adminRoutes } from "./modules/admin/routes";
import { healthRoutes } from "./modules/health/routes";

export interface BuildAppOptions {
  /** Injected in tests; otherwise the validated environment is used. */
  config?: AppConfig;
}

/**
 * Registers every feature module under an API version prefix.
 *
 * v1 is the stable contract; v2 currently serves the same handlers so a new
 * version can diverge without a rewrite of the module layer.
 */
async function registerVersionedRoutes(app: FastifyInstance, version: string): Promise<void> {
  const prefix = `/api/${version}`;

  await app.register(authRoutes, { prefix: `${prefix}/auth` });
  await app.register(userRoutes, { prefix: `${prefix}/users` });
  await app.register(organizationRoutes, { prefix: `${prefix}/organizations` });
  await app.register(rbacRoutes, { prefix: `${prefix}/rbac` });
  await app.register(sessionRoutes, { prefix: `${prefix}/sessions` });
  await app.register(apiKeyRoutes, { prefix: `${prefix}/api-keys` });
  await app.register(paymentRoutes, { prefix: `${prefix}/payments` });
  await app.register(subscriptionRoutes, { prefix: `${prefix}/subscriptions` });
  await app.register(fileRoutes, { prefix: `${prefix}/files` });
  await app.register(notificationRoutes, { prefix: `${prefix}/notifications` });
  await app.register(webhookRoutes, { prefix: `${prefix}/webhooks` });
  await app.register(auditLogRoutes, { prefix: `${prefix}/audit-logs` });
  await app.register(analyticsRoutes, { prefix: `${prefix}/analytics` });
  await app.register(jobRoutes, { prefix: `${prefix}/jobs` });
  await app.register(adminRoutes, { prefix: `${prefix}/admin` });
}

/**
 * Builds the Fastify application.
 *
 * Plugin order matters: the configuration and metrics are decorated first so
 * every plugin can read them, infrastructure plugins come before the feature
 * modules, and the error handler is installed before any route can throw.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();

  const logger = createLogger({
    level: config.app.logLevel,
    serviceName: config.app.serviceName,
    serviceVersion: config.app.serviceVersion,
    pretty: config.app.logPretty,
  });

  // The Pino instance is richer than Fastify's base logger type. The cast
  // keeps the public `FastifyInstance` type — the one every plugin is written
  // against — while the Pino instance stays in charge at runtime.
  const app = Fastify({
    loggerInstance: logger,
    trustProxy: config.app.trustProxy,
    bodyLimit: config.app.bodyLimitBytes,
    disableRequestLogging: true,
    ignoreTrailingSlash: true,
    genReqId: () => `req_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`,
  }) as unknown as FastifyInstance;

  app.decorate("config", config);
  // The richer Pino instance is exposed under `logger`; services that need
  // structured logging (audit writes) use it instead of Fastify's base logger.
  app.decorate("logger", logger);
  app.decorate("metrics", createMetrics({ serviceName: config.app.serviceName }));

  // Cookies back the optional cookie-based authentication flow.
  await app.register(cookie, {
    hook: "onRequest",
    ...(config.auth.cookie.domain ? { domain: config.auth.cookie.domain } : {}),
  });

  // Multipart uploads for the file storage module.
  await app.register(multipart, {
    limits: {
      fileSize: config.storage.maxFileBytes,
      files: 1,
      fields: 10,
    },
  });

  // The raw body must be captured before the JSON parser discards it:
  // payment and webhook signature verification runs on the exact bytes.
  // These plugins decorate the instance and install root hooks. Calling them
  // directly keeps those decorations visible to every route below; registering
  // them with app.register() would encapsulate them in a child scope.
  await registerRawBody(app);

  await registerRequestContext(app);
  await registerErrorHandler(app);
  await registerRedis(app);
  await registerSecurity(app);
  await registerPrisma(app);
  await registerMetricsRoute(app);
  await registerAuth(app);
  await registerSwagger(app);

  await registerVersionedRoutes(app, "v1");
  await registerVersionedRoutes(app, "v2");

  // Health and readiness live at the root so orchestrators can probe them
  // without knowing the API version.
  await healthRoutes(app);

  app.get("/", { schema: { hide: true } }, async (_request, reply) =>
    sendSuccess(reply, {
      service: config.app.serviceName,
      version: config.app.serviceVersion,
      docs: "/docs",
      health: "/health",
      ready: "/ready",
      metrics: config.observability.metricsPath,
      api: ["/api/v1", "/api/v2"],
    }),
  );

  return app;
}
