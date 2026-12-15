# Mouvements de marché

`src/engine/movers.js`, `GET /api/v1/movers`, page `/movers`, outil MCP
`get_market_movers` (`read:data`). Pas de nouvelle dépendance ni de source payante.

## Méthode réellement implémentée

1. Univers des sociétés présentes dans SQLite, éventuellement filtré par pays.
2. Dernière date d’observation non fictive ≤ date demandée, commune au classement.
3. Pour chaque titre à cette date : comparaison au cours précédent disponible.
4. Exclusion si le cours précédent est absent, non positif, seed ou legacy incertain.
5. Hausses/baisses par variation brute ; activité par volume en titres connu.
6. Tri déterministe, taille 1–100. Métadonnées : univers, couverture, exclusions,
   dates des deux observations, sources, heure de collecte et état d’attestation.

Les cours `seed:%` et `unverified:%` sont exclus. L’attestation utilise le validateur
historique `hasVerifiedClose`, pas seulement la présence d’un champ. Les données
live des fournisseurs existants ne sont généralement pas attestées : cela reste
visible et n’empêche pas une comparaison descriptive.

## Décision d’architecture

Le plan initial proposait un scraper NASDAQ et un repli FMP. Cette tranche préfère
les cours déjà ingérés : pas de nouvel accès fragile, de quota ou de classement
mixant artificiellement plusieurs heures et univers. Cela **ne remplace pas un
screener exhaustif NASDAQ/NYSE/Euronext**. Aucun connecteur NASDAQ nouveau n’a été
implémenté ou validé. FR/US/UE possibles uniquement si des séries sont présentes.

## Garde-fous et limites

- Les dates futures ou civiles invalides et paginations invalides donnent 400.
- Aucun gain de 0 % pour un historique manquant : le titre est exclu.
- Observation précédente ≠ nécessairement séance précédente. Les dates restent
  visibles ; cours anciens possibles. Ce n’est pas du temps réel.
- Cours bruts, pas de correction de split/dividende. Un split peut apparaître comme
  forte variation ; ne pas en faire une recommandation.
- Volumes en titres, pas en valeur ; actifs de prix différents non comparables en
  liquidité économique. Volume inconnu exclu du classement actif.
- Le pays est celui de la société, pas une identification précise de place de marché.

## Signaux complémentaires (15 décembre 2026)

`GET /api/v1/movers/signals` et section « Signaux complémentaires » de `/movers` (`src/engine/marketSignals.js`) :
nouveaux plus hauts/bas 52 semaines (≥ 200 observations éligibles sur 365 jours, classés par dépassement relatif de
l'extrême précédent, jamais par prix), gaps d'ouverture (ouverture vs clôture précédente disponible), volume relatif
(vs moyenne de 20 séances, aucune valeur manquante tolérée), changement de volatilité (écart-type de 20 rendements
logarithmiques récents vs 60 antérieurs). Observation de plus de 4 jours ignorée ; cours bruts non ajustés ; aucune
cause attribuée. Tests : `tests/67-market-signals.test.js`. Les alertes correspondantes restent celles de `docs/ALERTS.md`.
