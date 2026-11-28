# Contributing to BackendOS

Thanks for helping improve BackendOS. This document describes the workflow and
the expectations for a change to land.

## Getting set up

```bash
pnpm install
cp .env.example .env
pnpm docker:infra     # PostgreSQL + Redis
pnpm db:generate
pnpm db:deploy
pnpm db:seed
```

Verify your checkout before making changes:

```bash
pnpm lint
pnpm typecheck
pnpm test
```

## Branching and commits

- Branch from `main` with a descriptive name: `feat/webhook-replay`,
  `fix/refresh-token-rotation`.
- Keep pull requests focused. One logical change per PR.
- Commit messages follow the Conventional Commits style:

```
feat(payments): add Razorpay subscription cancellation
fix(auth): reject refresh tokens from revoked sessions
docs(api): document the webhook replay endpoint
```

## Definition of done

A change is ready when:

- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass.
- New behaviour has tests — unit tests in `tests/unit`, end-to-end coverage in
  `tests/integration`.
- Public API changes are reflected in the OpenAPI output (`pnpm openapi:generate`).
- Schema changes come with a Prisma migration (`pnpm db:migrate`), never a
  `prisma db push`.
- Nothing secret, and no `.env` file, is committed.

## Code review expectations

Reviewers look for, in this order:

1. **Security** — is authorisation enforced server-side? Is tenant scope
   applied to every query? Does anything log a secret?
2. **Correctness under retry** — is the operation idempotent? What happens if
   it runs twice or arrives out of order?
3. **Boundaries** — does business logic stay out of route handlers? Does
   vendor SDK usage stay inside `packages/providers`?
4. **Error handling** — are failures typed (`@backendos/shared`) and free of
   internal details in the response body?
5. **Tests** — does the new test fail without the change?

## Style

- TypeScript strict mode, no `any` without an explanatory comment.
- ES module `import` syntax; relative imports without file extensions.
- Money in minor units; timestamps in UTC.
- Comments explain *why*, not *what*.
- Follow the conventions in [`AGENTS.md`](AGENTS.md).

## Reporting security issues

Do **not** open a public issue for a security vulnerability. Follow the
process in [`docs/SECURITY.md`](docs/SECURITY.md).

## Licence

By contributing you agree that your contributions are licensed under the MIT
Licence.
