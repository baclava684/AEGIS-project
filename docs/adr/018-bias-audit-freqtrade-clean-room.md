# ADR-018 — Audit de biais (anticipation, amorçage récursif) : méthode freqtrade réimplémentée

- **Date** : 2026-12-21
- **Statut** : accepté
- **Périmètre** : `src/engine/research/biasAudit.js`, `scripts/audit-bias.js` (`npm run research:bias-audit`), `tests/107-bias-audit.test.js`

## Contexte

freqtrade (<https://github.com/freqtrade/freqtrade>) propose deux contrôles utiles à tout moteur de
recherche quantitative : `lookahead-analysis` (une valeur calculée à t change-t-elle quand on retire
les barres postérieures à t ?) et `recursive-analysis` (la dernière valeur d'un indicateur dépend-elle
de la longueur d'historique chargée ?). Méridien n'avait que des tests d'absence de fuite au cas par
cas (walk-forward, `forecastTracker`), pas de contrôle générique des colonnes.

freqtrade est distribué sous **GPL-3.0**. Copier ou porter son code obligerait à distribuer
Méridien (MIT) sous GPL-3.0. Le reste du stack freqtrade (bot d'exécution d'ordres crypto, gestion
d'échanges, hyperopt orienté profit) ne correspond pas au périmètre de Méridien, qui n'exécute pas
d'ordres.

## Décision

- **Réimplémentation clean-room** des deux protocoles, à partir de leur description publique
  uniquement ; aucune ligne de code freqtrade n'est lue pour l'écriture ni reprise. Le module ne
  figure donc pas dans l'inventaire des portions dérivées de `THIRD_PARTY_NOTICES.md` (§1), qui
  mentionne seulement l'inspiration.
- Adaptation : l'audit porte sur des colonnes numériques produites par une fonction pure
  `compute(slice)` (pas de backtest ni de signaux). Les valeurs manquantes (`null`/`NaN`) restent
  manquantes ; une valeur présente sur la série complète mais absente sur la série tronquée est une
  anticipation.
- Le script de contrôle sort en code 1 si une anticipation est détectée. Il est branché dans
  `npm run verify:all` (étape `check:bias`, série synthétique déterministe), donc exécuté par la CI
  (`.github/workflows/ci.yml`) et par le protocole local d'AGENTS.md §4.

## Constat initial (série synthétique de 1 000 séances)

- Aucune anticipation dans les 7 indicateurs techniques ni dans les 157 facteurs Alpha158.
- Amorçage stable (écart < 0,1 %) : SMA/Bollinger 20 séances, EMA 20 ≈ 40, RSI 14 ≈ 80,
  MACD (12, 26, 9) ≈ 150. Or `src/engine/chartSeries.js` calcule les indicateurs sur la seule fenêtre
  affichée : les premières dizaines de séances de RSI/MACD du graphique étaient donc approximatives.
  **Corrigé** : `INDICATOR_WARMUP_SESSIONS = 150` séances antérieures sont chargées, les indicateurs
  calculés sur cet historique puis coupés à la fenêtre ; `meta.indicator_warmup_sessions` expose
  l'amorçage réel et un avertissement signale un amorçage partiel. Test de non-régression :
  `tests/99-chart-ai-usage.test.js` (valeurs stables à 0,1 % entre fenêtres de 30 et 200 séances).

## Conséquences

- Tout nouvel indicateur ou facteur peut être audité en une ligne dans un test.
- Limite : l'audit détecte un écart, pas sa cause ; un indicateur non déterministe (aléa non semé)
  serait signalé à tort.
