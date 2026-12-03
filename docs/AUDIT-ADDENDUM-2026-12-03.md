# Addendum d'audit — harnais corrigé, simulateur et gouvernance des prévisions

- **Date** : 2026-12-03
- **Branche** : `arena/1e360d95-meridian-project`
- **Objet** : consigner les corrections des deux défauts bloquants du harnais
  de validation et les nouveaux modules expérimentaux, avec leurs preuves.
- **Principe** : les résultats antérieurs du harnais de validation ne sont pas
  repris comme acquis. Les corrections sont testées ; les nouveaux modules ne
  sont pas intégrés à la production.

## 1. Défauts bloquants corrigés

### B1 — Alignement des titres par indice de ligne

**Avant** : `runForecastEvaluation` lisait `rows[start + horizonDays]` pour
chaque titre. Sur des calendriers différents, cela associait une date
d'émission à la séance d'un autre jour, voire à une échéance différente.

**Après** :

- index `date → position` par titre ;
- date d'émission `asOf` et date d'échéance du calendrier de référence
  recherchées par **date effective** ;
- séances absentes, maturités absentes, historiques insuffisants et horizons
  incompatibles comptés dans `meta.skipped` ;
- séries non strictement chronologiques et dates dupliquées rejetées.

**Tests** : `tests/32-validation-engine.test.js` (alignement par date, séance
manquante, horizon incompatible) et `tests/36-research-validation.test.js`
(rejet d'une série désordonnée).

### B2 — Exposition de la série future au modèle

**Avant** : le contexte contenait `rows` (série complète) et `start` (indice
d'émission). Un modèle pouvait lire `rows[start + horizonDays]`.

**Après** : le contexte ne contient que `asOf`, `now`, `ticker`, `horizonDays`
et `history`, copie figée bornée à `asOf`. `rows` et `start` ne sont plus
exposés. `featuresAt` utilise `slice(0, start + 1)` sur une série dont l'ordre
chronologique est vérifié.

**Test** : sonde qui vérifie l'absence de `rows`/`start`, le gel du contexte et
de l'historique, et `history[-1].date ≤ asOf`.

### B3 — Conséquences dans les scripts d'expérience

`scripts/experiment-signal.js` lisait lui aussi `context.rows[context.start +
context.horizonDays]`. La capture ne lit plus le futur : le réalisé est
rattaché après notation depuis `evaluation.records.neutre`, avec vérification
de l'alignement `(date, ticker)` et des prix. Le script a été exécuté sur un
DGP synthétique pour vérifier l'absence d'erreur d'exécution.

### B4 — Inférence directionnelle et régimes

- `direction = null` (aucun appel) n'est plus converti par coercition
  JavaScript en différence nulle dans `compareModels` /
  `pairedBlockPermutation` : les paires sans appel sont exclues.
- `volatilityRegimes` est explicitement documenté comme **descriptif ex
  post**. `causalVolatilityRegimes` estime les terciles sur les seules
  observations passées et est utilisé par le banc réel en complément.
- `parseStockCsv` rejette les dates civiles impossibles que `Date.parse`
  normalisait.

## 2. Nouveaux modules (expérimentaux)

| Module | Rôle | Tests |
|---|---|---|
| `simulation/market.js` | Validation OHLCV, calendrier, vue historique causale figée | 35 |
| `simulation/execution.js` | Market/limit/stop, slippage, impact, volume, frais, cash | 35 |
| `simulation/engine.js` | Boucle événementielle, cibles/ordres, risque, journal | 35 |
| `simulation/metrics.js` | Métriques nettes de performance et de risque | 35 |
| `simulation/strategies.js` | Baselines, momentum, inverse-volatilité, comparaison | 35 |
| `simulation/validation.js` | Empreinte, splits, walk-forward OOS, sensibilités, ablation, régimes, bootstrap, run cards | 36 |
| `forecastTracker.js` | Registre append-only, résolution contrôlée, évaluation | 37 |
| `evidence.js` | Preuves non fiables, canonicalisation, SHA-256, rédaction de secrets | 37 |

Le simulateur applique : décision à la clôture de `t`, exécution à l'ouverture
de `t+1`, ventes avant achats, frais et slippage adverses, participation au
volume, exécutions partielles, GTC, cash non négatif, kill-switch de drawdown.
Aucun ordre réel n'est possible (`real_orders_enabled: false`).

## 3. Avant / après vérifiable

| Propriété | Avant | Après |
|---|---|---|
| Contexte du modèle | `rows` complet + `start` | `history` figé ≤ `asOf` |
| Alignement multi-titres | Indice de ligne | Date effective + exclusions comptées |
| Série désordonnée | Acceptée, lue par position | Rejet explicite |
| Régimes temps réel | Terciles ex post | `causalVolatilityRegimes` |
| Direction sans appel | Coercition `null → 0` possible | Paire exclue |
| Exécution de stratégie | Absente du banc de prévision | Simulateur événementiel testé |
| Validation de stratégie | Non disponible | Walk-forward, OOS, coûts, ablation, régimes, bootstrap |
| Suivi de prévision | Non disponible dans ce périmètre | Registre chaîné et vérifiable |
| Tests | 231 au point de départ consigné | voir §4 |

## 4. Vérification

Commandes exécutées pendant cette session :

```bash
node --test tests/32-validation-engine.test.js   # 25 tests, 0 échec
node --test tests/35-event-simulation.test.js    # 15 tests, 0 échec
node --test tests/36-research-validation.test.js # 13 tests, 0 échec
node --test tests/37-forecast-tracker.test.js    # 10 tests, 0 échec
node scripts/experiment-signal.js --no-real --families regime_switching --seeds 1 --iterations 50
npm run check:syntax
npm run check:contracts
npm test
npm run verify:all
```

Résultat de `npm run verify:all` : syntaxe OK (122 fichiers JS), contrats OK,
**274 tests comptés par node:test, 23 suites, 0 échec** (52,1 s), build OK,
smoke E2E OK. La suite complète est également consignée dans `TESTS.md`. Les tests réseau restent des fixtures ou serveurs
simulés ; le fichier de données réelles `data/external/all_stocks_5yr.csv`
n'est pas présent dans cet environnement, donc **aucun nouveau benchmark sur
données réelles n'est revendiqué ici**.

## 5. Ce qui reste non démontré

- Aucune supériorité de stratégie ou de modèle n'est établie par ces ajouts.
- Le simulateur n'a pas encore été confronté à un univers réel sans biais de
  survivance ni à un marché baissier. Le plafond de volume utilise le volume
  journalier constaté, approximation de backtest.
- Le contrat causal suppose que les stratégies/modèles n'utilisent que le
  contexte fourni ; une fermeture sur des données externes reste possible et
  doit être contrôlée par revue et tests.
- Le registre de prévisions n'est pas encore alimenté par la production : son
  utilité doit d'abord être démontrée sur des prévisions réelles échues.
- Les modules restent expérimentaux. Toute intégration au pipeline de
  production exige une validation séparée et documentée.