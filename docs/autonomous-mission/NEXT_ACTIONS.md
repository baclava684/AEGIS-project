# Next actions of the mission

1. A queue runs by itself: `queue4.tsv` in the scratchpad for the complete runs (`tools/run4.sh`, results in `q-<name>.txt`), `queue5.tsv` for the pull requests (`tools/open4.sh`), in order, each only when everything is green. In it (`queue6.tsv`, except the last, to be added once its review is read): `quant-dividend-experiment` (PR 237), `testing-all-features`, `quant-discovery-models`, `frontend-alert-text-details`, `frontend-market-hours`, `data-slow-ecb`, `frontend-dividend-rhythm`, `quant-review-flag` (under review). Each contains the previous one. The review of the first and of the third is done, and its points are corrected. To add a branch, add its line to both. The scripts stop after two hours: start them again if needed.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
