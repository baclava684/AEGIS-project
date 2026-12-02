# ADR-008 : Connecteurs réseau opt-in et synchronisation Discord idempotente

- **Statut** : Accepté
- **Date** : 2026-12-02

## Contexte
`ENABLE_LIVE_FETCH=true` n'avait aucun effet : les sept adaptateurs lisaient la base locale. Le job `discord_ingest` était un no-op et les variables `DISCORD_BOT_TOKEN` / `DISCORD_EXPORT_PATH` n'étaient pas utilisées, alors que l'ADR-005 autorisait deux accès légitimes.

## Décision
- **Adaptateurs live** (`src/ingestion/live.js`), utilisés uniquement si `ENABLE_LIVE_FETCH=true` :
  - cours : CSV (modèle d'URL `QUOTES_PRIMARY_URL`) et JSON `chart` (`QUOTES_FALLBACK_URL`), avec conversion de symbole (`AIR.PA` → `air.fr`) ;
  - actualités : trois flux RSS/Atom indépendants (`NEWS_RSS_1..3`), détection des tickers, sentiment et impact heuristiques et déterministes, identifiant stable par `guid`/lien ;
  - dividendes et résultats : flux JSON sous licence déclarés par l'utilisateur (`DIVIDENDS_FEED_*`, `EARNINGS_FEED_*`).
- **Parseurs purs** : aucune dépendance réseau dans les tests ; les adaptateurs reçoivent `fetch` par injection. Un flux non configuré lève une erreur explicite (reprise par le circuit breaker et le mode dégradé) — aucune donnée n'est inventée.
- **Persistance idempotente** : `persistNews`, `persistDividends`, `persistEarnings` écrivent sur les clés métier (id, ticker + exercice + libellé, ticker + période) et ignorent les tickers inconnus.
- **Synchronisation Discord** (`src/engine/discordSync.js`) :
  - `authorized_export` : lecture d'un export JSON local (tableau, objet `{ messages }` ou DiscordChatExporter), idempotente par `source_message_id` (index unique partiel, migration `002`) ;
  - `bot_official` : lecture incrémentale de l'API Discord avec `DISCORD_BOT_TOKEN` et curseur `last_message_id` par canal ;
  - résolution automatique des signaux ouverts arrivés à échéance, avec la dernière clôture disponible ;
  - sans configuration, le job reste silencieux (arbitrage A5) et journalise cette absence.
- **Provenance** : chaque donnée ramenée porte sa source (`quotes_primary:stooq-csv`, `discord:<slug>`, …).

## Conséquences
- Le mode local déterministe (`ENABLE_LIVE_FETCH=false`) reste le défaut : les tests et la démonstration n'effectuent aucun appel réseau.
- Un même export Discord peut être relu sans risque de doublon ni de recomptage des contributeurs.
