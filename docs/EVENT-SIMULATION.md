# Simulateur événementiel de recherche — contrat, validation et limites

- **Date** : 2026-12-03
- **Statut** : expérimental, testé, **non branché au moteur de production**.
- **Périmètre autorisé** : recherche, backtest et paper trading. Aucun
  connecteur de courtage, aucune route d'ordre réel, aucune capacité de
  transaction. `real_orders_enabled` vaut toujours `false`.
- **Code** : `src/engine/simulation/` ; tests : `tests/35-event-simulation.test.js`
  et `tests/36-research-validation.test.js`.

## 1. Pourquoi un second moteur

Le banc historique (`validation/harness.js`) évalue des **prévisions**. Il ne
simule ni portefeuille, ni exécution, ni liquidité. Le simulateur événementiel
ajoute cette couche sans modifier le moteur de prévision :

| Besoin | Réponse du module |
|---|---|
| Empêcher le look-ahead d'exécution | Décision après la clôture de `t`, exécution à l'ouverture de `t+1` |
| Ne pas valoriser au prix utilisé pour décider | Prix de référence = ouverture de la séance d'exécution |
| Mesurer des performances nettes | Frais fixes/proportionnels, slippage adverse, impact, volume |
| Éviter les résultats impossibles | Cash borné, pas de vente à découvert, participation au volume |
| Rendre les résultats auditables | Run card, empreinte SHA-256 des données, ordres et exécutions journalisés |
| Comparer sans se raconter d'histoire | Baselines, walk-forward, ablations, sensibilités, régimes causaux |

## 2. Séquence causale d'une séance

Pour chaque date `t` du calendrier :

1. **Exécution** des intentions émises après la clôture de `t−1` :
   ventes d'abord (elles libèrent du cash), puis achats.
2. **Valorisation** au close de `t`. Une position sans cotation du jour est
   valorisée au dernier prix connu et signalée dans `warnings` ; aucune
   nouvelle barre n'est inventée.
3. **Contrôle du risque** : drawdown maximal, equity épuisée.
4. **Décision** : la stratégie reçoit une vue `history` strictement bornée à
   `t` ; ses cibles/ordres sont mis en file pour `t+1`.

Une stratégie ne reçoit ni la série complète, ni un indice permettant d'aller
chercher le futur. Les objets de l'historique sont des copies figées : en
conserver une référence ne donne pas accès aux séances ultérieures.

## 3. Contrat de données

`normalizeMarketBars(bars)` accepte un tableau plat ou une `Map ticker → barres`.
Chaque barre exige :

- `date` civile valide `YYYY-MM-DD` (les dates impossibles comme le
  30 février sont rejetées, pas normalisées) ;
- `open`, `high`, `low`, `close` finis et strictement positifs ;
- `high ≥ max(open, close)`, `low ≤ min(open, close)`, `high ≥ low` ;
- `volume` fini ≥ 0 ou `null` ;
- aucune date dupliquée pour un ticker.

Les séries sont triées explicitement par date. **Les prix doivent être ajustés
des splits et dividendes en amont** : le moteur ne reconstitue pas une série de
performance totale. Les calendriers peuvent différer d'un ticker à l'autre ;
aucun appariement par indice de ligne n'est effectué.

## 4. API de stratégie

```js
import { runEventBacktest } from './src/engine/simulation/index.js';

const run = runEventBacktest({
  bars,
  initialCash: 100000,
  feeBps: 5,
  slippageBps: 5,
  maxVolumeShare: 0.05,
  strategy(context) {
    // context.date, context.history, context.portfolio, context.state
    // Retour possible : { targets: { AAA: 0.6, BBB: 0.4 } }
    // ou { orders: [{ ticker: 'AAA', side: 'buy', quantity: 10 }] }
    return { targets: { AAA: 0.6, BBB: 0.4 } };
  },
});
```

- `targets` : poids cibles non négatifs. Les poids sont plafonnés par
  `maxPositionWeight`, puis renormalisés si leur somme dépasse
  `maxGrossExposure`.
- `orders` : ordres explicites `market`, `limit` ou `stop`, `day` ou `gtc`.
  La vente à découvert est refusée ; une vente est bornée par la position.
- La fonction est **synchrone** et ne doit utiliser que `context`.

## 5. Exécution, coûts et liquidité

| Élément | Règle |
|---|---|
| Market | Ouverture de la séance d'exécution |
| Limit | Déclenchement si le range atteint la limite ; ouverture si elle est meilleure ; le slippage ne franchit jamais la limite |
| Stop | Déclenchement si le range atteint le stop ; ouverture si elle est plus défavorable |
| Slippage | `slippageBps` adverse + impact quadratique `priceImpact × participation²` |
| Volume | `maxVolumeShare` plafonne la quantité ; volume absent/nul → pas d'exécution si le plafond est actif |
| Frais | `fixedFee` par exécution + `feeBps` sur le notionnel |
| Partiel | `day` : reliquat expiré ; `gtc` : reliquat reporté |
| Cash | Quantité achetable recalculée jusqu'à convergence ; aucune exécution si le coût total dépasse le cash |
| Fin de backtest | Intentions non exécutées annulées avec motif `backtest_ended` |

Le slippage est un **modèle déterministe**, pas une estimation de marché. Le
modèle d'impact quadratique est volontairement simple et testable ; il ne
prétend pas reproduire un carnet d'ordres.

## 6. Risque et métriques

- `maxDrawdownPct` : arrêt des nouvelles décisions puis liquidation à
  l'ouverture suivante ; `status = 'halted'` et motif explicite.
- Exposition : `maxPositionWeight`, `maxGrossExposure`.
- Métriques : rendement total, CAGR (si ≥ 365 jours), volatilité annualisée
  (252), Sharpe si un taux sans risque est fourni, Sortino, Calmar, drawdown
  maximal et durée, VaR/ES historiques 95 %, Oméga, Ulcer, exposition, cash,
  turnover, frais, slippage, ordres/exécutions.

Ces métriques décrivent **cette simulation**. Elles ne sont ni une prévision,
ni une promesse, ni une attestation de liquidité future.

## 7. Protocoles de validation

### 7.1 Empreinte et run card

`marketFingerprint(bars)` calcule un SHA-256 canonique des barres, du nombre de
 séances et des dates extrêmes. `buildRunCard({ run, strategyName, parameters,
data, now })` produit une carte reproductible : configuration, statut,
 métriques, avertissements, limites et identifiant dérivé des entrées.

### 7.2 Walk-forward chronologique

`chronologicalSplits(dates, { folds, trainSize, testSize, embargo, expanding })`
produit des fenêtres ordonnées. `embargo` purge des séances entre train et
test. `runWalkForwardBacktest` :

1. reconstruit la stratégie avec les **seules** barres d'apprentissage ;
2. exécute le test sur la fenêtre suivante ;
3. chaîne les rendements hors échantillon ;
4. renvoie les métriques par pli et la courbe OOS.

La séance précédant le test sert uniquement à émettre l'ordre exécuté à
l'ouverture du premier jour de test ; elle n'entre pas dans les métriques OOS.

### 7.3 Robustesse, sensibilité, ablation, coûts

- `runParameterSensitivity` : distribution des métriques sur une grille.
  Le maximum n'est **pas** une performance attendue ; privilégier les zones
  stables et confirmer hors échantillon.
- `runCostSensitivity` : mêmes barres et stratégie, scénarios de frais,
  slippage, impact et liquidité différents.
- `runAblationStudy` : deltas contre une variante de référence.
- `regimePerformance` : métriques conditionnelles à partir d'étiquettes de
  dates. Pour un usage causal, utiliser `causalVolatilityRegimes`, jamais les
  terciles ex post de `volatilityRegimes`.
- `blockBootstrapStrategy` : IC par blocs mobiles des rendements journaliers ;
  l'IC mesure l'incertitude d'échantillonnage, pas un changement de régime.
- `baselineStrategies` : cash, achat-conservation équipondéré et
  équipondération rebalancée.

## 8. Vérification mesurée

Commandes ciblées :

```bash
node --test tests/35-event-simulation.test.js
node --test tests/36-research-validation.test.js
node --test tests/32-validation-engine.test.js
```

Les tests couvrent notamment : exécution différée, prix d'ouverture, frais et
slippage, ordres limite/stop, partiels GTC, plafond de volume, cash non négatif,
kill-switch, historique figé, rejet OHLC/date invalide, empreinte, splits avec
embargo, walk-forward, chaînage OOS, sensibilités, ablation, régimes,
bootstrap, run cards et baselines.

## 9. Limites assumées

- Pas de carnet d'ordres, pas de files d'attente, pas de latence, pas de
  marché partiellement ouvert, pas de change ni de fiscalité.
- Pas de vente à découvert, pas de marge, pas de produits dérivés.
- Les dividendes/splits doivent être intégrés aux prix d'entrée.
- Le contrat causal suppose qu'une stratégie n'utilise que `context` (ou les
  `trainBars` du walk-forward). Le moteur ne peut pas empêcher une fonction de
  fermer sur des données externes ou futures : les revues et tests doivent le
  vérifier.
- Les résultats sur DGP synthétiques ne démontrent aucune profitabilité réelle.
- Le moteur n'est pas relié à la scorecard de production : c'est un choix de
  gouvernance, pas un oubli. Toute intégration exige une validation séparée.