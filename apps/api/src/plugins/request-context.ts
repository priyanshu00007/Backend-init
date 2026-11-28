import type { FastifyInstance } from "fastify";

export async function registerRequestContext(app: FastifyInstance): Promise<void> {
  app.addHook("onRequest", async (request, reply) => {
    request.startTime = Date.now();
    void reply.header("X-Request-Id", request.id);
    // Propagate the request id to internal services / webhook deliveries.
    void reply.header("X-Content-Type-Options", "nosniff");
  });

  app.addHook("onResponse", async (request, reply) => {
    const durationMs = Date.now() - (request.startTime ?? Date.now());
    const route = request.routeOptions?.url ?? "unmatched";
    const status = String(reply.statusCode);

    const metrics = app.metrics;
    metrics.httpRequestsTotal.inc({ method: request.method, route, status });
    metrics.httpRequestDuration.observe(
      { method: request.method, route, status },
      durationMs / 1000,
    );
    if (reply.statusCode >= 400) {
      metrics.httpErrorsTotal.inc({ route, status });
    }

    app.log.info(
      {
        requestId: request.id,
        method: request.method,
        url: request.url,
        route,
        status: reply.statusCode,
        durationMs,
        userId: request.principal?.userId,
        organizationId: request.organizationId ?? request.principal?.organizationId,
        ip: request.ip,
        userAgent: request.headers["user-agent"],
      },
      "request completed",
    );
  });

  app.addHook("onRequestAbort", async (request) => {
    app.log.warn({ requestId: request.id, url: request.url }, "request aborted by client");
  });
}
