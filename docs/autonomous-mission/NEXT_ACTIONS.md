# Next actions of the mission

1. `improvement/quant-growth-one-year` (`ff40287`): open the pull request once the last review approves it. 192 and 193 merge by themselves.
   Decided not to do: recording the splits announced at the first loading of a history. The same table adjusts the simulated portfolio, and a split already recorded would no longer be applied to the positions. The gain is small: a European company that split its share in the year before it was followed.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. (done) The proposals to the owner are decided: see WORK_LOG, 25 December, 01:45. Left to them, because it needs an account or an address: a Tiingo key ever used?
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
