import crypto from 'node:crypto';
import { SecretBox, SecretBoxError, masterKeyStatus } from '../security/secretBox.js';
import { parseEcbExrCsv, parseFrankfurterRates } from './live.js';
import { parseAmfPage } from './amf.js';

/**
 * Registre central des fournisseurs de données (cahier des charges §5.6).
 *
 * Deux natures d'information, volontairement séparées :
 * - le **catalogue** ci-dessous : faits déclaratifs (documentation, authentification, sources internes
 *   branchées). Quotas, tarifs et couverture évoluent : ils sont libellés « à vérifier » tant qu'aucune
 *   vérification datée n'a été faite (`last_verified_at: null`), jamais présentés comme garantis ;
 * - l'**état local** en SQLite (migration 015) : activation par l'administrateur, identifiant chiffré,
 *   dernier test réel. Un fournisseur n'est jamais dit « connecté » sans test API réussi.
 *
 * Les secrets ne quittent ce module que par `resolveSecret()`, appelé par les adaptateurs réseau
 * côté serveur. Aucune méthode publique ne renvoie le secret à l'API, au navigateur ou aux journaux.
 */

const PENDING_VERIFICATION = 'Non vérifié dans le dépôt : consulter la documentation officielle avant usage.';

export const PROVIDER_CATALOG = Object.freeze([
  {
    id: 'sec_edgar',
    name: 'SEC EDGAR',
    category: 'regulatory',
    priority: 1,
    country: 'US',
    docs_url: 'https://www.sec.gov/search-filings/edgar-application-programming-interfaces',
    signup_url: null,
    base_url: 'https://data.sec.gov',
    auth_type: 'contact_header',
    auth_note: 'Aucune clé ; en-tête User-Agent avec contact réel exigé (SEC_CONTACT_EMAIL).',
    pricing: 'public',
    coverage: 'Dépôts réglementaires US (Formulaires 3/4/5 utilisés ici : Form 4).',
    delay: 'Publication EDGAR ; heure d’acceptation à valider sur instance autorisée.',
    quota_note: 'Politique « fair access » de la SEC ; budget et quota partagé appliqués localement (migration 014).',
    license_note: 'Données publiques du gouvernement US ; respecter la politique d’accès SEC.',
    integration_status: 'integrated',
    sources: ['insider_edgar'],
    env_credential: null,
    test: null,
  },
  {
    id: 'hatvp',
    name: 'HATVP — open data',
    category: 'regulatory',
    priority: 1,
    country: 'FR',
    docs_url: 'https://www.hatvp.fr/open-data/',
    signup_url: null,
    base_url: 'https://www.hatvp.fr',
    auth_type: 'none',
    auth_note: 'Aucune clé ; collecte opt-in (ENABLE_POLITICAL_FETCH).',
    pricing: 'public',
    coverage: 'Catalogue des déclarations publiées (métadonnées) ; pas de transactions.',
    delay: PENDING_VERIFICATION,
    quota_note: PENDING_VERIFICATION,
    license_note: 'Licence ouverte annoncée par la HATVP ; données personnelles : revue requise avant extraction.',
    integration_status: 'integrated',
    sources: ['political_hatvp'],
    env_credential: null,
    test: null,
  },
  {
    id: 'amf_info_financiere',
    name: 'AMF — Info-financière (DILA) et BDIF (MAR art. 19)',
    category: 'regulatory',
    priority: 1,
    country: 'FR',
    docs_url: 'https://www.info-financiere.gouv.fr/api/explore/v2.1/console',
    signup_url: null,
    base_url: 'https://www.info-financiere.gouv.fr/api/explore/v2.1',
    auth_type: 'none',
    auth_note: 'Aucune clé (API Explore Opendatasoft publique).',
    pricing: 'public',
    coverage: 'Information réglementée déposée auprès de l’AMF (jeu flux-amf-new-prod : résultats, droits de vote, rachats d’actions, franchissements de seuil, etc.), filtrée sur les ISIN suivis ; métadonnées et lien vers le document publié. Déclarations des dirigeants (MAR art. 19 / CMF L.621-18-2) via l’API publique BDIF `informations?typesInformation=DD` (catalogue et liens PDF ; extraction PDF non automatisée).',
    delay: 'Publication au fil de l’eau par les diffuseurs ; job horaire 06:00-22:00. Horodatage publié en +00:00 avec un fuseau déclaré séparé : conservé brut.',
    quota_note: 'Info-financière (Opendatasoft) : 100 enregistrements par page, offset + limit ≤ 10 000 ; collecte bornée à 2 000 enregistrements par exécution. BDIF : aucune clé ; certaines IP hors UE peuvent recevoir HTTP 500 côté AMF.',
    license_note: 'Licence Ouverte / Etalab (fr-lo), vérifiée le 2026-12-16 dans les métadonnées du jeu : réutilisation libre avec mention de la source. La DILA signale des données personnelles possibles dans les documents et demande de répercuter ses mises à jour (relecture = mise à jour de la ligne).',
    integration_status: 'integrated',
    sources: ['regulatory_amf', 'universe_paris', 'amf_bdif'],
    env_credential: null,
    test: { kind: 'amf' },
  },
  {
    id: 'house_clerk',
    name: 'US House Clerk (PTR STOCK Act)',
    category: 'regulatory',
    priority: 1,
    country: 'US',
    docs_url: 'https://disclosures-clerk.house.gov/FinancialDisclosure',
    signup_url: null,
    base_url: 'https://disclosures-clerk.house.gov',
    auth_type: 'none',
    auth_note: 'Aucune clé ; collecte opt-in (ENABLE_POLITICAL_FETCH=true). Archive annuelle domaine public `{YEAR}FD.zip`.',
    pricing: 'public',
    coverage: 'Catalogue des Periodic Transaction Reports (FilingType=P) de la Chambre des représentants US ; liens PDF officiels uniquement.',
    delay: 'Publication officielle sous 30 à 45 jours après transaction (STOCK Act).',
    quota_note: 'Archive ZIP annuelle ; mise en cache locale recommandée.',
    license_note: 'Domaine public fédéral US (aucun mur d’acceptation de conditions).',
    integration_status: 'integrated',
    sources: ['political_house_clerk'],
    env_credential: null,
    test: null,
  },
  {
    id: 'ecb_data_portal',
    name: 'BCE — Data Portal (SDMX 2.1)',
    category: 'macro',
    priority: 1,
    country: 'EU',
    docs_url: 'https://data.ecb.europa.eu/help/api/overview',
    signup_url: null,
    base_url: 'https://data-api.ecb.europa.eu/service/data',
    auth_type: 'none',
    auth_note: 'Aucune clé. SDMX REST CSV (`format=csvdata`).',
    pricing: 'public',
    coverage: 'Taux de change de référence BCE (série EXR, quotidienne, devise/EUR ; source primaire du change), taux directeurs BCE (DFR, MRR), courbe des taux AAA (2A/10A), inflation HICP zone euro (globale et sous-jacente XEF000).',
    delay: 'Publication officielle BCE (quotidienne pour taux/courbes, mensuelle pour HICP).',
    quota_note: 'Client REST standard à faible concurrence (l’ancien hôte sdw-wsrest a fermé en oct. 2025).',
    license_note: 'Politique SEBC de réutilisation (vérifiée le 2026-12-16) : réutilisation gratuite, y compris commerciale, à condition de citer la source (« Source : statistiques BCE ») et de ne pas modifier les valeurs ni les métadonnées ; pas de garantie de continuité des séries. https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html',
    integration_status: 'integrated',
    sources: ['macro_ecb', 'macro_ecb_fx'],
    env_credential: null,
    test: { kind: 'ecb' },
  },
  {
    id: 'us_treasury',
    name: 'US Treasury (courbe des taux)',
    category: 'macro',
    priority: 1,
    country: 'US',
    docs_url: 'https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics',
    signup_url: null,
    base_url: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv',
    auth_type: 'none',
    auth_note: 'Aucune clé. CSV annuel officiel Daily Treasury Par Yield Curve Rates (1990 à aujourd’hui).',
    pricing: 'public',
    coverage: 'Rendements US Treasury CMT 3M, 2A, 5A, 10A, 30A pour taux sans risque USD et pente de courbe.',
    delay: 'Publication quotidienne officielle vers 18h ET (jours ouvrés).',
    quota_note: 'Cache HTTP conditionnel local (6 h) ; plafond de politesse 5/min, 60/j.',
    license_note: 'Domaine public fédéral US.',
    integration_status: 'integrated',
    sources: ['macro_us_treasury'],
    env_credential: null,
    test: null,
  },
  {
    id: 'fred',
    name: 'FRED (St. Louis Fed — CSV)',
    category: 'macro',
    priority: 1,
    country: 'US',
    docs_url: 'https://fred.stlouisfed.org/',
    signup_url: null,
    base_url: 'https://fred.stlouisfed.org/graph/fredgraph.csv',
    auth_type: 'none',
    auth_note: 'Aucune clé requise pour `fredgraph.csv` (VIXCLS, BAMLH0A0HYM2, BAMLC0A0CM, T10Y2Y, FEDFUNDS, DGS10, DGS2, UNRATE, CPIAUCSL).',
    pricing: 'public',
    coverage: 'Volatilité (VIX), spreads de crédit (HY/IG OAS), pente 10A−2A, Fed Funds, emploi et inflation US.',
    delay: 'Quotidienne ou mensuelle selon série (un jour ouvré de délai sur certaines séries).',
    quota_note: 'Cache HTTP conditionnel local (6 h) ; plafond de politesse 5/min, 120/j.',
    license_note: 'Données publiques St. Louis Fed / vérifier droits tiers ICE BofA selon redistribution.',
    integration_status: 'integrated',
    sources: ['macro_fred'],
    env_credential: null,
    test: null,
  },
  {
    id: 'eurostat',
    name: 'Eurostat (JSON-stat 2.0)',
    category: 'macro',
    priority: 1,
    country: 'EU',
    docs_url: 'https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-detailed-guidelines',
    signup_url: null,
    base_url: 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data',
    auth_type: 'none',
    auth_note: 'Aucune clé. API Dissemination JSON-stat 2.0 (une_rt_m, prc_hicp_minr, prc_hicp_midx).',
    pricing: 'public',
    coverage: 'Chômage zone euro (EA20), inflation IPCH annuelle et indice base 2015=100 (recoupement indépendant BCE).',
    delay: 'Publication mensuelle officielle Eurostat (statuts p provisoire, e estimé, b rupture).',
    quota_note: 'Cache HTTP conditionnel local (12 h) ; plafond de politesse 5/min, 120/j.',
    license_note: 'Réutilisation autorisée par la Commission européenne avec attribution de la source.',
    integration_status: 'integrated',
    sources: ['macro_eurostat'],
    env_credential: null,
    test: null,
  },
  {
    id: 'world_bank',
    name: 'World Bank Indicators v2',
    category: 'macro',
    priority: 1,
    country: 'INTL',
    docs_url: 'https://datahelpdesk.worldbank.org/knowledgebase/articles/889392',
    signup_url: null,
    base_url: 'https://api.worldbank.org/v2',
    auth_type: 'none',
    auth_note: 'Aucune clé requise (JSON public, cache HTTP 24 h).',
    pricing: 'public',
    coverage: 'Croissance PIB réel, inflation CPI, dette publique % PIB pour EMU, USA, FRA, DEU.',
    delay: 'Publication annuelle / trimestrielle officielle Banque mondiale.',
    quota_note: 'Cache local 24 h ; plafond de politesse 5/min, 60/j.',
    license_note: 'Licence CC BY 4.0 (attribution Banque mondiale).',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'ny_fed_markets',
    name: 'Federal Reserve Bank of NY',
    category: 'macro',
    priority: 1,
    country: 'US',
    docs_url: 'https://markets.newyorkfed.org/static/docs/markets-api.html',
    signup_url: null,
    base_url: 'https://markets.newyorkfed.org/api',
    auth_type: 'none',
    auth_note: 'Aucune clé requise (JSON officiel public).',
    pricing: 'public',
    coverage: 'Taux de référence SOFR, EFFR, OBFR, volumes repo et stress de financement USD.',
    delay: 'Publication quotidienne officielle NY Fed.',
    quota_note: 'Cache local 1 h ; plafond de politesse 5/min, 120/j.',
    license_note: 'Domaine public fédéral US (Réserve fédérale de New York).',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'imf_sdmx',
    name: 'FMI DataMapper API v1',
    category: 'macro',
    priority: 1,
    country: 'INTL',
    docs_url: 'https://www.imf.org/external/datamapper/api/help',
    signup_url: null,
    base_url: 'https://www.imf.org/external/datamapper/api/v1',
    auth_type: 'none',
    auth_note: 'Aucune clé requise (JSON officiel public).',
    pricing: 'public',
    coverage: 'PIB réel (NGDP_RPCH), inflation, dette brute % PIB (USA, FRA, DEU, EUR, CHN, JPN).',
    delay: 'Publication WEO semi-annuelle officielle FMI.',
    quota_note: 'Cache local 24 h ; plafond de politesse 5/min, 60/j.',
    license_note: 'Données publiques FMI avec mention de source.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'bis_stats',
    name: 'BIS SDMX Statistics v2',
    category: 'macro',
    priority: 1,
    country: 'INTL',
    docs_url: 'https://stats.bis.org/api-doc/v2/',
    signup_url: null,
    base_url: 'https://stats.bis.org/api/v2/data/dataflow/BIS',
    auth_type: 'none',
    auth_note: 'Aucune clé requise (SDMX CSV officiel v2).',
    pricing: 'public',
    coverage: 'Taux directeurs banques centrales (WS_CBP : US, XM, GB, JP, CH).',
    delay: 'Publication mensuelle officielle Banque des règlements internationaux.',
    quota_note: 'Cache local 12 h ; plafond de politesse 5/min, 60/j.',
    license_note: 'Réutilisation autorisée par la BRI avec attribution.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'oecd_sdmx',
    name: 'OCDE SDMX Data Explorer',
    category: 'macro',
    priority: 1,
    country: 'INTL',
    docs_url: 'https://www.oecd.org/en/data/insights/data-explainers/2024/09/api.html',
    signup_url: null,
    base_url: 'https://sdmx.oecd.org/public/rest/data',
    auth_type: 'none',
    auth_note: 'Aucune clé requise (SDMX CSV officiel).',
    pricing: 'public',
    coverage: 'Indicateurs avancés composites CLI (EA20, USA, FRA, DEU, JPN, CHN).',
    delay: 'Publication mensuelle officielle OCDE.',
    quota_note: 'Cache local 12 h ; plafond de politesse 5/min, 60/j.',
    license_note: 'Données ouvertes OCDE avec attribution.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'bls_public',
    name: 'US BLS Public API v2',
    category: 'macro',
    priority: 2,
    country: 'US',
    docs_url: 'https://www.bls.gov/developers/',
    signup_url: null,
    base_url: 'https://api.bls.gov/publicAPI/v2/timeseries/data/',
    auth_type: 'none',
    auth_note: 'Aucune clé pour le palier 25 req/j (POST JSON officiel ; clé gratuite optionnelle 500/j).',
    pricing: 'public',
    coverage: 'CPI-U, Core CPI, chômage LNS14000000, Non-Farm Payrolls CES0000000001.',
    delay: 'Publication officielle US Bureau of Labor Statistics.',
    quota_note: 'Plafond local : 5/min, 25/j sans clé.',
    license_note: 'Domaine public fédéral US.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'insee_bdm',
    name: 'INSEE BDM (SDMX France)',
    category: 'macro',
    priority: 2,
    country: 'FR',
    docs_url: 'https://www.insee.fr/fr/statistiques/series/102652580',
    signup_url: null,
    base_url: 'https://bdm.insee.fr/series/sdmx/data/SERIES_BDM',
    auth_type: 'none',
    auth_note: 'Aucune clé requise (SDMX XML public INSEE).',
    pricing: 'public',
    coverage: 'IPC France, chômage BIT, climat des affaires souverain français.',
    delay: 'Publication officielle INSEE.',
    quota_note: 'Cache local 12 h ; plafond de politesse 5/min, 60/j.',
    license_note: 'Licence Ouverte 2.0 Etalab / INSEE.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'coingecko_public',
    name: 'CoinGecko Public API v3',
    category: 'market',
    priority: 3,
    country: 'INTL',
    docs_url: 'https://docs.coingecko.com/v3.0.1/reference/introduction',
    signup_url: null,
    base_url: 'https://api.coingecko.com/api/v3',
    auth_type: 'none',
    auth_note: 'Aucune clé pour les appels publics ponctuels (cache local 15 min).',
    pricing: 'public',
    coverage: 'BTC/USD et ETH/USD spot + variation 24 h (baromètre liquidité / appétit au risque).',
    delay: 'Quasi temps réel / agrégé.',
    quota_note: 'Plafond local conservateur : 5/min, 120/j.',
    license_note: 'Usage interne avec attribution CoinGecko.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'frankfurter',
    name: 'Frankfurter (taux BCE)',
    category: 'macro',
    priority: 2,
    country: 'EU',
    docs_url: 'https://frankfurter.dev/',
    signup_url: null,
    base_url: 'https://api.frankfurter.dev/v2',
    auth_type: 'none',
    auth_note: 'Aucune clé. Point épinglé : `/v2/providers/ecb/rates` (source BCE exclusive).',
    pricing: 'public',
    coverage: 'Taux de change de référence publiés par la BCE.',
    delay: 'Publication quotidienne BCE (jours ouvrés).',
    quota_note: 'Public sans clé ; usage raisonnable recommandé.',
    license_note: 'Open source (MIT) ; données de référence BCE.',
    integration_status: 'integrated',
    sources: ['macro_frankfurter'],
    env_credential: null,
    test: { kind: 'frankfurter' },
  },
  {
    id: 'macro_official',
    name: 'Séries macro officielles (BCE, Eurostat, OCDE)',
    category: 'macro',
    priority: 1,
    country: 'EU',
    docs_url: 'https://data.ecb.europa.eu/help/api/overview',
    signup_url: null,
    base_url: null,
    auth_type: 'none',
    auth_note: 'Aucune clé (BCE SDMX, Eurostat JSON-stat, OCDE SDMX).',
    pricing: 'public',
    coverage: '€STR, taux de dépôt BCE, courbe AAA 2 et 10 ans, IPCH zone euro et France, chômage France, indicateurs avancés OCDE (France, Allemagne, États-Unis, G7). Historique depuis 2000.',
    delay: 'Quotidien (BCE) ou mensuel (Eurostat, OCDE), selon la publication.',
    quota_note: 'Aucun quota publié ; 11 requêtes séquentielles toutes les 6 h.',
    license_note: 'BCE : citer « Source : statistiques BCE » ; Eurostat : réutilisation avec mention de la source ; OCDE : conditions OCDE. Stocké hors score (macro_observations).',
    integration_status: 'integrated',
    sources: ['macro_series'],
    env_credential: null,
    test: null,
  },
  {
    id: 'gleif',
    name: 'GLEIF (LEI) et OpenFIGI (FIGI)',
    category: 'reference',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://www.gleif.org/en/lei-data/gleif-api',
    signup_url: null,
    base_url: 'https://api.gleif.org/api/v1',
    auth_type: 'none',
    auth_note: 'Aucune clé (GLEIF) ; OpenFIGI fonctionne sans clé avec un débit réduit.',
    pricing: 'public',
    coverage: 'ISIN → LEI (GLEIF) et ISIN → FIGI / ticker (OpenFIGI) pour la table companies.',
    delay: 'Hebdomadaire (dimanche 05:10).',
    quota_note: 'OpenFIGI sans clé : lots de 10, 2,5 s entre lots.',
    license_note: 'GLEIF : données sous licence CC0. OpenFIGI : conditions Bloomberg OpenFIGI (à revérifier).',
    integration_status: 'integrated',
    sources: ['reference_identifiers'],
    env_credential: null,
    test: null,
  },
  {
    id: 'openfigi',
    name: 'OpenFIGI (clé facultative)',
    category: 'reference',
    priority: 3,
    country: 'INTL',
    docs_url: 'https://www.openfigi.com/api',
    signup_url: 'https://www.openfigi.com/user/signup',
    base_url: 'https://api.openfigi.com/v3',
    auth_type: 'api_key',
    auth_note: 'Facultative : sans clé, le référentiel fonctionne avec un débit réduit.',
    pricing: 'public',
    coverage: 'Augmente le débit du job ingest_reference.',
    delay: 'Hebdomadaire.',
    quota_note: PENDING_VERIFICATION,
    license_note: PENDING_VERIFICATION,
    integration_status: 'integrated',
    sources: [],
    env_credential: 'openFigiApiKey',
    test: null,
  },
  {
    id: 'gdelt',
    name: 'GDELT DOC 2.0 (actualités mondiales)',
    category: 'news',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/',
    signup_url: null,
    base_url: 'https://api.gdeltproject.org/api/v2/doc/doc',
    auth_type: 'none',
    auth_note: 'Aucune clé ; 1 requête toutes les 5 s au plus.',
    pricing: 'public',
    coverage: 'Articles de presse mondiaux FR/EN par société suivie (titre, lien, domaine, date) ; tonalité lexicale du titre, comme les flux RSS.',
    delay: 'Job horaire 06:00-23:00 ; fenêtre de 3 jours.',
    quota_note: 'Limite publiée : 1 requête / 5 s ; réponse 429 au-delà.',
    license_note: 'Accès libre ; les articles restent la propriété de leurs éditeurs (titre + lien seulement).',
    integration_status: 'integrated',
    sources: ['news_gdelt'],
    env_credential: null,
    test: null,
  },
  {
    id: 'stooq',
    name: 'Stooq (cours CSV)',
    category: 'market',
    priority: 3,
    country: 'INTL',
    docs_url: 'https://stooq.com/',
    signup_url: null,
    base_url: 'https://stooq.com',
    auth_type: 'none',
    auth_note: 'Aucune clé ; URL configurable (QUOTES_PRIMARY_URL).',
    pricing: 'public',
    coverage: PENDING_VERIFICATION,
    delay: 'Données potentiellement retardées.',
    quota_note: PENDING_VERIFICATION,
    license_note: 'Conditions d’utilisation à vérifier avant usage hors recherche personnelle.',
    integration_status: 'integrated',
    sources: ['quotes_primary'],
    env_credential: null,
    test: null,
  },
  {
    id: 'yahoo_chart',
    name: 'Yahoo Finance (chart, non officiel)',
    category: 'market',
    priority: 3,
    country: 'INTL',
    docs_url: null,
    signup_url: null,
    base_url: 'https://query1.finance.yahoo.com',
    auth_type: 'none',
    auth_note: 'Point d’accès non documenté officiellement ; peut changer sans préavis.',
    pricing: 'public',
    coverage: 'Cours de repli et historique des dividendes.',
    delay: 'Données potentiellement retardées.',
    quota_note: PENDING_VERIFICATION,
    license_note: 'Conditions d’utilisation Yahoo à vérifier ; ne jamais remplacer un document réglementaire.',
    integration_status: 'integrated',
    sources: ['quotes_fallback', 'dividends_yahoo'],
    env_credential: null,
    test: null,
  },
  {
    id: 'fmp',
    name: 'Financial Modeling Prep',
    category: 'market',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://site.financialmodelingprep.com/developer/docs',
    signup_url: 'https://site.financialmodelingprep.com/register',
    base_url: 'https://financialmodelingprep.com/stable',
    auth_type: 'api_key',
    auth_note: 'Clé personnelle (Admin › Fournisseurs) ou FMP_API_KEY.',
    pricing: 'freemium — palier gratuit et endpoints couverts à vérifier',
    coverage: 'Cours et résultats ; couverture par endpoint dépendante du plan.',
    delay: PENDING_VERIFICATION,
    quota_note: PENDING_VERIFICATION,
    license_note: 'Conditions du plan souscrit.',
    integration_status: 'integrated',
    sources: ['quotes_fmp'],
    // earnings_feed : repli FMP gaté par resolveSecret ; un flux sous licence EARNINGS_FEED_URL reste indépendant.
    env_credential: 'fmpApiKey',
    test: { kind: 'fmp' },
  },
  {
    id: 'alpha_vantage',
    name: 'Alpha Vantage',
    category: 'market',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://www.alphavantage.co/documentation/',
    signup_url: 'https://www.alphavantage.co/support/#api-key',
    base_url: 'https://www.alphavantage.co',
    auth_type: 'api_key',
    auth_note: 'Clé personnelle gratuite (Admin › Fournisseurs ou ALPHA_VANTAGE_API_KEY).',
    pricing: 'freemium — palier gratuit : 25 req/jour, 5 req/min (usage personnel)',
    coverage: 'Cours (GLOBAL_QUOTE), historique compact 100 j (TIME_SERIES_DAILY), résultats trimestriels (EARNINGS). Suffixe Paris `.PAR` non vérifié en réel (aucune clé).',
    delay: 'Fin de journée / temps différé selon marché.',
    quota_note: 'Plafond strict appliqué localement : 5 req/min et 25 req/jour (UTC) dans provider_usage.',
    license_note: 'Usage personnel selon les CGU Alpha Vantage ; outputsize=full et DAILY_ADJUSTED sont premium.',
    integration_status: 'integrated',
    sources: ['quotes_alpha_vantage'],
    env_credential: 'alphaVantageApiKey',
    test: { kind: 'alpha_vantage' },
  },
  {
    id: 'finnhub',
    name: 'Finnhub',
    category: 'market',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://finnhub.io/docs/api',
    signup_url: 'https://finnhub.io/register',
    base_url: 'https://finnhub.io/api/v1',
    auth_type: 'api_key',
    auth_note: 'Clé personnelle gratuite via en-tête X-Finnhub-Token (Admin › Fournisseurs ou FINNHUB_API_KEY).',
    pricing: 'freemium — palier gratuit : 60 req/min',
    coverage: 'Cours (/quote), actualités société 1 an (/company-news), résultats (/stock/earnings). Palier gratuit : actions US seulement (page pricing, 2026-12-16) ; l’Europe exige l’offre mondiale.',
    delay: 'Temps réel US limité / différé selon place.',
    quota_note: 'Plafond local : 60 req/min (UTC) dans provider_usage.',
    license_note: 'Certains endpoints (/stock/candle, dividendes, insider) peuvent requérir un plan payant.',
    integration_status: 'integrated',
    sources: ['quotes_finnhub'],
    env_credential: 'finnhubApiKey',
    test: { kind: 'finnhub' },
  },
  {
    id: 'twelve_data',
    name: 'Twelve Data',
    category: 'market',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://twelvedata.com/docs',
    signup_url: 'https://twelvedata.com/register',
    base_url: 'https://api.twelvedata.com',
    auth_type: 'api_key',
    auth_note: 'Clé personnelle gratuite via en-tête Authorization: apikey (Admin › Fournisseurs ou TWELVE_DATA_API_KEY).',
    pricing: 'freemium — palier gratuit Basic : 8 crédits/min, 800 crédits/jour',
    coverage: 'Cours (/quote), historique OHLCV (/time_series), dividendes (/dividends). Euronext non garanti au palier gratuit (dès l’offre Grow, page pricing 2026-12-16).',
    delay: 'Fin de journée / temps différé selon place.',
    quota_note: 'Plafond local : 8 req/min et 800 req/jour (UTC) dans provider_usage.',
    license_note: 'Usage personnel/interne selon le plan Basic Twelve Data.',
    integration_status: 'integrated',
    sources: ['quotes_twelve_data'],
    env_credential: 'twelveDataApiKey',
    test: { kind: 'twelve_data' },
  },
  {
    id: 'tiingo',
    name: 'Tiingo',
    category: 'market',
    priority: 1,
    country: 'US',
    docs_url: 'https://www.tiingo.com/documentation/end-of-day',
    signup_url: 'https://www.tiingo.com/account/api/token',
    base_url: 'https://api.tiingo.com',
    auth_type: 'api_key',
    auth_note: 'Clé personnelle gratuite via en-tête Authorization: Token (Admin › Fournisseurs ou TIINGO_API_KEY).',
    pricing: 'freemium — Starter gratuit : 50 req/h, 1 000 req/j, 500 symboles/mois',
    coverage: '30+ ans d’historique EOD ajusté (splits/dividendes) + cours consolidés US 24×5.',
    delay: 'Fin de journée / temps réel US IEX.',
    quota_note: 'Plafond local : 50 req/h et 1 000 req/j (UTC). Meilleur ratio gratuit pour backtests US.',
    license_note: 'Usage personnel/interne uniquement sur le plan Starter (pas de redistribution publique).',
    integration_status: 'integrated',
    sources: ['quotes_tiingo'],
    env_credential: 'tiingoApiKey',
    test: { kind: 'tiingo' },
  },
  {
    id: 'eodhd',
    name: 'EODHD',
    category: 'market',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://eodhd.com/financial-apis/',
    signup_url: 'https://eodhd.com/register',
    base_url: 'https://eodhd.com/api',
    auth_type: 'api_key',
    auth_note: 'Clé personnelle gratuite (Admin › Fournisseurs ou EODHD_API_KEY) ; URL toujours masquée.',
    pricing: 'freemium — palier gratuit : 20 req/jour, 1 an d’historique EOD',
    coverage: 'Cours et historique ajusté EOD actions EU/US (.PA, .US, .XETRA), ETF, FX. Euronext (suffixes .PA / .AS) ; Paris non vérifié en réel (aucune clé).',
    delay: 'Fin de journée.',
    quota_note: 'Plafond strict local : 20 req/jour (UTC) dans provider_usage.',
    license_note: 'Usage personnel selon le plan gratuit EODHD.',
    integration_status: 'integrated',
    sources: ['quotes_eodhd'],
    env_credential: 'eodhdApiKey',
    test: { kind: 'eodhd' },
  },
  {
    id: 'polygon_io',
    name: 'Polygon.io',
    category: 'market',
    priority: 2,
    country: 'US',
    docs_url: 'https://polygon.io/docs/stocks',
    signup_url: 'https://polygon.io/dashboard/signup',
    base_url: 'https://api.polygon.io',
    auth_type: 'api_key',
    auth_note: 'Clé gratuite via en-tête Authorization: Bearer (POLYGON_API_KEY ou Admin › Fournisseurs).',
    pricing: 'freemium — palier gratuit : 5 req/min',
    coverage: 'Cours EOD OHLCV ajustés (/v2/aggs/ticker/{SYMBOL}/prev) actions et ETF US.',
    delay: 'Fin de journée.',
    quota_note: 'Plafond local : 5 req/min.',
    license_note: 'Usage personnel selon conditions Polygon.io.',
    integration_status: 'integrated',
    sources: ['quotes_polygon'],
    env_credential: 'polygonApiKey',
    test: null,
  },
  {
    id: 'eia_open_data',
    name: 'US EIA Open Data v2',
    category: 'macro',
    priority: 1,
    country: 'US',
    docs_url: 'https://www.eia.gov/opendata/documentation.php',
    signup_url: 'https://www.eia.gov/opendata/register.php',
    base_url: 'https://api.eia.gov/v2',
    auth_type: 'api_key',
    auth_note: 'Clé gratuite obligatoire EIA (EIA_API_KEY ou Admin › Fournisseurs) ; jamais journalisée.',
    pricing: 'public avec clé gratuite',
    coverage: 'Prix spot officiels WTI (RWTC) et Brent (RBRTE) — alpha énergie & inflation.',
    delay: 'Publication officielle US Energy Information Administration.',
    quota_note: 'Cache local 6 h ; plafond local : 5/min, 250/j.',
    license_note: 'Domaine public fédéral US.',
    integration_status: 'integrated',
    sources: ['macro_eia'],
    env_credential: 'eiaApiKey',
    test: null,
  },
].map((entry) => Object.freeze({ ...entry, last_verified_at: null })));

const CATALOG_BY_ID = new Map(PROVIDER_CATALOG.map((p) => [p.id, p]));
const MAX_SECRET_LENGTH = 512;

export const TEST_STATUS_MESSAGES = Object.freeze({
  ok: 'Réponse valide du fournisseur.',
  auth_failed: 'Identifiant refusé par le fournisseur.',
  quota_exceeded: 'Quota ou limite de débit atteint selon le fournisseur.',
  unreachable: 'Fournisseur injoignable (réseau, délai ou refus de connexion).',
  unexpected_response: 'Réponse inattendue : format ou statut non reconnu.',
  live_disabled: 'Test non exécuté : ENABLE_LIVE_FETCH=false (aucun appel réseau).',
  not_supported: 'Aucun test automatique défini pour ce fournisseur.',
});

function httpError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

/** Valide un secret soumis : chaîne imprimable, sans espace interne, longueur bornée. */
export function validateSecretInput(raw) {
  if (typeof raw !== 'string') throw httpError(400, 'Champ « secret » (chaîne) requis.');
  const value = raw.trim();
  if (value.length < 8 || value.length > MAX_SECRET_LENGTH) throw httpError(400, `Le secret doit contenir entre 8 et ${MAX_SECRET_LENGTH} caractères.`);
  if (!/^[\x21-\x7e]+$/.test(value)) throw httpError(400, 'Le secret ne doit contenir que des caractères ASCII imprimables, sans espace.');
  return value;
}

async function timedFetch(fetchImpl, url, { headers = {}, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'Meridien/1.0 provider-test', Accept: 'application/json', ...headers },
      redirect: 'error',
      signal: controller.signal,
    });
    // Corps borné : un test ne doit jamais charger une réponse volumineuse.
    const text = (await res.text()).slice(0, 65_536);
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonOrNull(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * Interprète une réponse de test. Les messages renvoyés sont fixes : jamais d'extrait de corps
 * fournisseur (qui pourrait réfléchir la clé) ni d'URL (qui peut la contenir en paramètre).
 */
export function classifyTestResponse(kind, { status, text }) {
  if (status === 401 || status === 403) return 'auth_failed';
  if (status === 429) return 'quota_exceeded';
  if (status < 200 || status >= 300) return 'unexpected_response';
  if (kind === 'amf') {
    try { return parseAmfPage(text).received > 0 ? 'ok' : 'unexpected_response'; } catch { return 'unexpected_response'; }
  }
  if (kind === 'ecb') {
    // CSV SDMX : même parseur que l'adaptateur de production (un test « ok » garantit l'ingestion).
    try { parseEcbExrCsv(text); return 'ok'; } catch { return 'unexpected_response'; }
  }
  const body = parseJsonOrNull(text);
  if (body === null) return 'unexpected_response';
  switch (kind) {
    case 'alpha_vantage': {
      if (typeof body['Error Message'] === 'string' && /apikey|api key/i.test(body['Error Message'])) return 'auth_failed';
      if (typeof body.Information === 'string' && /api key|apikey/i.test(body.Information) && /invalid/i.test(body.Information)) return 'auth_failed';
      if (typeof body.Note === 'string' || (typeof body.Information === 'string' && /rate limit|requests per/i.test(body.Information))) return 'quota_exceeded';
      return body['Global Quote'] && typeof body['Global Quote'] === 'object' ? 'ok' : 'unexpected_response';
    }
    case 'twelve_data': {
      if (body.status === 'error') {
        if (body.code === 401 || body.code === 403) return 'auth_failed';
        if (body.code === 429) return 'quota_exceeded';
        return 'unexpected_response';
      }
      return typeof body.symbol === 'string' ? 'ok' : 'unexpected_response';
    }
    case 'tiingo':
      if (body && !Array.isArray(body) && typeof body.detail === 'string') {
        return /throttle|limit/i.test(body.detail) ? 'quota_exceeded' : 'auth_failed';
      }
      return Array.isArray(body) && body.length > 0 && Number.isFinite(body[0]?.close) ? 'ok' : 'unexpected_response';
    case 'eodhd':
      return Array.isArray(body) && body.length > 0 && Number.isFinite(Number(body[0]?.close)) ? 'ok' : 'unexpected_response';
    case 'finnhub':
      if (typeof body.error === 'string') return /limit/i.test(body.error) ? 'quota_exceeded' : 'auth_failed';
      return Number.isFinite(body.c) ? 'ok' : 'unexpected_response';
    case 'fmp':
      if (body && !Array.isArray(body) && typeof body['Error Message'] === 'string') {
        return /limit/i.test(body['Error Message']) ? 'quota_exceeded' : 'auth_failed';
      }
      return Array.isArray(body) ? 'ok' : 'unexpected_response';
    case 'frankfurter':
      // Même contrat que l'adaptateur de production (parseFrankfurterRates) : un test « ok » garantit l'ingestion.
      try { parseFrankfurterRates(body); return 'ok'; } catch { return 'unexpected_response'; }
    default:
      return 'unexpected_response';
  }
}

function buildTestRequest(kind, { secret, config }) {
  switch (kind) {
    case 'fmp': {
      const url = new URL(`${String(config.fmpBaseUrl || 'https://financialmodelingprep.com/stable').replace(/\/$/, '')}/quote`);
      url.searchParams.set('symbol', 'AAPL');
      return { url: url.toString(), headers: { apikey: secret } };
    }
    case 'alpha_vantage': {
      const url = new URL('https://www.alphavantage.co/query');
      url.searchParams.set('function', 'GLOBAL_QUOTE');
      url.searchParams.set('symbol', 'IBM');
      url.searchParams.set('apikey', secret);
      return { url: url.toString(), headers: {} };
    }
    case 'finnhub':
      return { url: 'https://finnhub.io/api/v1/quote?symbol=AAPL', headers: { 'X-Finnhub-Token': secret } };
    case 'twelve_data':
      return { url: 'https://api.twelvedata.com/quote?symbol=AAPL', headers: { Authorization: `apikey ${secret}` } };
    case 'amf': {
      const base = String(config.amfInfoFinanciereUrl || 'https://www.info-financiere.gouv.fr/api/explore/v2.1').replace(/\/$/, '');
      return { url: `${base}/catalog/datasets/flux-amf-new-prod/records?limit=1&order_by=uin_dat_amf%20desc`, headers: { Accept: 'application/json' } };
    }
    case 'ecb': {
      const base = String(config.ecbDataApiUrl || 'https://data-api.ecb.europa.eu/service/data').replace(/\/$/, '');
      return { url: `${base}/EXR/D.USD.EUR.SP00.A?lastNObservations=1&format=csvdata`, headers: { Accept: 'text/csv' } };
    }
    case 'tiingo':
      return { url: 'https://api.tiingo.com/tiingo/daily/aapl/prices', headers: { Authorization: `Token ${secret}` } };
    case 'eodhd': {
      const url = new URL('https://eodhd.com/api/eod/AAPL.US');
      url.searchParams.set('fmt', 'json');
      url.searchParams.set('api_token', secret);
      return { url: url.toString(), headers: {} };
    }
    case 'frankfurter': {
      const base = String(config.frankfurterBaseUrl || 'https://api.frankfurter.dev/v2').replace(/\/$/, '');
      const endpoint = /\/v2$/i.test(base) ? `${base}/providers/ecb/rates` : `${base}/latest`;
      return { url: `${endpoint}?base=EUR&quotes=USD`, headers: {} };
    }
    default:
      return null;
  }
}

export class ProviderRegistry {
  /**
   * @param {{ db: any, config: object, logger?: any, fetchImpl?: typeof fetch, now?: () => Date }} opts
   */
  constructor({ db, config, logger = null, fetchImpl = fetch, now = () => new Date() }) {
    this.db = db;
    this.config = config;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.keyStatus = masterKeyStatus(config.providerSecretsKey);
    // Identifiants illisibles déjà signalés : /health lit les sources sans authentification,
    // un avertissement par identifiant suffit (pas d'écriture répétée dans la table errors).
    this.warnedUnreadable = new Set();
    this.box = null;
    if (this.keyStatus === 'ok') {
      this.box = new SecretBox({ masterKey: config.providerSecretsKey, keyVersion: config.providerSecretsKeyVersion || 1 });
    }
  }

  static catalog() {
    return PROVIDER_CATALOG;
  }

  #provider(id) {
    const entry = CATALOG_BY_ID.get(String(id || ''));
    if (!entry) throw httpError(404, `Fournisseur inconnu : ${String(id).slice(0, 64)}`);
    return entry;
  }

  #requireBox() {
    if (!this.box) {
      throw httpError(503, this.keyStatus === 'invalid'
        ? 'PROVIDER_SECRETS_KEY invalide : 32 octets en base64 ou 64 caractères hexadécimaux attendus.'
        : 'Stockage chiffré indisponible : définissez PROVIDER_SECRETS_KEY côté serveur.', 'secrets_storage_unavailable');
    }
    return this.box;
  }

  #settingsRow(id) {
    return this.db.prepare('SELECT * FROM provider_settings WHERE provider_id = ?').get(id) || null;
  }

  #activeCredential(id) {
    return this.db.prepare('SELECT * FROM provider_credentials WHERE provider_id = ? AND revoked_at IS NULL').get(id) || null;
  }

  isEnabled(id) {
    const row = this.#settingsRow(id);
    return row ? row.enabled === 1 : true;
  }

  /** Une source d'ingestion est coupée si son fournisseur est désactivé par l'administrateur. */
  isSourceEnabled(sourceName) {
    const provider = PROVIDER_CATALOG.find((p) => p.sources.includes(sourceName));
    return provider ? this.isEnabled(provider.id) : true;
  }

  /**
   * Usage serveur uniquement (adaptateurs réseau). Renvoie le secret en clair ou null.
   * Priorité : identifiant chiffré actif, puis variable d'environnement historique.
   */
  resolveSecret(id) {
    const entry = CATALOG_BY_ID.get(id);
    if (!entry || !this.isEnabled(id)) return null;
    const stored = this.#activeCredential(id);
    if (stored && this.box) {
      try {
        return { value: this.box.open(stored, { providerId: id, credentialId: stored.id }), origin: 'stored', credential_id: stored.id };
      } catch (err) {
        if (!this.warnedUnreadable.has(stored.id)) {
          this.warnedUnreadable.add(stored.id);
          this.logger?.warn?.('Identifiant fournisseur illisible avec la clé maîtresse actuelle.', {
            job: 'providers', context: { provider: id, credential: stored.id, code: err.code || 'unknown' },
          });
        }
        return null;
      }
    }
    if (stored) return null; // Identifiant stocké mais clé maîtresse absente : ne pas basculer silencieusement sur l'environnement.
    const envValue = entry.env_credential ? this.config[entry.env_credential] : '';
    return envValue ? { value: envValue, origin: 'env', credential_id: null } : null;
  }

  #credentialView(entry) {
    const stored = this.#activeCredential(entry.id);
    if (stored) {
      let readable = false;
      if (this.box) {
        try { this.box.open(stored, { providerId: entry.id, credentialId: stored.id }); readable = true; } catch { readable = false; }
      }
      return {
        present: true,
        origin: 'stored',
        id: stored.id,
        fingerprint: stored.fingerprint,
        readable,
        created_at: stored.created_at,
        created_by: stored.created_by,
        last_test: stored.last_test_at ? {
          at: stored.last_test_at,
          status: stored.last_test_status,
          http_status: stored.last_test_http_status ?? null,
          message: stored.last_test_message ?? null,
        } : null,
      };
    }
    const envValue = entry.env_credential ? this.config[entry.env_credential] : '';
    if (envValue) {
      return { present: true, origin: 'env', id: null, fingerprint: null, readable: true, created_at: null, created_by: null, last_test: this.#settingsTest(entry.id, 'env') };
    }
    return { present: false, origin: 'none', id: null, fingerprint: null, readable: false, created_at: null, created_by: null,
      last_test: entry.auth_type === 'api_key' ? null : this.#settingsTest(entry.id, 'none') };
  }

  #connectionState(entry, credential, enabled) {
    if (!enabled) return 'disabled';
    if (entry.integration_status === 'registry_only' && entry.auth_type !== 'api_key') return 'not_integrated';
    const fromTest = (last, fallback) => (last?.status === 'ok' ? 'verified' : last ? 'test_failed' : fallback);
    if (entry.auth_type === 'api_key') {
      if (!credential.present) return 'missing_credential';
      if (credential.origin === 'stored' && !credential.readable) return 'credential_unreadable';
      return fromTest(credential.last_test, 'untested');
    }
    if (entry.integration_status !== 'integrated') return 'not_integrated';
    return entry.test ? fromTest(credential.last_test, 'keyless') : 'keyless';
  }

  /** Dernier test enregistré sur provider_settings, seulement s'il porte sur la même origine. */
  #settingsTest(id, origin) {
    const row = this.#settingsRow(id);
    if (!row?.last_test_at || row.last_test_origin !== origin) return null;
    return { at: row.last_test_at, status: row.last_test_status, http_status: row.last_test_http_status ?? null, message: row.last_test_message ?? null };
  }

  /** Vue publique (admin) : aucune valeur secrète, seulement empreinte et état. */
  list() {
    return PROVIDER_CATALOG.map((entry) => this.describe(entry.id));
  }

  describe(id) {
    const entry = this.#provider(id);
    const settings = this.#settingsRow(entry.id);
    const enabled = settings ? settings.enabled === 1 : true;
    const credential = this.#credentialView(entry);
    return {
      ...entry,
      test: undefined,
      test_supported: Boolean(entry.test),
      credential_storable: entry.auth_type === 'api_key',
      enabled,
      enabled_updated_at: settings?.updated_at ?? null,
      enabled_updated_by: settings?.updated_by ?? null,
      credential,
      connection_state: this.#connectionState(entry, credential, enabled),
    };
  }

  storageStatus() {
    return { secrets_key: this.keyStatus, key_version: this.box ? this.box.keyVersion : null };
  }

  setEnabled(id, enabled, actor) {
    const entry = this.#provider(id);
    if (typeof enabled !== 'boolean') throw httpError(400, 'Champ « enabled » booléen requis.');
    const now = this.now().toISOString();
    this.db.prepare(`
      INSERT INTO provider_settings (provider_id, enabled, updated_at, updated_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(provider_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `).run(entry.id, enabled ? 1 : 0, now, actor);
    return this.describe(entry.id);
  }

  /** Remplace l'identifiant actif (l'ancien est révoqué dans la même transaction). */
  setCredential(id, rawSecret, actor) {
    const entry = this.#provider(id);
    if (entry.auth_type !== 'api_key') throw httpError(400, `Le fournisseur ${entry.name} n'utilise pas de clé stockable.`);
    const secret = validateSecretInput(rawSecret);
    const box = this.#requireBox();
    const credentialId = `pcred_${crypto.randomBytes(8).toString('hex')}`;
    const sealed = box.seal(secret, { providerId: entry.id, credentialId });
    const fingerprint = box.fingerprint(secret);
    const now = this.now().toISOString();
    let replaced = null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.#activeCredential(entry.id);
      if (previous) {
        this.db.prepare('UPDATE provider_credentials SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL').run(now, actor, previous.id);
      }
      this.db.prepare(`
        INSERT INTO provider_credentials (id, provider_id, key_version, iv, ciphertext, auth_tag, fingerprint, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(credentialId, entry.id, sealed.key_version, sealed.iv, sealed.ciphertext, sealed.auth_tag, fingerprint, now, actor);
      this.db.exec('COMMIT');
      replaced = previous ? previous.id : null;
    } catch (err) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
    return { provider: this.describe(entry.id), replaced };
  }

  revokeCredential(id, actor) {
    const entry = this.#provider(id);
    const now = this.now().toISOString();
    const res = this.db.prepare('UPDATE provider_credentials SET revoked_at = ?, revoked_by = ? WHERE provider_id = ? AND revoked_at IS NULL').run(now, actor, entry.id);
    if (res.changes === 0) throw httpError(404, `Aucun identifiant stocké actif pour ${entry.name}.`);
    return this.describe(entry.id);
  }

  /**
   * Test réel et minimal du fournisseur. Ne renvoie que des statuts et messages fixes.
   * Respecte ENABLE_LIVE_FETCH : sans réseau autorisé, le test est enregistré comme non exécuté.
   */
  async test(id) {
    const entry = this.#provider(id);
    const startedAt = this.now();
    if (!entry.test) return { provider_id: entry.id, status: 'not_supported', http_status: null, message: TEST_STATUS_MESSAGES.not_supported, tested_at: startedAt.toISOString(), recorded: false };
    if (!this.isEnabled(entry.id)) throw httpError(409, `Fournisseur ${entry.name} désactivé : réactivez-le avant de le tester.`);
    let secret = null;
    let stored = null;
    if (entry.auth_type === 'api_key') {
      stored = this.#activeCredential(entry.id);
      const resolved = this.resolveSecret(entry.id);
      if (!resolved) {
        throw httpError(409, stored ? 'Identifiant stocké illisible avec la clé maîtresse actuelle : remplacez-le.' : `Aucune clé configurée pour ${entry.name}.`);
      }
      secret = resolved.value;
    }

    let status;
    let httpStatus = null;
    if (!this.config.enableLiveFetch) {
      status = 'live_disabled';
    } else {
      const request = buildTestRequest(entry.test.kind, { secret, config: this.config });
      try {
        const response = await timedFetch(this.fetchImpl, request.url, { headers: request.headers, timeoutMs: this.config.liveFetchTimeoutMs || 8_000 });
        httpStatus = response.status;
        status = classifyTestResponse(entry.test.kind, response);
      } catch {
        status = 'unreachable';
      }
    }
    const testedAt = this.now().toISOString();
    const message = TEST_STATUS_MESSAGES[status];
    const origin = entry.auth_type === 'api_key' ? (stored ? 'stored' : 'env') : 'none';
    if (stored) {
      this.db.prepare(`
        UPDATE provider_credentials SET last_test_at = ?, last_test_status = ?, last_test_http_status = ?, last_test_message = ?
        WHERE id = ? AND revoked_at IS NULL
      `).run(testedAt, status, httpStatus, message, stored.id);
    } else {
      // Sans clé stockée : résultat conservé sur le fournisseur avec son origine (.env ou sans clé).
      this.db.prepare(`
        INSERT INTO provider_settings (provider_id, enabled, last_test_at, last_test_origin, last_test_status, last_test_http_status, last_test_message)
        VALUES (?, 1, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_id) DO UPDATE SET last_test_at = excluded.last_test_at, last_test_origin = excluded.last_test_origin,
          last_test_status = excluded.last_test_status, last_test_http_status = excluded.last_test_http_status, last_test_message = excluded.last_test_message
      `).run(entry.id, testedAt, origin, status, httpStatus, message);
    }
    return {
      provider_id: entry.id,
      status,
      http_status: httpStatus,
      message,
      tested_at: testedAt,
      credential_origin: origin,
      recorded: true,
    };
  }
}

export { SecretBoxError };
