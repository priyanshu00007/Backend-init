# AGENTS.md

Conventions for AI coding agents (and humans) working inside this repository.
Read this before changing code — it encodes the decisions that are not obvious
from the file tree.

## What this repository is

BackendOS is a **modular monolith**: one deployable API and one worker
process, organised as independent feature modules. It is a foundation to build
products on, not an application with business logic of its own.

## Hard rules

1. **Never weaken a security control to make a test pass.** If a test needs
   authentication, rate limiting or signature verification disabled, the test
   is wrong — fix the test, not the control.
2. **Never trust the client for money or permissions.** Amounts, payment
   status and tenant scope are always re-derived server-side from the
   provider and the database.
3. **Never fake an external call.** If a provider is not configured, throw
   `ServiceUnavailableError` naming the missing environment variable. Do not
   return a synthetic success, a mock id, or a placeholder URL.
4. **Never log secrets.** Tokens, passwords, API keys, card data, webhook
   secrets and MFA secrets must never reach the log stream. The Pino logger
   already redacts the common cases; do not defeat it.
5. **Never commit secrets.** `.env` is git-ignored. Only `.env.example`
   belongs in the repository.

## Architecture

```
apps/api        Fastify HTTP layer
apps/worker     BullMQ consumers
packages/*      shared, dependency-free building blocks
```

Dependency direction is strictly downward:

```
routes → services → (providers | database | shared | types)
```

- **Routes** (`modules/<feature>/routes.ts`) validate input with Zod, call
  exactly one service function, and shape the HTTP response. No business
  logic, no Prisma calls.
- **Services** (`modules/<feature>/service.ts`) own the business rules and
  transactions. They receive dependencies explicitly — never a module-level
  singleton.
- **Providers** (`packages/providers`) are the only place vendor SDKs appear.
  They implement the interfaces in `packages/providers/src/contracts.ts`.
- **Shared** (`packages/shared`) is dependency-light: errors, envelopes,
  pagination, crypto helpers, permissions, queue names. It must never import
  from `apps/*`.

## TypeScript

- `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`.
- Module system is CommonJS with `moduleResolution: Node` — **relative
  imports carry no file extension**.
- Use ES `import` syntax; `require()` is not allowed.
- Prefer `unknown` + narrowing over `any`. When `any` is unavoidable, add a
  comment explaining why.
- Money is always an integer in the currency's **minor unit** (cents, paise).
  Never store or compute in floating-point major units.

## Errors

Throw the typed errors from `@backendos/shared`; the global error handler
maps them to HTTP status codes and the standard envelope:

`ValidationError` (400) · `UnauthorizedError` (401) · `ForbiddenError` (403) ·
`NotFoundError` (404) · `ConflictError` (409) · `PaymentError` (402) ·
`WebhookSignatureError` (400) · `ServiceUnavailableError` (503).

Never return a raw database or provider error to the client, and never let a
stack trace reach the response body.

## Authentication and authorisation

- Routes that need a caller use `preHandler: [app.authenticate, …]`.
- Authorisation is **permission-based**, not role-based: use
  `app.requirePermission(PERMISSIONS.X)`. New roles then work without code
  changes.
- Tenant scope comes from `requireOrganizationId(request)`. Every query on a
  tenant-owned model must filter by that organisation id — including nested
  reads.
- Super-admin routes use `app.requireSuperAdmin()`.

## Idempotency

- Webhook events are deduplicated on `(provider, externalId)` via the
  `WebhookEvent` table. A duplicate returns success without reprocessing.
- Money-moving endpoints honour the `Idempotency-Key` header through
  `findIdempotentResponse` / `storeIdempotentResponse`.
- Background jobs must be safe to run twice: check the current row state
  before acting.

## Transactions

Financial state transitions run inside `withTransaction` from
`@backendos/database`. Never mutate a payment or subscription row outside a
transaction.

## Background jobs

- Queue names and job data shapes live in `packages/shared/src/queues.ts`.
  Add a new shape there rather than redefining it in a consumer.
- Producers enqueue; only the worker performs the side effect.
- A failing job must let the error propagate so BullMQ can retry it.

## Observability

- Log through the injected logger (`app.log` in the API, the Pino instance in
  the worker) — never `console.log`.
- Record metrics for anything a dashboard or alert depends on. Metric labels
  must stay low-cardinality: never label by user id, request id or email.
- New HTTP routes are automatically counted by the request-context plugin —
  no manual instrumentation needed.

## Testing

- Unit tests live in `tests/unit`, end-to-end suites in `tests/integration`.
- Use `app.inject()` for HTTP assertions; do not add a new HTTP client
  dependency.
- Integration tests need PostgreSQL; skip cleanly when it is unreachable so
  `pnpm test` still works on a bare checkout.
- Provider calls are stubbed at the adapter boundary — never by reaching into
  a vendor SDK.

## Before you finish

```bash
pnpm lint
pnpm typecheck
pnpm test
```

All three must pass. If a change requires a database migration, add the
migration file — never rely on `prisma db push` for a shipped schema change.
