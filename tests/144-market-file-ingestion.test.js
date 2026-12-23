import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { barsFromJsonPayload, ingestionProvenance, loadBarsFromDatabase, loadMarketFile, parseMarketCsv } from '../src/engine/discovery/ingest.js';
import { normalizeBars } from '../src/engine/discovery/data.js';

const folder = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ingest-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return (name, text) => { const file = path.join(dir, name); fs.writeFileSync(file, text); return file; }; };

test('CSV: the column order never decides which price is read', () => {
  for (const header of ['date,symbol,close,adj_close', 'date,symbol,adj_close,close']) {
    const line = header.endsWith(',close') ? '2026-01-02,AIR.PA,50,100' : '2026-01-02,AIR.PA,100,50';
    assert.equal(parseMarketCsv(`${header}\n${line}`).bars[0].close, 100, header);
  }
  assert.equal(parseMarketCsv('name,ticker,date,close\nAirbus,AIR.PA,2026-01-02,100').bars[0].symbol, 'AIR.PA', 'the ticker wins over the company name');
  assert.equal(parseMarketCsv('date,symbol,adj_close\n2026-01-02,AIR.PA,50').bars[0].close, 50, 'the only price of the file is used');
});

test('CSV: aliases, quotes, byte order mark, Windows line ends and tabs', () => {
  const quoted = parseMarketCsv('\uFEFFDate,Ticker,Open,High,Low,Close,Volume,Ccy,Published_At\r\n2026-01-02T17:35:00Z,"air.pa",99,"101",98,100,1200,EUR,2026-01-02T18:00:00Z\r\n\r\n');
  assert.deepEqual(quoted.bars, [{ symbol: 'AIR.PA', date: '2026-01-02', open: 99, high: 101, low: 98, close: 100, volume: 1200, currency: 'EUR', source: 'csv', timeframe: '1d', available_at: '2026-01-02T18:00:00Z' }]);
  const tabs = parseMarketCsv('time\tprice\n2026-01-02\t 7.5 ', { symbol: 'mc.pa', currency: 'EUR' });
  assert.deepEqual([tabs.bars[0].symbol, tabs.bars[0].close, tabs.bars[0].open, tabs.bars[0].currency], ['MC.PA', 7.5, null, 'EUR']);
});

test('CSV: an empty or unusable file is refused', () => {
  assert.throws(() => parseMarketCsv(''), /Empty CSV/); assert.throws(() => parseMarketCsv(null), /Empty CSV/);
  assert.throws(() => parseMarketCsv('date,close\n2026-01-02,1'), /Not enough CSV columns/);
  assert.throws(() => parseMarketCsv('symbol,close\nA,1'), /date=-1/);
});

test('CSV cut in the middle of a line: complete lines are kept, the rest is reported', () => {
  const { bars, errors, rejected } = parseMarketCsv('date,symbol,close\n2026-01-02,AIR.PA,100\n2026-01-05,AIR.PA,abc\n2026-01-06,AIR');
  assert.deepEqual(bars.map((b) => b.date), ['2026-01-02']);
  assert.deepEqual(errors, [{ line: 3, symbol: 'AIR.PA', date: '2026-01-05' }, { line: 4, symbol: 'AIR', date: '2026-01-06' }]); assert.equal(rejected, 2);
});

test('Provenance: every rejected line is counted, only the examples are limited', (t) => {
  const write = folder(t); const bad = Array.from({ length: 500 }, () => '2026-01-03,AIR.PA,').join('\n');
  const parsed = loadMarketFile(write('bad.csv', `date,symbol,close\n2026-01-02,AIR.PA,100\n${bad}`));
  assert.equal(parsed.rejected, 500);
  const report = ingestionProvenance({ format: parsed.format, source: parsed.source, path: parsed.path, rows: parsed.bars.length, errors: parsed.errors, rejected: parsed.rejected });
  assert.equal(report.rows_read, 1); assert.equal(report.rejected_or_unparseable, 500); assert.equal(report.error_examples.length, 20);
  assert.equal(ingestionProvenance({ format: 'sqlite', source: 'db', rows: 3 }).rejected_or_unparseable, 0);
});

test('The same file read twice, or a line written twice: one bar per day, the duplicate is reported', (t) => {
  const file = folder(t)('twice.csv', 'date,symbol,close\n2026-01-02,AIR.PA,100\n2026-01-02,AIR.PA,101\n2026-01-05,AIR.PA,102');
  const first = loadMarketFile(file); assert.deepEqual([first.format, first.source, first.bars.length], ['csv', 'twice.csv', 3]);
  const once = normalizeBars(first.bars, {}); const again = normalizeBars([...first.bars, ...loadMarketFile(file).bars], {});
  assert.deepEqual(once.bars.map((b) => [b.date, b.close]), [['2026-01-02', 101], ['2026-01-05', 102]]); assert.equal(once.quality.duplicate_rows, 1);
  assert.deepEqual(again.bars, once.bars); assert.equal(again.quality.duplicate_rows, 4);
});

test('JSON: three accepted forms; a half-written or unknown file is refused', (t) => {
  const write = folder(t); const bar = { symbol: 'AIR.PA', date: '2026-01-02', close: 100 };
  assert.deepEqual(loadMarketFile(write('list.json', JSON.stringify([bar]))).bars, [bar]);
  assert.deepEqual(loadMarketFile(write('bars.json', JSON.stringify({ bars: [bar] })), { source: 'export' }), { bars: [bar], errors: [], source: 'export', format: 'json' });
  const rows = { 'AIR.PA': [{ date: '2026-01-02', close: 100 }] };
  for (const rowsByTicker of [rows, new Map(Object.entries(rows))]) { const [read] = barsFromJsonPayload({ rowsByTicker }, { currency: 'EUR' }); assert.deepEqual([read.symbol, read.date, read.close, read.currency], ['AIR.PA', '2026-01-02', 100, 'EUR']); }
  assert.throws(() => loadMarketFile(write('cut.json', JSON.stringify([bar]).slice(0, -4))), SyntaxError);
  assert.throws(() => barsFromJsonPayload({ quotes: [] }), /Expected market JSON/); assert.throws(() => barsFromJsonPayload(null), /Expected market JSON/);
  assert.throws(() => loadMarketFile(path.join(os.tmpdir(), 'aegis-no-such-file.csv')), /File not found/);
});

test('Database: bars filtered by symbol and period, in order, available after the close only', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ingest-db-')); const db = openDatabase(path.join(dir, 'db.sqlite')); migrateUp(db);
  t.after(() => { closeDatabase(db); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const ticker of ['AIR.PA', 'MC.PA']) db.prepare("INSERT INTO companies (id, ticker, name, sector, currency, country, source, created, updated) VALUES (?, ?, ?, 'Check', 'EUR', 'FR', 'check', 'x', 'x')").run(ticker, ticker, ticker);
  const insert = db.prepare("INSERT INTO quotes_daily (id, ticker, date, close, source, schema_version, created, updated) VALUES (?, ?, ?, ?, 'check', 1, 'x', 'x')");
  for (const [ticker, date, close] of [['MC.PA', '2026-01-05', 3], ['AIR.PA', '2026-01-06', 2], ['AIR.PA', '2026-01-05', 1]]) insert.run(`${ticker}${date}`, ticker, date, close);
  assert.deepEqual(loadBarsFromDatabase(db).map((b) => b.close), [1, 2, 3]);
  const [only] = loadBarsFromDatabase(db, { symbols: ['AIR.PA'], startDate: '2026-01-06', endDate: '2026-01-06' });
  assert.deepEqual([only.symbol, only.close, only.source, only.timeframe, only.available_at], ['AIR.PA', 2, 'check', '1d', '2026-01-06T23:59:59Z']);
  assert.deepEqual(loadBarsFromDatabase(db, { symbols: ['NONE'] }), []);
});
