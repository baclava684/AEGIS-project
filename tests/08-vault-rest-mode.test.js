import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { ObsidianVaultClient, extractBlock } from '../src/vault/vaultClient.js';
import { normalizeVaultRelPath, RestVaultStorage } from '../src/vault/storage.js';
import { startFakeObsidianRest } from './helpers/fake-obsidian-rest.js';

function countFiles(dir) {
  let count = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) count += countFiles(full);
    else count += 1;
  }
  return count;
}

test('Vault Mode 2 (Obsidian Local REST API) : mêmes invariants que le Mode 1, sans montage du vault', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-rest-'));
  const remoteRoot = path.join(tmp, 'remote-vault');
  let fake = await startFakeObsidianRest(remoteRoot);
  const apiKey = fake.apiKey;
  const restPort = fake.port;
  const db = openDatabase(path.join(tmp, 'rest.db'));

  try {
    migrateUp(db);
    seedDatabase(db);

    const vault = new ObsidianVaultClient({
      vaultPath: path.join(tmp, 'jamais-cree'),
      restUrl: fake.baseUrl,
      restKey: fake.apiKey,
      vaultMode: 'rest',
      db,
    });
    assert.equal(vault.mode, 'rest');
    assert.equal(vault.getStatus().mode, 'rest');
    assert.equal(fs.existsSync(path.join(tmp, 'jamais-cree')), false, 'Aucun vault local ne doit être créé en Mode 2');

    await vault.ensureStructure();
    assert.ok(fs.existsSync(path.join(remoteRoot, 'vault_index.json')), 'Index écrit via REST');
    assert.ok(fs.existsSync(path.join(remoteRoot, '13_Templates', 'TEMPLATE--note-meridien.md')));

    // 1. Double sync -> zéro doublon
    const first = await vault.syncAllFromDb(db);
    assert.ok(first.written > 20);
    const countAfter1 = countFiles(remoteRoot);
    await vault.syncAllFromDb(db);
    assert.equal(countFiles(remoteRoot), countAfter1, 'Double sync REST ne doit créer aucun doublon');

    // 2. Lecture préalable du vault en Mode 2
    const context = await vault.getCompanyContext('AIR.PA');
    assert.equal(context.vault_mode, 'rest');
    assert.ok(context.total_related_notes > 0);
    assert.ok(context.lessons.length >= 1, 'La leçon historique AIR.PA doit être lue via REST');

    // 3. Bloc HUMAN préservé octet pour octet après une édition humaine distante
    const airNote = path.join(remoteRoot, '01_Entreprises', 'AIR.PA.md');
    const humanExact = '\nNote humaine distante — accents éàü, émoji ✅ et § conservés.\n';
    const raw = fs.readFileSync(airNote, 'utf8');
    fs.writeFileSync(airNote, raw.replace(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/, `<!-- HUMAN:START -->${humanExact}<!-- HUMAN:END -->`), 'utf8');
    await vault.syncAllFromDb(db);
    const after = fs.readFileSync(airNote, 'utf8');
    assert.equal(extractBlock(after, '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), humanExact);

    // 4. Conflit sur bloc AUTO modifié à la main -> journalisé dans 00_Inbox/conflicts/
    const tampered = fs.readFileSync(airNote, 'utf8').replace('<!-- AUTO:START:company -->\n', '<!-- AUTO:START:company -->\nMODIFICATION_MANUELLE_DISTANTE\n');
    fs.writeFileSync(airNote, tampered, 'utf8');
    const upsert = await vault.upsertNote({
      id: 'co_AIR_PA', type: 'company', ticker: 'AIR.PA', filename: 'AIR.PA.md',
      autoBody: '# AIR.PA — Mise à jour moteur après conflit distant',
    });
    assert.equal(upsert.conflict, true);
    assert.ok(fs.readdirSync(path.join(remoteRoot, '00_Inbox', 'conflicts')).some((f) => f.startsWith('CONFLICT--')));
    assert.equal(extractBlock(fs.readFileSync(airNote, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), humanExact);

    // 5. Confinement : rien ne sort du vault distant, rien n'est mis en file
    const queuedBefore = db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c;
    await assert.rejects(
      vault.upsertNote({ id: 'evil_rest', type: 'news', filename: '../../ESCAPED.md', autoBody: '# x' }),
      (err) => err.code === 'VAULT_PATH_ESCAPE'
    );
    await assert.rejects(
      vault.upsertNote({ id: 'evil_abs', type: 'news', filename: '/etc/passwd.md', autoBody: '# x' }),
      (err) => err.code === 'VAULT_PATH_ESCAPE'
    );
    await assert.rejects(
      vault.upsertNote({ id: 'evil_ext', type: 'news', filename: 'note.txt', autoBody: '# x' }),
      (err) => err.code === 'VAULT_INVALID_FILENAME'
    );
    assert.equal(fs.existsSync(path.join(tmp, 'ESCAPED.md')), false);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c, queuedBefore);

    // 6. Indisponibilité du plugin REST -> file persistante -> rejouée au retour
    await fake.stop();
    fake = null;
    const queued = await vault.upsertNote({
      id: 'news_rest_queued', type: 'news', ticker: 'AIR.PA', filename: 'NEWS--2026-12-02--rest.md', autoBody: '# Note écrite pendant coupure REST',
    });
    assert.equal(queued.queued, true);
    assert.equal(vault.getStatus().pending_writes, 1);

    // Le plugin redémarre sur le MÊME port : le client REST n'a pas à être reconfiguré.
    const fake2 = await startFakeObsidianRest(remoteRoot, { apiKey, port: restPort });
    try {
      const replay = await vault.replayQueue();
      assert.equal(replay.replayed, 1);
      assert.equal(replay.remaining, 0);
      assert.ok(fs.existsSync(path.join(remoteRoot, '09_Actualites', 'NEWS--2026-12-02--rest.md')));

      // 7. Intégrité + backups explicitement ignorés en Mode 2
      const integrity = await vault.integrityCheck();
      assert.equal(integrity.ok, true, `Intégrité REST : ${JSON.stringify(integrity.duplicate_ids)}`);
      assert.equal(integrity.mode, 'rest');
      assert.deepEqual(await vault.gitBackup(), { committed: false, files: 0, skipped: 'rest' });
      assert.equal((await vault.createSnapshot()).skipped, 'rest');
      assert.equal(fake2.stats.unauthorized, 0, 'Aucune requête non authentifiée');
    } finally {
      await fake2.stop();
    }
  } finally {
    if (fake) await fake.stop();
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Vault : normalisation des chemins — tout ce qui sort du vault est refusé', () => {
  assert.equal(normalizeVaultRelPath('01_Entreprises/AIR.PA.md'), '01_Entreprises/AIR.PA.md');
  assert.equal(normalizeVaultRelPath('./09_Actualites//NEWS--x.md'), '09_Actualites/NEWS--x.md');
  assert.equal(normalizeVaultRelPath('01_Entreprises\\AIR.PA.md'), '01_Entreprises/AIR.PA.md');
  for (const bad of ['../x.md', 'a/../../x.md', '/etc/passwd', 'C:\\Windows\\x.md', '', '.', 'a\0b.md']) {
    assert.throws(() => normalizeVaultRelPath(bad), (err) => err.code === 'VAULT_PATH_ESCAPE', `doit refuser ${JSON.stringify(bad)}`);
  }
});

test('Vault : le Mode 2 exige une URL REST, et le mode auto ne bascule qu’avec URL + clé', () => {
  assert.throws(() => new ObsidianVaultClient({ vaultPath: '/tmp/x', vaultMode: 'rest' }), /OBSIDIAN_REST_URL/);
  const autoFs = new ObsidianVaultClient({ vaultPath: '/tmp/x', restUrl: 'https://127.0.0.1:27124', restKey: '' });
  assert.equal(autoFs.mode, 'filesystem', 'Sans clé, le Mode 1 reste prioritaire');
  const forcedFs = new ObsidianVaultClient({ vaultPath: '/tmp/x', restUrl: 'https://127.0.0.1:27124', restKey: 'k', vaultMode: 'filesystem' });
  assert.equal(forcedFs.mode, 'filesystem');
  const autoRest = new ObsidianVaultClient({ vaultPath: '/tmp/x', restUrl: 'https://127.0.0.1:27124', restKey: 'k' });
  assert.equal(autoRest.mode, 'rest');
  assert.ok(new RestVaultStorage({ baseUrl: 'https://127.0.0.1:27124/', apiKey: 'k' }).baseUrl.endsWith('27124'));
});
