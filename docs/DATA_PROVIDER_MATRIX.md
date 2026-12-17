# Matrice des fournisseurs de données — état vérifié

Relevé du 2026-12-16, depuis l'environnement cloud de développement (proxy sortant à liste blanche).
« Vérifié en réel » veut dire : une requête réelle a réussi **et** la réponse est passée par le parseur
de production, puis a été persistée. Une source qui n'a pas pu être jointe d'ici n'est **pas** déclarée
connectée, même si son adaptateur est testé sur fixtures.

Le registre exécutable est `src/ingestion/providerRegistry.js` (vue Admin › Fournisseurs, test de
connexion par fournisseur, aucun secret renvoyé). Ce document en donne l'état constaté.

| Fournisseur | Données | Accès | Statut code | Vérifié en réel le 2026-12-16 | Licence / conditions |
|---|---|---|---|---|---|
| **BCE Data Portal** (`ecb_data_portal`, source `macro_ecb_fx` ; séries BCE : `macro_ecb`) | Taux de référence EUR (EXR quotidien) | Public, sans clé | Intégré, **source primaire** du change | **Oui** : 5 taux du 2026-12-15 lus et persistés (`live:ecb-exr`), 0,7 à 8 s | Politique SEBC : réutilisation libre, citer « Source : statistiques BCE », ne pas modifier les valeurs |
| **AMF / Info-financière** (`amf_info_financiere`, source `regulatory_amf`) | Information réglementée des émetteurs suivis (métadonnées + lien PDF DILA) | Public, sans clé | Intégré (nouveau) | **Oui** : 57 publications de 6 émetteurs suivis, 0,9 s | Licence Ouverte 2.0 (Etalab) ; données personnelles possibles dans les documents, mises à jour DILA à répercuter |
| Frankfurter (`frankfurter`) | Mêmes taux BCE, republiés | Public, sans clé | Intégré, **repli** du change | Non : `api.frankfurter.app` redirige (301) vers `api.frankfurter.dev`, hôte non autorisé ici | À vérifier ; non nécessaire tant que la BCE répond |
| SEC EDGAR (`sec_edgar`) | Form 4 (initiés US) | Public, **User-Agent avec contact réel obligatoire** | Intégré | Non : HTTP 403 « Request Rate Threshold Exceeded » sans contact déclaré | Conditions SEC « fair access » (10 req/s, UA identifiant) |
| HATVP (`hatvp`) | Déclarations d'élus FR | Public | Intégré, **désactivé par défaut** (opt-in) | Non testé (hôte non autorisé ici) | Conditions à revérifier ; données personnelles, opt-in explicite |
| Stooq (`stooq`) | Cours de clôture | Public, non documenté officiellement | Intégré | Non (hôte non autorisé ici) | Conditions à vérifier avant usage hors recherche personnelle |
| Yahoo chart (`yahoo_chart`) | Cours, dividendes | **Non officiel** | Intégré (repli) | Non (hôte non autorisé ici) | Usage non documenté par Yahoo : à remplacer par une source sous licence pour un usage partagé |
| FMP (`fmp`) | Cours, résultats | Clé API | Intégré, inactif sans clé | Non : aucune clé fournie | Selon le plan souscrit |
| Alpha Vantage, Finnhub, Twelve Data | Cours | Clé API | Registre seulement | Non : aucune clé, aucun adaptateur de production | Selon le plan souscrit |
| Flux RSS (`news_rss_1..3`) | Actualité | Public | Intégré, URL à fournir (`NEWS_RSS_*_URL`) | Non (aucune URL par défaut) | Selon chaque éditeur |

## Ce qui reste bloqué, et pourquoi

1. **SEC EDGAR** : il faut un User-Agent déclarant un contact réel (variable `SEC_CONTACT_EMAIL`). Elle n’est pas inventée et
   l'adresse du propriétaire du compte n'est pas utilisée sans son accord explicite.
2. **Cours de marché officiels** : Stooq et Yahoo ne sont pas des sources officielles ; aucune API gratuite et
   documentée n'a été identifiée pour les cours Euronext. Pour un usage réel partagé, il faut une clé (FMP, Twelve Data, etc.), donc un
   compte : création de compte et acceptation de conditions réservées au propriétaire.
3. **Hôtes du proxy de développement** : seuls `data-api.ecb.europa.eu`, `www.info-financiere.gouv.fr`,
   `data.sec.gov` et `www.sec.gov` ont été ajoutés pour cette session. En auto-hébergement, ces limites
   n'existent pas ; `NODE_USE_ENV_PROXY=1` est nécessaire si un proxy HTTP sortant est imposé.

## Horodatage et fraîcheur

- BCE : `period` = date de référence publiée (pas d'intrajournalier) ; publication vers 16 h CET les jours
  ouvrés TARGET. Une date future est rejetée (garde-fou anti-anticipation).
- AMF : `published_date` + `published_at_raw` tel que publié. Le flux annonce `+00:00` tout en déclarant
  `timezone_uin_dat_amf=01:00` ; les heures rondes de 07:00 suggèrent une heure de Paris étiquetée UTC.
  L'horodatage n'est donc pas converti ; seule la date sert aux tris et filtres.
- `retrieved_at` est stocké pour chaque publication AMF et affiché sous la liste de la fiche société.

## Ajouts du 2026-12-17 (mode réel)

| Source | Données | Statut | Vérifié en réel |
|---|---|---|---|
| Yahoo chart (historique) | 10 ans de barres journalières, dividendes | Intégré (`quotes_history`, job 18:45) | **Oui** : 20 479 séances |
| BCE / Eurostat / OCDE (séries) | €STR, taux de dépôt, courbe 2/10 ans, IPCH, chômage, indicateurs avancés | Intégré (`macro_series`, hors score) | **Oui** : 15 566 observations |
| filings.xbrl.org (ESEF) | Fondamentaux annuels IFRS | Intégré (`fundamentals_esef`, job 07:10, 6 dépôts au plus par passage) | **Partiel** : L'Oréal, TotalEnergies, LVMH, puis coupure de l'hôte depuis le cloud |
| GLEIF / OpenFIGI | LEI, FIGI | Intégré (`reference_identifiers`, hebdomadaire) | **Oui** : 8/8 |
| Flux AMF, BCE | Actualités réglementaires et institutionnelles | Défaut de `NEWS_RSS_1/2` | **Oui** (AMF ponctuellement en maintenance) |
| GDELT DOC 2.0 | Presse mondiale par société | Intégré (`news_gdelt`) | **Non** : coupé par le réseau cloud |
| EODHD, Twelve Data, Alpha Vantage, Finnhub | Cours | Intégrés, actifs avec une clé gratuite | **Non** : aucune clé (compte à créer par le propriétaire) |

Correctifs : Frankfurter `/v2` répondait 404 et la v1 ignore `quotes` (30 devises) → `/v1` + `symbols`.
