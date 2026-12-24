import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { stoppedStocks } from '../src/engine/stoppedStocks.js';
import { createPortfolio, openPortfolio, processPortfolio, submitOrder } from '../src/paper/engine.js';
import { commandCenter } from '../src/routes/command.js';
import { buildHealthPayload } from '../src/routes/system.js';
import { createHttpServer } from '../src/server.js';
import { addBar, addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const DAYS = sessions(330, '2026-12-22'); const START = DAYS.at(-30); const at = (date) => new Date(`${date}T19:30:00Z`); const index = (date) => DAYS.indexOf(date);
const buy = (db, today, ticker) => { const out = submitOrder(db, { client_order_id: `${ticker}-${today}`, ticker, side: 'buy', type: 'market', quantity: 5, time_in_force: 'gtc' }, { actor: 'test', now: at(today) }); assert.equal(out.order.status, 'accepted', out.order.reason); return out.order.id; };
const fillDay = (db, id) => db.prepare('SELECT session_date FROM paper_fills WHERE order_id = ?').get(id)?.session_date;

test('A stock has stopped when it is behind the others, never because of the clock', () => {
  const db = freshDb(); for (const ticker of ['A.PA', 'B.PA', 'C.PA']) addCompany(db, ticker); addSeries(db, 'A.PA', DAYS); addSeries(db, 'B.PA', DAYS.slice(0, -12), { seed: 2 });
  assert.deepEqual(stoppedStocks(db, ['A.PA', 'B.PA', 'C.PA']), [{ ticker: 'B.PA', last: DAYS.at(-13) }], 'without any price, a stock has not started yet');
  db.prepare('DELETE FROM quotes_daily WHERE ticker = ? AND date > ?').run('A.PA', DAYS.at(-4)); assert.deepEqual(stoppedStocks(db, ['B.PA']), [], 'nine sessions: a suspension');
  assert.deepEqual(stoppedStocks(freshDb(), ['A.PA']), []);
});

test('In the simulation, a stock that has stopped does not delay the orders of the others', () => {
  const db = freshDb(); for (const ticker of ['A.PA', 'B.PA']) { addCompany(db, ticker, { sector: ticker }); addSeries(db, ticker, DAYS.slice(0, index(START) + 1), { seed: ticker.charCodeAt(0) }); }
  createPortfolio(db, { initialCash: 100_000, now: at(START) }); buy(db, START, 'A.PA'); buy(db, START, 'B.PA'); const LAST_B = DAYS[index(START) + 3]; let late; const delays = [];
  for (const today of DAYS.slice(index(START) + 1)) {
    addBar(db, 'A.PA', today, { close: 50 }); if (today <= LAST_B) addBar(db, 'B.PA', today, { close: 50 });
    const out = processPortfolio(db, { now: at(today) }); delays.push(index(today) - index(openPortfolio(db).last_session)); if (index(today) === index(START) + 20) late = buy(db, today, 'A.PA');
    if (index(today) === index(START) + 21) { assert.equal(fillDay(db, late), today, 'carried out at the next session'); assert.equal(out.status, 'up_to_date'); }
  }
  assert.deepEqual([Math.max(...delays.slice(0, 13)), Math.max(...delays.slice(14))], [3, 0], `three sessions late while the stop is not certain, as the policy allows, then never: ${delays.join()}`); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM paper_positions').get().n, 2, 'the position is kept');
});

test('When the provider itself is down, no stock has stopped: the simulation waits, as before', () => {
  const db = freshDb(); for (const ticker of ['A.PA', 'B.PA']) { addCompany(db, ticker, { sector: ticker }); addSeries(db, ticker, DAYS.slice(0, index(START) + 1), { seed: ticker.charCodeAt(0) }); }
  createPortfolio(db, { initialCash: 100_000, now: at(START) }); buy(db, START, 'A.PA'); const out = processPortfolio(db, { now: at(DAYS[index(START) + 1]) }); assert.deepEqual([out.status, out.waiting_for], ['waiting_for_data', ['A.PA']]);
});

const demo = (dir, extra = {}) => createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true, ...extra } });

test('No more forecasts for it, and AEGIS says so on the home page and on the Status page', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-stopped-')); const ctx = await demo(dir);
  try {
    const alerts = () => commandCenter(ctx).alerts.filter((a) => a.code === 'stock_stopped'); assert.deepEqual(alerts(), []);
    const newest = ctx.db.prepare('SELECT MAX(date) AS d FROM quotes_daily').get().d; const cut = new Date(Date.parse(newest) - 40 * 86_400_000).toISOString().slice(0, 10); ctx.db.prepare("DELETE FROM quotes_daily WHERE ticker = 'MC.PA' AND date > ?").run(cut);
    const last = ctx.db.prepare("SELECT MAX(date) AS d FROM quotes_daily WHERE ticker = 'MC.PA'").get().d; assert.deepEqual(alerts(), [{ code: 'stock_stopped', level: 'warning', detail: 'MC.PA', at: last }]);
    const count = () => ctx.db.prepare("SELECT COUNT(*) AS n FROM forecasts WHERE ticker = 'MC.PA'").get().n; const before = count(); const run = await ctx.scheduler.runJob('forecast_daily');
    assert.equal(count(), before); assert.deepEqual([run.status, run.rows, run.details.stopped_tickers, run.details.failed_tickers], ['degraded', 7, ['MC.PA'], []]);
    assert.deepEqual(buildHealthPayload(ctx).jobs.forecast_daily.reasons.find((r) => r.code === 'stocks_stopped'), { code: 'stocks_stopped', count: 1 });
    ctx.db.exec("UPDATE companies SET watchlist = 0 WHERE ticker = 'MC.PA'"); assert.deepEqual(alerts(), [], 'no longer followed: nothing more to say');
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('A stock without a usable price at the first start does not prevent AEGIS from starting', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-stopped-')); const first = await demo(dir); first.db.exec("DELETE FROM recommendations; DELETE FROM forecasts; UPDATE quotes_daily SET date = '2099-' || substr(date, 6) WHERE ticker = 'AIR.PA' AND date >= (SELECT MAX(date) FROM quotes_daily WHERE ticker = 'AIR.PA'); DELETE FROM quotes_daily WHERE ticker = 'AIR.PA' AND date < '2099'"); first.close();
  try { const second = await demo(dir, { seedDemoData: false }); assert.ok(second.db.prepare('SELECT COUNT(*) AS n FROM forecasts').get().n >= 3); assert.equal(second.db.prepare("SELECT COUNT(*) AS n FROM forecasts WHERE ticker = 'AIR.PA'").get().n, 0); second.close(); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Among hundreds of stocks, the followed ones are listed first: they can all be paused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-stopped-')); const ctx = await demo(dir); const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    for (let i = 0; i < 300; i += 1) addCompany(ctx.db, `AA${i}.PA`, { watchlist: 0 }); const get = async (query) => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/v1/companies?limit=200${query}`)).json()).companies;
    const followed = ctx.db.prepare('SELECT COUNT(*) AS n FROM companies WHERE watchlist = 1').get().n; const first = (await get('&order=followed')).slice(0, followed); assert.ok(followed >= 8 && first.every((c) => c.watchlist === 1), `${followed}`);
    assert.equal((await get('')).some((c) => c.ticker === 'MC.PA'), false, 'by symbol, the page never received it');
  } finally { server.closeAllConnections(); server.close(); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
