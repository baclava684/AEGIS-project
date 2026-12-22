# ADR-008: Opt-in network connectors and idempotent Discord synchronization

- **Status**: Accepted
- **Date**: 2026-12-02

## Context
`ENABLE_LIVE_FETCH=true` had no effect: all seven adapters read the local database. The `discord_ingest` job was a no-op and the `DISCORD_BOT_TOKEN` / `DISCORD_EXPORT_PATH` variables were unused, even though ADR-005 allowed two legitimate accesses.

## Decision
- **Live adapters** (`src/ingestion/live.js`), used only if `ENABLE_LIVE_FETCH=true`:
  - prices: CSV (URL template `QUOTES_PRIMARY_URL`) and `chart` JSON (`QUOTES_FALLBACK_URL`), with symbol conversion (`AIR.PA` → `air.fr`);
  - news: three independent RSS/Atom feeds (`NEWS_RSS_1..3`), ticker detection, heuristic and deterministic sentiment and impact, stable identifier by `guid`/link;
  - dividends and earnings: licensed JSON feeds declared by the user (`DIVIDENDS_FEED_*`, `EARNINGS_FEED_*`).
- **Pure parsers**: no network dependency in tests; adapters receive `fetch` by injection. An unconfigured feed raises an explicit error (handled by the circuit breaker and degraded mode) — no data is invented.
- **Idempotent persistence**: `persistNews`, `persistDividends`, `persistEarnings` write on business keys (id, ticker + fiscal year + label, ticker + period) and ignore unknown tickers.
- **Discord synchronization** (`src/engine/discordSync.js`):
  - `authorized_export`: reads a local JSON export (array, `{ messages }` object or DiscordChatExporter), idempotent by `source_message_id` (partial unique index, migration `002`);
  - `bot_official`: incremental read of the Discord API with `DISCORD_BOT_TOKEN` and a `last_message_id` cursor per channel;
  - automatic resolution of open signals that have matured, with the latest available close;
  - without configuration, the job stays silent (trade-off A5) and logs that absence.
- **Provenance**: each data item brought back carries its source (`quotes_primary:stooq-csv`, `discord:<slug>`, …).

## Consequences
- The deterministic local mode (`ENABLE_LIVE_FETCH=false`) remains the default: tests and the demo make no network calls.
- The same Discord export can be re-read without risk of duplicates or of recounting contributors.
