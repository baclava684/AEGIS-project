# Open source intelligence — AEGIS (operation of December 15–16, 2026)

**Latest report: [research report of 2026-12-23](RESEARCH-REPORT-2026-12-23.md)** (91 repositories, comparisons by domain, what was adopted, what had aged
in this page). The text below describes the operation of December 15–16.

Entry point for the deliverables of the "OPEN-SOURCE CODE INTELLIGENCE" specification. Existing repository documents
are reused rather than duplicated; the table in §6 shows where each requested deliverable is.

## 1. What the repository imposes (starting audit)

- **Actual stack**: Node.js ≥ 22, ES modules, `node:http` server, SQLite `node:sqlite`, SPA with no framework or build
  (`src/web/appHtml.js`, `src/web/appClient.js`), **zero runtime dependencies** (`DEPENDENCIES.md`), ESLint only in
  development, `node:test` tests. No React, no Python in the runtime, no PostgreSQL.
- Consequence: most of the 318 entries of the specification (React/Next, React design systems, Python frameworks,
  distributed databases, orchestrators, Kubernetes…) cannot be integrated **without changing the architecture**. They are
  classified D (metadata verified, code not read) or E (licence), not presented as evaluated in depth.
- Valuable reuse therefore goes through four paths, all used here:
  1. **tools run outside the runtime** (security, browser, accessibility);
  2. **reference implementations** for differential tests (values frozen in fixtures);
  3. **reimplementation of patterns** read in the source code, attributed in the documentation, with no code copied;
  4. **upstream package** only if a product decision justifies it (no runtime addition in this operation).

## 2. Method and limits (honest)

- **Registry**: `docs/oss/registry.json`, produced by `npm run oss:registry` (`scripts/oss-registry-refresh.js`).
  With git only (the GitHub API is closed in the environment): existence, default branch, last commit
  and its date, version tags, licence files read and classified by `scripts/oss-licence.js` (tests 79). Manually
  entered evaluation fields are never overwritten by a refresh. A repository is never "validated once
  and for all": rerun the refresh before any integration.
- **What is not in the registry**: stars, open issues, GitHub security advisories, GitHub release
  cadence (API unavailable). "Maintenance" is read from the date of the last commit and the tags.
- **Code inspection**: 7 repositories read at file and symbol level, 5 tools run on AEGIS, 3 packages
  measured, plus 8 repositories studied on 2026-12-03 (`docs/archive/REPO-EVALUATION-MATRIX.md`). The 264 category D
  entries have **not** been inspected beyond metadata.
- Three parallel inspection agents were launched and then interrupted by the usage limit before any result;
  the inspections were then done directly.
- Typo in the specification: `openbq-org/OpenBB` (no. 1); same HEAD commit as `OpenBB-finance/OpenBB` on 12/15,
  only the official URL is referenced.

## 3. Integrations carried out (all tested)

| Priority | Integration | Open source origin | Mode | Commit |
| --- | --- | --- | --- | --- |
| P0 | Secret scan of the history: **exposed FMP key** (to be revoked), dependency-free `check:secrets` check in `verify:all`, gitleaks CI job with verified binary | gitleaks (MIT) | tool | `b0ce9f7` |
| P0 | Dependency vulnerabilities: 0 (offline OSV database) | osv-scanner (Apache-2.0), npm audit | tool | `b0ce9f7` |
| P0 | Fixes from Semgrep: truncated AES-GCM tag accepted, quadratic Discord parsing (16.7 s), prototype lookup; hardening of the i18n fallback | Semgrep (LGPL), public rules | tool | `b0ce9f7` |
| P1 | Web sessions recorded server-side, device list, targeted and "other devices" revocation; multi-PC Chromium scenario 7/7 | Better Auth (MIT) — pattern | reimplementation | `a766e30` |
| P2 | Form 4: A/D direction, security, deadline, indirect ownership, derivatives, footnotes with annotated fields | edgartools (MIT) — comparison | reimplementation | `d9fb106` |
| P2 | Elected officials: holder (official/spouse/joint spouse/dependent, V7 §5.2) and printed range | market-trackers (MIT), Quantgress (MIT) | reimplementation | `3e5ddeb` |
| P3 | Differential test of metrics (5 identical to 1e-9, 2 documented conventions); HRP gap measured | quantstats (Apache-2.0), PyPortfolioOpt (MIT) | reference | `e3eb4ab` |

No third-party code file was copied into the repository; no runtime dependency added.

## 4. Licence audit (summary)

Families detected across 305 reachable repositories: 247 permissive, 13 weak copyleft (LGPL/MPL/EPL), 8 strong copyleft
(GPL, CC-BY-SA), 13 network copyleft (AGPL), 9 source-available or restricted, 15 not recognized automatically
(per-repository detail: `docs/oss/CATALOGUE.md`). Points of attention for a possible integration:

- **Forbidden for code copying**: AGPL (Grafana, Loki, Tempo, k6, MinIO, Zitadel, Renovate, Unleash, Netdata,
  AppFlowy, PyMuPDF, signalbot…), GPL, Commons Clause (vectorbt), SSPL (Redis — tri-licence to re-read), BUSL
  (Terraform, Outline; Meilisearch components), Elastic-2.0 (Airbyte), FSL (Sentry), Sustainable Use (n8n),
  commercial licence (Highcharts), own "standard" licence (GSAP).
- **Usable as separate tools** (not distributed with AEGIS): Semgrep (LGPL engine; rules under their own
  licence, to re-read before automation), axe-core (MPL-2.0), k6 (AGPL) run externally.
- **Not recognized automatically, to re-read by hand before any use**: PostgreSQL, SQLite (public domain),
  CockroachDB, Dragonfly, Redpanda, tldraw, Liveblocks, date-fns, FormatJS, Replicache (no root licence
  file), GlitchTip, mplfinance, GraphQL spec (OWFa), ECMA-402.
- No legal question is settled here: any reuse outside a permissive licence goes through a review.

## 5. Ranked recommendations (next integrations)

1. **fast-check** (MIT, devDependency): property-based tests of the parsers (Form 4, ranges, Discord), of
   dividend consolidation and statistics. To be justified in `DEPENDENCIES.md`.
2. **Provider layer**: normalized models per data type validated at the boundary (OpenBB `Fetcher` /
   standard models pattern), with confidence by extraction method (market-trackers `provenance.ts` pattern).
3. **Metric consistency**: decide (ADR) on a single definition of Sharpe/Sortino across discovery, backtest and
   simulation (`docs/oss/QUANT-REFERENCE-COMPARISON.md`).
4. **Charts**: lightweight-charts or uPlot only if a product need (candlesticks, very long series)
   appears — a decision of taste and budget.
5. **Rejected for the current architecture**: CRDT (Yjs, Automerge), event buses (Kafka, NATS), distributed
   databases, orchestrators (Kestra, Dagster, Airflow, Temporal), external identity (Keycloak, Zitadel) — no
   measured need for a single-instance self-hosted service; to re-evaluate if the deployment changes.

## 6. Mapping to the requested deliverables

| Requested deliverable | Location |
| --- | --- |
| OPEN_SOURCE_DISCOVERY, OPEN_SOURCE_REPOSITORY_CATALOG, REPOSITORY_COMPARISON_MATRIX | `docs/oss/CATALOGUE.md` (+ `docs/archive/REPO-EVALUATION-MATRIX.md`, `docs/archive/RESEARCH-SIX-REPOS.md`) |
| REPOSITORY_TECHNICAL_AUDIT, REPOSITORY_SOURCE_CODE_MAP | `docs/oss/CATALOGUE.md` §"Manual decisions" (paths and symbols); `docs/INSIDER.md`, `docs/POLITICAL-DISCLOSURES.md`, `docs/oss/QUANT-REFERENCE-COMPARISON.md` |
| REPOSITORY_COMPATIBILITY_MATRIX | §1 above + "Reason" column of the catalogue |
| REPOSITORY_LICENCE_AUDIT | §4 above + `docs/LICENSE-ANALYSIS.md` |
| THIRD_PARTY_ATTRIBUTIONS | `THIRD_PARTY_NOTICES.md` (ported code); patterns and references consulted: §3 above |
| CODE_REUSE_ARCHITECTURE, INTEGRATION_ARCHITECTURE | §1 and §3 above; `ARCHITECTURE.md` |
| DATA_PROVIDER_ARCHITECTURE | `docs/PROVIDER-REGISTRY.md` (SEC EDGAR, AMF/Info-financière, Alpha Vantage, Finnhub, Twelve Data and others), `docs/DATA-INTEGRATIONS.md` |
| AI_AGENT_ARCHITECTURE | `docs/ASSISTANT.md`, `MCP.md` |
| QUANT_RESEARCH_ARCHITECTURE | `docs/QUANTITATIVE-RESEARCH.md`, `docs/DISCOVERY-PLATFORM.md`, `docs/oss/QUANT-REFERENCE-COMPARISON.md` |
| SECURITY_ARCHITECTURE | `SECURITY.md`, `docs/SECURITY-OPERATIONS.md`, `docs/oss/SECURITY-SCAN.md`, `docs/PERMISSIONS.md` |
| INTEGRATION_BACKLOG, NEXT_ACTIONS | §5 above, `docs/ROADMAP.md` |
| INTEGRATION_LOG, EXECUTION_LOG | §3 above, `docs/archive/EXECUTION_LOG.md` |
| DEPENDENCY_CHANGELOG | `DEPENDENCIES.md` (no runtime dependency added; out-of-repository tools listed) |
| TESTING_REPORT, PERFORMANCE_REPORT | `docs/archive/REPORT-2026-12-15.md`, `docs/verification/multi-pc-2026-12-15.json`, `docs/experiments/` |
| REMAINING_TECHNICAL_DEBT, IMPLEMENTATION_STATUS, TASK_BACKLOG | `docs/STATUS.md`, `docs/ROADMAP.md` |
