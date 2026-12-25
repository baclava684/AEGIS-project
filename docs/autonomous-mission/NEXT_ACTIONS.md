# Next actions of the mission

1. A queue runs by itself, one after the other, each only when everything is green: PR 211 (tests 268, 269), then `improvement/quant-backtest-costs` (`pr125.md`), `improvement/testing-decision-references` (`pr126.md`), `improvement/data-discord-tickers` (`pr128.md`, `full-discord.txt`), `improvement/frontend-discord-reasons` (`pr129.md`, `full-reasons.txt`, built on the previous one), `improvement/frontend-unknown-numbers` (`pr130.md`, `full-unknown.txt`, built on the previous one), `improvement/data-macro-state-age` (`pr127.md`, `full-macro2.txt`), `improvement/frontend-earnings-notes` (`pr131.md`, `full-earnings.txt`), `improvement/testing-cpu-time` (`pr132.md`, `full-cpu.txt`). Tools for the next readings: `holes.mjs` (optional values emptied at random), `region.mjs` (one part of a page). If the session was cut: read `full-costs.txt`, `full-macro.txt`, `full-decision.txt` in the scratchpad and the open pull requests. Then the calculations left: `src/engine/chartSeries.js` (20 of 35), `marketQuotes.js` (10 of 17), `discord.js` (12 of 20). Small known point: `fitMarkovRegime` returns a likelihood too low by at most ln 2 (`llf`, `aic`, `bic`), which nothing uses.
   Known limits, not corrected: a message posted before the opening on the day of a split is read in the new shares; a forecast made during that session starts from a history that is not yet restated, until 19:05; a history taken from Stooq gives no splits.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
