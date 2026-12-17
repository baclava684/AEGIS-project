# MCP.md — Interface Model Context Protocol (Méridien)

Méridien expose 13 outils sécurisés, accessibles soit via **stdio JSON-RPC 2.0** (`npm run mcp`, avec `MERIDIEN_API_KEY` **obligatoire dans l'environnement** — le serveur refuse de démarrer sans clé ou avec une clé inactive/révoquée, code de sortie 2), soit via **HTTP** (`POST /api/v1/mcp/call` avec `Authorization: Bearer <key>` — une session cookie du terminal est refusée, `403`). Toute invocation est soumise à vérification de scope et journalisée dans `audit_log`.

Règles du transport stdio : une requête sans `id` (notification JSON-RPC, ex. `notifications/initialized`) ne reçoit jamais de réponse ; une erreur métier (outil inconnu `-32000`, scope insuffisant `-32002`, chemin de note refusé) est renvoyée en erreur JSON-RPC sans interrompre le serveur. Les arguments sont validés côté serveur contre `inputSchema` (`required`, types et énumérations) avant le métier ; une violation renvoie `-32602`. Les noms de fichiers passés à `write_vault_note` sont confinés au vault (`VAULT_PATH_ESCAPE` sinon).

## Catalogue des outils

### 1. `get_company_context`
- **Scope requis** : `read:vault`
- **Entrée** : `{ "ticker": "AIR.PA" }`
- **Sortie** : `{ ticker, read_at, vault_path, total_related_notes, analyses[], open_recommendations[], open_forecasts[], resolved_forecasts[], lessons[], recent_news[], exposed_strategies[] }`

### 2. `run_forecast`
- **Scope requis** : `write:analyses`
- **Entrée** : `{ "ticker": "AIR.PA", "horizon": "3M" }` (`1M | 3M | 6M | 1A`)
- **Sortie** : `{ forecast, recommendation, vaultContext, artifacts }`
- **Comportement** : lit le vault avant calcul et valide la fourchette, l'invalidation, les étiquettes et le garde-fou Discord. Un manque de données peut produire une prévision dégradée et une recommandation `surveiller` ; la provenance et les hypothèses doivent être examinées.

### 3. `write_vault_note`
- **Scope requis** : `write:vault`
- **Entrée** : `{ "id": "note_123", "type": "news", "ticker": "AIR.PA", "filename": "NEWS--2026-12-01--exemple.md", "autoBody": "...", "links": ["AIR.PA"], "tags": ["actualite"] }`
- **Sortie** : `{ queued, id, path, conflict, hash }`
- **Comportement** : upsert par `id` et préservation du bloc `HUMAN` non ambigu en l'absence d'édition externe simultanée ; en cas d'indisponibilité l'écriture peut être mise en file. Doublons d'ID, collisions ou blocs `HUMAN` mal formés sont refusés. Le mode REST impose un seul écrivain ; les contrôles de symlinks filesystem ne constituent pas une protection contre toutes les courses TOCTOU. Le type `journal` écrit dans `15_Journal/`.

### 4. `list_open_forecasts`
- **Scope requis** : `read:data`
- **Entrée** : `{ "ticker": "AIR.PA" }` *(optionnel)*
- **Sortie** : tableau des lignes `forecasts` où `status = 'open'`.

### 5. `propose_strategy`
- **Scope requis** : `write:analyses`
- **Entrée** : `{ "name": "Europe Cash-Flow", "risk_level": "moderee", "max_drawdown_pct": 15, "sectors": ["Industrie"], "exclusions": ["OR.PA"], "horizon": "3A", "yield_ratio": 45, "reinvest_dividends": true }`
- **Sortie** : `{ id, slug, name, source, status: "proposée", allocations[], run: { cagr, volatility, sharpe, max_drawdown, vs_benchmark, methodology } }`. Les valeurs indisponibles sont `null`.
- **Limites** : reconstitution des clôtures attestées avec l'allocation actuelle, donc biais d'anticipation ; pas de dividendes, frais, impôts, change, Sharpe ou indice inventés. La sélection peut utiliser des données de démonstration ou de provenance incertaine, signalées dans `source` et `methodology`. Une volatilité de sélection manquante est signalée et ne permet pas de vérifier le niveau de risque demandé.

### 6. `resolve_forecast`
- **Scope requis** : `write:analyses`
- **Entrée** : `{ "forecast_id": "fc_2026-12-01_AIR_PA", "outcome_price": 182.5 }` (`outcome_price` fini et positif, sinon 400)
- **Sortie** : `{ forecast_id, outcome_price, outcome_verified, error_pct, direction_correct, in_band, brier, lesson, vault_queued, already_resolved }`.
- **Important** : ce prix manuel n'est pas une clôture attestée (`outcome_verified: false`, `brier: null`, `lesson: null`) ; il est exclu de la calibration et ne déclenche pas de leçon. Il n'est pas automatiquement remplacé par un cours ultérieur. Une prévision déjà résolue est renvoyée sans recomptage et peut conserver un résultat antérieur vérifié. La résolution automatique exige une preuve distincte, les conditions de séance et une revue du calendrier détaillées dans [RUNBOOK.md](./RUNBOOK.md).

### 7. `list_insider_transactions`
- **Scope requis** : `read:data`.
- **Entrée** : `{ "ticker": "AAPL" }`.
- **Sortie** : 100 dernières lignes Form 4 stockées, dates et URL source incluses.
- Aucun appel réseau ni prédiction ; co-déclarants et amendements non consolidés.
  Voir `docs/INSIDER.md` avant toute interprétation.

### 8. `list_political_disclosures`
- **Scope** : `read:data` ; arguments facultatifs `ticker`, `person_id`, `country` (FR/US).
- **Sortie** : `{data,meta,coverage}`, 50 lignes maximum. HATVP est un catalogue de
  documents, pas une liste de transactions. US limité aux imports humains.

### 9. `get_market_movers`
- **Scope** : `read:data` ; aucun argument.
- **Sortie** : classement local de hausses, baisses et volumes, sources et dates.
  Seed exclu ; pas de couverture exhaustive du marché ou de temps réel.

### 10. `cross_reference_sources`
- **Scope** : `read:data` ; `ticker` requis.
- **Sortie** : chronologie 90 jours des pièces liées explicitement au symbole,
  provenance et couverture incluses. Aucune causalité ni score prédictif.

Ces trois outils sont des lectures SQLite auditées, pas des collectes réseau.
Références : `docs/POLITICAL-DISCLOSURES.md`, `docs/MARKET-MOVERS.md`,
`docs/CROSS-REFERENCING.md`.

### 11. `list_dividend_events`
- **Scope** : `read:data` ; `ticker` et `timing` (`upcoming`, `past`, `undated`) facultatifs.
- **Sortie** : calendrier éligible (démonstration exclue), ex-date, paiement, annonce, statut, source,
  `known_at` ; aucune date inventée, `record_date` toujours nulle. Voir `docs/DIVIDENDS.md`.

### 12. `get_dividend_yields`
- **Scope** : `read:data` ; `ticker` facultatif.
- **Sortie** : rendement 12 mois recalculé avec son calcul, ou `unavailable_reason` ; taux de distribution
  point-in-time si possible. Un rendement élevé est signalé, jamais présenté comme meilleur.

### 13. `list_alert_events`
- **Scope** : `read:data` ; `unread_only` facultatif.
- **Sortie** : déclenchements d'alertes **de la clé appelante uniquement** (un administrateur ne voit pas ceux
  d'une autre clé). Observations sans attribution de cause. Voir `docs/ALERTS.md`.

### 14. `get_chart_series`
- **Scope** : `read:data` ; `ticker` requis, `sessions` facultatif (20–400, défaut 120).
- **Sortie** : chandeliers OHLC locaux + indicateurs alignés (SMA 20/50, EMA 20, RSI 14, MACD,
  Bollinger 20×2) avec `null` pendant l'amorçage. Priorité aux cours éligibles ; repli explicite
  `mode: 'demo'` (cours de démonstration, exclus de la recherche) et `meta.warnings`.
  Usage descriptif — jamais une prévision ni un conseil.

### 15. `get_ai_usage`
- **Scope** : `read:data` ; `period` facultatif : `today` (défaut), `7d`, `30d`.
- **Sortie** : synthèse du journal d'appels LLM (migration 031) : `total`, `count`, `by_model`,
  `by_provider`, `by_status`, `tokens`, `avg_latency_ms`, `cost_eur_total` (0 pour les fournisseurs
  gratuits — aucun tarif inventé). Aucun prompt, message ni secret n'est stocké ni exposé.
