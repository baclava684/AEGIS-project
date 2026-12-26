# Next actions of the mission

1. A queue runs by itself: `queue8.tsv` in the scratchpad for the complete runs (`tools/run4.sh`, results in `q-<name>.txt`), `queue9.tsv` for the pull requests (`tools/open4.sh`), in order, each only when everything is green; both stop after two hours at most and are started again with a new file. In it: `testing-split-days`, `security-rights-at-the-end`, `reliability-notes-watcher`, `reliability-true-diagnostics`. Each contains the previous one.
   Then the discovery study (`npm run discover`), seven findings of the audit of 26 December to correct: dates shared by all stocks, "long_short" that never sells short, p-values too small at long horizons, baseline that depends on names, holdout prices in the validation, second run on the same base, sign per fold. One review for these and for `quant-stopped-stock-risk`.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
