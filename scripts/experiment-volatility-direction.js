#!/usr/bin/env node
/**
 * Does the volatility of a stock say how often it rises? The question and the thresholds were written first
 * (docs/research/PREREGISTRATION-VOLATILITY-DIRECTION-2026-12-26.md). The database is only read.
 *
 *   node scripts/experiment-volatility-direction.js --db data/aegis.db [--from 2017-01-01] [--before 2022-06-01] [--horizon 63] [--json report.json]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { evaluateVolatilityDirection } from '../src/engine/validation/volatilityDirection.js';

const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const db = new DatabaseSync(option('db', 'data/aegis.db'), { readOnly: true });
const tickers = db.prepare("SELECT ticker FROM companies WHERE ticker LIKE '%.PA' ORDER BY ticker").all().map((r) => r.ticker);
const read = db.prepare("SELECT date, close, volume FROM quotes_daily WHERE ticker = ? AND close > 0 AND source NOT LIKE 'seed:%' ORDER BY date");
const hash = crypto.createHash('sha256'); const count = new Map();
const stocks = tickers.map((ticker) => { const rows = read.all(ticker); for (const r of rows) { hash.update(`${ticker} ${r.date} ${r.close} ${r.volume}\n`); count.set(r.date, (count.get(r.date) ?? 0) + 1); } return { ticker, bars: new Map(rows.map((r) => [r.date, { close: r.close, volume: r.volume }])) }; });
db.close();
// A session of the market is a day on which a good part of the stocks traded: a lone price on a holiday is not one.
const sessions = [...count].filter(([, n]) => n >= 0.2 * tickers.length).map(([day]) => day).sort();
const result = evaluateVolatilityDirection(stocks, sessions, { from: option('from', ''), endBefore: option('before', '9999-12-31'), horizon: Number(option('horizon', 63)) });

const range = ({ value, low, high }, digits, scale = 1) => `${(value * scale).toFixed(digits)} [${(low * scale).toFixed(digits)} ; ${(high * scale).toFixed(digits)}]`;
console.log(`${tickers.length} stocks, ${sessions.length} sessions ${sessions[0]} → ${sessions.at(-1)}, data ${hash.copy().digest('hex').slice(0, 16)}`);
console.log(`${result.dates.length} dates, ${result.dates[0].date} → ${result.dates.at(-1).end}, ${Math.round(result.dates.reduce((s, d) => s + d.n, 0) / result.dates.length)} stocks each, horizon ${result.options.horizon} sessions`);
for (const d of result.dates) console.log(`  ${d.date}  ${String(d.n).padStart(3)} stocks  ${(100 * d.rises).toFixed(0).padStart(3)} % rise  AUC ${d.auc.toFixed(3)}`);
console.log(`AUC ${range(result.auc, 3)}  above chance on ${result.dates.filter((d) => d.auc > 0.5).length} dates of ${result.dates.length}  → ${result.holds ? 'the hypothesis holds' : 'not shown'}`);
console.log(`Brier skill ${range(result.skill, 2, 100)} %  → ${result.useful ? 'useful' : 'below the threshold'}`);
console.log(`Share of rises, from the calmest fifth to the liveliest: ${result.learnt.shares.map((x) => `${(100 * x).toFixed(1)} %`).join(', ')}; all: ${(100 * result.learnt.general).toFixed(1)} %`);
const output = option('json', null);
if (output) fs.writeFileSync(output, `${JSON.stringify({ data_sha256: hash.digest('hex'), ...result }, null, 2)}\n`);
