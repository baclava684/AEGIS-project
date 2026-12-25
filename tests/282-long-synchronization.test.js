import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { messagesFor } from '../src/web/i18n.js';

/** A first synchronization of thousands of notes takes more than the minute of the job. It went on, but the page said "Synchronization failed". */
async function start(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-long-sync-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, backoffMs: [5, 5, 5], configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups') } });
  t.after(async () => { await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  ctx.scheduler.specs = ctx.scheduler.specs.map((spec) => (spec.name === 'vault_sync' ? { ...spec, timeoutMs: 100 } : spec));
  const sync = ctx.vault.syncAllFromDb.bind(ctx.vault); let open; const gate = new Promise((resolve) => { open = resolve; });
  ctx.vault.syncAllFromDb = async (db) => { const problem = await gate; if (problem) throw problem; return sync(db); };
  const settled = async (seen) => { for (let i = 0; i < 400 && !seen(); i += 1) await new Promise((resolve) => { setTimeout(resolve, 10); }); assert.ok(seen()); };
  const free = () => !ctx.db.prepare("SELECT 1 FROM job_locks WHERE job = 'vault_sync'").get();
  return { ctx, service: ctx.vaultSync, open, settled, free };
}

test('A synchronization over its time is said to be in progress, and its end is seen', async (t) => {
  const { service, open, settled, free } = await start(t);
  const answer = await service.syncNow({ git: false });
  assert.deepEqual([answer.sync?.status ?? answer.status, answer.sync?.error ?? answer.error ?? null], ['running', null]);
  assert.equal(service.lastError, null); assert.equal(free(), false, 'nobody else may write meanwhile');
  open(); await settled(free);
  assert.ok(service.lastFullSync.written > 0); assert.equal(service.lastError, null);
});

test('It can still fail after the answer: the state says so', async (t) => {
  const { service, open, settled, free } = await start(t);
  await service.syncNow({ git: false }); open(new Error('drive full')); await settled(free);
  assert.match(service.lastError, /Synchronization failed: drive full/);
});

test('A synchronization that fails within its time is a failure, as before', async (t) => {
  const { service, open } = await start(t); open(new Error('drive full'));
  const answer = await service.syncNow({ git: false }); assert.equal(answer.sync?.status ?? answer.status, 'failed'); assert.match(service.lastError, /Synchronization failed/);
});

test('The page has its words in both languages', () => {
  for (const locale of ['fr-FR', 'en']) for (const key of ['obsidian.syncStatus.running', 'obsidian.syncGoesOn']) assert.ok(messagesFor(locale)[key], `${locale} ${key}`);
});
