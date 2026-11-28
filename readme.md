# BackendOS

A production-ready, universal backend starter kit: one repository that gives you
authentication, multi-tenancy, RBAC, payments, webhooks, file storage,
notifications, background jobs, and a complete observability stack — without
rewriting any of it for your next product.

> Modular monolith · Fastify 5 · TypeScript (strict) · Prisma + PostgreSQL ·
> Redis + BullMQ · OpenTelemetry + Prometheus + Grafana + Loki + Tempo

---

## Why BackendOS

Most backends start as a handful of routes and slowly grow a bespoke
authentication system, a payment integration that only works with one gateway,
and a `console.log` where observability should be. BackendOS ships the
infrastructure every SaaS product ends up needing, as working code:

- **Provider-agnostic by construction.** Stripe and Razorpay sit behind one
  `PaymentAdapter` interface; S3, R2 and the local disk behind one
  `StorageDriver`; email/SMS/push behind one `NotificationDispatcher`.
  Swapping a provider is a configuration change, not a rewrite.
- **Server-verified money.** The client never states that a payment succeeded.
  The API re-verifies with the provider, compares the amount, and only then
  transitions the state machine inside a database transaction.
- **Idempotent everywhere.** Webhook events, background jobs, and money-moving
  endpoints are all safe to replay. Retries never double-charge or double-send.
- **Observable by default.** Prometheus metrics, OpenTelemetry traces and
  structured Pino logs ship from the first commit, wired into a local Grafana
  stack with dashboards and alert rules.

---

## Table of contents

1. [Architecture](#architecture)
2. [Quick start](#quick-start)
3. [Environment](#environment)
4. [Repository layout](#repository-layout)
5. [Feature modules](#feature-modules)
6. [API surface](#api-surface)
7. [Providers](#providers)
8. [Background jobs](#background-jobs)
9. [Observability](#observability)
10. [Testing](#testing)
11. [Scripts](#scripts)
12. [Deployment](#deployment)
13. [Further documentation](#further-documentation)

---

## Architecture

```
                    ┌──────────────────────────────────────────┐
  client ──────────▶│ Traefik (TLS, rate limit, routing, logs) │
                    └────────────────┬─────────────────────────┘
                                     │
                 ┌───────────────────▼────────────────────┐
                 │  Fastify API  (apps/api)                │
                 │  routes → services → repositories → DB  │
                 └───────┬───────────────────┬──────────────┘
                         │                   │
             ┌───────────▼────────┐  ┌───────▼─────────────┐
             │ BullMQ Worker      │  │ OpenTelemetry        │
             │ (apps/worker)      │  │ traces → Tempo       │
             └───────────┬────────┘  └─────────────────────┘
                         │
        ┌────────────────▼─────────────────────────────┐
        │ PostgreSQL      Redis        Object storage  │
        │ (Prisma)        (cache+queue) (S3 / R2 / disk) │
        └──────────────────────────────────────────────┘
```

Each feature lives in its own module under `apps/api/src/modules/<feature>/`
with a `routes.ts` / `service.ts` / `schemas.ts` split. Routes validate and
authorise; services hold business logic; infrastructure is reached through
provider interfaces. Module boundaries are enforced by the filesystem, not by
convention alone.

**Layering rules**

| Layer | May depend on |
|---|---|
| Presentation (`routes.ts`) | Application services, shared errors, schemas |
| Application (`service.ts`) | Domain types, provider interfaces, Prisma |
| Infrastructure (`packages/providers`) | Vendor SDKs — never the reverse |

---

## Quick start

### Prerequisites

- Node.js ≥ 20.11 (22 recommended)
- pnpm ≥ 9
- Docker + Docker Compose (for the local stack)

### 1. Install

```bash
pnpm install
```

### 2. Configure

```bash
cp .env.example .env
```

The config is validated at boot by `@backendos/config` (Zod). The process
refuses to start with an invalid environment, and secrets have no production
defaults. At minimum, set:

```bash
JWT_ACCESS_SECRET=$(openssl rand -base64 48)
JWT_REFRESH_SECRET=$(openssl rand -base64 48)
```

### 3. Start the infrastructure

```bash
pnpm docker:up
```

This brings up PostgreSQL, Redis, the API, the worker, Traefik, Prometheus,
Grafana, Loki, Promtail, Tempo, Alertmanager, cAdvisor and node-exporter.

### 4. Migrate and seed

```bash
pnpm db:generate
pnpm db:deploy      # apply the checked-in migration in prisma/migrations/
pnpm db:seed        # bootstrap the super admin + demo organisation
```

The initial migration is committed, so a fresh checkout needs no `db:push`.
After changing `prisma/schema.prisma`, create a new migration with
`pnpm db:migrate` and commit it.

### 5. Run it

```bash
pnpm dev:api        # API on http://localhost:3000
pnpm worker:dev     # background worker
```

| URL | What |
|---|---|
| `http://localhost:3000/docs` | Swagger UI (OpenAPI 3.0) |
| `http://localhost:3000/health` | Liveness |
| `http://localhost:3000/ready` | Readiness (database + Redis) |
| `http://localhost:3000/metrics` | Prometheus metrics |
| `http://localhost:3001` | Grafana (`admin` / `admin`) |
| `http://localhost:9090` | Prometheus |
| `http://localhost:3100` | Loki |
| `http://localhost:3200` | Tempo |

---

## Environment

Every variable is validated at startup. See `.env.example` for the complete
list; the important groups:

| Group | Variables |
|---|---|
| Runtime | `NODE_ENV`, `API_PORT`, `API_HOST`, `API_PUBLIC_URL`, `LOG_LEVEL`, `CORS_ORIGINS`, `TRUST_PROXY` |
| Datastores | `DATABASE_URL`, `DATABASE_POOL_SIZE`, `REDIS_URL` |
| Auth | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `ARGON2_*`, `MAX_LOGIN_ATTEMPTS`, `CSRF_SECRET` |
| Payments | `PAYMENT_DEFAULT_PROVIDER`, `STRIPE_*`, `RAZORPAY_*` (separate test and live credentials) |
| Storage | `STORAGE_DRIVER` (`local`/`s3`/`r2`), `S3_*`, `R2_*`, `STORAGE_MAX_FILE_BYTES` |
| Notifications | `MAIL_DRIVER` (`console`/`smtp`/`ses`), `SMS_DRIVER` (`console`/`twilio`), `PUSH_DRIVER` (`console`/`webhook`), `SES_*` |
| Observability | `METRICS_ENABLED`, `TRACING_ENABLED`, `OTEL_EXPORTER_OTLP_ENDPOINT` |
| Queues | `QUEUE_PREFIX`, `WORKER_CONCURRENCY`, `WORKER_METRICS_PORT` |

Live and test credentials are configured independently
(`STRIPE_SECRET_KEY` vs `STRIPE_TEST_SECRET_KEY`, `RAZORPAY_KEY_ID` vs
`RAZORPAY_TEST_KEY_ID`), and `STRIPE_MODE` / `RAZORPAY_MODE` select which pair
is active. No secret is ever committed or baked into an image.

---

## Repository layout

```
backendos/
  apps/
    api/                      Fastify HTTP API (routes, services, plugins)
    worker/                   BullMQ consumers for all eight queues
  packages/
    config/                   Zod-validated environment → typed AppConfig
    shared/                   Errors, envelopes, pagination, crypto, permissions, queues
    types/                    Dependency-free domain types
    database/                 Prisma client, health checks, transactions
    observability/            Pino logger, Prometheus metrics, OpenTelemetry
    providers/                Stripe/Razorpay, S3/R2/local, SMTP/SES/Twilio/push
  prisma/
    schema.prisma             The full data model (UUID keys, tenant-scoped)
    migrations/               Checked-in SQL migrations (never use db:push)
  infrastructure/
    prometheus/               Scrape config + alert rules
    grafana/                  Provisioned datasources + dashboards
    loki/                     Loki config + Promtail shipper
    tempo/                    Tempo config (OTLP receiver)
    alertmanager/             Routing and receivers
  scripts/                    Prisma runner + database seed
  tests/                      Unit and end-to-end suites
  docs/                       Architecture, API, security, operations
  .github/workflows/          CI, integration tests, security scans, image builds, deploy
```

---

## Feature modules

| Module | What it does |
|---|---|
| **Auth** | Registration, login, refresh-token rotation, email verification, password reset, TOTP MFA, lockout policy |
| **Users** | Tenant-scoped user CRUD, soft deletion, pagination/filtering/sorting |
| **RBAC** | Roles, granular `resource:action` permissions, custom organisation roles |
| **Organizations** | Multi-tenancy, memberships, member lifecycle |
| **API keys** | Machine credentials, scopes, expiry, rotation, revocation |
| **Sessions** | Per-device sessions, revocation, mass logout |
| **Payments** | Provider-agnostic orders, capture, refunds, server-side verification |
| **Subscriptions** | Plans, trial, cancel/resume, period tracking |
| **Webhooks** | Outgoing endpoints with HMAC signing, retries, replay, delivery history |
| **Files** | Uploads, presigned URLs, streaming, multipart, private/public buckets |
| **Notifications** | Email, SMS, push, in-app, webhook — queued delivery |
| **Jobs** | Queue introspection, failed-job retry |
| **Audit logs** | Tamper-evident trail of privileged actions |
| **Analytics** | Event ingestion and aggregation |
| **Health** | Liveness, readiness, dependency checks |
| **Admin** | Cross-tenant platform operations (super admin) |

---

## API surface

All endpoints live under `/api/v1` (and `/api/v2`, currently identical) and
return one envelope:

```json
{
  "success": true,
  "message": "Operation completed",
  "data": {},
  "meta": { "requestId": "req_9f3c…" }
}
```

Errors use the matching failure envelope with a stable machine code:

```json
{
  "success": false,
  "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed", "details": [] },
  "meta": { "requestId": "req_9f3c…" }
}
```

Authentication is a bearer token (`Authorization: Bearer …`), an API key
(`X-Api-Key: bk_…`), or — optionally — an HTTP-only cookie with double-submit
CSRF protection. Every request carries an `X-Request-Id` that is echoed back
and propagated into logs, traces and webhook deliveries.

Full endpoint reference: [`docs/API_DOCUMENTATION.md`](docs/API_DOCUMENTATION.md).

---

## Providers

### Payments

```ts
interface PaymentAdapter {
  createOrder(input): Promise<ProviderOrder>;
  capture(input): Promise<ProviderPayment>;
  refund(input): Promise<ProviderRefund>;
  createCheckoutSession(input): Promise<{ url: string; sessionId?: string }>;
  createCustomer(input): Promise<{ id: string; email: string }>;
  createSubscription(input): Promise<ProviderSubscription>;
  verifyWebhookSignature(input): boolean;
  parseWebhookEvent(input): VerifiedWebhook;
}
```

- **Stripe** — PaymentIntents, Checkout Sessions, subscriptions, customers;
  signature verification via `stripe.webhooks.constructEvent` with a
  replay-tolerance window.
- **Razorpay** — Orders, payments, refunds, subscriptions; signature
  verification via `sha256_hmac(secret, raw_body)` with a constant-time
  comparison.

Missing credentials never degrade into a fake charge: the API answers
`503 Service Unavailable` and tells the operator which variable to set.

### Storage

`local` (development), `s3`, and `r2` (Cloudflare R2 is S3-compatible) share
one `StorageDriver` interface: put/get/stream/delete/exists, presigned GET and
PUT, multipart upload lifecycle, and public URL resolution.

### Notifications

`EMAIL` → console / SMTP / Amazon SES · `SMS` → console / Twilio ·
`PUSH` → console / webhook · `IN_APP` → stored in the database ·
`WEBHOOK` → signed JSON POST. Delivery runs in the worker, so a slow provider
never blocks an API request.

---

## Background jobs

Eight BullMQ queues, each with its own retry budget, backoff and concurrency:

| Queue | Handles |
|---|---|
| `email` | Verification, password reset, transactional email |
| `notifications` | Multi-channel delivery |
| `payments` | Reconciliation, capture, failure handling |
| `webhooks` | Outgoing delivery with HMAC signing |
| `files` | Scanning, cleanup, thumbnails |
| `scheduled` | Delayed and recurring work |
| `analytics` | Event aggregation |
| `maintenance` | Session/idempotency/audit pruning, stuck-job recovery |

Every job is idempotent and recorded in the `BackgroundJob` table with its
attempts, timing and last error. The worker exposes `/metrics` and `/health`
on `WORKER_METRICS_PORT` (9464) and shuts down gracefully: in-flight jobs
finish, then Redis and Prisma close.

---

## Observability

| Signal | Implementation | Destination |
|---|---|---|
| Metrics | `prom-client` — HTTP, DB, Redis, queue, payment, webhook, notification | Prometheus → Grafana |
| Traces | OpenTelemetry (HTTP, DB, Redis, HTTP client, jobs) | Tempo |
| Logs | Pino JSON with redaction of secrets, tokens and card data | Promtail → Loki |

Every log line carries the request id, trace id, user id and organisation id
where applicable. Sensitive fields (`password`, `token`, `authorization`,
`x-api-key`, `stripe-signature`, `mfaSecret`, …) are redacted at the logger
level, not at the call site.

Alert rules for error rate, p95/p99 latency, dependency outages, CPU/memory,
disk, queue backlog, repeated job failures, payment failure spikes and webhook
delivery failures live in `infrastructure/prometheus/rules.yml`.

---

## Testing

```bash
pnpm test              # everything (unit + integration)
pnpm test:unit         # pure unit tests, no infrastructure
pnpm test:integration  # end-to-end HTTP suites
pnpm test:coverage     # with the V8 coverage report
```

Unit tests live in `tests/unit`; HTTP suites live in `tests/integration` and
use `app.inject()` — no HTTP client dependency. The integration suite detects
PostgreSQL and Redis at runtime and skips itself cleanly when either is
unreachable, so `pnpm test` works on a bare checkout. Payment provider calls are
stubbed at the adapter boundary; webhook signature tests verify real HMAC
computations.

---

## Scripts

| Script | Purpose |
|---|---|
| `pnpm dev` / `pnpm dev:api` | Run the API with reload |
| `pnpm worker:dev` | Run the worker with reload |
| `pnpm build:packages` | Compile shared packages only |
| `pnpm build` | Compile every project (TypeScript project references) |
| `pnpm start` / `pnpm start:worker` | Run the production build |
| `pnpm lint` / `pnpm lint:fix` | ESLint |
| `pnpm typecheck` | `tsc -b` across the workspace |
| `pnpm format` | Prettier write |
| `pnpm test` / `pnpm test:coverage` | Vitest |
| `pnpm test:unit` / `pnpm test:integration` | Run one suite |
| `pnpm db:generate` | Generate the Prisma client |
| `pnpm db:migrate` / `pnpm db:deploy` | Create / apply migrations |
| `pnpm db:push` | Prototype only — never for shipped changes |
| `pnpm db:seed` | Bootstrap the super admin and demo data |
| `pnpm db:studio` / `pnpm db:reset` | Inspect / reset the development database |
| `pnpm openapi:generate` | Regenerate the OpenAPI document |
| `pnpm docker:up` / `pnpm docker:down` | Start / stop the full stack |
| `pnpm docker:infra` / `pnpm docker:logs` | Infrastructure only / tail API + worker logs |

---

## Deployment

Images are multi-stage and run as a non-root user with production-only
dependencies:

```bash
docker build -f Dockerfile.api    -t backendos-api:latest .
docker build -f Dockerfile.worker -t backendos-worker:latest .
```

A production rollout is: apply migrations → roll the API and worker → verify
`/health`. The GitHub Actions `deploy.yml` workflow performs exactly that
sequence over SSH and fails the deployment when the health check does not
recover. Details: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Scope of the starter

The platform foundation is complete: all 16 feature modules, eight worker
queues, all six shared packages, the database schema with its initial
migration, the observability stack, container images, CI workflows and the
documented API are present. `pnpm lint`, `pnpm typecheck` and `pnpm test` pass
on a fresh checkout; integration tests skip themselves when PostgreSQL or Redis
is unavailable.

Deliberately **not** part of the starter:

- business/domain logic and product-specific modules
- real provider accounts, API keys and webhook secrets (set them in `.env`)
- a generated type-safe client, a GraphQL gateway and multi-region routing
- production infrastructure beyond the included Compose stack and workflows

To build a product on top: add your module under `apps/api/src/modules`, add
its permission keys and Prisma model (with a migration), and register it in
`apps/api/src/app.ts`.

---

## Further documentation

| Document | Contents |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layering, module boundaries, data flow, extension points |
| [`docs/API_DOCUMENTATION.md`](docs/API_DOCUMENTATION.md) | Every endpoint, request/response shape, error codes |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Data model, indexes, migrations, tenancy rules |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model, controls, secret handling, reporting |
| [`docs/MONITORING.md`](docs/MONITORING.md) | Metrics, dashboards, alerts, runbooks |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Environments, release process, rollback, scaling |
| [`AGENTS.md`](AGENTS.md) | Conventions for AI coding agents working in this repo |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Workflow, commit style, review expectations |

---

## Licence

MIT
