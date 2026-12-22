# V8 delivery — integrated platform and explicit limits

Date: December 14, 2026 · branch `arena/788c7e0e`.

**Conclusion: the software integration below is delivered and verified, but
the V7/V8 ambitions as a whole are not complete.** Human imports and local
rankings are not presented as equivalent to autonomous US political collection
or to a market-wide screener. The pages do not certify live data.

## 1. Changes actually made

### User journey

- Top navigation grouped, all existing journeys kept.
- `/insider` and `/insider/:ticker`: SEC corporate/executive filings, filters,
  pagination and source, separate transaction/filing/collection dates.
- `/politique` and `/politique/person/:person_id`: HATVP catalog and reviewed US
  imports, paginated search, country/nature/symbol, provenance and amount ranges.
- `/movers`: gainers, losers and volumes computed from local non-fictitious prices,
  explicit dates and coverage, missing price ≠ zero return.
- `/cross-ref` and `/cross-ref/:ticker`: insider/political/news timeline with no
  predictive score, reachable from company briefs and the dashboard.
- `/recherche`: interface to the existing quantitative laboratory, hypothesis, bounded
  launch, ledger and result inspection, administrator only.
- Fix for the splash screen that blocked clicks, button contrast and keyboard
  access to horizontal tables. No side-scrolling navigation menu.

### Technical paths

- `migrations/008_insider_transactions.*.sql` , `009_political_disclosures.*.sql` and `010_ingestion_checkpoints.*.sql`.
- `src/ingestion/insider.js`, `political.js`, `live.js`, `connectors.js`.
- `src/engine/movers.js`, `crossref.js`; neither scoring nor forecasts use
  these co-occurrences as predictive evidence.
- `src/server.js`, `src/web/appClient.js`, `appHtml.js`, `src/mcp/tools.js`,
  `src/scheduler/scheduler.js`, configuration in `src/config.js` and `.env.example`.
- SEC transport with a cancellable global budget, bounded reads, isolated contacts/cache
  and persistent SQLite rotation of securities after an interruption (`secClient.js`,
  `checkpoints.js`, suites 43–44).
- Daily SEC ingestion; opt-in weekly HATVP catalog; atomic US admin
  import, CSRF/audit and mandatory human verification.
- HATVP removed from the catalog ⇒ public reading disabled, history not destroyed.
- 10 MCP tools in total, 17 jobs. No new runtime dependency.

The pre-existing base (strategies, authorized Discord, dividends, reports, journal,
Obsidian, quantitative engine, permissions) was kept and regression tested,
not announced as rewritten or newly connected.

## 2. Tests and verifications run

### Full chain

`npm run verify:all` passed after the fixes:

```
Vérification de syntaxe OK : 172 fichiers JS
# tests 356
# suites 23
# pass 356
# fail 0
Build OK
Smoke E2E OK
```

ESLint and contracts/budgets also passed. Tests `38` to `44` for the new
features, and migration, API, scheduler, MCP, scopes, SPA and smoke regressions
adapted. No statistical threshold or HUMAN invariant lowered to make the suite pass.

### Browser and API

- Chromium with Playwright and axe-core: 20 combinations (5 new pages,
  light/dark, 1440/390 px), zero JavaScript errors, zero global overflow,
  zero axe violations detected in the states examined.
- Enter/Escape on menus, search forms and laboratory access after
  administrator login tested. Mobile capture of the political page inspected.
- Report: `docs/verification/v8-browser.json`. Script: `npm run check:browser`
  with optional tools installed outside runtime dependencies.
- Swagger Parser: OpenAPI 3.1, **50 paths validated**; ambiguous YAML
  descriptions fixed. `git diff --check` clean at review time.

These results certify neither the financial accuracy of real filings, nor
exhaustive WCAG compliance or legal/financial fitness for production.

## 3. Incomplete or unverified features

| Function | Remaining state |
|---|---|
| Real SEC/HATVP collection | Live network not validated on an authorized instance in this session |
| FR/EU insiders (AMF in particular) | Not implemented |
| Historical SEC/amendments | Five recent filings per security; no 4/A consolidation or exact acceptance time |
| Autonomous US political data | No House/Senate PDF/OCR scraper; human import only |
| Detailed HATVP asset declarations | XML and assets not extracted, no ticker inferred |
| Exhaustive market ranking | Not delivered; movers limited to non-fictitious SQLite prices |
| Independent multi-source verification | Not delivered; descriptive timeline only |
| Alerts and cross-source predictive scoring | Not delivered; require point-in-time data and independent validation |
| Full accessibility | No human screen reader nor Safari/Firefox, main audits on empty states |
| Production assurance | No external pentest, real load study or legal validation |

The laboratory and strategy proposals remain research tools,
not a certified autonomous financial adviser. The experimental evidence ledger
was not turned into an authenticity certifier.

## 4. Autonomy: what runs on its own / what requires a human

**Automatic if configured and the application is running:** SEC ingestion at 06:30,
HATVP catalog Monday 06:40 (configured time zone), circuit breakers, existing jobs and
idempotent persistence. Movers and cross-references are computed reads,
with no new network call when their page is opened.

**Human intervention:** real SEC contact, HATVP activation, retention review,
lawful acquisition and reading of US documents, verification of rows/tickers,
administrator import, checking sources and interpretation. No market order
is issued and no research strategy is automatically promoted.

## 5. Required access, services and configuration

- Node.js ≥22.16, `npm ci` installation, launch per README/RUNBOOK.
- `ENABLE_LIVE_FETCH=true` and a real `SEC_CONTACT_EMAIL` for EDGAR.
- `ENABLE_POLITICAL_FETCH=true` in addition for HATVP; false by default.
- `admin:jobs` session/key for US import and the laboratory, anti-CSRF included.
- Existing price sources or authorized data import to populate movers.
- No paid subscription, no real key added to the repository and no
  eFD terms accepted on the user's behalf. Reuse restrictions remain to be verified.

The preview on port 3080 is an isolated demo instance, without live collection or
scheduler, temporary data outside the repository. It does not prove a financial connection.

## 6. Decisions taken by default

- Reuse the Node/SQLite base and the design, do not rewrite to display activity.
- HATVP = interest/asset declaration documents, not transactions; opt-in for named persons.
- US = explicit human import as long as extraction reliability and rights are not established.
- Local movers rather than a fragile global scraper or a hidden paid API.
- Co-occurrences without causality, no aggregation of derivatives/co-filers, unknown
  amounts null and ranges kept.
- Temporary browser and OpenAPI tools, zero additional runtime dependencies.

These technical choices are documented, without claiming to satisfy the parts of
the initial plan that they only partially replace.

## 7. Known risks and accepted debt

Late, corrected or old data; non-bitemporal databases; instrument identity
and sources not certified; local coverage; currencies and corporate
actions not normalized for all uses; limits of the sources and the XML.
Retention of withdrawn documents and usage rights to be decided before real operation.

Real network checks and external reviews are not simulated in this assessment.
Open work, without ambiguity: `TASK_BACKLOG.md`, `NEXT_ACTIONS.md`,
`TECH_DEBT.md`, `IMPROVEMENT_ROADMAP.md`. Detailed contracts: `docs/INSIDER.md`,
`docs/POLITICAL-DISCLOSURES.md`, `docs/MARKET-MOVERS.md`, `docs/CROSS-REFERENCING.md`.


## SEC metadata — 2026-12-14

Delivered addition: migration 011 and temporal metadata for SEC transactions. Last full chain: 360 green tests, syntax 174 JS, lint/contracts/build/smoke passed. No new UI or real network check. See docs/SEC-METADATA.md; the autonomous per-accession ledger remains unimplemented.


## SEC ledger — 2026-12-14

Independent ledger of SEC observations delivered (012, seven tests 46), with traceability of filings without any usable row, failures and budgets. Atomic save with transactions, no journal before network. Final verification: 367 tests / 0 failed, syntax 176 JS, lint/contracts/build/smoke passed. No new UI or live network check. Details in docs/SEC-OBSERVATIONS.md.


## SEC diagnostic — 2026-12-14

SEC diagnostic via admin API delivered (secDiagnostics.js, suite 47), with filters and strictly bounded counters. Final verification: 371 green tests, syntax 178 JS/lint/contracts/build/smoke passed; OpenAPI 51 paths validated. No graphical change or new browser check. See docs/SEC-DIAGNOSTICS.md.


## Cross-reference provenance — 2026-12-14

Cross-reference fix delivered: separation of retrieval/storage, SEC metadata kept, provenance filters before LIMIT and strict internal limit. Last verify:all 374/0; targeted browser 4/4. Report docs/CROSSREF-PROVENANCE.md. No live collection or backtest use claimed.


## Movers reliability — 2026-12-14

Movers hardening delivered: provenance, finiteness, separate attestations and link contrast. Last verify:all 377/0, targeted Chromium 4/4. Documentation docs/MOVERS-RELIABILITY.md. No global source, live validation or corporate actions adjustment added.


## SEC diagnostic interface — 2026-12-14

Graphical SEC diagnostic panel now delivered in /admin, with window-based navigation and visible limits. verify:all 377/0 and populated browser 4/4; no new collection, route or migration. Report docs/SEC-DIAGNOSTICS-UI.md.


## Common provenance policy — 2026-12-14

Delivered addition: common source provenance policy, before LIMIT and date selection. Last verify:all 382/0, syntax 180. No new live or browser check. docs/READINESS.md summarizes the current status without claiming to close the remaining ambitions.


## Durable SEC queue — 2026-12-14

Durable SEC queue before archives/XML delivered (013), SIGKILL resume tested, atomic financial/observation acknowledgment. Last verify:all 389/0, syntax 182. Human review/tooling/retention and multi-process remain open. No new graphical check or real collection.


## Administrative review of the SEC queue — 2026-12-14

SEC queue can now be viewed and re-armed after explicit admin review, CAS and strict audit. Final 395 tests/0 failed, syntax 184, OpenAPI 53; targeted browser 4/4. No new migration, real collection or purge. Report docs/SEC-QUEUE-REVIEW.md.


## Retention diagnostic — 2026-12-14

Read-only retention/capacity diagnostic delivered via CLI, five tests 51, with no mutation/migration or automatic policy. Last verify 400/0, syntax 187. Documentation docs/RETENTION-DIAGNOSTIC.md; the actual closure conditions remain in docs/READINESS.md.


## Respecting leases on resume — 2026-12-14

Scheduler resume secured: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes refusals visible. A missing/expired lease allows recovered classification, with rollback on error. Three tests 52 (including two SQLite connections, not two OS processes) and fixture 06 corrected to real expiry. Last verify:all 403 tests/23 suites/0 failed, syntax 188/lint/contracts/build/smoke. No schema/live/user database modified. No multi-worker/exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan another resume after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Initial INSERT into job_runs fails: our owner's lease is released and no handler is started. tests53 adds three tests (invalidity/expiry, ledger refused then successful relaunch, old owner does not delete successor). verify:all 406 tests/23 suites/0 failed, syntax 189/lint/contracts/build/smoke. No schema/live/user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and ledger, or an unavailable database, can leave a lease until expiry; fencing/multi-process not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

OS multiprocess scheduler evidence delivered: 3 tests + 10 repetitions, real SIGKILL and simulated expiry, scope documented exactly. No universal exactly-once/multi-worker guarantee. Last verify 409/0, syntax 190; report docs/SCHEDULER-PROCESS-VERIFICATION.md.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage + TEMP triggers on mutations of existing main tables other than job_locks), owner/generation/expiry/monotonic validity check. The scheduler renews as soon as execution and backoff, does not revive an expired lease, refuses retries/success after loss; release conditional on generation. Migration 014 adds a per-database shared SEC quota, 150 ms authorizations with no credits/future reservations; the adapter injects db into the client, unavailable storage blocks departures. SIGSTOP/SIGCONT with real expiry and successor refuses the old writer; 4-process quota tested with a controlled clock. Tests 54 five scenarios × 10 repetitions = 50/50; tests 55 five fence/clock/quota/backoff checks. Final verify 416/23/0, syntax 193/lint/contracts/build/smoke. Migration rollback fixtures reindexed after a first full run with 5 failures. No new package/live/user database migrated. Back up before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files/remote effects/SEC clients without quotaDb/across databases/IP remain outside the guarantee, so single-instance production recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.
