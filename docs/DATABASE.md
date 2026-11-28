# Database

PostgreSQL via Prisma. The single source of truth is `prisma/schema.prisma`;
the checked-in migration lives in `prisma/migrations/`.

## Commands

```bash
pnpm db:generate   # generate the Prisma client
pnpm db:migrate    # create a new migration after a schema change
pnpm db:deploy     # apply checked-in migrations (production path)
pnpm db:seed       # bootstrap super admin, demo organization and API key
pnpm db:studio     # inspect the schema
pnpm db:reset      # reset the development database
```

Never use `db:push` for a shipped schema change — add a migration instead.

## Model groups

- **Identity:** `User`, `Session`, `ApiKey`, `Role`, `Permission`,
  `RolePermission`, `Membership`, `Organization`
- **Money:** `Payment`, `Subscription`, `WebhookEvent`, `IdempotencyKey`
- **Delivery:** `WebhookEndpoint`, `WebhookDelivery`, `Notification`,
  `FileObject`, `OutboxEvent`
- **Telemetry:** `AuditLog`, `AnalyticsEvent`, `BackgroundJob`

Keys are UUIDs. Timestamps are UTC. Money is an integer in minor units.

## Tenancy

Tenant-owned models carry `organizationId`. Every service query filters by the
id returned from `requireOrganizationId(request)` — including nested reads
such as `endpoint: { organizationId }` on webhook deliveries. Never trust an
organization id supplied in a request body.

## Transactions

Financial transitions use `withTransaction` from `@backendos/database`. No
payment or subscription row is mutated outside a transaction. Background jobs
check the current row state before acting so a retry is harmless.

## Indexes and deduplication

`WebhookEvent` is unique on `(provider, externalId)`, `IdempotencyKey` on
`(scope, key)`, and `Membership` on `(userId, organizationId)`. Tenant-scoped
indexes in the schema keep list queries bounded as data grows.
