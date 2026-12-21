# Sondage réel des sources — 2026-12-21

Requêtes HTTPS réelles depuis l'environnement d'exécution cloud (proxy sortant à liste
d'autorisation), une requête par source, sans clé. Ce relevé décrit **cet environnement à cette
date** : il ne certifie ni la disponibilité future ni le comportement depuis une autre adresse IP.

| Source | Point d'accès sondé | Résultat | Interprétation |
|---|---|---|---|
| BCE Data Portal (EXR) | `data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A` | 200, JSON | Opérationnel |
| Frankfurter | `api.frankfurter.dev/v1/latest` | 200 | Opérationnel (`api.frankfurter.app` redirige, 301) |
| SEC `data.sec.gov` (submissions) | `CIK0000320193.json` | 200, 163 Ko | Opérationnel ; `SEC_CONTACT_EMAIL` réel requis en production (politique SEC) |
| SEC `www.sec.gov/files/company_tickers.json` | — | 403 | Refus sans User-Agent identifiant : comportement attendu de la SEC |
| SEC communiqués (RSS) | `www.sec.gov/news/pressreleases.rss` | 200 | Opérationnel |
| GLEIF (LEI) | `api.gleif.org/api/v1/lei-records` | 200 | Opérationnel |
| OpenFIGI | `api.openfigi.com/v3/search` (GET) | 405 | Attendu : l'API n'accepte que POST |
| GDELT DOC 2.0 | `api.gdeltproject.org/api/v2/doc/doc` | 200 en 14 s | Opérationnel mais lent ; délai dédié justifié |
| Eurostat | `une_rt_m` (EA20) | 200 | Opérationnel |
| OCDE SDMX (CLI) | `sdmx.oecd.org/public/rest/data/...DF_CLI` | 200 | Opérationnel |
| AMF Info-financière | `info-financiere.gouv.fr/api/explore/v2.1/catalog/datasets` | 200 | Opérationnel |
| AMF flux RSS | `amf-france.org/fr/flux-rss/display/21` | 200, 228 Ko | Opérationnel |
| BCE communiqués (RSS) | `ecb.europa.eu/rss/press.html` | 200 | Opérationnel |
| HATVP open data | `hatvp.fr/livraison/opendata/liste.csv` | 503 (corps 1,1 Mo reçu) | Réponse incohérente du serveur ; collecte opt-in, à re-vérifier |
| Yahoo chart (query1/query2) | `v8/finance/chart/AIR.PA` | 429 | Limitation de débit sur l'IP sortante partagée ; repli prévu |
| Stooq | `stooq.com/q/l/` | 404 puis connexion réinitialisée | Indisponible depuis cette sortie ; le routeur de cours bascule |
| filings.xbrl.org | `api/filings` | délai dépassé (15 s) | Indisponible depuis cette sortie lors du sondage |
| FRED CSV, US Treasury, AMF BDIF | — | refus du proxy (hôte non autorisé) | Non vérifiable ici ; à tester sur l'instance de production |
| Les Échos, France info (RSS) | — | refus du proxy | Non vérifiable ici |

## Contrôle de préparation (`node scripts/check-readiness.js --online`)

Base réelle : 528 sociétés, 0 ligne de démonstration, 0 ligne historique non vérifiée, aucune
société suivie sans cours récent, clé d'administration de développement inactive. Échecs réseau
limités à `quotes_primary` (Stooq) et aux flux presse bloqués par le proxy. Points de
configuration restant à l'opérateur : `NODE_ENV=production`, `COOKIE_SECURE=true`, `SITE_URL`,
flux dividendes/résultats sous licence, première sauvegarde SQLite et instantané du vault.
