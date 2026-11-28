import {
  AUDIT_ACTIONS,
  BadRequestError,
  ConflictError,
  JOB_NAMES,
  NotFoundError,
  QUEUES,
  buildPaginationMeta,
  randomToken,
  toSkipTake,
} from "@backendos/shared";
import type { Prisma } from "@backendos/database";
import type { RequestMetadata } from "@backendos/types";
import type { FastifyInstance } from "fastify";
import { writeAuditLog } from "../../lib/audit";
import type {
  CreateEndpointInput,
  ListDeliveriesQuery,
  ListEndpointsQuery,
  TestEndpointInput,
} from "./schemas";

/** Event name used by the "send a test event" endpoint. */
export const WEBHOOK_TEST_EVENT = "webhook.test";

const AUDIT_WEBHOOK_TEST_SENT = "webhook.test_sent";

const endpointSelect = {
  id: true,
  organizationId: true,
  url: true,
  description: true,
  events: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WebhookEndpointSelect;

/**
 * Detects hosts that must never receive an outgoing webhook.
 *
 * Blocking private, loopback and link-local addresses is the first line of
 * defence against SSRF: a tenant must not be able to make the platform call
 * internal services (databases, metadata endpoints, admin panels).
 */
function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;

  const octets = parts.map((part) => Number(part));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;

  const [first, second] = octets as [number, number, number, number];
  if (first === 0) return true; // "this" network
  if (first === 10) return true; // private
  if (first === 127) return true; // loopback
  if (first === 172 && second >= 16 && second <= 31) return true; // private
  if (first === 192 && second === 168) return true; // private
  if (first === 169 && second === 254) return true; // link-local / cloud metadata
  return false;
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (!host) return true;

  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".internal") || host.endsWith(".local")) return true;
  if (host === "::1" || host === "::") return true;
  if (host.startsWith("::ffff:")) return isPrivateIpv4(host.slice("::ffff:".length));

  if (host.includes(":")) {
    // IPv6 unique local (fc00::/7) and link-local (fe80::/10) ranges.
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
    return false;
  }

  return isPrivateIpv4(host);
}

/**
 * Validates a webhook target URL.
 *
 * @throws {BadRequestError} when the URL is malformed, uses a non-HTTP scheme,
 * uses plain HTTP in production, or points at a private/loopback host.
 */
export function assertSafeWebhookUrl(rawUrl: string, isProduction: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestError("Webhook target URL is not a valid URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new BadRequestError("Webhook target URL must use the http or https scheme");
  }
  if (isProduction && parsed.protocol !== "https:") {
    throw new BadRequestError("Webhook target URL must use https in production");
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new BadRequestError(
      "Webhook target URL must not point to a private, loopback or link-local host",
    );
  }

  return parsed;
}

export async function registerEndpoint(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  input: CreateEndpointInput,
  meta: RequestMetadata,
) {
  assertSafeWebhookUrl(input.url, app.config.app.isProduction);

  const secret = randomToken(32);
  const endpoint = await app.prisma.webhookEndpoint.create({
    data: {
      organizationId,
      url: input.url,
      secret,
      description: input.description ?? null,
      events: input.events as unknown as Prisma.InputJsonValue,
      isActive: input.isActive,
    },
    select: endpointSelect,
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.WEBHOOK_ENDPOINT_CREATED,
    resource: "webhook_endpoint",
    resourceId: endpoint.id,
    actorUserId,
    organizationId,
    metadata: { url: endpoint.url, events: input.events },
    request: meta,
  });

  // The signing secret is returned exactly once; it is never readable again.
  return { ...endpoint, secret };
}

export async function listEndpoints(
  app: FastifyInstance,
  organizationId: string,
  query: ListEndpointsQuery,
) {
  const where: Prisma.WebhookEndpointWhereInput = {
    organizationId,
    ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    ...(query.event ? { events: { array_contains: [query.event] } } : {}),
    ...(query.search
      ? {
          OR: [
            { url: { contains: query.search, mode: "insensitive" } },
            { description: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const { skip, take } = toSkipTake(query);
  const [total, endpoints] = await Promise.all([
    app.prisma.webhookEndpoint.count({ where }),
    app.prisma.webhookEndpoint.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: "desc" },
      select: endpointSelect,
    }),
  ]);

  return {
    items: endpoints,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

export async function getEndpoint(app: FastifyInstance, organizationId: string, endpointId: string) {
  const endpoint = await app.prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, organizationId },
    select: endpointSelect,
  });
  if (!endpoint) throw new NotFoundError("Webhook endpoint");
  return endpoint;
}

export async function deleteEndpoint(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  endpointId: string,
  meta: RequestMetadata,
) {
  const endpoint = await app.prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, organizationId },
    select: { id: true, url: true },
  });
  if (!endpoint) throw new NotFoundError("Webhook endpoint");

  await app.prisma.webhookEndpoint.delete({ where: { id: endpoint.id } });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.WEBHOOK_ENDPOINT_DELETED,
    resource: "webhook_endpoint",
    resourceId: endpoint.id,
    actorUserId,
    organizationId,
    metadata: { url: endpoint.url },
    request: meta,
  });

  return { deleted: true };
}

/**
 * Creates one delivery per subscribed endpoint and hands the actual HTTP call
 * to the worker. Returns the created delivery ids.
 */
export async function emit(
  app: FastifyInstance,
  organizationId: string,
  eventName: string,
  payload: Record<string, unknown>,
  options: { endpointId?: string } = {},
) {
  const where: Prisma.WebhookEndpointWhereInput = options.endpointId
    ? { organizationId, id: options.endpointId }
    : { organizationId, isActive: true, events: { array_contains: [eventName] } };

  const endpoints = await app.prisma.webhookEndpoint.findMany({
    where,
    select: { id: true },
  });
  if (endpoints.length === 0) return [];

  const deliveries = await app.prisma.$transaction(
    endpoints.map((endpoint) =>
      app.prisma.webhookDelivery.create({
        data: {
          endpointId: endpoint.id,
          eventName,
          payload: payload as unknown as Prisma.InputJsonValue,
          status: "PENDING",
          nextAttemptAt: new Date(),
        },
        select: { id: true },
      }),
    ),
  );

  await Promise.all(
    deliveries.map((delivery) =>
      app.queues.enqueue(QUEUES.WEBHOOKS, JOB_NAMES.DELIVER_WEBHOOK, { deliveryId: delivery.id }),
    ),
  );

  return deliveries.map((delivery) => delivery.id);
}

/** Sends a synthetic event to a single endpoint so integrators can verify it. */
export async function sendTestEvent(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  endpointId: string,
  input: TestEndpointInput,
  meta: RequestMetadata,
) {
  const endpoint = await app.prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, organizationId },
    select: { id: true, url: true },
  });
  if (!endpoint) throw new NotFoundError("Webhook endpoint");

  const payload = {
    ...(input.payload ?? {}),
    test: true,
    endpointId: endpoint.id,
    emittedAt: new Date().toISOString(),
  };

  const deliveryIds = await emit(app, organizationId, WEBHOOK_TEST_EVENT, payload, { endpointId });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_WEBHOOK_TEST_SENT,
    resource: "webhook_endpoint",
    resourceId: endpoint.id,
    actorUserId,
    organizationId,
    metadata: { deliveryIds },
    request: meta,
  });

  return { deliveryIds, eventName: WEBHOOK_TEST_EVENT };
}

export async function listDeliveries(
  app: FastifyInstance,
  organizationId: string,
  query: ListDeliveriesQuery,
): Promise<{ items: unknown[]; pagination: ReturnType<typeof buildPaginationMeta> }> {
  const where: Prisma.WebhookDeliveryWhereInput = {
    endpoint: { organizationId },
    ...(query.status ? { status: query.status } : {}),
    ...(query.endpointId ? { endpointId: query.endpointId } : {}),
  };

  const { skip, take } = toSkipTake(query);
  const [total, deliveries] = await Promise.all([
    app.prisma.webhookDelivery.count({ where }),
    app.prisma.webhookDelivery.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: "desc" },
      include: {
        endpoint: { select: { id: true, url: true, description: true } },
      },
    }),
  ]);

  return {
    items: deliveries,
    pagination: buildPaginationMeta(total, query.page, query.limit),
  };
}

export async function getDelivery(
  app: FastifyInstance,
  organizationId: string,
  deliveryId: string,
): Promise<unknown> {
  const delivery = await app.prisma.webhookDelivery.findFirst({
    where: { id: deliveryId, endpoint: { organizationId } },
    include: {
      endpoint: { select: { id: true, url: true, description: true } },
    },
  });
  if (!delivery) throw new NotFoundError("Webhook delivery");
  return delivery;
}

export async function replayDelivery(
  app: FastifyInstance,
  organizationId: string,
  actorUserId: string,
  deliveryId: string,
  meta: RequestMetadata,
): Promise<unknown> {
  const delivery = await app.prisma.webhookDelivery.findFirst({
    where: { id: deliveryId, endpoint: { organizationId } },
    select: { id: true, eventName: true, status: true, endpointId: true },
  });
  if (!delivery) throw new NotFoundError("Webhook delivery");
  if (delivery.status !== "FAILED" && delivery.status !== "DEAD") {
    throw new ConflictError("Only failed or dead deliveries can be replayed");
  }

  const updated = await app.prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      status: "PENDING",
      attempts: 0,
      lastError: null,
      responseStatus: null,
      deliveredAt: null,
      nextAttemptAt: new Date(),
    },
  });

  await app.queues.enqueue(QUEUES.WEBHOOKS, JOB_NAMES.DELIVER_WEBHOOK, {
    deliveryId: updated.id,
  });

  await writeAuditLog(app.prisma, app.logger, {
    action: AUDIT_ACTIONS.WEBHOOK_REPLAYED,
    resource: "webhook_delivery",
    resourceId: updated.id,
    actorUserId,
    organizationId,
    metadata: { endpointId: delivery.endpointId, eventName: delivery.eventName },
    request: meta,
  });

  return updated;
}
