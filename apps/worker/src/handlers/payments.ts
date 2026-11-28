/**
 * Payment queue handler.
 *
 * Supports three actions:
 *  - `reconcile`        re-read the payment from the provider and align the row
 *  - `capture`          capture a pending payment (never captures twice)
 *  - `failure-handling` mark the payment as failed with the failure reason
 *
 * All actions are idempotent: the current row status is always inspected
 * before the provider is called.
 */

import { PaymentStatus, Prisma } from "@backendos/database";
import type { Payment } from "@backendos/database";
import type { PaymentJobData } from "@backendos/shared";
import type { PaymentAdapter } from "@backendos/providers";
import { UnrecoverableError, type Job } from "bullmq";
import type { WorkerContext } from "../context";

export async function handlePayment(
  job: Job<PaymentJobData>,
  ctx: WorkerContext,
): Promise<void> {
  const { paymentId, action } = job.data;

  const payment = await ctx.prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) {
    throw new Error(`Payment ${paymentId} not found`);
  }

  const adapter = ctx.payments();
  if (adapter.provider !== payment.provider.toLowerCase()) {
    ctx.logger.warn(
      { paymentId, provider: payment.provider, adapterProvider: adapter.provider },
      "payment adapter does not match the stored payment provider",
    );
  }

  switch (action) {
    case "reconcile":
      await reconcilePayment(ctx, payment, adapter);
      return;
    case "capture":
      await capturePayment(ctx, payment, adapter);
      return;
    case "failure-handling":
      await failPayment(ctx, payment, adapter);
      return;
    default: {
      const unsupported: string = action;
      throw new UnrecoverableError(`Unsupported payment action: ${unsupported}`);
    }
  }
}

async function reconcilePayment(
  ctx: WorkerContext,
  payment: Payment,
  adapter: PaymentAdapter,
): Promise<void> {
  const providerPaymentId = payment.providerPaymentId ?? payment.providerOrderId;
  if (!providerPaymentId) {
    ctx.logger.warn({ paymentId: payment.id }, "payment has no provider reference to reconcile");
    return;
  }

  const providerPayment = await adapter.getPayment({ paymentId: providerPaymentId });
  const status = mapProviderStatus(providerPayment.status);

  const data: Prisma.PaymentUpdateInput = {};
  if (status && status !== payment.status) {
    data.status = status;
  }
  if (providerPayment.amount !== undefined && providerPayment.amount !== payment.amount) {
    data.amount = providerPayment.amount;
  }
  if (providerPayment.id && providerPayment.id !== payment.providerPaymentId) {
    data.providerPaymentId = providerPayment.id;
  }
  if (status === PaymentStatus.CAPTURED && !payment.paidAt) {
    data.paidAt = providerPayment.capturedAt ?? new Date();
  }

  if (Object.keys(data).length === 0) {
    ctx.logger.debug({ paymentId: payment.id }, "payment already aligned with the provider");
    return;
  }

  await ctx.prisma.payment.update({ where: { id: payment.id }, data });
  ctx.logger.info(
    { paymentId: payment.id, status: status ?? payment.status },
    "payment reconciled with the provider",
  );
}

async function capturePayment(
  ctx: WorkerContext,
  payment: Payment,
  adapter: PaymentAdapter,
): Promise<void> {
  if (payment.status === PaymentStatus.CAPTURED) {
    ctx.logger.info({ paymentId: payment.id }, "payment already captured, skipping");
    return;
  }

  if (
    payment.status === PaymentStatus.FAILED ||
    payment.status === PaymentStatus.REFUNDED ||
    payment.status === PaymentStatus.CANCELLED
  ) {
    ctx.logger.warn(
      { paymentId: payment.id, status: payment.status },
      "payment cannot be captured in its current status, skipping",
    );
    return;
  }

  const providerPaymentId = payment.providerPaymentId ?? payment.providerOrderId;
  if (!providerPaymentId) {
    throw new UnrecoverableError(`Payment ${payment.id} has no provider reference to capture`);
  }

  // Read the provider state first: a payment that was captured but never
  // written back to the database must not be captured a second time.
  const current = await adapter.getPayment({ paymentId: providerPaymentId });
  if (mapProviderStatus(current.status) === PaymentStatus.CAPTURED) {
    await ctx.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.CAPTURED,
        paidAt: current.capturedAt ?? payment.paidAt ?? new Date(),
        providerPaymentId: current.id || payment.providerPaymentId,
      },
    });
    ctx.logger.info({ paymentId: payment.id }, "payment was already captured at the provider");
    return;
  }

  const captured = await adapter.capture({ paymentId: providerPaymentId });

  await ctx.prisma.payment.update({
    where: { id: payment.id },
    data: {
      status: PaymentStatus.CAPTURED,
      paidAt: captured.capturedAt ?? new Date(),
      ...(captured.id ? { providerPaymentId: captured.id } : {}),
      ...(captured.amount !== undefined ? { amount: captured.amount } : {}),
      failureReason: null,
    },
  });

  ctx.logger.info(
    { paymentId: payment.id, provider: adapter.provider },
    "payment captured",
  );
}

async function failPayment(
  ctx: WorkerContext,
  payment: Payment,
  adapter: PaymentAdapter,
): Promise<void> {
  if (payment.status === PaymentStatus.FAILED) {
    ctx.logger.info({ paymentId: payment.id }, "payment already failed, skipping");
    return;
  }

  if (payment.status === PaymentStatus.CAPTURED) {
    ctx.logger.warn(
      { paymentId: payment.id },
      "payment was already captured, refusing to mark it as failed",
    );
    return;
  }

  let reason = payment.failureReason ?? "Payment failed at the provider";

  const providerPaymentId = payment.providerPaymentId ?? payment.providerOrderId;
  if (providerPaymentId) {
    try {
      const providerPayment = await adapter.getPayment({ paymentId: providerPaymentId });
      const status = mapProviderStatus(providerPayment.status);

      if (status === PaymentStatus.CAPTURED) {
        await ctx.prisma.payment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.CAPTURED,
            paidAt: providerPayment.capturedAt ?? payment.paidAt ?? new Date(),
          },
        });
        ctx.logger.warn(
          { paymentId: payment.id },
          "provider reports the payment as captured, aligned the row instead of failing it",
        );
        return;
      }

      if (status === PaymentStatus.FAILED || providerPayment.status) {
        reason = `Provider reported status "${providerPayment.status}"`;
      }
    } catch (error) {
      ctx.logger.warn(
        { err: error, paymentId: payment.id },
        "could not read the payment from the provider, using the stored failure reason",
      );
    }
  }

  await ctx.prisma.payment.update({
    where: { id: payment.id },
    data: { status: PaymentStatus.FAILED, failureReason: reason },
  });

  ctx.logger.info({ paymentId: payment.id, reason }, "payment marked as failed");
}

/** Maps a provider status string onto the internal payment status. */
export function mapProviderStatus(status: string): PaymentStatus | undefined {
  const normalized = status.trim().toLowerCase();

  if (["captured", "paid", "succeeded", "success", "complete", "completed"].includes(normalized)) {
    return PaymentStatus.CAPTURED;
  }
  if (["authorized", "authorised"].includes(normalized)) {
    return PaymentStatus.AUTHORIZED;
  }
  if (["pending", "created", "processing", "created_pending"].includes(normalized)) {
    return PaymentStatus.PENDING;
  }
  if (["failed", "failure", "error", "canceled", "cancelled"].includes(normalized)) {
    return PaymentStatus.FAILED;
  }
  if (["refunded", "partially_refunded"].includes(normalized)) {
    return PaymentStatus.REFUNDED;
  }

  return undefined;
}
