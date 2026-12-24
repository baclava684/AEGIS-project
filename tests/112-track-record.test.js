import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTrackRecord, registryFingerprint, summarizeCounts, wilsonInterval } from '../src/engine/trackRecord.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { WALK_FORWARD_VERSION } from '../src/engine/walkForward.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

test('Wilson : valeurs de référence et bornes', () => {
  assert.equal(wilsonInterval(0, 0), null);
  const [lo, hi] = wilsonInterval(80, 100);
  assert.ok(Math.abs(lo - 0.7111) < 1e-3 && Math.abs(hi - 0.8666) < 1e-3, `${lo} ${hi}`);
  assert.deepEqual(wilsonInterval(0, 10).map((v) => v >= 0), [true, true]);
  assert.ok(wilsonInterval(10, 10)[1] <= 1);
  assert.throws(() => wilsonInterval(11, 10), RangeError);
});

test('Agrégats : verdict de fourchette, règle constante, exactitude équilibrée', () => {
  assert.deepEqual(summarizeCounts({ n: 0 }), { n: 0, band: null, direction: null });
  // Toujours baissier sur un échantillon à 60 % de baisses : taux 60 %, mais exactitude équilibrée 50 %.
  const s = summarizeCounts({ n: 1000, inBand: 870, below: 70, above: 60, directional: 1000, hits: 600, up: 400, calledUp: 0, upHits: 0, downHits: 600 });
  assert.equal(s.band.verdict, 'trop_large');
  assert.equal(s.direction.hit_rate, 0.6);
  assert.equal(s.direction.best_constant_rule, 0.6);
  assert.equal(s.direction.best_constant_rule_label, 'toujours_baissier');
  assert.equal(s.direction.balanced_accuracy, 0.5, 'un appel constant ne bat jamais le hasard');
  assert.equal(summarizeCounts({ n: 100, inBand: 80, below: 10, above: 10, directional: 0, hits: 0, up: 0, calledUp: 0, upHits: 0, downHits: 0 }).band.verdict, 'conforme');
  assert.equal(summarizeCounts({ n: 1000, inBand: 700, below: 150, above: 150, directional: 0, hits: 0, up: 0, calledUp: 0, upHits: 0, downHits: 0 }).band.verdict, 'trop_etroite');
});

test('Empreinte : déterministe, indépendante de l’ordre de lecture, sensible à toute réécriture', () => {
  const rows = [
    { id: 'f2', ticker: 'MC.PA', horizon: '3M', issued_at: '2026-02-01T17:45:00Z', target_date: '2026-05-01', reference_price: 500, p10: 450, p50: 498, p90: 550 },
    { id: 'f1', ticker: 'AIR.PA', horizon: '1M', issued_at: '2026-01-01T17:45:00Z', target_date: '2026-01-31', reference_price: 150, p10: 140, p50: 149, p90: 160 },
  ];
  const a = registryFingerprint(rows);
  assert.equal(a.count, 2);
  assert.match(a.head, /^[0-9a-f]{64}$/);
  assert.equal(registryFingerprint([]).head, 'fc79ca88ee8932c3d68fe7cadf60709eb2915adf9f4e92fab88a4bc177134bcb', 'the first link of the published chain never changes');
  assert.equal(registryFingerprint([...rows].reverse()).head, a.head);
  assert.notEqual(registryFingerprint([{ ...rows[0], p50: 499 }, rows[1]]).head, a.head, 'P50 réécrit → empreinte différente');
  assert.notEqual(registryFingerprint([rows[1]]).head, a.head, 'prévision supprimée → empreinte différente');
});

function seedForecast(db, values) {
  const base = {
    id: 'f', ticker: 'AIR.PA', horizon: '1M', issued_at: '2026-11-02T17:45:00.000Z', target_date: '2026-12-02', reference_price: 100, p10: 90, p50: 99, p90: 110,
    expected_return_pct: -1, confidence: 0.55, status: 'open', source: 'pipeline:test', sources_json: '[]', resolved_at: null, outcome_price: null,
    outcome_quote_date: null, outcome_quote_source: null, outcome_quote_verified_at: null, outcome_quote_verification: null,
  };
  const r = { ...base, ...values };
  db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence,
    scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, status, resolved_at, outcome_price,
    outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification, source, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', '[]', '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', 'x')`).run(
    r.id, r.ticker, r.issued_at, r.horizon, r.target_date, r.reference_price, r.p10, r.p50, r.p90, r.expected_return_pct, r.confidence,
    r.sources_json, r.status, r.resolved_at, r.outcome_price, r.outcome_quote_date, r.outcome_quote_source, r.outcome_quote_verified_at,
    r.outcome_quote_verification, r.source);
}

test('Registre : seules les échéances attestées comptent ; démonstration exclue ; rejeu séparé', () => {
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c1', 'AIR.PA', 'Airbus', 'T', 'FR', 'EUR', 1, 'fixture:test', 'x', 'x')").run();
    const attested = { status: 'resolved', resolved_at: '2026-12-02T18:45:00.000Z', outcome_quote_date: '2026-12-02', outcome_quote_source: 'live:quotes_primary',
      outcome_quote_verified_at: '2026-12-02T18:00:00.000Z', outcome_quote_verification: 'Relevé test après clôture.' };
    seedForecast(db, { id: 'f_in', outcome_price: 95, ...attested });
    seedForecast(db, { id: 'f_out', p50: 101, outcome_price: 120, ...attested });
    seedForecast(db, { id: 'f_unverified', outcome_price: 95, status: 'resolved', resolved_at: '2026-12-02T18:45:00.000Z' });
    seedForecast(db, { id: 'f_open' });
    seedForecast(db, { id: 'f_demo', source: 'seed:demo', outcome_price: 95, ...attested });
    db.prepare(`INSERT INTO model_replay_forecasts (id, run_id, model_version, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, confidence,
      outcome_price, outcome_date, resolved_at, direction_correct, in_band, created) VALUES ('r1', 'run', ?, 'AIR.PA', '3M', '2020-01-01', '2020-04-01', 100, 90, 99, 110, 0.5, 105, '2020-04-01', '2020-04-01', 0, 1, 'x')`)
      .run(WALK_FORWARD_VERSION);

    const record = buildTrackRecord(db, { now: new Date('2026-12-21T00:00:00Z') });
    assert.equal(record.live.published, 4, 'démonstration exclue du registre publié');
    assert.equal(record.live.excluded_untrusted, 1);
    assert.equal(record.live.open, 1);
    assert.equal(record.live.resolved, 3);
    assert.equal(record.live.resolved_verified, 2);
    assert.equal(record.live.resolved_unverified, 1);
    const oneMonth = record.live.by_horizon['1M'];
    assert.equal(oneMonth.n, 2);
    assert.equal(oneMonth.band.coverage, 0.5);
    assert.equal(oneMonth.direction.hit_rate, 1, 'f_in : appel baissier juste ; f_out : appel haussier juste');
    assert.equal(record.live.by_horizon['3M'].n, 0);
    assert.deepEqual(record.live.recent.map((r) => [r.id, r.side]), [['f_out', 'above'], ['f_in', 'inside']]);
    assert.equal(record.live.fingerprint.count, 4);
    assert.equal(record.replay.by_horizon['3M'].n, 1, 'rejeu compté à part');
    assert.equal(record.directional_call.validated, false);
  } finally { closeDatabase(db); }
});

test('API : /api/v1/track-record public, export CSV, paramètres stricts, page /registre servie', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-registry-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/v1/track-record`);
    assert.equal(res.status, 200, 'lecture publique sans clé');
    const body = await res.json();
    assert.equal(body.version, 'aegis-track-record-2.0.0');
    assert.ok(body.live && body.replay && body.directional_call);
    const csv = await fetch(`${base}/api/v1/track-record?format=csv`);
    assert.match(csv.headers.get('content-type'), /^text\/csv/);
    assert.equal((await fetch(`${base}/api/v1/track-record?limit=5`)).status, 400);
    assert.equal((await fetch(`${base}/api/v1/track-record?format=pdf`)).status, 400);
    const page = await fetch(`${base}/registre`);
    assert.equal(page.status, 200);
    assert.match(await (await fetch(`${base}/sitemap.xml`)).text(), /\/registre</);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  }
});
