# Statistiques de portefeuille

Module : `src/engine/quant/portfolioStats.js` — tests : `tests/101-portfolio-stats.test.js`.

Quatre fonctions pures, sans dépendance, qui complètent le socle existant
(`src/engine/statistics.js`, `src/engine/quant/risk.js`) sans le dupliquer :

| Fonction | Rôle |
|---|---|
| `benchmarkStats(r, b, {A, rf})` | bêta, corrélation, R², alpha, tracking error, information ratio, Treynor, captures, M² |
| `ratioStats(r, {A, rf, mar})` | Sharpe, Sortino, Martin, Pain ratio, tail ratio, Common Sense Ratio, asymétrie, kurtosis |
| `tradeStats(trades)` | statistiques par transaction : win rate, payoff, profit factor, espérance, SQN, Kelly, séries, drawdown clos, MAE/MFE |
| `rollingStats(r, b, window)` | Sharpe, volatilité, bêta et drawdown max glissants |

## 1. Conventions communes

- Rendements en décimales (0,01 = 1 %), périodiques, alignés indice par indice avec le benchmark.
- `A` = périodes par an (252 par défaut). `rf` et `mar` sont exprimés **par période** ;
  le taux annualisé est `rfAnn = (1 + rf)^A − 1`.
- Covariance, variances et écarts-types : **échantillon (ddof = 1)**, sauf les moments
  d'asymétrie/kurtosis (population) et le dénominateur du Sortino (demi-variance sur n).
- **Règle de bord** : une métrique vaut `null` si n < 2, si les longueurs diffèrent, si une
  entrée n'est pas un nombre fini, ou si `|dénominateur| < 1e-12`. Jamais `0` pour
  « inconnu », jamais `Infinity`/`NaN`. Les fonctions ne lèvent pas d'exception : l'objet
  garde toutes ses clés, à `null`. L'UI doit afficher le badge « Donnée manquante ».
- Signe des drawdowns de ce module : **négatif** (`-0,02` = 2 % sous le pic), comme LEAN et
  `statistics.maxDrawdown`. `risk.js` renvoie des pertes positives ; le module convertit.

## 2. `benchmarkStats`

Notation : `annPerf(x) = (1 + moyenne(x))^A − 1` (forme LEAN), `ann(x) = produit(1 + x)^(A/len(x)) − 1` (géométrique).

| Métrique | Formule | Origine |
|---|---|---|
| `beta` | `cov(r, b) / var(b)` (ddof = 1) | LEAN `PortfolioStatistics.cs` |
| `correlation`, `rSquared` | Pearson ; R² = corrélation² | manuel |
| `alpha` | `annPerf(r) − (rfAnn + beta × (annPerf(b) − rfAnn))` | LEAN (Jensen) |
| `trackingError` | `sqrt(var1(r − b) × A)` | LEAN `Statistics.TrackingError` |
| `informationRatio` | `(annPerf(r) − annPerf(b)) / trackingError` | LEAN (forme annualisée) |
| `informationRatioPerPeriod` | `moyenne(r − b) / écart-type1(r − b)` | manuel |
| `treynor` | `(annPerf(r) − rfAnn) / beta` | LEAN |
| `upCapture` / `downCapture` | `ann(r \| b>0) / ann(b \| b>0)` ; idem avec `b<0` | manuel |
| `captureRatio` | `ann(r) / ann(b)` sur **toutes** les périodes | manuel |
| `m2` | `sharpeAnn × sigmaB_ann + rfAnn` (Modigliani) | manuel |

Points d'attention :

- `captureRatio` n'est **pas** `upCapture / downCapture` : c'est le rapport global des
  rendements annualisés (vecteur de test V2 : up 1,3296, down 2,0, global 1,1295).
- L'information ratio de LEAN divise une différence de rendements annualisés par une
  tracking error annualisée ; il n'est pas égal à `informationRatioPerPeriod × sqrt(A)`
  (arithmétique vs géométrique). Les deux sont fournis ; choisir et documenter côté appelant.
- Avec `A = 1`, `annPerf` se réduit à la moyenne, ce qui permet de recouper à la main.
- Benchmark constant : `beta`, `correlation`, `alpha`, `treynor` sont `null` (variance nulle).
- Un sous-ensemble vide (aucune période `b < 0`) donne `downCapture = null`.

## 3. `ratioStats`

| Métrique | Formule | Origine |
|---|---|---|
| `sharpe` | `moyenne(r − rf) / écart-type1 × sqrt(A)` (arithmétique) | manuel (Sharpe 1966) |
| `sortino` | `moyenne(r − mar) × A / (sqrt(moyenne(min(r − mar, 0)²)) × sqrt(A))` | manuel (Sortino & Price) |
| `ulcerIndex`, `painIndex` | équity `cumprod(1 + r)` démarrant à 1, point initial inclus ; fractions | manuel, via `risk.js` |
| `martinRatio` | `(annRet − rfAnn) / ulcerIndex` | manuel (Martin) |
| `painRatio` | `(annRet − rfAnn) / painIndex` | manuel |
| `tailRatio` | `abs(p95) / abs(p5)`, quantile linéaire (identique à numpy) | manuel |
| `commonSenseRatio` | `tailRatio × (1 + annRet)` | manuel |
| `skewness`, `excessKurtosis` | moments centrés de population (`m3/m2^1,5`, `m4/m2² − 3`) | manuel |

`annRet = produit(1 + r)^(A/n) − 1`. Si un rendement vaut −100 % ou moins, l'équity n'est plus
strictement positive : Ulcer, Pain, Martin et Pain ratio sont `null` (et `annualReturn` aussi si le
produit cumulé devient non positif). Sans perte sous `mar`, le Sortino est `null` (risque baissier nul).

## 4. `tradeStats`

Entrée : `{ pnl, entryTime?, exitTime?, mae?, mfe? }` ; temps en `Date`, ms epoch ou chaîne ISO.
Si tous les `exitTime` sont valides, les trades sont triés par sortie (tri stable) avant les
statistiques séquentielles.

| Métrique | Formule | Origine |
|---|---|---|
| `winRate`, `lossRate` | parts de `pnl > 0` et `pnl < 0` (un pnl nul n'est ni l'un ni l'autre) | LEAN |
| `avgWin`, `avgLoss`, `largestWin`, `largestLoss` | moyennes et extrêmes des gains / pertes | LEAN |
| `payoff` | `avgWin / abs(avgLoss)` | LEAN (`ProfitLossRatio`) |
| `profitFactor` | `somme des gains / abs(somme des pertes)` | LEAN, **sans** plafond à 10 |
| `expectancy` | pnl moyen (monnaie) | LEAN (`AverageProfitLoss`) |
| `expectancyR` | `winRate × payoff − lossRate` | LEAN |
| `sqn` | `sqrt(N) × moyenne / écart-type1` | manuel (Van Tharp) |
| `kelly` | `w − (1 − w) / payoff` | manuel |
| `maxConsecutiveWins/Losses` | plus longue série ; un pnl nul rompt les deux séries | LEAN |
| `maxClosedTradeDrawdown` | pnl cumulé, pic initial à 0, valeur ≤ 0 | LEAN |
| `profitToMaxDrawdown` | `pnl total / abs(drawdown)`, sans plafond à 10 | LEAN adapté |
| `tradeSharpe` | `moyenne / écart-type1` (pnl par trade, non annualisé) | LEAN adapté (ddof = 1) |
| `tradeSortino` | `moyenne / écart-type1 des pnl perdants` (≥ 2 pertes) | LEAN adapté |
| `avgDurationDays`, `medianDurationDays` | `(exitTime − entryTime)` en jours | LEAN |
| `avgMae/Mfe`, `largestMae/Mfe` | moyenne ; valeur de plus grande amplitude (signe conservé) | LEAN |

Trades vides : `count = 0`, le reste `null`. Un `pnl` non fini invalide tout l'objet (`count = null`).
Sans gain **ou** sans perte, `payoff`, `expectancyR` et `kelly` sont `null` (au lieu du 0 de LEAN).

Écarts avec LEAN, délibérés : plafond de 10 supprimé (profit factor, profit/drawdown) ; ratios
dégénérés `null` au lieu de `0` ; écart-type avec ddof = 1 pour le Sharpe/Sortino de trades.

## 5. `rollingStats`

Quatre séries de la longueur de `returns`, `null` tant que la fenêtre (entier ≥ 2) n'est pas pleine.
Chaque point vaut exactement la statistique correspondante calculée sur la fenêtre isolée
(test de cohérence avec `ratioStats` et `benchmarkStats`). Drawdown : équity `cumprod(1 + r)`
repartant de 1 à chaque fenêtre. Sans benchmark valide, `beta` reste `null`.

## 6. Différence avec le Sharpe de `backtest.js`

Le Sharpe de `src/engine/backtest.js` est `(CAGR − rf) / volatilité` : numérateur géométrique en
pourcentage annuel (calculé sur les jours calendaires, `null` sous un an), dénominateur écart-type
**de population** annualisé. Ce module calcule le Sharpe **arithmétique** classique
`moyenne(r − rf) / écart-type1 × sqrt(A)`, défini dès n = 2, sans condition de durée. Les deux
ne sont pas comparables : un CAGR est inférieur à la moyenne arithmétique annualisée d'environ
`σ²/2`. `backtest.js` n'est pas modifié ; afficher les deux côte à côte exige d'étiqueter la méthode.

## 7. Limites

- `A` n'est pas déduit des dates : l'appelant fournit des rendements réguliers.
- Le Sharpe et le Sortino d'échantillon court sont très bruités ; utiliser le Sharpe probabiliste
  et déflaté de `src/engine/discovery/statistics.js` avant toute conclusion.
- Aucune de ces statistiques n'est une garantie de performance future.

## 8. Attribution

Définitions LEAN (Apache-2.0, QuantConnect) : voir `THIRD_PARTY_NOTICES.md`, section « QuantConnect LEAN —
statistiques de portefeuille ». Les dépôts `backtesting.py` et `vectorbt` n'ont servi que de référence de formules.
