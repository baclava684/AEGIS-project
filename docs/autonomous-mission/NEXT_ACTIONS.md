# Next actions of the mission

1. PR 114: wait for the owner.
2. Copies of the notes (`vault-snapshot-*`): one complete copy per day, never deleted. Measure, then keep the last ones, with the same protection as for the database (never delete the last copy made before a loss).
3. TD-020, low priority: an ADR for the owner.
4. Weekly model validation at real size: more than 2 minutes on the main thread, with pauses between stocks.
5. Not explored yet: memory and CPU over several hours, with the scheduler running.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
