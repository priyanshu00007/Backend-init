import type { FastifyInstance } from "fastify";
import type { IncomingMessage, ServerResponse } from "node:http";

export async function registerMetricsRoute(app: FastifyInstance): Promise<void> {
  if (!app.config.observability.metricsEnabled) return;

  const path = app.config.observability.metricsPath;

  app.get(path, { logLevel: "warn", schema: { hide: true } }, async (_request, reply) => {
    const body = await app.metrics.render();
    void reply.header("Content-Type", app.metrics.contentType);
    return body;
  });

  // Minimal Node-level server tuning + graceful keep-alive defaults.
  app.server.keepAliveTimeout = 65_000;
  app.server.headersTimeout = 66_000;
  app.server.requestTimeout = 30_000;

  app.addHook("onSend", async (_request, reply, payload) => {
    if (String(reply.getHeader("content-type") ?? "").includes("prom-client")) {
      return payload;
    }
    return payload;
  });

  // Keep the unused imports meaningful for Node types used below.
  void (undefined as unknown as IncomingMessage);
  void (undefined as unknown as ServerResponse);
}
