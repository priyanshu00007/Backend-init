/**
 * Small HTTP server exposing the worker metrics and a health endpoint.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { WorkerContext } from "./context";

export interface MetricsServer {
  readonly port: number;
  close: () => Promise<void>;
}

export async function startMetricsServer(ctx: WorkerContext): Promise<MetricsServer> {
  const server = createServer((request, response) => {
    void handleRequest(ctx, request, response);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once("error", onError);
    server.listen(ctx.config.queues.metricsPort, () => {
      server.removeListener("error", onError);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : ctx.config.queues.metricsPort;

  ctx.logger.info({ port, path: "/metrics" }, "worker metrics server listening");

  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

async function handleRequest(
  ctx: WorkerContext,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "error", message: "Method not allowed" }));
    return;
  }

  if (path === "/metrics") {
    const body = await ctx.metrics.render();
    response.writeHead(200, { "content-type": ctx.metrics.contentType });
    response.end(body);
    return;
  }

  if (path === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        status: "ok",
        queues: [...ctx.queues.keys()],
      }),
    );
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ status: "error", message: "Not found" }));
}
