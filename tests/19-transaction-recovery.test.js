import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { resolveForecast } from '../src/engine/learning.js';
import { extractBlock } from '../src/vault/vaultClient.js';

async function context(tmp, extra = {}) {
  return createAppContext({
    startScheduler: false, skipBootstrapSync: true, skipRecovery: true, silentLogs: true, backoffMs: [1, 1, 1],
    configOverrides: { dbPath: path.join(tmp, 'test.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups') },
    ...extra,
  });
}

test('Pipeline : une erreur de recommandation annule aussi la prévision et laisse la base utilisable', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-transaction-pipeline-'));
  const ctx = await context(tmp);
  try {
    const before = ctx.db.prepare('SELECT COUNT(*) AS n FROM forecasts').get().n;
    ctx.db.exec(`CREATE TRIGGER fail_recommendation BEFORE INSERT ON recommendations
      BEGIN SELECT RAISE(ABORT, 'fixture: écriture refusée'); END;`);
    await assert.rejects(ctx.pipeline.runForCompany('AIR.PA'), /écriture refusée/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM forecasts').get().n, before);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM recommendations WHERE source LIKE '%derived-forecast%'").get().n, 0);
    ctx.db.exec('DROP TRIGGER fail_recommendation');
    assert.ok((await ctx.pipeline.runForCompany('AIR.PA')).forecast.id);
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Résolution : rollback intégral en cas d’erreur, puis file persistante et replay idempotent après indisponibilité', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-transaction-learning-'));
  const ctx = await context(tmp);
  try {
    const run = await ctx.pipeline.runForCompany('AIR.PA');
    ctx.db.prepare("UPDATE forecasts SET issued_at='2026-08-01T10:00:00Z', target_date='2026-11-30', source='fixture:prévision', sources_json='[]' WHERE id=?").run(run.forecast.id);
    const price = run.forecast.p50 * 0.5;
    const proof = { resolvedAt: '2026-12-01T20:00:00Z', quoteDate: '2026-11-30', quoteSource: 'fixture:cours',
      quoteVerifiedAt: '2026-11-30T19:00:00Z', quoteVerification: 'Clôture de fixture' };
    ctx.db.exec(`CREATE TRIGGER fail_lesson BEFORE INSERT ON lessons
      BEGIN SELECT RAISE(ABORT, 'fixture: leçon refusée'); END;`);
    await assert.rejects(resolveForecast(ctx.db, ctx.vault, run.forecast.id, price, proof), /leçon refusée/);
    assert.equal(ctx.db.prepare('SELECT status FROM forecasts WHERE id=?').get(run.forecast.id).status, 'open');
    assert.equal(ctx.db.prepare('SELECT status FROM recommendations WHERE forecast_id=?').get(run.forecast.id).status, 'en_cours');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE trigger_forecast=?').get(run.forecast.id).n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM vault_queue').get().n, 0);
    ctx.db.exec('DROP TRIGGER fail_lesson');

    ctx.vault.simulateUnavailable = true;
    const out = await resolveForecast(ctx.db, ctx.vault, run.forecast.id, price, proof);
    assert.equal(out.outcome_verified, true); assert.equal(out.vault_queued, true);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM vault_queue WHERE note_id=?').get(out.lesson.id).n, 1);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE trigger_forecast=?').get(run.forecast.id).n, 1);
    ctx.vault.simulateUnavailable = false;
    const retry = await resolveForecast(ctx.db, ctx.vault, run.forecast.id, price, proof);
    assert.equal(retry.already_resolved, true); assert.equal(retry.vault_queued, false);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM vault_queue').get().n, 0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE trigger_forecast=?').get(run.forecast.id).n, 1);
    assert.ok(fs.readdirSync(path.join(tmp, 'vault', '11_Apprentissage')).some((f) => f.includes('LESSON--')));
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Replay vault : une version plus récente mise en file pendant l’écriture précédente ne disparaît pas', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-replay-version-'));
  const ctx = await context(tmp);
  try {
    const old = { id: 'note_concurrente', type: 'news', filename: 'version.md', autoBody: '# Version ancienne' };
    const updated = { ...old, autoBody: '# Version récente' };
    ctx.vault.enqueueWrite(old);
    const upsert = ctx.vault.upsertNote.bind(ctx.vault);
    let inserted = false;
    ctx.vault.upsertNote = async (note, options) => {
      if (!inserted && note.id === old.id) { inserted = true; ctx.vault.enqueueWrite(updated); }
      return upsert(note, options);
    };
    const first = await ctx.vault.replayQueue();
    assert.deepEqual(first, { replayed: 0, remaining: 1 });
    assert.equal(JSON.parse(ctx.db.prepare('SELECT payload_json FROM vault_queue WHERE note_id=?').get(old.id).payload_json).autoBody, updated.autoBody);
    const second = await ctx.vault.replayQueue();
    assert.deepEqual(second, { replayed: 1, remaining: 0 });
    const text = fs.readFileSync(path.join(tmp, 'vault', '09_Actualites', 'version.md'), 'utf8');
    assert.match(text, /Version récente/);
    assert.equal(extractBlock(text, '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), '\n');
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Timeout scheduler : pas de nouvelle tentative tant que le handler précédent tourne encore', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-timeout-job-'));
  const specs = [{ name: 'healthcheck', schedule: { everyMs: 1000 }, timeoutMs: 25, window: 'test', retries: 3 }];
  const ctx = await context(tmp, { schedulerSpecs: specs });
  try {
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    let calls = 0;
    const first = await ctx.scheduler.runJob('healthcheck', { customHandler: async () => { calls++; await gate; return { rows: 1 }; } });
    assert.equal(first.status, 'failed'); assert.match(first.error, /verrou conservé/);
    assert.equal(calls, 1, 'aucune nouvelle tentative pendant le handler expiré');
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM job_locks WHERE job='healthcheck'").get().n, 1);
    assert.equal((await ctx.scheduler.runJob('healthcheck', { customHandler: async () => { calls++; return { rows: 1 }; } })).reason, 'lock_held');
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM job_locks WHERE job='healthcheck'").get().n, 0);
    assert.equal((await ctx.scheduler.runJob('healthcheck', { customHandler: async () => { calls++; return { rows: 1 }; } })).status, 'ok');
    assert.equal(calls, 2);
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
