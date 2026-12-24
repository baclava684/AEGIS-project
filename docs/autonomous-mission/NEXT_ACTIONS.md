# Next actions of the mission

1. PR 115 and PR 120: wait for the owner. Before a merge: merge `main` into the branch, and every check again.
2. Check that the delivery of `37339a7` succeeded. With the next change: in `tests/191-access-rights.test.js`, the comment names `check:contracts`; the list of routes is kept complete by `tests/78-repo-hygiene.test.js`.
3. Discover: price alerts after a split (once PR 120 is decided); currencies of the stocks held (USD, GBp); what a delisted or renamed stock becomes.
4. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
