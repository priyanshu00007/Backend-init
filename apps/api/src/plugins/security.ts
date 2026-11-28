import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";

export async function registerSecurity(app: FastifyInstance): Promise<void> {
  await app.register(helmet, {
    contentSecurityPolicy: false, // API responses only; the SPA sets its own CSP.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  });

  const allowed = app.config.app.corsOrigins;
  const allowAll = allowed.includes("*");

  await app.register(cors, {
    origin: allowAll
      ? true
      : (origin, callback) => {
          // Same-origin/non-browser requests have no Origin header.
          if (!origin || allowed.includes(origin)) {
            callback(null, true);
            return;
          }
          callback(new Error("Origin not allowed"), false);
        },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Api-Key", "X-Csrf-Token", "X-Organization-Id", "Idempotency-Key", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
    maxAge: 86_400,
  });

  if (app.config.rateLimit.enabled) {
    await app.register(rateLimit, {
      global: true,
      max: app.config.rateLimit.max,
      timeWindow: app.config.rateLimit.window,
      redis: app.redis,
      nameSpace: `${app.config.redis.keyPrefix}:rl:`,
      keyGenerator: (request) => request.principal?.userId ?? request.ip,
      errorResponseBuilder: (request, context) => ({
        success: false,
        error: {
          code: "TOO_MANY_REQUESTS",
          message: `Rate limit exceeded. Retry in ${context.after}.`,
        },
        meta: { requestId: request.id },
      }),
    });
  }
}
