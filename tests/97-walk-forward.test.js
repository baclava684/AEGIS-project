import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createAppContext } from '../src/app.js';
import { latestValidation, replayCalibrationRows, replaySeries, runWalkForwardValidation, summarizeReplay, WALK_FORWARD_VERSION } from '../src/engine/walkForward.js';
import { zonedTimeToUtc } from '../src/scheduler/calendar.js';

// Série d'essai déterministe (marche aléatoire à graine fixe) : jeu de test, jamais une donnée applicative.
function series(n = 900, { seed = 7, start = '2020-01-01', drift = 0.0002 } = {}) {
  let x = seed;
  const rand = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  const bars = [];
  let close = 100;
  const d = new Date(`${start}T00:00:00Z`);
  while (bars.length < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    if ([0, 6].includes(d.getUTCDay())) continue;
    close *= Math.exp(drift + (rand() - 0.5) * 0.03);
    bars.push({ date: d.toISOString().slice(0, 10), close: Number(close.toFixed(4)), source: 'test:fixture' });
  }
  return bars;
}

test('Walk-forward : aucune fuite — les cours postérieurs à l’origine ne changent pas la prévision émise', () => {
  const bars = series();
  const base = replaySeries(bars, { ticker: 'MC.PA' });
  assert.ok(base.length > 10);
  const first = base[0];
  const altered = bars.map((b) => (b.date > first.issued_at.slice(0, 10) ? { ...b, close: b.close * 1.5 } : b)); // sous le seuil de rupture
  const replay = replaySeries(altered, { ticker: 'MC.PA' });
  assert.equal(replay[0].issued_at, first.issued_at);
  assert.deepEqual([replay[0].p10, replay[0].p50, replay[0].p90, replay[0].confidence], [first.p10, first.p50, first.p90, first.confidence]);
  assert.notEqual(replay[0].outcome_price, first.outcome_price, 'seul le résultat dépend du futur');
  for (const r of base) {
    assert.ok(r.outcome_date >= r.target_date, 'résultat à l’échéance ou après');
    assert.ok(r.resolved_at > r.issued_at);
    assert.ok(r.p10 < r.p50 && r.p50 < r.p90);
  }
});

test('Walk-forward : pas de résultat forcé (échéance non atteinte ou trou de cotation)', () => {
  const bars = series(400);
  const rows = replaySeries(bars, { ticker: 'MC.PA' });
  const lastBar = bars.at(-1).date;
  assert.ok(rows.every((r) => r.target_date <= lastBar));
  const gap = bars.filter((b, i) => i < 330 || i > 395); // trou de ~65 séances
  const gapped = replaySeries(gap, { ticker: 'MC.PA', maxOutcomeLagDays: 7 });
  for (const r of gapped) {
    const lag = (Date.parse(r.outcome_date) - Date.parse(r.target_date)) / 86400000;
    assert.ok(lag <= 7, 'appariement uniquement dans les 7 jours suivant l’échéance');
  }
  assert.deepEqual(replaySeries([{ date: '2026-01-02', close: 10, source: 'seed:demo' }], { ticker: 'MC.PA' }), []);
});

test('Walk-forward : résumé (couverture, Brier, BSS, pinball) sur lignes connues', () => {
  const rows = [
    { reference_price: 100, p10: 90, p50: 100, p90: 110, confidence: 0.6, outcome_price: 105, direction_correct: 1, in_band: 1, resolved_at: '2025-01-01T00:00:00Z' },
    { reference_price: 100, p10: 90, p50: 100, p90: 110, confidence: 0.6, outcome_price: 80, direction_correct: 0, in_band: 0, resolved_at: '2025-02-01T00:00:00Z' },
  ];
  const s = summarizeReplay(rows, { now: new Date('2026-01-01T00:00:00Z') });
  assert.equal(s.n, 2);
  assert.equal(s.coverage_p10_p90, 0.5);
  assert.equal(s.below_p10, 0.5);
  assert.equal(s.brier, 0.26); // ((0.4)^2 + (0.6)^2) / 2
  assert.equal(s.brier_reference, 0.25);
  assert.equal(s.brier_skill_score, -0.04);
  assert.deepEqual(summarizeReplay([]).n, 0);
});

test('Walk-forward : persistance, remplacement à chaque exécution, calibration bornée par `now`', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const ins = db.prepare("INSERT INTO quotes_daily (id, ticker, date, close, source, created, updated) VALUES (?, ?, ?, ?, 'test:fixture', 'x', 'x')");
    for (const [ticker, seed] of [['MC.PA', 3], ['OR.PA', 11]]) {
      db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, source, created, updated) VALUES (?, ?, ?, 'x', 'FR', 'EUR', 'test', 'x', 'x')").run(`co_${ticker}`, ticker, ticker);
      for (const b of series(800, { seed })) ins.run(`q_${ticker}_${b.date}`, ticker, b.date, b.close);
    }
    const now = new Date('2026-12-17T20:00:00Z');
    const r1 = await runWalkForwardValidation(db, { now });
    assert.equal(r1.tickers, 2);
    assert.ok(r1.n > 20);
    const count = () => db.prepare('SELECT COUNT(*) AS n FROM model_replay_forecasts').get().n;
    const n1 = count();
    await runWalkForwardValidation(db, { now: new Date('2026-12-18T20:00:00Z') });
    assert.equal(count(), n1, 'remplacement, sans doublon');
    const v = latestValidation(db);
    assert.equal(v.model_version, WALK_FORWARD_VERSION);
    assert.equal(v.details.per_ticker.length, 2);
    const early = new Date(db.prepare('SELECT MIN(resolved_at) AS m FROM model_replay_forecasts').get().m);
    const c = replayCalibrationRows(db, { now: early });
    assert.ok(c.length > 0 && c.every((row) => row.resolved_at <= early.toISOString()), 'jamais de résultat postérieur à now');
    assert.equal(replayCalibrationRows(db, { now }).length, n1, 'all stocks together');
    assert.equal(replayCalibrationRows(db, { now: early }).length, c.length, 'also after a later reading');
    assert.equal(replayCalibrationRows(db, { horizon: '1M', now }).length, 0);
  } finally { closeDatabase(db); }
});

test('Pipeline : intervalles calibrés par le walk-forward', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-wf-'));
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(dir, 'w.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, seedDemoData: false, enableLlm: false, enableScheduler: false },
  });
  try {
    const ins = ctx.db.prepare("INSERT INTO quotes_daily (id, ticker, date, close, source, created, updated) VALUES (?, ?, ?, ?, 'test:fixture', 'x', 'x')");
    for (const b of series(1500, { seed: 5, start: '2021-01-01' })) ins.run(`q_MC.PA_${b.date}`, 'MC.PA', b.date, b.close);
    await runWalkForwardValidation(ctx.db);
    const res = await ctx.pipeline.runForCompany('MC.PA');
    assert.match(res.forecast.model.calibration_scope, /walk_forward_universe$/);
  } finally { ctx.close(); }
});

test('Calendrier : conversion de fuseau mémoïsée identique, changements d’heure compris', () => {
  const cases = [[2026, 3, 29, 2, 30], [2026, 10, 25, 2, 30], [2026, 12, 17, 17, 35], [2026, 7, 1, 17, 35]];
  for (const [year, month, day, hour, minute] of cases) {
    const a = zonedTimeToUtc({ year, month, day, hour, minute }, 'Europe/Paris').getTime();
    const b = zonedTimeToUtc({ year, month, day, hour, minute }, 'Europe/Paris').getTime();
    assert.equal(a, b);
  }
  assert.equal(zonedTimeToUtc({ year: 2026, month: 12, day: 17, hour: 17, minute: 35 }).toISOString(), '2026-12-17T16:35:00.000Z');
  assert.equal(zonedTimeToUtc({ year: 2026, month: 7, day: 1, hour: 17, minute: 35 }).toISOString(), '2026-07-01T15:35:00.000Z');
});

test('Walk-forward : une rupture non ajustée (regroupement ×100) exclut les fenêtres qui la traversent', () => {
  const bars = series(900, { seed: 9 });
  const k = 600;
  const broken = bars.map((b, i) => (i >= k ? { ...b, close: b.close * 100 } : b));
  const rows = replaySeries(broken, { ticker: 'MC.PA' });
  assert.ok(rows.excluded_breaks > 0);
  const breakDate = bars[k].date;
  for (const r of rows) {
    assert.ok(!(r.issued_at.slice(0, 10) < breakDate && r.outcome_date >= breakDate), 'aucune prévision ne traverse la rupture');
  }
  assert.ok(rows.every((r) => Math.abs(r.outcome_price / r.reference_price) < 10));
});

test('Calibration of the band: at most 1,500 replays, recent ones, of every stock and every period', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  const insert = db.prepare(`INSERT INTO model_replay_forecasts (id, run_id, model_version, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, confidence, outcome_price, outcome_date, resolved_at, direction_correct, in_band, created)
    VALUES (?, 'r', ?, ?, '3M', 'x', 'x', 100, 90, 100, 110, 0.5, 100, 'x', ?, 1, 1, 'x')`);
  const now = new Date('2026-12-17T20:00:00Z');
  for (let month = 0; month < 120; month += 1) for (let k = 0; k < 40; k += 1) insert.run(`${month}_${k}`, WALK_FORWARD_VERSION, `S${k}`, new Date(now.getTime() - (month + 1) * 30 * 86_400_000).toISOString());
  const rows = replayCalibrationRows(db, { now });
  assert.equal(rows.length, 1500);
  assert.ok(rows[0].resolved_at > '2022-12-01', 'last four years');
  assert.equal(new Set(rows.map((row) => row.ticker)).size, 40);
  assert.equal(new Set(rows.map((row) => row.resolved_at.slice(0, 10))).size, 48);
  db.prepare('DELETE FROM model_replay_forecasts WHERE CAST(substr(ticker, 2) AS INTEGER) > 4').run();
  assert.equal(replayCalibrationRows(db, { now }).length, 600, 'few: all of them, whatever their age');
  closeDatabase(db);
});
