# Analyse des licences

- **Date** : 2026-12-02 (Phase 3 du plan en dix phases ; §4 étendu le
  2026-12-03 après la prédation de code)
- **Règle** : aucune intégration de code externe sans vérification de licence ;
  le projet Méridien maintient **zéro dépendance runtime** (`DEPENDENCIES.md`),
  donc aucun fichier ni aucune ligne des dépôts étudiés n'est copié ni lié.
  Les **neuf méthodes adaptées de Vibe-Trading (MIT)** sont des
  réimplémentations attribuées (§4) — pas d'extraction de fichiers.

## 1. Licences des six dépôts étudiés

| Dépôt | Licence (vérifiée dans le dépôt) | Statut du code | Décision |
|---|---|---|---|
| Backtrader | **GPL-3.0** | Copyleft fort : toute dérivé doit être GPL | **Exclu** — aucune copie, aucun code dérivé. Étude conceptuelle uniquement |
| StockSharp | **EULA propriétaire** (stocksharp.com/en/products/eula/) — *pas* une licence open source | Usage selon conditions propriétaires | **Exclu** — aucune réutilisation, même partielle. Étude documentaire seule |
| Zipline | Apache-2.0 | Permissive, attribution requise | Réutilisable si besoin — **non nécessaire** (zéro dépendance) |
| QuantConnect LEAN | Apache-2.0 | Permissive, attribution requise | Idem — référence architecturale sans copie |
| TradingAgents | Apache-2.0 (+ OFL pour les assets) | Permissive | Idem — patterns conceptuels documentés dans `RESEARCH-SIX-REPOS.md` |
| Vibe-Trading | **MIT** (+ NOTICE) | Permissive, très souple | **9 méthodes réimplémentées et attribuées** (§4) ; zéro dépendance runtime maintenu |

## 2. Compatibilité avec Méridien

- **Aucun fichier importé, neuf méthodes réimplémentées.** Les six dépôts
  sont des sources d'étude ; aucune extraction de fichier n'a eu lieu. Les
  adaptations de code (§4) sont des **réimplémentations attribuées** de
  méthodes MIT de Vibe-Trading — commentaires d'en-tête citant la fonction
  amont, écarts d'adaptation documentés (SLSQP → itération sans
  dépendance, etc.). Les autres similarités (diagnostics descriptifs,
  structure épistémique, hypothèses contradictoires) sont des
  *implémentations originales* ou des standards de la discipline, pas des
  emprunts.
- **Zéro dépendance runtime** : rien à vérifier dans `package.json`
  (aucune entrée `dependencies`). Le critère « licences avant intégration » est
  donc satisfait à la source : il n'y a rien à intégrer.
- **GPL/propriétaire tenus à distance** : Backtrader et StockSharp ne sont
  même pas clonés dans le dépôt (clones d'étude en `/tmp/studies/`, hors
  arbre Git) — aucun risque de contamination par copie accidentelle.

## 3. Licence du projet

Le dépôt racine ne contient pas (encore) de fichier `LICENSE` : c'est un
choix de l'auteur du dépôt (droit d'auteur par défaut, tous droits réservés).
Rien dans cette mission ne le modifie — en ajouter un serait une décision
juridique de l'utilisateur, non de l'agent. La présente analyse documente
l'état : si une licence permissive (MIT/Apache-2.0) est choisie plus tard,
elle sera compatible avec l'ensemble du code actuel puisqu'aucun code GPL ou
propriétaire n'y est incorporé.

## 4. Attribution

**Neuf méthodes adaptées de Vibe-Trading (MIT, « Copyright (c) 2026
Vibe-Trading Contributors »)** sont codées dans Méridien depuis le
2026-12-02. Chacune porte un commentaire d'en-tête citant la fonction amont ;
la licence MIT intégrale du dépôt amont reste consultable dans le clone
d'étude (`/tmp/studies/Vibe-Trading/LICENSE`).

| # | Méthode codée dans Méridien | Source amont (Vibe-Trading, MIT) | Fichier Méridien |
|---|---|---|---|
| 1 | Test de permutation apparié bilatéral | `agent/backtest/validation.py`, `monte_carlo_test` | `scripts/benchmark-algorithm.js` |
| 2 | IC bootstrap percentile du Sharpe | `agent/backtest/validation.py`, `bootstrap_sharpe_ci` | `scripts/benchmark-algorithm.js` |
| 3 | Walk-forward en N fenêtres + taux de consistance | `agent/backtest/validation.py`, `walk_forward_analysis` | `scripts/benchmark-algorithm.js` |
| 4 | Turnover entre fenêtres `0,5 × Σ|Δw|` | `agent/backtest/metrics.py`, `calc_turnover_series` | `scripts/benchmark-algorithm.js` |
| 5 | Ratio d'Omega (seuil 0) | `agent/backtest/metrics.py` (calcul `gain/loss`) | `src/engine/statistics.js`, `src/engine/backtest.js` |
| 6 | Pondération inverse-volatilité | `agent/backtest/optimizers/equal_volatility.py` | `src/engine/portfolio.js` |
| 7 | Contribution au risque égale (ERC) | `agent/backtest/optimizers/risk_parity.py` | `src/engine/portfolio.js` |
| 8 | Taux de diversification `(w'σ)/√(w'Σw)` | `agent/backtest/risk_xray.py`, `_diversification` | `src/engine/portfolio.js` |
| 9 | Déclencheur de Schmitt (hystérésis de régime) | `agent/backtest/regime.py`, `detect_regimes` | `src/engine/forecasting.js` |

Écarts d'adaptation assumés et documentés : l'ERC amont utilise SLSQP
(`scipy`) — remplacé par une itération multiplicative sans dépendance ;
l'hystérésis amont s'applique à une densité de corrélation — transposé sur le
chemin de volatilité de Méridien ; le walk-forward amont mesure des rendements
de fenêtre — transposé sur la couverture d'intervalle. Les licences des autres
dépôts (Apache-2.0 Lean, EULA StockSharp, GPL backtrader, pas de licence
TradingAgents) restent **concept seulement** : aucune ligne de ces dépôts
n'est intégrée (§1, §2).
