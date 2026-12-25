#!/usr/bin/env node
/**
 * Experiment: would the forecasts be better if the dividend expected before the term were taken off?
 *
 * A price falls by its dividend on the ex-dividend day, and the forecast says nothing of it. The replayed forecasts of a database (`model_replay_forecasts`) are judged as they are, then with their
 * three values lowered by the dividend. "Expected": the payments of the same weeks a year before, all that was known on the day of the forecast. "Paid": the real ones, not known then.
 *
 * Loss: mean of the quantile losses of P10, P50 and P90, in % of the price. The errors are grouped by quarter of issue: the stocks of a day move together, and forecasts at three months
 * issued a day apart share almost all of their sessions. Grouped by day, the same differences look twice as certain as they are.
 *
 * Usage: node scripts/experiment-dividends.js <copy of a database> [horizon, 3M by default] [first year, 2023 by default]
 */
import { DatabaseSync } from 'node:sqlite';

const [file, horizon = '3M', since = '2023'] = process.argv.slice(2);
if (!file) { console.error('Usage: node scripts/experiment-dividends.js <copy of a database> [horizon] [first year]'); process.exit(2); }
const db = new DatabaseSync(file, { readOnly: true });
const YEAR_DAYS = 364; // the same day of the week, a year before
const before = (date) => new Date(Date.parse(`${date}T12:00:00Z`) - YEAR_DAYS * 86_400_000).toISOString().slice(0, 10);
const paid = new Map();
for (const row of db.prepare('SELECT ticker, ex_date, amount FROM dividends WHERE amount > 0 AND ex_date IS NOT NULL').all()) paid.set(row.ticker, [...(paid.get(row.ticker) || []), row]);
const between = (ticker, from, to) => (paid.get(ticker) || []).filter((d) => d.ex_date > from && d.ex_date <= to).reduce((sum, d) => sum + d.amount, 0);

const forecasts = db.prepare(`SELECT ticker, substr(issued_at, 1, 10) AS day, target_date AS term, reference_price AS price, p10, p50, p90, outcome_price AS outcome
  FROM model_replay_forecasts WHERE horizon = ? AND issued_at >= ? AND outcome_price > 0 AND reference_price > 0`).all(horizon, since)
  .map((f) => ({ ...f, known: between(f.ticker, before(f.day), before(f.term)) / f.price, real: between(f.ticker, f.day, f.term) / f.price }));

const LEVELS = [['p10', 0.1], ['p50', 0.5], ['p90', 0.9]];
const loss = (f, share) => LEVELS.reduce((sum, [name, level]) => { const gap = f.outcome - (f[name] - share * f.price); return sum + (gap >= 0 ? level * gap : (level - 1) * gap); }, 0) / LEVELS.length / f.price * 100;
const quarter = (day) => `${day.slice(0, 4)}-${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
/** Mean gain and its standard error, by blocks of one quarter of issue. */
function gain(list, share) {
  const blocks = new Map(); let total = 0;
  for (const f of list) { const g = loss(f, 0) - loss(f, share(f)); total += g; const block = quarter(f.day); if (!blocks.has(block)) blocks.set(block, []); blocks.get(block).push(g); }
  const mean = total / list.length;
  const variance = [...blocks.values()].reduce((sum, gains) => sum + gains.reduce((s, g) => s + g - mean, 0) ** 2, 0);
  return { mean, error: blocks.size < 8 ? null : Math.sqrt(variance) / list.length };
}
const percent = (list, test) => `${(100 * list.filter(test).length / list.length).toFixed(1)} %`;
function report(name, list) {
  const concerned = list.filter((f) => f.known > 0);
  if (concerned.length < 30) { console.log(`${name}: ${concerned.length} forecasts with an expected dividend, too few.`); return; }
  const base = concerned.reduce((sum, f) => sum + loss(f, 0), 0) / concerned.length;
  console.log(`\n${name}: ${list.length} forecasts, ${concerned.length} with an expected dividend; loss ${base.toFixed(3)}`);
  for (const [label, share] of [['half of the expected dividend', (f) => f.known / 2], ['the expected dividend', (f) => f.known], ['the dividend paid, not known then', (f) => f.real]]) {
    const { mean, error } = gain(concerned, share);
    console.log(`  less ${label.padEnd(34)} loss ${(100 * -mean / base).toFixed(2).padStart(6)} %${error === null ? '' : `  (t = ${(-mean / error).toFixed(1)})`}`);
  }
  console.log(`  outcome below P50: ${percent(concerned, (f) => f.outcome < f.p50)}; with the expected dividend taken off: ${percent(concerned, (f) => f.outcome < f.p50 - f.known * f.price)}`);
}
report(`${horizon}, since ${since}`, forecasts);
for (const year of [...new Set(forecasts.map((f) => f.day.slice(0, 4)))].sort()) report(year, forecasts.filter((f) => f.day.startsWith(year)));
db.close();
