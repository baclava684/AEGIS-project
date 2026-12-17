# Table de vérité des fonctionnalités — mode réel

Relevé du 2026-12-17, sur une base neuve en mode réel (défaut : `ENABLE_LIVE_FETCH=true`, `SEED_DEMO_DATA=false`),
démarrée par `npm start` (première collecte automatique) puis parcourue en navigateur (24 pages, connecté :
0 erreur JavaScript, 0 appel API en échec). « Réel vérifié » = données obtenues par un appel réel réussi et
affichées ; « bloqué » = cause externe nommée, jamais remplacée par une valeur inventée.

## Garde-fous transverses

- Démo **opt-in** uniquement (`SEED_DEMO_DATA=true`, hors production) ; la production refuse de démarrer avec
  des lignes de démonstration. Les tests automatisés utilisent la démo comme jeu d'essai déterministe
  (`tests/helpers/test-env.js`), jamais l'application.
- Base vide → `config/watchlist.json` : identités (ticker, ISIN, secteur), aucune valeur de marché.
- Valeur inconnue = `null` (badge « Donnée manquante ») ; source en échec = dégradé, sans valeur de repli.
- Clôtures attestées automatiquement au relevé, seulement pour une séance close depuis plus d'une heure.

## Fonctionnalités

| Fonctionnalité | Source réelle | État constaté le 2026-12-17 |
|---|---|---|
| Cours historiques (10 ans) et graphique | Yahoo chart (repli Stooq) | **Réel vérifié** : 20 479 séances attestées pour 8 titres |
| Cours du jour | Stooq → Yahoo → clés gratuites (EODHD, Twelve Data, Alpha Vantage, Finnhub) | **Réel vérifié** via Yahoo ; Stooq coupé par le réseau cloud ; clés non fournies |
| Dividendes (historique, rendement 12 mois) | Yahoo (événements) | **Réel vérifié** : 75 détachements ; rendement calculé (TTE 4,58 %, SAN 4,27 %, MC 3,58 %) ; aucun détachement *à venir* publié gratuitement |
| Fondamentaux annuels | ESEF (filings.xbrl.org) | **Réel vérifié** (L'Oréal FY2024–25, TotalEnergies, LVMH) puis **bloqué** : l'hôte coupe l'environnement cloud |
| Consensus d'analystes | — | **Indisponible gratuitement** : la couche utilise la croissance déclarée (libellée) |
| Taux de change | BCE (repli Frankfurter) | **Réel vérifié** (repli Frankfurter effectif quand la BCE dépasse 20 s) |
| Séries macro (€STR, taux, IPCH, chômage, indicateurs avancés) | BCE, Eurostat, OCDE | **Réel vérifié** : 15 566 observations depuis 2000 (hors score, ADR-013) |
| Information réglementée émetteurs | AMF Info-financière | **Réel vérifié** : 59 publications, fiche société |
| Actualités | Flux AMF, BCE ; GDELT | **Réel vérifié** (AMF 200 entrées, BCE 15) ; AMF en maintenance lors d'une relecture ; GDELT coupé par le réseau cloud |
| Référentiel LEI / FIGI | GLEIF, OpenFIGI | **Réel vérifié** : 8/8 |
| Prévisions (P10/P50/P90, 7 couches) | Données ci-dessus | **Réel vérifié** : 8 prévisions ; couches fondamentaux/actualités absentes quand leur source manque ; secteur indisponible par conception |
| Stratégies, backtests, VaR, bootstrap | Clôtures attestées réelles | **Réel vérifié** : allocation HRP, 765 séances, Kupiec vert |
| Rapport hebdomadaire | Données ci-dessus | **Réel vérifié** (généré en fin de première collecte) |
| Alertes, assistant, recherche quantitative | Données ci-dessus | Pages fonctionnelles, connecté |
| Transactions d'initiés (SEC) | SEC EDGAR | **En attente** : contact `SEC_CONTACT_EMAIL` requis (source désactivée, pas en panne) |
| Déclarations d'élus | HATVP (opt-in) | Désactivé par défaut (données personnelles) |
| Discord | Bot officiel ou export autorisé | **En attente** : jeton ou export du propriétaire |
| Analyse LLM | Fournisseurs LLM | Désactivé par défaut (clé requise) |
| Ordres de bourse | — | **Absent par conception** |
