# Built-in strategy assistant

Date: December 15, 2026 · migration `020_strategy_assistant` · specification §5.7.

## Before / after

**Before**: `POST /api/v1/strategies/propose` accepted structured constraints; the lab accepted
experiment parameters. No conversational path linked an idea expressed in everyday language
to the data, components and experiments; no conversation was kept.

**After**:

- `src/engine/assistant.js` (**deterministic** mode, no external language model: `ENABLE_LLM=false` remains
  the default and no sending of data to a third party is added):
  - FR/EN keyword understanding: only stocks and sectors **present in the database**, exclusions,
    risk, horizon, maximum loss, hypothesis families (momentum, mean reversion, volatility, dividends);
  - required data **measured**: eligible prices and dividends (demo/unverified excluded and counted),
    period covered, threshold of 120 prices to propose an experiment;
  - proposed configuration, explicit assumptions, missing information (default values flagged);
  - proposed actions (`save_strategy`, `run_experiment`) **never executed without confirmation**;
  - any request for a real order or a broker is refused (the project's execution boundary).
- Execution on confirmation by the real components: `proposeStrategy` (saved strategy) and the
  research engine (`research.run`, attested data only, quota of 4 runs/hour, scope `research:run`).
  Atomic reservation (`running`): a double confirmation executes only once; a scope or quota refusal
  leaves the action confirmable.
- Per-key persistence: conversations, messages, actions and results (`assistant_*`), strict isolation (404).
- `/api/v1/assistant/*` API (5 routes, `openapi.yaml`), `/assistant` page (subsection of Strategies), FR/EN.
- Cross-cutting fix: content links without a class styled globally (the browser's default blue
  failed AA contrast in the dark theme).

## Verification

- `node --test tests/64-assistant.test.js`: analysis (unknown stock never invented, exclusions, risk, horizon,
  max loss, families, order refusal), API 401/404 (isolation), demo prices → no experiment,
  no save before confirmation, single confirmation (409), strategy actually saved,
  experiment refused without `research:run` then still confirmable, rejection, experiment **actually executed** by
  the engine (recorded in `research_experiments`), audit.
- `tests/browser/assistant.cjs`: conversation creation, analysis, insufficient data flagged,
  confirmation refused without a write then accepted, real order refusal; axe WCAG 2.2 AA, 1440/390 px,
  light and dark themes — `docs/verification/assistant-browser.json`.

## Importing a pasted Discord message (§5.8, 15/12/2026)

**Before**: the assistant accepted only written ideas; a Discord message could be examined only by
copying its text as an idea, without keeping an origin or flagging what it claims without evidence.

**After**: `POST /api/v1/assistant/imports/discord` (scope `write:analyses`, `/assistant` page, link from
"Discord ideas") creates a dedicated conversation.

- **Origin kept** (migration 021, table `assistant_imports`): full original text (≤ 4,000
  characters), message link if provided (only `https://discord.com/channels/…/…/…` links and the
  `ptb.`, `canary.`, `discordapp.com` variants are accepted), server, author and publication date if
  provided — never guessed, otherwise "Missing data" —, import date and importer always.
- **No access to Discord**: nothing is read from a server, the link is never opened, links quoted in the
  message are displayed as non-clickable text. The two automatic ingestion paths remain the official
  bot and the authorized export (`src/engine/discordSync.js`).
- **Deterministic extraction** (`src/engine/discordImport.js`): locally tracked symbols and symbols cited
  but unknown (never added), direction (buy, sell, short sale, contradictory, unspecified — "long
  term" is a horizon, not a position), entry/stop/target levels with the original text,
  entry and exit conditions, links.
- **Checks**: contradictions (buy and sell in the same message, stop or target on the wrong side of
  the entry, several entries), unverifiable promises ("guaranteed", "x10", "to the moon"…), levels more
  than 50% from the latest local eligible price (flagged, never corrected), missing information (stop,
  exit, horizon, entry, direction), possible biases (selection, no verified track record for the author — the
  threshold n ≥ 20 concerns only synchronized authorized sources —, gap between historical test and
  real execution), close existing strategies (shared sectors, stock cited in the name).
- **Status**: always "Not validated" on import. Verification is derived from real actions:
  "No experiment executed", "Experiment in progress", "Tested by experiment" (experiment
  identifiers listed). The decision to save remains a `save_strategy` action confirmed by the user.
- **Audit**: action `assistant_discord_import` with the origin identifier and the presence of a link; neither the
  text nor the author is copied into the audit log.

Verification: `tests/69-discord-import.test.js` (validation, extraction, local prices, HTTP 401/403/400/201,
isolation per key, body > 8 KiB, audit without text); `tests/browser/discord-import.cjs` (Chromium + axe,
1440/390 px, light/dark: 4/4, HTML tag from the message displayed as text, no quoted link clickable).

## Limitations

- Keyword understanding: no fine-grained interpretation, no multi-turn dialogue (each message is
  analyzed alone). An optional LLM integration (narration only, disabled by default) remains to be decided.
- Conversation export delivered (`GET …/conversations/{id}/export?format=md|json`, links on the page, owner
  only, escaped Markdown); no PDF export.
- Discord import: pattern-based extraction (common French/English); an unusual phrasing may
  evade the levels or the direction — the original text remains displayed alongside for review. No batch import.
- An action left `running` after an abrupt stop is not re-executed automatically (visible, to be relaunched).
