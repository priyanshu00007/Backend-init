import type { FastifyInstance } from "fastify";
import Redis from "ioredis";
import { createQueues } from "../lib/queues";

export async function registerRedis(app: FastifyInstance): Promise<void> {
  const redis = new Redis(app.config.redis.url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
    keyPrefix: "",
  });

  redis.on("error", (error: Error) => {
    app.log.error({ err: error }, "redis connection error");
  });

  app.decorate("redis", redis);
  app.decorate("queues", createQueues(app.config.redis.url, app.config.queues.prefix));

  app.addHook("onClose", async () => {
    await app.queues.close();
    await redis.quit().catch(() => undefined);
  });
}
