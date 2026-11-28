import { trace, type Tracer } from "@opentelemetry/api";

export interface TracingOptions {
  enabled: boolean;
  serviceName: string;
  serviceVersion?: string;
  otlpEndpoint: string;
  sampleRatio?: number;
  otlpHeaders?: string;
}

export interface TracingHandle {
  shutdown: () => Promise<void>;
}

/**
 * Starts OpenTelemetry tracing with OTLP/HTTP export (Grafana Tempo).
 * Tracing is optional: a failure to initialise never prevents the API from
 * serving traffic, it only logs a warning.
 */
export async function initTracing(options: TracingOptions): Promise<TracingHandle | undefined> {
  if (!options.enabled) return undefined;

  try {
    const [{ NodeSDK }, { getNodeAutoInstrumentations }, { OTLPTraceExporter }] = await Promise.all([
      import("@opentelemetry/sdk-node"),
      import("@opentelemetry/auto-instrumentations-node"),
      import("@opentelemetry/exporter-trace-otlp-http"),
    ]);

    const headers = parseHeaders(options.otlpHeaders);
    const exporter = new OTLPTraceExporter({
      url: `${options.otlpEndpoint.replace(/\/$/, "")}/v1/traces`,
      ...(headers ? { headers } : {}),
    });

    const sdk = new NodeSDK({
      traceExporter: exporter,
      serviceName: options.serviceName,
      instrumentations: [
        getNodeAutoInstrumentations({
          "@opentelemetry/instrumentation-fs": { enabled: false },
        }),
      ],
    });

    sdk.start();

    return {
      shutdown: async () => {
        await sdk.shutdown();
      },
    };
  } catch (error) {
    // Tracing must never break the application.
    // eslint-disable-next-line no-console
    console.warn(
      `[tracing] failed to initialise OTel exporter: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  }
}

function parseHeaders(raw?: string): Record<string, string> | undefined {
  if (!raw) return undefined;
  const result: Record<string, string> = {};
  for (const pair of raw.split(",")) {
    const [key, ...rest] = pair.split("=");
    if (!key || rest.length === 0) continue;
    result[key.trim()] = rest.join("=").trim();
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Returns a tracer for manual spans (e.g. payment provider calls). */
export function getTracer(name: string): Tracer {
  return trace.getTracer(name);
}

/** Current trace id for log correlation, if a span is active. */
export function getActiveTraceId(): string | undefined {
  const span = trace.getActiveSpan();
  return span?.spanContext().traceId;
}
