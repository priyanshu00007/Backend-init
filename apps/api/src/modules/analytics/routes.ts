import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { requireOrganizationId, requirePrincipal } from "../../lib/request";
import { getAnalyticsSummary, trackEvent } from "./service";
import { analyticsSummaryQuerySchema, trackEventSchema } from "./schemas";

export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/events",
    {
      preHandler: [app.authenticate],
      schema: { tags: ["Analytics"], summary: "Track an analytics event" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = request.organizationId ?? principal.organizationId;
      const input = trackEventSchema.parse(request.body);
      const result = await trackEvent(app, organizationId, principal.userId, input);
      return sendSuccess(reply, result, { status: 202, message: "Event accepted" });
    },
  );

  app.get(
    "/summary",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.ANALYTICS_READ)],
      schema: { tags: ["Analytics"], summary: "Get an analytics summary for a time window" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = analyticsSummaryQuerySchema.parse(request.query);
      const summary = await getAnalyticsSummary(app, organizationId, query);
      return sendSuccess(reply, summary);
    },
  );
}
