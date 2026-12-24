# Next actions of the mission

1. PR 115 and PR 124: wait for the owner. Before a merge: merge `main` into the branch, and every check again.
2. PR 127: merge when every CI job is green (`merge.sh 127 improvement/performance-backup-aside`), merge `main` into PR 124, then check the deliveries of `24943ba` and of this one.
3. Discover: pauses of 0.7 s in the weekly validation of the forecasts; import of data (wrong units, wrong currency); other settings typed in prices.
4. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
