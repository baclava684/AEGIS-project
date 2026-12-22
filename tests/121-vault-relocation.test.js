// Vault déplacé (ex. sorti de OneDrive vers un dossier local) : registre d'Obsidian (obsidian.json), décision de
// relocalisation, bascule automatique au démarrage et au passage du job vault_sync, choix explicite, consentement Git.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateDown, migrateUp } from '../src/db/migrator.js';
import { createHttpServer } from '../src/server.js';
import {
  AUTO_RELOCATE_ACTOR, comparablePath, detectVaultRelocation, folderName, isCloudSyncedPath, normaliseRegistryPath,
  readObsidianRegistry, registryLocations, samePath,
} from '../src/vault/obsidianRegistry.js';
import { persistVaultSettings, previewVaultSettings, resolveVaultSettings } from '../src/vault/settings.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';

const MASTER = crypto.randomBytes(32).toString('base64');

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Vault Obsidian réaliste : dossier `.obsidian`, et structure Méridien (marque) si demandé. */
async function makeVault(dir, { meridien = true, obsidian = true } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  if (obsidian) fs.mkdirSync(path.join(dir, '.obsidian'), { recursive: true });
  if (meridien) await new ObsidianVaultClient({ vaultPath: dir, vaultMode: 'filesystem' }).ensureStructure();
  return dir;
}

function writeRegistry(file, vaults) {
  const entries = Object.fromEntries(vaults.map((v, i) => [`v${i}${crypto.randomBytes(3).toString('hex')}`, { path: v.path, ts: v.ts ?? 1_700_000_000_000 + i, ...(v.open ? { open: true } : {}) }]));
  fs.writeFileSync(file, JSON.stringify({ vaults: entries }));
  return file;
}

/** Empreinte complète d'un dossier (chemins + contenus), pour prouver qu'il n'a pas été touché. */
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { out[`${path.relative(root, full)}/`] = 'dir'; walk(full); }
      else out[path.relative(root, full)] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(root);
  return out;
}

async function startApp(tmp, { configOverrides = {}, ...options } = {}) {
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    backoffMs: [5, 5, 5],
    vaultWatchDebounceMs: 60,
    configOverrides: {
      dbPath: path.join(tmp, 'db.sqlite'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
      providerSecretsKey: MASTER,
      ...configOverrides,
    },
    ...options,
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = { Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` };
  const call = async (route, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, text, json, headers: res.headers };
  };
  const close = async () => {
    await ctx.vaultSync.close();
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  };
  return { ctx, call, admin, close };
}

const facts = (p, extra = {}) => ({ path: p, exists: true, has_obsidian_dir: true, is_cloud_synced: isCloudSyncedPath(p), has_meridien_marker: false, ...extra });

// ------------------------------------------------------------------------------------------------------------
// Fonctions pures
// ------------------------------------------------------------------------------------------------------------

test('Registre Obsidian : dossiers cloud reconnus (Windows et POSIX), comparaison de chemins', () => {
  for (const p of [
    'C:\\Users\\x\\OneDrive\\Vault',
    'C:\\Users\\x\\OneDrive - Company\\Documents\\Vault',
    'c:/users/x/onedrive/Vault',
    'D:\\OneDrive-Personal\\Notes',
    '/Users/x/Library/CloudStorage/OneDrive-Contoso/Vault',
    '/Users/x/Library/Mobile Documents/iCloud~md~obsidian/Documents/Vault',
    '/Users/x/iCloud Drive/Vault',
    '/home/x/Dropbox/Vault',
    'C:\\Users\\x\\Dropbox (Personnel)\\Vault',
    'G:\\My Drive\\Vault',
    '/Users/x/Google Drive/Vault',
    '/Users/x/Library/CloudStorage/GoogleDrive-x@example.com/Vault',
  ]) assert.equal(isCloudSyncedPath(p), true, p);
  for (const p of [
    'C:\\Users\\x\\Documents\\Vault',
    'C:\\Users\\x\\OneDriveTools\\Vault',
    '/home/x/Obsidian/Méridien',
    '/home/x/dropboxes/Vault',
    '',
  ]) assert.equal(isCloudSyncedPath(p), false, p);

  assert.equal(samePath('C:\\Users\\X\\Vault\\', 'c:/users/x/vault'), true, 'Windows : casse et séparateurs ignorés');
  assert.equal(samePath('/home/x/Vault/', '/home/x/Vault'), true);
  assert.equal(samePath('', ''), false);
  assert.equal(comparablePath('C:\\'), 'c:/');
  assert.equal(folderName('C:\\Users\\x\\OneDrive\\Méridien\\'), 'méridien');
  assert.equal(normaliseRegistryPath('relative/path'), null);
  assert.equal(normaliseRegistryPath(42), null);
  assert.equal(normaliseRegistryPath('/a\0b'), null);
  if (process.platform !== 'win32') assert.equal(normaliseRegistryPath('C:\\Users\\x\\Vault\\'), 'C:\\Users\\x\\Vault');

  // Emplacements standard par plateforme ; override et désactivation.
  assert.deepEqual(registryLocations({ env: { APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }, platform: 'win32', homedir: 'C:\\Users\\x' }),
    [path.join('C:\\Users\\x\\AppData\\Roaming', 'obsidian', 'obsidian.json')]);
  assert.match(registryLocations({ env: {}, platform: 'darwin', homedir: '/Users/x' })[0], /Library\/Application Support\/obsidian\/obsidian\.json$/);
  const linux = registryLocations({ env: {}, platform: 'linux', homedir: '/home/x' });
  assert.equal(linux.length, 3);
  assert.ok(linux.some((p) => p.includes('md.obsidian.Obsidian')) && linux.some((p) => p.includes(`snap${path.sep}obsidian`)));
  assert.deepEqual(registryLocations({ env: { OBSIDIAN_CONFIG_PATH: '/tmp/x.json' } }), ['/tmp/x.json']);
  assert.equal(registryLocations({ env: { OBSIDIAN_CONFIG_PATH: 'off' } }), null);
});

test('Décision de relocalisation : marque Méridien, nom de dossier, ambiguïté, vault par défaut, choix explicite', () => {
  const onedrive = 'C:\\Users\\x\\OneDrive\\Méridien';
  const local = 'C:\\Users\\x\\Documents\\Méridien';
  const other = 'C:\\Users\\x\\Documents\\Perso';

  // Cas du propriétaire : vault resté dans OneDrive, vault local de même nom (sans marque) → bascule par le nom.
  let d = detectVaultRelocation({ current: facts(onedrive), registry: { found: true, vaults: [facts(local), facts(other)] } });
  assert.equal(d.stale, true);
  assert.equal(d.reason, 'cloud_synced');
  assert.equal(d.switch, true);
  assert.equal(d.suggested, local);
  assert.equal(d.signal, 'basename');

  // La marque Méridien prime sur le nom.
  d = detectVaultRelocation({ current: facts(onedrive), registry: { found: true, vaults: [facts(local), facts(other, { has_meridien_marker: true })] } });
  assert.equal(d.suggested, other);
  assert.equal(d.signal, 'marker');

  // Deux vaults marqués : aucune bascule, candidats exposés ; départage par « ouvert » s'il est unique.
  const twoMarked = [facts(local, { has_meridien_marker: true }), facts(other, { has_meridien_marker: true })];
  d = detectVaultRelocation({ current: facts(onedrive), registry: { found: true, vaults: twoMarked } });
  assert.equal(d.switch, false);
  assert.equal(d.ambiguous, true);
  assert.equal(d.candidates.length, 2);
  assert.equal(d.suggested, null);
  d = detectVaultRelocation({ current: facts(onedrive), registry: { found: true, vaults: [twoMarked[0], { ...twoMarked[1], open: true }] } });
  assert.equal(d.suggested, other);
  d = detectVaultRelocation({ current: facts(onedrive), registry: { found: true, vaults: twoMarked.map((v) => ({ ...v, open: true })) } });
  assert.equal(d.switch, false, 'deux vaults ouverts : toujours ambigu');

  // Candidats exclus : dossier cloud, absent, sans .obsidian, refusé par la validation, identique au courant.
  d = detectVaultRelocation({ current: facts(onedrive), registry: { found: true, vaults: [
    facts('C:\\Users\\x\\Dropbox\\Méridien', { has_meridien_marker: true }),
    facts('C:\\Users\\x\\Old\\Méridien', { exists: false, has_meridien_marker: true }),
    facts('C:\\Users\\x\\Raw\\Méridien', { has_obsidian_dir: false, has_meridien_marker: true }),
    facts('C:\\Windows\\Méridien', { has_meridien_marker: true, valid: false }),
    facts('c:\\users\\x\\onedrive\\méridien'),
  ] } });
  assert.equal(d.candidates.length, 0);
  assert.equal(d.stale, true);
  assert.equal(d.switch, false);

  // Vault local à jour et déclaré : rien à faire.
  d = detectVaultRelocation({ current: facts(local), registry: { found: true, vaults: [facts(local), facts(other, { has_meridien_marker: true })] } });
  assert.equal(d.stale, false);
  assert.equal(d.switch, false);

  // Vault inconnu d'Obsidian ou sans .obsidian, registre lisible : périmé.
  d = detectVaultRelocation({ current: facts('/home/x/Notes/Méridien', { has_obsidian_dir: false }), registry: { found: true, vaults: [facts('/home/x/Vaults/Méridien')] } });
  assert.deepEqual(d.reasons, ['not_obsidian', 'not_registered']);
  assert.equal(d.suggested, '/home/x/Vaults/Méridien');
  // Sans registre : ni « sans .obsidian » ni « non déclaré » ne rendent le vault périmé.
  d = detectVaultRelocation({ current: facts('/home/x/Notes/Méridien', { has_obsidian_dir: false }), registry: { found: false, vaults: [] } });
  assert.equal(d.stale, false);
  d = detectVaultRelocation({ current: facts('/home/x/Notes/Méridien', { exists: false, has_obsidian_dir: false }), registry: { found: false, vaults: [] } });
  assert.deepEqual(d.reasons, ['missing']);

  // Vault par défaut du dépôt : jamais périmé du seul fait qu'Obsidian l'ignore…
  const repoDefault = facts('/srv/meridien/Méridien-Vault', { has_obsidian_dir: false, is_default: true });
  d = detectVaultRelocation({ current: repoDefault, registry: { found: true, vaults: [facts('/home/x/Vaults/Méridien-Vault')] } });
  assert.equal(d.stale, false, 'même nom mais sans marque : vault par défaut conservé');
  assert.equal(d.switch, false);
  // … sauf si Obsidian déclare un vault portant la marque Méridien.
  d = detectVaultRelocation({ current: repoDefault, registry: { found: true, vaults: [facts('/home/x/Vaults/Trading', { has_meridien_marker: true })] } });
  assert.equal(d.reason, 'default_with_meridien_vault');
  assert.equal(d.switch, true);
  assert.equal(d.suggested, '/home/x/Vaults/Trading');

  // Choix explicite d'une personne : un dossier neuf non déclaré dans Obsidian est respecté…
  d = detectVaultRelocation({ current: facts('/home/x/New/Méridien', { has_obsidian_dir: false, explicit: true }),
    registry: { found: true, vaults: [facts('/home/x/Vaults/Méridien', { has_meridien_marker: true })] } });
  assert.equal(d.stale, false);
  assert.equal(d.switch, false);
  // … mais pas s'il est dans OneDrive.
  d = detectVaultRelocation({ current: facts(onedrive, { explicit: true }), registry: { found: true, vaults: [facts(local, { has_meridien_marker: true })] } });
  assert.equal(d.switch, true);
});

test('Registre Obsidian : lecture défensive (absent, corrompu, trop gros, entrées invalides, doublons)', async () => {
  const tmp = tmpDir('meridien-oreg-');
  const env = (file) => ({ env: { OBSIDIAN_CONFIG_PATH: file } });
  assert.deepEqual(readObsidianRegistry(env(path.join(tmp, 'absent.json'))), { found: false, enabled: true, files: [], vaults: [] });
  assert.equal(readObsidianRegistry({ env: { OBSIDIAN_CONFIG_PATH: 'off' } }).enabled, false);

  const corrupt = path.join(tmp, 'corrupt.json');
  fs.writeFileSync(corrupt, '{ "vaults": { oops');
  assert.equal(readObsidianRegistry(env(corrupt)).found, false);
  const array = path.join(tmp, 'array.json');
  fs.writeFileSync(array, '[1,2,3]');
  assert.equal(readObsidianRegistry(env(array)).found, false);
  const huge = path.join(tmp, 'huge.json');
  fs.writeFileSync(huge, `{"vaults":{},"pad":"${'x'.repeat(1024 * 1024 + 10)}"}`);
  assert.equal(readObsidianRegistry(env(huge)).found, false, 'fichier au-delà du plafond ignoré');
  assert.equal(readObsidianRegistry(env(tmp)).found, false, 'un dossier n’est pas un registre');

  const vault = await makeVault(path.join(tmp, 'Vaults', 'Méridien'));
  const plain = await makeVault(path.join(tmp, 'Vaults', 'Perso'), { meridien: false });
  const bom = path.join(tmp, 'obsidian.json');
  fs.writeFileSync(bom, `\uFEFF${JSON.stringify({ vaults: {
    a: { path: vault, ts: 10 },
    b: { path: `${vault}${path.sep}`, ts: 20, open: true },
    c: { path: plain, ts: 5 },
    d: { path: 'relatif/vault' },
    e: { path: 42 },
    f: null,
    g: { path: path.join(tmp, 'OneDrive', 'Ancien'), ts: 1 },
  }, updateDisabled: true })}`);
  const reg = readObsidianRegistry(env(bom));
  assert.equal(reg.found, true);
  assert.deepEqual(reg.files, [bom]);
  assert.equal(reg.vaults.length, 3, 'doublon fusionné, entrées invalides ignorées');
  const merged = reg.vaults.find((v) => samePath(v.path, vault));
  assert.equal(merged.open, true);
  assert.equal(merged.ts, 20);
  assert.equal(merged.has_meridien_marker, true);
  assert.equal(merged.has_obsidian_dir, true);
  const perso = reg.vaults.find((v) => samePath(v.path, plain));
  assert.equal(perso.has_meridien_marker, false);
  const gone = reg.vaults.find((v) => v.path.includes('OneDrive'));
  assert.equal(gone.exists, false);
  assert.equal(gone.is_cloud_synced, true);
  assert.equal(reg.vaults[0].ts, 20, 'du plus récent au plus ancien');
});

// ------------------------------------------------------------------------------------------------------------
// Intégration
// ------------------------------------------------------------------------------------------------------------

test('Cas du propriétaire : vault resté dans OneDrive, vault local déclaré dans Obsidian → bascule au démarrage', async () => {
  const tmp = tmpDir('meridien-reloc-');
  const oldVault = await makeVault(path.join(tmp, 'Users', 'moi', 'OneDrive', 'Méridien'));
  const newVault = await makeVault(path.join(tmp, 'Users', 'moi', 'Documents', 'Méridien'));
  // Note humaine déjà présente dans le vault local : son bloc HUMAN ne doit jamais être réécrit.
  const humanNote = path.join(newVault, '00_Inbox', 'idee.md');
  fs.mkdirSync(path.dirname(humanNote), { recursive: true });
  fs.writeFileSync(humanNote, '# Idée\n\n<!-- HUMAN:START -->\nMa note personnelle\n<!-- HUMAN:END -->\n');
  const humanBefore = fs.readFileSync(humanNote, 'utf8');
  const oldBefore = snapshot(oldVault);
  const registry = writeRegistry(path.join(tmp, 'obsidian.json'), [{ path: newVault, open: true, ts: 2 }, { path: oldVault, ts: 1 }]);

  const app = await startApp(tmp, { configOverrides: { vaultPath: oldVault, obsidianConfigPath: registry } });
  try {
    const { ctx, call, admin } = app;
    // Bascule avant toute écriture : le client vault vise déjà le dossier local.
    assert.equal(ctx.vault.vaultPath, newVault);
    const effective = resolveVaultSettings({ db: ctx.db, config: ctx.vaultSync.baseConfig });
    assert.equal(effective.vault_path, newVault);
    assert.equal(effective.sources.vault_path, 'app', 'réglage enregistré en base (prime sur .env)');
    assert.equal(effective.updated_by, AUTO_RELOCATE_ACTOR);
    const audit = ctx.db.prepare("SELECT actor, details_json FROM audit_log WHERE action = 'vault_auto_relocate'").all();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, AUTO_RELOCATE_ACTOR);
    assert.deepEqual(JSON.parse(audit[0].details_json), { from: oldVault, to: newVault, reason: 'cloud_synced', signal: 'marker', phase: 'startup' });

    // Synchronisation complète : les notes arrivent dans le nouveau dossier.
    const sync = await ctx.vaultSync.syncNow({ git: false });
    assert.ok(['ok', 'degraded'].includes(sync.status), JSON.stringify(sync));
    assert.ok(sync.rows > 0, 'des notes ont été écrites');
    const companies = fs.readdirSync(path.join(newVault, '01_Entreprises')).filter((f) => f.endsWith('.md'));
    assert.ok(companies.length > 1, 'notes sociétés présentes dans le vault local');
    assert.equal(fs.readFileSync(humanNote, 'utf8'), humanBefore, 'note humaine intacte');
    assert.deepEqual(snapshot(oldVault), oldBefore, 'ancien dossier OneDrive ni modifié ni supprimé');

    // État exposé à l'administrateur (carte Obsidian).
    const status = (await call('/api/v1/admin/vault/status', { headers: admin })).json;
    assert.equal(status.path, newVault);
    assert.equal(status.auto_relocate, true);
    assert.equal(status.obsidian_registry.found, true);
    assert.equal(status.obsidian_registry.path_hint, registry);
    const inUse = status.obsidian_registry.vaults.find((v) => v.in_use);
    assert.equal(inUse.path, newVault);
    assert.equal(inUse.has_meridien_marker, true);
    assert.equal(status.obsidian_registry.vaults.find((v) => v.path === oldVault).is_cloud_synced, true);
    assert.equal(status.relocation.stale, false);
    assert.equal(status.last_relocation.from, oldVault);
    assert.equal(status.last_relocation.to, newVault);
    assert.equal(status.last_relocation.reason, 'cloud_synced');

    // Redémarrage : aucun nouveau changement, la dernière relocalisation reste visible (journal d'audit).
    await app.close();
    const again = await startApp(tmp, { configOverrides: { vaultPath: oldVault, obsidianConfigPath: registry } });
    try {
      assert.equal(again.ctx.vault.vaultPath, newVault);
      assert.equal(again.ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'vault_auto_relocate'").get().c, 1);
      assert.equal(again.ctx.vaultSync.status().last_relocation.to, newVault);
    } finally {
      await again.close();
    }
  } finally {
    await app.close().catch(() => {});
  }
});

test('Relocalisation : ambiguïté, désactivation (.env et réglage), registre corrompu → aucune bascule', async () => {
  // Deux vaults marqués Méridien : rien ne change, les candidats sont exposés.
  {
    const tmp = tmpDir('meridien-reloc-amb-');
    const oldVault = await makeVault(path.join(tmp, 'OneDrive - Contoso', 'Méridien'));
    const a = await makeVault(path.join(tmp, 'local', 'A'));
    const b = await makeVault(path.join(tmp, 'local', 'B'));
    const registry = writeRegistry(path.join(tmp, 'obsidian.json'), [{ path: a }, { path: b }]);
    const app = await startApp(tmp, { configOverrides: { vaultPath: oldVault, obsidianConfigPath: registry } });
    try {
      assert.equal(app.ctx.vault.vaultPath, oldVault);
      const s = app.ctx.vaultSync.status();
      assert.equal(s.relocation.stale, true);
      assert.equal(s.relocation.reason, 'cloud_synced');
      assert.equal(s.relocation.ambiguous, true);
      assert.equal(s.relocation.suggested, null);
      assert.deepEqual(s.relocation.candidates.map((c) => c.path).sort(), [a, b].sort());
      assert.equal(s.last_relocation, null);
      assert.equal(app.ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'vault_auto_relocate'").get().c, 0);
    } finally {
      await app.close();
    }
  }
  // VAULT_AUTO_RELOCATE=false : suggestion visible, aucune bascule ; activation depuis l'application → bascule au
  // passage suivant du job vault_sync.
  {
    const tmp = tmpDir('meridien-reloc-off-');
    const oldVault = await makeVault(path.join(tmp, 'Dropbox', 'Notes'));
    const local = await makeVault(path.join(tmp, 'local', 'Notes'), { meridien: false });
    const registry = writeRegistry(path.join(tmp, 'obsidian.json'), [{ path: local }]);
    const app = await startApp(tmp, { configOverrides: { vaultPath: oldVault, obsidianConfigPath: registry, vaultAutoRelocate: false } });
    try {
      const { ctx, call, admin } = app;
      assert.equal(ctx.vault.vaultPath, oldVault);
      let s = ctx.vaultSync.status();
      assert.equal(s.auto_relocate, false);
      assert.equal(s.auto_relocate_source, 'server');
      assert.equal(s.relocation.suggested, local, 'même nom de dossier, unique');
      ctx.vaultSync.relocationCheckEveryMs = 0;
      await ctx.scheduler.runJob('vault_sync');
      assert.equal(ctx.vault.vaultPath, oldVault, 'désactivé : le job ne bascule pas');

      const put = await call('/api/v1/admin/vault/settings', { method: 'PUT', headers: admin, body: { auto_relocate: true } });
      assert.equal(put.status, 200, put.text);
      assert.equal(put.json.settings.auto_relocate, true);
      assert.equal(put.json.settings.sources.auto_relocate, 'app');
      const run = await ctx.scheduler.runJob('vault_sync');
      assert.ok(['ok', 'degraded'].includes(run.status), JSON.stringify(run));
      assert.equal(ctx.vault.vaultPath, local, 'bascule au passage du job');
      s = ctx.vaultSync.status();
      assert.equal(s.last_relocation.phase, 'scheduled');
      assert.equal(s.last_relocation.reason, 'cloud_synced');
      assert.ok(fs.readdirSync(path.join(local, '01_Entreprises')).some((f) => f.endsWith('.md')), 'synchronisation complète vers le nouveau dossier');
      assert.ok(fs.existsSync(path.join(oldVault, '01_Entreprises')), 'ancien dossier conservé');
      // Contrôle borné dans le temps : pas de nouvelle lecture avant l'échéance.
      ctx.vaultSync.relocationCheckEveryMs = 60 * 60_000;
      const before = ctx.vaultSync.lastRelocationCheckAt;
      await ctx.scheduler.runJob('vault_sync');
      assert.equal(ctx.vaultSync.lastRelocationCheckAt, before);
    } finally {
      await app.close();
    }
  }
  // Registre corrompu : démarrage normal, aucune bascule.
  {
    const tmp = tmpDir('meridien-reloc-bad-');
    const oldVault = await makeVault(path.join(tmp, 'OneDrive', 'Méridien'));
    const registry = path.join(tmp, 'obsidian.json');
    fs.writeFileSync(registry, '{"vaults": {"x": {"path": ');
    const app = await startApp(tmp, { configOverrides: { vaultPath: oldVault, obsidianConfigPath: registry } });
    try {
      assert.equal(app.ctx.vault.vaultPath, oldVault);
      const s = app.ctx.vaultSync.status();
      assert.equal(s.obsidian_registry.found, false);
      assert.deepEqual(s.obsidian_registry.vaults, []);
      assert.equal(s.relocation.switch, undefined);
      assert.equal(s.relocation.suggested, null);
    } finally {
      await app.close();
    }
  }
});

test('Relocalisation : l’accord Git « on » n’est pas reporté sur le nouveau dossier (sauf .git déjà présent)', async () => {
  for (const withGit of [false, true]) {
    const tmp = tmpDir('meridien-reloc-git-');
    const oldVault = await makeVault(path.join(tmp, 'OneDrive', 'Méridien'));
    const newVault = await makeVault(path.join(tmp, 'local', 'Méridien'));
    if (withGit) fs.mkdirSync(path.join(newVault, '.git'));
    const registry = writeRegistry(path.join(tmp, 'obsidian.json'), [{ path: newVault }]);
    // Accord Git donné par une personne pour l'ancien dossier (réglage enregistré).
    const dbPath = path.join(tmp, 'db.sqlite');
    const config = { appEnv: 'development', vaultMode: 'auto', vaultPath: oldVault, vaultBackupDir: path.join(tmp, 'backups'), dbPath,
      obsidianRestUrl: '', obsidianRestKey: '', vaultSyncIntervalMinutes: 5, vaultAutoSync: true, vaultWatch: true, providerSecretsKey: MASTER };
    const db = openDatabase(dbPath);
    migrateUp(db);
    persistVaultSettings({ db, config, preview: previewVaultSettings({ db, config, input: { vault_path: oldVault, git_backup: 'on' } }), actor: 'admin:proprietaire' });
    closeDatabase(db);

    const app = await startApp(tmp, { configOverrides: { vaultPath: oldVault, obsidianConfigPath: registry } });
    try {
      const { ctx } = app;
      assert.equal(ctx.vault.vaultPath, newVault, 'dossier OneDrive choisi par une personne : relocalisé quand même');
      const s = ctx.vaultSync.status();
      assert.equal(s.git_backup, 'ask', 'accord non reporté');
      assert.equal(s.git_backup_source, 'server');
      assert.equal(s.git_repository, withGit);
      assert.equal(s.git_consent_required, !withGit, withGit ? 'historique existant alimenté' : 'accord redemandé');
      assert.equal(ctx.vault.gitBackupMode, 'ask');
    } finally {
      await app.close();
    }
  }
});

test('API relocate : authentification, anti-CSRF, vault inconnu refusé, choix explicite audité', async () => {
  const tmp = tmpDir('meridien-reloc-api-');
  const current = await makeVault(path.join(tmp, 'local', 'Actuel'));
  const target = await makeVault(path.join(tmp, 'local', 'Trading'));
  const cloud = await makeVault(path.join(tmp, 'OneDrive', 'Ancien'), { meridien: false });
  const unregistered = await makeVault(path.join(tmp, 'local', 'Inconnu'));
  const raw = await makeVault(path.join(tmp, 'local', 'Brut'), { obsidian: false, meridien: false });
  // Deux vaults marqués (Actuel, Trading) : pas de bascule automatique, le choix revient à la personne.
  const registry = writeRegistry(path.join(tmp, 'obsidian.json'), [{ path: current }, { path: target }, { path: cloud }, { path: raw }]);
  const app = await startApp(tmp, { configOverrides: { vaultPath: current, obsidianConfigPath: registry } });
  try {
    const { ctx, call, admin } = app;
    assert.equal(ctx.vault.vaultPath, current);
    const route = '/api/v1/admin/vault/relocate';
    assert.equal((await call(route, { method: 'POST', body: { path: target } })).status, 401);
    const viewer = ctx.security.createApiKey({ name: 'Lecteur', role: 'viewer' });
    assert.equal((await call(route, { method: 'POST', headers: { Authorization: `Bearer ${viewer.key}` }, body: { path: target } })).status, 403);
    const login = await call('/api/v1/auth/login', { method: 'POST', body: { api_key: ctx.config.defaultAdminApiKey } });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await call(route, { method: 'POST', headers: { Cookie: cookie }, body: { path: target } })).status, 403, 'session sans en-tête anti-CSRF');
    assert.equal(ctx.vault.vaultPath, current, 'rien changé sans CSRF');

    for (const body of [{}, { path: '' }, { path: unregistered }, { path: raw }, { path: path.join(tmp, 'absent') }, []]) {
      const res = await call(route, { method: 'POST', headers: admin, body });
      assert.equal(res.status, 400, `${JSON.stringify(body)} → ${res.text}`);
      assert.ok(Array.isArray(res.json.errors));
    }
    assert.equal(ctx.vault.vaultPath, current);

    const ok = await call(route, { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'meridien-spa' }, body: { path: `${target}${path.sep}` } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.status.path, target);
    assert.equal(ok.json.settings.vault_path, target);
    assert.ok(['ok', 'degraded'].includes(ok.json.sync.status));
    assert.equal(ctx.vault.vaultPath, target);
    assert.equal(resolveVaultSettings({ db: ctx.db, config: ctx.vaultSync.baseConfig }).updated_by.startsWith('system:'), false, 'acteur humain');
    const audit = ctx.db.prepare("SELECT action FROM audit_log WHERE action IN ('vault_relocate', 'vault_relocate_rejected') ORDER BY ts").all().map((r) => r.action);
    assert.ok(audit.includes('vault_relocate'));
    assert.ok(audit.includes('vault_relocate_rejected'));
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'vault_auto_relocate'").get().c, 0);

    // Un dossier cloud reste sélectionnable explicitement ; le choix humain n'est pas défait par le job (cloud + ambigu).
    const toCloud = await call(route, { method: 'POST', headers: admin, body: { path: cloud } });
    assert.equal(toCloud.status, 200, toCloud.text);
    assert.equal(toCloud.json.status.relocation.stale, true);
    assert.equal(toCloud.json.status.relocation.ambiguous, true);
    ctx.vaultSync.relocationCheckEveryMs = 0;
    await ctx.scheduler.runJob('vault_sync');
    assert.equal(ctx.vault.vaultPath, cloud);
  } finally {
    await app.close();
  }
});

test('Relocalisation : réglage auto_relocate (serveur > défaut) et migration 036 réversible', async () => {
  const tmp = tmpDir('meridien-reloc-mig-');
  const db = openDatabase(path.join(tmp, 'm.sqlite'));
  try {
    migrateUp(db);
    const cols = db.prepare('PRAGMA table_info(vault_settings)').all().map((c) => c.name);
    assert.ok(cols.includes('auto_relocate'));
    assert.throws(() => db.prepare("INSERT INTO vault_settings (id, auto_relocate, updated_at, updated_by) VALUES (1, 2, 'x', 'y')").run());
    const config = { vaultMode: 'rest', vaultPath: path.join(tmp, 'v'), obsidianRestUrl: 'https://127.0.0.1:27124', obsidianRestKey: 'k'.repeat(16), vaultAutoRelocate: true };
    const eff = resolveVaultSettings({ db, config });
    assert.equal(eff.auto_relocate, true);
    assert.equal(eff.sources.auto_relocate, 'server');
    assert.equal(resolveVaultSettings({ db, config: { ...config, vaultAutoRelocate: false } }).auto_relocate, false);
    migrateDown(db, 3); // 038 (index), 037 (AEGIS) puis 036
    assert.ok(!db.prepare('PRAGMA table_info(vault_settings)').all().some((c) => c.name === 'auto_relocate'), 'colonne retirée');
    assert.equal(resolveVaultSettings({ db, config }).auto_relocate, true, 'base sans la colonne : configuration serveur');
    migrateUp(db);
  } finally {
    closeDatabase(db);
  }
});
