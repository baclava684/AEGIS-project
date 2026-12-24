import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { readIngestionCheckpoint, startingAt, writeIngestionCheckpoint } from '../src/ingestion/checkpoints.js';
import { fetchFollowedEsef } from '../src/ingestion/esefFollowed.js';
import { fetchGdeltNews } from '../src/ingestion/gdelt.js';
import { JOB_SPECS } from '../src/scheduler/scheduler.js';

const companies = Array.from({ length: 100 }, (_, i) => ({ ticker: `S${String(i).padStart(2, '0')}.PA`, name: `Company ${i}` }));
const article = (n) => JSON.stringify({ articles: [{ url: `https://news.example/${n}`, title: `Article ${n}`, seendate: '20261223T101500Z', domain: 'news.example' }] });
const NOW = new Date('2026-12-24T08:00:00Z');

/** GDELT with a clock that only moves with the pauses and the requests, 1 s each when it answers and 15 s when it does not. */
function gdelt(list, answers) {
  let ms = 0;
  const asked = [];
  const run = () => fetchGdeltNews({
    companies: list, now: NOW, clock: () => ms, sleep: async (pause) => { ms += pause; },
    fetchText: async (url) => {
      const name = /Company \d+/.exec(decodeURIComponent(url).replaceAll('+', ' '))[0];
      asked.push(name);
      ms += answers(name) ? 1_000 : 15_000;
      if (!answers(name)) throw new Error('Source timeout');
      return article(name.replace(' ', '-'));
    },
  });
  return { run, asked, elapsed: () => ms };
}

test('News: 43 followed stocks fit in one pass; with 100, it ends before its job is cut off and the next one goes on from there', async () => {
  const limit = JOB_SPECS.find((job) => job.name === 'ingest_news_gdelt').timeoutMs;
  const usual = gdelt(companies.slice(0, 43), () => true);
  assert.equal((await usual.run()).postponed, 0);
  assert.ok(usual.elapsed() < limit, `${usual.elapsed()} ms`);
  const first = gdelt(companies, () => true);
  const a = await first.run();
  assert.ok(first.elapsed() < limit - 15_000, `${first.elapsed()} ms`);
  assert.equal(a.items.length, first.asked.length);
  assert.equal(a.next_ticker, companies[first.asked.length].ticker);
  assert.equal(a.postponed, 100 - first.asked.length);
  const order = startingAt(companies.map((c) => c.ticker), a.next_ticker).map((ticker) => companies.find((c) => c.ticker === ticker));
  const second = gdelt(order, () => true);
  await second.run();
  assert.equal(new Set([...first.asked, ...second.asked]).size, 100, 'two passes are enough for everybody');
});

test('News: a source that answers nobody is asked three times, and the job says that it is down', async () => {
  const silent = gdelt(companies, () => false);
  await assert.rejects(silent.run(), /answered for no company/);
  assert.equal(silent.asked.length, 3);
});

test('News: a source that stops answering keeps what it gave, and the stocks it refused come first next time', async () => {
  const stops = gdelt(companies, (name) => Number(name.split(' ')[1]) < 5);
  const r = await stops.run();
  assert.equal(r.items.length, 5);
  assert.deepEqual(r.failed_tickers, ['S05.PA', 'S06.PA', 'S07.PA']);
  assert.equal(r.next_ticker, 'S05.PA');
  assert.equal(stops.asked.length, 8);
});

test('News: failures that do not follow each other stop nothing', async () => {
  const some = gdelt(companies.slice(0, 9), (name) => Number(name.split(' ')[1]) % 3 === 0);
  const r = await some.run();
  assert.equal(some.asked.length, 9);
  assert.equal(r.next_ticker, null);
  assert.equal(r.postponed, 0);
  assert.equal(r.failed_tickers.length, 6);
});

const LEI = (i) => `5299000000000000${String(i).padStart(2, '0')}00`;
function followed(count) {
  const db = openDatabase(':memory:');
  migrateUp(db);
  const insert = db.prepare(`INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, lei, source, schema_version, created, updated)
    VALUES (?, ?, ?, 'x', 'FR', 'EUR', 1, ?, 'user:watchlist', 1, '2026-12-24', '2026-12-24')`);
  for (let i = 0; i < count; i += 1) insert.run(`co_${i}`, `S${String(i).padStart(2, '0')}.PA`, `Company ${i}`, LEI(i));
  return db;
}
/** filings.xbrl.org with three yearly reports per company, none of which can be read. */
function filings(answers = () => true, report = 'not json') {
  const asked = { index: [], reports: [] };
  const fetchImpl = async (url) => {
    const u = decodeURIComponent(String(url));
    if (!u.includes('/api/filings')) { asked.reports.push(u); return new Response(report); }
    const lei = /"val":"(\w+)"/.exec(u)[1];
    asked.index.push(lei);
    if (!answers(lei)) throw new Error('connection closed');
    return new Response(JSON.stringify({ data: ['2025', '2024', '2023'].map((year) => ({ id: `${lei}-${year}`, attributes: { fxo_id: `${lei}-${year}`, period_end: `${year}-12-31`, date_added: `${Number(year) + 1}-04-01`, json_url: `/${lei}/${year}.json`, error_count: 0 } })) }));
  };
  return { asked, fetchImpl };
}
const esef = (db, fetchImpl) => fetchFollowedEsef({ db, fetchImpl, timeoutMs: 1_000, pause: async () => {} });

test('Accounts: a source that answers nobody is asked three times, and where to start does not move', async () => {
  const db = followed(43);
  try {
    writeIngestionCheckpoint(db, 'fundamentals_esef', 'S10.PA');
    const silent = filings(() => false);
    await assert.rejects(esef(db, silent.fetchImpl), /answered for no company/);
    assert.deepEqual(silent.asked.index, [LEI(10), LEI(11), LEI(12)]);
    assert.equal(readIngestionCheckpoint(db, 'fundamentals_esef').nextTicker, 'S10.PA');
  } finally { db.close(); }
});

test('Accounts: reports that cannot be read at the beginning of the list no longer use up the six downloads of every day', async () => {
  const db = followed(5);
  try {
    const source = filings();
    const days = [];
    for (let day = 0; day < 3; day += 1) {
      source.asked.reports.length = 0;
      const r = await esef(db, source.fetchImpl);
      days.push([...new Set(source.asked.reports.map((url) => url.split('/').at(-2)))]);
      assert.ok(r.downloads <= 6);
    }
    assert.deepEqual(days, [[LEI(0), LEI(1)], [LEI(2), LEI(3)], [LEI(4), LEI(0)]]);
  } finally { db.close(); }
});

test('Accounts: a report of 20 MB read without any figure is downloaded once, not every day; one that cannot be read is tried again', async (t) => {
  const db = followed(2);
  t.after(() => db.close());
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const passes = async (source, days) => { const counts = []; for (const day of days) { t.mock.timers.setTime(NOW.getTime() + day * 86_400_000); source.asked.reports.length = 0; const { failed } = await esef(db, source.fetchImpl); counts.push([source.asked.reports.length, failed.length]); } return counts; };
  assert.deepEqual(await passes(filings(() => true, 'cut in the mid'), [0, 1]), [[6, 6], [6, 6]]);
  assert.deepEqual(await passes(filings(() => true, '{"facts":{}}'), [2, 3, 60, 100]), [[6, 0], [0, 0], [0, 0], [6, 0]], 'again after three months');
});

test('Where to start: the stock itself, the next one if it is no longer followed, otherwise the beginning', () => {
  const list = ['A', 'C', 'E'];
  assert.deepEqual(startingAt(list, 'C'), ['C', 'E', 'A']);
  assert.deepEqual(startingAt(list, 'D'), ['E', 'A', 'C']);
  assert.deepEqual(startingAt(list, 'Z'), list);
  assert.deepEqual(startingAt(list, null), list);
  assert.deepEqual(startingAt([], 'A'), []);
});
