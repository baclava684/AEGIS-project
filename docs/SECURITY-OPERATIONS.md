# Security operations

How to run your own AEGIS instance safely. To report a vulnerability, read the [security policy](../SECURITY.md) instead.

[Production checklist](#production-checklist) · [Permissions](#access-and-permissions) · [Data protection](#protecting-research-data) · [Rotate credentials](#rotate-or-revoke-credentials) · [Incident response](#incident-response) · [Provider keys](#data-provider-keys-encrypted-vault-migration-015)

> [!WARNING]
> **Requiring a login for writes does not make your notes private.** Public company pages and `GET /api/v1/companies/{ticker}` can expose vault excerpts, including `HUMAN` notes. The `read:vault` scope protects the MCP tool, not public HTTP reads. Set `REQUIRE_AUTH_FOR_PRIVATE_READS=true` to require a session for the portfolio, the risk page, the journal and the text of the notes. Prices, forecasts and decisions stay public: keep private deployments on a restricted network, or require authentication at the reverse proxy.

## Production checklist

Use this checklist **before connecting a real vault or exposing the terminal to a network**. For a local demo, follow the [quick start](../README.md#quick-start) and bind to `127.0.0.1`.

- [ ] Set `NODE_ENV=production`, `REQUIRE_AUTH_FOR_WRITES=true`, and `COOKIE_SECURE=true`. Never expose a demo with unauthenticated writes.
- [ ] Generate separate random values of at least 32 characters for `SESSION_SECRET` and `DEFAULT_ADMIN_API_KEY`. Run `openssl rand -hex 32` separately for each. Keep secrets in a secret manager or environment, never in Git.
- [ ] Serve traffic over HTTPS. Restrict direct access to the application port. Set `TRUST_PROXY` to the number of trusted reverse proxies that add to `X-Forwarded-For` (`true` means one), and only behind them. List every other name of the instance in `ALLOWED_HOSTS`.
- [ ] Use a dedicated database and vault. Remove development keys and exclude `seed:*` and `unverified:legacy*` data from production.
- [ ] Restrict file access, including the vault’s parent directories. Use disk encryption: SQLite is not encrypted at rest by the application.
- [ ] Run one scheduler per database and one writer per REST vault. Set `VAULT_BACKUP_DIR` outside the vault. Test restoring both stores from off-host backups on an isolated copy.
- [ ] Review external data flows. Set `ENABLE_LLM=false` if analysis context must not reach an external model provider. Use HTTPS URLs without embedded credentials and verify TLS for Obsidian REST.
- [ ] Run `npm run ops:check` in the target environment. In an isolated development checkout, run `npm ci` and `npm run verify:all`. Configure monitoring and review audit events.

Startup checks reject unsafe production settings, but cannot verify secret randomness, firewall rules, or proxy isolation. See the [configuration reference](../.env.example) and [operations runbook](../RUNBOOK.md).

## Access and permissions

Give each integration its own key with only the scopes it needs. Approved access requests default to `read:data` and `read:vault`. They cannot grant `admin:jobs` or `admin:owner`.

| Scope | What it allows |
| --- | --- |
| `read:data` | Read company data, prices, forecasts, strategies, and reports through MCP. |
| `read:vault` | Read Obsidian context through `get_company_context`. |
| `write:vault` | Update generated `AUTO` sections through `write_vault_note`. |
| `write:analyses` | Run analyses, resolve forecasts, review results, and update strategies, reports, Discord imports, and journal entries. |
| `research:run` | Use the quantitative research lab (list experiments and features, run bounded experiments). No production promotion. |
| `read:audit` | Read the audit log. |
| `admin:jobs` | **Administration**: covers every business scope above, plus jobs, vault operations, SEC queue, providers, access requests and non-administrator keys. |
| `admin:owner` | Issue, change or revoke **administrator** keys (`admin:jobs` / `admin:owner`). Not implied by `admin:jobs`. |

**Roles** (migration 016) are named scope sets stored on each key: `viewer` (read), `analyst` (+ `write:analyses`), `researcher` (+ `write:vault`, `research:run`), `admin` (+ `read:audit`, `admin:jobs`), `owner` (+ `admin:owner`). Scopes remain the enforced unit; the full matrix is served by `GET /api/v1/admin/permissions` and shown in `/admin`. Safeguards: a key can only grant scopes it holds; managing an administrator key requires `admin:owner`; the last active owner key cannot be revoked or demoted through the API (local operator revocation stays possible for incidents); refusals are audited. Existing `admin:jobs` keys were upgraded to `owner` by the migration so they keep their previous power. Each key records `last_used_at` (at most one write per minute).

Generated API keys contain 192 random bits. AEGIS stores their SHA-256 hashes and displays the plaintext only at creation. Store it securely before closing the dialog.

### Web sessions, REST API, and MCP

- **Web terminal:** The HMAC-SHA256 signed `mrd_session` cookie uses `HttpOnly`, `SameSite=Strict`, and `Secure` when `COOKIE_SECURE=true`. In that case its name becomes `__Host-mrd_session`, so another subdomain cannot plant a session. Sessions default to eight hours (`SESSION_TTL_MS`). Session writes require `X-Requested-With: aegis-spa` for CSRF protection. Permissions are checked on each request.
- **API:** Protected writes accept a scoped Bearer key or an authorized session. Missing authentication returns `401`; insufficient scope returns `403`. Administration and manual jobs always require `admin:jobs`, even in demo mode.
- **MCP:** `POST /api/v1/mcp/call` requires a key with the tool’s scope and rejects cookie sessions. The stdio server requires a valid `AEGIS_API_KEY` and exits with code `2` rather than falling back to an admin key. See the [MCP tool reference](../MCP.md).

<details>
<summary>HTTP limits and request validation</summary>

| Request | Limit |
| --- | --- |
| Reads | 600/minute per IP |
| Writes | 60/minute per key |
| Administration and MCP | 120/minute per key |
| Report generation / journal | 10 / 30 per minute, respectively |
| Login | 10 attempts per 5 minutes per IP |
| Access requests | 5 per 10 minutes per IP, plus server-side validation and a honeypot |

Only known host names are answered: `localhost`, IP addresses, `HOST`, `SITE_URL` and `ALLOWED_HOSTS`. Any other name returns `421`: this stops DNS rebinding, where a web site points its own name to your machine to read AEGIS through your browser.

The server uses the address of the connection unless `TRUST_PROXY` is set. It then reads `X-Forwarded-For` from the right, one entry per declared proxy, so a client cannot choose its address. Send `application/json`; clients without a content type are also accepted. Unsupported types return `415`, bodies over 256 KB return `413`, and malformed JSON or invalid pagination returns `400`. Use integer offsets and positive integer limits (default cap: 500).

The terminal uses a nonce-based Content Security Policy. The standalone page blocks external origins. Response headers restrict framing, MIME sniffing, referrer information, cross-origin access, browser permissions, and DNS prefetching. HSTS is sent only over secure connections.

Other controls include parameterized SQL, HTML escaping, validated slugs, and bounded field lengths. See the [OpenAPI specification](../openapi.yaml) for request formats.

</details>

## Protecting research data

| Area | What AEGIS does | What you need to do |
| --- | --- | --- |
| Obsidian notes | `upsertNote()` updates by ID, preserves `HUMAN` blocks, and records `AUTO` conflicts in `00_Inbox/conflicts/`. | Review conflicts. Treat `HUMAN` as protection against automated edits, **not** a privacy setting. |
| Local vault | Uses atomic `.vault.lock` acquisition and file replacement. Rejects paths outside the vault with `VAULT_PATH_ESCAPE`. | Allow only trusted writers. Symlink checks cannot eliminate all races. Pause editors that ignore the lock during sync. |
| REST vault | Coordinates writes without an atomic cross-process lock. | Use one writer and arrange separate remote backups. Protect `OBSIDIAN_REST_KEY`. |
| SQLite and vault | Stores numerical records and Markdown separately. There is no shared atomic snapshot. | Pause writers for coordinated backups and verify both stores together after restoration. |
| External services | Network connectors reject redirects. Enabled LLM providers receive analysis context. | Review providers and permissions. Protect market feed keys, LLM credentials, and `DISCORD_BOT_TOKEN`. |
| Forecast integrity | Requires finite positive prices and prevents double resolution. Manual API/MCP prices are unverified, excluded from calibration, and generate no automatic lesson. | Verify source quality independently. An attestation is a claim, not proof of accuracy. |

## Rotate or revoke credentials

**If a secret appears in Git, a log, or a message, assume it is compromised.** Revoke or rotate it immediately. Deleting the exposed text is not enough. For third-party credentials, use the provider’s controls too.

For planned API key rotation:

1. Create a replacement in `/admin` or via `POST /api/v1/admin/api-keys`. Keep a separate working admin credential available.
2. Update authorized clients, including MCP agents and scheduled tasks. Confirm the replacement works.
3. Revoke the old key using `POST /api/v1/admin/api-keys/{id}/revoke`. A key cannot revoke itself. Revocation invalidates its associated sessions.
4. Review `GET /api/v1/admin/audit` for unexpected activity.

Changing `DEFAULT_ADMIN_API_KEY` **does not rotate an existing key**. It only initializes an empty key table. **Lost administrator key:** run `npm run admin:key` on the computer that holds the database. The old key stops working and its sessions are closed.

Earlier versions created an administrator key published in this repository. It no longer opens anything, and AEGIS replaces it at the next start ([ADR-026](adr/026-http-surface-hosts-proxies-admin-key.md)): give the new key to the scripts and MCP clients that used it. Changing `SESSION_SECRET` and restarting invalidates all cookie sessions but leaves API keys valid.

## Incident response

1. **Contain.** Restrict network access, revoke suspect keys, and rotate the session secret if needed. Stop writers if the vault and database disagree.
2. **Investigate.** Review `/api/v1/admin/audit`, `/api/v1/admin/jobs`, and structured logs. Use `correlation_id` to connect related events. Check vault integrity with `POST /api/v1/admin/vault/integrity`.
3. **Recover.** Follow the [runbook](../RUNBOOK.md). Restore SQLite and the vault on an isolated copy first. Resume service with one writer after verifying consistency.
4. **Verify.** Correct the underlying configuration or code, repeat the production checks, and document the incident privately. Share sanitized lessons only after coordinated disclosure.

`audit_log` records authenticated writes, login attempts, access decisions, key changes, jobs, and vault operations. Keep logs private and free of secrets. `/health` exposes a summary (`ok`, `degraded`, or `down`), not private paths or detailed job errors.

## V8 additions: financial intelligence

- Financial reads are public like the base; published named disclosures
  can be sensitive. Local deployment is advised, with no public exposure
  without a review of access and of source reuse.
- Political import is administrator-only (`admin:jobs`), audited,
  CSRF-protected when a session is used, validated before the transaction, with a bounded body.
- HATVP is opt-in, metadata only; removal from the catalog ⇒ public
  deactivation without automatic deletion. Define a retention suited to the context.
- No eFD scraping and no automatic acceptance of legal terms. A human
  attestation of access does not replace a legal analysis.
- US provenance URL limited to the official HTTPS host. HATVP requests without
  redirects, with limited timeout and size; EDGAR with contact and spacing.
- External links are escaped, web protocols only, new tab with
  `noopener noreferrer`. Tables, names, documents and JSON are escaped at render time.
- The additional MCP read tools require `read:data` and are audited.
  None of these tools executes orders, obtains secrets or starts ingestion.

Limits retained: no cryptographic proof of document authenticity,
no external pentest, no human screen-reader test. See
`docs/archive/V8-VERIFICATION.md` and `docs/POLITICAL-DISCLOSURES.md`.

## Data provider keys (encrypted vault, migration 015)

- Provider keys (FMP, Alpha Vantage, Finnhub, Twelve Data) are entered in
  `/admin › Data providers and keys` or via `POST /api/v1/admin/providers/{id}/credential`
  (`admin:jobs` scope, CSRF protection when a session is used, body ≤ 4 KiB, audit).
- Server-side AES-256-GCM encryption with `PROVIDER_SECRETS_KEY` (32 random bytes, base64
  or hex), distinct HKDF subkeys for encryption and fingerprint, associated data binding each
  ciphertext to its provider and row. Without a valid master key, saving is refused
  (503): never plaintext storage nor a default key.
- Write-only: no route returns a secret; the API, audit and interface expose
  only a 12-character HMAC fingerprint. The form field is cleared before the response.
- Provider tests return fixed statuses and messages, never the body or URL of the
  response (which may reflect the key). Without `ENABLE_LIVE_FETCH`, no network call.
- Rotating `PROVIDER_SECRETS_KEY`: stored keys become unreadable (state "Unreadable
  key", no silent fallback to `.env`) and must be re-entered. Back up the master
  key outside the database: a copy of the database without the key does not yield the secrets.
- Limit: the keys are instance secrets administered by `admin:jobs`, not per-user
  secrets; the multi-user role model remains to be delivered. See `docs/PROVIDER-REGISTRY.md`.

## Tool-assisted analysis and key incident (2026-12-15)

- **Incident**: a Financial Modeling Prep key was committed in `.env.example` on 2026-12-02 (commit `388d84b`)
  and removed the same day; it remains in the published Git history. **It must be considered compromised and
  revoked by its owner.** Rewriting history is a decision for the repository owner.
- **Prevention**: `npm run check:secrets` (in `verify:all`, no dependency) and the CI job `secrets` (gitleaks on
  the full history, checksum-verified binary). Reviewed findings: `.gitleaksignore`.
- **Fixes resulting from the analysis**: 16-byte AES-GCM tag required in the key vault; Discord parsing
  made linear (denial of service through repeated whitespace); i18n fallback escaped.
- Details, tools, versions and limits: [`docs/oss/SECURITY-SCAN.md`](oss/SECURITY-SCAN.md).

## Web sessions recorded server-side (migration 022)

Before: the session cookie was only signed (HMAC); "Sign out" erased the cookie of the current
browser, but a copy (another computer, stolen cookie) stayed valid until it expired (8 h) unless
the whole key was revoked. Now each login creates a `web_sessions` row (random 128-bit
identifier, key, dates, truncated user agent, IP hashed by HMAC); a cookie is accepted only if its session
exists and is neither expired nor revoked. Signing out revokes the session server-side; the Admin/Session page lists
the devices and lets you sign out one of them or all the others (`/api/v1/auth/sessions*`, CSRF required,
audited, isolated per key). Revoking a key marks its sessions. Cookies issued before the migration are no longer
accepted (sign in again once). Reference pattern: Better Auth server sessions (MIT, `listSessions`,
`revokeSession`, `revokeOtherSessions`), reimplemented without a dependency. Tests: `tests/82-web-sessions.test.js`;
two-context browser scenario: `tests/browser/multi-pc.cjs`.

## Automatic updates of the desktop application

The installed application runs the code of the `stable` branch, which the "Delivery" workflow moves to each commit of `main` whose checks are all
green ([ADR-025](adr/025-only-checked-versions-are-delivered.md)). The checks stop mistakes, not an attacker: **whoever can write to the
repository can run code on every computer that follows it.** Protect both branches:

- two-factor authentication for every account with write access;
- `main`: a pull request, a review and green checks before each merge;
- `stable`: no force push, no deletion. Do not require a pull request on it, the workflow could no longer move it.

**A bad version was delivered?** Merge a revert into `main`: it is delivered like any change. Meanwhile, moving `stable` back to the last good
commit protects the computers that do not have the bad version yet.

**The history of `main` was rewritten?** The workflow refuses to move `stable`, which no longer leads to `main`. Point `stable` by hand, once, to
the last green commit of the new `main`.

Turn updates off in **Settings > Desktop application** where this is not acceptable.

Git checks the server certificate and the integrity of each commit. AEGIS runs it without the hooks of the user and never reads a credential.
