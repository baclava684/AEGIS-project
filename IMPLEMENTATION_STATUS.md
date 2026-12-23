# Implementation status

## AEGIS — 2026-12-22

| Area | Status | Verification |
|---|---|---|
| Identity, design system, terminal, presentation | Done | Chromium: 36 pages, 4 combinations, axe WCAG 2.2 AA |
| Desktop application, launch screen, installers | Done on Linux and Windows; macOS never built | Seventeen journeys on the installed application |
| Navigation in seven categories, institutional dark theme | Done | Chromium: 36 pages, 4 combinations |
| Complete demo: portfolio, decisions, regime, models | Done | Test 133; fictitious market, study results from real prices |
| Twelve modules and decision engine | Done | Tests 122 and 126 |
| Independent risk engine, stress tests | Done | Test 123 |
| Simulated portfolio, resume, reconciliation | Done | Test 124 |
| Study, barriers, ledger, drift | Done | Test 125, real study of 2026-12-22 |
| Fundamentals module | Partial: no data for the stocks tracked in the control database | — |
| Sentiment module | Partial: insufficient sample of articles | — |
| Decision measurement | Not validated: 0 resolved decisions out of 100 required | — |
| MCP and CLI for the new areas | Not done | — |
| Real market | Deliberately absent | Test 124 |

## V8 history

Date: 2026-12-14 · branch `arena/788c7e0e`.

## Exact status, not a declaration of full completeness

The core and the new flows below are integrated and tested. The ambitious V7/V8 scope is **not fully covered**,
mainly for live sources, international coverage and independent validation of signals.
No feature is described as live-operational on the basis of its page alone.

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Dashboard, companies, forecasts, recommendations | Core kept, links to intelligence added | Full suite + smoke | Fictitious seed; calibration limitations kept |
| Strategies, assistant/proposals | Existing core kept | Regressions covered | No certified autonomous advisory engine; limited retrospective results |
| Discord | Existing authorized integration kept | Threshold and permission regressions | Human configuration and review needed; no new bot connected |
| Dividends, calendar, reports, journal | Core kept | Regressions + smoke | Freshness and coverage depend on the configured sources |
| Top navigation | Groups and active states, keyboard, close on focus/click/Escape | DOM + Chromium | No human screen-reader audit |
| US corporate/executive insiders | SEC Form 4, migration 008, ingestion/job, API, paginated page, MCP | Fixtures, HTTP, persistence, Chromium | Real SEC access not tested; history and amendments incomplete |
| FR/EU insiders | Not implemented | Not verified | AMF and other sources to be integrated |
| French political disclosures | Opt-in HATVP document catalogue, migration 009, job and page | Official schema consulted; simulated CSV and HTTP tested | No XML asset content and no inferred transactions |
| US political disclosures | Manual import, reviewed and sourced; admin/CSRF/audit; ranges | Unit tests, HTTP, permissions | No House/Senate PDF/OCR scraper and no autonomous collection |
| Market movers | Gainers/losers/volume ranking on non-seed SQLite data | Calculations, exclusions, API and browser | Local universe only; no exhaustive screener |
| Info Trading | Insider/political/news timeline, links to company briefs, MCP | Tests on dates, symbols, seed and API + browser | Co-occurrences; no proof of independence and no predictive signal |
| Quantitative lab | Interface to the administrator research APIs, hypotheses and ledger | Authenticated DOM + browser | Experimental; no automatic promotion to production |
| MCP | 10 scoped and audited tools | stdio + HTTP/scope tests | No network collector triggered by the new read tools |
| SQLite/infrastructure | Migrations up/down 001–021, 18 jobs | Rollback/replay, regressions and smoke | Local instance; Node's experimental SQLite flagged |
| Obsidian | Core and HUMAN-block preservation kept | Vault tests and reading before forecasting | No new automatic named political notes |
| Security | Admin import, atomic validation, HATVP opt-in, escaped links and rendering | Auth/CSRF/scope tests, static analysis | No external pentest or legal validation |

## Executed results

Consolidated current state: `docs/READINESS.md`. The dated appendices below keep their historical value and their own scopes.

- `npm run verify:all`: **416 tests, 0 failures**; syntax, ESLint, contracts, build and smoke passed.
- `npm run check:browser`: 20 combinations of new pages, themes and widths; zero JS errors, zero global overflow and zero axe violations detected.
- OpenAPI 3.1 validation with a temporary Swagger Parser: **50 paths validated**.
- `git diff --check` clean.

These checks are not a financial audit, an exhaustive WCAG review or a production certification.
Details: `docs/V8-DELIVERY.md`, `docs/V8-VERIFICATION.md`.

## Experimental components kept

`forecastTracker`, `evidence`, the event-driven simulator and the discovery engine remain research modules, with their
documented limits. The new cross-references change neither the forecast weights nor the statistical safeguards.


## SEC continuation — 2026-12-14

SEC transport was strengthened (isolated clients/cache, bounded body, global budget, cancellation and rotation);
suite 43 and the full chain at 356 tests green. No new live result or UI change claimed.


## Persistent SEC resume — 2026-12-14

Persistent SEC resume integrated: migration 010, internal table per source, tests 44 and full chain 356/0.
Job and MCP tool counts unchanged. The earlier browser check remains separate: no new UI in this slice.


## SEC metadata — 2026-12-14

Migration 011 delivered: form_type, accepted_at and retrieved_at nullable on transactions, enrichment without
financial rewrite. Full suite: 360 tests / 0 failures. Metadata accessible through existing reads; no new UI.
Per-filing register and live validation still incomplete.


## SEC register — 2026-12-14

012 and suite 46 delivered: observations register independent of transactions, passed through the job, atomic write.
Final check: 367 tests, 23 suites, 0 failures; syntax 176 JS/lint/contracts/build/smoke passed. The register keeps new
observations after the job runs; no pre-request log and no complete historical coverage.


## SEC diagnostics — 2026-12-14

SEC diagnostic available through the admin API (no UI panel): /api/v1/admin/insider/observations. Reads limited to
5000 observations plus one detection row; filters and counters apply within that window only. Full suite 371/0,
syntax 178 JS, lint/contracts/build/smoke; OpenAPI 51 paths validated. No new live run or browser check.


## Cross-reference provenance — 2026-12-14

Cross-references corrected: real SEC retrieved_at or null, separate stored_at, form_type/accepted_at passed through.
Seed/unverified exclusion applied before LIMIT. Latest chain: 374 tests green and targeted browser check 4/4; no live
or point-in-time validation.


## Movers reliability — 2026-12-14

Movers strengthened without migration: storage separate from retrieval, exclusive exclusion reasons and separate
attestations. 377 tests green, targeted browser 4/4. The ranking is still local, raw and not validated live.


## SEC diagnostics interface — 2026-12-14

The SEC diagnostic is now graphical in /admin, not only through the API. Protected read-only access, local counters,
earlier windows kept even after an empty filter, resume after an error. Last verify:all 377/0; targeted browser check
of four combinations and detailed workflows passed. No SEC network call and no financial change.


## Shared provenance policy — 2026-12-14

Shared source policy delivered: strengthened helpers, direct/deterministic SQLite function, selection before LIMIT,
read-only compatible connections. Latest chain 382/0; syntax 180. No migration after 012. See docs/READINESS.md for
the closing conditions not yet met.


## Durable SEC queue — 2026-12-14

Migration 013 and durable queue delivered: resume on known work without catalogue/submissions, atomic acknowledgement
after finance/observations, local errors surfaced, needs_review states kept or degraded. verify:all 389/0; syntax 182.
Does not solve multi-process operation or exhaustiveness; the current panel does not yet display the queue.


## Administrative review of the SEC queue — 2026-12-14

SEC queue review delivered, API and UI, no migration. Strict audit and CAS/watchlist resume; stale versions refused.
Final: 395 tests / 0 failures, syntax 184; browser 4/4 and OpenAPI 53. Overall status not complete: retention, live,
history and international scope remain open.


## Retention diagnostics — 2026-12-14

CLI db:retention-report delivered, without migration or purge: pages, freelist, sizes and bounded age of observations
and queue. Main-file hash and schema kept in tests. Latest chain 400/0; syntax 187. Effective retention policy and disk
space reclamation are not claimed.


## Lease handling on resume — 2026-12-14

Secure scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or
unreadable lease; deferred_count makes refusals visible. A missing or expired lease allows classification as
recovered, with rollback on error. Three tests in suite 52 (two SQLite connections, not two OS processes), and
fixture 06 corrected to a real expiry. Last verify:all 403 tests / 23 suites / 0 failures; syntax 188/lint/contracts/build/smoke.
No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external
effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume
after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Initial job_runs INSERT
failure: release of our owner's lease and no handler started. Tests in suite 53 add three tests (invalidity/expiry,
registry refused then successful retry, old owner does not delete successor). verify:all 406 tests / 23 suites /
0 failures; syntax 189/lint/contracts/build/smoke. No schema, live or user database changed. Report
docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database,
may leave a lease in place until it expires; fencing and multi-process operation are not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

Targeted multi-process evidence delivered, not certification: suite 54 with three scenarios between OS workers, a real
SIGKILL and a simulated expiry. 409 tests, 0 failures; syntax 190. Single instance remains recommended; universal
exactly-once is not claimed.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage + TEMP triggers on mutations of existing main tables, excluding job_locks),
owner/generation/expiry/monotonic validity check. Scheduler renews on execution and on backoff, does not revive an
expired lease, refuses retries or successes after loss; release conditioned on generation. Migration 014 adds a shared
SEC quota per database: 150 ms authorizations without credits or future reservations; the adapter injects db into the
client, and unavailable storage blocks departures. SIGSTOP/SIGCONT with real expiry and a successor: the old writer is
refused; 4-process quota tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55:
five fence/clock/quota/backoff controls. Final verify 416/23/0; syntax 193/lint/contracts/build/smoke. Migration
rollback fixtures reindexed after the first full run's 5 failures. No new package, live run or user database migrated.
Backup taken before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault
files, remote effects, SEC clients without DB quota, cross-database and IP-based paths remain outside the guarantee,
so single-instance production is recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Provider register and key vault — 2026-12-15

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Provider register (§5.6) | 10 providers, hot activation, connection status based on a real test | Suite 56, browser 4/4 | Quotas and pricing not verified online (`last_verified_at: null`) |
| Provider keys | Write-only AES-256-GCM vault, replacement/revocation, audit without secrets | Suite 56 + security review | Instance secrets, not per user; re-entry needed after master key rotation |
| Connection tests | FMP, Alpha Vantage, Finnhub, Twelve Data, Frankfurter | Simulated responses | **Not verified against the real APIs** |

Alpha Vantage, Finnhub and Twelve Data: register only (no ingestion adapter). Last verify:all 431/0.


## Roles and permissions — 2026-12-15

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Roles (§5.9) | viewer/analyst/researcher/admin/owner on API keys; matrix served and displayed | Suite 57, browser 4/4, security review | No named accounts (password, MFA); principal = API key |
| Lab | Accessible with `research:run` without administration | Browser (real researcher session) | Still experimental; no promotion to production |
| Audit | `read:audit`; role-creation and role-change refusals audited | Suite 57 | No export and no defined retention |

Last verify:all 436/0.


## Dividends — 2026-12-15

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Dividends (§5.4) | Calendar, explained 12-month yield, discrepancies, observed frequency, warnings | Suite 58, browser 4/4 (fixtures), quant review | No forward yield, no sustainability measure; real data depends on the configured sources |

Demo database: no fictitious dividend displayed (exclusion verified by test).


## Market alerts — 2026-12-15

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Alerts (§5.5) | Per-key rules, idempotent scheduled/manual evaluation, read/unread history | Suite 61, browser 4/4 | Local universe; no notifications outside the application, no insider or dividend alerts |


## Assistant and extended alerts — 2026-12-15

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Assistant (§5.7) | Idea → measured data → configuration → confirmed actions (strategy, real experiment) | Suite 64, browser 4/4 | Keyword-based; no LLM and no multi-turn dialogue |
| Alerts (§5.2/5.4/5.5) | Prices, insiders, elected officials, delays, dividends, unread badge | Suite 61, browser 4/4 | Local universe; no notifications outside the application |


## End of session — 2026-12-15 (branch `claude/busy-feynman-s2s2c5`)

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| research/ statistics (P4-12) | A missing value is no longer counted as 0 (`finiteValues`) | Test 65 (fails on the old code) | Walk-forward of the two engines still separate |
| Obsidian (§5.11) | `00_Home/MOC--Tableaux-de-bord.md`: 9 native Bases dashboards via `upsertNote()` | Test 63, YAML PyYAML 9/9 | Rendering in Obsidian not verified (application not available) |
| Dividend alerts | Consolidation by ex-date (one row previously lost), source agreement/divergence, `sources` filter | Test 61, browser 4/4 | "Distinct" is not "independent" |
| Discord import (§5.8) | Pasted message → assistant conversation, origin kept (migration 021), extraction, contradictions, unvalidated status | Test 69, browser 4/4, OpenAPI 74 paths | Pattern-based extraction; no bulk import |
| Indicated/forward yield | Dropped (no forward announcement or structured distribution type) | Decision documented (docs/DIVIDENDS.md) | Reconsider if a structured source becomes available |
| P4-10 after the PBO fix | 23/1000, identical; PBO identical across the 1,000 seeds | docs/experiments/d-null-strict-pbofix-1000.json | Synthetic generator only |


## Global audit and real start — 2026-12-21

| Area | Delivery | Verification | Main limitation |
|---|---|---|---|
| Static audit | `npm run audit:static`: semgrep (local offline rules, `config/semgrep-rules.yml`) + detect-secrets with a reviewed baseline (`config/detect-secrets-baseline.json`) | Exit code 1 injected on a fake token; 0 semgrep findings across 186 files | Tools outside npm (Python); not included in `verify:all` |
| Secrets | 70 detect-secrets findings reviewed one by one (0 real); 304 commit fingerprints of `registry.json` excluded from the scan (machine, covered by gitleaks); gitleaks CI: `config/gitleaks.toml` added (allowance limited to the baseline, token guard verified) | FMP history (`388d84b`) still to be revoked |
| CI/CD | Actions pinned by SHA (checkout v7.0.1 / setup-node v7.2.0), weekly dependabot for npm and github-actions, gitleaks config (`config/gitleaks.toml` + scope `HEAD`), `workflow-security` job (actionlint, zizmor, shellcheck, OSV-Scanner) | Versions verified via GitHub API; YAML validated; `secrets` job **run and green** on PR #46 after fixing a real failure (353 baseline false positives); PRs #46/#47/#49 merged | Merge of PR #45 in progress (conflicts resolved) |
| XSS/injection | Full triage of the SPA's 52 `innerHTML` uses + child_process/eval/SQL | semgrep 0 findings + manual review recorded | `link()` without protocol check (TD-A1, internal URL) |
| API catalogue | Full exploration of public-apis (2,892 entries) → `docs/API-CATALOGUE.md` | Cross-checked against the 31 real providers | No new integrator without a live test |
| Real start | New `.env`, server up, 11 routes 200, stable stop/restart, vault 19 folders/38 notes | `/health`: honestly `degraded` without egress, 0 crashes | Live not certified (restricted egress) |
