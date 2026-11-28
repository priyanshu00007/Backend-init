import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "prom-client";

export interface MetricsBundle {
  registry: Registry;
  httpRequestsTotal: Counter<"method" | "route" | "status">;
  httpRequestDuration: Histogram<"method" | "route" | "status">;
  httpErrorsTotal: Counter<"route" | "status">;
  dbQueryDuration: Histogram<"operation">;
  redisOperationsTotal: Counter<"operation" | "result">;
  queueJobsTotal: Counter<"queue" | "job" | "status">;
  queueJobDuration: Histogram<"queue" | "job">;
  queueDepth: Gauge<"queue">;
  paymentEventsTotal: Counter<"provider" | "event" | "status">;
  webhookDeliveriesTotal: Counter<"status">;
  notificationsTotal: Counter<"channel" | "status">;
  activeSessions: Gauge<"type">;
  render(): Promise<string>;
  contentType: string;
}

/**
 * One registry per process. Metric names and labels are intentionally low
 * cardinality — never label by user id or request id.
 */
export function createMetrics(options: { serviceName: string; defaultMetrics?: boolean }): MetricsBundle {
  const registry = new Registry();
  registry.setDefaultLabels({ service: options.serviceName });

  if (options.defaultMetrics !== false) {
    collectDefaultMetrics({ register: registry, prefix: "nodejs_" });
  }

  const httpRequestsTotal = new Counter({
    name: "http_requests_total",
    help: "Total HTTP requests processed",
    labelNames: ["method", "route", "status"] as const,
    registers: [registry],
  });

  const httpRequestDuration = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request duration in seconds",
    labelNames: ["method", "route", "status"] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });

  const httpErrorsTotal = new Counter({
    name: "http_errors_total",
    help: "Total HTTP error responses (status >= 400)",
    labelNames: ["route", "status"] as const,
    registers: [registry],
  });

  const dbQueryDuration = new Histogram({
    name: "db_query_duration_seconds",
    help: "Database query duration in seconds",
    labelNames: ["operation"] as const,
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [registry],
  });

  const redisOperationsTotal = new Counter({
    name: "redis_operations_total",
    help: "Redis operations by result",
    labelNames: ["operation", "result"] as const,
    registers: [registry],
  });

  const queueJobsTotal = new Counter({
    name: "queue_jobs_total",
    help: "Background jobs by queue and outcome",
    labelNames: ["queue", "job", "status"] as const,
    registers: [registry],
  });

  const queueJobDuration = new Histogram({
    name: "queue_job_duration_seconds",
    help: "Background job processing duration",
    labelNames: ["queue", "job"] as const,
    buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 30, 60, 300],
    registers: [registry],
  });

  const queueDepth = new Gauge({
    name: "queue_depth",
    help: "Number of waiting jobs per queue",
    labelNames: ["queue"] as const,
    registers: [registry],
  });

  const paymentEventsTotal = new Counter({
    name: "payment_events_total",
    help: "Payment lifecycle events",
    labelNames: ["provider", "event", "status"] as const,
    registers: [registry],
  });

  const webhookDeliveriesTotal = new Counter({
    name: "webhook_deliveries_total",
    help: "Outgoing webhook delivery attempts by result",
    labelNames: ["status"] as const,
    registers: [registry],
  });

  const notificationsTotal = new Counter({
    name: "notifications_total",
    help: "Notifications dispatched by channel and result",
    labelNames: ["channel", "status"] as const,
    registers: [registry],
  });

  const activeSessions = new Gauge({
    name: "active_sessions",
    help: "Currently active sessions / connections",
    labelNames: ["type"] as const,
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpRequestDuration,
    httpErrorsTotal,
    dbQueryDuration,
    redisOperationsTotal,
    queueJobsTotal,
    queueJobDuration,
    queueDepth,
    paymentEventsTotal,
    webhookDeliveriesTotal,
    notificationsTotal,
    activeSessions,
    render: () => registry.metrics(),
    contentType: registry.contentType,
  };
}

/** Metrics registry for the worker process (no HTTP server needed). */
export function createWorkerMetrics(serviceName: string): MetricsBundle {
  return createMetrics({ serviceName, defaultMetrics: true });
}

export type Metrics = MetricsBundle;
