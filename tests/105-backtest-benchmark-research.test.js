import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { importMarketData } from '../src/db/importMarketData.js';
import { historicalBacktest } from '../src/engine/backtest.js';
import { isTradingDay } from '../src/engine/exchangeCalendar.js';
import { runAlpha158Study, studyMarkdown } from '../scripts/research-alpha158.js';

const AS_OF = new Date('2026-12-02T20:00:00Z');
const company = (ticker, currency = 'EUR') => ({ ticker, name: `Société ${ticker}`, sector: 'Industrie', country: 'FR', currency, source: 'fixture:autorisee' });
const proof = (date) => ({ close_verified_at: `${date}T19:00:00Z`, close_verification: 'Fixture : clôture attestée' });

// Séances Euronext Paris (jours fériés exclus) : une clôture attestée un jour férié est refusée (TD-018).
function businessDays(count, end = '2026-11-30') {
  const out = [];
  const d = new Date(`${end}T12:00:00Z`);
  while (out.length < count) {
    if (isTradingDay('PA', d.toISOString().slice(0, 10))) out.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function makeDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-bench-'));
  const db = openDatabase(path.join(tmp, 'test.db'));
  migrateUp(db);
  return { db, close() { closeDatabase(db); fs.rmSync(tmp, { recursive: true, force: true }); } };
}

/** Séries corrélées : marché commun + bruit propre ; OHLCV cohérents. */
function series(tickers, days, seed = 7, { withProof = true } = {}) {
  const rand = rng(seed);
  const market = days.map(() => (rand() - 0.5) * 0.02);
  return tickers.flatMap((ticker, k) => {
    let close = 50 + k * 3;
    return days.map((date, i) => {
      const r = 0.0003 + market[i] * (0.6 + (k % 5) * 0.2) + (rand() - 0.5) * 0.02;
      const open = close;
      close = Math.max(1, close * (1 + r));
      const high = Math.max(open, close) * (1 + rand() * 0.01);
      const low = Math.min(open, close) * (1 - rand() * 0.01);
      return { ticker, date, open, high, low, close, volume: Math.round(10_000 + rand() * 90_000), source: 'fixture:cours', ...(withProof ? proof(date) : {}) };
    });
  });
}

test('Backtest : comparaison à une référence explicite (Lean), ratios arithmétiques, motifs d’indisponibilité', () => {
  const h = makeDb();
  try {
    const days = businessDays(300);
    importMarketData(h.db, {
      companies: [company('AAA.PA'), company('BBB.PA'), company('IDX.PA'), company('USD.PA', 'USD'), company('TROU.PA')],
      quotes: [...series(['AAA.PA', 'BBB.PA', 'IDX.PA', 'USD.PA'], days), ...series(['TROU.PA'], days.filter((_, i) => i % 50 !== 7), 3)],
    }, { now: AS_OF });
    const allocations = [{ ticker: 'AAA.PA', weight: 0.5 }, { ticker: 'BBB.PA', weight: 0.5 }];

    const plain = historicalBacktest(h.db, allocations, { now: AS_OF, years: 2 });
    assert.equal(plain.methodology.benchmark.status, 'not_requested');
    assert.equal(plain.vs_benchmark, null);
    const ratios = plain.methodology.ratio_statistics;
    assert.ok(Number.isFinite(ratios.sharpe) && Number.isFinite(ratios.sortino) && Number.isFinite(ratios.tailRatio));

    const run = historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, benchmarkTicker: 'IDX.PA' });
    const bench = run.methodology.benchmark;
    assert.equal(bench.status, 'calculated');
    assert.equal(run.benchmark_name, 'IDX.PA');
    assert.ok(Number.isFinite(bench.statistics.beta) && bench.statistics.beta > 0, 'bêta positif sur un marché commun');
    assert.ok(bench.statistics.correlation > 0 && bench.statistics.correlation <= 1);
    assert.ok(Number.isFinite(bench.statistics.trackingError) && bench.statistics.trackingError > 0);
    const portfolioTotal = run.curve.at(-1) / run.curve[0] - 1;
    assert.ok(Math.abs(run.vs_benchmark - (portfolioTotal * 100 - bench.benchmark_total_return_pct)) < 0.05);

    assert.equal(historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, benchmarkTicker: 'USD.PA' }).methodology.benchmark.status, 'incompatible_currencies');
    const gap = historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, benchmarkTicker: 'TROU.PA' }).methodology.benchmark;
    assert.equal(gap.status, 'insufficient_data');
    assert.ok(gap.missing_dates > 0, 'séances manquantes de la référence signalées, jamais comblées');
    assert.equal(historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, benchmarkTicker: "x'; DROP" }).methodology.benchmark.status, 'invalid_ticker');
    assert.equal(historicalBacktest(h.db, allocations, { now: AS_OF, years: 2, benchmarkTicker: 'INCONNU.PA' }).vs_benchmark, null);
  } finally { h.close(); }
});

test('Étude Alpha158 : 157 facteurs, étiquette sans anticipation, p-valeurs bornées, FDR booléen, sources de démonstration exclues', () => {
  const h = makeDb();
  try {
    const days = businessDays(320);
    const tickers = Array.from({ length: 34 }, (_, i) => `T${String(i).padStart(2, '0')}.PA`);
    importMarketData(h.db, { companies: [...tickers.map((t) => company(t)), company('DEMO.PA')], quotes: series(tickers, days, 11, { withProof: false }) }, { now: AS_OF });
    h.db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES ('q_demo','DEMO.PA','2026-11-30',1,1,1,1,1,'seed:demo','x','x')").run();
    const study = runAlpha158Study(h.db, { years: 1, horizon: 5, minBars: 200 });
    assert.equal(study.factors.length, 157);
    assert.equal(study.universe.tickers, 34, 'source seed:/démo exclue');
    assert.ok(study.universe.sample_dates > 20);
    for (const f of study.factors) {
      assert.equal(typeof f.fdr_10pct, 'boolean');
      if (f.p_value !== null) assert.ok(f.p_value >= 0 && f.p_value <= 1, f.factor);
      if (f.rank_ic_mean !== null) assert.ok(Math.abs(f.rank_ic_mean) <= 1);
    }
    assert.match(study.protocol.label, /close\[t\+1\+5\] \/ close\[t\+1\]/);
    const md = studyMarkdown(study);
    assert.match(md, /Étude Alpha158/);
    assert.match(md, /biais du survivant/);
  } finally { h.close(); }
});
