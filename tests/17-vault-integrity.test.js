import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ObsidianVaultClient, extractBlock } from '../src/vault/vaultClient.js';
import { startFakeObsidianRest } from './helpers/fake-obsidian-rest.js';

const payload = (id, filename, autoBody = '# Contenu') => ({ id, type: 'company', ticker: 'AAA.PA', filename, autoBody });

async function exerciseIntegrity(vault, root) {
  await vault.ensureStructure();
  const first = await vault.upsertNote(payload('alpha_id', 'Alpha.md'));
  await vault.upsertNote({ id: 'ref_id', type: 'news', filename: 'reference.md', links: ['alpha_id'], autoBody: '# Référence\n[[alpha_id|Alpha]]' });
  assert.equal((await vault.integrityCheck()).ok, true);
  const oldPath = path.join(root, first.path);
  const human = '\nTexte humain exact : accents, |, « € » et 🧭.\n';
  fs.writeFileSync(oldPath, fs.readFileSync(oldPath, 'utf8').replace(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/, `<!-- HUMAN:START -->${human}<!-- HUMAN:END -->`));

  // Renommage manuel : l'entrée pointant vers l'ancien chemin force une reconstruction.
  const moved = path.join(root, '01_Entreprises', 'Alpha-renommee.md');
  fs.renameSync(oldPath, moved);
  const afterMove = await vault.upsertNote(payload('alpha_id', 'Nouveau-nom.md', '# Mis à jour'));
  assert.equal(afterMove.path, '01_Entreprises/Alpha-renommee.md');
  assert.equal(fs.existsSync(oldPath), false);
  assert.equal(extractBlock(fs.readFileSync(moved, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), human);

  // Absence, JSON invalide, puis index syntaxiquement valide mais incomplet.
  const indexPath = path.join(root, 'vault_index.json');
  fs.unlinkSync(indexPath);
  assert.equal((await vault.upsertNote(payload('alpha_id', 'Autre.md'))).path, afterMove.path);
  fs.writeFileSync(indexPath, '{cassé');
  assert.equal((await vault.upsertNote(payload('alpha_id', 'Autre-encore.md'))).path, afterMove.path);
  const partial = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  delete partial.entries.alpha_id;
  fs.writeFileSync(indexPath, JSON.stringify(partial));
  assert.equal((await vault.upsertNote(payload('alpha_id', 'Autre-encore.md'))).path, afterMove.path);
  assert.equal(extractBlock(fs.readFileSync(moved, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), human);
  assert.equal((await vault.integrityCheck()).ok, true);

  // Une copie manuelle du même id est signalée et ne doit pas être écrasée.
  const duplicate = path.join(root, '01_Entreprises', 'Doublon.md');
  fs.copyFileSync(moved, duplicate);
  const duplicateReport = await vault.integrityCheck();
  assert.equal(duplicateReport.ok, false);
  assert.ok(duplicateReport.duplicate_ids.some((d) => d.id === 'alpha_id'));
  const saved = fs.readFileSync(duplicate, 'utf8');
  await assert.rejects(vault.upsertNote(payload('alpha_id', 'Alpha.md')), (err) => err.code === 'VAULT_DUPLICATE_ID');
  assert.equal(fs.readFileSync(duplicate, 'utf8'), saved);
  fs.unlinkSync(duplicate);
  await vault.rebuildIndex();

  // Deux identifiants ou une note sans frontmatter ne peuvent partager un fichier.
  const beforeCollision = fs.readFileSync(moved, 'utf8');
  await assert.rejects(vault.upsertNote(payload('autre_id', 'Alpha-renommee.md')), (err) => err.code === 'VAULT_FILENAME_COLLISION');
  assert.equal(fs.readFileSync(moved, 'utf8'), beforeCollision);
  const plain = path.join(root, '01_Entreprises', 'humain.md');
  fs.writeFileSync(plain, '# Note entièrement humaine\nNe pas écraser.');
  await assert.rejects(vault.upsertNote(payload('nouvelle', 'humain.md')), (err) => err.code === 'VAULT_FILENAME_COLLISION');
  assert.match(fs.readFileSync(plain, 'utf8'), /Ne pas écraser/);
  assert.ok((await vault.integrityCheck()).missing_frontmatter.includes('01_Entreprises/humain.md'));
  fs.unlinkSync(plain);

  // Un bloc HUMAN incomplet est une erreur, pas une invitation à le réécrire.
  const intact = fs.readFileSync(moved, 'utf8');
  const malformed = intact.replace('<!-- HUMAN:END -->', '<!-- fin manquante -->');
  fs.writeFileSync(moved, malformed);
  const badHuman = await vault.integrityCheck();
  assert.equal(badHuman.ok, false);
  assert.ok(badHuman.malformed_human_blocks.includes('01_Entreprises/Alpha-renommee.md'));
  await assert.rejects(vault.upsertNote(payload('alpha_id', 'Alpha.md')), (err) => err.code === 'VAULT_HUMAN_BLOCK_INVALID');
  assert.equal(fs.readFileSync(moved, 'utf8'), malformed);
  fs.writeFileSync(moved, intact);

  // Même après reconstruction de l'index, le hash du bloc AUTO est contrôlé.
  fs.writeFileSync(moved, intact.replace('# Contenu', '# Contenu manipulé'));
  fs.writeFileSync(indexPath, '{cassé');
  const badAuto = await vault.integrityCheck();
  assert.ok(badAuto.hash_mismatches.includes('01_Entreprises/Alpha-renommee.md'));
  fs.writeFileSync(moved, intact);
  await vault.rebuildIndex();

  // Un lien Markdown manquant et un alias partagé rendent l'intégrité dégradée.
  await vault.upsertNote({ ...payload('alpha_id', 'Alpha.md'), aliases: ['alias-partage'] });
  await vault.upsertNote({ ...payload('beta_id', 'Beta.md'), aliases: ['alias-partage'] });
  await vault.upsertNote({ id: 'broken_id', type: 'news', filename: 'broken.md', links: ['absent_id'], autoBody: '# Liens\n[[absent_id]] [[alias-partage]]' });
  const broken = await vault.integrityCheck();
  assert.equal(broken.ok, false);
  assert.ok(broken.broken_links.some((l) => l.target === 'absent_id'));
  assert.ok(broken.ambiguous_links.some((l) => l.target === 'alias-partage'));
  assert.equal(extractBlock(fs.readFileSync(moved, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), human);
}

test('Vault filesystem : reconstruction, renommage, collisions, bloc HUMAN, liens et hash', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-integrite-fs-'));
  try {
    const root = path.join(tmp, 'vault');
    const vault = new ObsidianVaultClient({ vaultPath: root, backupDir: path.join(tmp, 'backups') });
    await exerciseIntegrity(vault, root);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Vault REST : les mêmes garanties de reconstruction et de préservation que le filesystem', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-integrite-rest-'));
  const root = path.join(tmp, 'distant');
  const fake = await startFakeObsidianRest(root);
  try {
    const vault = new ObsidianVaultClient({ vaultPath: path.join(tmp, 'inutilise'), restUrl: fake.baseUrl, restKey: fake.apiKey, vaultMode: 'rest' });
    await exerciseIntegrity(vault, root);
  } finally { await fake.stop(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Vault filesystem : verrou exclusif entre clients et refus des liens symboliques sortants', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-lock-'));
  try {
    const root = path.join(tmp, 'vault');
    const v1 = new ObsidianVaultClient({ vaultPath: root });
    const v2 = new ObsidianVaultClient({ vaultPath: root });
    await v1.ensureStructure();
    const outcomes = await Promise.allSettled([
      v1.upsertNote(payload('same_id', 'A.md')),
      v2.upsertNote(payload('same_id', 'B.md')),
    ]);
    assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter((r) => r.status === 'rejected')[0].reason.code, 'VAULT_LOCKED');
    await v2.upsertNote(payload('same_id', 'B.md'));
    const idx = JSON.parse(fs.readFileSync(path.join(root, 'vault_index.json'), 'utf8'));
    assert.ok(idx.entries.same_id);
    assert.equal(fs.readdirSync(path.join(root, '01_Entreprises')).filter((f) => f === 'A.md' || f === 'B.md').length, 1);
    assert.equal(fs.existsSync(path.join(root, '.vault.lock')), false);

    const external = path.join(tmp, 'externe'); fs.mkdirSync(external);
    fs.symlinkSync(external, path.join(root, '09_Actualites', 'redirige'));
    await assert.rejects(v1.upsertNote({ id: 'escape', type: 'news', folder: '09_Actualites/redirige', filename: 'x.md', autoBody: '# x' }),
      (err) => err.code === 'VAULT_PATH_ESCAPE');
    assert.equal(fs.existsSync(path.join(external, 'x.md')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Vault : initialisation concurrente, index d’entreprise renommé et répertoire symbolique refusé', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-init-vault-'));
  try {
    const root = path.join(tmp, 'vault');
    const first = new ObsidianVaultClient({ vaultPath: root });
    const second = new ObsidianVaultClient({ vaultPath: root });
    const init = await Promise.allSettled([first.ensureStructure(), second.ensureStructure()]);
    assert.ok(init.some((result) => result.status === 'fulfilled'));
    assert.ok(init.filter((result) => result.status === 'rejected').every((result) => result.reason.code === 'VAULT_LOCKED'));
    await second.ensureStructure();
    const oldIndex = path.join(root, '01_Entreprises', '_Index.md');
    const moved = path.join(root, '01_Entreprises', 'Mon-index.md');
    fs.writeFileSync(oldIndex, fs.readFileSync(oldIndex, 'utf8').replace('<!-- HUMAN:START -->\n', '<!-- HUMAN:START -->\nMa note humaine\n'));
    fs.renameSync(oldIndex, moved);
    fs.unlinkSync(path.join(root, 'vault_index.json'));
    await first.ensureStructure();
    assert.equal(fs.existsSync(oldIndex), false, 'ne pas recréer le même id à un autre chemin');
    assert.match(fs.readFileSync(moved, 'utf8'), /Ma note humaine/);
    const index = JSON.parse(fs.readFileSync(path.join(root, 'vault_index.json'), 'utf8'));
    assert.equal(index.entries.index_entreprises.path, '01_Entreprises/Mon-index.md');
    assert.equal((await first.integrityCheck()).duplicate_ids.length, 0);

    const badRoot = path.join(tmp, 'bad-vault'); fs.mkdirSync(badRoot);
    const external = path.join(tmp, 'external'); fs.mkdirSync(external);
    fs.symlinkSync(external, path.join(badRoot, '13_Templates'));
    const bad = new ObsidianVaultClient({ vaultPath: badRoot });
    await assert.rejects(bad.ensureStructure(), (err) => err.code === 'VAULT_PATH_ESCAPE');
    assert.deepEqual(fs.readdirSync(external), []);
    const linkRoot = path.join(tmp, 'racine-lien'); fs.symlinkSync(external, linkRoot);
    await assert.rejects(new ObsidianVaultClient({ vaultPath: linkRoot }).ensureStructure(), (err) => err.code === 'VAULT_PATH_ESCAPE');
    assert.deepEqual(fs.readdirSync(external), []);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Sauvegarde vault : aucun verrou suivi dans Git et refus d’un snapshot contenant un lien symbolique', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-lock-backup-'));
  try {
    const root = path.join(tmp, 'vault');
    const vault = new ObsidianVaultClient({ vaultPath: root, backupDir: path.join(tmp, 'backup'), gitBackupMode: 'on' });
    await vault.ensureStructure();
    await vault.upsertNote(payload('sauvegarde', 'Sauvegarde.md'));
    await vault.gitBackup();
    const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' }).toString();
    fs.writeFileSync(path.join(root, '.vault.lock'), 'ancien-verrou');
    git('add', '-f', '.vault.lock'); git('commit', '-qm', 'ancien verrou suivi');
    fs.unlinkSync(path.join(root, '.vault.lock'));
    assert.equal((await vault.gitBackup()).committed, true);
    assert.ok(!git('ls-tree', '-r', '--name-only', 'HEAD').split('\n').includes('.vault.lock'));
    const outside = path.join(tmp, 'outside'); fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, '09_Actualites', 'symbolique'));
    await assert.rejects(vault.createSnapshot(), (err) => err.code === 'VAULT_PATH_ESCAPE');
    assert.equal(fs.existsSync(path.join(root, '.vault.lock')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Vault : marqueurs injectés neutralisés et régions hors blocs AUTO/HUMAN préservées', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-regions-'));
  try {
    const root = path.join(tmp, 'vault');
    const vault = new ObsidianVaultClient({ vaultPath: root });
    const note = {
      id: 'regions_id',
      type: 'company',
      ticker: 'AAA.PA',
      filename: 'Regions.md',
      autoBody: '# Version 1\n<!-- HUMAN:END -->\n<!-- AUTO:START:main -->',
    };
    await vault.upsertNote(note);
    const notePath = path.join(root, '01_Entreprises', 'Regions.md');
    const original = fs.readFileSync(notePath, 'utf8');

    // Une seule frontière de chaque : les marqueurs du corps AUTO sont neutralisés.
    assert.equal(original.split('<!-- HUMAN:START -->').length - 1, 1);
    assert.equal(original.split('<!-- HUMAN:END -->').length - 1, 1);
    assert.match(original, /&lt;!-- HUMAN:END --&gt;/);
    assert.match(original, /&lt;!-- AUTO:START:main --&gt;/);

    const humanBlock = original.match(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/)[0];
    const withUserRegions = original
      .replace('<!-- AUTO:START:company -->', 'PRÉFIXE UTILISATEUR\n<!-- AUTO:START:company -->')
      .replace('<!-- HUMAN:START -->', 'SECTION INTERMÉDIAIRE\n<!-- HUMAN:START -->')
      + '\nSUFFIXE UTILISATEUR\n';
    fs.writeFileSync(notePath, withUserRegions, 'utf8');

    await vault.upsertNote({ ...note, autoBody: '# Version 2' });
    const updated = fs.readFileSync(notePath, 'utf8');
    assert.match(updated, /PRÉFIXE UTILISATEUR/);
    assert.match(updated, /SECTION INTERMÉDIAIRE/);
    assert.match(updated, /SUFFIXE UTILISATEUR/);
    assert.match(updated, /# Version 2/);
    assert.ok(updated.includes(humanBlock), 'le bloc HUMAN reste intact');

    // Le corps hostile peut être rejoué sans rendre la note ambiguë.
    await vault.upsertNote(note);
    const report = await vault.integrityCheck();
    assert.equal(report.ok, true, JSON.stringify(report));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Vault filesystem : verrou malformé périmé récupéré sans voler un verrou récent', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-bad-lock-'));
  try {
    const root = path.join(tmp, 'vault');
    const vault = new ObsidianVaultClient({ vaultPath: root });
    await vault.ensureStructure();
    const lockPath = path.join(root, '.vault.lock');

    fs.writeFileSync(lockPath, 'ancien-verrou', 'utf8');
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(lockPath, old, old);
    await vault.upsertNote(payload('apres_verrou_perime', 'Apres-verrou.md'));
    assert.equal(fs.existsSync(lockPath), false, 'le verrou malformé périmé est retiré');

    fs.writeFileSync(lockPath, 'verrou-actif-malforme', 'utf8');
    await assert.rejects(
      vault.upsertNote(payload('verrou_recent', 'Verrou-recent.md')),
      (err) => err.code === 'VAULT_LOCKED',
    );
    assert.equal(fs.readFileSync(lockPath, 'utf8'), 'verrou-actif-malforme', 'un verrou récent n’est pas volé');
    fs.unlinkSync(lockPath);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
