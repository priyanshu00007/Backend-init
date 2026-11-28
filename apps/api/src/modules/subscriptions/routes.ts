import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { idParamSchema } from "../../lib/validation";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import {
  cancelSubscriptionSchema,
  createSubscriptionSchema,
  listSubscriptionsQuerySchema,
} from "./schemas";
import {
  cancelSubscription,
  createSubscription,
  getSubscription,
  listSubscriptions,
  resumeSubscription,
} from "./service";

export async function subscriptionRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.SUBSCRIPTION_MANAGE)],
      schema: { tags: ["Subscriptions"], summary: "Create a subscription" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = createSubscriptionSchema.parse(request.body);
      const subscription = await createSubscription(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, subscription, { status: 201, message: "Subscription created" });
    },
  );

  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.SUBSCRIPTION_READ)],
      schema: { tags: ["Subscriptions"], summary: "List subscriptions" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listSubscriptionsQuerySchema.parse(request.query);
      const result = await listSubscriptions(app, organizationId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.SUBSCRIPTION_READ)],
      schema: { tags: ["Subscriptions"], summary: "Get a subscription" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      return sendSuccess(reply, await getSubscription(app, organizationId, id));
    },
  );

  app.post(
    "/:id/cancel",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.SUBSCRIPTION_MANAGE)],
      schema: { tags: ["Subscriptions"], summary: "Cancel a subscription" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const input = cancelSubscriptionSchema.parse(request.body ?? {});
      const subscription = await cancelSubscription(
        app,
        organizationId,
        principal.userId,
        id,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, subscription, { message: "Subscription cancellation updated" });
    },
  );

  app.post(
    "/:id/resume",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.SUBSCRIPTION_MANAGE)],
      schema: { tags: ["Subscriptions"], summary: "Resume a subscription" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const subscription = await resumeSubscription(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, subscription, { message: "Subscription resumed" });
    },
  );
}
