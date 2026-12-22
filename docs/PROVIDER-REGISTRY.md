# Data provider registry and key vault

Date: December 15, 2026 · migration `015_provider_registry` · specification §5.6.

## Before / after

**Before**: each source was configured only through environment variables (`FMP_API_KEY`,
price URL, etc.). There was no overview of providers, no way to add, test,
replace or revoke a key from the application, and no way to disable a source without
a restart.

**After**:

- `src/ingestion/providerRegistry.js`: declarative catalog of 10 providers (SEC EDGAR, HATVP,
  AMF/Info-financière, Frankfurter, Stooq, Yahoo chart, FMP, Alpha Vantage, Finnhub, Twelve Data) and
  local state (activation, encrypted credential, last test).
- `src/security/secretBox.js`: AES-256-GCM, HKDF-SHA256, AAD provider + row, HMAC fingerprint.
- `src/app.js`: ingestion sources read activation on every run (getters); the FMP key
  is re-read on every call (vault, then `FMP_API_KEY`). A change in the admin applies without
  a restart.
- Admin API: `GET /api/v1/admin/providers`, `POST …/{id}/credential`, `…/credential/revoke`,
  `…/enabled`, `…/test` (see `openapi.yaml`).
- UI: "Data providers and keys" section of `/admin`, responsive cards.

## Honesty rules

- `last_verified_at` is `null` for all entries: quotas, pricing, coverage and delays were
  not verified online in this increment. Labels say "to be verified", never
  "guaranteed free".
- `connection_state = verified` only after a successful API test has been recorded. A test that did not run
  (`live_disabled`) appears as "Inconclusive test".
- Alpha Vantage, Finnhub and Twelve Data are `registry_only`: the key can be stored and tested,
  but no ingestion adapter consumes them yet. AMF/Info-financière has no collector.
- SEC EDGAR, HATVP, Stooq and Yahoo have no automatic test here (`not_supported`): SEC requires
  a real contact and has its own quota/diagnostic.

## Test statuses

| Status | Meaning |
|---|---|
| `ok` | HTTP 2xx response in the expected format |
| `auth_failed` | 401/403 or a provider key error message |
| `quota_exceeded` | 429 or a provider limit message |
| `unreachable` | Network error, timeout or connection refused |
| `unexpected_response` | Unrecognized status or format |
| `live_disabled` | `ENABLE_LIVE_FETCH=false`: no call sent |
| `not_supported` | No test defined |

The expected response formats (Alpha Vantage `Global Quote`, Finnhub `c`, Twelve Data `symbol`,
FMP array) come from known public documentation and were tested on simulated responses
only; they remain **unverified against the real APIs** in this environment (limited outbound
network).

## Verification

- `node --test tests/56-provider-registry.test.js`: encryption, tampering, substitution,
  wrong key, validation, classification, 401/403/404/503, secret absent from responses, from the database
  and from the audit, transactional replacement, revocation and `.env` fallback, effective deactivation,
  offline test without a request, simulated tests, rate limit, dynamic FMP adapter, production
  check.
- `tests/browser/providers-admin.cjs` (optional, isolated instance): input, cleared field, secret absent
  from the DOM, offline test, confirmation refused without a write, deactivation/reactivation,
  revocation, audit; axe WCAG 2.2 AA, overflow, 1440/390 px, light/dark themes.

## Independent security review (read-only reviewer)

Result: no secret leak (responses, errors, logs, audit, front end), encryption correct,
all routes under `admin:jobs`. Findings fixed and covered by tests (suite 56):

1. Disabling Frankfurter did not cut `fetchMacro()` → check added; a test disables each
   provider in the catalog and checks all its sources, without any network request.
2. `/health` (public) could write an error line on every read if a stored key became
   unreadable → a single warning per credential, metadata under `context`.
3. `ROLLBACK` possible after `COMMIT` → description computed outside the transaction.
4. `null`/array JSON body → 400 instead of 500.
5. A `.env` key or a provider without a key could never be "verified" → test result
   kept on `provider_settings` with its origin (never inherited by a key stored later).

Additions: refusal of master keys made of a repeated byte; refused registration attempts audited
without submitted data; Frankfurter test aligned with the production parser.

Finding not fixed (not verified): the historical FMP adapter sends the key both in a header and
in a URL parameter; the logs of an outbound proxy may therefore contain it. Removing the parameter
depends on FMP supporting the header, which cannot be verified here.

## Limitations

- Instance secrets, not per user: the role model (owner/admin/researcher/analyst/viewer)
  has not been delivered yet.
- No assisted rotation of `PROVIDER_SECRETS_KEY` (re-entry required).
- No per-provider quota consumption tracking beyond the existing SEC quota.
