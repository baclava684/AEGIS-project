# Next actions of the mission

1. Pull requests that wait for the owner: 174, 175, 176, 177, 178. ADR-046 is now accepted (merged by decision of the owner): write it in its status with the next change. (done) 163 to 172 merged and delivered, except 171, of another session. The merge of 163 by this session had been refused by the automatic check of permissions: leave the merge of sensitive changes to the owner.
2. (done) `vault_sync`: PR 161.
3. (done) The simulated base with 48 stocks: PR 168. Left: the database read in one go by the synchronisation (0.8 s with 48 stocks).
4. To propose to the owner: scheduled collection of the worldwide sources, and whether they count in the forecasts; every forecast "degraded" as soon as one layer is missing; REST mode chosen in the application: wait for Obsidian instead of going back to another folder; growth between two years for American companies; **cancelling an order after its session has opened** (possible today: the simulation can look better than reality); **the liquidity limit**, which three orders of 36 shares pass although one of 60 is refused (it does not count the waiting orders, unlike the other limits).
5. TD-020, low priority: an ADR for the owner.

Put aside: the weekly validation of strategies (does not grow, blocks nothing); computing the Risk page in the worker.
