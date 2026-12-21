# ADR-016 — Graphique interactif : bibliothèque vendorisée en même origine

- **Date** : 2026-12-21
- **Statut** : accepté
- **Périmètre** : `vendor/`, `src/web/vendorAssets.js`, fiche société

## Contexte

La fiche société affichait un tracé SVG de 90 clôtures alors que la base contient jusqu'à 10 ans
d'OHLCV. Un terminal d'analyse a besoin de chandeliers, volume, zoom, défilement et réticule. Les
contrats du projet interdisent les CDN et exigent de justifier toute dépendance.

## Décision

- Adopter TradingView Lightweight Charts 5.4.0 (Apache-2.0, 200 Ko, zéro dépendance), copiée dans
  `vendor/` avec licence, NOTICE et manifeste (intégrité du tarball npm, SHA-256 du fichier).
- Servir le fichier sous `/vendor/lightweight-charts-<version>.js` (cache immuable) uniquement si
  son SHA-256 correspond au manifeste ; sinon 503. Le build revérifie l'empreinte, impose un budget
  de 90 Ko gzip et inscrit la bibliothèque dans la SBOM CycloneDX.
- Chargement à la demande sur la fiche société ; le SVG reste le repli.
- Nouvelle route `GET /api/v1/companies/{ticker}/history?range=` (valeurs inconnues à null).

## Conséquences

- Écarts écartés : ECharts (~1 Mo), Plotly (~3,5 Mo), visx (React).
- La bibliothèque n'est pas suivie par Dependabot : mise à jour manuelle (remplacer le fichier,
  recalculer le SHA-256 du manifeste ; les tests 103 vérifient la cohérence).
- Le lien d'attribution TradingView est une exigence de licence et ne doit pas être masqué.
