# Improvements

| Domain | Improvement | Measure | PR |
|---|---|---|---|
| Risk | The correlation limit no longer has blind spots | Two cases reproduced by tests | 83 |
| Performance | Movers | 564 → 17 ms (505 stocks, 5 years, HTTP, median) | 84 |
| Performance | Movers' signals | 354 → 177 ms | 84 |
| Performance | Data quality | 648 → 170 ms | 84 |
| Research | Risk figures compared with what happened next | 36 windows, 470 stocks; recomputed in Python | 85 |
| Interface | "Calmest weights" no longer promise too much | 18 % promised, 12 % delivered | 85 |
| Data | News links, Atom, accents | Three defects reproduced by tests | 86 |
| Security | One rule for every link to another site | Eight builders replaced | 87 |
| Tests | Random failure removed | 10 of 60 → 0 of 60 under load | 88 |
| Docker | Clean stop during a collection | Killed after 10 s → 6 s, exit code 0 | 89 |
| Docker | Program read-only, pinned base, weekly scan | `scripts/check-container.sh` | 89 |
| Reliability | One failing stock no longer stops the others | Reproduced, then tested | 92 |
| Performance | Daily forecast lets the server answer | Longest freeze 951 → 36 ms | 92 |
| Interface | Dates no longer one day early in America | New York: Dec 21 → Dec 22 for the same session | 93 |
| Interface | No reliability score for a source never called | 31 sources showed 79/100 | 94 |
| Interface | Movers tables no longer cut | 3 → 0 at 1440, 1200 and 390 px; page 6,334 → 4,100 px | 94 |
| Interface | "Today" is the day of the market | Wrong for 1 to 2 hours each night in Paris | 97 |
| Interface | Macro signals and past ex-dates shown for the first time | 3 wrong names among about 1,400 fields read | 98 |
| Tests | Fields read by a page and never sent by the API | New browser check, about 20 s | 98 |
| Reports | Readable amounts, in the currency of the publication | 16400000000 → 16.4 billion EUR | 99 |
| Interface | On a phone, tables are read one row at a time | Tables to scroll sideways at 390 px: 49 to 2 | 100 |
| Data | Three Eurostat series collected again | Checked on the real service: 15 observations, no failure | 101 |
| Data | A series that its source no longer updates is reported | A price index was a year old, without any warning | 101 |
| Tests | Real answers replayed for Eurostat and the OECD | 4 recorded answers | 101 |
| Data | FRED: every series collected | 5 of 12 before, 12 of 12 after; confirmed on the real FRED by the first run on GitHub (60 values) | 102 |
| Data | Only a real call counts in the quota of a source | Eurostat: 8 failed collections a day before, 0 after | 102 |
| Tests | Weekly call of the free sources | Names the three dead Eurostat series when the former connector is put back | 103 |
| Quant | Interval correction for stocks with 20 to 49 replays | Out of sample: band 37.7% to 29.9%, coverage 89.1% to 82.1%, pinball 2.995 to 2.761 | 104 |
| Data | World Bank growth: four countries instead of two; IMF: six areas, without projections | On the real services, from GitHub: 28 values before, 36 after | 106 |
| Tests | The source check gives the answer of each address | The refusals of the BIS and of the AMF are now visible | 106 |
| Quant | The Forecasts page compares the mean error with "the price will not move", month by month | Closes TD-011 | 105 |
| Reliability | Six tests that failed because of the date alone, the first from 26 December to 12 February | The suite passes 14, 45, 120 and 432 days ahead | 107 |
| Reliability | US Treasury and US House in the first days of January | Three forms of an empty year replayed | 107 |
| Tests | Workflow "Clock": the suite ahead of time, every Monday | First run on GitHub: green for the three dates | 107 |
| Tests | Eight more sources in the weekly check | Yahoo, HATVP, US House and the long histories answer | 108 |
| Frontend | Chart of a stock whose last price is old | Demo in 250 days: 255 sessions instead of 66 over a year, 66 instead of none over three months | 109 |
| Architecture | Six modules that nothing uses, ready to remove | 3972 lines, coverage unchanged at 97.0% | 110 |
| Frontend | Buttons without an answer: words in the language of the page, sign-out included | 43 buttons: 42 "Failed to fetch" and 1 silent before, none after, in both languages | 111 |
| Tests | The check of the fields presses one button of each kind on 37 pages | About 100 buttons, 1600 fields, stable over three rounds | 111 |
| Frontend | Long lists on a phone | Analyses 20 screens to 5, overview 19 to 6, forecasts 17 to 5; the 37 pages of the demo 205 to 172 | 112 |
| Reliability | Emptied database: said on the home page, its last good backup never deleted; a backup before each update of the structure; full disk recognised | Loss, alert and restore replayed from end to end; 26 ms for 14 backups at 164 MB | 113 |
| Reliability | Missing notes folder: said, waited for, never replaced; the database still backed up | Folder removed and put back during a run: 260 notes, text of the user intact | 114 |
| Reliability | Nightly copies of the notes: 14 days, 8 weeks, then one per month; an unfinished copy has another name | 82 MB of notes: 10 nights 816 MB (measured); after a year 32 copies instead of 365 (computed) | 115 (open) |
| Frontend | Status page: the reason of every incomplete job, in the language of the page; jobs to check first | Demo data: 0 of 3 incomplete jobs explained before, 3 of 3 after | 116 |
| Performance | Weekly validation of the forecasts: a date is checked from its digits; one function instead of ten copies | 498 stocks: 78.6 → 34.2 s, typical pause 155 → 67 ms, 21,925 rows identical | 117 |
| Data | Prices of the days when AEGIS was off are collected | Off for three months: 42 sessions missing for ever → 0 | 118 |
| Reliability | A database read by another program at start-up: wait instead of stopping | 8 failed starts of 40 → 0 of 80 | 119 |
| Quantitative | Stock splits: prices, shares and judging of forecasts change together (ADR-041) | Split of 4 for 1: false loss of 2,570 EUR → none; band of the next forecasts −64/+83 % → −10/+9 % | 120 |
| Security | Access rights of every documented route that writes, tested without a key and with a read-only key | No flaw found; two routes broken on purpose were reported | 121 |
| Reliability | A stock that stops trading: recognised, said, no more forecasts, no more delay for the others; the whole watchlist can be paused | Four months simulated: 18 forecasts → 2; orders of the other stocks three sessions late → on time | 122 |
| Frontend | First collection said and followed on the home page; empty forecasts and calendar explained | "Missing data" everywhere → the step, and what comes next | 123 |
| Reliability | Daily and weekly jobs missed while AEGIS was closed are run once at start-up (ADR-042) | Computer switched off every evening: 0 of 19 jobs ever ran → 19 | 124 |
| CI | Chromium installed without nine unused font packages | Step of 1,026 and 1,106 s in two deliveries (10 to 34 s otherwise) → 5 s in the first run | 125 |
| Data | Price alerts follow a stock split; the band of an earlier forecast is compared in its own shares | "Below 300", split of 4 for 1, then a real fall of 19 %: no alert → alert on the right day | 126 |
| Performance | Backups checked in a separate thread | 505 stocks: pages frozen for 1.7 s then 2.4 s → 1 ms | 127 |
| Data | London prices read in pounds from every source; a price without a unit is refused; stored histories repaired by themselves | Stock worth 11.05 pounds: 1,105 every evening → 11.05 | 128 |
| Performance | First collection: followed stocks first; macro sources together; refused stocks asked again | Real installation: first forecasts after 301 s → 3 and 32 s; `ingest_macro` failed at 30 s → 14 to 16 s | 129 |
| Reliability | World press and European accounts: a long watchlist in several passes; a silent source asked three times, not once per stock | 43 followed stocks: press job failed every hour (276 s for 180 s) → ok; silent source 878 s → 56 s and 1,292 s → 90 s (simulated network) | 130 |
| Performance | First collection: rates, regulated information and news before the Paris market | Real installation: first news after 636 s → 66 s; OECD refusing: 12 requests and 98 s → 3 and 24 s | 131 |
| Data | OECD: requests name a language; a repeated error 500 turns the weekly check red | Real source: 0 → 1,292 values; 14 → 36 worldwide indicators | 132 |
| Data | Dividends of stocks quoted in hundredths read in the currency, with a check against the price | Real data: HSBC, BP, Lloyds and five others had no yield → 0.9 to 4.7 % | 133 |
| Data | Last close of European stocks found in the morning | 24 December, 07:35 UTC: forecasts of 11 stocks made from the prices of the 22nd → of the 23rd | 134 |
| Interface | Latest macro figures in the report, currency of the stock, prices without the noise of storage | Inflation of September shown as the latest → November | 135 |
| Data | Movers compared at the latest date that half of the stocks have reached | Real installation: 0 stock compared → 525 | 137 |
| Data | Calls of six sources counted on the Data page | "Never called" after 515 identifiers and 14,287 values read → status and latency | 138 |
| Interface | Calendar: latest figure of each macro series | 26 rows → 14 today; the list no longer grows with the days of use | 139 |
| Data | Alerts evaluated from 07:00 to 23:00, every day | Alert on a session: 14 h 19 after the collection (62 h 19 on a Friday) → 5 minutes | 140 |
| Interface | Jobs of the Administration named, dated, translated; the row follows a job started from the page | "evaluate_alerts, never_run, 0 rows" → name, state and date | 141 |
| Reliability | Forecasts resolved after the collection of the closes; a close that cannot exist yet is not an anomaly | Four months of real prices: 107 evenings of 113 marked partial → 0; resolved one day late → the same evening | 142 |
| Reliability | "Partial service" no longer shown when all is well | Best case: always partial → operational | 143 |
| Data | Discord amounts read whole, hours are not prices, the action decides before the horizon | "Achat à 1 200 €" = 1 € → 1,200 € | 144 |
| Reliability | A row that waits for a person, or a provider in reserve, no longer makes a job partial | At every run → never | 145 |
| Tests | Clock fixed in the recorded test of the notes | Under load: 13 failures of 14 → 0 | 146 |
| Performance | A forecast no longer writes past news and reports again | Six simulated months: 171 notes, 1,195 kB → 6 notes, 72 kB; notes in a company page 1,199 kB → 88 kB; recent news 138 → 22, as in the database | 148 |
| Data | American accounts, Finnhub news, Twelve Data dividends: each followed stock has its turn | 12 stocks of Paris before "MSFT": no American account ever read → all read | 149 |
| Reliability | Older backups of the database compressed after a full comparison | 616 MB → 69 MB each; 8.6 s, longest freeze 59 ms | 151 |
| Reliability | AEGIS starts, and shows prices and forecasts, without the notes | No start / error 500 → works, and says it | 152 |
| Learning | A lesson names the part of the forecast that misled it | Eleven simulated months: 1,146 lessons of 1,215 named something else | 154 |
| Interface | Latest recommendation of each stock | 200 rows, 11,141 pixels → 8 rows, 1,000 pixels | 156 |
| Quant | ADR-044: band calibrated on all stocks together, median not shifted | 48 stocks not used to choose the rule: loss 6.388 → 5.832, band 85.6 → 80.0 % for a target of 80 % | 155 |
| Security | MCP: the key is checked at each call; private notes only with `read:vault` | A revoked key worked until the server was restarted → stops at the next call | 153 |
| Performance | Forecasts page: only what it shows | 2,295 → 88 kB, same text | 158 |
| Data | European report without figures downloaded once in three months | Every day, 20 MB each | 159 |
| Performance | Resolved forecasts read once, latest decision searched once per stock | 48 stocks, eleven months: home page 1,593 → 109 ms, Forecasts page 1,586 → 156 ms, forecasts of an evening 39.6 → 5.9 s; command center 385 → 17 ms with 8 stocks | 160 |
| Performance | Notes already up to date are not touched by the synchronisation | Eleven months, nothing new: 3,315 → 809 ms every five minutes, and 8,000 fewer lock files each time | 161 |
| Interface | In French, indicators, warnings and prices of providers are in French; a test finds a new one without French | No English sentence left on the six pages read again | 162 |
| Data | Accounts of American companies: the period of each filing | Eight companies: 4 → 280 values out of 321 agree with an independent reading; the 41 others are diluted against basic earnings per share | 163 |
| Data | Form 4, AMF directors and news reach every followed stock, also one followed since the start | 250 new declarations: 50 read before, all of them now (simulated catalogue) | 164 |
| Alerts | A later document of the same day completes the alert; corrections and joint filings counted right | Reproduced, then tested | 165 |
| Reliability | The backup awaited by a restoration is kept; no empty notes folder in the place of a missing one | Reproduced, then tested | 166 |
| Desktop | A Git lock left by a power cut no longer blocks the updates; `.env` and Settings read as typed | Reproduced, then tested | 167 |
| Performance | Only the notes that changed are read again; an unchanged index is not written again | Longest freeze every five minutes: 2.5 → 0.85 s (48 stocks), 0.4 → 0.13 s (8 stocks); about 1.2 GB a day less written | 168 |
| Data | Form 4 filed by a company as a holder of another one: put away, no longer an error for ever | Reproduced, then tested | 169 |
| Simulation | A session waits for its evening prices; orders of the day of a split cancelled; a closed exchange is not awaited | History one day late: same orders, curve and reconciliation as in time | 170 |
| Simulation | A dividend counts once, on the shares and the amount of its day; those that cannot be counted are said | Same dividend from two sources: 200 → 100 EUR; late dividend after a split of 4 for 1: 20 → 80 EUR | 172 |
| Data | Filling the history: prices in the shares of today, verified closes kept, no session on a holiday | NVIDIA, 7 June 2024: 1208 → 120.8 (answer in the shape of Tiingo) | 174 |
| Data | Sources that disagree: no average stored; FMP read; `.us` for Stooq | 101 and 202: 151.5 stored before, the price of the evening kept now | 175 |
| Reliability | Several programs can start together on the same database | Three starts at the same instant: 20 failures out of 30 → 0 out of 30 | 176 |
| Reliability | A strategy never draws an identifier already taken | About one chance in two of an error after 300 strategies of the same name (computed) → none | 177 |
| Compatibility | Same forecasts on Node 22, 24 and 26; weekly check on the last two | One failure on each before, none now | 178 |
| Statistics | Four wrong figures of the tests on the past | Drawdown of a fall of 20 % on the first test day: 0 % → −20 %; deflated Sharpe 98.3 % → 91.2 % | 180 |
| Statistics | "Beats buy-and-hold" judged against chance over all the trials (ADR-048) | On noise in a rising market: 11.7 % → 7.5 %; exact case without any better configuration: 3.5 % for 2.5 % announced | 180 |
| Statistics | Verdict of the Registry with stocks that move together (ADR-049) | Sound bands declared wrong: 46 % → 8.7 % | 182 |
| Model | Weights of the layers against chance, each result once (ADR-050) | "Always down" in a falling market after 26 weeks: 0.31 → 0.149, from 0.143 | 183 |
| Performance | Forecasts and recommendations read a few at a time for their notes | Longest freeze every five minutes with 48 stocks: 0.95, 1.04, 0.86 s → 0.52, 0.47, 0.47 s; memory 414 → 159 MB | 184 |
| Strategies | The sweep opens for a strategy with the default name; a journal title can hold a dot | 404 before, the table now | 185 |
| Interface | Strategies and Models in the language of the page | 16 sentences left in English in French, internal codes in the names → none on these pages | 186 |
| Interface | What the server refuses is said in the language of the page | About 100 sentences shown in English in French → none of those a person can meet, watched by a test | 187 |
| Interface | The reasons, risks and limits of a forecast in the language of the page; no raw code left as a name | Read on 30 pages in both languages: English clean; in French, only the reports (by decision), names and addresses stay in English | 188 |
| Interface | The calendar fits on a phone; a check refuses a page wider than the screen with a real source, and a raw code as a name | 406 px for a screen of 390 → fits at 320 | 189 |
| Tests | Six browser checks that nothing ran are run on each pull request; a test refuses one that nothing runs | 24 → 30 checks; four of them no longer passed, the application was right | 190 |
| Notes | AEGIS waits for Obsidian instead of taking another folder for the whole session | Reproduced: Obsidian closed at startup, then opened; the notes arrive there and nowhere else | 191 |
| Simulation | An order can no longer be cancelled once its session has opened; waiting purchases of a stock share the limit of liquidity (ADR-051) | Three orders of 36 shares went through where one of 60 was refused: refused now | 192 |
| Interface | A stock without price, or with a single real one, is no longer "in demonstration" | Seen on an empty installation, 22 pages read | 193 |
| Quantitative | Accounts are compared with the same period a year before, or not at all | Before, on accounts really filed: +338 % for Apple, −72 % for Microsoft in the decision center. After: 480 of 484 real pairs kept, the 4 refused carry a wrong year | 194 |
| Quantitative | After a split, a published forecast is judged, watched and shown in the right shares, whatever the moment | Before: 950 % of gain for a split of ten, or a false judgement. Nine moments tested | 195 |
| Interface | Rights of a key, research, cross-reference, suspensions and errors in the language of the page; 306 repeated texts no longer sent | First visit: 202,637 bytes for a limit of 204,800 | 196 |
| Dividends | The payout ratio is computed for real companies | Before: 0 of 9 with real accounts. After: 8 of 9 (Coca-Cola 69.7 %, Apple 11.9 %), the ninth refused because of its currency, and says so | 197 |
| Data | A newly followed stock keeps its earlier splits for its accounts | NVIDIA followed in August 2024: earnings per share of 11.93, now 1.193 against the price of the day | 198 |
| Interface | The assistant and `aegis ask` understand the usual name of a company, "without Airbus" and a horizon in months; `aegis report` shows the latest report | 527 of 527 companies of the Paris list found by their name, none in 14 ordinary sentences | 199 |
| MCP | Answers sized for an assistant: latest forecast of each stock, reasons for the stock asked for, dividends of the last twelve months | Open forecasts of a simulated year: 6,292,998 characters, now 2,829. Notes of a company: 90,108, now 47,705 | 200 |
| MCP | A forecast run by an assistant no longer carries the notes of the company, even for a key that may read them | 106,733 characters, now 16,839 | 201 |
| Tests | The calculations that matter are held to exact values; `npm run check:mutants` measures it | Errors noticed in six files, out of 587 tried: 350 before, 532 now. Risk 122 → 177 of 192, market measures 55 → 86 of 93, decisions 93 → 168 of 187, splits 32 → 44 of 54, accounts 20 → 27 of 27, taxes 28 → 30 of 34 | 202 |
| Simulation | Orders sent at the same instant are served in the order of arrival, no longer at random | The same test failed 2 times out of 6 before, never after. Errors noticed by the tests: engine 285 → 362 of 446, execution 91 → 143 of 170 | 203 |
| Forecasts, research | A register of more than 125,000 judged forecasts, and folds of 300 stocks over ten years, are read to the end | Failure reproduced, then passes. Check of a fold: 214 → 13 ms for 48 stocks over ten years | 204 |
| Developer experience | A run of the tests has a temporary folder of its own and removes it | Folders left by a full run: 39 → 0 | 205 |
| Quantitative | The calibration error counts the forecasts at exactly 60 %, and uses the weights of the samples | 200 random samples against an exact calculation: 154 off by more than 0.001 → 0. Errors noticed by the tests of `learning.js`: 91 → 300 of 356 | 206 |
| Quantitative | The correction of the confidence reaches its best value, on a bound and with uneven forecasts | On a bound: up to 5.4 points of probability beside before, less than 0.0001 now. Simulated year: 2 corrections of 64 change. Errors noticed by the tests: `calibration.js` 169 of 426 → 360 of 459, `recalibration.js` 120 → 175 of 236 | 207 |
| Alerts, quantitative | A late filing shows the longest of its delays. The forecast formula is verified by a calculation made apart | 40 days instead of 10 in the case reproduced. 300 random series: the same levels to the last decimal. Errors noticed by the tests: `forecasting.js` 110 → 481 of 676, `dividends.js` 239 → 294 of 348 | 208 |
| Forecasts | One reading of the dividends for the forecasts and the strategies; a result of zero is a result; the Discord layer is as old as all of its calls | 110 of 290 stocks of Paris had their yield counted twice for a few days a year. Recorded scenarios: median moved by 0.6 % at most, no recommendation changed | 209 |
| Quantitative | Equal shares of risk: descent one coordinate after the other. The allocation of the strategies verified with scipy | Not reached for 153 random portfolios of 500 → 0. Errors noticed by the tests of `portfolio.js`: 19 of 52 in a sample → 377 of 630 | 210 |
| Tests | Stress tests, checks of the announced losses and market signals held to values worked out apart | Errors put in on purpose and noticed: stress tests 159 of 225, market signals 101 of 129 | 211 |
| Quantitative | Trial of the strategies: a rebalancing pays for what it sells as well | 29 measures of 40 random portfolios: the same as a calculation made apart | 212 |
| Tests | Decision centre, state of the market and replay of the forecasts held to values worked out apart | Twelve modules on 96 stocks, 24 dates, 3,864 forecasts: the same figures | 213 |
| Discord | A ticker with a digit is read whole | 527 tickers of 527 read; those with a digit were cut before | 214 |
| Tests | The limits on a calculation count the processor, not the clock | A full run no longer fails because the machine is busy | 215 |
| Interface | Each Discord message says whether it counts, and why it does not | Looked at with four messages, computer and phone | 216 |
| Data | A source that has stopped no longer keeps the market in crisis, nor hides the fresh figures of another | 120 scenarios compared: 33 change, in the state of the market only | 217 |
| Notes | Notes of the accounts: readable amounts, one year of growth, one line for what the source does not give | "Revenue: 17800000000 (estimate: null)" no longer appears | 218 |
| Quantitative | Strategies and Sweep count the taxes on purchases, at the rate of the day | French stocks, rebalanced each quarter: 0.76 point over three years on average | 219 |
| Notes | Obsidian through its REST plugin: the index holds for the time of a synchronization; a lock left behind is taken again; no second note | First synchronization of 300 notes: 52,969 requests → 1,967, 12.2 → 1.5 s. Vaults blocked after 40 interruptions: 26 → 0 | 220 |
| Tests | Real answers of seven free sources replayed without the network | An address or a format that changes by mistake makes a test fail | 221 |
| Research | The features of one, two or three securities are ranked by their measure over time, no longer by their name | A random feature was kept before the useful one in the trial; not any more | 222 |
| Notes | A synchronization over one minute is said to be in progress, not failed | It ended well and was shown as a failure | 223 |
| Quantitative | The validation study counts the taxes on purchases | 40 real stocks: no verdict changes; the learned model of Qlib goes from +0.28 to -0.37 point a year against the benchmark | 224 |
| Operations | Twelve maintenance commands refuse an unknown or empty option, and fail in one sentence | `backfill --ticker=` collected every company; `admin:key --help` replaced the key | 225 |
| Interface | An unknown number is a dash, never "null"; an open forecast shows its term | 49 pages read with values missing at random: none shows "null" | 226 |
| Reliability | A drive that fills up is announced before, and named when it is full; a backup that would fill it is refused | On a real full drive: "cannot rollback" in 18 files → the cause; 5 files left after 5 failed backups → 0 | 227 |
| Interface | Pages that can be read on paper: light colours, notice of the demo data, tables that fit | Light grey on white, a link over a line of each sheet → 20 pages checked from both themes | 228 |
| Accessibility | Without a mouse: what is reached is seen, and a page drawn again keeps its place | Hidden behind the bars, or lost on 18 controls of 7 pages → 720 stops checked at two widths | 230 |
| Interface | Sources shown by their name | `quotes_history:yahoo-chart` → Yahoo Finance | 231 |
| Reliability | Alerts sent outside wait until they are accepted, grouped, with their name | 5 received of 23 when the service limits → 23, in 3 requests instead of 23 | 232 |
| Accessibility | High contrast mode of the system | Button of the menu and choice in use not seen → seen, checked at two widths | 233 |
| Data | A close far outside the prices of its own session is refused, with its copies | 10 of 1,206,217 real sessions, recorded as verified → 0; volatility of a stock with one of them 1,352 % → 27 % | 234 |
| Alerts | Messages with their figures, and a fall that is a dividend | "No cause is attributed" → the two closes, the change, the threshold, the dividend | 235 |
| Performance | Comment lines stay in the sources of the interface | First visit, compressed: 204,487 → 193,261 bytes; same program symbol by symbol | 229 |
| Testing | A real report of a European company is replayed by the tests | The tests no longer rest on answers invented by their author | 236 |
| Research | Taking the coming dividend off a forecast was tried and rejected | The measures got worse: kept as an experiment, not in the engine | 237 |
| Research | Linear models of the discovery engine as scikit-learn; no feature reads the future | Compared on 400 rows with scikit-learn 1.10.0 | 238, 239 |
| Alerts | Dates, full counts and enough decimals in the messages | Cases reproduced by tests | 240 |
| Interface | The home page says whether the exchanges are open; usual ex-dividend days when nothing is announced | 1,071 real payments of 290 stocks compared with the year after | 241, 243 |
| Data | A slow ECB is waited for; a source out of reach is not a doubt about the price | Seen on a new installation | 242, 252 |
| Forecasts | "To review" is said when there is something to look at | 2,368 forecasts of 2,368 asked for a review before | 244 |
| Reliability | An odd request gets an answer | 16,800 odd requests: 52 internal errors → 0 | 246 |
| Data | A price of zero or less is unknown | 4,569 adjusted closes at zero or below in real histories | 247 |
| Simulation | Portfolios driven at random, checked by a ledger kept apart | Months of orders, splits and dividends | 248 |
| Notes | What the user writes in a note stays | 241 words of 916 lost → 0 | 249 |
| Performance | The replayed forecasts of the public record are read once | A regression since 23 December, found by timing every reading again | 250 |
| Security | A webhook only reaches public addresses; rights are read again once a request has arrived in full | Two holes and one race, each shown by a program | 255, 258 |
| Testing | The limits of the rules, by putting errors into the code | 12 errors of 77 noticed by no test → tests added | 254, 257 |
| Data | The diagnostics no longer accuse good prices | 25 stocks accused wrongly of 527 | 260 |
| Risk | A stopped stock no longer hides the risk of the whole portfolio | Reproduced by tests | 261 |
| Research | The discovery study counts what it should | Seven defects of an audit | 262 |
| Interface | Prices under one euro, double clicks, direct access, keys shown once, French without trade jargon | Audits of the client and of the administration pages: 17 defects | 263 to 266, 270 |
| Desktop | The suite passes on Windows and macOS; the application is built, signed for the computer and driven on macOS | Windows: 48 failures of 1,166 tests, then a file without end → 0; macOS: never run → 0 | 267, 268, 272 to 274 |
| Strategies | The cap per position holds when both caps cannot be respected | 39 strategies of 252 over their cap → 0 | 269 |
| Research | The quantitative laboratory can find a signal | Kept 0 by construction → 30, 68 and 26 of 100 real signals, 0 of 700 without signal | 275, 277, 279 |
| Performance | The texts of the interface are downloaded once | 109.6 → 12.5 KB for each address; first visit 203.7 → 197.1 KB | 276 |
| Interoperability | The MCP server works with the official client of the protocol | `ping` refused → answered; yields 216,751 → 6,675 characters | 281 |
| Data | The accounts of French companies come from the official archive | 25 companies of 27 read on GitHub, two years each | 282 |
| Interface | The accounts published by a company, year by year, with the price / earnings ratio | Never shown before | 283 |
| Data | Official releases of the companies count as news: decisions, weekly report, home page | News for five followed stocks of eight instead of none; no conclusion changes | 285, 287 |
| Testing | The pages in Firefox and in the engine of Safari, every week | 37 checks of 37 in both; never run before | 286 |
| Reliability | A decision found again the same day is the current one | Shown the decision in between before | 288 |
| Research | The best GARCH fit; smoothed regime probabilities | 6 fits of 32 far from the best → 0; GARCH rejected again, with a wider margin | 289 |
| Interface | The weekly report can be read in French, the past ones too | English for everybody before | 290 |
| Performance | One language of texts, and files kept by the browser | Slow network: first visit 2,554 → 2,364 ms, next ones 1,178 → 1,016 ms | 291 |
| Reports | The weekly report says what each followed stock did over the week | Absent before | 292 |
| Interface | A refused simulated order says by how much, and which quantity would pass | "Order size" was the whole answer; 0 wrong quantity in 55,000 drawn orders | in the queue |
| Interface | The simulated portfolio beside the market over the same days | +0.35 % alone before; the basket did +6.28 % | in the queue |
| Interface | No table cut on a laptop | 8 at 1,280 px → 0; 30 at 1,024 px → 8 | in the queue |
| Interface | The home page says what each followed stock did over the session and the week | Only the price before | 294 |
| Integrations | An assistant connected through MCP sees why a tool refused, and which stock was not understood | Read with the official client | in the queue |
| Interface | The first page and the page of a decision in plain words | "skill 0.002, 0.010 required" → "+0.2 % over the reference, +1 % needed" | in the queue |
| Performance | A chart is forgotten with its page | Memory of the page after 231 pages: 7.7 MB and rising → 5.1 MB, steady | in the queue |
| Research | A study of the accounts of companies cannot answer yet | Would see 0.038 to 0.049; usual effect 0.009 to 0.033; 30 GB not downloaded | in the queue |
| Research | Calm stocks rise a little more often | Registered first: AUC 0.561, holds; probability worse than the average, not used | in the queue |
| Reliability | The update from 23 December, compared value by value | 2,017 values, 1 different (a time), 0 row lost, 0.6 s | - |
| Reliability | An older AEGIS says that a newer one has used its database | Opened without a word before | in the queue |
| Documentation | What is new since 1.1.0, for the people who use AEGIS | Nothing said it before | in the queue |
| Forecasts | First ranges of a new installation corrected from the start | Airbus 47.4 → 40.3 %, 37.2 with the whole market | in the queue |
| Reliability | A job cut in the middle runs again once its lease has ended | Never before: the forecasts of the evening were lost until the next day | in the queue |
| Reliability | A power cut no longer empties a note; an emptied note comes back with the words of the person | Refused for ever before; first synchronization 129 → 185 ms | in the queue |
| Interface | Long lists on a computer | 207 stocks: first page 25,115 → 4,517 pixels | in the queue |
