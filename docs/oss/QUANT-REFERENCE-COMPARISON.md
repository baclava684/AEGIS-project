# Comparaison avec des implémentations de référence — métriques et HRP (2026-12-16)

Exécutée hors runtime (venv Python temporaire) ; rien n'est ajouté aux dépendances de Méridien.

## 1. Métriques de performance ↔ quantstats 0.0.86 (Apache-2.0)

Source lue : `quantstats/stats.py` (`sharpe`, `sortino`, `volatility`, `max_drawdown`, `cagr`, `win_rate`, `best`,
`worst`). Générateur : `scripts/reference/quantstats_reference.py` ; valeurs figées dans
`tests/fixtures/quantstats-reference.json` (3 séries déterministes : 640, 400 et 200 séances, avec chocs) ;
test : `tests/74-metrics-reference.test.js` (`src/engine/discovery/backtest.js : performanceMetrics`).

| Métrique | Résultat | Convention |
| --- | --- | --- |
| Sharpe (rf = 0 et rf = 2 %) | **identique à 1e-9** | moyenne quotidienne de l'excès / écart-type ddof=1 × √252 ; rf quotidien = (1+rf)^(1/252)−1 des deux côtés |
| Volatilité annualisée | **identique à 1e-9** | écart-type ddof=1 × √252 |
| Drawdown maximal | **identique à 1e-9** | — |
| VaR historique 5 % (quotidienne) | **identique à 1e-9** | quantile interpolé linéaire (= `numpy.quantile` par défaut). quantstats `value_at_risk` est paramétrique (normale) : non comparable, non utilisé |
| Meilleure / pire séance | **identique à 1e-9** | — |
| CAGR | **convention différente** (testée) | Méridien : jours calendaires / 365,25, `null` sous un an ; quantstats : nombre de séances / 252. Écart observé sur la série de 640 séances : −26,52 % contre −25,75 % |
| Sortino | **convention différente** (testée) | même dénominateur (écart à la baisse sur toutes les séances × √252) ; numérateur Méridien = CAGR, quantstats = moyenne arithmétique annualisée. Le Sortino de Méridien n'est donc pas comparable à son propre Sharpe (arithmétique) et vaut `null` sous un an |

Constat de cohérence interne (non corrigé, décision à prendre) : Méridien a trois jeux de métriques —
`discovery/backtest.js` (Sharpe arithmétique), `backtest.js` et `simulation/metrics.js` (Sharpe géométrique
`(CAGR − rf) / volatilité`), Sortino fondé sur le CAGR partout. Ce sont des variantes défendables, mais un Sharpe de la
simulation et un Sharpe de la découverte ne se comparent pas directement. Aligner les définitions modifierait des
chiffres publiés : à décider explicitement (ADR), pas en passant.

## 2. Allocation HRP ↔ PyPortfolioOpt 1.6.0 (MIT)

Source lue : `pypfopt/hierarchical_portfolio.py` (`HRPOpt.optimize`, `_raw_hrp_allocation`). Méridien :
`src/engine/portfolio.js` (`hierarchicalRiskParity`, `hierarchicalClusters`, `recursiveBisection`,
`covarianceFromReturns`).

Identique : distance √((1−ρ)/2), clustering single linkage. Différent par conception :

1. **Covariance rétrécie** vers sa diagonale (δ adaptatif, au moins 0,10) dans Méridien ; covariance échantillon dans
   PyPortfolioOpt.
2. **Bissection** : Méridien suit l'arbre de clusters (comme le HRP « hiérarchique » de Riskfolio-Lib) ;
   PyPortfolioOpt suit l'article de López de Prado (liste quasi-diagonalisée coupée en deux moitiés par position).
3. **Bornes** : chaque partage est borné à [5 % ; 95 %] dans Méridien.

Mesure (3 jeux synthétiques à facteurs, 4 à 10 actifs, 300 à 800 séances) : écart L1 entre vecteurs de poids de
0,052 à 0,174 ; écart maximal par actif de 2,6 à 5,2 points. Ces écarts sont attendus au vu des trois différences
ci-dessus ; ils ne révèlent pas d'erreur de calcul, mais rappellent que « HRP » désigne ici une variante.

**Constat de maintenance** : PyPortfolioOpt 1.6.0 (dernière version PyPI) échoue avec SciPy 1.18
(`AttributeError: scipy.cluster.hierarchy has no attribute '_LINKAGE_METHODS'`, attribut privé retiré) ; mesure
faite avec SciPy 1.15.3 épinglé. Raison supplémentaire de ne pas en faire une dépendance.

## 3. Ce que ces comparaisons ne prouvent pas

Elles vérifient des formules sur des séries synthétiques. Elles ne disent rien de la qualité prédictive des
stratégies ni de la pertinence d'une métrique pour une décision d'investissement.
