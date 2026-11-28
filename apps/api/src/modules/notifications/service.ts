import { NotificationChannel, NotificationStatus } from "@backendos/database";
import {
  BadRequestError,
  JOB_NAMES,
  NotFoundError,
  QUEUES,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import type { ListNotificationsQuery, SendNotificationInput } from "./schemas";

/**
 * Persists the notification and hands delivery to the worker. A slow provider
 * therefore never blocks the request that created the notification.
 */
export async function sendNotification(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: SendNotificationInput,
  meta: RequestMetadata,
): Promise<unknown> {
  const recipient = await app.prisma.user.findFirst({
    where: { id: input.userId, deletedAt: null },
    select: { id: true },
  });
  if (!recipient) throw new NotFoundError("Recipient user");

  if (input.channel !== "IN_APP" && !input.to) {
    // The worker falls back to the stored user email for EMAIL; other external
    // channels need an explicit destination.
    if (input.channel !== "EMAIL") {
      throw new BadRequestError("A destination is required for this channel");
    }
  }

  const notification = await app.prisma.notification.create({
    data: {
      userId: input.userId,
      organizationId,
      channel: input.channel as NotificationChannel,
      type: input.type,
      title: input.title,
      body: input.body,
      data: { ...(input.data ?? {}), ...(input.to ? { to: input.to } : {}) } as never,
      status: NotificationStatus.PENDING,
    },
    select: { id: true, channel: true, status: true, createdAt: true },
  });

  await app.queues.enqueue(QUEUES.NOTIFICATIONS, JOB_NAMES.SEND_NOTIFICATION, {
    notificationId: notification.id,
    channel: input.channel,
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: "notification.sent",
    resource: "notification",
    resourceId: notification.id,
    actorUserId,
    organizationId,
    metadata: { channel: input.channel, type: input.type },
    request: meta,
  });

  return notification;
}

export async function listNotifications(
  app: FastifyInstance,
  organizationId: string,
  userId: string,
  query: ListNotificationsQuery,
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where = {
    userId,
    organizationId,
    ...(query.channel ? { channel: query.channel as NotificationChannel } : {}),
    ...(query.status ? { status: query.status as NotificationStatus } : {}),
    ...(query.unreadOnly ? { readAt: null } : {}),
  };
  const { skip, take } = toSkipTake(query);
  const [total, notifications] = await Promise.all([
    app.prisma.notification.count({ where }),
    app.prisma.notification.findMany({ where, skip, take, orderBy: { createdAt: "desc" } }),
  ]);
  return {
    items: notifications,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

async function scopedNotification(app: FastifyInstance, organizationId: string, id: string) {
  const notification = await app.prisma.notification.findFirst({
    where: { id, organizationId },
  });
  if (!notification) throw new NotFoundError("Notification");
  return notification;
}

export async function getNotification(
  app: FastifyInstance,
  organizationId: string,
  id: string,
): Promise<unknown> {
  return scopedNotification(app, organizationId, id);
}

export async function markRead(
  app: FastifyInstance,
  organizationId: string,
  id: string,
): Promise<unknown> {
  const notification = await scopedNotification(app, organizationId, id);
  if (notification.readAt) return notification;
  return app.prisma.notification.update({
    where: { id: notification.id },
    data: { readAt: new Date(), status: NotificationStatus.READ },
    select: { id: true, status: true, readAt: true },
  });
}

export async function markAllRead(
  app: FastifyInstance,
  organizationId: string,
  userId: string,
): Promise<{ updated: number }> {
  const result = await app.prisma.notification.updateMany({
    where: { organizationId, userId, readAt: null },
    data: { readAt: new Date(), status: NotificationStatus.READ },
  });
  return { updated: result.count };
}
