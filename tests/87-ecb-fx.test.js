import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { createLiveAdapters, parseEcbExrCsv } from '../src/ingestion/live.js';
import { classifyTestResponse } from '../src/ingestion/providerRegistry.js';

const logger = { info() {}, warn() {}, error() {} };
// Réponse réelle du BCE Data Portal (EXR, lastNObservations=1, format=csvdata), relevée le 2026-12-16.
const REAL_CSV = fs.readFileSync(new URL('./fixtures/ecb-exr-latest.csv', import.meta.url), 'utf8');

test('BCE : la réponse CSV réelle donne la date et les taux de référence publiés', () => {
  const parsed = parseEcbExrCsv(REAL_CSV);
  assert.equal(parsed.base, 'EUR');
  assert.equal(parsed.date, '2026-12-15');
  assert.deepEqual(parsed.rates, { CAD: 1.549, CHF: 0.9321, GBP: 0.83685, JPY: 173.92, USD: 1.0733 });
});

test('BCE : une devise en retard est écartée plutôt que datée à tort', () => {
  const header = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE';
  const csv = [header,
    'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-15,1.07',
    'EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2026-12-14,0.83',
    'EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2026-12-15,',
    'EXR.D.CHF.EUR.SP00.A,D,CHF,EUR,SP00,A,2026-12-15,-1',
    'EXR.D.CAD.EUR.EN00.A,D,CAD,EUR,EN00,A,2026-12-15,1.5'].join('\n');
  assert.deepEqual(parseEcbExrCsv(csv), { date: '2026-12-15', base: 'EUR', rates: { USD: 1.07 } });
});

test('BCE : réponses vides, HTML ou sans colonnes EXR rejetées (aucune valeur inventée)', () => {
  for (const bad of ['', 'KEY,TIME_PERIOD\n', '<html>maintenance</html>', 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,TIME_PERIOD,OBS_VALUE\n']) {
    assert.throws(() => parseEcbExrCsv(bad));
  }
  assert.equal(classifyTestResponse('ecb', { status: 200, text: REAL_CSV }), 'ok');
  assert.equal(classifyTestResponse('ecb', { status: 200, text: '<html></html>' }), 'unexpected_response');
  assert.equal(classifyTestResponse('ecb', { status: 503, text: REAL_CSV }), 'unexpected_response');
});

test('BCE : adaptateur live → URL SDMX attendue, sans clé ni en-tête sensible', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url: String(url), headers: init?.headers || {} }); return new Response(REAL_CSV, { status: 200 }); };
    const adapters = createLiveAdapters({
      db, fetchImpl,
      config: { ecbDataApiUrl: 'https://data-api.ecb.europa.eu/service/data/', fxQuoteCurrencies: ['USD', 'EUR', 'GBP', 'bad'], newsRssUrls: [], newsRssNames: [], yahooChartUrls: [], frankfurterQuoteCurrencies: [] },
    });
    const rates = await adapters.macro_ecb_fx();
    assert.equal(rates.date, '2026-12-15');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD+GBP.EUR.SP00.A?lastNObservations=1&format=csvdata');
    assert.ok(!/key|token/i.test(JSON.stringify(calls[0].headers)));
  } finally { closeDatabase(db); }
});

test('Macro : BCE en source primaire, Frankfurter en repli, variation calculée entre sources', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    let frankfurterCalls = 0;
    const frankfurter = async () => { frankfurterCalls += 1; return { base: 'EUR', date: '2026-12-14', rates: { USD: 1.05 } }; };
    const ecbDown = async () => { throw new Error('réseau'); };
    const ecbUp = async () => parseEcbExrCsv(REAL_CSV);

    // 1) BCE indisponible : repli Frankfurter, BCE signalée en échec mais flux non dégradé.
    const viaFallback = await new IngestionService({ db, logger, adapters: { macro_ecb_fx: ecbDown, macro_frankfurter: frankfurter } }).fetchMacro();
    assert.equal(viaFallback.degraded, false);
    assert.equal(viaFallback.source, 'macro_frankfurter');
    assert.deepEqual(viaFallback.sourcesDown, ['macro_ecb_fx']);
    assert.equal(db.prepare("SELECT source FROM macro_signals WHERE period='2026-12-14'").get().source, 'live:frankfurter-ecb');

    // 2) BCE disponible : elle seule est interrogée ; la variation se calcule contre la valeur précédente du repli.
    const service = new IngestionService({ db, logger, adapters: { macro_ecb_fx: ecbUp, macro_frankfurter: frankfurter } });
    const primary = await service.fetchMacro();
    assert.equal(frankfurterCalls, 1, 'Frankfurter non interrogé quand la BCE répond');
    assert.equal(primary.source, 'macro_ecb_fx');
    assert.deepEqual(primary.sourcesDown, []);
    const usd = db.prepare("SELECT value, direction, source FROM macro_signals WHERE id='macro_fx_EURUSD_2026-12-15'").get();
    assert.deepEqual({ ...usd }, { value: 1.0733, direction: Math.round(((1.0733 - 1.05) / 1.05) * 1000) / 1000, source: 'live:ecb-exr' });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM macro_signals WHERE period='2026-12-15'").get().n, 5);

    // 3) Idempotence : une seconde lecture du même jour ne crée aucun doublon.
    await service.fetchMacro();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM macro_signals').get().n, 6);
    assert.equal(service.getSourcesHealth().sources.macro_ecb_fx.status, 'ok');
  } finally { closeDatabase(db); }
});

test('Macro : les deux sources désactivées → aucune requête ; les deux en échec → flux dégradé sans écriture', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    let calls = 0;
    const adapter = async () => { calls += 1; throw new Error('HS'); };
    const off = new IngestionService({ db, logger, enableLiveFetch: true, adapters: { macro_ecb_fx: adapter, macro_frankfurter: adapter }, configuredSources: { macro_ecb_fx: false, macro_frankfurter: false } });
    const disabled = await off.fetchMacro();
    assert.equal(disabled.disabled, true);
    assert.equal(calls, 0);
    const down = await new IngestionService({ db, logger, adapters: { macro_ecb_fx: adapter, macro_frankfurter: adapter } }).fetchMacro();
    assert.equal(down.degraded, true);
    assert.deepEqual(down.sourcesDown, ['macro_ecb_fx', 'macro_frankfurter']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM macro_signals').get().n, 0);
  } finally { closeDatabase(db); }
});
