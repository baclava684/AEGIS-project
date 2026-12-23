# Security Audit — AEGIS

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Source**: `SECURITY.md`, `AGENTS.md` §3, code inspection

---

## 1. Security Model

### 1.1 Authentication

| Mechanism | Implementation | Notes |
|---|---|---|
| API Keys | Scoped, SHA-256 hashed | `read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs` |
| Sessions | Signed cookie `mrd_session` | HttpOnly, SameSite=Strict, TTL 8h |
| Anti-CSRF | `X-Requested-With: aegis-spa` header | Required for browser writes |
| Key revocation | Session linked to revoked key refused | Immediate effect |

### 1.2 Authorization

| Scope | Permissions |
|---|---|
| `read:data` | Read market data, forecasts, recommendations |
| `read:vault` | Read Obsidian vault |
| `write:vault` | Write to Obsidian vault |
| `write:analyses` | Propose strategies, ingest Discord, generate reports |
| `admin:jobs` | Admin console, API keys, audit, research, vault ops |

### 1.3 Write Protection

- **Default**: `REQUIRE_AUTH_FOR_WRITES=true` (all writes require scoped key or session)
- **Demo mode**: `REQUIRE_AUTH_FOR_WRITES=false` (explicit option, never default)
- **Admin**: Always protected (even in demo mode)
- **MCP bridge**: Always protected

---

## 2. Invariants (AGENTS.md §3)

| # | Invariant | Status |
|---|---|---|
| 1 | Vault `HUMAN` blocks never modified | ✅ Enforced in `vaultClient.js` |
| 2 | Vault idempotence via `upsertNote()` | ✅ Enforced |
| 3 | Vault read mandatory before forecast | ✅ Enforced in pipeline |
| 4 | Discord threshold `n_resolved < 20` | ✅ Enforced in `discord.js` |
| 5 | Weekly report validator (1200 words, 9 sections) | ✅ Enforced in `weeklyReport.js` |
| 6 | Accessibility (WCAG 2.2 AA, reduced-motion, zero CDN, zero banned terms) | ✅ Enforced via contract checks |
| 7 | Secrets never committed | ✅ `.gitignore` + `.env.example` |
| 8 | Writes authenticated; demo mode explicit | ✅ `REQUIRE_AUTH_FOR_WRITES=true` default |
| 9 | `aegis.html` offline-functional | ✅ API calls conditioned on http(s) |
| 10 | Sector signal (ADR-013) | ✅ Neutralized |

---

## 3. Known Risks

### 3.1 LLM Egress (High)

- **Risk**: LLM providers without keys transmit ticker, news titles, analysis facts to unauthenticated third parties.
- **Mitigation**: `ENABLE_LLM=false` by default (2026-12-03). Activation is explicit operator decision after privacy review.
- **Status**: Mitigated.

### 3.2 Demo Mode Writes (Medium)

- **Risk**: `REQUIRE_AUTH_FOR_WRITES=false` opens writes.
- **Mitigation**: Explicit option, never default. Admin and MCP always protected.
- **Status**: Mitigated.

### 3.3 Vault TOCTOU (Low)

- **Risk**: Filesystem writes replaced atomically, local lock acquired atomically. Paths and symlinks controlled, but check-then-operate not immune to TOCTOU races.
- **Mitigation**: Vault and parents must be writable only by trusted actors. Suspend human edits during sync. Keep backups.
- **Status**: Documented.

### 3.4 REST Vault Lock (Low)

- **Risk**: Lock consulted then written without atomic interprocess primitive.
- **Mitigation**: Single writer/scheduler, full stop before intervention.
- **Status**: Documented.

### 3.5 No Distributed Transaction (Low)

- **Risk**: No distributed transaction SQLite/vault. Non-empty queue degrades health.
- **Mitigation**: Targeted replay after commit.
- **Status**: Documented.

### 3.6 Backup Atomicity (Low)

- **Risk**: `vault_backup` does SQLite snapshot, Git commit, filesystem snapshot separately. Not atomic between them.
- **Mitigation**: Stop writes for consistent restore point. Backup remote vault externally.
- **Status**: Documented.

---

## 4. Production Checklist (from README)

- [ ] Set `NODE_ENV=production`
- [ ] Replace `DEFAULT_ADMIN_API_KEY`
- [ ] Generate strong `SESSION_SECRET` (≥32 chars)
- [ ] Never commit `.env`
- [ ] Use HTTPS, set `COOKIE_SECURE=true`
- [ ] Keep `REQUIRE_AUTH_FOR_WRITES=true`
- [ ] Enable `TRUST_PROXY` only behind trusted proxy
- [ ] Review `.env.example`
- [ ] Run `npm run migrate` and `npm run ops:check`
- [ ] Start with `npm start`

---

## 5. V7 Extension Security

New features (insider, political, movers) must follow:

- All new endpoints: authenticated writes, scoped keys
- All new data: `null` for missing (never `0`)
- All new UI: English by default (French selectable in Settings), relative URLs, WCAG AA
- All new connectors: circuit breaker, idempotent persistence
- All new tests: `npm run verify:all` must pass

---

## 6. Conclusion

AEGIS security posture is **strong**. No critical vulnerabilities identified. Known risks are documented and mitigated. V7 extensions must preserve this posture.

---

*Security audit completed 2026-12-14.*


## Update — 2026-12-14, slice 5.1

Insider slice: no additional public API write; MCP requires `read:data` and is audited. Bound SQL parameters, validated pagination, UI links limited to HTTPS `www.sec.gov`, XML index paths limited to safe names, DTDs and entities rejected. Fixture-based tests; no penetration test or overall certification. The SEC contact is configurable; no real key added.


## Final V8 integration review

- Political import: admin only; a reader key is refused, a session without CSRF is refused, a session with CSRF is accepted, and the audit event is recorded: tests run.
- All rows are validated before the transaction; an invalid import is rolled back; bounds, finite values, dates, tickers and official hosts are checked.
- Named HATVP collection is disabled by default; metadata is minimised; public withdrawals are disabled. No publication of extracted asset amounts.
- No eFD agreement accepted; no paid or real key added.
- Links and rendering are escaped; only the web protocol is allowed; the provenance hash is distinct from an authenticity attestation.
- Chromium/axe audit run with CSP kept; no JS errors in the user journeys.

Open risks: reuse rights, historical retention of personal data, unvalidated live ingestion, no independent penetration test. Reads remain public, as in the base: do not expose imports containing named sensitive data on the Internet without a suitable access policy. The preview uses only the seed and new empty pages, with live network disabled.


## SEC continuation — 2026-12-14

SEC transport hardened: HTTPS and two allowed hosts, redirects forbidden, size bounded while reading, timeouts and cancellation, contact isolated per client and not exposed in errors. A local native connection-close test was run; this is neither a penetration test nor a SEC network validation.


## Persistent SEC resumption — 2026-12-14

Checkpoint 010: only source, ticker and timestamp; strict validation and bound SQL parameters. No contact, secret or amount stored. No new route or permission. A write-error test and a down/up migration preserving a synthetic quote were run; no migration on an active user database is claimed.


## SEC metadata — 2026-12-14

011 adds filing metadata only, on rows already stored. Bound SQL queries, calendar/time-zone validation and SQL constraint 4/4A; no new service, secret or permission. Fixture tests and rollback run; no active user database or real collection modified.


## SEC registry — 2026-12-14

012 stores filing metadata and closed error codes, never response bodies or the SEC contact. XML URL validation by origin/CIK/accession, bound timestamps and queries, SQL state constraints. Atomicity tested on a provenance error, an SQL error and a financial write error. No new right or endpoint. Growth of observations requires a retention policy; no automatic deletion and no claim of a tamper-proof log.


## SEC diagnostic — 2026-12-14

SEC diagnostic under `admin:jobs`, authentication before validation, and a shared admin rate limit. Tests 401/403/admin/session/no-store, even with demo writes enabled. Unknown or repeated filters and out-of-bounds pagination refused; a single read of at most 5,001 rows. No contact, XML body or raw network error added to the diagnostic. No business write and no network activation.


## Provenance of cross-referencing — 2026-12-14

Internal crossref bound validated as 1–100, blocking unbounded negative `LIMIT`; bound parameters unchanged. Demo and unverified sources excluded before limited selection; empty sources not presented as real. No new right or service; fixture tests only.


## Movers reliability — 2026-12-14

Internal movers parameters bounded; country validated before the HTTP calculation; no new route or permission. Finite check before financial serialisation. HTTP/country tests and an empty-source review; no live data or key added. The output limit is not a ceiling on the overall SQL cost.


## SEC diagnostic interface — 2026-12-14

The SEC panel only consumes the admin API through the existing session. Values escaped; no response URL turned into an active link; a browser test of a hostile HTML response rendered as text with no image. No secret added to the client or report. Fixture key only, in a local `/tmp` file with permissions 0600. No new business write.


## Shared provenance policy — 2026-12-14

UDF source with no external effect, deterministic and `directOnly`; a test for a rejected indirect view. Constant SQL identifier, bound arguments. Read-only tested without schema change; writes still refused. Attestation safeguards strengthened; no stored financial result rewritten.


## Durable SEC queue — 2026-12-14

Queue 013 without XML, contact, key or amount; closed errors and bound storage. Journal failure is fail-closed before XML, SQLite details hidden; an enclosing transaction is refused because it is not durable. Conflicting XML issuer CIK refused. Cancellation preserves the journal without publishing rows. No live access or active user database migration run. Down 013 deletes pending work: backup and authorisation required.


## Administrative review of the SEC queue — 2026-12-14

Queue routes under `admin:jobs`, even in demo mode; POST session with anti-CSRF. Closed reasons, server-side actor, mandatory confirmation and compare-and-swap; a failed audit cancels the operation. 4 KB UTF-8 limit tested: 413 sent, then the connection closed; SQL details hidden. The UI requires a choice and consent, and reloads after a 409. Tests: no financial effect or collection. No test key committed.


## Retention diagnostic — 2026-12-14

Read-only CLI without `.env`, mandatory target, and refusal of `--apply`, `--delete` and `--force`. Aggregated output without identity, access, contact or path; generic errors. Pending and `needs_review` work is never proposed for deletion; no deletion approved. Main test database unchanged (hash), schema and content kept, missing database not created. No legal guarantee and no resistance to malicious SQLite files.


## Lease handling on recovery — 2026-12-14

Scheduler recovery is secured: `recoverInterruptedJobs` decides under `BEGIN IMMEDIATE` and no longer removes a future or unreadable lease; `deferred_count` makes refusals visible. A missing or expired lease allows the `recovered` classification, with rollback on error. Three tests added, 52 in total (two of them use two SQLite connections, not two OS processes), and fixture 06 corrected to a real expiry. Last `verify:all`: 403 tests / 23 suites / 0 failures; syntax check 188 / lint / contracts / build / smoke. No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new recovery after expiry if the scheduler is disabled. Report: `docs/SCHEDULER-RECOVERY-SAFETY.md`.


## Scheduler lock cycle — 2026-12-14

Lock acquisition is now aligned with recovery: an unreadable expiry is blocked, not treated as an abandonment. Failure of the initial `job_runs` INSERT releases the lease held by our owner, and no handler starts. Test count now 53, with three tests added (invalid/expired lease, registry refused then successful retry, a former owner does not delete its successor). `verify:all`: 406 tests / 23 suites / 0 failures; syntax check 189 / lint / contracts / build / smoke. No schema, live or user database changed. Report `docs/SCHEDULER-RECOVERY-SAFETY.md` completed. A crash between acquisition and the registry, or an unavailable database, can leave a lease in place until it expires; fencing and multi-process behaviour are not certified; single-instance deployment recommended.


## Cross-OS-process verification — 2026-12-14

Tests 54 isolated: workers use only a temporary `AEGIS_TEST_DB` and IPC, with no key or live source. Final SIGKILL cleanup. Lease uniqueness verified across 4 processes; this does not prove uniqueness of remote effects. The single-instance recommendation is unchanged.


## SEC fencing and shared quota — 2026-12-14

Delivered: `writeFence.js` (AsyncLocalStorage + TEMP triggers on mutations of the existing main tables, excluding `job_locks`), with owner, generation, expiry and monotonic validity checks. The scheduler renews on execution and backoff, does not revive an expired lease, and refuses retries or successes after a loss; release is conditioned on the generation. Migration 014 adds a shared SEC quota per database: 150 ms authorisations without credits or future reservations; the adapter injects the db into the client, and unavailable storage closes departures. SIGSTOP/SIGCONT with a real expiry and a successor: the successor refuses the old writer; quota across 4 processes tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55: five fence/clock/quota/backoff checks. Final `verify`: 416 / 23 / 0, syntax check 193 / lint / contracts / build / smoke. Migration rollback fixtures reindexed after the first full run's 5 failures. No new package; no live or user database migrated. Backup before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without DB quota, cross-database and IP quotas remain outside the guarantee, so single-instance production deployment is recommended. See `docs/SCHEDULER-FENCING-AND-QUOTA.md`.


## OPERATION OVERDRIVE audit — 2026-12-21

Tools run: `shellcheck` 0.12 (`scripts/*.sh`: 0 findings), `actionlint` 1.7.12 (0), `zizmor` 1.33.1 (5 findings before the fix, 0 after), `npm audit` (0 vulnerabilities; no runtime dependency, two development tools), manual review of outbound calls and `child_process` (only in scripts, via `execFile*` without a shell).

Fixed:
1. **SSRF in webhooks (high)**: the lexical guard was bypassable via hexadecimal mapped IPv6 (`[::ffff:7f00:1]`, `[::ffff:a9fe:a9fe]` = cloud metadata), NAT64, multicast, `localhost.` and DNS rebinding. Fix: a `net.BlockList` deny list and a `lookup` filtered at connection time. ADR-015.
2. **CI**: actions pinned by digest, `persist-credentials: false`, concurrency, a pinned actionlint/zizmor/shellcheck job, `npm audit --audit-level=high`, Dependabot (npm, github-actions).
3. **Test isolation**: the operator's `.env` (custom admin key, real database) leaked into the suite and the smoke test (3 MCP failures). `AEGIS_IGNORE_DOTENV=1` is set by `tests/helpers/test-env.js`.

Not addressed: Semgrep, Trivy, OSV-Scanner and Scorecard were not run (not installed; the runtime dependency surface is zero). External review, load testing and penetration testing remain to be done.

### Addendum for 2026-12-21 (second pass)

- **OSV-Scanner 2.8.0** (offline database, `api.osv.dev` not reachable here): 0 vulnerabilities across 77 packages; added to CI (pinned binary, checksum verified).
- **Trivy 0.77.0**: filesystem (vulnerabilities, secrets, Dockerfile) 0 findings; CycloneDX SBOM generated by the build (`dist/sbom.cdx.json`, 78 components including the vendored library): 0 vulnerabilities.
- **Semgrep** (official rules `javascript/lang` and `generic/secrets`, cloned from semgrep/semgrep-rules): 602 findings, 570 of them stylistic (HTML templates escaped by `esc()`). Triaged: dynamic regexes built from constant or escaped tag names (false positives); a ReDoS finding on Discord parsing, measured empirically at ≤ 13 ms for 200,000 adversarial characters thanks to prior whitespace normalisation; `SLUG_RE` is linear; "prototype pollution" on a constant column key. No fix required.
- **Vendored library**: served only if its SHA-256 matches the manifest (503 otherwise, tested), re-verified at build; same origin, no CDN.
- **LLM router**: errors classified without URL or key in messages; rpm quotas enforced.
