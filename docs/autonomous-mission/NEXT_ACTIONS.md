# Next actions of the mission

1. PR 110: wait for the owner.
2. TD-020, low priority: an ADR for the owner.
3. Weekly model validation at real size: more than 2 minutes on the main thread, with pauses between stocks.

Not explored yet, to be measured before deciding anything:

4. A computer that goes to sleep during a job; the vault folder removed or unplugged while AEGIS runs.
5. Memory and CPU over several hours, with the scheduler running.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
