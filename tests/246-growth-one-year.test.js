import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createDefaultRegistry } from '../src/engine/intelligence/modules.js';
import { recordSplit } from '../src/engine/stockSplits.js';
import { periodYearBefore, sameYearBefore } from '../src/engine/yearBefore.js';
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

test('Growth: the forecast does not use American quarters, whose earlier splits are not known', async (t) => {
  const sec = 'sec_edgar:companyfacts';
  assert.equal(await accounts(t, [['2025-Q3', 420, 100, 2, sec], ['2026-Q3', 60, 120, 1.8, sec]]), 'no comparable consensus or history');
});

test('Growth: the earnings per share follow a split between the two publications, and two currencies are not compared', async (t) => {
  const years = [['FY2024', 420, 100, 12], ['FY2025', 60, 110, 1.5]];
  assert.equal(await accounts(t, years, [[200, 10]]), 'reported growth: revenue 10.0%, EPS 25.0%');
  assert.equal(await accounts(t, years, [[30, 10]]), 'reported growth: revenue 10.0%, EPS -87.5%', 'a split after the last publication changes neither');
  assert.equal(await accounts(t, [['FY2024', 420, 100, 2, 'live:esef:USD:test'], ['FY2025', 60, 110, 2.5]]), 'no comparable consensus or history');
});

const publication = (period, date, revenue, { source = 'sec_edgar:companyfacts', margin = 20 } = {}) => ({ period, date_publication: date, revenue, ebit_margin_pct: margin, source });
const QUARTERS = [publication('2026-Q3', '2026-10-28', 120), publication('2026-FY', '2026-07-30', 480), publication('2026-Q2', '2026-04-28', 115), publication('2026-Q1', '2026-01-28', 112), publication('2025-Q3', '2025-10-29', 100)];

test('One year: the same period, the same provider, the same currency, and publications about a year apart', () => {
  assert.deepEqual(['FY2025', '2026-Q3', '2026-FY', 'Q12025', 'Q3-2025', 'H1 2025', null].map(periodYearBefore), ['FY2024', '2025-Q3', '2025-FY', null, null, null, null]);
  const [latest, ...known] = QUARTERS;
  assert.equal(sameYearBefore(latest, known)?.revenue, 100);
  const instead = (changes) => sameYearBefore(latest, [{ ...known.at(-1), ...changes }], 'USD');
  assert.equal(instead({ date_publication: '2024-10-30' }), null, 'a wrong year in the label: two years apart');
  assert.equal(instead({ source: 'alpha_vantage:earnings' }), null, 'another provider counts its quarters otherwise');
  const euros = publication('FY2025', '2026-03-20', 10, { source: 'live:esef:EUR:b' });
  const before = (source) => sameYearBefore(euros, [publication('FY2024', '2025-03-20', 9, { source })], 'EUR')?.revenue ?? null;
  assert.deepEqual([before('live:esef:EUR:a'), before('live:esef:USD:a')], [9, null]);
  const indexedLate = publication('FY2024', '2025-08-08', 9, { source: 'live:esef:EUR:a' });
  assert.equal(sameYearBefore(euros, [indexedLate], 'EUR')?.revenue, 9, 'the year comes from the closing date, the filing was only indexed late');
});

test('Decision center: a quarter is not compared with the full year published just before it', () => {
  const analyse = (earnings) => createDefaultRegistry().list().find((module) => module.id === 'fundamental').analyse({ asOf: '2026-11-15', currency: 'USD', earnings });
  const growth = (earnings) => analyse(earnings).evidence.find((item) => item.id === 'revenue_growth')?.value;
  assert.equal(growth(QUARTERS), 20);
  assert.equal(growth(QUARTERS.slice(0, 2)), undefined, 'the year alone: no growth of −75 %');
});
