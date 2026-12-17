# Plan d'approvisionnement en données — toutes les options

Relevé du 2026-12-16. Statuts :
- **Testé** : requête réelle réussie depuis cette session.
- **Doc** : offre lue sur la page officielle du fournisseur, sans appel réel.
- **nv** : non vérifié.

Aucun compte n'a été créé et aucune condition acceptée : ces deux actions reviennent au propriétaire. Les prix
sont mensuels, hors remise annuelle, tels qu'affichés le jour du relevé.

## 1. Ce que l'algorithme consomme

D'après `src/engine/pipeline.js` et les migrations :

| Couche / besoin | Table | Champs critiques |
|---|---|---|
| Cours (référence, volatilité, backtests) | `quotes_daily` | OHLCV journalier, clôture attestée, historique long |
| `fondamentaux` | `earnings` | CA, BPA, FCF, dette nette, marge EBIT, PER, **date de publication** (point-in-time), **consensus** `revenue_est` / `eps_est` |
| `dividendes` | `dividends` | annonce, détachement, paiement, montant |
| `macro` | `macro_signals` | taux de change ; à enrichir : taux, inflation |
| `actualites`, `politique` | `news`, `regulatory_publications` | articles datés, rattachés à un titre |
| `secteur` | — | signal relatif point-in-time (ADR-013) : indices ou ETF sectoriels |
| Initiés, élus | `insider_transactions`, `political_disclosures` | déclarations officielles |
| `discord` | `discord_forecasts` | bot officiel ou export autorisé |
| Référentiel | `companies` | ISIN, LEI, secteur, devise |

## 2. Sources gratuites et officielles

| Besoin | Source | Statut | Notes |
|---|---|---|---|
| Change | BCE Data Portal, série EXR | **Intégré, testé** | Licence SEBC : citer la source |
| Taux, inflation | BCE : €STR (`EST`), courbe AAA 10 ans (`YC`), HICP (`ICP`) | **Testé** | Même API et même licence que EXR. Le 2026-12-15 : €STR 2,443 %, 10 ans 3,16 % ; HICP (dernière observation 2025-12, sur la série relevée) 1,9 %. Ajout simple au job `ingest_macro` |
| Information réglementée FR | AMF Info-financière (DILA) | **Intégré, testé** | Licence Ouverte 2.0 |
| Fondamentaux annuels UE cotés | filings.xbrl.org (rapports ESEF, XBRL International) | **Testé** | API JSON:API, faits IFRS au format xBRL-JSON. Annuel seulement. TotalEnergies : 8 dépôts, dont l'exercice 2025 publié le 2026-03-27. Pas d'Allemagne ni d'Irlande. Licence du site **nv** |
| Fondamentaux US trimestriels | SEC `companyfacts` (XBRL) | Doc | Gratuit, User-Agent avec contact réel obligatoire : même blocage que Form 4 |
| Initiés US | SEC Form 4 | Intégré, **bloqué** | Contact `SEC_CONTACT_EMAIL` manquant |
| Initiés FR (MAR art. 19) | AMF BDIF | nv | Pas d'API documentée trouvée ; pas dans les jeux Info-financière |
| Référentiel LEI ↔ ISIN | GLEIF API | Doc | Gratuit, sans clé, données CC0 |
| Référentiel ticker ↔ ISIN | OpenFIGI | Doc | Gratuit, sans clé, débit limité |
| Macro UE | Eurostat, OCDE | Doc | Gratuit, sans clé |
| Macro US / mondiale | FRED | Doc | Gratuit mais **clé personnelle** : compte requis |
| Macro FR | INSEE, Banque de France Webstat | Doc | Compte et clé gratuits requis |
| Actualités ouvertes | GDELT DOC API | **Testé** (réponse 429) | Gratuit, limite 1 requête / 5 s, couverture mondiale multilingue. À appeler depuis l'hôte de production, pas via un proxy partagé |
| Consensus compilé par l'émetteur | Pages « consensus » de certains émetteurs (ex. document « Consensus des analystes » diffusé via publicnow) | Doc | Officiel et gratuit, mais par société, irrégulier, PDF ; pas une API |

**Ce qui n'existe pas gratuitement sous licence claire :** cours historiques longs Euronext, consensus
d'analystes européens structuré, indices sectoriels STOXX 600.

## 3. Sources gratuites non officielles (prototypage uniquement)

| Source | Couvre | Limite |
|---|---|---|
| Stooq | Cours EOD, indices | Conditions non publiées (page 404) ; non officielle |
| Yahoo `query1` | Cours, dividendes, calendrier, consensus de base | Les CGU limitent l'accès automatisé ; aucune licence d'API ; peut cesser sans préavis |
| ABC Bourse, Zonebourse, Boursorama | Cours, consensus affichés | ABC Bourse interdit explicitement la récupération automatique ; les autres CGU sont nv. **Ne pas scraper** |

Méridien garde Stooq et Yahoo en repli. Leurs lignes sont étiquetées par source, et la production refuse
les données de démonstration, mais pas ces sources : elles restent marquées « non officielles » dans
`docs/DATA_PROVIDER_MATRIX.md`.

## 4. Offres payantes (pages officielles lues le 2026-12-16)

| Fournisseur | Gratuit | Moins cher | Couvre | Consensus | Euronext réel |
|---|---|---|---|---|---|
| **EODHD** | 20 appels/j, 1 an | EOD €19,99 ; Fundamentals €59,99 ; All-in-One €99,99 | Cours 30+ ans, dividendes, fondamentaux, calendrier, news | Non listé (à tester) | Oui (70+ places), Paris nv |
| **FMP** | 250 appels/j, surtout US | $29 / $69 / $139 | Tout, dont estimations | **Euronext complet seulement à $139** (Ultimate) | Seulement en Ultimate |
| **Twelve Data** | 800 appels/j, US | Grow $29 ; Pro $99 | EOD mondial, dividendes, calendrier ; états financiers dès $99 | Ultra ≥ $329 | Oui dès $29 (EOD) |
| Marketstack | 100 req/mois | $9,99 | Cours, dividendes | Non | Paris nv |
| Tiingo | 1 000 req/j | $30 | Cours, news (surtout US) | Non | nv |
| Finnhub | US seulement | $3 500 pour le mondial | Complet | Oui | Seulement à $3 500 |
| Massive (ex-Polygon), Alpaca | — | $29 / $99 | US seulement | Non | Non |
| Interactive Brokers | Différé 15 min | Euronext L1 €91,50 | Temps réel | Non | Oui, cher pour de l'EOD |
| Euronext NextHistory | — | Sur devis | Source primaire EOD et ajustements | Non | Oui |
| LSEG, Bloomberg, FactSet, S&P, Morningstar | — | Sur devis, institutionnel (nv) | Complet, consensus I/B/E/S, etc. | Oui | Oui |

Licences : tous les plans « personnels » interdisent l'affichage à des tiers. Une plateforme ouverte à
d'autres utilisateurs demande un plan « Business » ou une licence de redistribution.

OpenBB v5 ne fournit pas de données. C'est un agrégateur de sources surtout publiques (BCE, FRED, SEC, OCDE…) ;
ses connecteurs FMP, Tiingo, Alpha Vantage et yfinance ont été retirés.

## 5. Recommandation par budget

**0 €** (faisable maintenant, sans compte) :
1. Ajouter €STR, le taux 10 ans et le HICP de la BCE à la couche `macro` : même adaptateur, même licence.
2. Intégrer les fondamentaux annuels ESEF (filings.xbrl.org), en rattachant les émetteurs par LEI, que le flux
   AMF fournit déjà. Le point-in-time est assuré par la date de publication du dépôt.
3. Ajouter GLEIF (LEI) et OpenFIGI (ISIN ↔ ticker) au référentiel `companies`.
4. Ajouter GDELT comme 4e source d'actualités, en respectant la limite de 1 requête / 5 s.
5. Débloquer la SEC (Form 4 et `companyfacts`) : il suffit d'un contact réel dans `SEC_CONTACT_EMAIL`.

Limite de ce palier : pas de consensus, cours Euronext non officiels, pas de trimestriel UE.

**~20–30 €/mois** : EODHD EOD (€19,99) **ou** Twelve Data Grow ($29).
- Cours Euronext longs et ajustés, dividendes, calendrier (Twelve Data). Remplace Stooq et Yahoo.
- C'est le meilleur gain par euro : les cours alimentent la référence des prévisions, les backtests, et
  rendent possible la couche `secteur` via des ETF sectoriels UCITS.

**~60–140 €/mois** :
- EODHD All-in-One (€99,99) : cours, fondamentaux, calendrier, news. Le consensus est à vérifier sur
  l'essai avant d'acheter.
- **ou** FMP Ultimate ($139) : seule offre de ce relevé qui annonce un consensus Euronext complet.
- Les deux ensemble dépassent le besoin : n'en prendre qu'un.

## 6. Ce qui demande le propriétaire

- **Un contact SEC** (`SEC_CONTACT_EMAIL`).
- **Le choix et la souscription d'un plan payant**, si souhaité. Ensuite, saisir la clé dans
  Admin › Fournisseurs : elle est chiffrée au repos.
- **Une clé FRED / INSEE / Webstat**, si ces séries sont voulues.
- **L'acceptation éventuelle de la licence gratuite** de Trading Agent Data. Ce service est connecté à cette
  session : il couvre les comptes annuels INPI (France, annuel, souvent comptes sociaux) et la SEC.
  Utiliser ses données vaut acceptation de sa licence ; il n'a donc pas été interrogé au-delà de sa
  couverture.
