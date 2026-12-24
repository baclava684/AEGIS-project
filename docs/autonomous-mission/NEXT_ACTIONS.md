# Next actions of the mission

1. PR 115: wait for the owner. Before a merge: merge `main` into the branch, and every check again.
2. PR 129: merge when every CI job is green (`merge.sh 129 improvement/performance-first-results`), then check the deliveries of `7e5c8ee` and of this one.
3. Discover: the same first collection with the list of the Paris market (600 stocks); a source that does not answer costs 80 to 120 s each time; dividends of London stocks.
4. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
