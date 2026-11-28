import type { FastifyInstance } from "fastify";

/**
 * Webhook signature verification must run against the exact bytes received.
 * Fastify's default JSON parser discards them, so we keep a copy on the
 * request while still delivering a parsed body.
 */
export async function registerRawBody(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (request, body, done) => {
      const raw = typeof body === "string" ? body : body.toString("utf8");
      request.rawBody = raw;
      if (raw.length === 0) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(raw));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );
}
