import type { FastifyInstance } from "fastify";
import { getLivenessReport, getReadinessReport } from "./service";

/**
 * Liveness and readiness probes.
 *
 * They are registered at the root (no API version prefix) so orchestrators can
 * probe them without knowing the routing layout, and they are exempt from the
 * rate limiter so a busy instance is never reported as unhealthy.
 */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/health",
    {
      config: { rateLimit: false },
      schema: { tags: ["Health"], summary: "Liveness probe" },
    },
    async (_request, reply) => {
      return reply.status(200).send(getLivenessReport(app));
    },
  );

  app.get(
    "/ready",
    {
      config: { rateLimit: false },
      schema: { tags: ["Health"], summary: "Readiness probe" },
    },
    async (_request, reply) => {
      const report = await getReadinessReport(app);
      return reply.status(report.ready ? 200 : 503).send({
        status: report.ready ? "ready" : "not_ready",
        checks: report.checks,
      });
    },
  );
}
