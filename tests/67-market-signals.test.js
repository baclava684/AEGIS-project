import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { signalsForSeries, computeMarketSignals } from '../src/engine/marketSignals.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

const NOW = '2026-12-15T00:00:00Z';
const day = (i) => new Date(Date.parse('2026-12-04T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10);

/** Série la plus récente d'abord : i = 0 est la dernière observation. */
function series(n, closeAt, { open = null, volumeAt = () => 1000 } = {}) {
  return Array.from({ length: n }, (_, i) => ({ date: day(i), close: closeAt(i), open: i === 0 ? open : null, volume: volumeAt(i), source: 'live:q' }));
}

test('Signaux : 52 semaines, gap, volume relatif et volatilité calculés exactement', () => {
  const s = signalsForSeries(series(300, (i) => (i === 0 ? 130 : 100 + (i % 10)), { open: 120, volumeAt: (i) => (i === 0 ? 4000 : 1000) }), '2026-12-04');
  assert.ok(s.high_52w);
  assert.equal(s.high_52w.previous_high, 109);
  assert.ok(Math.abs(s.high_52w.beyond_pct - (130 / 109 - 1) * 100) < 1e-9);
  assert.equal(s.low_52w, null);
  assert.ok(Math.abs(s.gap.gap_pct - (120 / 101 - 1) * 100) < 1e-9, 'ouverture vs clôture précédente');
  assert.equal(s.relative_volume.ratio, 4);
  assert.ok(s.volatility_change.ratio > 0);
  // Historique trop court : pas de conclusion 52 semaines ni de volatilité, raisons explicites.
  const short = signalsForSeries(series(50, () => 10), '2026-12-04');
  assert.equal(short.high_52w, null);
  assert.ok(short.reasons.includes('history_below_200_for_52w') && short.reasons.includes('history_below_81_for_volatility'));
  // Observation ancienne : rien n'est calculé.
  assert.deepEqual(signalsForSeries(series(300, () => 10), '2026-12-20').reasons, ['stale_observation']);
  // Volume manquant dans la fenêtre : pas de ratio.
  assert.equal(signalsForSeries(series(300, () => 10, { volumeAt: (i) => (i === 5 ? null : 1000) }), '2026-12-04').relative_volume, null);
});

test('Signaux : base SQLite, démonstration exclue, classement par dépassement relatif, API stricte', async (t) => {
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    const co = db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'T', 'FR', 'EUR', 1, 'fixture', ?, ?)");
    co.run('a', 'AAA', 'A', NOW, NOW); co.run('b', 'BBB', 'B', NOW, NOW); co.run('d', 'DDD', 'D', NOW, NOW);
    const q = db.prepare('INSERT INTO quotes_daily (id, ticker, date, open, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (let i = 0; i < 260; i += 1) {
      q.run(`a${i}`, 'AAA', day(i), null, i === 0 ? 105 : 100, 1000, 'live:q', NOW, NOW); // +5 %
      q.run(`b${i}`, 'BBB', day(i), null, i === 0 ? 1100 : 1000, 1000, 'live:q', NOW, NOW); // +10 %, prix plus élevé
      q.run(`d${i}`, 'DDD', day(i), null, i === 0 ? 999 : 1, 1000, 'seed:demo', NOW, NOW);
    }
    const out = computeMarketSignals(db, { date: '2026-12-04' });
    assert.deepEqual(out.new_52w_highs.map((r) => r.ticker), ['BBB', 'AAA'], 'classement par dépassement relatif, pas par prix');
    assert.equal(out.coverage.stale_or_missing, 1, 'DDD (démonstration) sans observation éligible');
    assert.throws(() => computeMarketSignals(db, { date: '2026-02-30' }), (e) => e.statusCode === 400);
  } finally { closeDatabase(db); }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-signals-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const ok = await (await fetch(`${base}/api/v1/movers/signals`)).json();
  assert.deepEqual(ok.new_52w_highs, [], 'base de démonstration : aucun signal présenté comme réel');
  for (const url of ['/api/v1/movers/signals?date=2099-01-01', '/api/v1/movers/signals?country=fr', '/api/v1/movers/signals?x=1', '/api/v1/movers/signals?limit=0']) {
    assert.equal((await fetch(base + url)).status, 400, url);
  }
});
