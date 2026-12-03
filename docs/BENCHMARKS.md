# Benchmarks avant / après

- **Date** : 2026-12-02 (Phases 2 et 8 du plan en dix phases)
- **Commande** : `npm run benchmark:algorithm` (ou `--json`)
- **Reproductibilité** : seed 20261202, données 100 % synthétiques, aucune
  donnée de marché réelle.

## 1. Méthode et deux comparaisons distinctes

Deux choses changent entre l'état initial et l'état final du banc :

1. **Les métriques ajoutées** (MAE, RMSE, hit rate, stabilité, par régime,
   Sharpe/Sortino/Calmar) — *neutres* : vérification par contrôle neutre : le
   banc avec le DGP d'origine et les nouvelles métriques reproduit le
   `/tmp/baseline-bench.json` **à l'identique** (seul `generated_at` et les
   nouveaux champs diffèrent ; 0 écart sur toutes les métriques existantes).
2. **La correction du DGP** (P0-1) — *volontairement non neutre* : le
   `volatilityPath` à trois régimes est désormais réellement injecté dans les
   prix. Le marché synthétique est plus dur (les régimes existent vraiment).

Par conséquent :

- **Comparaison primaire** : ancienne règle vs règle v2 *dans la même exécution*
  (même marché, même échantillon) — c'est la mesure valide des améliorations.
- **Comparaison avant/après d'exécution** : les chiffres du banc d'origine
  restent documentés (§2) mais ne sont pas comparables en absolu à ceux du
  banc corrigé — le marché a changé, pas seulement le modèle.

## 2. Avant (DGP d'origine, `/tmp/baseline-bench.json`)

846 prévisions à 90 séances, 41 fenêtres d'allocation.

| Mesure | Ancienne règle | v2 |
|---|---|---|
| Couverture P10–P90 | 91,73 % | 82,51 % |
| Pinball | 3,9266 | 3,9675 |
| Interval score | 57,5175 | 56,3793 |
| Largeur | 51,5556 | 43,6572 |
| Volatilité réalisée | 26,978 % | 22,362 % (HRP) |
| Drawdown maximal | −14,67 % | −12,616 % |
| Contribution risque max | 33,423 % | 31,689 % |

## 3. Après (DGP à régimes réels — comparaison dans la même exécution)

### 3.1 Prévision (846 prévisions, horizon 90 séances)

| Mesure | Ancienne règle | v2 | Δ / lecture |
|---|---|---|---|
| Couverture P10–P90 (cible 80 %) | 51,18 % | **64,66 %** | +13,5 pts vers la cible |
| Interval score (↓ mieux) | 75,76 | **65,79** | −13,2 % |
| Pinball (↓ mieux) | 5,207 | **4,851** | −6,8 % |
| Largeur P10–P90 | 31,29 % | 39,43 % | +26 % — coût d'une couverture honnête |
| MAE sur P50 (↓ mieux) | 16,09 | **15,95** | −0,9 % |
| RMSE sur P50 (↓ mieux) | 19,51 | **19,45** | −0,3 % |
| Taux directionnel | n/a¹ | **56,15 %** | 846 appels directionnels |
| Stabilité (écart demi-échantillon) | 5,44 pts² | 8,75 pts | 60,28 % → 69,03 % |

¹ L'ancienne règle fixe P50 = prix de référence : elle n'émet aucun appel
directionnel (`hit_rate_pct = null`, jamais 0).
² Stabilité de l'ancienne règle à lire avec son niveau : 48,46 % → 53,90 %,
c'est-à-dire *stable dans la sous-couverture*. Un écart faible autour d'un
mauvais niveau n'est pas une vertu.

**Couverture par régime (v2)** — la mesure demandée pour les changements de régime :

| Régime | n | Couverture v2 | Interval score |
|---|---|---|---|
| Calme (0–40 % du calendrier) | 180 | 47,22 % | — |
| Modéré (40–70 %) | 384 | 72,40 % | — |
| Stress (70–100 %) | 282 | 65,25 % | — |

Lecture honnête : le modèle **sous-couvre en régime calme** (47 %) — la
volatilité EWMA glisse vers le bas mais la bande construite avant la transition
reste trop étroite pour la suite — et couvre mieux dès que la volatilité
monte. C'est exactement le genre de faiblesse que l'injection de régimes rend
visible et que l'ancien DGP masquait.

**Calibration walk-forward** (inchangée, défauts `CAL_*` conservés) :
couverture 69,74 % mais interval score **78,32** (pire que 65,79 sans
calibration) et RMSE 21,20 (pire que 19,45). 11 configurations de
`CAL_TARGET`/`CAL_LOCATION_MULT`/`CAL_SCALE_MULT` testées : toutes dégradent
l'interval score vs non-calibré. **Aucune amélioration calibration n'est
revendiquée** — les défauts restent à 0,8 / 1,0 / 1,0.

### 3.2 Allocation (41 fenêtres de 90 séances, 6 stratégies)

| Stratégie | Volatilité | Drawdown | Dispersion RC | RC max | Rendement ann. | Sharpe | Sortino | Calmar |
|---|---|---|---|---|---|---|---|---|
| Ancienne (gloutonne EW) | 25,645 % | −15,389 % | 6,982 | 32,286 % | 6,687 % | 0,352 | 0,768 | 2,252 |
| EW même sélection¹ | 25,645 % | −15,389 % | 6,982 | 32,286 % | 6,687 % | 0,352 | 0,768 | 2,252 |
| HRP même sélection¹ | 24,035 % | −14,359 % | 10,693 | 38,171 % | 7,291 % | 0,424 | 0,896 | 2,519 |
| **v2 HRP contraint** | **23,225 %** | **−13,997 %** | 9,421 | **30,957 %** | **7,633 %** | **0,427** | **0,901** | **2,531** |
| Inverse-volatilité² | 24,511 % | −14,862 % | **0,797** | 17,738 % | 5,862 % | 0,330 | 0,738 | 2,283 |
| Contribution égale (ERC)² | 24,348 % | −14,786 % | **0,000** | **16,670 %** | 5,834 % | 0,334 | 0,744 | 2,271 |

¹ « Même sélection » isole l'effet de l'allocation de l'effet de sélection :
la différence ancienne→v2 n'est pas un biais de sélection de titres.
² Règles simples de référence (Vibe-Trading, MIT) ajoutées à la prédation de
code : elles posent la question « l'HRP bat-il des règles gratuites ? ». La
réponse sur ce banc : le Sharpe est le plus élevé avec HRP, mais les règles
simples égalisent les contributions au risque (dispersion ≤ 0,8 pt, RC max
16,7 % exacte pour 6 actifs) à turnover quasi nul — voir §3.3.

**Δ ancienne règle → v2** : volatilité −9,4 %, drawdown +9 % (moins profond),
rendement annualisé +14,1 %, **Sharpe +21,3 %, Sortino +17,3 %, Calmar +12,4 %**,
RC maximale −4,1 %.

**Contre-indication documentée** : la dispersion des contributions de risque
*augmente* (6,98 → 9,42, +34,9 %) alors que la RC maximale et la volatilité
baissent — comme déjà noté à l'§10 d'ALGORITHM.md. Aucun indicateur unique ne
résume la qualité d'une allocation.

### 3.3 Significativité des écarts (test de permutation + IC bootstrap)

Méthodes adaptées de Vibe-Trading (**MIT**, `agent/backtest/validation.py`),
codées dans `scripts/benchmark-algorithm.js` — couche de mesure uniquement.
Tirages déterministes (seed 20261202), champs additifs (contrôle neutre :
0 écart sur les métriques existantes).

**Prévision — permutation appariée bilatérale** (signes, 2 000 tirages,
correction Monte-Carlo +1 ; 846 paires v2−ancien, même exécution) :

| Métrique | Δ moyen (v2 − ancien) | p | Verdict |
|---|---|---|---|
| Interval score | −9,971 | **0,0005** | écart distinguishable du bruit |
| Pinball | −0,356 | **0,0005** | idem |
| MAE | −0,140 | **0,029** | idem (seuil 5 %) |
| Couverture (0/1) | +0,135 | **0,0005** | idem — la couverture change bien |

**Allocation — IC bootstrap percentile 95 % du Sharpe moyen** (2 000
résamples avec remise, 41 fenêtres) :

| Stratégie | Moyenne | IC 95 % |
|---|---|---|
| Ancienne (gloutonne EW) | 0,352 | [−0,226 ; 0,888] |
| v2 HRP contraint | 0,428 | [−0,157 ; 0,974] |
| HRP même sélection | 0,424 | [−0,181 ; 0,945] |
| Inverse-volatilité | 0,330 | [−0,200 ; 0,841] |
| Contribution égale (ERC) | 0,334 | [−0,215 ; 0,877] |

**Lecture honnête** : les IC des cinq stratégies **se recouvrent
largement** — sur 41 fenêtres, l'écart de Sharpe entre l'ancienne règle et
v2 n'est **pas** distinguishable du bruit à ce seuil de confiance, et les
règles simples sont tout aussi indistinguables. Les
gains de Sharpe/Sortino/Calmar du §3.2 sont des écarts de moyennes
observés, pas des différences statistiquement établies. C'est exactement
l'usage prévu de ces méthodes : ne pas surinterpréter un banc de 41
fenêtres. Les écarts de **risque** (volatilité, drawdown, RC max) et
d'**interval score** restent les conclusions solides.

### 3.4 Turnover et walk-forward (mesures ajoutées par la prédation)

**Turnover entre fenêtres consécutives** — convention Vibe-Trading (MIT),
`0,5 × Σ|w_t − w_{t−1}|`, première fenêtre exclue :

| Stratégie | Turnover moyen |
|---|---|
| Ancienne (gloutonne EW) | 0,1375 |
| HRP même sélection | 0,2225 |
| **v2 HRP contraint** | **0,0820** |
| Inverse-volatilité | 0,0048 |
| Contribution égale (ERC) | 0,0049 |

L'HRP contraint divise par 1,7 le churn de l'ancienne règle ; les règles
simples, elles, sont quasi statiques (17 fois moins de turnover que l'HRP).
Le turnover est un coût caché : sur données réelles, chaque unité de
`0,5 × Σ|Δw|` se paie en frais.

**Walk-forward à 5 fenêtres chronologiques** (concept Vibe-Trading, MIT,
`agent/validation.py`) — couverture P10–P90 par fenêtre :

| Modèle | Fenêtres | Couverture par fenêtre (%) | Consistance¹ |
|---|---|---|---|
| Ancienne règle | 5 | 47,1 / 32,4 / 81,2 / 25,3 / 70,5 | 40 % |
| v2 | 5 | 50,0 / 56,5 / 85,3 / 39,4 / 92,8 | 40 % |
| v2 calibré | 5 | 47,7 / 60,0 / 97,7 / 44,7 / 99,4 | 40 % |

¹ Fraction des fenêtres dont la couverture tient la cible moins 10 points
(≥ 70 %). **Résultat honnête** : l'écart de moitiés (8,8 pts) masquait une
hétérogénéité temporelle bien plus forte — la couverture v2 oscille de 39 %
à 93 % selon la fenêtre, et aucun des trois modèles ne dépasse 2 fenêtres
sur 5 au-dessus du seuil. La stabilité temporelle reste un point ouvert
(`LIMITATIONS-ROADMAP.md`), maintenant *mesuré* au lieu d'estimé.

### 3.5 Rendement : prudence méthodologique

Les rendements, Sharpe, Sortino et Calmar ci-dessus sont calculés sur
**séries synthétiques déterministes**. Ils servent à comparer des stratégies
*entre elles* sur un même échantillon, pas à prétendre à une performance. La
règle de la mission reste : **ne jamais sélectionner uniquement sur le
rendement historique** — le banc impose le couple (risque, rendement) et les
métriques de couverture avant tout.

## 4. Comparatif de backtests

| Comparaison | Résultat |
|---|---|
| Ancienne règle vs v2 (même exécution) | v2 gagne sur couverture, interval score, pinball, MAE, RMSE ; largeur supérieure (attendu) |
| Allocation gloutonne vs HRP contraint (même sélection) | HRP meilleur sur les 4 métriques de risque et les 4 métriques rendement/risque |
| EW vs HRP (mêmes titres) | Isole l'allocation : HRP améliore vol, DD, Sharpe, Sortino, Calmar |
| Calibration vs non-calibration | **La calibration perd** sur l'interval score et la RMSE — défauts inchangés |
| Stabilité par régime | Nouvelle mesure : sous-couverture en régime calme identifiée |

## 5. Timing et régression

| Étape | Avant | Après |
|---|---|---|
| `npm test` | 82/82, 41,1 s | **92/92**, ~44 s |
| Benchmark | 12,2 s | ~15 s (6 stratégies, turnover, walk-forward) |
| `npm run verify:all` | vert | **vert** (lint, contrats, tests, build, smoke) |
| Benchmark neutre (DGP figé) | — | **identique au baseline** (contrôle) : 8 clés additives, 0 retrait, 0 modification |

## 6. Ce qui n'est pas démontré

- Aucune rentabilité réelle, aucun avantage de marché (données synthétiques).
- Aucun gain de calibration (prouvé négatif, documenté).
- Aucune amélioration de la scorecard production (non étendue — voir
  `LIMITATIONS-ROADMAP.md`).
- La couverture < 80 % en régime calme reste ouverte (feuille de route).
