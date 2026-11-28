import { checkDatabaseHealth, createPrismaClient } from "@backendos/database";
import type { FastifyInstance } from "fastify";

export async function registerPrisma(app: FastifyInstance): Promise<void> {
  const prisma = createPrismaClient({
    databaseUrl: app.config.database.url,
    logQueries: true,
    slowQueryMs: app.config.database.slowQueryMs,
    onSlowQuery: ({ durationMs, query }) => {
      app.log.warn(
        { durationMs, query: query.slice(0, 500) },
        "slow database query",
      );
      app.metrics.dbQueryDuration.observe({ operation: "slow" }, durationMs / 1000);
    },
  });

  app.decorate("prisma", prisma);
  app.addHook("onClose", async () => {
    await prisma.$disconnect();
  });

  const health = await checkDatabaseHealth(prisma);
  if (!health.healthy) {
    app.log.warn({ error: health.error }, "database is not reachable at startup");
  } else {
    app.log.info({ latencyMs: health.latencyMs }, "database connection established");
  }
}
