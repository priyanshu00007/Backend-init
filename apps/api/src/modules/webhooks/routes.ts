import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { idParamSchema } from "../../lib/validation";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import {
  deleteEndpoint,
  getDelivery,
  getEndpoint,
  listDeliveries,
  listEndpoints,
  registerEndpoint,
  replayDelivery,
  sendTestEvent,
} from "./service";
import {
  createEndpointSchema,
  listDeliveriesQuerySchema,
  listEndpointsQuerySchema,
  testEndpointSchema,
} from "./schemas";

export async function webhookRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/endpoints",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_MANAGE)],
      schema: { tags: ["Webhooks"], summary: "Register a webhook endpoint" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = createEndpointSchema.parse(request.body);
      const endpoint = await registerEndpoint(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, endpoint, {
        status: 201,
        message: "Webhook endpoint created",
      });
    },
  );

  app.get(
    "/endpoints",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_READ)],
      schema: { tags: ["Webhooks"], summary: "List webhook endpoints" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listEndpointsQuerySchema.parse(request.query);
      const result = await listEndpoints(app, organizationId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/endpoints/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_READ)],
      schema: { tags: ["Webhooks"], summary: "Get a webhook endpoint" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const endpoint = await getEndpoint(app, organizationId, id);
      return sendSuccess(reply, endpoint);
    },
  );

  app.delete(
    "/endpoints/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_MANAGE)],
      schema: { tags: ["Webhooks"], summary: "Delete a webhook endpoint" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const result = await deleteEndpoint(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { message: "Webhook endpoint deleted" });
    },
  );

  app.post(
    "/endpoints/:id/test",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_MANAGE)],
      schema: { tags: ["Webhooks"], summary: "Send a test event to a webhook endpoint" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const input = testEndpointSchema.parse(request.body ?? {});
      const result = await sendTestEvent(
        app,
        organizationId,
        principal.userId,
        id,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, result, { status: 202, message: "Test event queued" });
    },
  );

  app.get(
    "/deliveries",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_READ)],
      schema: { tags: ["Webhooks"], summary: "List webhook delivery attempts" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const query = listDeliveriesQuerySchema.parse(request.query);
      const result = await listDeliveries(app, organizationId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.get(
    "/deliveries/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_READ)],
      schema: { tags: ["Webhooks"], summary: "Get a webhook delivery attempt" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const delivery = await getDelivery(app, organizationId, id);
      return sendSuccess(reply, delivery);
    },
  );

  app.post(
    "/deliveries/:id/replay",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.WEBHOOK_MANAGE)],
      schema: { tags: ["Webhooks"], summary: "Replay a failed webhook delivery" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      const delivery = await replayDelivery(
        app,
        organizationId,
        principal.userId,
        id,
        requestMetadata(request),
      );
      return sendSuccess(reply, delivery, { message: "Webhook delivery requeued" });
    },
  );
}
