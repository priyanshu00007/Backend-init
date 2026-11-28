import { loadConfig } from "@backendos/config";
import { initTracing } from "@backendos/observability";
import { buildApp } from "./app";

/**
 * Process entrypoint.
 *
 * Boots the HTTP server, wires graceful shutdown (SIGTERM/SIGINT) and never
 * exits with an unhandled rejection: a failed boot is a fatal, logged error.
 */
async function main(): Promise<void> {
  const config = loadConfig();

  const tracing = await initTracing({
    enabled: config.observability.tracingEnabled,
    serviceName: config.observability.serviceName,
    serviceVersion: config.app.serviceVersion,
    otlpEndpoint: config.observability.otlpEndpoint,
    sampleRatio: config.observability.traceSampleRatio,
    ...(config.observability.otlpHeaders ? { otlpHeaders: config.observability.otlpHeaders } : {}),
  });

  const app = await buildApp({ config });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "shutting down");

    // Stop accepting new connections and let in-flight requests finish.
    const timer = setTimeout(() => {
      app.log.error("graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, 15_000);
    timer.unref();

    try {
      await app.close();
      await tracing?.shutdown();
      app.log.info("shutdown complete");
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, "error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    app.log.error({ err: reason }, "unhandled promise rejection");
  });
  process.on("uncaughtException", (error) => {
    app.log.fatal({ err: error }, "uncaught exception; exiting");
    void shutdown("uncaughtException");
  });

  await app.listen({ port: config.app.port, host: config.app.host });
  app.log.info(
    {
      url: `http://${config.app.host}:${config.app.port}`,
      docs: `${config.app.publicUrl}/docs`,
      env: config.app.env,
    },
    "BackendOS API listening",
  );
}

main().catch((error: unknown) => {
  // eslint-disable-next-line no-console
  console.error("Failed to start BackendOS API:", error);
  process.exit(1);
});
