# ADR-017 — Facteurs Alpha158 : couche de recherche descriptive, hors score

- **Date** : 2026-12-21
- **Statut** : accepté
- **Périmètre** : `src/engine/research/alpha158.js`, `scripts/research-alpha158.js`, fiche société

## Contexte

Le portage d'Alpha158 (Qlib, MIT) fournit 157 facteurs. Une première étude sur 515 sociétés
cotées à Paris (2023-12 → 2026-12, horizon 5 séances, étiquette sans anticipation) trouve 83
facteurs significatifs après correction de Benjamini-Hochberg, dominés par la faible volatilité et
le retour à la moyenne de court terme.

## Décision

- Les facteurs et l'étude sont exposés comme **recherche descriptive** : note du vault
  `RECHERCHE--Alpha158-IC`, route `GET /api/v1/companies/{ticker}/factors`, carte de la fiche
  société avec avertissement explicite.
- Ils n'entrent **pas** dans le score composite ni dans les recommandations, comme la couche
  sectorielle (ADR-013), tant qu'une validation hors échantillon (walk-forward, univers sans biais
  du survivant, coûts et liquidité) n'est pas faite.

## Conséquences

- Pas de risque de présenter un IC historique comme une prévision.
- Biais connus documentés : survivant, rebond acheteur-vendeur sur petites valeurs, facteurs
  corrélés (tests non indépendants).
