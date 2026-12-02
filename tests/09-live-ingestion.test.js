import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import {
  createLiveAdapters, parseStooqCsv, parseYahooChart, parseRssFeed,
  normalizeDividends, normalizeEarnings, stooqSymbol, detectTickers,
} from '../src/ingestion/live.js';
import { loadConfig } from '../src/config.js';

const silentLogger = { info() {}, warn() {}, error() {} };

function makeDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-live-'));
  const db = openDatabase(path.join(tmp, 'live.db'));
  migrateUp(db);
  seedDatabase(db);
  return { db, tmp };
}

const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Dépêches</title>
  <item>
    <guid>air-1</guid>
    <title>Airbus signe un contrat majeur et relève sa guidance</title>
    <link>https://meridien.local/news/air-1</link>
    <pubDate>Mon, 01 Dec 2026 08:30:00 GMT</pubDate>
    <description><![CDATA[<p>Airbus confirme une <b>hausse</b> des commandes et un record de livraisons.</p>]]></description>
  </item>
  <item>
    <guid>asml-2</guid>
    <title>Enquête réglementaire : nouvelle directive sur les licences d'exportation</title>
    <link>https://meridien.local/news/asml-2</link>
    <pubDate>Tue, 02 Dec 2026 10:00:00 GMT</pubDate>
    <description>Le ministère publie un décret qui durcit les contrôles pour ASML.AS.</description>
  </item>
</channel></rss>`;

test('Connecteurs live : parseurs purs (Stooq, chart JSON, RSS, flux JSON) et détection de tickers', () => {
  assert.equal(stooqSymbol('AIR.PA'), 'air.fr');
  assert.equal(stooqSymbol('ASML.AS'), 'asml.nl');
  assert.equal(stooqSymbol('BRK-B'), 'brk-b');

  const stooq = parseStooqCsv('Date,Time,Open,High,Low,Close,Volume\n2026-12-01,17:35,171.2,173.4,170.8,172.9,1234567\n', 'AIR.PA');
  assert.deepEqual(stooq, {
    ticker: 'AIR.PA', date: '2026-12-01', open: 171.2, high: 173.4, low: 170.8, close: 172.9, volume: 1234567,
    source: 'quotes_primary:stooq-csv',
  });
  assert.throws(() => parseStooqCsv('Date,Time,Open,High,Low,Close,Volume\nN/D,N/D,N/D,N/D,N/D,N/D,N/D\n', 'AIR.PA'), /Cours indisponible/);

  const yahoo = parseYahooChart(JSON.stringify({
    chart: { result: [{ meta: { regularMarketPrice: 173.5, regularMarketTime: 1793520000 }, timestamp: [1793433600, 1793520000], indicators: { quote: [{ open: [170, 171], high: [172, 174], low: [169, 170.5], close: [171, 173.5], volume: [1000, 2000] }] } }] },
  }), 'AIR.PA');
  assert.equal(yahoo.close, 173.5);
  assert.equal(yahoo.date, '2026-11-01');
  assert.equal(yahoo.source, 'quotes_fallback:chart-json');
  assert.throws(() => parseYahooChart('{"chart":{"result":null,"error":{"description":"Not Found"}}}', 'AIR.PA'), /Not Found/);

  const companies = [
    { ticker: 'AIR.PA', sector: 'Aéronautique & Défense', aliases_json: '["Airbus","A320"]' },
    { ticker: 'ASML.AS', sector: 'Semi-conducteurs', aliases_json: '["ASML","EUV"]' },
  ];
  const items = parseRssFeed(RSS_FIXTURE, { sourceName: 'Dépêches', companies, now: new Date('2026-12-02T12:00:00Z') });
  assert.equal(items.length, 2);
  assert.deepEqual(items[0].tickers, ['AIR.PA']);
  assert.deepEqual(items[0].sectors, ['Aéronautique & Défense']);
  assert.equal(items[0].date, '2026-12-01');
  assert.equal(items[0].impact, 'fort');
  assert.ok(items[0].sentiment > 0, `sentiment positif attendu (${items[0].sentiment})`);
  assert.ok(!items[0].summary.includes('<'), 'le HTML doit être nettoyé');
  assert.deepEqual(items[1].tickers, ['ASML.AS']);
  assert.equal(items[1].regulation, 1);
  assert.ok(items[1].sentiment < 0);
  // Id stable : reparser le même flux ne crée pas de doublon
  assert.deepEqual(parseRssFeed(RSS_FIXTURE, { sourceName: 'Dépêches', companies }).map((i) => i.id), items.map((i) => i.id));
  assert.throws(() => parseRssFeed('<html>pas de flux</html>', { sourceName: 'x' }), /illisible ou vide/);

  assert.deepEqual(detectTickers('Renforcement sur $TTE.PA et LVMH', [{ ticker: 'MC.PA', aliases_json: '["LVMH"]' }, { ticker: 'TTE.PA', aliases_json: '["Total"]' }]), ['MC.PA', 'TTE.PA']);

  const divs = normalizeDividends([
    { ticker: 'air.pa', fiscalYear: 2027, amount: 2.3, label: 'Annuel', exDate: '2027-04-20' },
    { ticker: 'AIR.PA', fiscal_year: 2027, amount: 'N/A' },
  ]);
  assert.equal(divs.length, 1);
  assert.equal(divs[0].id, 'div_AIR.PA_2027_annuel');
  assert.equal(divs[0].ex_date, '2027-04-20');
  const earns = normalizeEarnings([{ ticker: 'AIR.PA', period: '2026-Q4', datePublication: '2027-02-15', revenue: 18e9 }]);
  assert.equal(earns[0].id, 'earn_AIR.PA_2026-Q4');
  assert.throws(() => normalizeDividends({ rows: [] }), /tableau JSON attendu/);
});

test('Connecteurs live : adaptateurs réseau (fetch injecté), flux non configurés explicites, timeout', async () => {
  const { db, tmp } = makeDb();
  try {
    const calls = [];
    const fetchImpl = async (url, opts = {}) => {
      calls.push(url);
      if (url.includes('stooq')) return { ok: true, status: 200, text: async () => 'Date,Time,Open,High,Low,Close,Volume\n2026-12-02,17:35,172,174,171,173.2,900000\n' };
      if (url.includes('chart')) return { ok: true, status: 200, text: async () => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 61.9 }, timestamp: [1793577600], indicators: { quote: [{ close: [61.9] }] } }] } }) };
      if (url.includes('rss')) return { ok: true, status: 200, text: async () => RSS_FIXTURE };
      if (url.includes('feed.example')) return { ok: true, status: 200, text: async () => '[]' };
      if (url.includes('boom')) return { ok: false, status: 503, text: async () => 'unavailable' };
      if (url.includes('slow')) {
        return new Promise((_, reject) => {
          opts.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      }
      throw new Error(`URL inattendue : ${url}`);
    };

    const config = {
      ...loadConfig(),
      liveFetchTimeoutMs: 30,
      quotesPrimaryUrl: 'https://stooq.example/q/l/?s={symbol}&f=sd2t2ohlcv&h&e=csv',
      quotesFallbackUrl: 'https://chart.example/v8/finance/chart/{ticker}?interval=1d',
      newsRssUrls: ['https://rss.example/feed', '', ''],
      newsRssNames: ['Dépêches', 'Flux 2', 'Flux 3'],
      dividendsFeedUrl: '',
      earningsFeedUrl: 'https://feed.example/earnings',
      earningsFeedToken: 'tok',
    };
    const adapters = createLiveAdapters({ db, config, fetchImpl });

    const q1 = await adapters.quotes_primary('AIR.PA');
    assert.equal(q1.close, 173.2);
    assert.ok(calls[0].includes('s=air.fr'), `symbole Stooq attendu dans ${calls[0]}`);
    const q2 = await adapters.quotes_fallback('TTE.PA');
    assert.equal(q2.close, 61.9);

    const news = await adapters.news_rss_1();
    assert.equal(news.length, 2);
    await assert.rejects(adapters.news_rss_2(), /NEWS_RSS_N_URL/);
    await assert.rejects(adapters.dividends_feed(), /DIVIDENDS_FEED_URL/);
    assert.equal((await adapters.earnings_feed()).length, 0);

    // HTTP non OK, timeout, et jeton transmis au flux sous licence
    const failing = createLiveAdapters({ db, config: { ...config, quotesPrimaryUrl: 'https://boom.example/{ticker}', newsRssUrls: ['https://slow.example/feed', '', ''] }, fetchImpl });
    await assert.rejects(failing.quotes_primary('AIR.PA'), /HTTP 503/);
    await assert.rejects(failing.news_rss_1(), /Timeout 30 ms/);

    const tokenCalls = [];
    await createLiveAdapters({
      db,
      config: { ...config, earningsFeedUrl: 'https://feed.example/earnings' },
      fetchImpl: async (url, opts) => { tokenCalls.push(opts.headers.Authorization); return { ok: true, status: 200, text: async () => '[]' }; },
    }).earnings_feed();
    assert.equal(tokenCalls[0], 'Bearer tok');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Ingestion : les adaptateurs live ne sont utilisés que si ENABLE_LIVE_FETCH=true, et tout est persisté de façon idempotente', async () => {
  const { db, tmp } = makeDb();
  try {
    // Mode offline par défaut : adaptateurs locaux, provenance explicite
    const offline = new IngestionService({ db, logger: silentLogger });
    const local = await offline.fetchQuote('AIR.PA', { forceRefresh: true });
    assert.equal(local.data.source, 'quotes_primary:local-db');

    const liveAdapters = {
      quotes_primary: async (ticker) => ({ ticker, date: '2026-12-02', close: 180.5, open: 179, high: 181, low: 178, volume: 1500000, source: 'quotes_primary:test-live' }),
      quotes_fallback: async () => { throw new Error('ne doit pas être appelé'); },
      news_rss_1: async () => [{ id: 'news_live_1', date: '2026-12-02', title: 'Contrat majeur pour Airbus', source: 'Flux test', url: null, summary: 'Hausse des commandes.', sentiment: 0.6, tickers: ['AIR.PA'], sectors: ['Aéronautique & Défense'], impact: 'fort', regulation: 0 }],
      news_rss_2: async () => [{ id: 'news_live_1', date: '2026-12-02', title: 'Contrat majeur pour Airbus (doublon inter-flux)', source: 'Flux test 2', url: null, summary: 'Hausse.', sentiment: 0.6, tickers: ['AIR.PA'], sectors: ['Aéronautique & Défense'], impact: 'fort', regulation: 0 }],
      news_rss_3: async () => [],
      dividends_feed: async () => [{ id: 'div_live_1', ticker: 'AIR.PA', fiscal_year: 2027, label: 'Acompte T1', amount: 0.9, yield_pct: 0.5, ex_date: '2027-03-10', pay_date: '2027-03-12', currency: 'EUR', status: 'announced', source: 'live:test' }],
      earnings_feed: async () => [
        { id: 'earn_live_1', ticker: 'AIR.PA', period: '2026-Q4', date_publication: '2027-02-15', revenue: 18.2e9, guidance: 'Guidance initiale', source: 'live:test' },
        { id: 'earn_live_bad', ticker: 'INCONNU.PA', period: '2026-Q4', date_publication: '2027-02-15' },
      ],
    };
    const live = new IngestionService({ db, logger: silentLogger, enableLiveFetch: true, liveAdapters });

    const quote = await live.fetchQuote('AIR.PA', { forceRefresh: true });
    assert.equal(quote.data.source, 'quotes_primary:test-live');
    assert.equal(quote.degraded, false);
    assert.equal(db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date = ?').get('AIR.PA', '2026-12-02').close, 180.5);

    const news = await live.fetchNews();
    assert.equal(news.items.length, 1, 'déduplication inter-flux par id');
    assert.equal(live.persistNews(news.items), 1);
    assert.equal(live.persistNews(news.items), 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM news WHERE id = ?').get('news_live_1').c, 1);
    assert.equal(db.prepare('SELECT impact, regulation FROM news WHERE id = ?').get('news_live_1').impact, 'fort');

    assert.equal(live.persistDividends(await live.adapters.dividends_feed()), 1);
    assert.equal(live.persistDividends(await live.adapters.dividends_feed()), 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM dividends WHERE id = ?').get('div_live_1').c, 1);

    assert.equal(live.persistEarnings(await live.adapters.earnings_feed()), 1, 'le ticker inconnu est ignoré (FK)');
    const earnRow = db.prepare('SELECT guidance FROM earnings WHERE id = ?').get('earn_live_1');
    assert.equal(earnRow.guidance, 'Guidance initiale');
    // Mise à jour idempotente sur la clé métier (ticker + période), même avec un autre id
    assert.equal(live.persistEarnings([{ ticker: 'AIR.PA', period: '2026-Q4', date_publication: '2027-02-16', guidance: 'Guidance révisée' }]), 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM earnings WHERE ticker = ? AND period = ?').get('AIR.PA', '2026-Q4').c, 1);
    assert.equal(db.prepare('SELECT guidance FROM earnings WHERE ticker = ? AND period = ?').get('AIR.PA', '2026-Q4').guidance, 'Guidance révisée');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
