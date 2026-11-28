import { PERMISSIONS } from "@backendos/shared";
import type { FastifyInstance } from "fastify";
import { sendSuccess } from "../../lib/http";
import { requestMetadata, requireOrganizationId, requirePrincipal } from "../../lib/request";
import { idParamSchema } from "../../lib/validation";
import { listNotificationsQuerySchema, sendNotificationSchema } from "./schemas";
import {
  getNotification,
  listNotifications,
  markAllRead,
  markRead,
  sendNotification,
} from "./service";

export async function notificationRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.NOTIFICATION_SEND)],
      schema: { tags: ["Notifications"], summary: "Queue a notification" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const input = sendNotificationSchema.parse(request.body);
      const notification = await sendNotification(
        app,
        organizationId,
        principal.userId,
        input,
        requestMetadata(request),
      );
      return sendSuccess(reply, notification, { status: 202, message: "Notification queued" });
    },
  );

  app.get(
    "/",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.NOTIFICATION_READ)],
      schema: { tags: ["Notifications"], summary: "List notifications" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const query = listNotificationsQuerySchema.parse(request.query);
      const result = await listNotifications(app, organizationId, principal.userId, query);
      return sendSuccess(reply, { items: result.items }, {
        meta: { requestId: request.id, pagination: result.pagination },
      });
    },
  );

  app.post(
    "/read-all",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.NOTIFICATION_READ)],
      schema: { tags: ["Notifications"], summary: "Mark all notifications as read" },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const organizationId = requireOrganizationId(request);
      const result = await markAllRead(app, organizationId, principal.userId);
      return sendSuccess(reply, result, { message: "Notifications marked as read" });
    },
  );

  app.get(
    "/:id",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.NOTIFICATION_READ)],
      schema: { tags: ["Notifications"], summary: "Get a notification" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      return sendSuccess(reply, await getNotification(app, organizationId, id));
    },
  );

  app.post(
    "/:id/read",
    {
      preHandler: [app.authenticate, app.requirePermission(PERMISSIONS.NOTIFICATION_READ)],
      schema: { tags: ["Notifications"], summary: "Mark a notification as read" },
    },
    async (request, reply) => {
      const organizationId = requireOrganizationId(request);
      const { id } = idParamSchema.parse(request.params);
      return sendSuccess(reply, await markRead(app, organizationId, id));
    },
  );
}
