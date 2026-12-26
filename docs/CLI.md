# `aegis` CLI

Consultation and scripts from a terminal, **read-only** on the local database: no writes, no
network calls, no orders. Logic: `src/cli/aegis.js` (tests: `tests/115-cli.test.js`); executable:
`bin/aegis.js` (declared in `package.json` → `bin`).

Operations that write (backup, deferred restore, import, purge, studies) are launched
from the application, page `/operations` (see `RUNBOOK.md`, section 4).

```bash
npm run cli -- status
```

```bash
node bin/aegis.js forecasts --ticker MC.PA --format csv > forecasts-mc.csv
```

| Command | Content | Formats |
|---|---|---|
| `status` | Database, companies, real prices and last trading session, forecasts (those of the demo are counted apart), jobs in difficulty (last run), SQLite snapshots | `table`, `json` |
| `forecasts [--ticker T] [--status open\|resolved] [--limit N]` | Published forecasts (demo excluded): P10/P50/P90, outcome, within the band | `table`, `json`, `csv`, `excel` |
| `track-record` | Public track record: P10–P90 coverage, correct direction next to the constant rule and balanced accuracy, track record fingerprint | `table`, `json` |
| `company <TICKER>` (or its usual name: `company Airbus`) | Last attested close, open forecasts, next dividend, latest AMF publication | `table`, `json` |
| `ask "<text>"` | Deterministic research assistant (`buildProposal`): recognized stocks and sectors, available data, missing items, proposed actions **not executed**, brief of the stocks mentioned | `table`, `json` |
| `report [--week YYYY-Www]` | Weekly report (latest by default), as on the Reports page; its second line says when it is incomplete | `markdown`, `json` |

Common options: `--db <path>` (default `DB_PATH`, then `./data/aegis.db`), `--format`, `--version`, `help`.
Exit codes: `0` success, `1` execution error (database missing, unknown stock…), `2` invalid usage.

Limits: `ask` does not answer free-form questions (no LLM is called); it analyzes an idea by keywords
like the terminal assistant. Numbers in `table` output are formatted for reading; use `json` or `csv`
to process them in a script. No output is investment advice.

## Maintenance commands

The commands that write (`npm run migrate`, `db:backup`, `db:restore`, `admin:key`, `import:market`, `backfill`…) say how they are written with `--help`:

```bash
npm run backfill -- --help
```

An option that does not exist, or an empty one, is refused before anything is done. Exit code: 0 done, 1 failed, 2 badly written. A failure is one sentence;
`AEGIS_TRACE=1` adds the trace of the program, for a developer.
