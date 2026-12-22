# third_party — external references

## nofx (local copy for consultation)

| | |
|---|---|
| **Repository** | <https://github.com/NoFxAiOS/nofx> |
| **Branch / commit** | `dev` @ `c9f046d16572fb532d6f45baded2b72393a0253a` (2026-12-14) |
| **Licence** | **AGPL-3.0** (see `nofx/LICENSE`) — kept intact |
| **Content** | AI trading terminal (Go + React/TS): Frontier, Autopilot, indicators, providers, MCP |

This copy serves as a **study reference** for the clean-room integration delivered in
AEGIS. It is ignored by Git (`/third_party/nofx/` in `.gitignore`) and is
**never imported** into `src/`, `scripts/` or `tests/`.

### Why this code is not copied into AEGIS

1. **Licence**: nofx is under AGPL-3.0, AEGIS under MIT. Incorporating AGPL code
   would force the whole project under AGPL — a decision explicitly rejected.
2. **Tech stack**: 408 Go files (unusable in a Node runtime without a dedicated
   build chain) and a React/Vite/Tailwind front end (versus the no-framework
   approach of AEGIS).

### What was reimplemented (clean-room, MIT)

| nofx concept | AEGIS equivalent |
|---|---|
| `web/src/utils/indicators.ts` (SMA/EMA/RSI/MACD/Bollinger) | `src/engine/indicators.js` |
| `web/src/components/terminal/KlineChart.tsx` (candlesticks) | `src/engine/chartSeries.js` + "Candlesticks & indicators" card in `src/web/appClient.js` + `GET /api/v1/charts/{ticker}` |
| `api/handler_ai_cost.go` + cost store (total, count, by_model) | `src/engine/aiUsage.js` + `GET /api/v1/ai/usage` + migration `027_llm_calls` |
| LLM client/network patterns (`mcp/`) | `usageRecorder` wired into `src/engine/llm.js` |

Standard formulas and behaviors were studied, then **rewritten**: no line of the AGPL
repository is present in the AEGIS code (the `docs/oss/registry.json` register and
`THIRD_PARTY_NOTICES.md` remain the reference for third parties).

### Updating the reference

```bash
git -C third_party/nofx fetch origin dev
git -C third_party/nofx pull --ff-only origin dev
```
