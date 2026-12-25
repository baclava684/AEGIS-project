# Next actions of the mission

1. 196 then 197 merge by themselves. `improvement/data-earlier-splits` (`f1e8d71`, on top of 197): open the pull request once its full run is green (text `pr111.md` in the scratchpad; say that the two remarks of the review are applied and that the review did not read them again).
   Known limits, not corrected: a message posted before the opening on the day of a split is read in the new shares; a forecast made during that session starts from a history that is not yet restated, until 19:05; a history taken from Stooq gives no splits.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
