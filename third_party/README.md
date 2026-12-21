# third_party — références externes

## nofx (copie locale de consultation)

| | |
|---|---|
| **Dépôt** | <https://github.com/NoFxAiOS/nofx> |
| **Branche / commit** | `dev` @ `c9f046d16572fb532d6f45baded2b72393a0253a` (2026-12-14) |
| **Licence** | **AGPL-3.0** (voir `nofx/LICENSE`) — conservée intacte |
| **Contenu** | Terminal de trading IA (Go + React/TS) : Frontier, Autopilot, indicateurs, fournisseurs, MCP |

Cette copie sert de **référence d'étude** pour l'intégration clean-room livrée dans
Méridien. Elle est ignorée par Git (`/third_party/nofx/` dans `.gitignore`) et n'est
**jamais importée** dans `src/`, `scripts/` ni `tests/`.

### Pourquoi ce code n'est pas copié dans Méridien

1. **Licence** : nofx est en AGPL-3.0, Méridien en MIT. Incorporer du code AGPL
   forcerait tout le projet sous AGPL — décision explicitement écartée.
2. **Pile technique** : 408 fichiers Go (inutilisables dans un runtime Node sans
   chaîne de build dédiée) et un frontend React/Vite/Tailwind (vs le zéro framework
   de Méridien).

### Ce qui a été réimplémenté (clean-room, MIT)

| Concept nofx | Équivalent Méridien |
|---|---|
| `web/src/utils/indicators.ts` (SMA/EMA/RSI/MACD/Bollinger) | `src/engine/indicators.js` |
| `web/src/components/terminal/KlineChart.tsx` (chandeliers) | `src/engine/chartSeries.js` + carte « Chandeliers & indicateurs » dans `src/web/appClient.js` + `GET /api/v1/charts/{ticker}` |
| `api/handler_ai_cost.go` + store de charges (total, count, by_model) | `src/engine/aiUsage.js` + `GET /api/v1/ai/usage` + migration `027_llm_calls` |
| Patterns client/réseau LLM (`mcp/`) | `usageRecorder` branché dans `src/engine/llm.js` |

Formules standard et comportements étudiés, puis **réécrits** : aucune ligne du dépôt
AGPL n'est présente dans le code de Méridien (le registre `docs/oss/registry.json` et
`THIRD_PARTY_NOTICES.md` restent la référence pour les tiers).

### Mettre à jour la référence

```bash
git -C third_party/nofx fetch origin dev
git -C third_party/nofx pull --ff-only origin dev
```
