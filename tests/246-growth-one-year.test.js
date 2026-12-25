import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { recordSplit } from '../src/engine/stockSplits.js';
import { addSeries, sessions } from './helpers/market-fixture.js';

const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

/** What the forecast says of the accounts of a company, given its publications: [period, days ago, revenue, earnings per share, source]. */
async function accounts(t, publications, splits = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-growth-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, skipBootstrapSync: true,
    configOverrides: { dbPath: path.join(dir, 'p.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, seedDemoData: false, enableLlm: false } });
  t.after(() => { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  addSeries(ctx.db, 'MC.PA', sessions(120, day(1)));
  ctx.db.exec("UPDATE quotes_daily SET close_verified_at = date || 'T19:00:00Z', close_verification = 'fixture'");
  const write = ctx.db.prepare("INSERT INTO earnings (id, ticker, period, date_publication, revenue, eps, source, created, updated) VALUES (?, 'MC.PA', ?, ?, ?, ?, ?, ?, 'x')");
  for (const [period, ago, revenue, eps, source = 'live:esef:EUR:test'] of publications) write.run(`e_${period}`, period, day(ago), revenue, eps, source, new Date(Date.now() - 60_000).toISOString());
  for (const [ago, ratio] of splits) recordSplit(ctx.db, { ticker: 'MC.PA', date: day(ago), ratio, source: 'fixture', at: 'x' });
  const { forecast } = await ctx.pipeline.runForCompany('MC.PA');
  return forecast.drivers.find((driver) => driver.layer === 'fondamentaux').label.split(' · ').at(-1);
}

test('Growth: a financial year is compared with the year before, and not with an older one', async (t) => {
  assert.equal(await accounts(t, [['FY2024', 420, 100, 2], ['FY2025', 60, 110, 2.5]]), 'reported growth: revenue 10.0%, EPS 25.0%');
  assert.equal(await accounts(t, [['FY2022', 1100, 50, 1], ['FY2025', 60, 110, 2.5]]), 'no comparable consensus or history', 'two years are missing');
});

test('Growth: an American quarter is compared with the same quarter of the year before', async (t) => {
  const sec = 'sec_edgar:companyfacts';
  assert.equal(await accounts(t, [['2025-Q3', 420, 100, 2, sec], ['2026-Q2', 150, 500, 9, sec], ['2026-Q3', 60, 120, 1.8, sec]]), 'reported growth: revenue 20.0%, EPS -10.0%');
  assert.equal(await accounts(t, [['2026-Q2', 150, 100, 2, sec], ['2026-Q3', 60, 120, 2.2, sec]]), 'no comparable consensus or history');
});

test('Growth: the earnings per share follow a split between the two publications, and two currencies are not compared', async (t) => {
  const years = [['FY2024', 420, 100, 12], ['FY2025', 60, 110, 1.5]];
  assert.equal(await accounts(t, years, [[200, 10]]), 'reported growth: revenue 10.0%, EPS 25.0%');
  assert.equal(await accounts(t, years, [[30, 10]]), 'reported growth: revenue 10.0%, EPS -87.5%', 'a split after the last publication changes neither');
  assert.equal(await accounts(t, [['FY2024', 420, 100, 2, 'live:esef:USD:test'], ['FY2025', 60, 110, 2.5]]), 'no comparable consensus or history');
});
