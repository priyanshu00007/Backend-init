import { SubscriptionStatus, withTransaction } from "@backendos/database";
import { createPaymentAdapter } from "@backendos/providers";
import type { PaymentAdapter } from "@backendos/providers";
import {
  AUDIT_ACTIONS,
  ConflictError,
  NotFoundError,
  buildPaginationMeta,
  toSkipTake,
} from "@backendos/shared";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import type { CancelSubscriptionInput, CreateSubscriptionInput, ListSubscriptionsQuery } from "./schemas";

const adapters = new WeakMap<FastifyInstance, PaymentAdapter>();

function adapterFor(app: FastifyInstance): PaymentAdapter {
  const cached = adapters.get(app);
  if (cached) return cached;
  const adapter = createPaymentAdapter(app.config);
  adapters.set(app, adapter);
  return adapter;
}

function toSubscriptionStatus(status: string): SubscriptionStatus {
  const value = status.trim().toLowerCase();
  if (value === "trialing") return SubscriptionStatus.TRIALING;
  if (value === "active") return SubscriptionStatus.ACTIVE;
  if (value === "past_due") return SubscriptionStatus.PAST_DUE;
  if (value === "paused") return SubscriptionStatus.PAUSED;
  if (value === "expired" || value === "incomplete_expired") return SubscriptionStatus.EXPIRED;
  return SubscriptionStatus.CANCELLED;
}

async function scopedSubscription(app: FastifyInstance, organizationId: string, id: string) {
  const subscription = await app.prisma.subscription.findFirst({
    where: { id, organizationId },
  });
  if (!subscription) throw new NotFoundError("Subscription");
  return subscription;
}

/** Creates the provider subscription first, then records it in one transaction. */
export async function createSubscription(
  app: FastifyInstance,
  organizationId: string,
  userId: string,
  input: CreateSubscriptionInput,
  meta: RequestMetadata,
): Promise<unknown> {
  const adapter = adapterFor(app);
  const user = await app.prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, displayName: true },
  });
  if (!user) throw new NotFoundError("User");

  const customerId =
    input.customerId ??
    (await adapter.createCustomer({
      email: user.email,
      ...(user.displayName ? { name: user.displayName } : {}),
      metadata: { organizationId },
    })).id;

  const providerSubscription = await adapter.createSubscription({
    customerId,
    priceId: input.priceId,
    seats: input.seats,
    ...(input.trialDays !== undefined ? { trialDays: input.trialDays } : {}),
    metadata: { ...(input.metadata ?? {}), organizationId, planCode: input.planCode },
  });

  const subscription = await withTransaction(app.prisma, async (tx) =>
    tx.subscription.create({
      data: {
        organizationId,
        userId,
        provider: app.config.payments.defaultProvider === "stripe" ? "STRIPE" : "RAZORPAY",
        providerSubscriptionId: providerSubscription.id,
        providerCustomerId: customerId,
        planCode: input.planCode,
        status: toSubscriptionStatus(providerSubscription.status),
        seats: input.seats,
        currentPeriodStart: providerSubscription.currentPeriodStart ?? null,
        currentPeriodEnd: providerSubscription.currentPeriodEnd ?? null,
        trialEndsAt: input.trialDays
          ? new Date(Date.now() + input.trialDays * 24 * 60 * 60 * 1000)
          : null,
        metadata: (input.metadata ?? {}) as never,
      },
      select: { id: true, status: true, planCode: true },
    }),
  );

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.SUBSCRIPTION_UPDATED,
    resource: "subscription",
    resourceId: subscription.id,
    actorUserId: userId,
    organizationId,
    metadata: { planCode: input.planCode, status: subscription.status },
    request: meta,
  });

  return subscription;
}

export async function listSubscriptions(
  app: FastifyInstance,
  organizationId: string,
  query: ListSubscriptionsQuery,
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where = {
    organizationId,
    ...(query.status ? { status: query.status as SubscriptionStatus } : {}),
  };
  const { skip, take } = toSkipTake(query);
  const [total, subscriptions] = await Promise.all([
    app.prisma.subscription.count({ where }),
    app.prisma.subscription.findMany({ where, skip, take, orderBy: { createdAt: "desc" } }),
  ]);
  return {
    items: subscriptions,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

export async function getSubscription(
  app: FastifyInstance,
  organizationId: string,
  id: string,
): Promise<unknown> {
  return scopedSubscription(app, organizationId, id);
}

export async function cancelSubscription(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  id: string,
  input: CancelSubscriptionInput,
  meta: RequestMetadata,
): Promise<unknown> {
  const subscription = await scopedSubscription(app, organizationId, id);
  if (subscription.status === SubscriptionStatus.CANCELLED) {
    throw new ConflictError("Subscription is already cancelled");
  }
  const providerId = subscription.providerSubscriptionId;
  if (!providerId) throw new ConflictError("Subscription has no provider reference");

  const providerSubscription = await adapterFor(app).cancelSubscription({
    subscriptionId: providerId,
    cancelAtPeriodEnd: input.cancelAtPeriodEnd,
  });

  const updated = await withTransaction(app.prisma, async (tx) =>
    tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: toSubscriptionStatus(providerSubscription.status),
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        ...(!input.cancelAtPeriodEnd ? { cancelledAt: new Date() } : {}),
      },
      select: { id: true, status: true, cancelAtPeriodEnd: true },
    }),
  );

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.SUBSCRIPTION_UPDATED,
    resource: "subscription",
    resourceId: subscription.id,
    actorUserId,
    organizationId,
    metadata: { operation: "cancel", cancelAtPeriodEnd: input.cancelAtPeriodEnd },
    request: meta,
  });

  return updated;
}

export async function resumeSubscription(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  id: string,
  meta: RequestMetadata,
): Promise<unknown> {
  const subscription = await scopedSubscription(app, organizationId, id);
  if (!subscription.cancelAtPeriodEnd && subscription.status !== SubscriptionStatus.CANCELLED) {
    throw new ConflictError("Subscription is not scheduled for cancellation");
  }

  const updated = await withTransaction(app.prisma, async (tx) =>
    tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: SubscriptionStatus.ACTIVE,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      },
      select: { id: true, status: true, cancelAtPeriodEnd: true },
    }),
  );

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.SUBSCRIPTION_UPDATED,
    resource: "subscription",
    resourceId: subscription.id,
    actorUserId,
    organizationId,
    metadata: { operation: "resume" },
    request: meta,
  });

  return updated;
}
