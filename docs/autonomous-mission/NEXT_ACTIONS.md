# Next actions of the mission

1. PR 115 and PR 124: wait for the owner. Before a merge: merge `main` into the branch, and every check again.
2. PR 126: merge when every CI job is green (`merge.sh 126 improvement/data-alerts-after-split`), then check the delivery.
3. Discover: what the catch-up costs with 500 stocks and the live sources; other settings typed in prices; import of data (wrong units, wrong currency).
4. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
