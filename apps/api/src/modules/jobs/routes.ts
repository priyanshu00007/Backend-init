import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { idParamSchema } from "../../lib/validation";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requirePrincipal } from "../../lib/request";
import { getJob, getQueueStats, listJobs, retryJob } from "./service";
import { listJobsQuerySchema } from "./schemas";

export async function jobRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.JOB_READ)],
      schema: { tags: ["Jobs"], summary: "List background jobs" },
    },
    async (request, reply) => {
      const query = listJobsQuerySchema.parse(request.query);
      const result = await listJobs(app, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/queues",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.JOB_READ)],
      schema: { tags: ["Jobs"], summary: "Get queue depth and job counts" },
    },
    async (_request, reply) => {
      const queues = await getQueueStats(app);
      return sendSuccess(reply, { queues });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.JOB_READ)],
      schema: { tags: ["Jobs"], summary: "Get a background job" },
    },
    async (request, reply) => {
      const { id } = idParamSchema.parse(request.params);
      const job = await getJob(app, id);
      return sendSuccess(reply, job);
    },
  );

  app.post(
    "/:id/retry",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.JOB_MANAGE)],
      schema: { tags: ["Jobs"], summary: "Retry a failed background job" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { id } = idParamSchema.parse(request.params);
      const job = await retryJob(app, id, principal.userId, requestMetadata(request));
      return sendSuccess(reply, job, { message: "Background job requeued" });
    },
  );
}
