# Qualité de l'historique journalier Yahoo

Module : `src/ingestion/historyQuality.js` ; câblé dans `parseYahooHistory` de
`src/ingestion/live.js` (adaptateur `history_yahoo`) et de `src/ingestion/quoteHistory.js`.
Tests : `tests/102-history-quality.test.js`.

**Principe : détecter, signaler, ne jamais réécrire.** Aucune valeur stockée n'est modifiée par ces
contrôles. La seule transformation des données est l'élimination des **doublons de date exacts**
(première barre conservée). Les anomalies sont exposées par des drapeaux (`quality_flags`) et, quand
c'est pertinent, un *facteur suggéré* que seul un humain ou un futur job explicite pourra appliquer.

## Ce qui vient de yfinance (Apache-2.0)

Heuristiques portées de `yfinance/scrapers/history.py` (voir `THIRD_PARTY_NOTICES.md` §7) :

| Fonction Méridien | Amont | Ce qui est repris |
|---|---|---|
| `assessBars` | `_fix_zeroes` | cellule 0/NaN ; clôture hors [bas, haut] ; ouverture hors [bas, haut] ; volume 0 avec haut ≠ bas ; variation de clôture > 5 % avec volume 0 |
| `detectUnitMixups` | `_fix_unit_random_mixups` | ratio à la médiane des voisins ; `round(ratio / 20) × 20 == 100` (donc ratio dans [90 ; 110[) et son inverse |
| `checkSplits` | `_fix_bad_stock_splits` | saut de prix au jour du split voisin de 1/S ; cas du double ajustement |
| parseurs | `history()` | date de séance dans le fuseau de la place ; `keep='first'` sur les doublons de date |

Rien du code de **réparation** de yfinance n'est repris (reconstruction par l'intraday, remise à
l'échelle, ré-ajustement des splits).

## Corrections de comportement des parseurs

- **Date de séance** : `live.js` datait les barres en UTC (`toISOString().slice(0, 10)`). Une séance
  de Sydney ou d'Auckland (ouverture 10 h locale = veille en UTC) recevait la date de la veille.
  Elle utilise désormais `meta.exchangeTimezoneName` ; **sans fuseau (ou fuseau invalide), repli sur
  l'ancien comportement UTC**. `quoteHistory.js` utilisait déjà le fuseau de la place.
- **Doublons de date** : une seule barre par date, la première rencontrée est conservée (`live.js` et
  `quoteHistory.js`). Auparavant `quoteHistory.js` gardait la dernière et `live.js` n'avait aucune garde.
- **Splits** : `events.splits` (déjà demandé via `events=div|splits`) est lu :
  `{ date, numerator, denominator, splitRatio, ratio }` avec `ratio = numerator / denominator`
  (4:1 → 4 ; regroupement 1:10 → 0,1). Les entrées invalides sont ignorées.

## Forme des résultats (additive, sans rupture)

- `quoteHistory.parseYahooHistory` → `{ bars, dividends, currency, splits, quality }`.
- `live.parseYahooHistory` → toujours un **tableau** de barres ; `rows.splits` et `rows.quality` sont des
  propriétés **non énumérables** (`deepEqual`, `JSON.stringify` et `length` inchangés).
- `quality` = `{ checked, flagged, by_flag, volume_checks, unit_mixups, unit_switches, splits_checked,
  splits_suspect }`. Ce résumé n'est pas encore persisté (aucun changement de schéma) : le consommateur
  (`backfill.js`, `connectors.js`) peut le lire s'il souhaite le journaliser.

## Seuils (`QUALITY_THRESHOLDS`)

| Contrôle | Seuil |
|---|---|
| Volume nul + variation de clôture | \|Δclôture\| / clôture > **5 %** (valeur yfinance) |
| Clôture/ouverture hors bornes | tolérance relative 1e-6 (bruit flottant) ; amont : comparaison stricte |
| Erreur d'unité isolée | ratio à la médiane des voisins ∈ [90 ; 110[ ou son inverse (arrondi à 20 près, comme amont) |
| Voisinage « cohérent » | jusqu'à 2 voisins de chaque côté (point exclu) ; au moins n−1 d'entre eux (min. 2) dans ×/÷ 1,5 de leur médiane |
| Changement d'unité durable | médianes des 5 barres avant / 5 barres après dans un rapport ~100 (ou ~1/100), chaque côté cohérent (×/÷ 1,5) ; persistance ≥ **5** barres |
| Split | ignoré si **0,8 < S < 1,25** ; non ajusté si \|(clôture_j / clôture_{j−1}) × S − 1\| ≤ **15 %** ; double ajusté si \|(rapport / S) − 1\| ≤ 15 % |
| Split : fenêtre | première barre à ≤ 5 jours de la date du split, et ≤ 7 jours de la barre précédente |

## Drapeaux

- `assessBars` : `open|high|low|close_zero`, `open|high|low|close_missing`, `close_below_low`,
  `close_above_high`, `open_below_low`, `open_above_high`, `volume_zero_with_range`,
  `volume_zero_big_move`. La copie `cleaned` met à `null` la cellule OHLC fautive (la borne pour une
  clôture hors bornes, l'ouverture pour une ouverture hors bornes, toute cellule à 0) ; **la clôture
  n'est jamais annulée**. Les barres retournées (`bars`) gardent leurs valeurs d'origine.
- `detectUnitMixups` : `unit_x100_suspect` (facteur suggéré **0,01**), `unit_div100_suspect` (facteur
  **100**), `unit_switch_suspect` (sur la première barre du palier ; facteur qui ramène le palier à
  l'unité d'avant ; `persists_bars` donne sa durée).
- `checkSplits` : `split_unadjusted_suspect`, `split_double_adjusted_suspect` (posés sur la première
  barre post-split). Chaque constat porte `auto_fixable: false`.

## Ce qui est « flag-only » et pourquoi

Tout. Une réparation automatique d'un cours (ex. ×0,01) réécrirait une donnée de marché sur la foi
d'une heuristique ; en cas de faux positif (vraie variation de ×100, ce qui existe sur des titres
illiquides ou après opération sur titres) l'erreur serait invisible. Les drapeaux laissent la décision
à un humain, à une seconde source (Stooq, Tiingo…) ou à un futur job explicitement validé (ADR à écrire).
Le **double ajustement de split** est documenté et signalé, jamais corrigé : yfinance lui-même doit
analyser les prix pour choisir le sens de correction.

## Limites connues

- Volume : les contrôles sont sautés pour les paires de change (`=X`), les indices (`^`) et tout
  historique sans aucun volume positif. Un volume `null` n'est jamais signalé (inconnu ≠ nul).
- Erreurs d'unité : seule la clôture est examinée (yfinance examine aussi O/H/L/Adj Close via un filtre
  médian 3×3) ; plus de 2 barres adjacentes erronées (ou un voisinage incohérent, par exemple une
  séquence très volatile) ne sont pas jugées, faute de référence fiable : pas de verdict plutôt qu'un
  faux positif.
- Un palier d'unité de moins de 5 barres en fin de série ne peut pas être distingué d'erreurs isolées.
- Splits : seule la clôture est comparée ; un split coïncidant avec une vraie variation de ±1/S passerait
  pour non ajusté. Les splits dont la date tombe dans un trou de données sont listés dans `skipped`.
- Détection sur barres journalières uniquement (pas d'intraday, donc pas de reconstruction possible).
- Les heures de séance ne sont pas contrôlées : un jour férié avec barre « fantôme » n'est pas détecté.
- Le fuseau n'est valide que si Yahoo fournit `exchangeTimezoneName` ; sans lui, la date reste en UTC.
