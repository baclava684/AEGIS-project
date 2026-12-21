# Catalogue des API et sources de données — 2026-12-21

- **Méthode** : dépouillement intégral du catalogue
  [public-apis/public-apis](https://github.com/public-apis/public-apis)
  (README récupéré via l'API GitHub le 2026-12-21 : 2 892 entrées, 66
  catégories), croisé avec l'inventaire réel du code
  (`src/ingestion/providerRegistry.js` = 31 fournisseurs enregistrés,
  `.env.example`, `src/ingestion/*.js`), complété par les sources officielles
  hors catalogue déjà en service.
- **Politique du projet** (ADR-005, budget 0 $, local, US + FR/UE) :
  source officielle d'abord, gratuit sans clé d'abord, jamais de contournement
  de paywall, aucune donnée inventée, tout intégrateur testé avant d'être dit
  opérationnel.
- **Vérification live** : impossible depuis l'environnement d'audit (egress
  restreinte, §6 d'`docs/AUDIT-2026-12-21.md`). Les statuts ci-dessous
  distinguent « intégré et testé (fixtures/smoke) » de « live certifié ».

## 1. En service (intégré, testé par la suite)

### 1.1 Sans authentification (clé vide, quota applicatif géré)

| Domaine | Source | Module | Quota / limites connues |
|---|---|---|---|
| Cours (1er recours) | Stooq CSV | `live.js` / `quoteRouter` | débit raisonnable, best-effort |
| Cours + dividendes (repli) | Yahoo chart v8 (2 hôtes) | `live.js` | sans clé, non contractuel |
| Cours consolidé | Mode failover / consensus multi-sources | `quoteRouter.js` | outlier 200 bp, réserve de quota 20 % |
| Identifiants | OpenFIGI | `identifiers.js` | débit réduit sans clé (documenté) |
| Identifiants légaux | GLEIF LEI | `providerRegistry` | sans clé |
| Actualités | GDELT 2.0 | `gdelt.js` | sans clé, volume important |
| Actualités | 5 flux RSS officiels/presse (AMF, BCE, SEC, Les Échos, France Info) | `live.js` | `NEWS_FETCH_TIMEOUT_MS` |
| Macro BCE | Data Portal SDMX (taux directeurs, courbe, HICP) | `macroEcb.js` | sans clé |
| FX | Frankfurter v2 (repli BCE) | `macroGlobal.js` | sans clé |
| Macro US | FRED CSV (VIX, HY, OIS, T10Y2Y…) | `macroFred.js` | sans clé, 10 séries |
| Macro US | US Treasury par yield curve CSV | `macroUsTreasury.js` | domaine public |
| Macro US | NY Fed markets API | `macroGlobal.js` | sans clé |
| Macro UE | Eurostat JSON-stat 2.0 | `macroEurostat.js` | sans clé |
| Macro monde | World Bank, IMF mapper, BIS, OECD SDMX, BLS, INSEE BDM | `macroGlobal.js` / `macroSeries.js` | sans clé, cadences variables |
| Régulateur FR | AMF Info-financière (Datalake v2.1) | `amf.js` | Licence Ouverte |
| Régulateur FR | AMF BDIF (dirigeants MAR art. 19) | `amfBdif.js` | sans clé, IP hors UE filtrables |
| Régulateur US | SEC EDGAR (full-text, filings, XBRL facts, Form 4) | `secClient.js`, `secFacts.js`, `xbrlFundamentals.js` | `SEC_CONTACT_EMAIL` obligatoire, budget 120 s, file durable + quota partagé (010/013/014) |
| Régulateur US | House Clerk (élections/décisions) | `houseClerk.js` | sans clé |
| Patrimoine politique FR | HATVP (catalogue métadonnées, opt-in) | `political.js` | `ENABLE_POLITICAL_FETCH=false` par défaut |
| Crypto contexte | CoinGecko public | `providerRegistry` | rate-limit public |
| Énergie | EIA (clé gratuite optionnelle) | `macroGlobal.js` | `EIA_API_KEY` |
| Dividendes | Yahoo events (repli) + feeds JSON configurables | `dividends.js` | feeds = URL+jeton séparés |

### 1.2 Avec clé gratuite (rotation possible, quota par jour connu)

| Source | Usage | Variable `.env` | Quota gratuit documenté |
|---|---|---|---|
| Financial Modeling Prep | cours, résultats | `FMP_API_KEY` | ~250 req/j |
| Alpha Vantage | cours, indicateurs | `ALPHA_VANTAGE_API_KEY` | 25/j, 5/min |
| Finnhub | cours, initiés | `FINNHUB_API_KEY` | 60/min |
| Twelve Data | cours, FX | `TWELVE_DATA_API_KEY` | 800/j, 8/min |
| Tiingo | EOD ajusté 30+ ans | `TIINGO_API_KEY` | 50/h, 1 000/j |
| EODHD | EOD EU/US | `EODHD_API_KEY` | 20/j |
| Polygon | EOD US (repli) | `POLYGON_API_KEY` | gratuit restreint |
| OpenFIGI | débit majoré | `OPENFIGI_API_KEY` | optionnel |

Gestion transverse : `providerQuota.js` (minute/jour, réserve configurable
`QUOTA_RESERVE_RATIO`), `circuitBreaker.js` (ouverture/fermeture, back-off),
`providerRegistry.js` (coffre AES-256-GCM via `PROVIDER_SECRETS_KEY`,
empreintes, bouton de test Admin), `providerMetrics.js` (latence/observabilité),
routage `failover` ou `consensus` (`QUOTE_FETCH_MODE`).

### 1.3 LLM (désactivé par défaut, `ENABLE_LLM=false`)

Groq, OpenRouter, Gemini, Cloudflare, NVIDIA, ModelScope, Cohere — rotation de
clés gratuites documentée dans `.env.example` ; **désactivé depuis
l'audit du 2026-12-03** (confidentialité tiers + tilt non reproductible).

## 2. Candidats évalués dans le catalogue public-apis

Seules les entrées pertinentes pour un terminal de recherche actions US + FR/UE
sont listées ; le reste du catalogue (animaux, jeux, météo grand public…) est
hors périmètre.

| Candidat (catalogue) | Auth | Décision | Justification |
|---|---|---|---|
| Fed Treasury, Grizzly Bulls | No | **Non — déjà couvert** | doublon des sources officielles US Treasury / FRED déjà intégrées |
| CongressInvests, Veridion, Aletheia, Filingrail, Drillr, BriefTape | apiKey | **Non — doublon commercial** | politique source officielle (EDGAR, House Clerk, Senate EFD déjà traités) ; contrats/paywall à éviter (budget 0 $) |
| Marketstack, Alpaca, IEX, Intrinio, Finage, Hotstoks | apiKey | **Non** | données de marché US déjà couvertes par les sources gratuites intégrées ; gratuité/réactivité non vérifiable ici |
| UK Companies House | OAuth | **Non — hors périmètre** | périmètre déclaré US + FR/UE |
| Duceus (initiés EU/UK registers) | apiKey | **Backlog — Priorité 1 du roadmap** | répond au manque documenté « initiés FR/UE » ; nécessite clé, contrat et vérification live avant toute intégration |
| Registry Pages (registres FR/UK/NO) | No | **Backlog** | identité sociétés FR utile au watchlist ; endpoint et licence à vérifier live d'abord |
| OpenMercantil (BORME ES) | No | **Backlog** | événements sociétés UE ; vérifier cadence et conditions d'usage |
| EU ETF Check (éligibilité PRIIPs) | No | **Backlog** | pertinent investisseur UE ; forme de réponse à vérifier |
| Econdb (macro mondial) | No | **Non (à ce stade)** | 10+ sources macro déjà intégrées ; ajouter sans test live nuirait à la fiabilité |
| Fear Gauge, Helium, FXNewsBias | No/apiKey | **Rejeté** | sentiment/propension non officialisables : provenance non vérifiable, contraire à la politique de sources |
| Futures Clock, Goldprice.dev | No | **Backlog faible** | confort ; aucun besoin moteur identifié |
| Political Polls | apiKey | **Backlog** | hors couverture actuelle de la couche politique |
| data.europa.eu, ESMA registers, Banque de France (EDISP), e-justice FR | No | **Backlog officiel** | sources officielles UE/FR recherchées hors catalogue ; à évaluer avec le même protocole (spec + fixtures + test live) |

**Règle d'or rappelée** : un candidat n'est intégré qu'après (1) lecture de la
spécification officielle, (2) licence/conditions vérifiées, (3) adaptateur +
`CircuitBreaker` + quota, (4) tests fixtures + smoke, (5) **premier appel live
réellement observé** sur un poste autorisé. Étape (5) non réalisable depuis
l'environnement d'audit du 2026-12-21.

## 3. Emplacements des clés (jamais de valeur dans le dépôt)

Toutes les clés se remplissent dans `.env` (copie de `.env.example`, déjà
annoté avec les URL d'inscription gratuites et les quotas) ou, pour les
webhooks et fournisseurs pilotés par l'UI, via **Admin › Fournisseurs** (coffre
chiffré AES-256-GCM, `PROVIDER_SECRETS_KEY` à générer :
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`).

## 4. Vérification d'intégrité des sources existantes

- Circuit de test : `npm run verify:all` (625 tests dont suites live sur
  fixtures : 09, 43–49, 88, 95…), `npm run smoke` (HTTP E2E réel).
- État des sources en production : `/status` et `/donnees`
  (`GET /api/v1/data/quality`) — comptes, dates éligibles, derniers succès/échecs.
- Santé : `/health` (`sourcesDown`, `sourcesUnverified`, `jobs_with_issues`).
- `npm run ops:check` : readiness d'exploitation.
