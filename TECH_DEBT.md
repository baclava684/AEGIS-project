# Technical Debt — AEGIS

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Source**: `docs/LIMITATIONS-ROADMAP.md`, `docs/SESSION-NOTES.md`, code inspection

---

## 1. Critical Debt (P0)

### TD-001: Composite Score Never Validated (L13)
- **Severity**: High
- **Description**: Directional accuracy of P50 is 46.5%/47.1%/45.3% at 30/90/180 days — below chance. Composite score has never been validated because timestamped fundamental and news data are absent from repo.
- **Impact**: The bench measures **distribution** (coverage, interval score), not **direction**. The score tilt has no demonstrated predictive value (L15).
- **Mitigation**: ADR-013 neutralized sector layer. Insider/political data (V7) could provide the missing timestamped signals.
- **Exit criteria**: Directional rate > 50% with block CI excluding 50%, on timestamped data without leakage.
- **Measurement on 2026-12-21** (`docs/DIRECTION-REPORT-2026-12-21.md`): 528 Paris-listed stocks, 10 years, point-in-time. Balanced accuracy of the production model 50.3% [49.8; 50.9] (30 d), 50.2% [49.4; 51.0] (90 d), 50.0% [48.8; 51.2] (180 d): **does not beat chance**, nor the best constant rule. Exit criterion not met.
- **ADR-019 decision**: `acheter`/`vendre` (buy/sell) calls withdrawn (→ `surveiller`, i.e. monitor, reason recorded) until `DIRECTIONAL_SIGNAL_VALIDATED` is justified by a new report. The *validation* debt remains open; the *credibility* debt (displaying an unvalidated call) is settled.

### TD-002: No Close Attestation from Live Connectors
- **Severity**: High
- **Description**: Live adapters (Stooq, Yahoo) do not produce close attestation. Import accepts operator/provider proof but rejects invalid/future. Manual API/MCP price has no attestation.
- **Impact**: Automatic resolution requires attested close ≥1 hour after normal local close. Without attestation, forecasts remain pending.
- **Mitigation**: Explicitly documented; manual resolution preserved but excluded from calibration.
- **Exit criteria**: Licensed data provider with attestation, or operator-provided proof workflow.
- **Current state (2026-12-21): the statement above is outdated**: a single-source automatic attestation exists (`attestClose`, ≥ 1 h after the close); all 1,211,266 real prices in the database are attested this way. Its limit is that it is declarative: it attested 444 phantom bars from 2019-12-25 (now filtered by the calendar, TD-018).
- **Fixed**: in `QUOTE_FETCH_MODE=consensus` mode, the cross-checked close was stored **without** attestation (unusable for resolutions and backtests). It is now attested only if ≥ 2 **distinct** providers agree (`attestConsensusClose`, providers and gap named); a disputed close remains unattested.
- **Operational finding**: Stooq (`quotes_primary` source and history fallback) now answers with an anti-bot page (JavaScript proof of work). The connector fails cleanly and falls back to Yahoo, but there is no longer a second free source: a real cross-check requires a provider key (Tiingo, EODHD, FMP… already supported). Bypassing the protection is not considered.
- **Remaining**: no empirical measurement of single-source reliability against an independent source could be made here (no second source reachable); to do as soon as a provider key is configured.

---

## 2. High Debt (P1)

### TD-003: Walk-Forward Calibration Degrades Bench (L1)
- **Severity**: High
- **Description**: All 11 tested configurations degrade interval score vs non-calibrated (best: 56.73 vs 56.38 on old DGP; 78.32 vs 65.79 on corrected DGP).
- **Impact**: `CAL_*` defaults unchanged; no calibration improvement claimed.
- **Mitigation**: Documented as defect; calibration remains retrospective only.
- **Exit criteria**: Configuration wins interval score vs non-calibrated on ≥2 DGPs, with OOS.

### TD-004: Survivorship Bias in Real Dataset (L10)
- **Severity**: High
- **Description**: `all_stocks_5yr.csv` contains only S&P 500 constituents present end-2018.
- **Impact**: Real results (`BENCHMARKS.md` §7.2) are optimistic and not generalizable.
- **Mitigation**: Documented; need universe without survivorship for conclusion.
- **Exit criteria**: Real universe without survivorship bias, or demonstration that v2/old ranking is invariant to delisted stocks removal.

### TD-005: Single Real Window, No Bear Market (L11)
- **Severity**: High
- **Description**: 2013-02-08 → 2018-02-07: single bull cycle.
- **Impact**: No proof of crisis robustness; synthetic DGPs (regimes, GARCH, jumps) are not markets.
- **Mitigation**: Documented; need licensed data covering 2007-2009 or 2020.
- **Exit criteria**: Real period covering at least one bear market with licensed data.

### TD-006: Insufficient Statistical Power at 90/180d (L12)
- **Severity**: High
- **Description**: 11 and 5 independent blocks; p(block) 0.146 and 0.455.
- **Impact**: Non-significant gap **does not demonstrate** absence of gap; need longer history or horizon grouping.
- **Mitigation**: Documented; 30d gap (p 0.001) is only independent proof.
- **Exit criteria**: p(block) < 0.05 on ≥20 independent blocks at 90d.

---

## 3. Medium Debt (P2)

### TD-007: Temporal Heterogeneity of Coverage (L8)
- **Severity**: Medium
- **Description**: Walk-forward 5 windows: 50.0/56.5/85.3/39.4/92.8% — consistency 40%.
- **Impact**: Half-gap (8.8 pts) masked much stronger oscillations; none of 3 models exceeds 2/5 windows above 70%.
- **Mitigation**: Documented.
- **Exit criteria**: Coverage in each walk-forward window between 60% and 90% (consistency ≥80%) on ≥2 DGPs.

### TD-008: Sharpe Gap Not Established vs Simple Rules (L9)
- **Severity**: Medium
- **Description**: Bootstrap 95% CIs overlap: v2 [-0.157; 0.974], inv-vol [-0.200; 0.841], ERC [-0.215; 0.877].
- **Impact**: On 41 windows, HRP Sharpe advantage vs free rules not distinguishable from noise.
- **Mitigation**: Documented.
- **Exit criteria**: Bootstrap CIs non-overlapping, or documented abandonment of Sharpe criterion for (RC dispersion, turnover) pair.
- **Tool delivered (2026-12-21)**: `src/engine/backtestSweep.js`, `GET /api/v1/strategies/{slug}/sweep`, the “Sweep” button on the Strategies page. Rebalancing × cost grid, paired Sharpe gap by block bootstrap (more powerful than comparing separate CIs) against buy-and-hold and 1/N, deflated Sharpe and PBO. Measured on 5 large Paris-listed stocks (2021–2026, 1,281 trading sessions): no configuration is distinguishable from buy-and-hold or 1/N; 1/N shows a Sharpe 0.15 higher but not distinguishable (CI [−0.38; +0.07]). The debt remains open for the engine's strategies: the tool now makes it possible to decide strategy by strategy.

### TD-009: Risk Contribution Dispersion Higher with HRP (L3)
- **Severity**: Medium
- **Description**: 6.98 (EW) → 9.42 (HRP constrained), +34.9%, while RC max and volatility decrease.
- **Impact**: No single indicator suffices; to monitor.
- **Mitigation**: Documented.
- **Exit criteria**: RC dispersion ≤ EW, or documented justification.

### TD-010: Single Publication per Ticker in Seed (L5)
- **Severity**: Medium
- **Description**: `fundamentalTrend.applicable === false` asserted in tests/03.
- **Impact**: Fundamental trend remains inconclusive until `earnings` history actually fed (≥3 periods).
- **Mitigation**: Documented; need ≥3 attested real earnings periods per ticker.
- **Exit criteria**: ≥3 attested `earnings` periods per ticker in DB.

### TD-011: Production Scorecard Without MAE/RMSE/Stability (L6)
- **Severity**: Medium
- **Description**: `learning.js` unchanged; bench measures these metrics first.
- **Impact**: Extension to validate separately (rule: no production modification without experimental validation).
- **Mitigation**: Documented.
- **Exit criteria**: Extended scorecard, 3 test suites updated, `verify:all` green.

### TD-012: v2 Advantage DGP-Specific (L14)
- **Severity**: Medium
- **Description**: v2 beats old rule 10/12 seeds under regimes, 3/12 under GARCH, 5/12 under jumps; never significant.
- **Impact**: Do not present v2 as superior in absolute; real 30d gap (p 0.001) is only independent proof.
- **Mitigation**: Documented.
- **Exit criteria**: Significant v2 advantage (p(block) < 0.05) on ≥2 DGP families.

---

## 4. Low Debt (P3)

### TD-013: Event Simulator Simplified and Not Integrated (L16)
- **Severity**: Low
- **Description**: No order book, latency, margin, FX, tax; adjusted prices required upstream.
- **Impact**: Results are research diagnostics; no production integration nor profitability claim.
- **Mitigation**: Documented; `simulation/` is isolated research module.
- **Exit criteria**: Dedicated validation before pipeline integration.

### TD-014: Forecast Registry Not Fed by Production (L17)
- **Severity**: Low
- **Description**: `forecastTracker.js` autonomous and tested, but no real forecasts registered yet.
- **Impact**: Utility of tracking remains to demonstrate on real expired forecasts, without modifying production model.
- **Mitigation**: Documented.
- **Exit criteria**: Registry fed with real expired forecasts; integration decision on evidence.

### TD-015: No Root LICENSE (L7) — resolved (2026-12-15)
- **Severity**: Low (legal)
- **Description**: Repository had no project-wide license. `THIRD_PARTY_NOTICES.md` covered only listed components.
- **Resolution**: `LICENSE` (MIT, copyright 2026 baclava684) added at the root; `package.json` declares `"license": "MIT"`; README and `docs/LICENSE-ANALYSIS.md` updated; third-party notices (Vibe-Trading MIT, statsmodels BSD-3) remain in `THIRD_PARTY_NOTICES.md`. Guard test: `tests/78-repo-hygiene.test.js`.

---

## 5. Structural Debt

### TD-016: Zero-Dependency Maintenance Burden
- **Severity**: Medium
- **Description**: All statistics, calibration, HRP hand-written — maximum maintenance power, but no "battle-tested library" behind each formula.
- **Impact**: Tests (330) carry this responsibility.
- **Mitigation**: Comprehensive test suite; benchmarks reproduce documented numbers exactly.
- **Exit criteria**: N/A — architectural choice, not debt to eliminate.

### TD-017: Obsidian as Knowledge Base
- **Severity**: Low
- **Description**: Vault is source of *historization*, not source of *truth*; `HUMAN` blocks are only truly reliable part, rest is reconstruction.
- **Impact**: Documented in AGENTS.md §3.
- **Mitigation**: HUMAN blocks sacred; AUTO blocks rewritten.
- **Exit criteria**: N/A — architectural choice.

### TD-018: No Holiday Calendar
- **Severity**: Medium
- **Description**: Weekend reports to Monday, but no full holiday/short session calendar.
- **Impact**: Expired holiday maturity generally pending; proof and calendar require human review.
- **Mitigation**: Documented.
- **Exit criteria**: Full exchange holiday calendar integration.
- **Resolved for tracked exchanges (2026-12-21)**: `src/engine/exchangeCalendar.js` (Euronext Paris/Amsterdam, Xetra, Borsa Italiana, LSE; Easter computed, British substitute holidays, listed exceptional closures, shortened sessions on 24 and 31 December). Wired into `expectedClosingDate` (maturity on a holiday → next session), `hasVerifiedClose` (shortened close, no attestation on a holiday) and history ingestion (phantom bars discarded). Verified against 10 years of Paris sessions in the database (no gap, except the 444 Yahoo phantom bars of 2019-12-25, now filtered; purge: `npm run db:purge-holiday-bars`). Remaining: future exceptional closures must be added by hand; unlisted exchanges (US, Switzerland…) keep only the weekend roll-forward.
- **Corrected against an independent reference (2026-12-23)**: a comparison with `exchange_calendars` 4.13.4 over 2005-2027 found 14 Xetra closures that AEGIS treated as sessions (Whit Monday 2007 and 2015-2021, 3 October 2014-2021 on weekdays, 31 October 2017) and 32 unknown shortened sessions (last session of the year on Xetra, Friday before a weekend 24 or 31 December in London). All five exchanges now match the reference exactly (tests 160). Databases with German history: run `npm run db:purge-holiday-bars` (read-only by default) to list copied bars on these dates.
- **New York added (2026-12-23)**: NYSE and Nasdaq share one calendar, `US`, used for tickers without a suffix (`AAPL`, `BRK-B`). It matches `exchange_calendars` over 2005-2027 (tests 160) and the list published by the NYSE for 2026-2028 (tests 165). American closes are now attested one hour after 16:00 in New York (13:00 on shortened sessions), so forecasts on American shares are resolved and calibrated like the others. The 18:45 collection runs while New York is open: a close is attested the next evening. The first collection after the update reads ten years again for each American share, because only attested closes feed the model. Databases with American history: `npm run db:purge-holiday-bars` lists copied bars (read-only by default). Remaining: Switzerland and other exchanges keep only the weekend roll-forward.

---

## 6. Debt Summary

| Severity | Count | IDs |
|---|---|---|
| Critical (P0) | 2 | TD-001, TD-002 |
| High (P1) | 4 | TD-003, TD-004, TD-005, TD-006 |
| Medium (P2) | 6 | TD-007, TD-008, TD-009, TD-010, TD-011, TD-012 |
| Low (P3) | 3 | TD-013, TD-014, TD-015 |
| Structural | 3 | TD-016, TD-017, TD-018 |
| **Total** | **18** | |

---

## 7. Debt Reduction Strategy

**V8 Mission**: The missing V7 features (insider, political, movers) can directly address TD-001 (composite score validation) by providing timestamped signals. The debt is not in the architecture — it is in the **data**.

**Priority order**:
1. **TD-001** (score validation) — Addressed by insider/political data integration
2. **TD-010** (earnings history) — Addressed by FMP earnings connector (already in `.env.example`)
3. **TD-002** (attestation) — Requires licensed provider decision (user)
4. **TD-004/005/006** (real data limitations) — Requires licensed historical data (user)

All other debt is **documented and accepted** — the project explicitly chose honesty over false demonstration.

---

*Tech debt report completed 2026-12-14.*


## Update — 2026-12-14, slice 5.1

Insider debt: no 4/A consolidation, no historical catch-up, limited XML extraction, no raw XML, exact EDGAR time absent, no global budget or scheduler cancellation, UI pagination and visual audit to be completed.


## Debt after V8 integration

Resolved in this slice: blocking splash screen, table scrolling not keyboard-accessible, button contrast without a variant, insider idempotence with NULL, obsolete migration/job/MCP counters and ambiguous inline YAML descriptions.

Debt added or accepted: limited SEC XML extraction; amendments/history and precise times incomplete; HATVP catalogue metadata only; manual US imports without OCR; no global screener; descriptive cross-referencing without a bitemporal registry or independence validation. Browser tests mainly cover empty states; no human screen-reader test. The laboratory page keeps a technical JSON view to inspect the protocol and candidates, not an advanced visual editor.
See `TASK_BACKLOG.md` for open work, stated without euphemism.


## SEC continuation — 2026-12-14

Correction to the previous finding: global budget/cancellation, read bound, isolated contacts/cache and rotation are now implemented and tested (suite 43). Still open: persistent checkpoint, multi-process quota, exact history/amendments/acceptance, and live validation. Timers do not preempt synchronous parsing.


## Persistent SEC resumption — 2026-12-14

Resolved: the SEC cursor was lost on restart. The priority is now persisted in SQLite (010), verified by a read from a second process and a new adapter. Still open: per-filing checkpoint, 4/A consolidation, history, exact time and multi-process coordination. The last writer wins if several direct adapters bypass the job lock.


## SEC metadata — 2026-12-14

Resolved: loss of the 4/A type and of acceptance/retrieval times on newly extracted rows. Still open: independent per-accession registry, forms without transaction, versioning of metadata corrected at source, and amendment consolidation. Values already known are not silently overwritten; there is currently no conflict log.


## SEC registry — 2026-12-14

Resolved: loss of any trace of filings without a transaction and of identifiable failures after the job has run. New append-only application registry 012. Still open: durable write before the request and recovery after a crash, retention/capacity, raw XML, full history and consolidation rules. A direct call to the adapter must pass its observations to storage; no implicit network persistence.


## SEC diagnostic — 2026-12-14

Resolved: the need to open SQLite to inspect registry states. A bounded diagnostic API is available; the graphical UI remains open. A multi-request traversal without a bounded `before_id` is not a snapshot: offsets in the first window can shift with new insertions. Counters only cover the window, and cursors are not durable SEC identifiers.


## Provenance of cross-referencing — 2026-12-14

Resolved: temporal provenance lost in crossref, and the demo source consuming the `LIMIT` quota. News retrieval dates remain unknown: no imputation from `created`. Still open: a complete point-in-time registry; `as_of` is not a historical state of knowledge.


## Movers reliability — 2026-12-14

Resolved: false collection coming from `updated`, infinite variation and ambiguous attestations in movers. Still open: SQL ranking of the entire local universe before output pagination, corporate actions, freshness and the full calendar. Exclusive counters do not count sources already excluded in SQL.


## SEC diagnostic interface — 2026-12-14

Resolved: the diagnostic was only accessible via API/SQLite. An admin panel has been delivered with honest errors and navigation. The windows remain successive reads, not snapshots; this limit is visible. The pre-request journal, retention and live validation are not handled by this UI.


## Shared provenance policy — 2026-12-14

Resolved: JS/SQL divergence in the demo and unverified markers. Still open: authenticity of wrongly labelled provenance, provider/licence validation, retention policy and a durable journal. The UDF source is called for candidate rows: no large-universe benchmark claimed.


## Durable SEC queue — 2026-12-14

Resolved: known filing work existed only in memory before XML retrieval. Queue 013 resumes after SIGKILL; atomic acknowledgement conditioned on the attempt and on stored rows. Still open: UI/human resumption of `needs_review` items, retention, correction of queue metadata, multi-process leases and crash before the discovery commit. No network exactly-once promise.


## Administrative review of the SEC queue — 2026-12-14

Resolved: SQL-only maintenance of `needs_review` items. UI/API review with CAS and atomic audit delivered; retention, leases and the financial-correction log remain open. The JSON reader was corrected to bytes and assembled decoding; no universal timeout or anti-DoS claimed. Other existing best-effort audits are not made strict by this slice.


## Retention diagnostic — 2026-12-14

Resolved: lack of safe technical visibility into allocation/freelist and sampled age of the registry/queue. Still open: approved durations, growth, target capacity and any reviewed/backed-up purge. The report does not predict the bytes actually reclaimable and does not scan the full history.


## Lease handling on recovery — 2026-12-14

Scheduler recovery is secured: `recoverInterruptedJobs` decides under `BEGIN IMMEDIATE` and no longer removes a future or unreadable lease; `deferred_count` makes refusals visible. A missing or expired lease allows the `recovered` classification, with rollback on error. Three tests added, 52 in total (two of them use two SQLite connections, not two OS processes), and fixture 06 corrected to a real expiry. Last `verify:all`: 403 tests / 23 suites / 0 failures; syntax check 188 / lint / contracts / build / smoke. No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new recovery after expiry if the scheduler is disabled. Report: `docs/SCHEDULER-RECOVERY-SAFETY.md`.


## Scheduler lock cycle — 2026-12-14

Lock acquisition is now aligned with recovery: an unreadable expiry is blocked, not treated as an abandonment. Failure of the initial `job_runs` INSERT releases the lease held by our owner, and no handler starts. Test count now 53, with three tests added (invalid/expired lease, registry refused then successful retry, a former owner does not delete its successor). `verify:all`: 406 tests / 23 suites / 0 failures; syntax check 189 / lint / contracts / build / smoke. No schema, live or user database changed. Report `docs/SCHEDULER-RECOVERY-SAFETY.md` completed. A crash between acquisition and the registry, or an unavailable database, can leave a lease in place until it expires; fencing and multi-process behaviour are not certified; single-instance deployment recommended.


## Cross-OS-process verification — 2026-12-14

Resolved: no basic multi-process OS tests for the scheduler. Still open: long real expiry, suspensions/clock/fencing, mutation idempotence of effects, and multi-process quotas. Do not confuse a real SIGKILL plus simulated expiry with a machine failure or exactly-once.


## SEC fencing and shared quota — 2026-12-14

Delivered: `writeFence.js` (AsyncLocalStorage + TEMP triggers on mutations of the existing main tables, excluding `job_locks`), with owner, generation, expiry and monotonic validity checks. The scheduler renews on execution and backoff, does not revive an expired lease, and refuses retries or successes after a loss; release is conditioned on the generation. Migration 014 adds a shared SEC quota per database: 150 ms authorisations without credits or future reservations; the adapter injects the db into the client, and unavailable storage closes departures. SIGSTOP/SIGCONT with a real expiry and a successor: the successor refuses the old writer; quota across 4 processes tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55: five fence/clock/quota/backoff checks. Final `verify`: 416 / 23 / 0, syntax check 193 / lint / contracts / build / smoke. Migration rollback fixtures reindexed after the first full run's 5 failures. No new package; no live or user database migrated. Backup before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without DB quota, cross-database and IP quotas remain outside the guarantee, so single-instance production deployment is recommended. See `docs/SCHEDULER-FENCING-AND-QUOTA.md`.

---

## 6. Debt opened by the 2026-12-21 audit

### TD-A1: Admin `link()` without protocol check (P2)
- **Description**: `mountProviders()` escapes the URL but would accept a
  `javascript:` URL if a URL became configurable (today: internal config only).
- **Fix**: reuse the validation of `intelligenceSource()`
  (`https?` and no credentials) in `link()`.
- **Exit**: XSS regression test on Admin › Providers.

### TD-A2: no live provider certified by the test chain (P1)
- **Description**: CI has no market egress; a connector can break without a
  test failure. The 2026-12-21 audit could not reach a single financial API.
- **Mitigation**: `npm run ops:check` and `/health` on an authorised machine,
  after every version upgrade.
- **Exit**: manual job documented in RUNBOOK, or a synthetic connector replaying
  captured responses.

### TD-A4: laboratory, features of a single security ranked by name (P2)
- **Description**: with only one security, `univariateFeatureTest` measures one correlation for the whole period, then `neweyWestTest` refuses it (fewer than 4
  values). Every feature gets an empty score, and `selectFromFeatureTests` falls back to the alphabetical order.
- **Impact**: `npm run discover` on one security keeps the first uncorrelated names, not the most useful ones. Two securities or more are not concerned,
  as long as the cross-section has at least `minCrossSection` members (4 by default): below, the ranking is alphabetical too.
- **Exit criteria**: rank by the measured correlation, or refuse a universe that is too small. It changes research results: to decide with an ADR.

### TD-A3: audit binaries not replayable outside CI (P3)
- **Description**: shellcheck, local gitleaks, actionlint/zizmor cannot be
  downloaded from environments with restricted egress.
- **Mitigation**: CI covers gitleaks (pinned official binary); local
  reproduction is possible through an unofficial npm mirror of the same
  version (reproduction use only, no trust; actual run during the 2026-12-21
  audit). shellcheck/actionlint remain to be documented.
