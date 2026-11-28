/**
 * Outgoing webhook delivery handler.
 *
 * Builds the signed payload, posts it to the endpoint and records the
 * outcome on the `webhook_deliveries` row. Deliveries that already reached
 * the customer are never sent again; failed deliveries are retried by
 * BullMQ with an exponential backoff and end up as DEAD after the last
 * attempt.
 */

import { WebhookDeliveryStatus } from "@backendos/database";
import type { WebhookDelivery, WebhookEndpoint } from "@backendos/database";
import { hmacSha256Hex, type WebhookDeliveryJobData } from "@backendos/shared";
import { UnrecoverableError, type Job } from "bullmq";
import type { WorkerContext } from "../context";

type DeliveryWithEndpoint = WebhookDelivery & { endpoint: WebhookEndpoint };

export async function handleWebhookDelivery(
  job: Job<WebhookDeliveryJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const { deliveryId } = job.data;

  const delivery = await ctx.prisma.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { endpoint: true },
  });

  if (!delivery) {
    throw new Error(`Webhook delivery ${deliveryId} not found`);
  }

  if (delivery.status === WebhookDeliveryStatus.DELIVERED) {
    ctx.logger.info({ deliveryId }, "webhook delivery already delivered, skipping");
    ctx.metrics.webhookDeliveriesTotal.inc({ status: "skipped" });
    return;
  }

  if (!delivery.endpoint.isActive) {
    throw new UnrecoverableError(`Webhook endpoint ${delivery.endpointId} is inactive`);
  }

  const body = {
    id: delivery.id,
    event: delivery.eventName,
    createdAt: delivery.createdAt.toISOString(),
    data: delivery.payload,
  };
  const rawBody = JSON.stringify(body);
  const signature = hmacSha256Hex(delivery.endpoint.secret, rawBody);

  await ctx.prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: { status: WebhookDeliveryStatus.DELIVERING, attempts: { increment: 1 } },
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ctx.config.webhooks.timeoutMs);

  let response: Response;
  try {
    response = await fetch(delivery.endpoint.url, {
      method: "POST",
      headers: {
        "X-BackendOS-Event": delivery.eventName,
        "X-BackendOS-Delivery": delivery.id,
        "X-BackendOS-Signature": `sha256=${signature}`,
        "Content-Type": "application/json",
      },
      body: rawBody,
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timeout);
    await recordFailedDelivery(ctx, delivery, job, undefined, describeError(error));
    ctx.metrics.webhookDeliveriesTotal.inc({ status: "failed" });
    throw error;
  }
  clearTimeout(timeout);

  if (response.ok) {
    await ctx.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: WebhookDeliveryStatus.DELIVERED,
        deliveredAt: new Date(),
        responseStatus: response.status,
        lastError: null,
        nextAttemptAt: null,
      },
    });
    ctx.metrics.webhookDeliveriesTotal.inc({ status: "delivered" });
    ctx.logger.info(
      { deliveryId, event: delivery.eventName, responseStatus: response.status },
      "webhook delivered",
    );
    return;
  }

  await recordFailedDelivery(ctx, delivery, job, response.status, `HTTP ${response.status}`);
  ctx.metrics.webhookDeliveriesTotal.inc({ status: "failed" });

  throw new Error(
    `Webhook delivery ${delivery.id} failed with status ${response.status}`,
  );
}

/**
 * Records a failed attempt. The delivery is marked RETRYING while BullMQ
 * still has attempts left and DEAD once the final attempt was used.
 */
async function recordFailedDelivery(
  ctx: WorkerContext,
  delivery: DeliveryWithEndpoint,
  job: Job<WebhookDeliveryJobData>,
  responseStatus: number | undefined,
  error: string,
): Promise<void> {
  const maxAttempts = resolveMaxAttempts(job, ctx.config.webhooks.maxAttempts);
  const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

  await ctx.prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      status: isFinalAttempt ? WebhookDeliveryStatus.DEAD : WebhookDeliveryStatus.RETRYING,
      responseStatus: responseStatus ?? null,
      lastError: error,
      nextAttemptAt: isFinalAttempt ? null : new Date(Date.now() + backoffDelay(job)),
    },
  });

  ctx.logger.warn(
    {
      deliveryId: delivery.id,
      event: delivery.eventName,
      responseStatus,
      attemptsMade: job.attemptsMade + 1,
      maxAttempts,
      final: isFinalAttempt,
    },
    "webhook delivery failed",
  );
}

function resolveMaxAttempts(job: Job<WebhookDeliveryJobData>, configuredMax: number): number {
  const jobAttempts = job.opts.attempts ?? configuredMax;
  return Math.min(jobAttempts, configuredMax);
}

function backoffDelay(job: Job<WebhookDeliveryJobData>): number {
  const base = 5000;
  return base * 2 ** Math.max(job.attemptsMade, 0);
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "AbortError") {
      return "Request timed out";
    }
    return error.message;
  }
  return String(error);
}
