import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { summarizeDataQuality } from '../src/engine/dataQuality.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

const NOW = '2026-12-15T00:00:00Z';

test('Qualité des données : éligibles, démonstration, non vérifiées et vides comptées séparément', () => {
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c', 'AAA', 'A', 'T', 'FR', 'EUR', 1, 'fixture', ?, ?)").run(NOW, NOW);
    const q = db.prepare('INSERT INTO quotes_daily (id, ticker, date, close, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)');
    q.run('1', 'AAA', '2026-12-01', 10, 'live:quotes_primary', NOW, NOW);
    q.run('2', 'AAA', '2026-12-02', 10, 'live:quotes_primary', NOW, NOW);
    q.run('3', 'AAA', '2026-12-03', 10, 'seed:demo', NOW, NOW);
    q.run('4', 'AAA', '2026-12-04', 10, 'unverified:legacy', NOW, NOW);
    q.run('5', 'AAA', '2026-12-05', 10, ' ', NOW, NOW);
    const out = summarizeDataQuality(db);
    const quotes = out.datasets.find((d) => d.id === 'quotes');
    assert.equal(quotes.total, 5);
    assert.equal(quotes.eligible, 2);
    assert.deepEqual(quotes.excluded, { demo: 1, unverified: 1, blank_or_other: 1 });
    assert.equal(quotes.latest_eligible_date, '2026-12-02', 'date des seules lignes éligibles');
    assert.equal(quotes.top_sources[0].source, 'live:quotes_primary');
    assert.equal(quotes.top_sources[0].eligible, true);
    assert.ok(out.datasets.find((d) => d.id === 'insider').total === 0);
    assert.ok(out.notes.some((n) => n.includes('pas « certifié »')));
  } finally { closeDatabase(db); }
});

test('API /api/v1/data/quality : lecture publique de comptes, paramètres refusés, page servie', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-dq-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const res = await fetch(`${base}/api/v1/data/quality`);
  assert.equal(res.status, 200);
  const body = await res.json();
  const quotes = body.datasets.find((d) => d.id === 'quotes');
  assert.ok(quotes.total > 0 && quotes.excluded.demo === quotes.total, 'base de démonstration : tout exclu');
  assert.equal(body.sources.mode, 'local');
  assert.ok(!JSON.stringify(body).includes('reporting_owner'), 'aucune donnée nominative');
  assert.equal((await fetch(`${base}/api/v1/data/quality?x=1`)).status, 400);
  assert.equal((await fetch(`${base}/donnees`)).status, 200);
});
