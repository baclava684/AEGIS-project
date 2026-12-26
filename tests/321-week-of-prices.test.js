/** The weekly report gives the week of each followed stock: it gave a target, and never what the price had done. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeOfSession, weekOfPrices } from '../src/engine/priceChanges.js';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { readableReport } from '../src/engine/weeklyReportReading.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const WEEK = { weekStart: '2026-12-16', today: '2026-12-23' };
const stock = (db, ticker, bars) => { addCompany(db, ticker); for (const [date, close] of Object.entries(bars)) addBar(db, ticker, date, { close }); };
const dividend = (db, ticker, exDate, amount, status = 'announced') => db.prepare("INSERT INTO dividends (id, ticker, fiscal_year, label, amount, currency, ex_date, status, source, created, updated) VALUES (?, ?, 2026, 'x', ?, 'EUR', ?, ?, 'x', '2026-12-01', '2026-12-01')").run(`${ticker}${exDate}${status}`, ticker, amount, exDate, status);
const followed = (db) => db.prepare('SELECT * FROM companies ORDER BY ticker').all();

test('Each stock against its close of a week before, and nothing when there is no such close', (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies');
  stock(db, 'UP.PA', { '2026-12-15': 90, '2026-12-16': 100, '2026-12-22': 104, '2026-12-23': 110 }); stock(db, 'DOWN.PA', { '2026-12-16': 200, '2026-12-22': 190 }); stock(db, 'FLAT.PA', { '2026-12-14': 50, '2026-12-23': 50 });
  stock(db, 'STOPPED.PA', { '2026-12-16': 10 }); stock(db, 'OLD.PA', { '2026-12-01': 10, '2026-12-23': 20 }); stock(db, 'NEW.PA', { '2026-12-22': 10, '2026-12-23': 20 }); stock(db, 'LATER.PA', { '2026-12-16': 10, '2026-12-24': 20 }); addCompany(db, 'EMPTY.PA');
  dividend(db, 'DOWN.PA', '2026-12-21', 5.5); dividend(db, 'DOWN.PA', '2026-12-18', 9, 'cancelled'); dividend(db, 'UP.PA', '2026-12-16', 1); dividend(db, 'UP.PA', '2026-12-24', 2);
  const moves = weekOfPrices(db, followed(db), WEEK); assert.deepEqual(moves.map((m) => [m.ticker, Number(m.change.toFixed(6)), m.from.date, m.to.date]), [['UP.PA', 10, '2026-12-16', '2026-12-23'], ['FLAT.PA', 0, '2026-12-14', '2026-12-23'], ['DOWN.PA', -5, '2026-12-16', '2026-12-22']]);
  assert.deepEqual(moves.map((m) => m.dividend && [m.dividend.amount, m.dividend.ex_date]), [null, null, [5.5, '2026-12-21']], 'detached after the first close, up to the last one');
});

test('A session against the one before', (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); stock(db, 'A.PA', { '2026-12-18': 100, '2026-12-21': 105, '2026-12-24': 84 }); stock(db, 'B.PA', { '2026-12-01': 10, '2026-12-21': 20 }); stock(db, 'C.PA', { '2026-12-21': 20 });
  const on = (ticker, day) => { const value = changeOfSession(db, ticker, day); return value === null ? null : Number(value.toFixed(6)); };
  assert.deepEqual([on('A.PA', '2026-12-26'), on('A.PA', '2026-12-23'), on('A.PA', '2026-12-18')], [-20, 5, null], 'the last session, whatever the day it is read'); stock(db, 'NOISE.PA', { '2026-12-23': 235.850006103, '2026-12-24': 235.85 }); assert.ok(Object.is(changeOfSession(db, 'NOISE.PA', '2026-12-26'), 0), 'not a fall of -0.00 %'); assert.deepEqual([on('B.PA', '2026-12-26'), on('C.PA', '2026-12-26'), on('NONE.PA', '2026-12-26')], [null, null, null]);
});

test('In the report, in both languages', async (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); stock(db, 'UP.PA', { '2026-12-16': 1000, '2026-12-23': 1100 }); stock(db, 'DOWN.PA', { '2026-12-16': 200, '2026-12-22': 190.5 }); dividend(db, 'DOWN.PA', '2026-12-21', 5.5);
  const write = async () => (await generateWeeklyReport(db, null, { now: new Date('2026-12-23T18:00:00Z') })).markdown; const kept = await write(); const french = readableReport(kept, { language: 'fr-FR' });
  assert.match(kept, /Closes of the week, the largest rise first:\n- \*\*UP\.PA\*\*: 1,?100 EUR on 2026-12-23, \+10\.00 % since 2026-12-16\.\n- \*\*DOWN\.PA\*\*: 190\.5 EUR on 2026-12-22, -4\.75 % since 2026-12-16\. Dividend of 5\.5 EUR detached on 2026-12-21, not counted\.\n\n\[FACT\] Over the week, 1 up and 1 down; mean change \+2\.63 %\.\n/);
  assert.match(french, /- \*\*DOWN\.PA\*\* : 190,5 EUR le 2026-12-22, -4,75 % depuis le 2026-12-16\. Dividende de 5,5 EUR détaché le 2026-12-21, non compté\.\n/); assert.match(french, /\[FAIT\] Sur la semaine : 1 en hausse, 1 en baisse ; variation moyenne \+2,63 %\.\n/);
  for (let i = 10; i < 25; i += 1) stock(db, `S${i}.PA`, { '2026-12-16': 100, '2026-12-23': 100 + i }); const many = await write(); assert.match(many, /largest rise first \(the 6 largest and the 6 smallest of 17\):/); assert.equal((many.match(/ % since 2026-12-16\./g) ?? []).length, 12); assert.match(many, /16 up and 1 down/); assert.match(readableReport(many, { language: 'fr-FR' }), /les 6 premières et les 6 dernières sur 17/);
  db.exec('DELETE FROM quotes_daily'); assert.doesNotMatch(await write(), /Closes of the week|Over the week/);
});
