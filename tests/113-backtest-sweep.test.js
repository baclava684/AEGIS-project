import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { annualizedSharpe, pairedSharpeDifference, runBacktestSweep, SWEEP_REBALANCE } from '../src/engine/backtestSweep.js';
import { importMarketData } from '../src/db/importMarketData.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { isTradingDay } from '../src/engine/exchangeCalendar.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

// Jeu d'essai déterministe (séances Euronext, clôtures attestées « fixture »), jamais une donnée applicative.
const AS_OF = new Date('2026-12-02T20:00:00Z');
const company = (ticker) => ({ ticker, name: `Société ${ticker}`, sector: 'Industrie', country: 'FR', currency: 'EUR', source: 'fixture:autorisee' });

function sessions(count, end = '2026-11-30') {
  const out = [];
  const d = new Date(`${end}T12:00:00Z`);
  while (out.length < count) {
    const day = d.toISOString().slice(0, 10);
    if (isTradingDay('PA', day)) out.unshift(day);
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function quotes(tickers, days, seed = 5) {
  const rand = rng(seed);
  const market = days.map(() => (rand() - 0.5) * 0.02);
  return tickers.flatMap((ticker, k) => {
    let close = 40 + k * 5;
    return days.map((date, i) => {
      close = Math.max(1, close * (1 + 0.0002 * (k + 1) + market[i] * (0.5 + 0.3 * k) + (rand() - 0.5) * 0.018));
      return { ticker, date, open: close, high: close * 1.005, low: close * 0.995, close, volume: 50_000, source: 'fixture:cours',
        close_verified_at: `${date}T19:00:00Z`, close_verification: 'Fixture : clôture attestée' };
    });
  });
}

test('Sharpe annualisé et écart apparié : identités et cas distinguable', () => {
  assert.equal(annualizedSharpe([0.01, 0.02]), null, 'moins de 20 rendements');
  assert.equal(annualizedSharpe(new Array(30).fill(0.001)), null, 'variance nulle');
  const rand = rng(3);
  const noise = Array.from({ length: 500 }, () => (rand() - 0.5) * 0.02);
  const same = pairedSharpeDifference(noise, noise, { samples: 300 });
  assert.equal(same.difference, 0);
  assert.deepEqual(same.ci95, [0, 0]);
  assert.equal(same.distinguishable, false, 'IC réduit à 0 : rien à distinguer');
  const better = noise.map((r) => r + 0.004);
  const gap = pairedSharpeDifference(better, noise, { samples: 400 });
  assert.ok(gap.difference > 1 && gap.ci95[0] > 0 && gap.distinguishable, JSON.stringify(gap));
  assert.throws(() => pairedSharpeDifference([1], [1, 2]), RangeError);
  assert.equal(pairedSharpeDifference([0.1, 0.2], [0.1, 0.2]).reason, 'insufficient_or_constant_returns');
});

test('Balayage : grille complète, références buy-and-hold et 1/N, tests multiples, verdict prudent', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-sweep-'));
  const db = openDatabase(path.join(tmp, 'db.sqlite'));
  try {
    migrateUp(db);
    const tickers = ['AAA.PA', 'BBB.PA', 'CCC.PA'];
    importMarketData(db, { companies: tickers.map(company), quotes: quotes(tickers, sessions(320)) }, { now: AS_OF });
    const allocations = [{ ticker: 'AAA.PA', weight: 0.6 }, { ticker: 'BBB.PA', weight: 0.3 }, { ticker: 'CCC.PA', weight: 0.1 }];
    const sweep = runBacktestSweep(db, allocations, { now: AS_OF, years: 1, costsBps: [0, 25], bootstrapSamples: 300 });
    assert.equal(sweep.status, 'calculated');
    assert.equal(sweep.configs.length, SWEEP_REBALANCE.length * 2);
    assert.deepEqual(sweep.grid.costs_bps, [0, 25]);
    const bh0 = sweep.configs.find((c) => c.id === 'none@0bp');
    assert.equal(bh0.vs_buy_and_hold, null, 'le buy-and-hold est la référence');
    assert.equal(bh0.metrics.turnover_pct, 0);
    const monthly25 = sweep.configs.find((c) => c.id === 'monthly@25bp');
    assert.ok(monthly25.metrics.turnover_pct > 0 && monthly25.metrics.rebalance_count > 5);
    assert.ok(Array.isArray(monthly25.vs_buy_and_hold.ci95) && Array.isArray(monthly25.vs_equal_weight.ci95));
    const monthly0 = sweep.configs.find((c) => c.id === 'monthly@0bp');
    assert.ok(monthly25.metrics.total_return_pct < monthly0.metrics.total_return_pct, 'les coûts réduisent le rendement');
    assert.ok(sweep.baselines['0'].buy_and_hold.sharpe !== null && sweep.baselines['0'].equal_weight_monthly.sharpe !== null);
    assert.equal(sweep.verdict.configs_tested, 8);
    assert.ok(sweep.verdict.deflated_sharpe_probability === null || (sweep.verdict.deflated_sharpe_probability >= 0 && sweep.verdict.deflated_sharpe_probability <= 1));
    assert.equal(typeof sweep.verdict.summary, 'string');
    assert.ok(!('returns' in sweep.configs[0]), 'séries brutes non exposées');
    // Grille invalide : erreurs explicites (400 côté API).
    assert.throws(() => runBacktestSweep(db, allocations, { now: AS_OF, rebalance: ['weekly'] }), (e) => e.statusCode === 400);
    assert.throws(() => runBacktestSweep(db, allocations, { now: AS_OF, costsBps: [0, 1, 2, 3, 4, 5] }), (e) => e.statusCode === 400);
    assert.throws(() => runBacktestSweep(db, allocations, { now: AS_OF, costsBps: [500] }), (e) => e.statusCode === 400);
    // Historique insuffisant : statut explicite, aucun chiffre inventé.
    importMarketData(db, { companies: [company('NEW.PA')], quotes: quotes(['NEW.PA'], sessions(10)) }, { now: AS_OF });
    const short = runBacktestSweep(db, [{ ticker: 'NEW.PA', weight: 1 }], { now: AS_OF, years: 1 });
    assert.equal(short.status, 'insufficient_data');
    assert.deepEqual(short.configs, []);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('API : /api/v1/strategies/{slug}/sweep — 404, paramètres stricts, budget de calcul', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-sweep-api-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const slug = ctx.db.prepare('SELECT slug FROM strategies LIMIT 1').get()?.slug;
    assert.equal((await fetch(`${base}/api/v1/strategies/inconnue/sweep`)).status, 404);
    assert.equal((await fetch(`${base}/api/v1/strategies/${slug || 'x'}/sweep?foo=1`)).status, 400);
    if (slug) {
      assert.equal((await fetch(`${base}/api/v1/strategies/${slug}/sweep?years=20`)).status, 400);
      assert.equal((await fetch(`${base}/api/v1/strategies/${slug}/sweep?rebalance=weekly`)).status, 400);
      const ok = await fetch(`${base}/api/v1/strategies/${slug}/sweep?years=1&costs_bps=0`);
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.strategy.slug, slug);
      assert.ok(['calculated', 'insufficient_data', 'incompatible_currencies'].includes(body.sweep.status), body.sweep.status);
    }
    let limited = 0;
    for (let i = 0; i < 12; i += 1) if ((await fetch(`${base}/api/v1/strategies/inconnue/sweep`)).status === 429) limited += 1;
    assert.ok(limited >= 1, 'au-delà de 10 calculs par minute : 429');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  }
});
