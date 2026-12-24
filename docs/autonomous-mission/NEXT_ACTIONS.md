# Next actions of the mission

1. PR 115 and PR 136: wait for the owner. Before a merge: merge `main` into the branch, and every check again.
2. Check the deliveries of `47525db` and `9ffd60a`. Close of the day before between the opening and the moment Yahoo fills the bar: decide once the length of this window is known (`watch-bars.txt`).
3. Once PR 136 is decided: scheduled collection of the worldwide sources (see DISCOVERIES.md), and whether they count in the forecasts.
4. Data page: "never called" for sources that were called.
5. Read the remaining pages with real data: Risk and Simulation with a portfolio, Alerts, Research; and in English.
6. European reports read without giving any figure are downloaded again at each round (20 MB each).
7. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
