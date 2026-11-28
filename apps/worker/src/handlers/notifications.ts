/**
 * Notification queue handler.
 *
 * Loads the notification row, delivers it through the dispatcher of the
 * requested channel and stores the outcome on the row. A notification that
 * is already marked as SENT (or READ) is never delivered again.
 */

import { NotificationStatus } from "@backendos/database";
import type { Notification, User } from "@backendos/database";
import type { NotificationJobData } from "@backendos/shared";
import { UnrecoverableError, type Job } from "bullmq";
import type { WorkerContext } from "../context";

type NotificationWithUser = Notification & { user: User };

export async function handleNotification(
  job: Job<NotificationJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const { notificationId, channel } = job.data;

  const notification = await ctx.prisma.notification.findUnique({
    where: { id: notificationId },
    include: { user: true },
  });

  if (!notification) {
    throw new Error(`Notification ${notificationId} not found`);
  }

  if (
    notification.status === NotificationStatus.SENT ||
    notification.status === NotificationStatus.READ
  ) {
    ctx.logger.info({ notificationId, channel }, "notification already delivered, skipping");
    ctx.metrics.notificationsTotal.inc({ channel, status: "skipped" });
    return;
  }

  const recipient = resolveRecipient(notification, channel);
  if (!recipient) {
    throw new UnrecoverableError(
      `Notification ${notificationId} has no recipient for channel ${channel}`,
    );
  }

  // In-app notifications are stored in the database only — nothing to push.
  if (channel === "IN_APP") {
    await ctx.prisma.notification.update({
      where: { id: notificationId },
      data: { status: NotificationStatus.SENT, sentAt: new Date(), error: null },
    });
    ctx.metrics.notificationsTotal.inc({ channel, status: "sent" });
    return;
  }

  const result = await ctx.notifications().send(channel, {
    to: recipient,
    subject: notification.title,
    text: notification.body,
    data: toDataObject(notification.data),
  });

  if (result.status === "failed") {
    await ctx.prisma.notification.update({
      where: { id: notificationId },
      data: {
        status: NotificationStatus.FAILED,
        error: result.error ?? "delivery failed",
      },
    });
    ctx.metrics.notificationsTotal.inc({ channel, status: "failed" });
    throw new Error(result.error ?? "notification delivery failed");
  }

  await ctx.prisma.notification.update({
    where: { id: notificationId },
    data: { status: NotificationStatus.SENT, sentAt: new Date(), error: null },
  });
  ctx.metrics.notificationsTotal.inc({ channel, status: "sent" });

  ctx.logger.info(
    { notificationId, channel, provider: result.provider, status: result.status },
    "notification dispatched",
  );
}

function resolveRecipient(
  notification: NotificationWithUser,
  channel: NotificationJobData["channel"],
): string | undefined {
  const data = toDataObject(notification.data);
  const explicit = typeof data.to === "string" && data.to.length > 0 ? data.to : undefined;

  switch (channel) {
    case "EMAIL":
      return explicit ?? notification.user.email;
    case "SMS":
    case "PUSH":
    case "WEBHOOK":
      return explicit;
    case "IN_APP":
      return explicit ?? notification.userId;
    default:
      return undefined;
  }
}

function toDataObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}
