# Next actions of the mission

1. A queue runs by itself: `queue8.tsv` in the scratchpad for the complete runs (`tools/run4.sh`, results in `q-<name>.txt`), `queue9.tsv` for the pull requests (`tools/open4.sh`), in order, each only when everything is green; both stop after two hours at most and are started again with a new file. In it: `reliability-notes-watcher` (PR 259), `reliability-true-diagnostics`. Each contains the previous one.
   Under review: `quant-stopped-stock-risk` (text `pr174.md`), `quant-discovery-study` (text `pr175.md`); put `@@REVIEW@@` in both texts, then add them to `queue9.tsv`.
   An audit of the knowledge index, the command centre and the official accounts is running (subagent).
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
