import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { migrateUp } from '../src/db/migrator.js';
import { hashApiKey, seedDatabase, SEED_COMPANIES } from '../src/db/seed.js';
import { DEMO_PORTFOLIO_ID, isDemoSnapshot } from '../src/db/demoData.js';
import { DEMO_END, demoMarket, demoSessions } from '../src/db/demoMarket.js';
import { seedDemoShowcase } from '../src/db/demoShowcase.js';
import { needsInitialLoad } from '../src/db/realWorkspace.js';
import { computeIntelligence } from '../src/engine/intelligence/engine.js';
import { latestDecisions, latestRegime } from '../src/engine/intelligence/service.js';
import { isDemoSource } from '../src/engine/marketQuotes.js';
import { evaluateGate, listModels } from '../src/engine/modelRegistry.js';
import { listStrategies } from '../src/engine/strategies.js';
import { portfolioReport } from '../src/paper/engine.js';
import { I18N_CATALOG } from '../src/web/i18n.js';

const db = new DatabaseSync(':memory:');
migrateUp(db); seedDatabase(db); seedDemoShowcase(db);

test('Demo market: same prices every time, trading days only, coherent bars, last close kept', () => {
  const a = demoMarket(SEED_COMPANIES);
  assert.deepEqual(a.get('AIR.PA').slice(-3), demoMarket(SEED_COMPANIES).get('AIR.PA').slice(-3));
  assert.equal(demoSessions().at(-1), DEMO_END);
  for (const c of SEED_COMPANIES) {
    const bars = a.get(c.ticker);
    assert.equal(bars.at(-1).close, c.basePrice);
    assert.ok(bars.length > 750 && bars.every((b) => b.low > 0 && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) && b.volume > 0), c.ticker);
  }
});

test('Demo portfolio: produced by the engine, reconciled, with orders refused by the risk engine', () => {
  const report = portfolioReport(db);
  assert.equal(report.id, DEMO_PORTFOLIO_ID);
  assert.deepEqual(report.reconciliation, { ok: true, issues: [] });
  assert.ok(report.positions.length >= 5 && report.curve.length > 150 && report.last_session === DEMO_END);
  const status = db.prepare('SELECT status, COUNT(*) AS n FROM paper_orders GROUP BY status').all().map((r) => r.status);
  for (const s of ['filled', 'rejected', 'expired', 'accepted']) assert.ok(status.includes(s), s);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM risk_events WHERE kind = 'order_blocked'").get().n, 3);
});

test('Demo results always carry the demo label, and the engines still refuse demo prices', () => {
  for (const [table, column] of [['quotes_daily', 'source'], ['paper_fills', 'bar_source'], ['strategy_backtests', 'source'], ['companies', 'source']]) {
    const sources = db.prepare(`SELECT DISTINCT ${column} AS s FROM ${table}`).all().map((r) => r.s);
    assert.ok(sources.length && sources.every(isDemoSource), `${table}: ${sources}`);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM quotes_daily WHERE close_verified_at IS NOT NULL").get().n, 0, 'no demo price is attested');
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT record_json FROM decision_records UNION ALL SELECT methodology_json FROM strategy_backtests').all()), /aegis-fictitious-market/);
  const fresh = computeIntelligence(db, { now: new Date(`${DEMO_END}T20:00:00Z`) });
  assert.ok(fresh.decisions.every((d) => d.reasons.some((r) => r.code === 'data_source_untrusted')));
  assert.equal(needsInitialLoad(db), true, 'a demo database still needs its first real collection');
});

test('Demo decisions and regime: several conclusions, never a purchase', () => {
  const decisions = latestDecisions(db);
  assert.equal(decisions.length, SEED_COMPANIES.length);
  assert.ok(new Set(decisions.map((d) => d.state)).size >= 3);
  assert.ok(decisions.every((d) => d.state !== 'simulation_candidate' && d.as_of === DEMO_END));
  assert.equal(latestRegime(db).as_of, DEMO_END);
});

test('Demo models: measured results of the published study, each verdict recomputed from its figures', () => {
  const models = listModels(db, { full: true });
  assert.equal(models.filter((m) => m.kind === 'strategy').length, 10);
  assert.ok(models.filter((m) => m.kind === 'strategy').every((m) => m.status === 'rejected'));
  for (const m of models) {
    const report = m.validation.published_report;
    assert.ok(fs.existsSync(new URL(`../${report}`, import.meta.url)), m.id);
    assert.equal(evaluateGate(m.kind, m.validation).verdict, m.gate.verdict, m.id);
    assert.equal(m.status, { passed: 'validated', failed: 'rejected', not_evaluated: 'candidate' }[m.gate.verdict], m.id);
  }
  for (const s of listStrategies(db)) assert.deepEqual([s.status, s.methodology.demo_data, s.run_kind], ['proposée', true, 'historical_price_only'], s.slug);
});

test('Every state a page can show has its text in both languages', () => {
  const keys = [...['stable', 'drift_detected', 'unavailable'].map((s) => `market.drift.${s}`), 'kind.demo', 'models.published',
    ...['not_triggered', 'no_market_bar', 'bar_incomplete', 'no_reported_volume', 'volume_cap', 'capacity', 'time_in_force', 'portfolio_archived'].map((r) => `orderReason.${r}`)];
  for (const locale of ['fr-FR', 'en']) for (const key of keys) assert.ok(I18N_CATALOG[locale][key], `${locale} ${key}`);
});

test('Demo server: pages are filled, recomputing is refused, and real prices end the snapshot', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-demo-'));
  const ctx = await createAppContext({ startScheduler: false, skipBootstrapSync: true, silentLogs: true,
    configOverrides: { dbPath: path.join(dir, 'demo.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), enableLiveFetch: false, seedDemoData: true, demoShowcase: true } });
  const server = createHttpServer(ctx);
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(async () => { await new Promise((r) => { server.close(r); }); await ctx.shutdown?.(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ctx.db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created, role) VALUES ('k', 'k', ?, ?, 1, 'x', 'custom')").run(hashApiKey('analyst'), JSON.stringify(['write:analyses']));
  const post = (url) => fetch(base + url, { method: 'POST', headers: { Authorization: 'Bearer analyst', 'Content-Type': 'application/json' }, body: '{}' });

  const center = await (await fetch(`${base}/command-center`)).json();
  assert.ok(center.portfolio && center.regime && center.decisions.items.length === 8 && center.models.rejected >= 10);
  const risk = await (await fetch(`${base}/risk`)).json();
  assert.ok(risk.stress.var_95_1d_pct > 0 && risk.stress.risk_shares.positions.length >= 5);
  for (const url of ['/decisions/refresh', '/paper/process']) {
    const res = await post(url);
    assert.deepEqual([res.status, (await res.json()).code], [409, 'demo_snapshot'], url);
  }
  for (const job of ['paper_process', 'intelligence_refresh', 'strategy_validation', 'model_validation']) {
    assert.equal((await ctx.scheduler.handlers[job]()).details.skipped, 'demo_snapshot', job);
  }
  assert.equal(isDemoSnapshot(ctx.db), true);
  ctx.db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, schema_version, created, updated) VALUES ('real', 'AIR.PA', '2026-12-01', 1, 1, 1, 1, 1, 'yahoo', 1, 'x', 'x')").run();
  assert.equal(isDemoSnapshot(ctx.db), false);
});
