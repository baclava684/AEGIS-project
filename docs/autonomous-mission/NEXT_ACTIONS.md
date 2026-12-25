# Next actions of the mission

1. A queue runs by itself: `queue.tsv` in the scratchpad (branch, name, text of the pull request, title), complete runs by `tools/q-run.sh` (results in `q-<name>.txt`), pull requests by `tools/q-open.sh`, in order, each only when everything is green. In it: `improvement/testing-cpu-time`, `improvement/frontend-discord-reasons`, `improvement/frontend-unknown-numbers` (built on the previous one), `improvement/data-macro-state-age`, `improvement/frontend-earnings-notes`. Then `improvement/quant-backtest-taxes` (`pr133.md`, reviewed and corrected). To redo one, add its line again. If the session was cut, start both scripts again and look at the open pull requests first. **In the first days of January 2027:** look at the final text of the Italian budget (tax on purchases 0.2 % → 0.4 %) and of the French one (0.4 % kept or 0.5 %), then `config/purchase-taxes.json`. Tools for the next readings: `holes.mjs`, `holes-text.mjs` (optional values emptied at random), `region.mjs` (one part of a page). Small known point: `fitMarkovRegime` returns a likelihood too low by at most ln 2, which nothing uses. Calculations left in the ranking: `chartSeries.js`, `marketQuotes.js`.
   Known limits, not corrected: a message posted before the opening on the day of a split is read in the new shares; a forecast made during that session starts from a history that is not yet restated, until 19:05; a history taken from Stooq gives no splits.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
