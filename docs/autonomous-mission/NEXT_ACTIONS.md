# Next actions of the mission

1. A queue runs by itself. `queue.tsv` in the scratchpad lists the complete runs (`tools/q-run.sh`, results in `q-<name>.txt`); `queue3.tsv` lists the pull requests in their order (`tools/q-open3.sh`, after 220 and 221), each opened and merged only when everything is green. Order: `performance-rest-vault` (PR 220), `testing-recorded-answers`, `quant-small-universe`, `frontend-unknown-numbers`, `frontend-long-sync`, `quant-study-taxes`, `reliability-command-line`, `reliability-full-drive`. The second, third and sixth are stacked. To redo one, add its line again under another name in both files.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
