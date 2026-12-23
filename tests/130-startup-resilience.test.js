// Démarrage : un vault verrouillé, abîmé ou long à synchroniser ne doit jamais rendre l'application inutilisable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createAppContext, runBootstrap } from '../src/app.js';
import { createHttpServer, shutdownServer, startDeferredBootstrap } from '../src/server.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-demarrage-'));
const note = (id, filename, autoBody = `# ${id}`) => ({ id, type: 'company', ticker: null, filename, autoBody });
const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

async function context(dir) {
  const ctx = await createAppContext({
    startScheduler: false, skipBootstrapSync: true, silentLogs: true,
    configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backup'), enableLlm: false, enableLiveFetch: false, enableScheduler: false },
  });
  seedDatabase(ctx.db);
  return ctx;
}

test('Note abîmée ou dupliquée : laissée telle quelle et signalée, les autres sont synchronisées', async () => {
  const dir = temp(); const ctx = await context(dir);
  try {
    assert.equal((await runBootstrap(ctx)).vaultProblem, null);
    const [broken, copied, healthy] = ctx.db.prepare('SELECT ticker FROM companies ORDER BY ticker LIMIT 3').all().map((r) => r.ticker);
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'vault', 'vault_index.json'), 'utf8')).entries;
    const fileOf = (ticker) => path.join(dir, 'vault', Object.values(index).find((e) => e.type === 'company' && e.ticker === ticker).path);
    const damaged = fs.readFileSync(fileOf(broken), 'utf8').replace('<!-- HUMAN:START -->', '');
    fs.writeFileSync(fileOf(broken), damaged);
    const copy = fileOf(copied).replace(/\.md$/, ' copie.md');
    fs.copyFileSync(fileOf(copied), copy);
    ctx.db.prepare("UPDATE companies SET name = name || ' (renommée)'").run();

    const res = await ctx.vault.syncAllFromDb(ctx.db);
    assert.deepEqual(res.errors.map((e) => e.code).sort(), ['VAULT_DUPLICATE_ID', 'VAULT_HUMAN_BLOCK_INVALID']);
    assert.equal(fs.readFileSync(fileOf(broken), 'utf8'), damaged, 'aucun octet de la note abîmée n’est modifié');
    assert.match(fs.readFileSync(fileOf(healthy), 'utf8'), /renommée/, 'les autres notes sont à jour');
    assert.doesNotMatch(fs.readFileSync(copy, 'utf8'), /renommée/);

    assert.equal((await runBootstrap(ctx)).vaultProblem, null, 'le démarrage aboutit malgré ces deux notes');
    const job = await ctx.scheduler.runJob('vault_sync');
    assert.equal(job.status, 'degraded');
    assert.equal(job.details.notes_refused.length, 2, 'la tâche dit quelles notes corriger');
    assert.deepEqual(ctx.vaultSync.status().notes_refused.map((n) => n.code).sort(), ['VAULT_DUPLICATE_ID', 'VAULT_HUMAN_BLOCK_INVALID']);
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Verrou laissé par un arrêt brutal : l’application démarre, accepte la connexion et le signale', async () => {
  const dir = temp(); const ctx = await context(dir);
  const lock = path.join(dir, 'vault', '.vault.lock');
  const server = createHttpServer(ctx);
  try {
    await runBootstrap(ctx);
    // PID vivant et bail récent : le verrou ne peut pas encore être repris.
    fs.writeFileSync(lock, `${process.pid}:${Date.now()}:abcdef`);
    await startDeferredBootstrap(ctx);
    assert.equal(ctx.bootstrapStatus, 'ready');
    assert.equal(ctx.vaultProblem, 'VAULT_LOCKED');
    await listen(server);
    const login = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(login.status, 401, 'la connexion n’est plus refusée par 503');

    // Verrou antérieur au démarrage de la machine : son numéro de processus a pu être réattribué, il est repris.
    fs.writeFileSync(lock, `${process.pid}:${Date.now() - os.uptime() * 1000 - 3_600_000}:abcdef`);
    assert.equal((await runBootstrap(ctx)).vaultProblem, null);
    assert.equal(fs.existsSync(lock), false);
  } finally { await shutdownServer(server, ctx).catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Arrêt pendant la première synchronisation : immédiat, sans verrou résiduel ni doublon à la reprise', async () => {
  const dir = temp(); const ctx = await context(dir);
  try {
    const abort = new AbortController();
    const read = ctx.vault.storage.read.bind(ctx.vault.storage);
    let calls = 0;
    ctx.vault.storage.read = (rel) => { calls += 1; if (calls === 40) abort.abort(); return read(rel); };
    await assert.rejects(runBootstrap({ ...ctx, bootstrapSignal: abort.signal }), (err) => err.code === 'VAULT_SYNC_ABORTED');
    assert.equal(fs.existsSync(path.join(dir, 'vault', '.vault.lock')), false);
    ctx.vault.storage.read = read;
    await runBootstrap(ctx);
    const report = await ctx.vault.integrityCheck();
    assert.deepEqual([report.duplicate_ids, report.missing_index_entries, report.hash_mismatches], [[], [], []]);
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Refus pendant l’initialisation : rejouable quand elle est en cours, définitif quand elle a échoué', async () => {
  const dir = temp(); const ctx = await context(dir); const server = createHttpServer(ctx);
  const post = async () => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return [res.status, (await res.json()).code, res.headers.get('retry-after')];
  };
  try {
    await listen(server);
    ctx.bootstrapStatus = 'starting';
    assert.deepEqual(await post(), [503, 'starting', '1']);
    ctx.bootstrapStatus = 'failed';
    assert.deepEqual(await post(), [503, 'startup_failed', null]);
  } finally { await shutdownServer(server, ctx); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Tâche interrompue : relancée en arrière-plan, sans retarder l’ouverture, et attendue à l’arrêt', async () => {
  const dir = temp(); const ctx = await context(dir);
  try {
    ctx.db.prepare("INSERT INTO job_runs (id, job, started_at, status, attempt, rows, correlation_id) VALUES ('run_x', 'healthcheck', '2026-12-01T06:00:00Z', 'running', 1, 0, 'cor_x')").run();
    let done = false; let started; const running = new Promise((resolve) => { started = resolve; });
    ctx.scheduler.handlers.healthcheck = () => new Promise((resolve) => { started(() => { done = true; resolve({ rows: 1 }); }); });
    const out = await ctx.scheduler.recoverInterruptedJobs({ background: true });
    assert.deepEqual([out.recovered_count, done], [1, false]);
    const finish = await running;
    const drained = ctx.scheduler.drain(); finish(); await drained;
    assert.equal(ctx.db.prepare("SELECT status FROM job_runs WHERE job = 'healthcheck' ORDER BY started_at DESC LIMIT 1").get().status, 'ok');
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Quitter pendant une longue collecte : arrêt rapide, bail libéré, reprise dès le démarrage suivant', async () => {
  const dir = temp(); let ctx = await context(dir); const server = createHttpServer(ctx); await listen(server); let release = () => {};
  try {
    let started; const running = new Promise((resolve) => { started = resolve; });
    ctx.scheduler.handlers.ingest_reference = () => { started(); return new Promise((resolve) => { release = resolve; }); };
    ctx.scheduler.runJob('ingest_reference').catch(() => {}); await running;
    const t0 = performance.now(); await shutdownServer(server, ctx, { jobGraceMs: 60 });
    assert.ok(performance.now() - t0 < 3000);
    ctx = await createAppContext({ startScheduler: false, skipBootstrapSync: true, silentLogs: true, configOverrides: { ...ctx.config } });
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM job_locks').get().n, 0, 'aucun bail à attendre');
    let again = false; ctx.scheduler.handlers.ingest_reference = async () => { again = true; return { rows: 1 }; };
    await ctx.scheduler.recoverInterruptedJobs({ background: true }); await ctx.scheduler.drain();
    assert.equal(again, true);
  } finally { release({ rows: 0 }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('A stop during a collection fits in the 10 seconds of `docker stop`', async () => {
  const dir = temp(); const ctx = await context(dir); const server = createHttpServer(ctx); await listen(server); let release = () => {};
  try {
    let started; const running = new Promise((resolve) => { started = resolve; });
    ctx.scheduler.handlers.ingest_reference = () => { started(); return new Promise((resolve) => { release = resolve; }); };
    ctx.scheduler.runJob('ingest_reference').catch(() => {}); await running;
    const t0 = performance.now(); await shutdownServer(server, ctx); const ms = performance.now() - t0;
    assert.ok(ms < 8_000, `${Math.round(ms)} ms with the default settings`);
  } finally { release({ rows: 0 }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Création en série : coût linéaire, index final complet', async () => {
  const dir = temp();
  try {
    const vault = new ObsidianVaultClient({ vaultPath: path.join(dir, 'vault') });
    await vault.ensureStructure();
    let reads = 0;
    const read = vault.storage.read.bind(vault.storage);
    vault.storage.read = (rel) => { reads += 1; return read(rel); };
    await vault.batch(async () => { for (let i = 0; i < 400; i += 1) await vault.upsertNote(note(`n_${i}`, `Note-${i}.md`)); });
    // Relire tout le vault à chaque création ferait plus de 80 000 lectures.
    assert.ok(reads < 6000, `${reads} lectures pour 400 notes`);
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'vault', 'vault_index.json'), 'utf8')).entries;
    assert.equal(Object.keys(index).filter((id) => id.startsWith('n_')).length, 400);
    assert.equal((await vault.integrityCheck()).ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Raccourci d’index : un fichier déplacé, renommé sur un nom libéré ou ajouté à la main n’est jamais dupliqué', async () => {
  const dir = temp(); const root = path.join(dir, 'vault');
  try {
    const vault = new ObsidianVaultClient({ vaultPath: root });
    const a = await vault.upsertNote(note('a', 'A.md')); const b = await vault.upsertNote(note('b', 'B.md'));
    // B prend le nom de A, supprimée : aucun nom inconnu n'apparaît, seule la relecture complète retrouve B.
    fs.rmSync(path.join(root, a.path)); fs.renameSync(path.join(root, b.path), path.join(root, a.path));
    assert.equal((await vault.upsertNote(note('b', 'B.md', '# suite'))).path, a.path);
    // Note déposée à la main avec un identifiant encore inconnu de l'index, y compris pendant un lot.
    const source = fs.readFileSync(path.join(root, a.path), 'utf8');
    await vault.batch(async () => {
      await vault.upsertNote(note('c', 'C.md'));
      fs.writeFileSync(path.join(root, '01_Entreprises', 'Deposee.md'), source.replace(/^id: b$/m, 'id: d').replaceAll('"b"', '"d"'));
      await new Promise((resolve) => { setTimeout(resolve, 260); });
      assert.equal((await vault.upsertNote(note('d', 'D.md'))).path, '01_Entreprises/Deposee.md');
    });
    assert.deepEqual((await vault.integrityCheck()).duplicate_ids, []);
    assert.equal(fs.existsSync(path.join(root, '01_Entreprises', 'D.md')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Scripts lancés depuis un chemin avec espace, accent ou lien symbolique : ils s’exécutent vraiment', { skip: process.platform === 'win32' && 'lien symbolique réservé aux administrateurs' }, () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'essai.db'); const db = openDatabase(file); migrateUp(db); closeDatabase(db);
    const link = path.join(dir, 'Données à part'); fs.symlinkSync(fileURLToPath(new URL('..', import.meta.url)), link, 'dir');
    const out = execFileSync(process.execPath, ['--no-warnings', path.join(link, 'scripts', 'purge-phantom-holiday-bars.js'), '--json', '--db', file], { encoding: 'utf8' });
    assert.equal(typeof JSON.parse(out), 'object', 'le script répond au lieu de se terminer sans rien dire');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
