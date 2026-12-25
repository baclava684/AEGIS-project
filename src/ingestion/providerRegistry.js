import crypto from 'node:crypto';
import { SecretBox, SecretBoxError, masterKeyStatus } from '../security/secretBox.js';
import { parseEcbExrCsv, parseFrankfurterRates } from './live.js';
import { parseAmfPage } from './amf.js';
import { rollBack } from '../db/transaction.js';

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

const PENDING_VERIFICATION = 'Not verified in the repository: check the official documentation before use.';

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
    auth_note: 'No key; User-Agent header with a real contact required (SEC_CONTACT_EMAIL).',
    pricing: 'public',
    coverage: 'US regulatory filings (Forms 3/4/5; used here: Form 4).',
    delay: 'EDGAR publication; acceptance time to be validated on an authorised instance.',
    quota_note: 'SEC “fair access” policy; budget and shared quota applied locally (migration 014).',
    license_note: 'US government public data; comply with the SEC access policy.',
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
    auth_note: 'No key; opt-in collection (ENABLE_POLITICAL_FETCH).',
    pricing: 'public',
    coverage: 'Catalogue of published disclosures (metadata); no transactions.',
    delay: PENDING_VERIFICATION,
    quota_note: PENDING_VERIFICATION,
    license_note: 'Open licence announced by the HATVP; personal data: review required before extraction.',
    integration_status: 'integrated',
    sources: ['political_hatvp'],
    env_credential: null,
    test: null,
  },
  {
    id: 'amf_info_financiere',
    name: 'AMF — Info-financière (DILA) and BDIF (MAR art. 19)',
    category: 'regulatory',
    priority: 1,
    country: 'FR',
    docs_url: 'https://www.info-financiere.gouv.fr/api/explore/v2.1/console',
    signup_url: null,
    base_url: 'https://www.info-financiere.gouv.fr/api/explore/v2.1',
    auth_type: 'none',
    auth_note: 'No key (public Explore Opendatasoft API).',
    pricing: 'public',
    coverage: 'Regulated information filed with the AMF (dataset flux-amf-new-prod: earnings, voting rights, share buybacks, threshold crossings, etc.), filtered on tracked ISINs; metadata and link to the published document. Managers’ transaction notifications (MAR art. 19 / CMF L.621-18-2) via the public BDIF API `informations?typesInformation=DD` (catalogue and PDF links; PDF extraction not automated).',
    delay: 'Published continuously by the disseminators; hourly job 06:00-22:00. Timestamp published in +00:00 with a separately declared time zone: kept raw.',
    quota_note: 'Info-financière (Opendatasoft): 100 records per page, offset + limit ≤ 10,000; collection capped at 2,000 records per run. BDIF: no key; some non-EU IP addresses may receive HTTP 500 from the AMF.',
    license_note: 'Licence Ouverte / Etalab (fr-lo), verified on 2026-12-16 in the dataset metadata: free reuse with source attribution. The DILA flags possible personal data in the documents and asks that its updates be carried over (re-reading = updating the row).',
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
    auth_note: 'No key; opt-in collection (ENABLE_POLITICAL_FETCH=true). Annual public domain archive `{YEAR}FD.zip`.',
    pricing: 'public',
    coverage: 'Catalogue of Periodic Transaction Reports (FilingType=P) of the US House of Representatives; official PDF links only.',
    delay: 'Official publication within 30 to 45 days after the transaction (STOCK Act).',
    quota_note: 'Annual ZIP archive; local caching recommended.',
    license_note: 'US federal public domain (no terms-acceptance wall).',
    integration_status: 'integrated',
    sources: ['political_house_clerk'],
    env_credential: null,
    test: null,
  },
  {
    id: 'ecb_data_portal',
    name: 'ECB — Data Portal (SDMX 2.1)',
    category: 'macro',
    priority: 1,
    country: 'EU',
    docs_url: 'https://data.ecb.europa.eu/help/api/overview',
    signup_url: null,
    base_url: 'https://data-api.ecb.europa.eu/service/data',
    auth_type: 'none',
    auth_note: 'No key. SDMX REST CSV (`format=csvdata`).',
    pricing: 'public',
    coverage: 'ECB reference exchange rates (EXR series, daily, currency/EUR; primary FX source), ECB policy rates (DFR, MRR), AAA yield curve (2Y/10Y), euro area HICP inflation (headline and core XEF000).',
    delay: 'Official ECB publication (daily for rates/curves, monthly for HICP).',
    quota_note: 'Standard REST client with low concurrency (the former sdw-wsrest host closed in Oct. 2025).',
    license_note: 'ESCB reuse policy (verified on 2026-12-16): free reuse, including commercial, provided the source is cited (“Source : statistiques BCE”) and neither the values nor the metadata are modified; no guarantee of series continuity. https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html',
    integration_status: 'integrated',
    sources: ['macro_ecb', 'macro_ecb_fx'],
    env_credential: null,
    test: { kind: 'ecb' },
  },
  {
    id: 'us_treasury',
    name: 'US Treasury (yield curve)',
    category: 'macro',
    priority: 1,
    country: 'US',
    docs_url: 'https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics',
    signup_url: null,
    base_url: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv',
    auth_type: 'none',
    auth_note: 'No key. Official annual Daily Treasury Par Yield Curve Rates CSV (1990 to today).',
    pricing: 'public',
    coverage: 'US Treasury CMT yields 3M, 2Y, 5Y, 10Y, 30Y for the USD risk-free rate and curve slope.',
    delay: 'Official daily publication around 6 pm ET (business days).',
    quota_note: 'Local conditional HTTP cache (6 h); politeness cap 5/min, 60/day.',
    license_note: 'US federal public domain.',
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
    auth_note: 'No key required for `fredgraph.csv` (VIXCLS, BAMLH0A0HYM2, BAMLC0A0CM, T10Y2Y, FEDFUNDS, DGS10, DGS2, UNRATE, CPIAUCSL).',
    pricing: 'public',
    coverage: 'Volatility (VIX), credit spreads (HY/IG OAS), 10Y−2Y slope, Fed Funds, US employment and inflation.',
    delay: 'Daily or monthly depending on the series (one business day of delay on some series).',
    quota_note: 'Local conditional HTTP cache (6 h); politeness cap 15/min, 120/day.',
    license_note: 'St. Louis Fed public data / check ICE BofA third-party rights before redistribution.',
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
    auth_note: 'No key. JSON-stat 2.0 Dissemination API (une_rt_m, prc_hicp_minr).',
    pricing: 'public',
    coverage: 'Euro area unemployment (EA21), annual HICP inflation and index base 2015=100 (independent ECB cross-check).',
    delay: 'Official monthly Eurostat publication (flags p provisional, e estimated, b break).',
    quota_note: 'Local conditional HTTP cache (12 h); politeness cap 5/min, 120/day.',
    license_note: 'Reuse authorised by the European Commission with source attribution.',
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
    auth_note: 'No key required (public JSON, 24 h HTTP cache).',
    pricing: 'public',
    coverage: 'Real GDP growth, CPI inflation, government debt % of GDP for EMU, USA, FRA, DEU.',
    delay: 'Official annual / quarterly World Bank release.',
    quota_note: 'Local cache 24 h; politeness cap 5/min, 60/day.',
    license_note: 'CC BY 4.0 licence (World Bank attribution).',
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
    auth_note: 'No key required (official public JSON).',
    pricing: 'public',
    coverage: 'SOFR, EFFR, OBFR reference rates, repo volumes and USD funding stress.',
    delay: 'Official daily NY Fed release.',
    quota_note: 'Local cache 1 h; politeness cap 5/min, 120/day.',
    license_note: 'US federal public domain (Federal Reserve Bank of New York).',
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
    auth_note: 'No key required (official public JSON).',
    pricing: 'public',
    coverage: 'Real GDP growth, estimate of the current year (NGDP_RPCH: USA, FRA, DEU, EURO, CHN, JPN).',
    delay: 'Official semi-annual IMF WEO release.',
    quota_note: 'Local cache 24 h; politeness cap 5/min, 60/day.',
    license_note: 'IMF public data with source attribution.',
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
    auth_note: 'No key required (official SDMX CSV v2).',
    pricing: 'public',
    coverage: 'Central bank policy rates (WS_CBPOL: US, XM, GB, JP, CH).',
    delay: 'Official monthly publication of the Bank for International Settlements.',
    quota_note: 'Local cache 12 h; politeness cap 5/min, 60/day.',
    license_note: 'Reuse authorised by the BIS with attribution.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'oecd_sdmx',
    name: 'OECD SDMX Data Explorer',
    category: 'macro',
    priority: 1,
    country: 'INTL',
    docs_url: 'https://www.oecd.org/en/data/insights/data-explainers/2024/09/api.html',
    signup_url: null,
    base_url: 'https://sdmx.oecd.org/public/rest/data',
    auth_type: 'none',
    auth_note: 'No key required (official SDMX CSV).',
    pricing: 'public',
    coverage: 'Composite leading indicators CLI (22 areas: G7, G20, four major European countries, USA, FRA, DEU, JPN, CHN…; none for the euro area).',
    delay: 'Official monthly OECD release.',
    quota_note: 'Local cache 12 h; politeness cap 5/min, 60/day.',
    license_note: 'OECD open data with attribution.',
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
    auth_note: 'No key for the 25 req/day tier (official JSON POST; optional free key 500/day).',
    pricing: 'public',
    coverage: 'CPI-U, Core CPI, unemployment LNS14000000, Non-Farm Payrolls CES0000000001.',
    delay: 'Official US Bureau of Labor Statistics release.',
    quota_note: 'Local cap: 5/min, 25/day without a key.',
    license_note: 'US federal public domain.',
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
    auth_note: 'No key required (public INSEE SDMX XML).',
    pricing: 'public',
    coverage: 'France CPI, ILO unemployment, French sovereign business climate.',
    delay: 'Official INSEE release.',
    quota_note: 'Local cache 12 h; politeness cap 5/min, 60/day.',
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
    auth_note: 'No key for occasional public calls (15 min local cache).',
    pricing: 'public',
    coverage: 'BTC/USD and ETH/USD spot + 24 h change (liquidity / risk appetite gauge).',
    delay: 'Near real time / aggregated.',
    quota_note: 'Conservative local cap: 5/min, 120/day.',
    license_note: 'Internal use with CoinGecko attribution.',
    integration_status: 'integrated',
    sources: ['macro_global'],
    env_credential: null,
    test: null,
  },
  {
    id: 'frankfurter',
    name: 'Frankfurter (ECB rates)',
    category: 'macro',
    priority: 2,
    country: 'EU',
    docs_url: 'https://frankfurter.dev/',
    signup_url: null,
    base_url: 'https://api.frankfurter.dev/v2',
    auth_type: 'none',
    auth_note: 'No key. Pinned endpoint: `/v2/providers/ecb/rates` (ECB source only).',
    pricing: 'public',
    coverage: 'Reference exchange rates published by the ECB.',
    delay: 'Daily ECB publication (business days).',
    quota_note: 'Public without a key; reasonable use recommended.',
    license_note: 'Open source (MIT); ECB reference data.',
    integration_status: 'integrated',
    sources: ['macro_frankfurter'],
    env_credential: null,
    test: { kind: 'frankfurter' },
  },
  {
    id: 'macro_official',
    name: 'Official macro series (ECB, Eurostat, OECD)',
    category: 'macro',
    priority: 1,
    country: 'EU',
    docs_url: 'https://data.ecb.europa.eu/help/api/overview',
    signup_url: null,
    base_url: null,
    auth_type: 'none',
    auth_note: 'No key (ECB SDMX, Eurostat JSON-stat, OECD SDMX).',
    pricing: 'public',
    coverage: '€STR, ECB deposit rate, AAA 2 and 10 year curve, HICP for the euro area and France, French unemployment, OECD leading indicators (France, Germany, United States, G7). History since 2000.',
    delay: 'Daily (ECB) or monthly (Eurostat, OECD), depending on the release.',
    quota_note: 'No published quota; 11 sequential requests every 6 h.',
    license_note: 'ECB: cite “Source : statistiques BCE”; Eurostat: reuse with source attribution; OECD: OECD terms. Stored outside the score (macro_observations).',
    integration_status: 'integrated',
    sources: ['macro_series'],
    env_credential: null,
    test: null,
  },
  {
    id: 'gleif',
    name: 'GLEIF (LEI) and OpenFIGI (FIGI)',
    category: 'reference',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://www.gleif.org/en/lei-data/gleif-api',
    signup_url: null,
    base_url: 'https://api.gleif.org/api/v1',
    auth_type: 'none',
    auth_note: 'No key (GLEIF); OpenFIGI works without a key at a reduced rate.',
    pricing: 'public',
    coverage: 'ISIN → LEI (GLEIF) and ISIN → FIGI / ticker (OpenFIGI) for the companies table.',
    delay: 'Weekly (Sunday 05:10).',
    quota_note: 'OpenFIGI without a key: batches of 10, 2.5 s between batches.',
    license_note: 'GLEIF: data under the CC0 licence. OpenFIGI: Bloomberg OpenFIGI terms (to be rechecked).',
    integration_status: 'integrated',
    sources: ['reference_identifiers'],
    env_credential: null,
    test: null,
  },
  {
    id: 'openfigi',
    name: 'OpenFIGI (optional key)',
    category: 'reference',
    priority: 3,
    country: 'INTL',
    docs_url: 'https://www.openfigi.com/api',
    signup_url: 'https://www.openfigi.com/user/signup',
    base_url: 'https://api.openfigi.com/v3',
    auth_type: 'api_key',
    auth_note: 'Optional: without a key, the reference data works at a reduced rate.',
    pricing: 'public',
    coverage: 'Raises the throughput of the ingest_reference job.',
    delay: 'Weekly.',
    quota_note: PENDING_VERIFICATION,
    license_note: PENDING_VERIFICATION,
    integration_status: 'integrated',
    sources: [],
    env_credential: 'openFigiApiKey',
    test: null,
  },
  {
    id: 'gdelt',
    name: 'GDELT DOC 2.0 (world news)',
    category: 'news',
    priority: 2,
    country: 'INTL',
    docs_url: 'https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/',
    signup_url: null,
    base_url: 'https://api.gdeltproject.org/api/v2/doc/doc',
    auth_type: 'none',
    auth_note: 'No key; at most 1 request every 5 s.',
    pricing: 'public',
    coverage: 'FR/EN news articles worldwide per tracked company (title, link, domain, date); lexical tone of the title, like the RSS feeds.',
    delay: 'Hourly job 06:00-23:00; 3-day window.',
    quota_note: 'Published limit: 1 request / 5 s; 429 response beyond that.',
    license_note: 'Free access; articles remain the property of their publishers (title + link only).',
    integration_status: 'integrated',
    sources: ['news_gdelt'],
    env_credential: null,
    test: null,
  },
  {
    id: 'stooq',
    name: 'Stooq (CSV prices)',
    category: 'market',
    priority: 3,
    country: 'INTL',
    docs_url: 'https://stooq.com/',
    signup_url: null,
    base_url: 'https://stooq.com',
    auth_type: 'none',
    auth_note: 'No key; configurable URL (QUOTES_PRIMARY_URL).',
    pricing: 'public',
    coverage: PENDING_VERIFICATION,
    delay: 'Data may be delayed.',
    quota_note: PENDING_VERIFICATION,
    license_note: 'Terms of use to be checked before any use beyond personal research.',
    integration_status: 'integrated',
    sources: ['quotes_primary'],
    env_credential: null,
    test: null,
  },
  {
    id: 'yahoo_chart',
    name: 'Yahoo Finance (chart, unofficial)',
    category: 'market',
    priority: 3,
    country: 'INTL',
    docs_url: null,
    signup_url: null,
    base_url: 'https://query1.finance.yahoo.com',
    auth_type: 'none',
    auth_note: 'Endpoint not officially documented; may change without notice.',
    pricing: 'public',
    coverage: 'Fallback prices and dividend history.',
    delay: 'Data may be delayed.',
    quota_note: PENDING_VERIFICATION,
    license_note: 'Yahoo terms of use to be checked; never replace a regulatory document.',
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
    auth_note: 'Personal key (Admin › Providers) or FMP_API_KEY.',
    pricing: 'freemium — free tier and covered endpoints to be verified',
    coverage: 'Prices and earnings results; per-endpoint coverage depends on the plan.',
    delay: PENDING_VERIFICATION,
    quota_note: PENDING_VERIFICATION,
    license_note: 'Terms of the subscribed plan.',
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
    auth_note: 'Free personal key (Admin › Providers or ALPHA_VANTAGE_API_KEY).',
    pricing: 'freemium — free tier: 25 req/day, 5 req/min (personal use)',
    coverage: 'Prices (GLOBAL_QUOTE), 100-day compact history (TIME_SERIES_DAILY), quarterly results (EARNINGS). Paris `.PAR` suffix not verified live (no key).',
    delay: 'End of day / delayed depending on the market.',
    quota_note: 'Strict cap applied locally: 5 req/min and 25 req/day (UTC) in provider_usage.',
    license_note: 'Personal use under the Alpha Vantage terms of service; outputsize=full and DAILY_ADJUSTED are premium.',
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
    auth_note: 'Free personal key via the X-Finnhub-Token header (Admin › Providers or FINNHUB_API_KEY).',
    pricing: 'freemium — free tier: 60 req/min',
    coverage: 'Prices (/quote), 1 year of company news (/company-news), earnings results (/stock/earnings). Free tier: US stocks only (pricing page, 2026-12-16); Europe requires the global plan.',
    delay: 'US real time limited / delayed depending on the exchange.',
    quota_note: 'Local cap: 60 req/min (UTC) in provider_usage.',
    license_note: 'Some endpoints (/stock/candle, dividends, insider) may require a paid plan.',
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
    auth_note: 'Free personal key via the Authorization: apikey header (Admin › Providers or TWELVE_DATA_API_KEY).',
    pricing: 'freemium — free Basic tier: 8 credits/min, 800 credits/day',
    coverage: 'Prices (/quote), OHLCV history (/time_series), dividends (/dividends). Euronext not guaranteed on the free tier (from the Grow plan, pricing page 2026-12-16).',
    delay: 'End of day / delayed depending on the exchange.',
    quota_note: 'Local cap: 8 req/min and 800 req/day (UTC) in provider_usage.',
    license_note: 'Personal/internal use under the Twelve Data Basic plan.',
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
    auth_note: 'Free personal key via the Authorization: Token header (Admin › Providers or TIINGO_API_KEY).',
    pricing: 'freemium — free Starter: 50 req/h, 1,000 req/day, 500 symbols/month',
    coverage: '30+ years of adjusted EOD history (splits/dividends) + US 24×5 consolidated prices.',
    delay: 'End of day / US IEX real time.',
    quota_note: 'Local cap: 50 req/h and 1,000 req/day (UTC). Best free ratio for US backtests.',
    license_note: 'Personal/internal use only on the Starter plan (no public redistribution).',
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
    auth_note: 'Free personal key (Admin › Providers or EODHD_API_KEY); URL always masked.',
    pricing: 'freemium — free tier: 20 req/day, 1 year of EOD history',
    coverage: 'Prices and adjusted EOD history for EU/US stocks (.PA, .US, .XETRA), ETFs, FX. Euronext (.PA / .AS suffixes); Paris not verified live (no key).',
    delay: 'End of day.',
    quota_note: 'Strict local cap: 20 req/day (UTC) in provider_usage.',
    license_note: 'Personal use under the EODHD free plan.',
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
    auth_note: 'Free key via the Authorization: Bearer header (POLYGON_API_KEY or Admin › Providers).',
    pricing: 'freemium — free tier: 5 req/min',
    coverage: 'Adjusted EOD OHLCV prices (/v2/aggs/ticker/{SYMBOL}/prev) for US stocks and ETFs.',
    delay: 'End of day.',
    quota_note: 'Local cap: 5 req/min.',
    license_note: 'Personal use under Polygon.io terms.',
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
    auth_note: 'Free EIA key required (EIA_API_KEY or Admin › Providers); never logged.',
    pricing: 'public with free key',
    coverage: 'Official WTI (RWTC) and Brent (RBRTE) spot prices — energy & inflation alpha.',
    delay: 'Official US Energy Information Administration release.',
    quota_note: 'Local cache 6 h; local cap: 5/min, 250/day.',
    license_note: 'US federal public domain.',
    integration_status: 'integrated',
    sources: ['macro_eia'],
    env_credential: 'eiaApiKey',
    test: null,
  },
].map((entry) => Object.freeze({ ...entry, last_verified_at: null })));

const CATALOG_BY_ID = new Map(PROVIDER_CATALOG.map((p) => [p.id, p]));
const MAX_SECRET_LENGTH = 512;

export const TEST_STATUS_MESSAGES = Object.freeze({
  ok: 'Valid response from the provider.',
  auth_failed: 'Credential rejected by the provider.',
  quota_exceeded: 'Quota or rate limit reached according to the provider.',
  unreachable: 'Provider unreachable (network, timeout or connection refused).',
  unexpected_response: 'Unexpected response: unrecognised format or status.',
  live_disabled: 'Test not run: ENABLE_LIVE_FETCH=false (no network call).',
  not_supported: 'No automated test defined for this provider.',
});

function httpError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

/** Valide un secret soumis : chaîne imprimable, sans espace interne, longueur bornée. */
export function validateSecretInput(raw) {
  if (typeof raw !== 'string') throw httpError(400, 'Field “secret” (string) required.');
  const value = raw.trim();
  if (value.length < 8 || value.length > MAX_SECRET_LENGTH) throw httpError(400, `The secret must contain between 8 and ${MAX_SECRET_LENGTH} characters.`);
  if (!/^[\x21-\x7e]+$/.test(value)) throw httpError(400, 'The secret must contain only printable ASCII characters, without spaces.');
  return value;
}

async function timedFetch(fetchImpl, url, { headers = {}, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'AEGIS/1.0 provider-test', Accept: 'application/json', ...headers },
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
    if (!entry) throw httpError(404, `Unknown provider: ${String(id).slice(0, 64)}`);
    return entry;
  }

  #requireBox() {
    if (!this.box) {
      throw httpError(503, this.keyStatus === 'invalid'
        ? 'Invalid PROVIDER_SECRETS_KEY: 32 bytes in base64 or 64 hexadecimal characters expected.'
        : 'Encrypted storage unavailable: set PROVIDER_SECRETS_KEY on the server.', 'secrets_storage_unavailable');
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
          this.logger?.warn?.('Provider credential unreadable with the current master key.', {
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
    if (typeof enabled !== 'boolean') throw httpError(400, 'Boolean field “enabled” required.');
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
    if (entry.auth_type !== 'api_key') throw httpError(400, `Provider ${entry.name} does not use a storable key.`);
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
      rollBack(this.db);
      throw err;
    }
    return { provider: this.describe(entry.id), replaced };
  }

  revokeCredential(id, actor) {
    const entry = this.#provider(id);
    const now = this.now().toISOString();
    const res = this.db.prepare('UPDATE provider_credentials SET revoked_at = ?, revoked_by = ? WHERE provider_id = ? AND revoked_at IS NULL').run(now, actor, entry.id);
    if (res.changes === 0) throw httpError(404, `No active stored credential for ${entry.name}.`);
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
    if (!this.isEnabled(entry.id)) throw httpError(409, `Provider ${entry.name} is disabled: re-enable it before testing.`);
    let secret = null;
    let stored = null;
    if (entry.auth_type === 'api_key') {
      stored = this.#activeCredential(entry.id);
      const resolved = this.resolveSecret(entry.id);
      if (!resolved) {
        throw httpError(409, stored ? 'Stored credential unreadable with the current master key: replace it.' : `No key configured for ${entry.name}.`);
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
