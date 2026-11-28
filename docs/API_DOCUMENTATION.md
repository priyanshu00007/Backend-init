# API documentation

All endpoints are mounted at `/api/v1` and `/api/v2` (currently identical).
Interactive Swagger UI is served at `http://localhost:3000/docs`.

## Envelope

```json
{
  "success": true,
  "message": "Operation completed",
  "data": {},
  "meta": { "requestId": "req_..." }
}
```

Failures use the inverse envelope with a stable code:

```json
{
  "success": false,
  "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [] },
  "meta": { "requestId": "req_..." }
}
```

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Zod rejected the request |
| `WEBHOOK_SIGNATURE_ERROR` | 400 | Provider signature verification failed |
| `UNAUTHORIZED` | 401 | No valid bearer token / API key |
| `FORBIDDEN` | 403 | Missing permission or organization context |
| `NOT_FOUND` | 404 | Row does not exist in this tenant |
| `CONFLICT` | 409 | Invalid state transition or duplicate |
| `PAYMENT_ERROR` | 402 | Provider amount mismatch or invalid reference |
| `SERVICE_UNAVAILABLE` | 503 | Required provider credentials are missing |

## Authentication

Send `Authorization: Bearer <accessToken>` or `X-Api-Key: bk_...`. Cookie
auth with double-submit CSRF is optional. The `X-Request-Id` header is echoed
back and propagated into logs and traces.

## Endpoint map

| Module | Prefix | Highlights |
|---|---|---|
| Auth | `/auth` | register, login, refresh, logout, `me`, password, MFA, verification |
| Users | `/users` | tenant-scoped CRUD, pagination, filtering |
| Organizations | `/organizations` | list, create, switch, members |
| RBAC | `/rbac` | roles, permissions, role assignment |
| Sessions | `/sessions` | list, revoke, revoke-all |
| API keys | `/api-keys` | create, list, revoke |
| Payments | `/payments` | create, capture, refund, checkout session, provider webhook |
| Subscriptions | `/subscriptions` | create, list, cancel, resume |
| Webhooks | `/webhooks` | endpoints, deliveries, test, replay |
| Files | `/files` | upload, presign, list, download URL, delete |
| Notifications | `/notifications` | send, list, read, read-all |
| Audit logs | `/audit-logs` | privileged action trail |
| Analytics | `/analytics` | event ingestion and aggregates |
| Jobs | `/jobs` | queue stats, job list, retry |
| Admin | `/admin` | super-admin platform operations |
| Health | `/health`, `/ready` | liveness and dependency readiness |

## Money and idempotency

Amounts are always integers in the currency's minor unit. The client never
declares that a payment succeeded: capture re-reads the provider and compares
the amount before any state transition. `POST /payments` honours the
`Idempotency-Key` header; replaying a key returns the original response.

Provider webhooks (`POST /payments/webhook/:provider`) are unauthenticated by
design and verified with the provider's HMAC over the **raw** request body.
Duplicate `(provider, externalId)` events are acknowledged without processing.
