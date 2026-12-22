# ADR-022 — Méthodes portées depuis les projets open source

- **Date** : 2026-12-22
- **Statut** : accepté

## Contexte

Les projets cités dans la demande initiale contiennent des méthodes utiles, mais AEGIS ne doit rien activer sans preuve.

## Décision

1. **Porter les formules, pas les dépendances.** Qlib (modèle linéaire, TopkDropout), FinRL (turbulence), PyPortfolioOpt
   (Ledoit-Wolf, variance minimale) et Riskfolio-Lib (CDaR) sont réécrits en JavaScript et testés.
2. **Une barrière propre aux méthodes de protection**, fixée avant le calcul : pertes plus faibles que la référence à même
   exposition, au moins 60 % des périodes gagnées, Sharpe non dégradé.
3. **Limiteur de cadence** inspiré de NautilusTrader : 20 achats demandés par jour par défaut, refus compris. Une boucle
   s'arrête seule. Les ventes ne sont jamais freinées.
4. **Part de risque et poids les plus calmes** sur la page Risque, en lecture seule.
5. Une nouvelle version de l'étude retire l'ancienne du registre.

## Conséquences

- Les six méthodes sont rejetées et ne peuvent pas être activées. Voir `docs/research/AEGIS-VALIDATION-2026-12.md`.
- LEAN, vectorbt et backtesting.py n'apportent rien de plus ici : statistiques, balayages et exécution existent déjà.
- `src/risk/` importe `src/engine/quant/allocation.js`, qui ne contient que des mathématiques : l'indépendance est conservée.
