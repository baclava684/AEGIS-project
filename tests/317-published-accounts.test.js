/** The accounts of a company as its page gives them: in the shares of today, against the year before, and what the price makes of them. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { daysAgo } from './helpers/days.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-317-')); let ctx; let server; let base;
const year = new Date().getUTCFullYear(); const now = new Date().toISOString();
const company = (ticker) => ctx.db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'X', 'FR', 'EUR', 1, 'test', ?, ?)").run(`c_${ticker}`, ticker, ticker, now, now);
const quote = (ticker, close, source = 'live:test') => ctx.db.prepare('INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, 1000, ?, ?, ?)').run(`q_${ticker}`, ticker, daysAgo(1), close, close, close, close, source, now, now);
const accounts = (ticker, period, published, { revenue = null, eps = null, source = 'live:esef:EUR:DILA-1' }) => ctx.db.prepare('INSERT INTO earnings (id, ticker, period, date_publication, revenue, eps, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(`e_${ticker}_${period}`, ticker, period, published, revenue, eps, source, now, now);
const read = async (ticker) => (await fetch(`${base}/api/v1/companies/${ticker}`)).json();
before(async () => {
  ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), seedDemoData: false, port: 0 } });
  server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); base = `http://127.0.0.1:${server.address().port}`;
  for (const ticker of ['OK.PA', 'LOSS.PA', 'USD.PA', 'NONE.PA', 'DEMO.PA']) company(ticker); for (const ticker of ['OK.PA', 'LOSS.PA', 'USD.PA', 'NONE.PA']) quote(ticker, 50); quote('DEMO.PA', 50, 'seed:demo');
  accounts('OK.PA', `FY${year - 1}`, daysAgo(60), { revenue: 110e6, eps: 5 }); accounts('OK.PA', `FY${year - 2}`, daysAgo(425), { revenue: 100e6, eps: 4 });
  // Two for one, after the last report: the earnings of one share are halved, those of the year before too.
  ctx.db.prepare("INSERT INTO stock_splits (ticker, ex_date, ratio, source, detected_at) VALUES ('OK.PA', ?, 2, 'live:test', ?)").run(daysAgo(20), now);
  accounts('LOSS.PA', `FY${year - 1}`, daysAgo(60), { revenue: 1e6, eps: -2 }); accounts('USD.PA', `FY${year - 1}`, daysAgo(60), { eps: 5, source: 'live:esef:USD:DILA-2' }); accounts('DEMO.PA', `FY${year - 1}`, daysAgo(60), { eps: 5 });
});
after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Accounts in the shares of today, against the year before, and the ratio of the price', async () => {
  const { earnings, price_to_earnings: ratio } = await read('OK.PA'); assert.deepEqual(earnings.map((row) => [row.period, row.eps, row.eps_today]), [[`FY${year - 1}`, 5, 2.5], [`FY${year - 2}`, 4, 2]]); assert.ok(Math.abs(earnings[0].revenue_change_pct - 10) < 1e-9); assert.equal(earnings[1].revenue_change_pct, null);
  assert.deepEqual(ratio, { value: 20, eps: 2.5, periods: [`FY${year - 1}`], reason: null });
});

test('No ratio: a loss, another currency, no accounts, a price of the demo; and the reason', async () => {
  for (const [ticker, reason] of [['LOSS.PA', 'loss'], ['USD.PA', 'other_share_or_currency'], ['NONE.PA', 'no_earnings'], ['DEMO.PA', 'no_price']]) { const { price_to_earnings: ratio } = await read(ticker); assert.equal(ratio.value, null, ticker); assert.equal(ratio.reason, reason, ticker); }
});
