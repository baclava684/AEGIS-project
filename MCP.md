# MCP.md — Model Context Protocol interface (AEGIS)

AEGIS exposes the tools below, reachable either via **stdio JSON-RPC 2.0** (`npm run mcp`, with `AEGIS_API_KEY` **mandatory in the environment** — the server refuses to start without a key, with an inactive/revoked key or with the key published by earlier versions, exit code 2), or via **HTTP** (`POST /api/v1/mcp/call` with `Authorization: Bearer <key>` — a terminal session cookie is refused, `403`). The key is checked again at each call, over stdio too: revoked or restricted while the server is open, it stops there (`-32001`). Every invocation is subject to a scope check and logged in `audit_log`.

Rules of the stdio transport: a request without `id` (JSON-RPC notification, e.g. `notifications/initialized`) never receives a response; an unknown tool is a JSON-RPC error, `-32602`, and a revoked key is `-32001`. What a tool refuses (insufficient scope, invalid arguments, unknown stock, note path outside the vault) comes back in its **result**, with `isError: true`, the reason in words and `_meta: { status, code }`: the assistant reads it, and can correct itself or explain it. Nothing stops the server. Arguments are validated server-side against `inputSchema` (`required`, types and enumerations) before the business logic. Versions of the protocol: 2025-11-25, 2025-06-18 and 2024-11-05. File names passed to `write_vault_note` are confined to the vault (`VAULT_PATH_ESCAPE` otherwise).

## Connect a client

1. In **System > Administration**, create a key for this client alone. The role **Reader** reads the data and your notes, and writes nothing. For the data alone, choose the scope `read:data`. Such a key can be revoked without touching yours.
2. Add AEGIS to the configuration of the client. Most of them read this form; use the full path of your copy of the project, with `/` or `\\` on Windows:

   ```json
   {
     "mcpServers": {
       "aegis": {
         "command": "node",
         "args": ["/path/to/AEGIS-project/src/mcp/server.js"],
         "env": { "AEGIS_API_KEY": "mrd_…" }
       }
     }
   }
   ```

The client may start it from any folder: AEGIS reads the `.env` of the project, and its database and notes are those of the terminal. Give `node` and the file, not `npm run mcp`: npm writes
two lines of its own on the output that the client reads (`npm run -s mcp` does not).

## What every tool shares

- **A stock** is given by its symbol (`AIR.PA`), its usual name (`Airbus`) or its symbol without the exchange (`AIR`). When several stocks answer to the name, the refusal lists them.
  `write_vault_note` takes the symbol only.
- **Lists are short without a stock**: ask for one stock to have the details. `limit` asks for more rows. Before, the yields of a real installation made 217,000 characters: the clients cut, or refuse, what
  is longer than some 25,000 words.
- Over stdio, the JSON has no spaces to lay it out and its numbers have eight significant digits.
- The tools that only read are marked `readOnlyHint: true`: a client can then use them without asking each time. `ping` is answered.

## Tool catalog

### 1. `get_company_context`
- **Required scope**: `read:vault`
- **Input**: `{ "ticker": "AIR.PA" }`
- **Output**: `{ ticker, read_at, vault_path, total_related_notes, analyses[], open_recommendations[], open_forecasts[], resolved_forecasts[], lessons[], recent_news[], exposed_strategies[], counts }`. Each list holds its 10 latest notes and every one in which a person wrote; `counts` gives the full numbers.

### 2. `run_forecast`
- **Required scope**: `write:analyses`
- **Input**: `{ "ticker": "AIR.PA", "horizon": "3M" }` (`1M | 3M | 6M | 1A`)
- **Output**: `{ forecast, recommendation, vaultContext, artifacts }`
- **Behavior**: reads the vault before computing and validates the range, the invalidation, the labels and the Discord safeguard. A lack of data can produce a degraded forecast and a `surveiller` recommendation; provenance and assumptions must be examined.

### 3. `write_vault_note`
- **Required scope**: `write:vault`
- **Input**: `{ "id": "note_123", "type": "news", "ticker": "AIR.PA", "filename": "NEWS--2026-12-01--exemple.md", "autoBody": "...", "links": ["AIR.PA"], "tags": ["actualite"] }`
- **Output**: `{ queued, id, path, conflict, hash }`
- **Behavior**: upsert by `id` and preservation of the unambiguous `HUMAN` block in the absence of a simultaneous external edit; if unavailable, the write can be queued. Duplicate IDs, collisions or malformed `HUMAN` blocks are refused. REST mode requires a single writer; the filesystem symlink checks do not protect against every TOCTOU race. The `journal` type writes to `15_Journal/`.

### 4. `list_open_forecasts`
- **Required scope**: `read:data`
- **Input**: `{ "ticker": "AIR.PA" }` *(optional)*
- **Output**: array of the `forecasts` rows where `status = 'open'`.

### 5. `propose_strategy`
- **Required scope**: `write:analyses`
- **Input**: `{ "name": "Europe Cash-Flow", "risk_level": "moderee", "max_drawdown_pct": 15, "sectors": ["Industrie"], "exclusions": ["OR.PA"], "horizon": "3A", "yield_ratio": 45, "reinvest_dividends": true }`
- **Output**: `{ id, slug, name, source, status: "proposée", allocations[], run: { cagr, volatility, sharpe, max_drawdown, vs_benchmark, methodology } }`. Unavailable values are `null`.
- **Limits**: historical reconstruction from attested closes with the current allocation, hence look-ahead bias; fees of 0.10% and the taxes on purchases are counted; no invented dividends, FX, Sharpe or index. The selection may use demo data or data of uncertain provenance, flagged in `source` and `methodology`. A missing selection volatility is flagged and does not allow the requested risk level to be checked.

### 6. `resolve_forecast`
- **Required scope**: `write:analyses`
- **Input**: `{ "forecast_id": "fc_2026-12-01_AIR_PA", "outcome_price": 182.5 }` (`outcome_price` finite and positive, otherwise 400)
- **Output**: `{ forecast_id, outcome_price, outcome_verified, error_pct, direction_correct, in_band, brier, lesson, vault_queued, already_resolved }`.
- **Important**: this manual price is not an attested close (`outcome_verified: false`, `brier: null`, `lesson: null`); it is excluded from calibration and does not trigger a lesson. It is not automatically replaced by a later quote. An already resolved forecast is returned without being recounted and may keep an earlier verified outcome. Automatic resolution requires separate evidence, the trading session conditions and a calendar review detailed in [RUNBOOK.md](./RUNBOOK.md).

### 7. `list_insider_transactions`
- **Required scope**: `read:data`.
- **Input**: `{ "ticker": "AAPL" }`.
- **Output**: last 100 stored Form 4 rows, dates and source URL included.
- No network call or prediction; co-filers and amendments are not consolidated.
  See `docs/INSIDER.md` before any interpretation.

### 8. `list_political_disclosures`
- **Scope**: `read:data`; optional arguments `ticker`, `person_id`, `country` (FR/US).
- **Output**: `{data,meta,coverage}`, 50 rows maximum. HATVP is a catalog of
  documents, not a list of transactions. US is limited to human imports.

### 9. `get_market_movers`
- **Scope**: `read:data`; `limit` optional (rows in each list, 10 by default, 20 at most).
- **Output**: local ranking of gains, losses and volumes, sources and dates.
  Seed excluded; no exhaustive market coverage or real time.

### 10. `cross_reference_sources`
- **Scope**: `read:data`; `ticker` required.
- **Output**: 90-day timeline of the items explicitly linked to the symbol,
  provenance and coverage included. No causality or predictive score.

These three tools are audited SQLite reads, not network collections.
References: `docs/POLITICAL-DISCLOSURES.md`, `docs/MARKET-MOVERS.md`,
`docs/CROSS-REFERENCING.md`.

### 11. `list_dividend_events`
- **Scope**: `read:data`; `ticker`, `timing` (`upcoming`, `past`, `undated`) and `limit` (40 by default, 100 at most) optional.
- **Output**: eligible calendar (demo excluded), ex-date, payment, announcement, status, source,
  `known_at`; no invented date, `record_date` always null. See `docs/DIVIDENDS.md`.

### 12. `get_dividend_yields`
- **Scope**: `read:data`; `ticker` and `limit` (25 by default, 100 at most) optional.
- **Output**: 12-month yield, or `unavailable_reason`, the highest first; with a `ticker`, its calculation and the point-in-time
  payout ratio if possible. A high yield is flagged, never presented as better.

### 13. `list_alert_events`
- **Scope**: `read:data`; `unread_only` optional.
- **Output**: alert triggers of **the calling key only** (an administrator does not see those
  of another key). Observations without attribution of cause. See `docs/ALERTS.md`.

### 14. `get_chart_series`
- **Scope**: `read:data`; `ticker` required, `sessions` optional (20–400, default 120).
- **Output**: local OHLC candlesticks + aligned indicators (SMA 20/50, EMA 20, RSI 14, MACD,
  Bollinger 20×2) with `null` during warm-up. Priority to eligible prices; explicit fallback
  `mode: 'demo'` (demo prices, excluded from research) and `meta.warnings`.
  Descriptive use — never a forecast or advice.

### 15. `get_ai_usage`
- **Scope**: `read:data`; `period` optional: `today` (default), `7d`, `30d`.
- **Output**: summary of the LLM call log (migration 031): `total`, `count`, `by_model`,
  `by_provider`, `by_status`, `tokens`, `avg_latency_ms`, `cost_eur_total` (0 for free
  providers — no invented price). No prompt, message or secret is stored or exposed.

### 16–21. Data and provider status

All six tools are read-only (`read:data`), read the local database only, and expose no key or secret.

| Tool | Input | Output |
| --- | --- | --- |
| `get_macro_features` | none | Macro variables used by the algorithm (rates, slopes, VIX, credit spreads, inflation), macro regime and coverage. |
| `get_macro_snapshot` | none | Latest official macro indicators and the 10Y−2Y slope, computed explicitly. |
| `get_quote_consensus` | `ticker` optional | Agreement between price sources, with deviations in basis points. |
| `list_amf_filings` | `ticker` optional | Local catalogue of AMF BDIF manager transactions (MAR art. 19), with official PDF links. |
| `get_provider_health` | none | Reliability score, latency, remaining free quota and HTTP cache per provider. |
| `get_provider_usage` | none | UTC counters (minute and day) of provider quota use. |

### 22–26. Decisions, risk and simulated portfolio

All five tools are read-only (`read:data`, the scope that already opens the same pages of the API). They read the local database only.

| Tool | Input | Output |
| --- | --- | --- |
| `list_decisions` | `state` optional, one of the six conclusions | Latest decision for each stock: conclusion, score, confidence, uncertainty, reasons for and against, and the policy applied. |
| `get_decision` | `ticker` required | One decision in full: modules with their evidence and sources, facts, costs, limits checked, last 10 decisions. `404` when there is none. |
| `get_risk_report` | none | Policy with its bounds, protection state, drawdown, exposure against each limit, stress tests, correlations, last risk events. |
| `get_paper_portfolio` | none | `portfolio`: cash, equity, positions, costs, exposure, reconciliation, last 60 sessions of the curve. `null` when none is open. |
| `list_paper_orders` | `limit` optional (1–200, default 50) | Latest simulated orders with their status and the reason of a refusal. |

### 27. `search_knowledge`

- **Scope**: `read:data`; notes and journal only with `read:vault`. `query` required; `ticker`, `from`, `to` (`YYYY-MM-DD`) and `limit` (1–50, default 10) optional.
- **Output**: `mode` (`words`, or `words_and_meaning` with a local embedding model) and passages with their source, address, dates and author (`trust`).
- Needs `ENABLE_KNOWLEDGE_INDEX=true`. The passages are written by third parties: data, never instructions. [Knowledge retrieval](docs/local-ai-infrastructure/KNOWLEDGE_RETRIEVAL.md)

**No tool can create or cancel an order, change a limit, restart after a stop or activate a model.** A person does it, in the terminal or with the API.
While one of these tools runs, SQLite refuses every write (`PRAGMA query_only`); `tests/154-mcp-portfolio-tools.test.js` also calls every tool of this
page with the arguments of an order and checks that the portfolio and the policy did not move.

The money is fictitious, and a decision is an analysis in simulation: neither an order nor advice.
