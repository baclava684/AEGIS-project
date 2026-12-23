#!/usr/bin/env node
/**
 * Does the Risk page underestimate the risk? Out-of-sample check on real prices (docs/research/RISK-FORECASTS-2026-12-23.md).
 *
 *   node scripts/benchmark-risk-forecasts.js --data data/external/all_stocks_5yr.csv [--json report.json]
 *
 * The file is the one of scripts/benchmark-real-data.js, which can download it (--download). Nothing is written in the database.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { REAL_DATA_SOURCE, parseStockCsv } from '../src/engine/validation/realData.js';
import { VOLATILITY_FORECASTS, evaluateRiskForecasts } from '../src/engine/validation/riskForecasts.js';

const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const file = option('data', 'data/external/all_stocks_5yr.csv');
if (!fs.existsSync(file)) { console.error(`Missing data: ${file}\nSource: ${REAL_DATA_SOURCE.raw_url}`); process.exit(1); }

const text = fs.readFileSync(file, 'utf8');
const { rowsByTicker, tickers } = parseStockCsv(text, { source: 'dataset:plotly/all_stocks_5yr' });
const longest = Math.max(...tickers.map((t) => rowsByTicker.get(t).length));
// Same sessions for every stock: those with a hole or a late listing are left out.
const reference = rowsByTicker.get(tickers.find((t) => rowsByTicker.get(t).length === longest)).map((r) => r.date);
const complete = tickers.filter((t) => { const rows = rowsByTicker.get(t); return rows.length === longest && rows.every((r, i) => r.date === reference[i] && r.close > 0); });
const series = complete.map((t) => rowsByTicker.get(t).slice(1).map((r, i) => r.close / rowsByTicker.get(t)[i].close - 1));
const result = evaluateRiskForecasts(series);

const show = ({ value, low, high }, digits = 2, scale = 1) => `${(value * scale).toFixed(digits)} [${(low * scale).toFixed(digits)} ; ${(high * scale).toFixed(digits)}]`;
console.log(`${complete.length} stocks of ${tickers.length}, ${reference[0]} → ${reference.at(-1)}, ${result.windows} windows of ${result.options.horizon} sessions, ${result.options.portfolios} portfolios per window`);
for (const [size, { forecasts, calmer, var_95: loss, dates }] of Object.entries(result.by_size)) {
  console.log(`\n${size} stocks`);
  for (const name of VOLATILITY_FORECASTS) {
    const f = forecasts[name];
    console.log(`  ${name.padEnd(16)} realised / predicted ${show(f.ratio).padEnd(22)} ${f.verdict.padEnd(15)} QLIKE ${f.qlike.toFixed(3)}${f.qlike_minus_page ? `  difference ${show(f.qlike_minus_page, 3)}` : ''}`);
  }
  console.log(`  VaR 95 % exceeded ${show(loss.breach_rate, 1, 100)} % of the sessions  ${loss.verdict}`);
  console.log(`  Calmest weights: volatility multiplied by ${calmer.promised.toFixed(3)} (promised), ${show(calmer.delivered, 3)} (delivered), difference ${show(calmer.shortfall, 3)}`);
  const worst = dates.map((d, i) => [Math.sqrt(d['page_250.variance_ratio']), reference[result.starts[i] + 1]]).sort((a, b) => b[0] - a[0]);
  console.log(`  Worst windows of the page: ${worst.slice(0, 4).map(([r, d]) => `${d} × ${r.toFixed(2)}`).join(', ')}; calmest: ${worst.at(-1)[1]} × ${worst.at(-1)[0].toFixed(2)}`);
}
const output = option('json', null);
if (output) {
  const round = (key, value) => (typeof value === 'number' ? Number(value.toFixed(5)) : value);
  const byDate = (rows) => rows.map((r, i) => ({ start: reference[result.starts[i] + 1], ...r }));
  const report = { source: { ...REAL_DATA_SOURCE, sha256: crypto.createHash('sha256').update(text).digest('hex') }, stocks: complete.length, first: reference[0], last: reference.at(-1), windows: result.windows, options: result.options,
    by_size: Object.fromEntries(Object.entries(result.by_size).map(([size, r]) => [size, { ...r, dates: byDate(r.dates) }])) };
  fs.writeFileSync(output, `${JSON.stringify(report, round, 1)}\n`);
  console.log(`\nJSON written: ${output}`);
}
