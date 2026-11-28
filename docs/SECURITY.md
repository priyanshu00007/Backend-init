# Security

## Trust boundaries

1. The client supplies credentials and request data — never money amounts that
   are trusted as authoritative, and never tenant scope.
2. The API re-derives payment status and amount from the provider.
3. The worker is the only component that performs side effects (delivery,
   scanning, reconciliation).

## Controls

- **Authentication:** bearer tokens, API keys, optional cookie + double-submit
  CSRF. Refresh tokens are rotated and hashed at rest.
- **Authorisation:** permission-based (`resource:action`), not role-based, so
  custom roles work without code changes. Super-admin routes are explicit.
- **Tenancy:** every tenant-owned query is filtered by the server-derived
  organization id, including nested relations.
- **Webhooks:** HMAC verification over the raw body with a replay-tolerance
  window; constant-time comparison; SSRF protection on outgoing endpoint URLs.
- **Lockout:** failed-login counter and lock window; MFA via TOTP.
- **Secrets:** never logged, never committed. `.env` is git-ignored; only
  `.env.example` is tracked. The Pino logger redacts common secret fields.
- **Errors:** typed errors only; raw database/provider errors and stack traces
  never reach the client.

## Provider credentials

Missing credentials degrade to `503 Service Unavailable` naming the exact
environment variable. There is no mock success path and no synthetic payment
id. This is enforced at the adapter boundary, not at each call site.

## Reporting a vulnerability

Do **not** open a public issue. Email the maintainers privately with the
affected component, reproduction steps and impact. You will receive an
acknowledgement and a fix timeline. Please do not disclose details until a
patched release is available.
