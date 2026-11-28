# Architecture

BackendOS is a **modular monolith**: one Fastify API and one BullMQ worker,
organised as independent feature modules. It is a foundation, not a product —
business logic belongs in the modules you add on top.

## Layers

```
routes.ts  →  service.ts  →  (providers | database | shared | types)
```

| Layer | Responsibility | May not |
|---|---|---|
| Routes | Validate with Zod, call one service, shape the response | contain business rules or Prisma calls |
| Services | Business rules, transactions, audit entries | import vendor SDKs |
| Providers | Implement the contracts in `packages/providers/src/contracts.ts` | import from `apps/*` |
| Shared | Errors, envelopes, pagination, crypto, permissions, queues | import from `apps/*` |

Vendor SDKs appear **only** inside `packages/providers`. Swapping Stripe for
another gateway is a configuration change, not a rewrite.

## Packages

| Package | Contents |
|---|---|
| `config` | Zod-validated environment → typed `AppConfig` |
| `types` | Dependency-free domain types |
| `shared` | Errors, response envelopes, pagination, crypto, permissions, queue names |
| `database` | Prisma client, health checks, `withTransaction` |
| `observability` | Pino logger, Prometheus metrics, OpenTelemetry tracing |
| `providers` | Payment, storage and notification adapters |

## Request lifecycle

1. `request-context` assigns the request id and starts the latency timer.
2. `error-handler` installs the single mapping from typed errors to HTTP.
3. `redis` / `prisma` decorate the instance and register shutdown hooks.
4. `security` applies headers, CORS and rate limits.
5. `auth` decorates `authenticate`, `requirePermission`, `requireRole` and
   `requireSuperAdmin`.
6. Versioned feature modules register under `/api/v1` and `/api/v2`.

> These plugins are invoked **directly** from `app.ts`, not through
> `app.register()`. Fastify encapsulates registered plugins, so decorations and
> hooks installed there would not be visible to the feature routes.

## Module layout

Each of the 16 feature modules under `apps/api/src/modules/<feature>/` follows
the `routes.ts` / `service.ts` / `schemas.ts` split. The API and worker share
queue names and job payloads through `packages/shared/src/queues.ts`.

## Extension points

- **New provider:** implement the relevant contract in `packages/providers` and
  add a factory branch driven by configuration.
- **New feature module:** add the three files above, register it in `app.ts`,
  add permissions to `PERMISSIONS`, and (if it stores tenant data) add a
  Prisma model with an `organizationId` index.
- **New background work:** add a job shape to `queues.ts`, enqueue from the
  service, and consume in `apps/worker`.
