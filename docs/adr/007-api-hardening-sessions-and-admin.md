# ADR-007: API hardening, terminal sessions and administration workflow

- **Status**: Accepted
- **Date**: 2026-12-02

## Context
The REST API exposed several writes without authentication (running an analysis, resolving a forecast, generating a strategy or a report, Discord ingestion), without security headers, without pagination, and the web terminal fell back to the dashboard for any unknown route. Access requests were recorded but never processed, and the `journal_posts` table was connected neither to the API nor to the vault.

## Decision
- **Writes authenticated by default** (`REQUIRE_AUTH_FOR_WRITES=true`): scoped API key (`write:analyses`) or session cookie. `401` without a principal, `403` without the scope. Demo mode (`REQUIRE_AUTH_FOR_WRITES=false`) is an explicit option, never a default; administration (`/api/v1/admin/*`, `/api/v1/jobs/:name/run`) and the MCP bridge always remain protected.
- **Terminal sessions**: `POST /api/v1/auth/login` exchanges a valid API key for a `mrd_session` cookie signed with HMAC-SHA256, `HttpOnly`, `SameSite=Strict`, with a limited lifetime. Every write by session requires the `X-Requested-With: aegis-spa` header (anti-CSRF). Scopes are re-read from the database on each request: revoking the key invalidates the sessions.
- **Access request workflow**: statuses `pending` / `approved` / `rejected` (migration `002`); approval creates a least-privilege key (`read:data`, `read:vault`), refuses escalation to `admin:jobs`, returns the key in clear text only once and logs the decision.
- **HTTP hardening**: systematic security headers, nonce-based CSP for the terminal (client code served under `/app.js`, no inline script), CSP with no external origin for the landing page, `application/json` mandatory for request bodies, global rate limit (reads 600/min/IP, writes 60/min/key), strict pagination (`limit`/`offset`, `400` if invalid), real `404` for unknown SPA routes.
- **Journal**: `GET/POST /api/v1/journal` and `GET /api/v1/journal/{slug}`; each article is written idempotently to the database and to the vault (`15_Journal/POST--<slug>.md`, `HUMAN` block preserved).
- **Human review**: the `forecasts.review_flagged` column is set by the pipeline (degraded forecast, confidence < 0.45, Discord safeguard) and cleared via `POST /api/v1/forecasts/{id}/review`.
- **Landing page**: the access form and the report download call the real API when the page is served over http(s), and keep an explicitly labelled demo fallback offline.

## Consequences
- Integration tests must send the admin key on the writes they exercise (tests 06 and 07 updated).
- A local demo instance must declare `REQUIRE_AUTH_FOR_WRITES=false` knowingly.
