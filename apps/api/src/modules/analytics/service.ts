import { JOB_NAMES, QUEUES } from "@backendos/shared";
import { Prisma } from "@backendos/database";
import type { FastifyInstance } from "fastify";
import type { AnalyticsSummaryQuery, TrackEventInput } from "./schemas";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const TOP_EVENT_LIMIT = 10;

export interface AnalyticsWindow {
  from: Date;
  to: Date;
}

/**
 * Analytics is write-heavy and never on the request's critical path, so the
 * event is handed to the worker and the API answers immediately.
 */
export async function trackEvent(
  app: FastifyInstance,
  organizationId: string | undefined,
  userId: string,
  input: TrackEventInput,
): Promise<{ accepted: true }> {
  await app.queues.enqueue(QUEUES.ANALYTICS, JOB_NAMES.TRACK_ANALYTICS, {
    eventName: input.eventName,
    ...(organizationId ? { organizationId } : {}),
    userId,
    ...(input.properties ? { properties: input.properties } : {}),
  });

  return { accepted: true };
}

export function resolveWindow(query: AnalyticsSummaryQuery): AnalyticsWindow {
  const to = query.to ?? new Date();
  const from = query.from ?? new Date(to.getTime() - query.days * MILLISECONDS_PER_DAY);
  return { from, to };
}

export async function getAnalyticsSummary(
  app: FastifyInstance,
  organizationId: string,
  query: AnalyticsSummaryQuery,
) {
  const { from, to } = resolveWindow(query);

  const where: Prisma.AnalyticsEventWhereInput = {
    organizationId,
    createdAt: { gte: from, lte: to },
  };

  const [totalEvents, topEvents, daily] = await Promise.all([
    app.prisma.analyticsEvent.count({ where }),
    app.prisma.analyticsEvent.groupBy({
      by: ["name"],
      where,
      _count: { _all: true },
      orderBy: { _count: { name: "desc" } },
      take: TOP_EVENT_LIMIT,
    }),
    app.prisma.$queryRaw<Array<{ day: Date; count: number }>>(Prisma.sql`
      SELECT date_trunc('day', "createdAt") AS "day", COUNT(*)::int AS "count"
      FROM "analytics_events"
      WHERE "organizationId" = CAST(${organizationId} AS uuid)
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
      GROUP BY 1
      ORDER BY 1
    `),
  ]);

  return {
    window: { from: from.toISOString(), to: to.toISOString() },
    totalEvents,
    topEvents: topEvents.map((entry) => ({ name: entry.name, count: entry._count._all })),
    daily: daily.map((entry) => ({
      date: entry.day.toISOString().slice(0, 10),
      count: Number(entry.count),
    })),
  };
}
