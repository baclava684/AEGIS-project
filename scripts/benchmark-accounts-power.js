#!/usr/bin/env node
/**
 * Could a study of the yearly accounts of companies answer at all? What it could see, on the real prices, before any report is downloaded (docs/research/ACCOUNTS-POWER-2026-12-26.md).
 *
 *   node scripts/benchmark-accounts-power.js --db data/aegis.db [--from 2022-06-01] [--stocks 300] [--draws 2000]
 *
 * The scores are made up, with the shape of the real ones: known in spring, kept for a year, alike within a group of companies. Whatever they seem to say is chance: how much it varies
 * is what a real score has to beat. The database is only read.
 */
import { DatabaseSync } from 'node:sqlite';
import { mean, mulberry32 } from '../src/engine/statistics.js';

const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const [from, wanted, draws, HORIZON] = [option('from', '2022-06-01'), Number(option('stocks', 300)), Number(option('draws', 2000)), 63];
const GROUPS = 20; const ALIKE = 0.2; // share of a score that the companies of a group have in common
const SEEN = 2.8; // an effect of 2.8 standard errors is found four times in five, at 95 %

const random = mulberry32(20_261_226); const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const deviation = (v) => { const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)); };
function ranks(values) {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]); const out = new Array(values.length);
  for (let i = 0; i < order.length;) { let j = i; while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j += 1; for (let k = i; k <= j; k += 1) out[order[k]] = (i + j) / 2; i = j + 1; }
  return out;
}
function correlation(a, b) {
  const [ma, mb] = [mean(a), mean(b)]; let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 1) { const [x, y] = [a[i] - ma, b[i] - mb]; ab += x * y; aa += x * x; bb += y * y; }
  return ab / Math.sqrt(aa * bb);
}

const db = new DatabaseSync(option('db', 'data/aegis.db'), { readOnly: true }); const first = `${Number(from.slice(0, 4)) - 1}-01-01`;
const days = db.prepare("SELECT date FROM quotes_daily WHERE ticker LIKE '%.PA' AND date >= ? GROUP BY date HAVING COUNT(*) >= 100 ORDER BY date").all(first).map((r) => r.date);
const read = db.prepare("SELECT date, close, volume FROM quotes_daily WHERE ticker = ? AND close > 0 AND date >= ? AND source NOT LIKE 'seed:%' ORDER BY date");
const stocks = db.prepare("SELECT ticker FROM companies WHERE ticker LIKE '%.PA' ORDER BY ticker").all().map(({ ticker }) => {
  const rows = read.all(ticker, first); const traded = rows.slice(-250).map((r) => r.close * (r.volume ?? 0)).sort((a, b) => a - b);
  return { ticker, close: new Map(rows.map((r) => [r.date, r.close])), turnover: rows.length > 200 ? traded[traded.length >> 1] : 0 };
}).filter((s) => s.turnover > 0).sort((a, b) => b.turnover - a.turnover || a.ticker.localeCompare(b.ticker)).slice(0, wanted);
db.close();

const starts = []; for (let i = days.findIndex((d) => d >= from); i + HORIZON < days.length; i += HORIZON) starts.push(i);
const later = (s, i) => { const [a, b] = [s.close.get(days[i]), s.close.get(days[i + HORIZON])]; return a && b ? b / a - 1 : null; };
const periods = starts.map((i) => { const there = stocks.map((s, index) => ({ index, change: later(s, i) })).filter((x) => x.change !== null); return { i, year: Number(days[i].slice(0, 4)) - Number(days[i].slice(5) < '05-01'), there, order: ranks(there.map((x) => x.change)) }; });

const [each, means] = [[], []];
for (let d = 0; d < draws; d += 1) {
  const scores = new Map([...new Set(periods.map((p) => p.year))].map((year) => { const shared = Array.from({ length: GROUPS }, gauss); return [year, stocks.map((_, k) => Math.sqrt(ALIKE) * shared[k % GROUPS] + Math.sqrt(1 - ALIKE) * gauss())]; }));
  const found = periods.map((p) => correlation(ranks(p.there.map((x) => scores.get(p.year)[x.index])), p.order)); each.push(...found); means.push(mean(found));
}

/** What accounts resemble, on the real prices: a price that has risen (growth) and a price that moves little (quality). @type {Array<[string, (s: any, i: number) => number | null]>} */
const STYLES = [
  ['the price of the last 200 sessions', (s, i) => { const [a, b] = [s.close.get(days[i - 200]), s.close.get(days[i])]; return a && b ? b / a - 1 : null; }],
  ['a price that moves little over 120 sessions', (s, i) => { const r = []; for (let k = i - 120; k < i; k += 1) { const [a, b] = [s.close.get(days[k]), s.close.get(days[k + 1])]; if (a && b) r.push(b / a - 1); } return r.length < 80 ? null : -deviation(r); }],
];
const swings = STYLES.map(([name, style]) => { const ics = periods.map((p) => { const x = p.there.map((s) => [style(stocks[s.index], p.i), s.change]).filter(([v]) => v !== null); return correlation(ranks(x.map((v) => v[0])), ranks(x.map((v) => v[1]))); }); return { name, mean: mean(ics), sd: deviation(ics) }; });

console.log(`${periods.length} periods of ${HORIZON} sessions, ${days[starts[0]]} → ${days[starts.at(-1) + HORIZON]}, ${Math.round(mean(periods.map((p) => p.there.length)))} stocks each, ${draws} draws`);
const alone = deviation(each); const together = deviation(means); console.log(`Made-up scores: rank correlation ± ${alone.toFixed(3)} a period, their mean ± ${together.toFixed(4)}; seen four times in five from ${(SEEN * together).toFixed(3)}`);
for (const s of swings) console.log(`  ${s.name}: mean ${s.mean.toFixed(3)}, ± ${s.sd.toFixed(3)} from one period to the next`);
for (const likeness of [0, 0.2, 0.3, 0.4]) {
  const sd = Math.sqrt(alone ** 2 * (1 - 2 * likeness ** 2) + likeness ** 2 * swings.reduce((sum, s) => sum + s.sd ** 2, 0)); const needed = (effect) => Math.ceil((SEEN * sd / effect) ** 2);
  console.log(`  a score like each of them by ${likeness}: seen from ${(SEEN * sd / Math.sqrt(periods.length)).toFixed(3)}; for 0.03, ${needed(0.03)} periods (${(needed(0.03) / 4).toFixed(0)} years); for 0.02, ${needed(0.02)} (${(needed(0.02) / 4).toFixed(0)} years)`);
}
