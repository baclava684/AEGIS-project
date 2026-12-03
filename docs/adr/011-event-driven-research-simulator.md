# ADR-011 — Simulateur événementiel de recherche isolé

- **Date** : 2026-12-03
- **Statut** : accepté, expérimental
- **Portée** : `src/engine/simulation/`, `scripts/benchmark-simulation.js`

## Contexte

Le banc de prévision mesure des distributions P10/P50/P90, mais pas l'exécution
d'un portefeuille. Les études Zipline/LEAN montrent l'intérêt d'une horloge
causale et d'une exécution différée ; Backtrader sépare décision et mesure ;
Vibe-Trading fournit des run cards. Backtrader est GPL-3.0 et StockSharp est
sous EULA : aucun code de ces dépôts n'est repris.

## Décision

Implémenter un simulateur indépendant, sans dépendance, limité à la recherche
et au paper trading :

1. décision après la clôture de `t`, exécution à l'ouverture de `t+1` ;
2. historique borné et figé, aucun accès à la série future ;
3. frais, slippage, impact et volume explicites ;
4. cibles de poids et ordres séparés, journal complet des ordres/exécutions ;
5. run cards et empreintes de données ;
6. protocoles de validation chronologiques et baselines ;
7. `real_orders_enabled: false` et aucun connecteur de courtage.

Le module n'est pas importé par le pipeline de production.

## Conséquences

- Les backtests de stratégies deviennent possibles sans toucher au moteur de
  prévision.
- Les métriques sont nettes de coûts simulés, mais le modèle d'exécution reste
  simplifié (pas de carnet, latence, marge, change ou fiscalité).
- Toute intégration future exige une validation expérimentale et un nouvel ADR.
- Les prix doivent être ajustés en amont ; les DGP synthétiques ne démontrent
  aucune performance réelle.