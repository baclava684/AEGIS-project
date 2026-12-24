# Next actions of the mission

1. Merge 146, 147, 148, then `improvement/data-us-accounts` and `improvement/frontend-assistant-delete`. Leave `improvement/security-mcp-revoked-key` and `improvement/reliability-compressed-backups` to the owner.
2. Private notes are given to a key without `read:vault` by `run_forecast` (MCP) and `POST …/analyze`: add to the pull request of the MCP key once 148 is merged.
3. To propose to the owner: scheduled collection of the worldwide sources (see DISCOVERIES.md), and whether they count in the forecasts.
4. Read the end of the simulated year (`year.txt`), then the pages with its data.
5. European reports read without giving any figure are downloaded again at each round (20 MB each).
6. To propose to the owner: every forecast is "degraded" as soon as one layer is missing, for example when a stock had no regulatory news.
7. TD-020, low priority: an ADR for the owner.

Put aside: computing the Risk page in the worker. It would slow down every small portfolio to save 0.4 s on those of 20 positions.
