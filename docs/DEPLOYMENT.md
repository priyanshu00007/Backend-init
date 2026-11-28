# Deployment

## Images

Both images are multi-stage, run as a non-root user and install production
dependencies only:

```bash
docker build -f Dockerfile.api    -t backendos-api:latest .
docker build -f Dockerfile.worker -t backendos-worker:latest .
```

## Production rollout

1. Set `NODE_ENV=production` and real secrets in the environment.
2. Apply migrations: `pnpm db:deploy`.
3. Roll the API and the worker.
4. Verify `/health` and `/ready` recover before completing the rollout.

The `deploy.yml` workflow performs exactly this sequence over SSH and fails the
deployment when the health check does not recover.

## Configuration groups

Runtime, datastores, auth, payments, storage, notifications, observability and
queues — see `.env.example`. Test and live provider credentials are configured
independently; `STRIPE_MODE` / `RAZORPAY_MODE` select the active pair.

## Scaling and rollback

The API and worker are stateless apart from PostgreSQL and Redis, so both can
be scaled horizontally. Worker concurrency is bounded per queue via
`WORKER_CONCURRENCY` and `DEFAULT_JOB_OPTIONS`. Jobs are idempotent, so replay
after a worker restart is safe.

Roll back by re-deploying the previous image tags. Only revert a schema change
after checking that the new columns/tables are not referenced by the old build;
prefer additive migrations followed by a separate cleanup release.
