/**
 * Figures shown to the user must measure what their label says:
 * risk probabilities, filing currency, demonstrated skill, exceeded limits.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { proposeStrategy } from '../src/engine/strategies.js';
import { updatePolicy } from '../src/risk/policy.js';

async function start(t, { demoShowcase = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-figures-'));
  const ctx = await createAppContext({ startScheduler: false, skipBootstrapSync: true, silentLogs: true,
    configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), enableLiveFetch: false, seedDemoData: true, demoShowcase } });
  const server = createHttpServer(ctx);
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(async () => { await new Promise((r) => { server.close(r); }); await ctx.shutdown?.(); fs.rmSync(dir, { recursive: true, force: true }); });
  const get = async (url) => (await fetch(`http://127.0.0.1:${server.address().port}/api/v1${url}`)).json();
  return { db: ctx.db, pipeline: ctx.pipeline, get };
}

test('Recommendation risks: an unmeasured risk has no probability, the P10 risk has the one P10 defines', async (t) => {
  const { db, pipeline } = await start(t);
  await pipeline.runForCompany('AIR.PA', { horizon: '3M' });
  const row = db.prepare("SELECT r.risks_json, f.p10 FROM recommendations r JOIN forecasts f ON f.id = r.forecast_id WHERE r.ticker = 'AIR.PA' ORDER BY julianday(r.created) DESC LIMIT 1").get();
  const [threshold, macro] = JSON.parse(row.risks_json);
  assert.match(macro.description, /^Macro deterioration/);
  assert.equal(macro.probability, null, 'no macroeconomic model estimates this risk');
  assert.equal(threshold.description, `Close below P10 (${row.p10} EUR) at the 3M horizon`);
  assert.equal(threshold.probability, 0.1);
});

test('Company API: earnings carry the currency of the filing, or the listing currency when none is declared', async (t) => {
  const { db, get } = await start(t);
  assert.equal((await get('/companies/TTE.PA')).earnings[0].currency, 'EUR');
  for (const source of ['live:esef:USD:filing-1', 'live:sec:USD:0000-1']) {
    db.prepare("UPDATE earnings SET source = ? WHERE ticker = 'TTE.PA'").run(source);
    assert.equal((await get('/companies/TTE.PA')).earnings[0].currency, 'USD', source);
  }
});

test('Strategies: free cash flow in dollars is never divided by a market value in euros', async (t) => {
  const { db } = await start(t);
  const { per, fcf } = db.prepare("SELECT per, fcf FROM earnings WHERE ticker = 'TTE.PA'").get();
  const marketCap = db.prepare("SELECT market_cap FROM companies WHERE ticker = 'TTE.PA'").get().market_cap;
  const valueFactor = async (source) => {
    db.prepare("UPDATE earnings SET source = ? WHERE ticker = 'TTE.PA'").run(source);
    const strategy = await proposeStrategy(db, null, { sectors: ['Énergie'] });
    return strategy.run.methodology.selection_ranking.find((r) => r.ticker === 'TTE.PA').factors.value.raw;
  };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(await valueFactor('live:esef:EUR:filing-1'), (100 / per + (fcf / marketCap) * 100) / 2);
  near(await valueFactor('live:esef:USD:filing-1'), 100 / per);
});

test('Model validation API: skill is demonstrated only from the threshold of the decision engine', async (t) => {
  const { db, get } = await start(t);
  const insert = db.prepare("INSERT OR REPLACE INTO model_validation_runs (id, model_version, horizon, created, tickers, n, brier_skill_score) VALUES ('run', 'v', '3M', '2099-01-01T00:00:00Z', 1, 1000, ?)");
  for (const [skill, expected] of [[-0.02, false], [0.0018, false], [0.01, true], [null, false]]) {
    insert.run(skill);
    assert.equal((await get('/model/validation')).validation.skill_demonstrated, expected, `skill ${skill}`);
  }
});

test('Command center: every exceeded risk limit raises an alert, and only those', async (t) => {
  const { db, get } = await start(t, { demoShowcase: true });
  const raised = async () => {
    const center = await get('/command-center');
    const alerts = center.alerts.filter((a) => a.code === 'limit_breached');
    assert.deepEqual(alerts.map((a) => a.detail), center.risk.limits.filter((l) => l.breached).map((l) => l.rule));
    return alerts;
  };
  assert.deepEqual(await raised(), [{ code: 'limit_breached', level: 'warning', detail: 'position_size', observed: 11.16, limit: 10 }]);
  updatePolicy(db, { max_position_pct: 15 }, { actor: 'test', reason: 'wider position limit' });
  assert.deepEqual(await raised(), []);
});
