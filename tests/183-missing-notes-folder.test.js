import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { commandCenter } from '../src/routes/command.js';
import { buildHealthPayload } from '../src/routes/system.js';

const NOTE = { id: 'journal_test', type: 'journal', folder: '00_Inbox', filename: 'My note.md', autoBody: 'First text.' };
const TEXT = 'My own analysis: do not lose this.';
function home() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-folder-')); return { dir, vault: path.join(dir, 'drive', 'vault'), away: path.join(dir, 'away') }; }
const start = (h, extra = {}) => createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true,
  configOverrides: { dbPath: path.join(h.dir, 'aegis.db'), vaultPath: h.vault, vaultBackupDir: path.join(h.dir, 'backups'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true, vaultAutoRelocate: false, ...extra } });
/** The whole drive goes away, or comes back. */
const unplug = (h) => fs.renameSync(path.dirname(h.vault), h.away); const plug = (h) => fs.renameSync(h.away, path.dirname(h.vault));
const file = (h) => path.join(h.vault, '00_Inbox', 'My note.md');
const addText = (h) => fs.writeFileSync(file(h), fs.readFileSync(file(h), 'utf8').replace('<!-- HUMAN:START -->', `<!-- HUMAN:START -->\n${TEXT}`));
const missingAlert = (ctx) => commandCenter(ctx).alerts.filter((a) => a.code === 'vault_missing').length;
const queued = (ctx) => ctx.db.prepare("SELECT COUNT(*) AS n FROM vault_queue WHERE note_id = 'journal_test'").get().n;

test('Folder gone while AEGIS runs: nothing is made in its place, the notes wait, then join the text of the user', async () => {
  const h = home(); const ctx = await start(h);
  await ctx.vault.upsertNote(NOTE); addText(h); assert.deepEqual([missingAlert(ctx), ctx.vault.getStatus().missing], [0, false]);
  unplug(h);
  assert.equal((await ctx.vault.upsertNote({ ...NOTE, autoBody: 'Second text.' })).queued, true);
  await assert.rejects(ctx.vault.syncAllFromDb(ctx.db), { code: 'VAULT_UNAVAILABLE' });
  assert.equal(fs.existsSync(path.dirname(h.vault)), false, 'no folder made');
  assert.deepEqual([missingAlert(ctx), buildHealthPayload(ctx).status, queued(ctx)], [1, 'degraded', 1]);
  await assert.rejects(ctx.pipeline.runForCompany('MC.PA'), { code: 'VAULT_UNAVAILABLE' }, 'an analysis reads the notes first: no forecast without them');
  plug(h);
  await ctx.vault.replayQueue();
  const note = fs.readFileSync(file(h), 'utf8'); assert.ok(note.includes('Second text.') && note.includes(TEXT));
  assert.deepEqual([missingAlert(ctx), queued(ctx)], [0, 0]);
  ctx.close(); fs.rmSync(h.dir, { recursive: true });
});

test('Folder missing at start-up: AEGIS starts, says it, and goes on when the folder is back', async () => {
  const h = home(); const first = await start(h); await first.vault.upsertNote(NOTE); addText(h); first.close();
  unplug(h);
  const second = await start(h);
  assert.deepEqual([fs.existsSync(path.dirname(h.vault)), missingAlert(second), buildHealthPayload(second).status], [false, 1, 'degraded']);
  plug(h); await second.vault.syncAllFromDb(second.db);
  assert.ok(fs.readFileSync(file(h), 'utf8').includes(TEXT)); assert.equal(missingAlert(second), 0);
  second.close(); fs.rmSync(h.dir, { recursive: true });
});

test('Folder chosen in Settings and missing at start-up: no other folder takes its place', async () => {
  const h = home(); const chosen = path.join(h.dir, 'chosen', 'vault'); const first = await start(h);
  await first.vaultSync.apply({ vault_path: chosen, vault_mode: 'filesystem' }, { actor: 'test' }); assert.equal(first.vault.vaultPath, chosen); first.close();
  fs.renameSync(path.dirname(chosen), h.away); fs.rmSync(path.dirname(h.vault), { recursive: true, force: true });
  const second = await start(h);
  assert.deepEqual([second.vault.vaultPath, second.vault.getStatus().missing], [chosen, true]);
  assert.deepEqual([fs.existsSync(path.dirname(chosen)), fs.existsSync(path.dirname(h.vault))], [false, false]);
  // The way out, when the folder will not come back: choose it again. The page says that it will be made.
  await second.vaultSync.apply({ vault_path: chosen, vault_mode: 'filesystem' }, { actor: 'test' });
  assert.deepEqual([fs.existsSync(path.join(chosen, '00_Inbox')), second.vault.getStatus().missing], [true, false]);
  second.close(); fs.rmSync(h.dir, { recursive: true });
});

test('An unplugged drive can leave an empty folder: it is missing too, and stays empty', async () => {
  const h = home(); const ctx = await start(h); await ctx.vault.upsertNote(NOTE);
  unplug(h); fs.mkdirSync(h.vault, { recursive: true });
  assert.equal(ctx.vault.getStatus().missing, true);
  assert.equal((await ctx.vault.upsertNote({ ...NOTE, autoBody: 'Second text.' })).queued, true); assert.deepEqual(fs.readdirSync(h.vault), []);
  ctx.close(); fs.rmSync(h.dir, { recursive: true });
});

test('The database is backed up without the notes folder, and the job does not start again', async () => {
  const h = home(); const ctx = await start(h); unplug(h);
  const run = await ctx.scheduler.runJob('vault_backup');
  assert.deepEqual([run.status, run.details.vault, run.details.database.restore_test.restore_tested], ['degraded', { created: false, skipped: 'folder_missing' }, true]);
  assert.equal(fs.readdirSync(path.join(h.dir, 'backups', 'sqlite')).length, 1);
  ctx.close(); fs.rmSync(h.dir, { recursive: true });
});
