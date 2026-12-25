# Next actions of the mission

1. A queue runs by itself: `queue4.tsv` in the scratchpad (branch, name, text, title, number of the pull request if it is open). Complete runs by `tools/run4.sh`, results in `q-<name>.txt`; pull requests by `tools/open4.sh`, in order, each only when everything is green. In it: `performance-client-weight`, then PR 227 and PR 228, which contain it. To add a branch, add its line. Both scripts stop after two hours: start them again if needed.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
