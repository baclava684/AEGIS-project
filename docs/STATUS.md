# Current state

The only document that says where AEGIS stands. What comes next is in the [roadmap](ROADMAP.md); older reports are in the [archive](archive/README.md).

It contains no number of tests, pages or endpoints: they change with every merge. To know the state of the code you have, run:

| Question | Command |
|---|---|
| Is this version sound? | `npm run verify:all` |
| Is my installation ready (configuration, database, prices, backups)? | `npm run ops:check`, or `npm run ops:check -- --online` to probe the sources |
| Which sources answer? | `GET /health`, or Admin › Providers |
| Do the main journeys work in a browser? | `npm run check:browser` |
| Do the free official sources still answer what AEGIS expects? | `npm run check:sources`; every Wednesday in GitHub Actions (workflow "Sources") |

## What works

| Area | State | Read |
|---|---|---|
| Terminal, command center, presentation page, English and French | Working | [How AEGIS works](HOW-IT-WORKS.md) |
| Forecasts P10, P50, P90 with reasons and invalidation | Working. The direction is **not** validated (TD-001) | [Algorithm](ALGORITHM.md) |
| Decisions: twelve modules, six conclusions | Working. Too few resolved decisions to measure them | [ADR-020](adr/020-aegis-decision-risque-simulation.md) |
| Risk engine, stress tests, emergency stop | Working, independent of the models. The volatility and the loss shown are right on average, late in a shock (TD-019) | [Runbook](../RUNBOOK.md), [risk forecasts](research/RISK-FORECASTS-2026-12-23.md) |
| Simulated portfolio | Working, with fees, slippage and purchase taxes. No real order exists | [Purchase taxes](PURCHASE-TAXES.md) |
| Validation study and model registry | Working. Every strategy tested so far is rejected | [Study](research/AEGIS-VALIDATION-2026-12.md) |
| Research laboratory | Working, experimental, and strict: most experiments keep nothing. It never changes production | [Discovery platform](DISCOVERY-PLATFORM.md) |
| Prices, dividends, macro, regulated news, identifiers | Working on free official or public sources | [Provider matrix](DATA_PROVIDER_MATRIX.md) |
| Obsidian vault, Discord, REST API, CLI, MCP | Working. Discord needs your own authorization | [MCP](../MCP.md), [CLI](CLI.md) |
| Background service (systemd, launchd, Task Scheduler) | Start, crash and freeze are tested. The installation on a real session is not, nor a run of several weeks | [Background services](local-ai-infrastructure/BACKGROUND_SERVICES.md) |
| Search index and local AI | Off by default. Tested with a simulated model server; **no real model has been run yet**, so neither the quality nor the speed of the answers is known | [Architecture](local-ai-infrastructure/ARCHITECTURE.md) |
| Desktop application and its updates | Windows and Linux. On macOS it is built and driven every week, on Apple processors, and to be built by its user: no package is published. No installer is signed by a publisher | [Desktop](DESKTOP.md) |

## What is partial

| Area | What is missing |
|---|---|
| Fundamentals module | Annual figures only, for the companies that file their report in France (official archive, ADR-054), or elsewhere in Europe when filings.xbrl.org answers |
| Sentiment module | The sample of articles is often too small to conclude |
| US insiders (SEC Form 4) | Needs `SEC_CONTACT_EMAIL`. Recent filings only; amendments (4/A) are identified but not merged |
| French insiders (AMF, BDIF) | A catalogue of the declarations with their official document, when the site of the AMF answers. The amounts are in the document and are not read. No collector for the rest of Europe |
| Public officials (France, HATVP) | Catalogue only, off by default. Declared assets are not read |
| US political disclosures | Manual import by an administrator. No automatic collection |
| Market movers | Ranks the prices of the local database, not a whole market |
| Cross-references | Shows events close in time. It proves neither a link nor an independence of sources |
| Second price source | Stooq now answers with an anti-bot page. A cross-check needs a provider key |

## Known limits

The numbers `TD-…` are cited by the code: never reuse one.

### Forecasts and research

| ID | Limit | It is closed when |
|---|---|---|
| TD-001 | The direction of the forecasts does not beat chance: 50.3% balanced accuracy at 30 days, interval [49.8, 50.9]. Buy and sell calls are withdrawn ([ADR-019](adr/019-retrait-appel-directionnel.md)). A low volatility goes with more frequent rises, too little to be used ([tested](research/VOLATILITY-DIRECTION-2026-12-26.md)) | A new report shows an interval above 50% on data without look-ahead |
| TD-003 | Recalibrating the ranges does not improve the synthetic benchmark. The defaults are unchanged | A setting wins out of sample on two generators |
| TD-004 | Every study uses companies still listed today: absolute returns are overstated | A universe with the delisted companies |
| TD-005 | The first real benchmark covers a single rising market (2013-2018). The [direction report](research/DIRECTION-REPORT-2026-12-21.md) covers ten years, with the bias of TD-004 | Licensed data over a falling market |
| TD-006 | Too few independent periods at 90 and 180 days: no significant difference does not mean no difference | At least 20 independent blocks at 90 days |
| TD-007 | The coverage of the ranges varies a lot from one period to the next, mostly when volatility changes suddenly | Between 60% and 90% in each period |
| TD-008 | The advantage of the allocation over simple rules is not demonstrated. The "Test" button of the Strategies page (Robustness) measures it | Intervals that do not overlap, or the criterion is abandoned |
| TD-009 | The risk-parity allocation lowers the largest risk contribution but spreads the others more | Accepted, to watch |
| TD-010 | The earnings trend needs three publications per company; most have fewer | Three attested periods per company |
| TD-012 | The current forecast beats the old rule on one generator only | A significant advantage on two |
| TD-013 | The event simulator has no order book, latency, margin or currency. It serves research and the validation study | A dedicated validation before any other use |
| TD-014 | The append-only forecast ledger (`forecastTracker.js`) is tested but not fed by production | A decision, on evidence |
| TD-019 | The volatility and the VaR of the Risk page follow the past year: in the month of a shock, the realised volatility was about twice the predicted one ([measured](research/RISK-FORECASTS-2026-12-23.md) on 2013-2018) | A formula with a significant advantage out of sample |
| TD-020 | Until 50 replays are available, the band of a forecast has no learned correction, and two choices of the formula show: 90 calendar days count as 90 sessions of a year of 252, and the median is placed half the variance below the price of the day. On prices of 2013-2018: a band of 36.6% that holds 88.7% of the prices, against 30.7% and 82.7% with both corrected (target: 80%). Once the correction applies, the difference disappears (loss of 2.84% against 2.85%) | Low priority: the first collection now replays the followed stocks before the first forecast (856 replays in 1.5 s for the default list), so it only concerns a list whose stocks have no history of their own. An ADR, since it changes a forecast |
| TD-021 | The accounts of companies weigh a quarter of a decision, by choice: that weight has never been tested out of sample, and the French reports that exist cannot tell ([measured](research/ACCOUNTS-POWER-2026-12-26.md)) | A study on enough companies or years to see an effect of 0.03 |

### Data

| ID | Limit | It is closed when |
|---|---|---|
| TD-002 | A close is attested by the source that gave it. With `QUOTE_FETCH_MODE=consensus` two providers must agree, which needs a key | The reliability of the main source is measured against another |
| TD-018 | The calendar covers Paris, Amsterdam, Xetra, Milan, London and New York (`src/engine/exchangeCalendar.js`). Elsewhere, Switzerland included, only weekends are known, and an exceptional closure must be added by hand | Accepted |
| TD-A2 | The sources that need no key are called for real every week, except the SEC, which asks for a contact address. The providers with a key are not. Real answers are replayed for Eurostat, the OECD, the ECB, Frankfurter, GLEIF, OpenFIGI, the French regulated information and the reports of European companies (`tests/fixtures/live/`, recorded by `node scripts/record-sources.js`) | Until then, `npm run ops:check -- --online` with your own keys |

There is no complete point-in-time history: the database knows when a row was stored, not everything that was known on a past day.

### Structure and operations

| ID | Limit | It is closed when |
|---|---|---|
| TD-016 | No runtime dependency: the formulas are written here, so the tests carry the whole responsibility | Accepted |
| TD-017 | The vault keeps the history; only the `HUMAN` blocks are a source of truth | Accepted |
| TD-A3 | shellcheck, actionlint and gitleaks run in CI, not in `verify:all` | Accepted |

- One server, one scheduler and one writer. Leases and write fences protect the database, not effects outside it.
- The database is not encrypted on the disk.
- Nothing is deleted automatically, except old backups. `npm run db:retention-report` only measures.
- No outside audit was made: neither security, nor legal, nor accessibility with a real screen reader. The browser checks run in Chromium for every change, and every week in Firefox and in WebKit, the engine of Safari.

Closed: TD-015 (the repository has an MIT licence), TD-A1 (every link to another site goes through `externalLink()`), TD-A4 (the features of a small universe are ranked by their measure, [ADR-052](adr/052-small-universe-features.md)).
