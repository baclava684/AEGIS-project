import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PROVIDER_CATALOG } from '../src/ingestion/providerRegistry.js';
import { PUBLISHERS, publisherOf } from '../src/sourceNames.js';
import { renderLiveAppHtml } from '../src/web/appHtml.js';

/** Pages showed the code of a source, "quotes_history:yahoo-chart", where a person expects a name. */
test('The code of a source gives its publisher', () => {
  const names = { 'quotes_history:yahoo-chart': 'Yahoo Finance', 'quotes_fallback:chart-json': 'Yahoo Finance', 'live:yahoo-dividends': 'Yahoo Finance', 'quotes_history:tiingo': 'Tiingo', quotes_fallback: 'Yahoo Finance', quotes_fmp: 'FMP', 'live:ecb-exr': 'ECB', 'ecb_data_portal:FM/B.U2.EUR.4F.KR.DFR.LEV': 'ECB', macro_ecb_fx: 'ECB',
    'live:eurostat-jsonstat:prc_hicp_minr': 'Eurostat', 'live:frankfurter-ecb': 'Frankfurter', 'live:amf-universe+yahoo': 'AMF + Yahoo Finance', amf_info_financiere: 'AMF', amf_bdif: 'AMF BDIF', insider_edgar: 'SEC EDGAR', sec_companyfacts: 'SEC', 'live:us-treasury-cmt': 'US Treasury', 'live:fred-csv': 'FRED', 'live:bis-sdmx': 'BIS', 'live:imf-datamapper': 'IMF',
    'live:world-bank:NY.GDP': 'World Bank', 'live:ny-fed:sofr': 'New York Fed', 'live:insee-bdm:x': 'INSEE', 'live:oecd-sdmx': 'OECD', 'live:eia-v2:x': 'EIA', 'live:bls-v2:x': 'BLS', fundamentals_esef: 'filings.xbrl.org', political_house_clerk: 'US House Clerk' };
  for (const [code, name] of Object.entries(names)) assert.equal(publisherOf(code), name, code);
  for (const other of [null, undefined, '', 'ECB — press releases', 'user:watchlist', 'seed:aegis-demo-2026', 'quotes_primary', 'aegis-engine', 'live:amf-universe+elsewhere', 'Ambimafias', 'https://example.org/yahoo', 'specialties', 'live:security']) assert.equal(publisherOf(other), null, String(other));
});

test('Every provider of the catalogue that a source code can name has a publisher', () => {
  const nameless = PROVIDER_CATALOG.flatMap((p) => p.sources ?? p.source_ids ?? []).filter((code) => !publisherOf(code) && !/^(quotes_primary|news_rss|news_ecb|dividends_feed|earnings_feed|macro_global|macro_series|reference_identifiers|universe_paris)/.test(code));
  assert.deepEqual(nameless, []);
});

test('The page receives the same table, and reads it with the same rule', () => {
  const page = renderLiveAppHtml({ initialRoute: '/' }); const config = JSON.parse(page.match(/<script type="application\/json" id="app-config">([\s\S]*?)<\/script>/)[1]); assert.deepEqual(config.publishers, PUBLISHERS);
  const body = (file) => fs.readFileSync(file, 'utf8').match(/function publisherOf\(code\) \{([\s\S]*?)\n {0,2}\}/)[1].replace(/\/\/.*/g, '').replaceAll('PATTERNS', 'PUBLISHERS').replace(/\s+/g, ' ').trim();
  assert.equal(body('src/web/client/00-core.js'), body('src/sourceNames.js'));
});
