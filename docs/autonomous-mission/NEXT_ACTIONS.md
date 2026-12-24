# Next actions of the mission

1. PR 114 and PR 115: wait for the owner.
2. Check that the delivery of `414c5e7` succeeded. PR 114 and PR 115 will need `main` merged in, and every check again, before a merge.
3. Discover: `hasVerifiedClose` and `quantile` are the next hot spots of the engine; other Status-like pages where a reason is recorded but not shown.
4. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
