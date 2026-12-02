# MCP.md — Interface Model Context Protocol (Méridien)

Méridien expose 6 outils sécurisés, accessibles soit via **stdio JSON-RPC 2.0** (`npm run mcp`, avec `MERIDIEN_API_KEY` **obligatoire dans l'environnement** — le serveur refuse de démarrer sans clé ou avec une clé inactive/révoquée, code de sortie 2), soit via **HTTP** (`POST /api/v1/mcp/call` avec `Authorization: Bearer <key>` — une session cookie du terminal est refusée, `403`). Toute invocation est soumise à vérification de scope et journalisée dans `audit_log`.

Règles du transport stdio : une requête sans `id` (notification JSON-RPC, ex. `notifications/initialized`) ne reçoit jamais de réponse ; une erreur métier (outil inconnu `-32000`, scope insuffisant `-32002`, chemin de note refusé) est renvoyée en erreur JSON-RPC sans interrompre le serveur. Les noms de fichiers passés à `write_vault_note` sont confinés au vault (`VAULT_PATH_ESCAPE` sinon).

## Catalogue des outils

### 1. `get_company_context`
- **Scope requis** : `read:vault`
- **Entrée** : `{ "ticker": "AIR.PA" }`
- **Sortie** : `{ ticker, read_at, vault_path, total_related_notes, analyses[], open_recommendations[], open_forecasts[], resolved_forecasts[], lessons[], recent_news[], exposed_strategies[] }`

### 2. `run_forecast`
- **Scope requis** : `write:analyses`
- **Entrée** : `{ "ticker": "AIR.PA", "horizon": "3M" }` (`1M | 3M | 6M | 1A`)
- **Sortie** : `{ forecast, recommendation, vaultContext, artifacts }`
- **Garantie** : lit obligatoirement le vault avant calcul, valide la fourchette P10–P90, l'invalidation, les 3 étiquettes épistémiques et le garde-fou Discord.

### 3. `write_vault_note`
- **Scope requis** : `write:vault`
- **Entrée** : `{ "id": "note_123", "type": "news", "ticker": "AIR.PA", "filename": "NEWS--2026-12-01--exemple.md", "autoBody": "...", "links": ["AIR.PA"], "tags": ["actualite"] }`
- **Sortie** : `{ queued, id, path, conflict, hash }`
- **Garantie** : upsert idempotent par `id`, préservation octet pour octet du bloc `HUMAN`. Le type `journal` écrit dans `15_Journal/`.

### 4. `list_open_forecasts`
- **Scope requis** : `read:data`
- **Entrée** : `{ "ticker": "AIR.PA" }` *(optionnel)*
- **Sortie** : tableau des lignes `forecasts` où `status = 'open'`.

### 5. `propose_strategy`
- **Scope requis** : `write:analyses`
- **Entrée** : `{ "name": "Europe Cash-Flow", "risk_level": "moderee", "max_drawdown_pct": 15, "sectors": ["Industrie"], "exclusions": ["OR.PA"], "horizon": "3A", "yield_ratio": 45, "reinvest_dividends": true }`
- **Sortie** : `{ id, slug, name, status: "proposée", allocations[], run: { cagr, volatility, sharpe, max_drawdown, vs_benchmark } }`

### 6. `resolve_forecast`
- **Scope requis** : `write:analyses`
- **Entrée** : `{ "forecast_id": "fc_2026-12-01_AIR_PA", "outcome_price": 182.5 }` (`outcome_price` fini et positif, sinon 400)
- **Sortie** : `{ forecast_id, outcome_price, error_pct, direction_correct, in_band, brier, lesson, already_resolved }` — une prévision déjà résolue est renvoyée telle quelle (`already_resolved: true`) sans nouvelle leçon.
