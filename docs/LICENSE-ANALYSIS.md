# Analyse des licences

- **Date** : 2026-12-02 (Phase 3) ; **révision** : 2026-12-03 après audit des
  ports `src/engine/quant/` et ajout de `THIRD_PARTY_NOTICES.md`.
- **Règle** : aucune intégration de code externe sans vérification de licence.
- **Licence du dépôt** : **MIT** (fichier `LICENSE` à la racine, champ `license` dans `package.json`). Les notices tierces (Vibe-Trading MIT, tables statsmodels BSD-3) restent dans `THIRD_PARTY_NOTICES.md` et sont compatibles avec cette licence permissive.
- **État** : zéro dépendance runtime (`package.json`, `DEPENDENCIES.md`), mais
  **dix modules** de `src/engine/quant/` sont des ports de code tiers sous
  licence permissive. Les avis exigés par ces licences sont dans
  [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

## 1. Licences des six dépôts étudiés (vérifiées via l'API GitHub le 2026-12-03)

| Dépôt | Licence | Statut du code | Décision |
|---|---|---|---|
| Backtrader | **GPL-3.0** | Copyleft fort : tout dérivé doit être GPL | **Exclu** — aucune copie, aucun code dérivé. Étude conceptuelle |
| StockSharp | **EULA propriétaire** (licence « Other » côté GitHub) | Usage selon conditions propriétaires | **Exclu** — aucune réutilisation, même partielle |
| Zipline | Apache-2.0 | Permissive, attribution requise | Aucun code repris — étude conceptuelle |
| QuantConnect LEAN | Apache-2.0 | Permissive, attribution requise | Aucun code repris — référence architecturale |
| TradingAgents | Apache-2.0 | Permissive | Aucun code repris — étude conceptuelle |
| Vibe-Trading | **MIT** (+ `NOTICE`) | Permissive | **Code dérivé porté** (§3) ; zéro dépendance runtime maintenue |

## 2. Compatibilité avec Méridien

- **Aucune dépendance runtime** : `package.json` ne déclare aucun paquet. Le
  critère « licences avant intégration » reste satisfait à la source.
- **GPL/propriétaire tenus à distance** : Backtrader et StockSharp ne sont pas
  clonés dans le dépôt ; aucun risque de contamination par copie accidentelle.
- **MIT et BSD-3 sont compatibles** avec un projet propriétaire ou sous licence
  permissive, à condition de conserver les avis — ce qui est désormais fait.

## 3. Code dérivé effectivement présent (porté)

Neuf modules JavaScript sont des **ports adaptatifs** de fichiers Python de
`agent/src/quantlib/` (Vibe-Trading, MIT). `linalg.js` est original.

| Fichier Méridien | Fichier amont (Vibe-Trading, MIT) |
|---|---|
| `src/engine/quant/credit.js` | `agent/src/quantlib/credit.py` |
| `src/engine/quant/crossvalidation.js` | `agent/src/quantlib/crossvalidation.py` |
| `src/engine/quant/factormodel.js` | `agent/src/quantlib/factormodel.py` |
| `src/engine/quant/fixedincome.js` | `agent/src/quantlib/fixedincome.py` |
| `src/engine/quant/options.js` | `agent/src/quantlib/options.py` |
| `src/engine/quant/performance.js` | `agent/src/quantlib/performance.py` |
| `src/engine/quant/risk.js` | `agent/src/quantlib/risk.py` |
| `src/engine/quant/timeseries.js` | `agent/src/quantlib/timeseries.py` |
| `src/engine/quant/varbacktest.js` | `agent/src/quantlib/var_backtest.py` |

À cela s'ajoutent :

- les **tables de MacKinnon** de `statsmodels/tsa/adfvalues.py` (**BSD-3-Clause**)
  reprises dans `timeseries.js` ;
- **neuf méthodes statistiques** réimplémentées d'après `agent/backtest/` de
  Vibe-Trading (MIT) : test de permutation, IC bootstrap du Sharpe,
  walk-forward, turnover, ratio d'Omega, inverse-volatilité, ERC, taux de
  diversification, hystérésis de régime — dans `scripts/benchmark-algorithm.js`,
  `src/engine/statistics.js`, `portfolio.js`, `backtest.js`, `forecasting.js`.

**Correction par rapport à la version précédente de ce document** : il affirmait
« aucun fichier importé, neuf méthodes réimplémentées » et renvoyait la licence
MIT intégrale à un clone éphémère (`/tmp/studies/…`). C'était insuffisant au
regard de la clause MIT (« The above copyright notice and this permission
notice shall be included in all copies or substantial portions ») et de la
clause BSD-3 (a). `THIRD_PARTY_NOTICES.md` contient désormais les deux textes
intégraux et l'inventaire fichier par fichier.

## 4. Vérifications effectuées

- Licence, `NOTICE` et texte MIT de Vibe-Trading relus depuis le dépôt amont
  (API GitHub, 2026-12-03). Copyright : « Copyright (c) 2026 Vibe-Trading
  Contributors » ; `NOTICE` : « Copyright 2026 HKUDS contributors ».
- Licence BSD-3 et en-tête de `adfvalues.py` relus depuis `statsmodels`.
- Les neuf fichiers amont portés ne référencent **aucune** dépendance tierce
  (Qlib, etc.) : le `NOTICE` amont mentionne Qlib pour d'autres modules, non
  portés ici.
- Les fichiers dérivés portent en en-tête le nom du fichier amont, la licence
  et les écarts d'adaptation.

## 5. Licence du projet

Le dépôt racine contient désormais un fichier `LICENSE` (**MIT**, copyright
2026 baclava684) et `package.json` déclare `"license": "MIT"`. Ce choix est
compatible avec les portions tierces incorporées (Vibe-Trading MIT,
statsmodels BSD-3, notices conservées dans `THIRD_PARTY_NOTICES.md`). Le
fichier `LICENSE` rappelle explicitement que les composants tiers restent sous
leurs licences respectives.
