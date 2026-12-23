# Current delivery status and closing conditions

21 December 2026 (OPERATION OVERDRIVE — global audit and repository pass). This document
summarizes the **latest state**, without replacing the history of each slice's reports.
Do not read an old counter as a current result.

## Verified locally

- **2026-12-21**: `npm run verify:all`: **718 tests, 26 suites, 0 failed**;
  syntax, secrets, lint, contracts, coverage (lines ≥ 92%, branches ≥ 80%),
  build and HTTP smoke. `npm audit`: 0 vulnerabilities. Static audit
  `npm run audit:static` (semgrep local rules + reviewed detect-secrets baseline)
  : **0 blocking findings**. Details: `docs/AUDIT-2026-12-21.md`; API catalog:
  `docs/API-CATALOGUE.md`.
- Real application started on the real database (528 companies, no demo
  data): `/health` (honestly `degraded` without egress), pages,
  companies/forecasts/movers/macro APIs respond; 11 routes 200; startup ≈ 2 s
  (versus 22 s before ADR-014), stable on restart.
- Real sources probed on 21/12/2026: `docs/verification/LIVE-PROBE-2026-12-21.md`
  (ECB, Frankfurter, SEC data, GLEIF, GDELT, Eurostat, OECD, AMF operational;
  Stooq/Yahoo throttled from the shared outbound IP).
- **No live API certified from this environment** (egress restricted to
  GitHub/npm/PyPI): the first real collection must be observed on an
  authorized machine (RUNBOOK).
- Company brief: interactive chart (10 years of OHLCV, vendored Lightweight
  Charts), "Alpha158 factors" card from the real study
  `npm run research:alpha158` (515 companies); backtests with Lean statistics
  and a configurable benchmark (`BACKTEST_BENCHMARK_TICKER`).
- CI: SHA-pinned actions (checkout v7.0.1, setup-node v7.2.0),
  `workflow-security` job (actionlint, zizmor, shellcheck, OSV-Scanner), gitleaks
  with an allowlisted config and `HEAD` scope, dependabot active.
- Previous state (14 December): 420 tests, OpenAPI 53 paths, admin browser
  check `docs/verification/sec-queue-review-browser.json`.
- No real financial accuracy is certified by these results.

## Delivered in the latest slices

Bounded/cancellable SEC transport, global budget, persistent priority (010), distinct
transaction/filing/acceptance/retrieval metadata (011), independent observation
history (012), admin diagnostics API and panel, corrected temporal provenance
in cross-references/movers, numeric exclusions and common source
policy. Durable pre-retrieval queue and post-crash resume added by 013.

Startup now respects still-valid job leases; this does not certify
multi-worker deployment. SQLite fencing of handlers, renewal covering retries,
SIGSTOP/SIGCONT with real expiry and shared SEC quota (014) are delivered.
Five OS tests and ten targeted repetitions pass. External/vault effects and
cross-database coordination remain outside the guarantee. See
`docs/SCHEDULER-FENCING-AND-QUOTA.md`.

## Closing conditions still not met

| Area | Real gap | Nature of the next step |
|---|---|---|
| Operational SEC | Network/contact/coverage validation | Authorized real contact and controlled trials, no invented contact |
| Crash recovery | Durable queue before archives/XML delivered (013), SIGKILL verified | Audited admin review delivered; retention and multi-process coordination remain open |
| SEC history | Collection limited to recent filings, no XML archive | Historical pagination, authorized retention and handling of corrections |
| Amendments | 4/A identified but not consolidated | Validated business rules, never an assumed match |
| FR/EU insiders | Official collector absent | Research AMF/other sources and a verifiable contract |
| HATVP | Opt-in catalog tested on fixtures, wealth content not extracted | Activation/retention decision and real check of personal data |
| US political | Human import, no autonomous PDF/OCR collection | Reuse/accessibility terms before collection; no eFD agreement accepted on the user's behalf |
| Markets | Local raw ranking only | Authorized source/universe, corporate actions, freshness and performance |
| Point-in-time | No historical state of knowledge | Bitemporal ledger, independence and validation before cross backtest/scoring |
| Operations | Read-only capacity/age diagnostic delivered | Durations to be validated, no purge adopted; growth history not delivered |
| Audits | No exhaustive external review | Human screen-reader testing, other browsers, load, security and legal |

"All done" would therefore not be an honest description of the project. The external
steps require real access/decisions; the missing design work
remains work, not tests already passed.

## References

- Latest report: `docs/SCHEDULER-FENCING-AND-QUOTA.md`.
- Diagnostics: `docs/SEC-DIAGNOSTICS-UI.md` and `docs/SEC-OBSERVATIONS.md`.
- Calculation limitations: `docs/CROSSREF-PROVENANCE.md`, `docs/MOVERS-RELIABILITY.md`.
- Tracking: `NEXT_ACTIONS.md`, `TASK_BACKLOG.md`, `IMPLEMENTATION_STATUS.md`.

Temporary previews may serve earlier backend versions until
they are restarted. An active port is not proof of freshness
or of live activation. Do not use their fixtures as real market data.
