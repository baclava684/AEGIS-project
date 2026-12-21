# Alpha158 et analytique de facteurs (compatible Qlib)

Deux modules sans dépendance, portés de [Qlib](https://github.com/microsoft/qlib)
(Microsoft, licence MIT, commit `8a16503`) :

| Module | Rôle |
|---|---|
| `src/engine/research/alpha158.js` | Opérateurs glissants et calcul des facteurs Alpha158 à partir de barres journalières |
| `src/engine/research/factorAnalytics.js` | Évaluation d'un facteur en coupe transversale : IC, rank IC, ICIR, long-short, précision, groupes, autocorrélation, turnover |

Tests : `tests/100-alpha158.test.js` (vecteurs vérifiés à la main, valeurs de référence pandas, garde-fous).

## 1. Ce qui a été porté

### Facteurs (`alpha158.js`)

`computeAlpha158(bars, { windows })` renvoie `{ names, columns, meta, dates, length }` :

- `columns[NOM]` : `Float64Array` alignée sur les barres, `NaN` = valeur inconnue (jamais `0`) ;
- `meta[NOM]` : `{ family, window, expression }` ; `expression` est la chaîne Qlib **recopiée de
  `Alpha158DL.get_feature_config`** (`qlib/contrib/data/loader.py`) ;
- ordre et noms identiques à ceux de Qlib.

| Groupe | Facteurs | Nombre |
|---|---|---|
| KBAR | `KMID KLEN KMID2 KUP KUP2 KLOW KLOW2 KSFT KSFT2` | 9 |
| Ratios de prix | `OPEN0 HIGH0 LOW0` (`$open/$close`, `$high/$close`, `$low/$close`) | 3 |
| Familles glissantes (par fenêtre) | `ROC MA STD BETA RSQR RESI MAX MIN QTLU QTLD RANK RSV IMAX IMIN IMXD CORR CORD CNTP CNTN CNTD SUMP SUMN SUMD VMA VSTD WVMA VSUMP VSUMN VSUMD` | 29 × fenêtres |

Avec les fenêtres par défaut `[5, 10, 20, 30, 60]` : 9 + 3 + 29 × 5 = **157 facteurs**.
Le jeu complet de Qlib en compte **158** parce qu'il inclut `VWAP0` (voir §2).

Opérateurs exportés (tous : tableaux ou `Float64Array` en entrée, `Float64Array` en sortie) :
`rollingMean`, `rollingSum`, `rollingStd` (ddof = 1), `rollingMax`, `rollingMin`,
`rollingQuantile(q)` (interpolation linéaire, position `q × (N − 1)`), `rollingRank`
(rang percentile de la dernière valeur, elle-même incluse, ex æquo en rang moyen :
`(nb_inférieurs + (nb_égaux + 1) / 2) / N`), `rollingIdxMax` / `rollingIdxMin`
(position 1-based depuis la barre la plus ancienne, première occurrence), `rollingSlope`,
`rollingRsquare`, `rollingResi` (MCO de y sur x = 1..N, dernière barre x = N ; le résidu est
`y_N − ajustement(N)`), `rollingCorr` (Pearson), `ref(série, d)`.

### Analytique (`factorAnalytics.js`)

Entrée commune : `panel = [{ date, items: [{ id, pred, label }] }]`, `pred` = score du facteur,
`label` = rendement réalisé brut.

| Fonction | Équivalent Qlib | Sortie principale |
|---|---|---|
| `calcIc(panel)` | `calc_ic` | `ic[]`, `rankIc[]` par date ; `icMean`, `icStd`, `icir`, `rankIcir` (ICIR = moyenne / écart-type, ddof = 1) |
| `calcLongShort(panel, { quantile = 0.2 })` | `calc_long_short_return` | par date : `longReturn`, `shortReturn`, `qlibLongShort` = (haut − bas) / 2, `rawSpread` = haut − bas, `longAverage` |
| `longShortPrecision(panel, { quantile, isAlpha })` | `calc_long_short_prec` | `long[]` (part de rendements > 0 en haut), `short[]` (part < 0 en bas) |
| `groupReturns(panel, { buckets = 5 })` | `_group_return` | `groups.Group1..GroupG` (tri par score décroissant, `len // G` titres par groupe), `longShort`, `longAverage`, somme cumulée |
| `predRankAutocorr(panel, { lag = 1 })` | `_pred_autocorr` | corrélation des rangs percentiles du score entre t et t − lag |
| `turnover(panel, { buckets = 5, lag = 1 })` | `_pred_turnover` | `top[]`, `bottom[]` : 1 − recouvrement / N |
| `analyzeFactor(panel, options)` | — | rapport JSON regroupant toutes les mesures |

Le `qlibLongShort` (division par 2) et l'écart brut `rawSpread` sont **deux champs distincts** :
ne pas les comparer sans lire leur nom.

Les dates trop petites sont sautées et listées dans `skipped` / `skippedCount`
(N = ⌊m × quantile⌋ ; sauté si N < 1 ou m < 2 × N ; `calcIc` : moins de 3 titres).
Les éléments dont `pred` ou `label` n'est pas un nombre fini sont écartés, jamais lus comme 0.
Une statistique indéfinie vaut `null`.

## 2. Écarts exacts par rapport à Qlib

1. **Fenêtre pleine exigée (`min_periods`).** Qlib appelle pandas avec `min_periods=1` : sur les
   N − 1 premières barres il renvoie des valeurs calculées sur une fenêtre *partielle*
   (par exemple `Rank` d'une fenêtre à 1 valeur vaut 1,0). Méridien renvoie `NaN` jusqu'à
   ce que N valeurs valides soient disponibles. Une fenêtre contenant une valeur manquante
   donne aussi `NaN`. Les valeurs obtenues sur fenêtre pleine sont identiques à celles de pandas
   (écart relatif ≤ 2 × 10⁻⁹ sur les 157 facteurs, 400 barres aléatoires).
2. **Tolérance relative sur variance nulle.** `rollingRsquare` et `rollingCorr` (et l'IC) renvoient
   `NaN` quand l'écart-type d'une série de la fenêtre est ≤ 10⁻¹² × |moyenne| (dispersion nulle à
   l'arrondi près), au lieu d'un `0/0` flottant dont le résultat dépend de l'arrondi. La tolérance
   est relative pour ne pas confondre une série d'échelle 10⁻⁶ avec une série constante.
   `rollingSlope` et `rollingResi` d'une série constante valent 0 (comme Qlib).
3. **`VWAP0` omis.** Les barres Méridien (`open, high, low, close, volume`) n'ont pas de champ
   `vwap` ; le facteur `$vwap/$close` n'est pas calculé (157 au lieu de 158).
4. **Aucune valeur infinie.** Toute division par zéro (ex. `Log($volume/Ref($volume,1)+1)` quand le
   volume de la veille est nul) donne `NaN`, jamais ±Infinity ; Qlib produirait `inf`. Les prix ≤ 0
   ou non finis et les volumes < 0 sont traités comme manquants. Les comparaisons
   `$close>Ref($close,1)` sont `NaN` (et non `False`) quand une des deux clôtures manque.
5. **Analytique.** Turnover et autocorrélation de la **première date** valent `null` (Qlib renvoie
   un turnover de 1 faute de score antérieur). Le « score précédent » est celui de la date
   précédente du `panel` (Qlib décale par ligne de chaque instrument, ce qui diffère si un titre
   manque certains jours). Sur un panel dense sans ex æquo, les sorties coïncident avec le code
   Qlib/pandas à 10⁻¹⁶ près (IC, rank IC, long-short, précision, groupes, autocorrélation, turnover).
6. **Rank IC et ex æquo.** Le rank IC est la corrélation de Pearson des **rangs moyens** (pandas /
   scipy `spearmanr`, donc Qlib). Sur le vecteur d'essai (`pred = [.9,.8,.7,.4,.3,.2,.1,0,−.1,−.2]`,
   `label = [.05,.01,.03,0,.02,−.01,−.02,.01,−.03,−.04]`, l'étiquette 0,01 apparaît deux fois) cela
   donne **0,820672** ; la valeur 0,781818 correspond à des rangs ordinaux (ex æquo départagés par
   l'ordre d'apparition), qui ne sont atteints qu'en l'absence d'ex æquo.
7. **Ex æquo de score.** Les titres de même score sont départagés par l'ordre d'entrée dans
   `items` (tri stable, comme `nlargest(keep="first")`). Le `sort_values` de pandas n'est pas stable :
   avec beaucoup d'ex æquo, les groupes de Qlib peuvent différer légèrement.

## 3. Utilisation

```js
import { computeAlpha158 } from '../src/engine/research/alpha158.js';
import { analyzeFactor } from '../src/engine/research/factorAnalytics.js';

// 1. Facteurs d'un titre (barres triées par date croissante)
const { names, columns, meta } = computeAlpha158(bars, { windows: [5, 10, 20, 30, 60] });
columns.MA20[bars.length - 1];   // NaN tant que 20 clôtures valides ne sont pas disponibles
meta.RSQR20.expression;          // 'Rsquare($close, 20)'

// 2. Évaluer un facteur sur l'univers (un panel par date)
const panel = dates.map((date, t) => ({
  date,
  items: tickers.map((id) => ({ id, pred: facteur[id][t], label: rendementFutur[id][t] })),
}));
const rapport = analyzeFactor(panel, { quantile: 0.2, buckets: 5, lag: 1 });
rapport.ic.icir;                  // ICIR (null si indéfini)
rapport.longShort.qlibLongShortMean; // (haut − bas) / 2
rapport.longShort.rawSpreadMean;     // haut − bas
```

Consignes :

- les barres doivent être **triées par date croissante** (l'ordre n'est pas vérifié) ;
- `label` doit être un rendement **postérieur** à la date du facteur (aucun biais d'anticipation :
  chaque facteur à la barre t n'utilise que les barres ≤ t) ;
- les fenêtres sont des entiers ≥ 2, sans doublon ;
- coût : environ 0,1 s pour 2 500 barres × 157 facteurs (test < 1 s).

Les facteurs Alpha158 sont des **candidats de recherche**, pas un signal validé : un IC élevé
en échantillon ne vaut pas preuve. Ils doivent passer par la validation hors échantillon
(walk-forward, correction des tests multiples) du moteur de recherche avant toute utilisation.
Ce module n'est branché ni sur le score, ni sur les prévisions.

## 4. Licence et attribution

Port adaptatif de Qlib, **MIT License, Copyright (c) Microsoft Corporation**, commit `8a16503`.
Les chaînes d'expressions des facteurs sont recopiées de `qlib/contrib/data/loader.py` ; la
sémantique des opérateurs vient de `qlib/data/ops.py` et `qlib/data/_libs/rolling.pyx` ; les
mesures d'analyse viennent de `qlib/contrib/eva/alpha.py` et
`qlib/contrib/report/analysis_model/analysis_model_performance.py`.
L'avis complet figure dans `THIRD_PARTY_NOTICES.md` (§8). Aucun code Qlib n'est distribué et Qlib
n'est pas une dépendance.
