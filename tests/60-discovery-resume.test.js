import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { DiscoveryEngine } from '../src/engine/discovery/engine.js';
import { resumeConfig, resumeBars } from './helpers/discovery-resume-config.js';

const CHILD = fileURLToPath(new URL('./helpers/discovery-resume-child.js', import.meta.url));

function snapshot(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT id, candidate_hash, stage, status, metrics_json, started_at, ended_at FROM experiments ORDER BY candidate_hash, stage').all();
  } finally { db.close(); }
}

function countCompleted(dbPath) {
  if (!fs.existsSync(dbPath)) return 0;
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try { return db.prepare("SELECT COUNT(*) AS n FROM experiments WHERE status = 'completed'").get().n; } finally { db.close(); }
  } catch { return 0; } // Base en cours de création ou verrouillée : réessayer.
}

async function runToEnd(dbPath, artifactsDir) {
  const engine = new DiscoveryEngine({ dbPath, config: resumeConfig(artifactsDir) });
  try { return (await engine.run({ bars: resumeBars(), dataset: { source: 'test-resume' } })).summary; } finally { engine.close(); }
}

test('P4-11 : un run tué par SIGKILL en pleine recherche reprend sans réévaluer ni dupliquer, avec le même résultat qu’un run ininterrompu', { timeout: 240_000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-resume-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const refDb = path.join(tmp, 'reference.sqlite');
  const cutDb = path.join(tmp, 'interrupted.sqlite');

  const reference = await runToEnd(refDb, path.join(tmp, 'ref-artifacts'));
  const refRows = snapshot(refDb);
  assert.ok(reference.experiments_total >= 10, `assez d'expériences pour interrompre (${reference.experiments_total})`);

  // Run interrompu : tué dès que quelques expériences sont terminées, bien avant la fin.
  const threshold = 3;
  const child = spawn(process.execPath, [CHILD, cutDb, path.join(tmp, 'cut-artifacts')], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d; });
  const exit = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  const deadline = Date.now() + 120_000;
  while (countCompleted(cutDb) < threshold && Date.now() < deadline && child.exitCode === null) {
    await new Promise((r) => setTimeout(r, 25));
  }
  child.kill('SIGKILL');
  const { signal } = await exit;
  assert.equal(signal, 'SIGKILL', 'le processus a bien été tué');
  assert.equal(stdout, '', 'le run interrompu n’a pas terminé');
  const before = snapshot(cutDb);
  const doneBefore = before.filter((r) => r.status === 'completed');
  assert.ok(doneBefore.length >= threshold && before.length < refRows.length, `interruption en cours de run (${before.length}/${refRows.length})`);
  const db = new DatabaseSync(cutDb, { readOnly: true });
  assert.equal(db.prepare('SELECT status FROM runs').get().status, 'running', 'run laissé « running » par le crash');
  db.close();

  // Reprise sur la même base.
  const resumed = await runToEnd(cutDb, path.join(tmp, 'cut-artifacts'));
  const after = snapshot(cutDb);
  // 1. Aucune duplication : une seule expérience par (candidat, étape).
  const keys = after.map((r) => `${r.candidate_hash}|${r.stage}`);
  assert.equal(new Set(keys).size, keys.length, 'aucune expérience dupliquée');
  // 2. Les expériences terminées avant le crash sont réutilisées telles quelles (même id, mêmes métriques).
  const byId = new Map(after.map((r) => [r.id, r]));
  for (const row of doneBefore) {
    assert.ok(byId.has(row.id), `expérience ${row.id} conservée`);
    assert.equal(byId.get(row.id).metrics_json, row.metrics_json, 'métriques inchangées');
    // Lancement inchangé : l'évaluation n'a pas été relancée. La fin peut bouger seulement avec une
    // transition de statut légitime (élagage d'échelon : completed → pruned, comme dans le run de référence).
    const now = byId.get(row.id);
    assert.equal(now.started_at, row.started_at, `non relancée (${row.stage})`);
    if (now.status === row.status) assert.equal(now.ended_at, row.ended_at, `fin inchangée (${row.stage})`);
    else assert.ok(['pruned', 'validated', 'rejected'].includes(now.status), `transition ${row.status} → ${now.status}`);
  }
  // Une expérience lancée mais non terminée au moment du crash est terminée par la reprise.
  for (const row of before.filter((r) => r.status !== 'completed')) {
    assert.notEqual(byId.get(row.id)?.status, 'running', `expérience ${row.id} reprise jusqu’au bout`);
  }
  // 3. Résultat identique au run ininterrompu (déterminisme : mêmes candidats, statuts et métriques).
  const strip = (rows) => rows.map((r) => ({ key: `${r.candidate_hash}|${r.stage}`, status: r.status, metrics: r.metrics_json }));
  assert.deepEqual(strip(after), strip(refRows));
  assert.equal(resumed.independently_validated, reference.independently_validated);
  assert.equal(resumed.experiments_total, reference.experiments_total);
  assert.equal(resumed.run.status, reference.run.status);
});
