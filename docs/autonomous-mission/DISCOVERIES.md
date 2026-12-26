# Discoveries

| Finding | Evidence | Outcome |
|---|---|---|
| A correlation that cannot be measured was ignored | `marketFacts.js` dropped `null`, `engine.js` skipped the check | PR 83 |
| A pending purchase was not compared for the correlation limit | Two correlated purchases accepted the same day | PR 83 |
| `ARCHITECTURE.md` says five quant modules serve the validation scripts | Only their own tests import them | To correct |
| `ARCHITECTURE.md` says there is no calendar of holidays | `exchangeCalendar.js` covers six markets | To correct |
| Eight link builders in the client, five rules | `14`, `20`, `35`, `40`, `45`, `55`, `70` | PR 87 |
| Three routes read every bar and freeze the server | Timed on 505 stocks | PR 84 |
| Forecast jobs stop at the first failing stock | Reproduced with a stock without a price | PR 92 |
| The Risk page freezes the server for about 0.4 s with 20 positions | Profile: many small parts, no single waste | To do: compute it in the worker, like the decisions |
| The weekly model validation takes more than 2 minutes on 505 stocks | It lets the server answer between two stocks | To do: same worker |
| Eurostat unemployment, inflation and price index had stopped | Real calls: empty aggregate, renamed parameter, frozen data set | PR 101 |
| The OECD publishes no leading indicator for the euro area | 22 areas in the real answer | PR 101 |
| AEGIS allowed itself 5 calls a minute to FRED for 12 series in a row | Reproduced on `main`: 5 of 12, always the same | PR 102 |
| The quota was spent before reading the cache | A day of 48 Eurostat collections: 6 real calls, failures from 20:00 UTC | PR 102 |
| Two thresholds (20 and 50) left a gap without interval correction | 5 years of prices give 47 replays | PR 104 |
| The uncorrected median is slightly worse than "the price will not move" | 9.40% against 9.21% on 21,925 replays; +0.19 points, 95% [+0.04, +0.36] | TD-020, for the owner |
| 90 calendar days count as 90 sessions of a year of 252 | Read in `projectForecastDistribution` | TD-020 |
| World Bank: 100 lines only held two countries of four | Six values counted instead of eight | PR 106 |
| IMF projections taken for the latest figure; `EUR` and `WS_CBP` do not exist | Reproduced; names found at the BIS and in public projects | PR 106 |
| From 26 December, a test takes 25 December for a trading day | Suite run with a shifted clock on eight dates | PR 107 |
| Two sources publish one file per year, empty in the first days of January | Read, then replayed | PR 107 |
| The range of a chart was counted from today, not from the last price | Text of the 37 demo pages compared today, in 100 and in 250 days | PR 109 |
| Twelve source files that no entry point reaches | Import graph from the server, the scripts and the desktop application | PR 110 for six; the others are described in an ADR or a guide |
| 42 buttons say "Failed to fetch" and the sign-out says nothing when the server does not answer | Each one pressed on a page just loaded, with the writes cut | PR 111 |
| A list of 41 cards is 15 screens long on a phone | Length of the 37 pages at 390 px | PR 112 |
| Three codes shown as they are stored on the French pages | The 37 pages compared in both languages | PR 112 |
| An emptied database starts without a word, and the rotation deletes every good backup in 14 days | Tried on a copy | PR 113 |
| "disk I/O error" on a full disk is taken for a fault of the new version | Disk of 6 MB, filled | PR 113 |
| When the notes folder disappears while AEGIS runs, a new one is made without a word, with the generated notes only (131 instead of 260) | Folder renamed during a run | PR 114 |
| Reading a backup leaves two empty files next to it | Seen by a test that counted the files | PR 114 |
| The daily copies of the notes are never deleted | 10 nights: 816 MB for 82 MB of notes | PR 115. Rule of restic and Borg (days, weeks, months), written for AEGIS. Rejected: sharing unchanged files between copies, because editing a restored note would change the older copies |

## Checked and refuted

| Suspicion | Why it is not a problem |
|---|---|
| A news feed could put a `javascript:` link in the market page | `routes/command.js` only returns `http(s)` addresses, and the desktop shell only opens `https`, `http` and `obsidian` |
| The Risk page underestimates the risk | No bias shown: ratio 1.00 [0.84 ; 1.18]. It is late in a shock (TD-019) |
| Debian 13 has fewer fixable vulnerabilities than Debian 12 | Wrong count at first: fixes of other packages. Both have none |
| Fields read after a click may not exist, as in PR 98 | About 100 buttons pressed: none is missing |
| An old database may not survive the updates | Bases of 1.0.0 and of 4 December: 33 updates, no row lost; going back to 1.0.0 works |
| Two copies on the same database may damage it | Locks and retries, database intact |
| An emptied database may erase Obsidian notes | 260 notes before, 260 after |

## Open source

| Project | Use | Decision |
|---|---|---|
| OSV-Scanner 2.8.0 | Scan of the Docker image | Adopted: already used for the dependencies |
| Trivy | Same need | Not needed: a second scanner for the same databases |
| Node image on Alpine | Smaller image | Rejected: other C library, and its vulnerability database lists only what is fixed, so the counts cannot be compared |
| Ledoit-Wolf, QLIKE (Patton, 2011) | Comparison of volatility forecasts | Used for the study only; the formula of the page does not change |

### Memory after a long run

The same work repeated, memory read after a complete cleanup. Demo database and 260 notes, one run each.

| Work | Rounds | Heap, round 3 → last | Process | Verdict |
|---|---|---|---|---|
| 5 jobs (notes, check, health, alerts, forecasts) | 227 | 17.4 → 18.2 MB | 122 → 123 MB | No leak seen |
| 14 pages and API routes, 5 times per round (about 10,400 answers) | 149 | 18.9 → 19.9 MB | 131 → 137 MB | Levels off, no leak seen |

Not measured: the collection from the live sources, and several real days. A first measurement of the pages was worthless: the rate limiter had refused most requests (429).

### Weekly validation of the forecasts, profiled

47 % of the time went into checking that dates are real ones (`assertDate` 25 %, `isValidCivilDate` 15 %, `validDate` 6 %). Rejected: a cache of the dates (memory, and one more thing to clear), a worker thread (not needed at 34 s with pauses of 67 ms). What remains is spread thin: `hasVerifiedClose` 13 %, `quantile` 9 %.

Two mistakes of measurement, corrected before publishing: the fingerprint of the results contained the duration of the run, so it changed at each run; the number of real days expected by the test was counted wrongly by hand (157,422 instead of 157,419).

### Stock splits, simulated through the real code

A provider divides the past prices after a split (Nvidia, 7 June 2024: 120.89 at Yahoo today, about 1,209 on that day). AEGIS re-read one month and kept the rest. Consequences and measures: ADR-041 in PR 120.

- A protection already existed (`history_revised`), but it only saw a split within a month of the purchase. Correcting the prices alone would have woken it up and blocked the portfolio with no way out: prices, shares and forecasts had to go together.
- Same principle as yfinance (Apache-2.0), already followed by the project: detect, never repair a price. Rejected: multiplying the stored prices; dividing the figures of published forecasts.

### A red check that was a real defect

`verify` failed on PR 118 in a test that has nothing to do with it (search killed halfway). First hypothesis: PR 117 made the search too fast to be killed. Measured: wrong, the window is 5 s before and after. The measurement showed the real cause: 8 starts of 40 stopped with "database is locked", because the waiting time was asked after the first lock (PR 119).

A delivery took 19 minutes instead of 4: downloading Chromium lasted 17 minutes on GitHub's side. Nothing to correct.

### Access rights, every documented route called

146 routes, without a key, with a read-only key, and with the key of another analyst: no flaw. 50 routes can be read without a key, which `SECURITY.md` documents. Kept as a test in PR 121. First attempt misleading: with an identifier of the wrong shape, ten routes answered 404 or 400 before looking at the key.

### A followed stock that stops trading, simulated for four months

- One dead stock kept the whole simulated portfolio three sessions late (`max_data_age_sessions`), for ever.
- A forecast was published every evening from the price of 31 August, as if it were of the day.
- The page that pauses a stock showed 40 stocks by symbol out of 505.
- With a clock that is late, a stock without a past price prevented AEGIS from starting.

Rejected: recognising it by the age of the price. After holidays with AEGIS off, or when the provider is down, every stock would have "stopped". The other stocks are the reference.

### The first hours of a new user

- During the first collection, every page said "Missing data" and nothing said why (PR 123).
- **The 19 daily and weekly jobs only ran if AEGIS was open at their exact time.** Simulated over two weeks: mornings, office hours or evenings only, none of them ever ran. ADR-009 had accepted it "for prices and news", without looking at the forecasts, the simulation and the backups. PR 124.
- Rejected for the catch-up: every missed occurrence (it would invent forecasts of past days); starting AEGIS with the computer.
- Not verified: a real first collection from the live sources, from beginning to end.

### Slow deliveries: a wrong conclusion corrected

After the first slow delivery I wrote "nothing to correct". The second one, two hours later, showed the opposite. The log says that Chromium was not the cause: 22 MB of Asian fonts came from an Ubuntu mirror at 23 kB/s. The runner already had every library (PR 125).

### The computer sleeps, or AEGIS is used a few hours a day

- Linux timers do not count the sleep: every job ran as many hours late. Windows timers all fire at the wake-up: forecasts and prices started together. Simulated with a clock of our own; a real computer was not put to sleep.
- A job repeated every 6 hours starts its count again at each start: the macro series were never collected again with less than six hours of use a day. Both added to PR 124.

### Price alerts after a split: a statement of ADR-041 corrected

I had written that a split could trigger the price alerts. Reading the code and simulating showed the opposite: they are evaluated the next morning, on divided prices, and look for a crossing. They became silent for ever. Corrected in the document and in the code (PR 126).

### What the catch-up of PR 124 costs

I had written "several minutes" without measuring. With 505 stocks, 43 followed, and a fake price provider that answers in 0.3 s: 1 min 40 s, of which 39 s for the prices, 38 s for the validation of the forecasts, 16 s for the strategies. Pages: 6 ms at the median, under 0.4 s 95 times out of 100. The worst was 4 s, during the check of the backup (PR 127: 0.7 s). Not measured: all the live sources together.

### London prices in pence

Two readers of the same Yahoo answer, two units: the quote of the day was converted, the evening history was not. FMP and Twelve Data write `GBp`; `toUpperCase()` turned it into `GBP` without converting, which also defeated the guard that compares the currencies of the sources. Checked with the real answer for HSBC (GBp 1218). Not checked: the unit of Stooq (no answer from here), hence refused for London.

### A real first collection, from an empty folder

Done three times on 24 December, 8 followed stocks, without the list of the Paris market, with a neutral User-Agent. It works from beginning to end: 20,464 prices, 8 forecasts, 8 decisions, 75 dividends, 15,579 macro values, in 5 min 15 s; the home page never took more than 0.21 s.

- Prices in 5 s, first forecasts after 301 s: they waited for sources that did not even answer (PR 129).
- `ingest_macro`: 30.8 s one after the other, for a limit of 30 s. Marked as failed with every value received (PR 129).
- Yahoo refuses some stocks when it is asked too often; nothing asked again before the next evening (PR 129).
- Not reachable from here: FRED, US Treasury. Not answering that morning: `filings.xbrl.org`, GDELT.

### The same, with the list of the Paris market (default setting)

519 stocks found out of 610 issuers (79 unknown to Yahoo, 4 without a recent price, 1 fund), 1,206,217 prices, 1,370 dividends, 48,661 replayed forecasts, in 13 min 18 s, with tests running on the same machine. Longest steps: identifiers 139 s (limit of OpenFIGI without a key), OECD and other long series 148 s (PR 131, 132), press 118 s and accounts 84 s without an answer (PR 130), validation 96 s, prices 59 s.

### Node asks every source for "any language"

`fetch` adds `Accept-Language: *` when a request names no language. The OECD answers 500 to it, except from its cache (PR 132). Eight other sources compared: no difference. Lesson: an error 500 that lasts can come from the request.

### What the pages show with real data

Reading every page with the data of a real installation found in one hour what 1,170 tests had not: PR 134, 135 and 136. Still to do:

- World Bank, New York Fed, IMF, BIS, OECD (indicators), BLS, INSEE and CoinGecko are never collected by a scheduled job, only by the backfill an administrator starts. The weekly report still counts them as unverified, and 20 of the 28 "macro variables" stay empty. Collecting them would add about 22 signals to the macro layer of the forecasts (growth above 0 counts as +1, the price of bitcoin too): to be decided by the owner, after PR 136.
- "Never called" on the Data page: also shown for sources that were called, but whose connector keeps no count (AMF, GLEIF, GDELT, HATVP, Frankfurter).

### Yahoo leaves the last close empty before the opening

37 European stocks out of 38 on 24 December at 07:34 UTC, none of the 11 others. The close is in `meta.regularMarketPrice` of the same answer. Then, 15 minutes after the opening, this field becomes the price of the new day: the close of the day before is nowhere in the daily answer until Yahoo fills the bar. A request with `range=1d` still gives it (`chartPreviousClose`). Followed every five minutes on 24 December: missing from 08:15 to 08:37 UTC.

### Hours of the jobs against the hour of the data

The closes of the day are attested from 18:30 and collected at 18:45. Two jobs that need them ran before: the alerts (until 18:00) and the resolution of forecasts (18:30). The others were checked in the list: forecasts 19:05, simulation 19:20, decisions 19:35, all after. To check whenever a job is added.

### Twenty overlapping forecasts are one observation

A forecast is made every day for three months ahead. From the 20th resolved one of a stock, AEGIS calibrated the next on those 20 only. Compared with real prices, one forecast per session, using at each date only what was resolved:

| Rule | 48 stocks, 2022–2026 | 48 other stocks, 2019–2026 |
|---|---:|---:|
| Until now | 5.565, band 86.2 % | 6.388, band 85.6 % |
| No correction | 5.287, 88.1 % | 5.934, 86.9 % |
| All stocks together, median not shifted (ADR-044) | 5.188, 80.6 % | 5.832, 80.0 % |

The correction of the **confidence** has the same overlap. Measured on the same 48 other stocks, 2019–2026, 9,237 forecasts: Brier score 0.2506 with it, 0.2478 without, 0.2497 learned on all stocks, 0.2500 for a coin. No rule stands out from a coin: nothing changed. The median itself does hardly better than "the price will not move", and worse on the eight default stocks.

### What grows with use (eleven simulated months, 8 stocks)

Database 11 → 63 MB, notes 427 → 8,283 files, backups 200,598 files and 1.6 GB before PR 151, `forecasts?limit=100` 1.15 MB, `strategy_validation` 13 to 16 s, `vault_sync` 1.3 → 3.4 s. The copies of the notes stay complete folders. Hard links would save most of it, but an editor that writes in place would change every linked copy: rejected.

## 24 December, second audit of the collection and of the desktop application

- `companyfacts` of the SEC: `fy`, `fp` and `filed` describe the filing, not the fact. The repository already had a reader that knew it (`extractSecFundamentals`), but the application used the other one. A second reader of the same data is a cheap and strong check: 317 differences appeared at once.
- `data.sec.gov` answers a generic client name; `www.sec.gov` wants a contact address.
- The growth between two years only exists for European filings (`FY2025`): American periods are named `2026-FY`. Extending it would change the forecasts: for the owner to decide.

## 24 December, simulated portfolio

- A reconciliation that adds up the same rows as the engine cannot see a row that should not be there: the dividend counted twice was "reconciled". The independent book of the audit found it.
- Yahoo restates past dividends after a split, as it does for prices. Checked: NVIDIA, March 2024, 0.04 paid, 0.004 shown today.

## 24 December, prices

- Tiingo, EODHD and Alpha Vantage give the prices as they were traded; Yahoo and Twelve Data divide them by the splits. A history must have one basis: `measureRestatement`, written for the splits, also recognises an answer of the other kind.
- Stooq resets the connections from this environment: nothing could be checked there.

## 24 December, SQLite

- `PRAGMA journal_mode = WAL` on a file that is not yet in this mode does not wait for `busy_timeout`: it has to be asked again. A comment of the code said the contrary.
- A list of migrations read before the lock is out of date once the lock is held.

## Statistics and tests on the past (24 December, 23:20)

| Finding | Measured | What was done |
|---|---|---|
| "Beats buy-and-hold, after correction" on noise, in a rising market | 11.7 % of the time, for 2.5 % announced | PR 180, ADR-048 |
| Sound bands declared badly calibrated in the Registry | 46 % of the time, for 5 % expected | PR 182, ADR-049 |
| Weights of the layers follow the direction of the market, and move without new results | 0.143 to 0.31 in 26 weeks for "always down" | PR 183, ADR-050 |
| Deflated Sharpe without the risk-free rate | 98.3 % instead of 91.2 % | PR 180 |
| Orders "until cancelled" of the simulator never tried again | 0 fill instead of 1 | PR 180 |
| First day of a walk-forward missing from the drawdown | 0 % instead of −20 % | PR 180 |
| Sign test by blocks: p = 0 possible | 8.3 % of rejections instead of 6.25 % | PR 180 |
| A rebalancing pays its cost on half of the euros traded | 0.25 point at 100 bp, about 0.01 to 0.05 at the usual costs (estimate) | Nothing: `docs/ALGORITHM.md` counts the turnover one way. To change only if the owner wants it |

Methods adopted, written again for AEGIS without copying code: largest gap over the trials (White 2000; Romano and Wolf 2005), variance of dependent data (Newey and West 1987), accuracy against
chance (Pesaran and Timmermann 1992). Rejected: Bonferroni (too severe for configurations that are almost the same), blocks of one horizon (7 to 12 % of wrong verdicts), balanced accuracy for the
layers (not defined for one that always says the same thing).

Not checked by this audit: formulas of `alpha158.js`, `tpe.js`, `factormodel.js`, accuracy of GARCH, coverage of the bootstrap interval of the strategies.

## Mutation testing (25 December)

- Idea of Stryker (stryker-mutator/stryker-js, Apache-2.0) and of PIT: change the program, see whether the tests notice. Rejected as a dependency: a large set of packages for a project that has none at runtime and few for development, and its runners do not know `node --test`. Written again in 120 lines (`scripts/check-mutants.js`), from the idea alone, with the parser of the linter.
- To remember: an error not noticed is a question, not always a gap: in the risk engine, none of the 15 left changes whether an order is accepted. (The two projects are named from memory, not visited again today.)
- The register of the results takes 200 ms to read for a year of forecasts of 48 stocks (14,112), half of it in reading 19 columns of each row. The page keeps the answer five minutes: left as it is, to look at again after several years of history.
- Equal shares of risk: Griveau-Billion, Richard and Roncalli, *A Fast Algorithm for Computing High-Dimensional Risk Parity Portfolios* (2013). Adopted (the method, written from its formula, no code copied): exact step on one coordinate, converges for every covariance. Rejected: a general minimizer (a dependency), the multiplicative iteration with a square root (does not converge with strong negative correlations).
- 25 December, taxes on purchases. France: 0.2 % (August 2012), 0.3 % (2017), 0.4 % (April 2025). Italy: 0.1 %, then 0.2 % (2026); the budget for 2027, voted by the Chamber on 22 December, doubles it to 0.4 % on the exchange, final vote of the Senate expected on 29 or 30 December. Sources: web search (Quotidiano Nazionale, NT+ Diritto, Clearstream, legifiscal, BOFiP); the article of Il Sole 24 Ore could not be read from here. Not entered before it is law.
- 25 December, OpenFIGI: the identifiers and their metadata are under the MIT licence, without limit of use or redistribution ([FAQ](https://openfigi.com/docs/faqs), [announcement of 2016](https://www.openfigi.com/insights/all/2016/1/20/open-figi-com-and-open-figi-api-press-release); read through a search, not on the page itself). Adopted: two shortened answers kept in the tests.

### Messages to Discord (25 December)

- Source: `developers/resources/webhook.mdx`, `resources/message.mdx` and `topics/rate-limits.mdx` of the public repository `discord/discord-api-docs`. Up to ten embeds and 6,000 characters for a message; `Retry-After` in seconds; limits not to be written in a program; addresses that send 10,000 refused requests in ten minutes are restricted for a time.
- Adopted: a table of what waits to be sent, emptied once the message is accepted ("outbox"). Rejected: a library of queues, for one table and one loop.

### Real data as a test (25 December)

- Running the project's own checks on the 1.2 million real sessions already collected found in a few minutes what 1,600 tests with made-up data could not: a close outside its own session, and dividends of a quarter of the price.
- Two older tests held impossible sessions by accident (a close of 140 between 99 and 102): made-up data hides this kind of defect.
- Noted, not done: features and volatility computed on prices adjusted for dividends (`adj_close` is stored). To be measured by the replay before any change.
- Noted, not done: the texts of both languages are sent with each page (94,633 bytes compressed, of 193,261). A file kept by the browser would avoid it, but AEGIS runs mostly on the computer of the person.

### An idea refused by the figures (25 December)

- Taking the expected dividend off the forecasts looks obvious: across stocks, the error is −0.53 of the dividend. Yet the loss increases, even with the dividend really paid: the central value is already right before a dividend (49.9 % of the prices end below), and it is the other stocks that ended higher.
- Forecasts at three months issued a day apart share almost all their sessions: grouped by day, the t of 3.5 read 4.8. Blocks of a quarter are used.
- `fitGarch` compared with `arch` on 60 real stocks: same optimum on 57; the application does not use it.

### Testing a mean of returns that overlap (26 December)

- Adopted: equal-weighted cosines with Student (Lazarus, Lewis, Stock and Watson, *HAR Inference: Recommendations for Practice*, JBES 36(4), 2018; found again and confirmed by a web search, abstract and introduction only). Written from its formula, no dependency.
- Measured on noise, tests that pass at 10 %, for 120 to 500 days, returns of 2 to 10 days, forecasts that change every day, slowly or never: Newey and West with `h − 1` lags, used before, 10 to 23 %; one value counted out of `h`, 0 to 11 %; cosines, 8 to 12 %. Real effects found with forecasts that change every day (120 days, ten-day returns): 99.8 %, 17 % and 99 %.
- Rejected: counting one value out of `h`. My first correction; it was fair only for forecasts that never change, and blind for the others.

## 26 December: the format of the annual reports

- **Inline XBRL (ESEF)**, read from its specification and from public reports. Adopted: a reader of our own, for ten tagged names. Rejected: Arelle and the libraries for Node, which load the whole taxonomy.
- [daniel3303/Equibles](https://github.com/daniel3303/Equibles) (AGPL-3.0): nothing copied. Its list of mistakes made by companies in their own tags (earnings per share a thousand times too large, pence for pounds) confirmed the need of a check, and its public excerpts were read from a clone kept out of this repository.
- **Model Context Protocol**: the official client (`@modelcontextprotocol/sdk` 1.32.3) is the right tool to check a server. A test of our own had accepted the refusal of `ping`.
### 26 December, 14:00

- **Model Context Protocol, official TypeScript client 1.32.3**: used as a real client, not added to the project. Adopted from its specification: refusals of a tool in the result (`isError`), the negotiation of the version. Not adopted: several requests in one message (version 2025-03-26); which clients send some was not checked.
- **Zhang, Guo and Cao (2020), "Information Coefficient as a Performance Measure of Stock Selection Models"**, [arXiv:2010.08601](https://arxiv.org/abs/2010.08601), table 5: average information coefficient of signals drawn from accounts, 1978-2009, 1,000 to 3,000 American stocks: 0.009 to 0.033, varying by 0.09 to 0.13 from one period to the next. Used to judge whether a study could see such an effect here: no.
- Search tools used for the paper: Firecrawl (2 credits for the search, one page read).
