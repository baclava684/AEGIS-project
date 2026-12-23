# TESTS.md — Test strategy & quality thresholds

## AEGIS (2026-12-22)

- Tests 122 to 128: decision, risk, simulation, registry and study, API, identity, open-source methods.
- Test 131: no empty database beside existing data. Test 133: complete demo, computed by the real engines and always labelled as demo.
- Test 129: navigation, launch screen, isolation, data folder, grouped synchronization.
- Real desktop application: `tests/browser/desktop-app.cjs` (17 journeys, including calculations and a backup in the installed application), replayed on the installed packages by `.github/workflows/desktop.yml` for every pull request and every commit of `main`.
- **Browser checks in CI** (job `browser`, `npm run check:browser`): Chromium on demo data. `aegis-pages.cjs` opens the 36 pages and `main-journeys.cjs`
  plays the main journeys (settings, keyboard menu, search, sign-in, simulated orders, suspension), in English and French, dark and light, 1440 and 390 px.
  Each page is checked for overflow, axe WCAG 2.2 AA violations, JavaScript errors and missing texts. The same job runs the strategies, exports, assistant,
  Discord import, two computers, roles and providers scripts. Each check has its own copy of AEGIS. See "Browser checks" below.
- Test 143: every warning of an analysis module has a text in both languages. Tests 144 to 146: cut, duplicated or unusable market files; backfill with a
  failed, partial or interrupted source, then resumed; feature selection on the training sample only.
- Tests 136 and 137: a commit whose checks failed is never offered to installed applications, going back works, `stable` only moves forward.
- Commands on real prices, by hand: `tests/browser/aegis-pages.cjs` with `AEGIS_UI_PART=actions` (sign-in,
  then order, refusal, cancellation, suspension, stop, resume, policy, activation). Run it on a **copy** of the database.
- Test 141: shared statistics bit-identical to the copies they replaced. Test 142: one definition of Sharpe and Sortino in every engine, compared with quantstats.
- Test 138: foreign host names, one and two proxies, forged headers. Test 139: published administrator key replaced, random key given once, never logged.
- Test 140: with `REQUIRE_AUTH_FOR_PRIVATE_READS=true`, no route of `openapi.yaml` returns private data without a session.
- Tests 147 to 149: exact outputs of the analysis pipeline, of the data routes and of the vault, compared with a record (`tests/fixtures/characterization/`).
  Answers, stored rows, files and order of the calls. `tests/helpers/characterization.js` explains how to display a difference.
- Test 151: the types of `src/db/rows.js` match the migrations, every file of the checked folders is checked, and nothing hides an error.
- Test 150: the complexity limit of `config/complexity.json` refuses a function that is too complex, and only goes down.
- Evidence: `docs/verification/aegis-pages-browser.json`.

## Browser checks

```bash
npx playwright-core install chromium      # once; or BROWSER_EXECUTABLE=/path/to/chromium
npm run check:browser                     # everything
npm run check:browser -- --only journeys  # the checks whose name contains "journeys"
npm run check:browser -- --repeat 5       # five rounds in a row, to find an unstable check
```

Logs and screenshots of the failures go to `BROWSER_OUTPUT_DIR`. These scripts of `tests/browser/` stay **manual**, because they need made-up prices,
dividends or SEC documents that the demo does not contain: `alerts`, `dividends`, `dividends-month`, `dividend-alerts`, `sec-diagnostics`, `sec-queue-review`.
`site-pages` is manual too: the pages check covers its routes.

## Commands

```bash
npm ci                # Install the locked development tools (once per checkout)
npm test              # Full node:test suite (tests/*.test.js)
npm run test:coverage # Full suite + coverage (thresholds: 92% lines, 80% branches, 92% functions; included in verify:all)
npm run test:watch    # Rerun on every change (node --watch --test)
npm run test:simulation # Targeted simulator + validation + governance tests
npm run benchmark:algorithm # Deterministic synthetic benchmark of the old rule vs engine v2
node scripts/benchmark-robustness.js   # Multi-DGP, multi-seed robustness (block inference)
node scripts/benchmark-real-data.js --download  # Bench on real data (MIT CSV, not committed)
node scripts/experiment-volatility.js  # Comparison of volatility estimators (walk-forward)
node scripts/experiment-signal.js      # Predictive value of the composite score tilt (IC, balanced accuracy)
npm run discover                     # Reproducible discovery study (CLI, historical research only)
npm run benchmark:discovery          # Discovery engine bench (variables, scale, caches, calibration)
npm run benchmark:simulation           # Synthetic bench of the event-driven simulator (walk-forward, costs, regimes)
npm run check:syntax  # JS syntax, JSON-LD, zero CDN in aegis.html, zero browser localhost
npm run check:lint    # ESLint: unused variables, selected static errors, complexity limit
npm run check:types   # TypeScript on the files that start with // @ts-check (nothing is compiled)
npm run check:client   # src/web/appClient.js = assembly of src/web/client/*.js (npm run build:client)
npm run check:contracts # WCAG 2.2 AA contracts, weight budgets, mandatory docs
npm run check:bias      # Bias audit: no look-ahead (indicators, Alpha158) — ADR-018
npm run build         # dist/ artifacts + SHA-256 manifest + budget check
npm run smoke         # Full E2E HTTP journey (home → 401 then authenticated analysis → forecasts → report → journal → administration → /health)
npm run verify:all    # Chains syntax + lint + contracts + tests (coverage) + build + smoke
```

## Covered scope

| Test file | What is proven |
|---|---|
| `tests/01-migrations.test.js` | Migrations 001→007 `up → down → up`, quantitative registry, foreign keys and repair of incomplete variants of 003. `004.down` deliberately keeps the corrections; downgrading 003 drops columns and is not a data backup. |
| `tests/02-vault.test.js` | Running `syncAllFromDb` twice → **zero duplicates**; edits inside `<!-- HUMAN:START -->` preserved **byte for byte across 3 sync cycles**; conflict on an `AUTO` block detected and logged in `00_Inbox/conflicts/`; Git backup + SHA-256 integrity check; persistent `vault_queue` replayed after unlocking. |
| `tests/03-pipeline-engine.test.js` | The vault is mandatorily read **before** forecasting (proven by log + `artifacts.stages.context.vault_read === true`); validation of P10 < P50 < P90, invalidation, `[FACT]/[ESTIMATE]/[HYPOTHESIS]` labels; rejection of invalid recommendations; invalid horizon (type/enum) refused before any DB or vault write. |
| `tests/04-discord.test.js` | Contributor with `n = 5` → `reliability_tier = 'insufficient_sample'`, `is_reliable = false`, `layer_weight = 0`; contributor with `n = 25` → Bayesian score computed; rejection of messages without a reference price; Discord safeguard > 35% without hard-layer corroboration → downgrade to `surveiller`. |
| `tests/05-learning-and-report.test.js` | Resolution with attested close provenance, lesson, recalibration threshold, scorecard and report validator (≥ 1,200 words, 9 sections, rejection of platitudes). |
| `tests/06-resilience-and-api.test.js` | External source outage → circuit breaker opens + `/health` in `degraded` mode listing the down source; simulation of a job killed while running (`status = 'running'`) → automatic resume on restart without duplicates; API scope control (`401`/`403`/`200`), honeypot and rate limit on `/api/v1/access-requests`; constrained strategy generation; MCP tools. |
| `tests/07-security-regressions.test.js` | **Security & integrity regressions**: `filename`/`folder`/index entry escaping the vault → `VAULT_PATH_ESCAPE`, nothing written or queued; double resolution (forecast and Discord) → `already_resolved`, contributor counters and lessons not doubled; NaN/negative/zero `outcome_price` → 400; Discord ingestion without author/text or with an unknown source → refused without writing; re-analysis on day 0 of a **resolved** forecast → new timestamped id, resolved row untouchable, idempotent upsert on an open forecast; `scheduler.start()` schedules the 18 jobs of `JOB_SPECS`, `timeoutMs` reported without cancelling the handler, lock kept until it finishes, `job_runs` bounded; `HALF_OPEN` circuit breaker = a single probe; `X-Forwarded-For` ignored by default (429 on the 6th request), stale buckets evicted, failed job → HTTP 500; `.env` loaded without overwriting the environment; stdio MCP server: startup refused without a key, with no side effect (no database/vault), invalid key refused before bootstrap, notifications ignored, `initialize`/`tools/list`/`tools/call` answered. |
| `tests/08-vault-rest-mode.test.js` | **Mode 2 (simulated REST server, single writer)**: functional invariants without mounting the vault (no local folder, double sync without duplicates, `HUMAN` block preserved, remote conflict, queue replayed after the plugin restarts on the same port); path normalization; mode selection (`rest` requires a URL, `auto` only switches with URL + key). |
| `tests/09-live-ingestion.test.js` | Pure parsers (price CSV, `chart` JSON, RFC/ISO RSS/Atom dates, dividend/earnings JSON feeds); AUTO/HUMAN markers encoded in an RSS feed neutralized before persistence; network adapters with simulated `fetch` (HTTP not OK, timeout, token); live adapters are used only if `ENABLE_LIVE_FETCH=true`; idempotent persistence of prices, news, dividends and earnings. |
| `tests/10-discord-sync.test.js` | Authorized JSON export (array and DiscordChatExporter formats) ingested idempotently; official bot with mocked API and incremental cursor; automatic resolution of matured signals; `discord_ingest` job silent without configuration, active with an export, degraded if the export cannot be found; Discord message containing AUTO/HUMAN markers neutralized, double sync and vault integrity preserved. |
| `tests/11-api-hardening.test.js` | Security headers, nonce CSP, SPA routes and real 404; writes `401` without a key / `403` without scope / `201` with a key, explicit demo mode; refusal of `text/plain` (public and demo mode) in addition to `application/x-www-form-urlencoded` forms; `HttpOnly`/`SameSite=Strict` session cookie, CSRF required, immediate revocation; strict pagination; journal (idempotent CRUD + `15_Journal/` vault note); administration workflow (approval → least-privilege key issued only once, refusal, revocation, audit); vault operations; human review flag. |
| `tests/12-spa-pages.test.js` | SPA client executed outside a browser (minimal DOM harness + real server): pages render without errors (including data, alerts, dividends, movement, assistant and the V8 views); administration console end to end (login, approval, key shown only once, confirmation before revocation, revocation, logout); V8 pages also rendered in English via the language selector (insider, politique, movers, cross-ref, recherche, admin). |
| `tests/13-scheduler-calendar.test.js` | Calendar schedules (ADR-009): local time ↔ UTC conversions in winter and summer time, 18 documented windows respected (prices 09:00-17:35 on business days, Discord 07:00-23:00, daily/weekly, weekend ignored, Sunday 18:00 vs Monday 07:00), `start()` arms the 18 jobs then rearms after execution, `runJob()` ignores the windows. |
| `tests/14-mcp-stdio.test.js` | Stdio MCP server on an isolated database: `initialize` (name, capabilities), `tools/list` (6 tools, exact names and scopes), unknown tool `-32000`, nonexistent forecast `404`, unknown method `-32601`, out-of-schema arguments (enum/required) `-32602` before business logic, `list_open_forecasts` JSON, no reply to notifications; unknown key → code 2. |
| `tests/15-mcp-scopes.test.js` | Scopes actually enforced by the stdio transport: `read:data` reads but gets `-32002` for `write_vault_note` and `get_company_context`; `write:analyses` reaches business logic (`404`/`400`) but stays blocked on `write:vault`; startup refused without a key, revoked key refused (code 2), demo admin key operational. |
| `tests/16-financial-integrity.test.js` | Close date and attestation, evidence invalidation, transactional import, exclusion of unverified calibration, DST/weeks, Discord extraction and strategy provenance, metrics and report without fictitious substitutions. |
| `tests/17-vault-integrity.test.js` | Index rebuild and rename, duplicates/links/aliases, `HUMAN` integrity, symlinks, local concurrency and backup; injected markers neutralized and prefix/middle/suffix outside blocks preserved; stale malformed lock recovered without stealing a recent lock; simulated REST server. |
| `tests/18-production-and-backup.test.js` | Production configuration, demo/legacy refusal, key and revocation, SQLite/WAL backup, verification, restore, distinct snapshots and simulated degraded REST mode. |
| `tests/70-transaction-recovery.test.js` | Resolution/pipeline rollback, lesson outbox and concurrent replay, lock kept as long as a handler that exceeded its timeout has not finished. |
| `tests/20-algorithm-core.test.js` | v2 foundation: quantiles/Student-t/EWMA, Platt and reliability curve, interval calibration (asymmetry, regime, bounded coverage target), no temporal leakage, consistent P10–P90 forecast, HRP and actually feasible constraints, normalized recalibration with n≥30, rebalancing costs (including Omega ratio), model exposure in the pipeline, pinning of the shared EWMA λ=0.965. **Vibe-Trading borrowing (MIT)**: omega (definitions and bounds), inverse volatility and ERC (convergence, equalization of contributions, fallback on degenerate covariance), diversification ratio (≥ 1, = 1 under perfect correlation), Schmitt hysteresis in `detectMarketRegime` (6 cases: dead band, never entered, exited, one-off threshold, drawdown, undetermined). |
| `tests/71-review-regressions.test.js` | Malformed Host and masked errors; rate-limit windows; migration and dividend events; persisted macro; Yahoo failover, coverage and health; bootstrap and orderly shutdown. |
| `tests/21-diagnostics.test.js` | Descriptive diagnostics (ADR-010): abnormal volume and extreme return as robust z (MAD), contradiction between layers, price/fundamentals divergence, earnings trend over ≥3 releases, conditional undervaluation; `applicable: false` instead of conclusions without data, purity (no mutation), six keys always present in the pipeline and persisted ASCII flags. |
| `tests/19-llm-engine.test.js` | LLM engine: **disabled by default** (`enableLlm === false` without the environment variable), provider routing, fallback without network, response normalization, bounding of the score tilt. |
| `tests/23-quant-risk.test.js` | `quant/risk.js` port (Vibe-Trading, MIT): historical and parametric VaR/CVaR, drawdowns, GBM Monte Carlo, EVT tail (GPD). |
| `tests/24-quant-timeseries.test.js` | `quant/timeseries.js` port + MacKinnon tables (statsmodels, BSD-3): ADF, Engle-Granger cointegration, Granger, Durbin-Watson/Ljung-Box, White/Breusch-Pagan, VIF, Ornstein-Uhlenbeck AR(1) — reproduce a **statsmodels 0.15.0 oracle** to ~1e-9. |
| `tests/25-quant-performance.test.js` | `quant/performance.js` port: TWR, Modified Dietz, XIRR — independently computed golden values. |
| `tests/26-quant-credit.test.js` | `quant/credit.js` port: Altman, Merton, KMV, CDS, Vasicek, CS01. |
| `tests/27-quant-factormodel.test.js` | `quant/factormodel.js` port: standardization, weighted WLS, Spearman IC, moments, Euler risk decomposition, style drift, attribution. |
| `tests/28-quant-fixedincome.test.js` | `quant/fixedincome.js` port: day count conventions, price/YTM/durations/convexity/KRD/DV01, accrued interest, Nelson-Siegel and Svensson. |
| `tests/29-quant-varbacktest.test.js` | `quant/varbacktest.js` port: Kupiec, Christoffersen, conditional coverage, Basel zones — scipy oracles. |
| `tests/30-quant-crossvalidation.test.js` | `quant/crossvalidation.js` port: purged/embargoed splits (K-fold, groups, walk-forward, combinatorial) and detection of embargo violations. |
| `tests/31-quant-options.test.js` | `quant/options.js` port: BSM, Greeks, no-arbitrage bounds, implied volatility inversion, Reiner-Rubinstein barriers. |
| `tests/32-validation-engine.test.js` | Validation engine: metrics, **block** bootstrap and permutation (the tests fail if blocks are replaced by isolated observations), exact p-value by enumeration, deterministic DGP generators, bench without temporal leakage, real-data parser. |
| `tests/33-risk-model.test.js` | Out-of-sample VaR validation: correct coverage on iid returns, **detection** of an inadequate model (changing volatility), **no leakage** (the VaR judged at `t` never includes the return of `t`), insufficient samples → explicit status, determinism. |
| `tests/34-strategy-constraints.test.js` | Risk constraints of `proposeStrategy`: a tighter drawdown target **reduces** the position cap (direction inverted before 2026-12-03); selection correlation computed on **common dates** (pairing by index reported +1 where the real correlation is −1); published cap = applied cap, with a limitation when it was raised; unattested data → no invented metric. |
| `tests/72-quantitative-research.test.js` | OHLCV catalog and cross-sectional features, windows and cutoff, closed symbolic DSL, random/TPE/successive halving, FDR/DSR/PBO, non-overlapping labels, validation of strictly chronological dates (order, duplicates, calendar date), purged walk-forward and holdout, costs, trial persistence, selection of the 10,000 most recent rows, API control; opt-in scheduler (300 closes rejected, 301 accepted) and no automatic promotion. |
| `tests/35-event-simulation.test.js` | Event-driven simulator: decision at the close and execution at the next open; market/limit/stop; fees and slippage; volume participation; partial fills and GTC; cash never negative; kill switch; frozen causal history; baselines and comparison; `momentumScore` utility (skip window, insufficient history and invalid parameters). |
| `tests/36-research-validation.test.js` | Research protocols: data fingerprint, chronological splits with embargo, walk-forward and OOS chaining, parameter/cost sensitivities, ablation, regimes, block bootstrap, run cards; harness regressions (unordered series, zero direction). |
| `tests/37-forecast-tracker.test.js` | Append-only forecast ledger: mandatory assumptions/uncertainty/limits, SHA-256 chain, resolution without look-ahead, evaluation, atomic persistence; untrusted Obsidian/Discord evidence, masked secrets and verifiable citations. |
| `tests/73-discovery-data-features.test.js` | Canonicalization, duplicates/dates, forward labels, **target aligned on the execution lag**, coverage, sealed registry of 93 variables, **proven non-anticipation** (truncation of the future), cross-sectional matrix. |
| `tests/74-discovery-statistics-validation.test.js` | Newey-West, BH/BY FDR, PSR/DSR, PBO, White reality check, purge/embargo of folds, single-use holdout, models (reproducible ridge/forest/boosting). |
| `tests/75-discovery-search-symbolic-store.test.js` | Versioned and reproducible search space, successive halving, NSGA-II, deduplicated random search, protected expressions/GP, store (dedup, failures kept, checkpoints, reserved holdout), agent permissions. |
| `tests/76-discovery-engine-integration.test.js` | Calibration: 0 validations on a world without signal, validation on an injected signal; single holdout even after failure; distinct counters (generated ≠ started ≠ finished ≠ validated); run/dataset/hypothesis/artifact lineage; reproducibility; permutation invariance; **target/purge aligned on execution**; **protocol identity (costs/windows)**; **validation window strictly after the search**; no holdout row in the folds. |
| `tests/77-discovery-cli.test.js` | End-to-end CLI study (report, summary.json, consistent research database), dry run without artifact, holdout not consumed without a validated candidate. |
| `tests/22-desktop-fullscreen.test.js` | Unix launch with a fake browser: dedicated profile created and passed even with spaces, maximize options and `--start-fullscreen`, correct URL and port, without kiosk mode; on Windows, PowerShell delegation, detection of the default Chromium browser (notably Brave), activation of its window and sending of the **native F11**, without kiosk mode. |
| `tests/63-vault-organisation.test.js` | **Vault organization (§5.11)**: additive `00_Home/` (16 historical folders and paths unchanged), home + 8 content maps and 11 templates created via `upsertNote`/single creation, all wikilinks resolved, standard frontmatter; double sync = maps and templates identical byte for byte, zero duplicates; edited `HUMAN` blocks of a map and a template preserved byte for byte (including after regeneration); a map with an invalid `HUMAN` block reported without writing; `vault:audit` audit detecting broken link, orphan, missing/incomplete frontmatter, duplicate `id`/title, empty note, without any write (vault fingerprint unchanged, CLI exit code 0). |
| `tests/78-repo-hygiene.test.js` | Repository contracts: parity between OpenAPI paths ↔ server `/api/v1` routes, FR/EN i18n keys identical and used, zero French text hardcoded outside `t()` in the SPA client, `.env.example` without duplicated keys and local/offline demo by default, `LICENSE` MIT + `package.json` field, unique suite prefixes, experimental `discovery`/`simulation` engines never imported by the production core. |

**Last measurement on 2026-12-14**: `npm run verify:all` → **330 tests, 0 failures**, syntax, ESLint, contracts, build and smoke OK (about 72 s in this environment). Network, Discord and Obsidian REST integrations are tested with fixtures or simulated servers, **not** by connecting to a real account or provider. A successful local smoke run attests neither the market data nor a production deployment. The earlier measurement point of 327 tests (2026-12-03) is historical.

## Blocking thresholds

- 100% of tests passing (0 failures, 0 silent skips).
- WCAG 2.2 AA contrasts ≥ 4.5:1 verified mathematically.
- `aegis.html` < 700 KB raw, CSS gzip < 25 KB, JS gzip < 60 KB.

`npm run lint` runs `check:syntax` then ESLint. ESLint covers unused variables and a targeted set of static errors; no type checking is enabled for now.

## V8 — insider slice and navigation (2026-12-14)

- `npm ci`: installation succeeded, npm audit reported 0 vulnerabilities.
- `node --test tests/12-spa-pages.test.js tests/38-insider.test.js`: 6 tests passed.
- `npm run verify:all`: syntax, ESLint, contracts, **334 tests / 0 failures**,
  build with budgets OK and `Smoke E2E OK` (result of slice 5.1).
- Added coverage: real SEC ownership tags, numbers/NULL, co-filers,
  derivatives, row identity, simulated network index, 403, mandatory contact,
  idempotent persistence, filters/pagination and invalid dates (400), MCP scope
  refused and read audited, ingestion errors/completeness, empty page, exclusive
  menus, Escape and closing on focus move.
- The tests use explicitly identified synthetic fixtures.
  They do not validate the accuracy of a real filing or EDGAR availability.
- Automated contracts do not replace a full or visual WCAG audit.

## V8 — politics/movers/cross-references/research integration (2026-12-14)

Final result as executed: `npm run verify:all`, **342 tests, 0 failures**, syntax
(168 JS files), ESLint, contracts, build/budgets and HTTP smoke passed.
The smoke run includes `/insider`, `/politique`, `/movers`, `/cross-ref`,
`/cross-ref/AIR.PA`, `/recherche` and the new API reads.

Additions: `tests/39-political.test.js` (CSV, sources, dates, NULL, bounds, atomicity,
catalog removal and size limit), `40-movers` (computations/exclusions),
`41-crossref` (exact symbols/dates/JSON/no causality), `42-intelligence-api`
(admin import, reader refusal, session CSRF, audit, API and MCP). The DOM tests
include the new journeys and the lab after login.

V8 browser validation, run with temporarily installed tools:
20 combinations on Chromium, 1440/390 px, light/dark, zero JS errors,
zero global overflow and zero axe violations detected. Enter/Escape, forms,
menu and authenticated lab checked. Result:
`docs/verification/v8-browser.json`. No real experiment launch needed
for the browser check. The limits are detailed in `docs/V8-VERIFICATION.md`.

OpenAPI 3.1 validated with Swagger Parser installed outside the repository: **50 paths**.
This check also fixed pre-existing ambiguous inline YAML descriptions.
No new runtime dependency was added.

## SEC — resilience after V8 integration (2026-12-14)

Last full `npm run verify:all` chain: **352 tests / 0 failures**, syntax
170 JS files, ESLint, contracts, build/budgets and HTTP smoke passed.
`tests/43-sec-resilience.test.js` adds 10 tests: isolation/quota, bounded stream,
cancellation/timeout, cache and metadata, partial budget, watchlist rotation.
An ephemeral HTTP server verifies effective cancellation with native fetch;
no real SEC access is inferred from this local test. UI unchanged in this slice.
See `docs/SEC-RESILIENCE.md` for the limits and exact scope.

## SEC — persistent resume (2026-12-14)

Last full verification: `npm run verify:all`, **356 tests / 0 failures**,
syntax 172 JS files, lint, contracts, build and HTTP smoke passed.
Suite 44: four tests, including reading SQLite in a second Node process then a
new adapter, validation and isolation, rollback/replay preserving the prices,
watchlist modification and write error. No real SEC network used.
Details in `docs/SEC-CHECKPOINTS.md`; UI and OpenAPI unchanged.


## SEC metadata — 2026-12-14

Last verification: `npm run verify:all`, 360 tests / 0 failures, syntax 174 JS files, lint/contracts/build/smoke passed. Suite 45: four calendar/timezone tests, SEC metadata alignment, propagation through the adapter and reversible migration preserving rows. Suite 38: idempotent enrichment, no overwriting and HTTP assertions. No real SEC network and no new browser test.


## SEC registry — 2026-12-14

Last final verify:all: 367 tests / 23 suites / 0 failures, syntax 176 JS, lint/contracts/build/smoke passed. Suite 46: seven tests of mixed traversal, re-read/history, scheduler handler on total failure, atomicity and enclosing transaction, budget, cancellation, provenance/migration and reopening on disk. Historical rollbacks 01/21/44/45 adapted. No live SEC test and no new browser.


## SEC diagnostic — 2026-12-14

Last verify:all: 371 tests / 23 suites / 0 failures, syntax 178 JS files, lint/contracts/build/smoke passed. Suite 47: four tests of reads/counters/filters, 5001 observations and SQLite plan, strict validation, real admin/session/no-store HTTP and demo/reader refusal. Smoke: diagnostic 401 then 200. Swagger Parser: OpenAPI 3.1 valid, 51 paths. No new browser or live SEC test.


## Cross-reference provenance — 2026-12-14

Final verify:all: 374 tests / 23 suites / zero failures, syntax 178 JS/lint/contracts/build/smoke. Suite 41 enriched and HTTP assertions 38. Chromium 158/axe: four width/theme combinations on cross-references populated with fixtures; no problem detected. Evidence docs/verification/crossref-dates-browser.json. This targeted check does not replace the earlier V8 matrix or a human audit.


## Movers reliability — 2026-12-14

Last verify:all: 377 tests / 23 suites / zero failures, syntax 178 JS/lint/contracts/build/smoke. Movers tests 40 and HTTP 42 enriched. Targeted Chromium/axe, four populated combinations, form without country 200 and zero errors/violations/overflow. Evidence docs/verification/movers-provenance-browser.json. Dark contrast defect reproduced then fixed without excluding a rule.


## SEC diagnostic interface — 2026-12-14

Last verify:all 377 tests/23 suites/0 failures. SPA harness 12 enriched with empty/filtered admin diagnostic and browser-like FormData(form) support. Optional check tests/browser/sec-diagnostics.cjs: 5001 fixtures, 4 combinations filled light/dark/mobile/desktop; pagination/windows/error/resume/escaping/focus on light desktop. Evidence docs/verification/sec-diagnostics-ui-browser.json. No live SEC; zero detected axe problems does not replace a human audit.


## Common provenance policy — 2026-12-14

Last verify:all 382 tests/23 suites/0 failures, syntax180 JS/lint/contracts/build/smoke. Suite48: five JS/SQL tests, attestation safeguards, movers, crossref exclusion before LIMIT and new read-only connection. No new browser or live test. The earlier browser evidence keeps its scope and is not recounted.


## Durable SEC queue — 2026-12-14

Last verify:all389tests/23suites/0failures,syntax182JS/lint/contracts/build/smoke. Seven tests49 cover write before network, SIGKILL/resume, atomicity, review after 3failures, cancellation, watchlist/down-up, stale ack and contradictory CIK. Historical rollbacks01/21/44/45/46 adapted, suite43 moved to real in-memory SQLite. No new browser or liveSEC test.


## Administrative review of the SEC queue — 2026-12-14

Lastverify:all395tests/23suites/0failures,syntax184/lint/contracts/build/smoke. Six tests50 cover strictaudit/CAS/watchlist/boundedread/admin/CSRF/413UTF8/networksplit/maskederror. SPA12 harness enriched. Optionalbrowser sec-queue-review.cjs:4combinations without axeviolation/overflow/error, confirmation/keyboard/resume/audit/conflict workflows onlightdesktop. OpenAPI53 validated.


## Retention diagnostic — 2026-12-14

Lastverify:all400tests/23suites/0failures,syntax187JS/lint/contracts/build/smoke. Five tests51 for UTC/timezone/invalids, missing threshold/table, bound and confidentiality, readOnly/hash/schema inspection, real CLI/refusal to delete/database not created. No new browser, purge or live test; OpenAPI unchanged at53 paths.


## Respecting leases on resume — 2026-12-14

Secured scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes the refusals visible. An absent/expired lease allows the recovered classification, with rollback on error. Three tests52 (with two SQLite connections, not two OS processes) and fixture06 corrected to a real expiry. Last verify:all403tests/23suites/0failures,syntax188/lint/contracts/build/smoke. No schema/live/user database modified. No multi-worker/exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock lifecycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Failure of the initial job_runs INSERT: the lease of our owner is released and no handler is started. tests53 adds three tests (invalidity/expiry, registry refused then successful rerun, old owner does not delete successor). verify:all406tests/23suites/0failures,syntax189/lint/contracts/build/smoke. No schema/live/user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database, can leave a lease until expiry; fencing/multi-process not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

tests54/workerfixture: three real cross-process tests4workers/concurrency, SIGKILL/resume, timeout/activehandler. Threeinitial passes then10repetitions(30checks), not added to the total. verify:all409/23/0,syntax190/lint/contracts/build/smoke. Nonewbrowser/live test. docs/SCHEDULER-PROCESS-VERIFICATION.md.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage+TEMP triggers on mutations of existing main tables other than job_locks), owner/generation/expiry/monotonic validity check. The scheduler renews from execution and backoff onward, does not revive an expired lease, refuses retries/success after loss; release conditioned on generation. Migration014 adds an SEC quota shared per database, 150ms authorizations without future credits/reservations; the adapter injects db into the client, unavailable storage closes departures. SIGSTOP/SIGCONT with realexpiry and successor refuses the oldwriter; 4-process quota tested with a controlled clock. Tests54 five scenarios×10repetitions=50/50; tests55 five fence/clock/quota/backoff checks. Finalverify416/23/0,syntax193/lint/contracts/build/smoke. Migration rollbackfixtures reindexed after firstfull5failures. No newpackage/live/userdatabase migrated. Backupbeforemigration014. Limits: only known connections/schema and scopedhandlers are protected; vaultfiles/remoteeffects/SECclientswithoutquotaDb/cross-database/IP remain outside the guarantee, hence single-instanceproduction recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.
