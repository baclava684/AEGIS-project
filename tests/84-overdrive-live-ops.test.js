import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { loadConfig } from '../src/config.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { consumeProviderQuota, getProviderUsageSummary } from '../src/ingestion/providerQuota.js';
import { parseEcbCsvSeries, buildEcbSeriesUrl, fetchEcbMacroSeries, ECB_SERIES } from '../src/ingestion/macroEcb.js';
import { parseAmfBdifResponse, matchIssuerTicker, persistRegulatoryFilings, listRegulatoryFilings } from '../src/ingestion/amfBdif.js';
import { parseSecCompanyFacts } from '../src/ingestion/secFacts.js';
import { extractXmlFromZip, parseHouseClerkXml } from '../src/ingestion/houseClerk.js';
import {
  parseAlphaVantageQuote, parseAlphaVantageDailyHistory, parseAlphaVantageEarnings,
  parseFinnhubQuote, parseFinnhubCompanyNews, parseFinnhubEarnings,
  parseTwelveDataQuote, parseTwelveDataTimeSeries, parseTwelveDataDividends,
  createExtraProviderAdapters,
} from '../src/ingestion/extraAdapters.js';
import { parseFrankfurterRates, buildFrankfurterUrl, parseStooqCsv, parseYahooHistory, createLiveAdapters } from '../src/ingestion/live.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { runLiveBackfill, selectIncrementalRange } from '../src/ingestion/backfill.js';
import { validateWebhookUrl, isForbiddenAddress, guardedLookup, guardedPost, createAlertWebhook, listAlertWebhooks, deleteAlertWebhook, testAlertWebhook, dispatchAlertWebhooks } from '../src/engine/alertNotify.js';
import { buildMacroSnapshot } from '../src/engine/macroSnapshot.js';
import { summarizeDataQuality } from '../src/engine/dataQuality.js';
import { crossReference } from '../src/engine/crossref.js';
import { invokeMcpTool } from '../src/mcp/tools.js';

const silentLogger = { info() {}, warn() {}, error() {} };

function makeTempDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-overdrive-'));
  const db = openDatabase(path.join(tmp, 'db.sqlite'));
  migrateUp(db);
  seedDatabase(db);
  return { db, tmp };
}

/** Construit une archive ZIP minimale valide (method=8 DEFLATE) pour tester House Clerk sans dépendance externe. */
function buildZip(filename, content) {
  const nameBuf = Buffer.from(filename, 'utf8');
  const raw = Buffer.from(content, 'utf8');
  const comp = zlib.deflateRawSync(raw);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(comp.length, 18);
  localHeader.writeUInt32LE(raw.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + comp.length;
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(comp.length, 20);
  cdHeader.writeUInt32LE(raw.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42); // localOffset
  nameBuf.copy(cdHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, comp, cdHeader, eocd]);
}

test('Overdrive : quotas atomiques provider_usage (minute et jour UTC)', () => {
  const { db, tmp } = makeTempDb();
  try {
    const t0 = new Date('2026-12-16T10:00:10Z');
    for (let i = 0; i < 5; i += 1) {
      consumeProviderQuota(db, 'alpha_vantage', { now: t0 });
    }
    assert.throws(() => consumeProviderQuota(db, 'alpha_vantage', { now: t0 }), /minute/);

    // Minute suivante : OK jusqu'à 25/jour
    for (let i = 0; i < 20; i += 1) {
      const m = new Date(t0.getTime() + (1 + Math.floor(i / 5)) * 60_000);
      consumeProviderQuota(db, 'alpha_vantage', { now: m });
    }
    assert.throws(() => consumeProviderQuota(db, 'alpha_vantage', { now: new Date('2026-12-16T11:00:00Z') }), /par jour/);

    const summary = getProviderUsageSummary(db, { now: new Date('2026-12-16T11:00:00Z') });
    assert.equal(summary.alpha_vantage.day_used, 25);
    assert.equal(summary.alpha_vantage.day_limit, 25);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Overdrive : Frankfurter v2 réel (tableau BCE), URL épinglée et détection quota Stooq', () => {
  assert.equal(
    buildFrankfurterUrl('https://api.frankfurter.dev/v2', 'EUR', ['USD', 'GBP']),
    'https://api.frankfurter.dev/v2/providers/ecb/rates?base=EUR&quotes=USD%2CGBP',
  );
  assert.equal(
    buildFrankfurterUrl('https://api.frankfurter.app', 'EUR', ['USD']),
    'https://api.frankfurter.app/latest?base=EUR&quotes=USD',
  );
  const v2 = parseFrankfurterRates([
    { date: '2026-12-15', base: 'EUR', quote: 'USD', rate: 1.095 },
    { date: '2026-12-15', base: 'EUR', quote: 'CAD', rate: 1.549 },
  ]);
  assert.deepEqual(v2, { date: '2026-12-15', base: 'EUR', rates: { USD: 1.095, CAD: 1.549 } });
  assert.throws(() => parseFrankfurterRates([{ rates: {} }]), /incomplète/);

  assert.throws(() => parseStooqCsv('Exceeded the daily hits limit', 'AIR.PA'), /Quota ou captcha Stooq/);
  assert.throws(() => parseStooqCsv('<!doctype html><html><body>verification</body></html>', 'AIR.PA'), /HTML inattendue/);

  const yahooHist = parseYahooHistory({
    chart: {
      result: [{
        meta: { currency: 'GBp' },
        timestamp: [1793433600, 1793520000],
        indicators: {
          quote: [{ open: [450, 455], high: [460, 462], low: [448, 451], close: [456, 460], volume: [10000, 12000] }],
          adjclose: [{ adjclose: [452, 460] }],
        },
      }],
    },
  }, 'BP.L');
  assert.equal(yahooHist.length, 2);
  assert.equal(yahooHist[0].currency, 'GBP');
  assert.equal(yahooHist[0].close, 4.56);
  assert.equal(yahooHist[0].adj_close, 4.52);
});

test('Overdrive : BCE Data Portal SDMX CSV (taux négatifs/nuls acceptés et persistés)', async () => {
  const { db, tmp } = makeTempDb();
  try {
    const csv = [
      'KEY,FREQ,TIME_PERIOD,OBS_VALUE',
      'FM.B.U2.EUR.4F.KR.DFR.LEV,B,2026-11-15,-0.5',
      'FM.B.U2.EUR.4F.KR.DFR.LEV,B,2026-12-15,2.0',
    ].join('\n');
    const url = buildEcbSeriesUrl(ECB_SERIES[0]);
    assert.ok(url.includes('data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV'));
    const parsed = parseEcbCsvSeries(csv, ECB_SERIES[0]);
    assert.equal(parsed.value, 2.0);
    assert.equal(parsed.previous_value, -0.5);
    assert.equal(parsed.unit, '%');
    assert.ok(parsed.direction < 0);

    const out = await fetchEcbMacroSeries({
      series: [ECB_SERIES[0]],
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => csv }),
    });
    const ingestion = new IngestionService({ db, logger: silentLogger, enableLiveFetch: true, liveAdapters: { macro_ecb: async () => out } });
    const res = await ingestion.fetchEcbMacro();
    assert.equal(res.written, 1);
    const stored = db.prepare('SELECT value, unit FROM macro_signals WHERE id = ?').get('ecb_deposit_rate_2026-12-15');
    assert.equal(stored.value, 2.0);
    assert.equal(stored.unit, '%');
    // Taux négatif BCE explicitement accepté par persistMacro
    assert.equal(ingestion.persistMacro([{ ...parsed, id: 'ecb_deposit_rate_2022-01-01', period: '2022-01-01', value: -0.5 }]), 1);
    assert.equal(db.prepare('SELECT value FROM macro_signals WHERE id = ?').get('ecb_deposit_rate_2022-01-01').value, -0.5);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Overdrive : AMF BDIF MAR art. 19 (schéma JSON 2026 réel, match strict ticker, aucun montant inventé)', () => {
  const { db, tmp } = makeTempDb();
  try {
    const companies = db.prepare('SELECT ticker, name, aliases_json FROM companies').all();
    assert.equal(matchIssuerTicker('AIRBUS SE', companies), 'AIR.PA');
    assert.equal(matchIssuerTicker('SOCIETE INCONNUE SA', companies), null);

    const payload = {
      total: 2,
      result: [
        {
          id: 101,
          numero: '2026DD100001',
          datePublication: '2026-12-15T09:00:00Z',
          dateInformation: '2026-12-14',
          langue: 'FR',
          typesDocument: ['DD'],
          documents: [{ nomFichier: '2026DD100001.pdf', accessible: true, path: '2026/DD/2026DD100001.pdf' }],
          societes: [{ jeton: 'J1', raisonSociale: 'AIRBUS SE', role: 'SocieteConcernee' }],
        },
        {
          id: 102,
          numero: '2026DD100002',
          datePublication: '2026-12-15T10:00:00Z',
          documents: [{ nomFichier: 'evil.pdf', accessible: true, path: '../../etc/passwd.pdf' }],
          societes: [{ raisonSociale: 'AIRBUS SE', role: 'SocieteConcernee' }],
        },
      ],
    };
    const parsed = parseAmfBdifResponse(payload, { companies, retrievedAt: '2026-12-16T08:00:00Z' });
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.skipped, 1);
    assert.equal(parsed.items[0].ticker, 'AIR.PA');
    assert.equal(parsed.items[0].document_url, 'https://bdif.amf-france.org/back/api/v1/documents/2026/DD/2026DD100001.pdf');

    assert.equal(persistRegulatoryFilings(db, parsed.items), 1);
    assert.equal(persistRegulatoryFilings(db, parsed.items), 1);
    const listed = listRegulatoryFilings(db, { ticker: 'AIR.PA', source: 'amf_bdif' });
    assert.equal(listed.total, 1);
    assert.equal(listed.data[0].source_id, '2026DD100001');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Overdrive : SEC EDGAR XBRL CompanyFacts et House Clerk ZIP (node:zlib pur)', () => {
  const facts = parseSecCompanyFacts({
    facts: {
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: {
          units: {
            USD: [
              { fy: 2026, fp: 'Q3', form: '10-Q', start: '2026-07-01', end: '2026-09-30', filed: '2026-10-30', val: 95_000_000_000 },
              // Cumul 9 mois à exclure : durée > 120 j
              { fy: 2026, fp: 'Q3', form: '10-Q', start: '2026-01-01', end: '2026-09-30', filed: '2026-10-30', val: 280_000_000_000 },
            ],
          },
        },
        EarningsPerShareDiluted: {
          units: {
            'USD/shares': [{ fy: 2026, fp: 'Q3', form: '10-Q', start: '2026-07-01', end: '2026-09-30', filed: '2026-10-30', val: 1.64 }],
          },
        },
        NetCashProvidedByUsedInOperatingActivities: {
          units: { USD: [{ fy: 2026, fp: 'Q3', form: '10-Q', start: '2026-07-01', end: '2026-09-30', filed: '2026-10-30', val: 28_000_000_000 }] },
        },
        PaymentsToAcquirePropertyPlantAndEquipment: {
          units: { USD: [{ fy: 2026, fp: 'Q3', form: '10-Q', start: '2026-07-01', end: '2026-09-30', filed: '2026-10-30', val: 3_000_000_000 }] },
        },
      },
    },
  }, 'AAPL');
  assert.equal(facts.length, 1);
  assert.equal(facts[0].revenue, 95_000_000_000);
  assert.equal(facts[0].eps, 1.64);
  assert.equal(facts[0].fcf, 25_000_000_000);

  const xml = `<?xml version="1.0"?><FinancialDisclosure>
    <Member><Prefix>Hon.</Prefix><Last>Doe</Last><First>Jane</First><StateDst>CA12</StateDst><FilingType>P</FilingType><Year>2026</Year><FilingDate>12/10/2026</FilingDate><DocID>20012345</DocID></Member>
    <Member><Last>Skip</Last><First>Bob</First><FilingType>O</FilingType><Year>2026</Year><FilingDate>12/11/2026</FilingDate><DocID>20099999</DocID></Member>
  </FinancialDisclosure>`;
  const zip = buildZip('2026FD.xml', xml);
  const extracted = extractXmlFromZip(zip);
  const parsed = parseHouseClerkXml(extracted, { retrievedAt: '2026-12-16T00:00:00Z' });
  assert.equal(parsed.total, 2);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].source, 'house_clerk');
  assert.equal(parsed.items[0].verification_status, 'official_catalog');
  assert.equal(parsed.items[0].source_url, 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/20012345.pdf');
});

test('Overdrive : adaptateurs Alpha Vantage / Finnhub / Twelve Data (en-têtes sûrs, FMP sans clé dans URL)', async () => {
  const { db, tmp } = makeTempDb();
  try {
    assert.equal(parseAlphaVantageQuote({ 'Global Quote': { '02. open': '100', '03. high': '105', '04. low': '99', '05. price': '104.5', '06. volume': '500', '07. latest trading day': '2026-12-15' } }, 'IBM').close, 104.5);
    assert.throws(() => parseAlphaVantageQuote({ Note: 'Thank you for using Alpha Vantage! API rate limit' }, 'IBM'), /Quota/);
    assert.equal(parseAlphaVantageDailyHistory({ 'Time Series (Daily)': { '2026-12-15': { '1. open': '10', '2. high': '12', '3. low': '9', '4. close': '11', '5. volume': '100' } } }, 'IBM').length, 1);
    assert.equal(parseAlphaVantageEarnings({ quarterlyEarnings: [{ fiscalDateEnding: '2026-09-30', reportedDate: '2026-10-25', reportedEPS: '2.1', estimatedEPS: '2.0' }] }, 'IBM')[0].period, '2026-Q3');

    assert.equal(parseFinnhubQuote({ c: 190.2, o: 188, h: 191, l: 187, t: 1797292800 }, 'AAPL').close, 190.2);
    assert.equal(parseFinnhubCompanyNews([{ id: 1, headline: 'Test', datetime: 1797292800, url: 'https://example.com/a', source: 'Reuters', summary: '<b>ok</b>' }], 'AAPL', { now: new Date('2026-12-16T12:00:00Z') }).length, 1);
    assert.equal(parseFinnhubEarnings([{ period: '2026-09-30', quarter: 3, year: 2026, actual: 1.5, estimate: 1.4 }], 'AAPL')[0].eps, 1.5);

    assert.equal(parseTwelveDataQuote({ close: '150.5', datetime: '2026-12-15', volume: '9000', currency: 'USD' }, 'MSFT').close, 150.5);
    assert.equal(parseTwelveDataTimeSeries({ values: [{ datetime: '2026-12-15', open: '149', high: '151', low: '148', close: '150', volume: '500' }] }, 'MSFT').length, 1);
    assert.equal(parseTwelveDataDividends({ meta: { currency: 'USD' }, dividends: [{ ex_date: '2026-11-18', amount: 0.83 }] }, 'MSFT').length, 1);

    const seen = [];
    const fetchImpl = async (url, opts) => {
      seen.push({ url: String(url), headers: opts?.headers || {} });
      if (url.includes('financialmodelingprep.com')) return { ok: true, status: 200, text: async () => JSON.stringify([{ date: '2026-12-15', price: 120 }]) };
      if (url.includes('finnhub.io')) return { ok: true, status: 200, text: async () => JSON.stringify({ c: 121, t: 1797292800 }) };
      if (url.includes('twelvedata.com')) return { ok: true, status: 200, text: async () => JSON.stringify({ close: '122', datetime: '2026-12-15' }) };
      throw new Error('unexpected');
    };
    const fmpTok = `fmp-${crypto.randomBytes(6).toString('hex')}`;
    const fhTok = `fh-${crypto.randomBytes(6).toString('hex')}`;
    const tdTok = `td-${crypto.randomBytes(6).toString('hex')}`;
    const cfg = { ...loadConfig(), fmpApiKey: fmpTok, finnhubApiKey: fhTok, twelveDataApiKey: tdTok };
    const live = createLiveAdapters({ db, config: cfg, fetchImpl });
    await live.quotes_fmp('AAPL');
    const extra = createExtraProviderAdapters({ db, config: cfg, fetchImpl });
    await extra.quotes_finnhub('AAPL');
    await extra.quotes_twelve_data('AAPL');

    // Aucune clé FMP, Finnhub ou Twelve Data dans les URL !
    assert.ok(!seen[0].url.includes(fmpTok));
    assert.equal(seen[0].headers.apikey, fmpTok);
    assert.ok(!seen[1].url.includes(fhTok));
    assert.equal(seen[1].headers['X-Finnhub-Token'], fhTok);
    assert.ok(!seen[2].url.includes(tdTok));
    assert.equal(seen[2].headers.Authorization, `apikey ${tdTok}`);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Overdrive : webhooks alertes chiffrés (SSRF bloqué, HMAC-SHA256) et endpoints HTTP', async () => {
  assert.throws(() => validateWebhookUrl('http://discord.com/api/webhooks/1/2', 'discord'), /HTTPS/);
  assert.throws(() => validateWebhookUrl('https://127.0.0.1/hook', 'generic'), /interdite/);
  assert.throws(() => validateWebhookUrl('https://169.254.169.254/latest/meta-data', 'generic'), /interdite/);
  assert.throws(() => validateWebhookUrl('https://evil.example/hook', 'discord'), /discord\.com/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-od-srv-'));
  const masterKey = crypto.randomBytes(32).toString('base64');
  const adminKey = `mrd_${crypto.randomBytes(18).toString('hex')}`;
  const ctx = await createAppContext({
    configOverrides: {
      dbPath: path.join(tmp, 'app.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
      defaultAdminApiKey: adminKey,
      providerSecretsKey: masterKey,
      enableAlertWebhooks: true,
      enableLiveFetch: false,
      enableScheduler: false,
    },
    startScheduler: false,
    silentLogs: true,
  });
  const srv = createHttpServer(ctx);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    // Dispatch HMAC unitaire sur fetch injecté
    const wh = createAlertWebhook(ctx.db, ctx.config, { ownerId: 'owner-1', label: 'Desk', kind: 'generic', url: 'https://hooks.example.org/meridien' });
    assert.equal(listAlertWebhooks(ctx.db, 'owner-1').length, 1);
    let sentHeaders = null;
    const dOut = await dispatchAlertWebhooks({
      db: ctx.db,
      config: ctx.config,
      events: [{ id: 'ev1', alert_id: 'a1', owner_id: 'owner-1', kind: 'price_cross', ticker: 'AIR.PA', date: '2026-12-15', summary: 'Seuil atteint' }],
      fetchImpl: async (_url, opts) => { sentHeaders = opts.headers; return { ok: true, status: 200 }; },
    });
    assert.equal(dOut.sent, 1);
    assert.ok(/^sha256=[a-f0-9]{64}$/.test(sentHeaders['X-Meridien-Signature']));
    assert.equal(deleteAlertWebhook(ctx.db, wh.id, 'owner-1'), true);

    // Backfill offline : jamais de donnée fabriquée
    const bf = await runLiveBackfill({ db: ctx.db, ingestion: ctx.ingestion, config: ctx.config });
    assert.equal(bf.status, 'live_disabled');

    // Routes HTTP nouvelles
    const amfRes = await fetch(`${base}/api/v1/insider/amf`);
    assert.equal(amfRes.status, 200);
    assert.ok(Array.isArray((await amfRes.json()).data));

    const expRes = await fetch(`${base}/api/v1/data/export?dataset=quotes&format=csv&ticker=AIR.PA`);
    assert.equal(expRes.status, 200);
    assert.match(expRes.headers.get('content-type'), /text\/csv/);

    const usageRes = await fetch(`${base}/api/v1/admin/providers/usage`, { headers: { Authorization: `Bearer ${adminKey}` } });
    assert.equal(usageRes.status, 200);
    assert.ok((await usageRes.json()).usage.alpha_vantage);

    const bfRes = await fetch(`${base}/api/v1/admin/backfill`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dry_run: true }),
    });
    assert.equal(bfRes.status, 200);
    assert.equal((await bfRes.json()).status, 'dry_run');

    const whCreate = await fetch(`${base}/api/v1/alerts/webhooks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Discord', kind: 'discord', url: 'https://discord.com/api/webhooks/123/abc' }),
    });
    assert.equal(whCreate.status, 201);
    const createdWh = (await whCreate.json()).webhook;
    assert.equal(createdWh.url, undefined, 'URL jamais retournée en clair');
    assert.ok(createdWh.fingerprint);

    // Test 1-clic webhook (fetch injecté) + route HTTP
    const testPing = await testAlertWebhook(ctx.db, ctx.config, createdWh.id, 'key_default_admin', {
      fetchImpl: async () => ({ ok: true, status: 204 }),
    });
    assert.equal(testPing.status, 'ok');
    assert.equal(testPing.http_status, 204);

    // Macro snapshot + spread 10A-2A calculé + endpoint /api/v1/macro
    const nowIso = new Date().toISOString();
    const insMacro = ctx.db.prepare('INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)');
    insMacro.run('ecb_deposit_rate_2026-12-15', 'Taux', 'Taux facilité de dépôt BCE', 2.0, '%', '2026-12-15', 0, 90, 0.9, '[]', 'ecb_data_portal:FM', nowIso, nowIso);
    insMacro.run('ecb_yield_10y_aaa_2026-12-15', 'Courbe', 'Rendement souverain AAA 10 ans zone euro', 2.75, '%', '2026-12-15', 0, 60, 0.85, '[]', 'ecb_data_portal:YC', nowIso, nowIso);
    insMacro.run('ecb_yield_2y_aaa_2026-12-15', 'Courbe', 'Rendement souverain AAA 2 ans zone euro', 2.15, '%', '2026-12-15', 0, 45, 0.75, '[]', 'ecb_data_portal:YC', nowIso, nowIso);
    insMacro.run('ecb_hicp_headline_2026-11', 'Inflation', 'IPCH global zone euro (glissement annuel)', 2.2, '%', '2026-11', 0, 60, 0.85, '[]', 'ecb_data_portal:HICP', nowIso, nowIso);
    insMacro.run('macro_fx_EURUSD_2026-12-15', 'Change', 'Taux EUR/USD', 1.095, 'rate', '2026-12-15', 0, 5, 0.1, '[]', 'live:frankfurter-ecb', nowIso, nowIso);

    const macroRes = await fetch(`${base}/api/v1/macro`);
    assert.equal(macroRes.status, 200);
    const macro = await macroRes.json();
    assert.equal(macro.policy_rates.length, 1);
    assert.equal(macro.fx_rates.length, 1);
    assert.equal(macro.derived[0].kind, 'calculated');
    assert.equal(macro.derived[0].value, 0.6);
    assert.equal(macro.derived[0].value_bps, 60);

    // Watchlist CRUD API (nouveau ticker → 201, mise à jour → 200)
    const coRes = await fetch(`${base}/api/v1/companies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticker: 'NVDA', name: 'NVIDIA Corp.', sector: 'Semi-conducteurs', watchlist: true }),
    });
    assert.equal(coRes.status, 201);
    const wlRes = await fetch(`${base}/api/v1/companies/NVDA/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ watchlist: false }),
    });
    assert.equal(wlRes.status, 200);
    assert.equal((await wlRes.json()).company.watchlist, 0);

    // MCP nouveaux outils (read:data)
    const reader = { id: 'mcp-test', actor: 'mcp:test', scopes: ['read:data'] };
    const mcpMacro = await invokeMcpTool({ toolName: 'get_macro_snapshot', args: {}, principal: reader, ctx });
    assert.equal(mcpMacro.derived[0].value_bps, 60);
    const mcpUsage = await invokeMcpTool({ toolName: 'get_provider_usage', args: {}, principal: reader, ctx });
    assert.ok(mcpUsage.usage.alpha_vantage);
    const mcpAmf = await invokeMcpTool({ toolName: 'list_amf_filings', args: { ticker: 'AIR.PA' }, principal: reader, ctx });
    assert.equal(mcpAmf.total, 0);
  } finally {
    await new Promise((r) => srv.close(r));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Overdrive+ : backfill incrémental, dataQuality/crossref AMF BDIF et chaînes de repli IngestionService', async () => {
  const ref = new Date('2026-12-16T12:00:00Z');
  assert.equal(selectIncrementalRange('2026-12-10', ref), '1mo');
  assert.equal(selectIncrementalRange('2026-11-01', ref), '3mo');
  assert.equal(selectIncrementalRange('2026-08-01', ref), '6mo');
  assert.equal(selectIncrementalRange('2026-03-01', ref), '1y');
  assert.equal(selectIncrementalRange('2025-06-01', ref), '2y');
  assert.equal(selectIncrementalRange(null, ref), '5y');

  const { db, tmp } = makeTempDb();
  try {
    // AMF BDIF visible dans dataQuality et crossReference
    persistRegulatoryFilings(db, [{
      id: 'amf_bdif:test1',
      source: 'amf_bdif',
      source_id: '2026DD999001',
      issuer_name: 'AIRBUS SE',
      issuer_token: 'J1',
      ticker: 'AIR.PA',
      document_type: 'DD',
      publication_date: '2026-12-15',
      information_date: '2026-12-14',
      document_url: 'https://bdif.amf-france.org/back/api/v1/documents/2026/DD/2026DD999001.pdf',
      filename: '2026DD999001.pdf',
      language: 'FR',
      raw_hash: 'abc',
      retrieved_at: '2026-12-16T08:00:00Z',
    }]);
    const dq = summarizeDataQuality(db);
    assert.equal(dq.datasets.find((d) => d.id === 'amf_bdif').eligible, 1);
    const xref = crossReference(db, 'AIR.PA', { asOf: '2026-12-16' });
    assert.equal(xref.coverage.amf_bdif, 1);
    assert.ok(xref.entries.some((e) => e.type === 'amf_bdif' && e.accession === '2026DD999001'));

    // Chaînes de repli live : earnings_feed en panne → repli earnings_finnhub ; dividends_yahoo vide → repli twelve_data ; news_finnhub ajouté
    const ing = new IngestionService({
      db,
      logger: silentLogger,
      enableLiveFetch: true,
      liveAdapters: {
        earnings_feed: async () => { throw new Error('feed down'); },
        earnings_finnhub: async (ticker) => (ticker === 'AIR.PA' ? [{ id: 'e_fh_1', ticker, period: '2026-Q3', date_publication: '2026-10-30', eps: 1.5 }] : []),
        dividends_feed: async () => [],
        dividends_yahoo: async () => [],
        dividends_twelve_data: async (ticker) => (ticker === 'AIR.PA' ? [{ id: 'd_td_1', ticker, fiscal_year: 2026, amount: 2.0, currency: 'EUR', ex_date: '2026-04-15' }] : []),
        news_rss_1: async () => [],
        news_rss_2: async () => [],
        news_rss_3: async () => [],
        news_finnhub: async (ticker) => (ticker === 'AIR.PA' ? [{ id: 'n_fh_1', date: '2026-12-15', title: 'Finnhub test', source: 'Finnhub', sentiment: 0 }] : []),
      },
    });
    const earn = await ing.fetchEarnings();
    assert.equal(earn.items.length, 1);
    assert.equal(earn.degraded, false);
    const divs = await ing.fetchDividends();
    assert.equal(divs.items.length, 1);
    assert.equal(divs.items[0].id, 'd_td_1');
    const news = await ing.fetchNews();
    assert.ok(news.items.some((i) => i.id === 'n_fh_1'));

    const seedSnap = buildMacroSnapshot(db);
    assert.ok(seedSnap.total_series >= 1);
    db.exec('DELETE FROM macro_signals');
    assert.equal(buildMacroSnapshot(db).total_series, 0);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Webhooks : contournements SSRF refusés (IPv6 mappée hexadécimale, NAT64, point final, multicast) et DNS filtré à la connexion', async () => {
  for (const url of [
    'https://[::ffff:127.0.0.1]/x', // normalisée par URL en [::ffff:7f00:1]
    'https://[::ffff:a9fe:a9fe]/latest/meta-data', // 169.254.169.254
    'https://[::ffff:10.0.0.1]/',
    'https://[64:ff9b::7f00:1]/',
    'https://[fd00::1]/', 'https://[fe80::1]/',
    'https://2130706433/', 'https://0x7f.1/',
    'https://224.0.0.1/', 'https://255.255.255.255/', 'https://198.18.0.1/', 'https://0.0.0.0/',
    'https://localhost./', 'https://api.localhost/', 'https://printer.lan/', 'https://intranet/',
  ]) {
    assert.throws(() => validateWebhookUrl(url, 'generic'), /interdite/, url);
  }
  assert.equal(validateWebhookUrl('https://hooks.example.org/meridien', 'generic'), 'https://hooks.example.org/meridien');
  assert.equal(isForbiddenAddress('8.8.8.8'), false);
  assert.equal(isForbiddenAddress('2606:4700:4700::1111'), false);
  assert.equal(isForbiddenAddress('::ffff:8.8.8.8'), false, 'IPv4 publique mappée acceptée');
  assert.equal(isForbiddenAddress('pas-une-ip'), true);

  // Un nom qui résout vers une adresse interne est refusé au moment de la connexion.
  const lookupError = await new Promise((resolve) => guardedLookup('localhost', {}, (err) => resolve(err)));
  assert.equal(lookupError?.code, 'WEBHOOK_FORBIDDEN_ADDRESS');

  // Aucune connexion TCP n'atteint un service local, même si la validation lexicale était contournée.
  const net = await import('node:net');
  let connections = 0;
  const server = net.createServer((sock) => { connections += 1; sock.destroy(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    await assert.rejects(guardedPost(`https://localhost:${port}/hook`, { body: '{}', timeoutMs: 2_000 }), /non publique/);
    assert.equal(connections, 0, 'aucune connexion vers la boucle locale');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
