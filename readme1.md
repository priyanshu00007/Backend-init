# BackendOS — Built Platform Summary

This document summarizes everything built in the BackendOS universal backend starter kit.

## 📦 Technology Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js LTS |
| Language | TypeScript (strict mode) |
| Package Manager | pnpm |
| Backend Framework | Fastify |
| ORM | Prisma |
| Primary Database | PostgreSQL |
| Cache | Redis |
| Background Jobs | BullMQ |
| API Documentation | OpenAPI / Swagger |
| Validation | Zod |
| Logging | Pino |
| Containerization | Docker + Docker Compose |
| Reverse Proxy / Gateway | Traefik |
| Testing | Vitest |
| HTTP Testing | Fastify Inject |
| CI/CD | GitHub Actions |

---

## 🏗️ Architecture

A **modular monolith** using clean architecture and domain-oriented module boundaries.

Each feature has its own isolated module. Dependency injection is used where appropriate.

---

## 📁 Repository Structure

```
backendos/
  apps/
    api/          # Fastify HTTP API
    worker/       # BullMQ consumer worker
  packages/
    config/       # Env validation (Zod)
    shared/       # Errors, responses, pagination, crypto, permissions, queues, templates
    types/        # Cross-cutting domain types
    database/     # Prisma client + health checks
    observability/# Pino logger, Prometheus metrics, OpenTelemetry tracing
  prisma/
    schema.prisma # Full data model
  scripts/
    seed.ts       # Bootstrap demo data
  tests/
    auth.test.ts  # Auth module tests
  .env.example
  docker-compose.yml
  Dockerfile.api
  Dockerfile.worker
  package.json
  tsconfig.json
```

---

## 🚀 Quick Start

### 1. Clone & install

```bash
git clone <repo-url>
cd backendos
pnpm install
```

### 2. Environment

```bash
cp .env.example .env
# Fill in required values
```

### 3. Start infrastructure

```bash
pnpm docker:up
```

Starts: PostgreSQL, Redis, Traefik, API (Fastify), Worker (BullMQ), Prometheus, Grafana, Loki, Tempo, Alertmanager, cAdvisor, node-exporter

### 4. Run migrations & seed

```bash
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

Creates SUPER_ADMIN user, demo organization, and API key.

### 5. Start development server

```bash
pnpm dev:api
```

Visit: `http://localhost:3000`, `http://localhost:3000/docs` (Swagger), `http://localhost:3000/health`, `http://localhost:3000/metrics`

---

## 🔐 Authentication & Authorization

### Features

- User registration with email verification
- Login/logout with access + refresh tokens
- Refresh token rotation + revocation
- MFA (TOTP) — Google Authenticator / Authy compatible
- Password reset flow
- Session management per user/device
- API key authentication (machine-to-machine)
- RBAC: SUPER_ADMIN, ADMIN, MANAGER, USER + custom roles
- Permission-based authorization (granular resource:action keys)
- Organization-level permissions (multi-tenancy)
- Cookie-based auth (optional)
- CSRF protection for cookie mutations

### Key Endpoints

| Method | Path | Auth |
|--------|------|------|
| `POST` | `/api/v1/auth/register` | public |
| `POST` | `/api/v1/auth/login` | public |
| `POST` | `/api/v1/auth/refresh` | bearer |
| `POST` | `/api/v1/auth/logout` | bearer |
| `GET` | `/api/v1/auth/me` | bearer |
| `PATCH` | `/api/v1/auth/password` | bearer |

---

## 💳 Payment Infrastructure

### Provider‑agnostic abstraction

Support two payment providers via `PAYMENT_DEFAULT_PROVIDER` env var.

### Razorpay

- Order creation, payment init/capture, webhook signature verification, refunds, test/live mode

### Stripe

- Payment Intent, Checkout Sessions, refunds, subscription billing, customer management, webhook verification

### Unified API

| Endpoint | Description |
|----------|-------------|
| `POST /api/v1/payments` | Create provider order |
| `POST /api/v1/payments/capture` | Confirm / capture payment |
| `POST /api/v1/payments/refund` | Initiate refund |
| `POST /api/v1/payments/checkout-session` | Stripe checkout URL |
| `POST /api/v1/payments/webhook/{provider}` | Provider webhook receiver |

Webhooks verified via HMAC signature, stored idempotently.

---

## 🗃️ Database (Prisma)

Core models: User, Organization, Membership, Role, Permission, Session, ApiKey, Payment, Subscription, WebhookEndpoint, WebhookEvent, WebhookDelivery, Notification, FileObject, AuditLog, BackgroundJob, AnalyticsEvent, IdempotencyKey, OutboxEvent

- UUID primary keys
- Soft deletion where appropriate
- Tenant‑scoped indexes
- Foreign‑key constraints
- Enums for statuses, roles, payment/subscription states

Run: `pnpm db:migrate`, `pnpm db:deploy`, `pnpm db:studio`

---

## 📊 Observability

### Metrics (Prometheus)

- `http_requests_total` — method + route + status
- `http_request_duration_seconds` — histogram p50/p95/p99
- `http_errors_total` — error rate by route
- `db_query_duration_seconds` — query latency
- `redis_operations_total` — cache ops
- `queue_jobs_total` — BullMQ job outcomes
- `queue_job_duration_seconds` — worker timing
- `active_sessions`, `payment_events_total`, `webhook_deliveries_total`, `notifications_total`

### Tracing (OpenTelemetry → Grafana Tempo)

- HTTP request spans, DB query spans, Redis span, background job spans, external API spans
- Correlation IDs via `x-request-id`

### Logging (Pino)

- Structured JSON logs
- Redacted sensitive fields
- Optional pretty‑printing in dev
- Can ship to Grafana Loki

### Grafana Dashboards

1. **BackendOS Overview** — HTTP errors, active sessions, DB latency, queue depth
2. **BackendOS Payments** — payment events, success rate, refund rate, webhook failures

### Alerts (Alertmanager)

Rules for: high error rate, high p95/p99 latency, app unavailable, DB/Redis unavailable, high CPU/memory, queue backlog, payment failure spikes, webhook delivery failures.

---

## 🐳 Docker & Deployment

### Infrastructure

```bash
pnpm docker:up     # start all services
pnpm docker:down   # stop & remove
pnpm docker:logs   # tail API + worker logs
```

### API Service

Multi-stage Dockerfile: builder (pnpm install + build) → runtime (production deps + built code)

### Worker Service

Same pattern, runs BullMQ consumer.

### Production

1. Set `NODE_ENV=production` with real secrets
2. Run `pnpm db:deploy`
3. Deploy behind Traefik with TLS
4. Ensure Redis/PostgreSQL backups

---

## 🧪 Testing

```bash
pnpm test          # Vitest suite
pnpm test:coverage # with coverage
```

Unit suites live in `tests/unit`; HTTP suites live in `tests/integration` and
use `app.inject()`. Integration tests skip themselves when PostgreSQL or Redis
is unreachable, so `pnpm test` works on a bare checkout.

Vitest config: aliases `@backendos/*` → `packages/*`, coverage thresholds (55% lines, 55% functions, 50% branches), `fastify.inject()` environment.

---

## 📜 Licensing

MIT © BackendOS

---

## 🛠️ Development Scripts

| Script | Description |
|--------|-------------|
| `pnpm dev` | Start API in dev mode |
| `pnpm build` | Type-check + compile |
| `pnpm start` | Run production API |
| `pnpm worker:dev` | Start BullMQ worker |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | tsc --noEmit |
| `pnpm test` | Vitest run |
| `pnpm test:coverage` | Vitest + coverage |
| `pnpm db:generate` | Prisma generate |
| `pnpm db:migrate` | Create migration |
| `pnpm db:deploy` | Apply migrations |
| `pnpm db:seed` | Bootstrap demo data |
| `pnpm docker:up` | Docker Compose up |
| `pnpm docker:down` | Docker Compose down |

---

## 📬 Further Roadmap

- [x] Auth + RBAC
- [x] Payments (Razorpay + Stripe)
- [x] Webhooks + idempotency
- [x] Background jobs (BullMQ)
- [x] File storage abstraction (S3 / R2 / local)
- [x] Notifications (email / SMS / push)
- [x] Full observability stack
- [x] Docker Compose + health checks
- [x] CI/CD pipelines
- [x] Checked-in Prisma migration + full documentation

Out of scope for this starter (not planned for init):

- [ ] Type‑safe API client
- [ ] GraphQL gateway
- [ ] Multi‑region support

---

## 🙋‍♂️ Getting Help

- Open an issue for bugs or feature requests
- Review `SECURITY.md` for security policies
- Contributions welcome — see `CONTRIBUTING.md`