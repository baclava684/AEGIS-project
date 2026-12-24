import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { fetchText } from '../src/ingestion/live.js';
import { attestClose, fetchQuoteHistory, parseStooqHistory, parseYahooHistory, persistQuoteHistory, stooqHistorySymbol } from '../src/ingestion/quoteHistory.js';
import { hasVerifiedClose } from '../src/engine/marketQuotes.js';

const logger = { info() {}, warn() {}, error() {} };
// Réponse réelle Yahoo chart MC.PA (interval=1d, range=1mo), relevée le 2026-12-17 après la clôture.
const YAHOO = fs.readFileSync(new URL('./fixtures/yahoo-chart-mcpa-1mo.json', import.meta.url), 'utf8');
const AFTER_CLOSE = new Date('2026-12-17T19:00:00Z'); // 20:00 Paris : séance du jour close depuis plus d'une heure
const DURING_SESSION = new Date('2026-12-17T13:00:00Z'); // 14:00 Paris : séance en cours

test('Historique : barres réelles datées dans le fuseau de la place, dividendes conservés', () => {
  const h = parseYahooHistory(YAHOO, 'MC.PA', { now: AFTER_CLOSE });
  assert.equal(h.bars.length, 23);
  assert.equal(h.currency, 'EUR');
  const last = h.bars.at(-1);
  assert.equal(last.date, '2026-12-17');
  assert.equal(last.close, 362.95001220703125);
  assert.equal(last.source, 'quotes_history:yahoo-chart');
  assert.ok(h.bars.every((b, i) => i === 0 || b.date > h.bars[i - 1].date), 'ordre strict, sans doublon');
  assert.ok(h.dividends.every((d) => d.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(d.date)));
  // Pendant la séance, la barre du jour existe (cours partiel) mais n'est pas datée dans le futur.
  assert.ok(parseYahooHistory(YAHOO, 'MC.PA', { now: new Date('2026-12-16T12:00:00Z') }).bars.every((b) => b.date <= '2026-12-16'));
  assert.throws(() => parseYahooHistory('{"chart":{"result":null}}', 'MC.PA'));
});

test('Attestation : jamais pendant la séance ni sur une source de démonstration', () => {
  const bar = { ticker: 'MC.PA', date: '2026-12-17', close: 362.95, source: 'quotes_history:yahoo-chart' };
  const after = attestClose(bar, { now: AFTER_CLOSE });
  assert.ok(after.close_verified_at && hasVerifiedClose(after, { now: AFTER_CLOSE }));
  assert.match(after.close_verification, /automatic operator attestation, not cryptographic/);
  assert.equal(attestClose(bar, { now: DURING_SESSION }).close_verified_at, undefined, 'séance en cours : pas d’attestation');
  assert.equal(attestClose({ ...bar, source: 'seed:demo' }, { now: AFTER_CLOSE }).close_verified_at, undefined);
  assert.equal(attestClose({ ...bar, ticker: 'NESN.SW' }, { now: AFTER_CLOSE }).close_verified_at, undefined, 'place inconnue : pas d’attestation');
});

test('Historique : persistance idempotente, révision de clôture réattestée', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    db.prepare("INSERT INTO companies (ticker,name,sector,country,currency,source,created,updated) VALUES ('MC.PA','LVMH','Luxe','FR','EUR','test','x','x')").run();
    const { bars } = parseYahooHistory(YAHOO, 'MC.PA', { now: AFTER_CLOSE });
    assert.deepEqual(persistQuoteHistory(db, bars, { now: AFTER_CLOSE }), { written: 23, attested: 23 });
    persistQuoteHistory(db, bars, { now: AFTER_CLOSE });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM quotes_daily').get().n, 23, 'aucun doublon');
    const revised = { ...bars.at(-1), close: 363.1 };
    persistQuoteHistory(db, [revised], { now: new Date('2026-12-18T19:00:00Z') });
    const row = db.prepare("SELECT close, close_verified_at FROM quotes_daily WHERE date = '2026-12-17'").get();
    assert.equal(row.close, 363.1);
    assert.equal(row.close_verified_at, '2026-12-18T19:00:00.000Z', 'nouvelle clôture, nouvelle attestation');
  } finally { closeDatabase(db); }
});

test('Historique : repli Stooq quand Yahoo échoue ; échec isolé par titre', async () => {
  assert.equal(stooqHistorySymbol('MC.PA'), 'mc.fr');
  assert.equal(stooqHistorySymbol('ASML.AS'), 'asml.nl');
  const csv = 'Date,Open,High,Low,Close,Volume\n2026-12-15,370,372,365,370.4,100\n2026-12-16,368,369,355,357.7,\n2026-12-17,358,364,356,N/D,1';
  assert.deepEqual(parseStooqHistory(csv, 'MC.PA', { now: AFTER_CLOSE }).bars.map((b) => [b.date, b.close, b.volume]), [['2026-12-15', 370.4, 100], ['2026-12-16', 357.7, null]]);
  const fetchImpl = async (url) => (String(url).includes('yahoo') ? new Response('', { status: 503 }) : new Response(csv, { status: 200 }));
  const h = await fetchQuoteHistory({ ticker: 'MC.PA', fetchText, fetchImpl, now: () => AFTER_CLOSE });
  assert.equal(h.provider, 'stooq');

  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    for (const t of ['MC.PA', 'OR.PA']) db.prepare("INSERT INTO companies (ticker,name,sector,country,currency,source,created,updated) VALUES (?, ?, 'x','FR','EUR','test','x','x')").run(t, t);
    const asked = [];
    const adapter = async (ticker, { range }) => {
      asked.push(`${ticker} ${range}`);
      if (ticker === 'OR.PA') throw new Error('HS');
      return parseYahooHistory(YAHOO, 'MC.PA', { now: AFTER_CLOSE });
    };
    const r = await new IngestionService({ db, logger, adapters: { quotes_history: adapter }, historyRetryMs: 0 }).fetchQuoteHistory();
    assert.deepEqual(r.failed, ['OR.PA']);
    assert.equal(r.written, 23);
    assert.deepEqual(asked, ['MC.PA 10y', 'OR.PA 10y', 'OR.PA 10y'], 'premier passage : 10 ans ; le titre refusé est redemandé une fois');
  } finally { closeDatabase(db); }
});
