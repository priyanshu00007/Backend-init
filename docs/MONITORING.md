# Monitoring

## Signals

| Signal | Implementation | Destination |
|---|---|---|
| Metrics | `prom-client` via `@backendos/observability` | Prometheus → Grafana |
| Traces | OpenTelemetry (HTTP, DB, Redis, jobs) | Tempo |
| Logs | Pino JSON with redaction | Promtail → Loki |

## Endpoints

- `GET /health` — liveness
- `GET /ready` — database and Redis readiness
- `GET /metrics` — Prometheus scrape endpoint
- `http://localhost:3001` — Grafana (`admin` / `admin`)

The worker exposes its own `/health` and `/metrics` on port `9464`.

## Metric labels

Labels stay low-cardinality: route, method, status, queue, channel and
provider are fine. Never label by user id, request id or email.

## Dashboards and alerts

Provisioned dashboards: **BackendOS Overview** and **BackendOS Payments**.
Alert rules in `infrastructure/prometheus/rules.yml` cover error rate, p95/p99
latency, dependency outages, CPU/memory, disk, queue backlog, repeated job
failures, payment failure spikes and webhook delivery failures. Alertmanager
routes them in `infrastructure/alertmanager/alertmanager.yml`.

## Runbook sketch

1. Check `/ready` to separate application faults from dependency faults.
2. Use the request id from the error envelope to find the correlated log line
   and trace in Grafana.
3. Inspect queue depth on the Overview dashboard before assuming a provider is
   slow; the worker deliberately decouples delivery from the request path.
