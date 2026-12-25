# Next actions of the mission

1. Merge 189 once the owner agrees. 
   Next piece of work: seven browser checks are run by nothing (`alerts`, `dividend-alerts`, `dividends`, `dividends-month`, `sec-diagnostics`, `sec-queue-review`, `site-pages`). They need data prepared by hand: give `scripts/check-browser.js` a step that prepares it, see which still pass, and remove what `aegis-pages.cjs` already covers.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. The database is no longer read in one go: PR 184. Left: about 0.25 s to look at the state of 38,000 files, under the lock.
4. To propose to the owner: scheduled collection of the worldwide sources, and whether they count in the forecasts; every forecast "degraded" as soon as one layer is missing; REST mode chosen in the application: wait for Obsidian instead of going back to another folder; growth between two years for American companies; **cancelling an order after its session has opened** (possible today: the simulation can look better than reality); **the liquidity limit**, which three orders of 36 shares pass although one of 60 is refused (it does not count the waiting orders, unlike the other limits).
5. TD-020, low priority: an ADR for the owner.
6. (done) The parts that no audit had read: `alpha158.js`, GARCH, `tpe.js`, interval of the strategies. Nothing wrong. `factormodel.js` only serves a developer script.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
