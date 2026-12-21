import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { ObsidianVaultClient, extractBlock } from '../src/vault/vaultClient.js';

function countMarkdownFiles(dir) {
  let count = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || ent.name === '13_Templates') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) count += countMarkdownFiles(full);
    else if (ent.name.endsWith('.md')) count += 1;
  }
  return count;
}

test('Vault Obsidian : double sync -> zéro doublon, édition HUMAN préservée sur 3 cycles, conflit détecté, file de reprise & backup Git', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-'));
  const db = openDatabase(path.join(tmp, 'test.db'));
  const vaultPath = path.join(tmp, 'Méridien-Vault');
  const backupDir = path.join(tmp, 'backups');

  try {
    migrateUp(db);
    seedDatabase(db);
    const vault = new ObsidianVaultClient({ vaultPath, backupDir, db, gitBackupMode: 'on' });
    await vault.ensureStructure();

    // 1. Double exécution de sync -> ZÉRO doublon
    await vault.syncAllFromDb(db);
    const countAfter1 = countMarkdownFiles(vaultPath);
    assert.ok(countAfter1 > 20, 'Des notes doivent être générées');

    await vault.syncAllFromDb(db);
    const countAfter2 = countMarkdownFiles(vaultPath);
    assert.equal(countAfter2, countAfter1, 'Double sync ne doit créer aucun doublon');

    const integrity1 = await vault.integrityCheck();
    assert.equal(integrity1.ok, true);
    assert.equal(integrity1.duplicate_ids.length, 0);

    // 2. Édition humaine dans un bloc HUMAN survit octet pour octet à 3 cycles de sync
    const airNotePath = path.join(vaultPath, '01_Entreprises', 'AIR.PA.md');
    const humanNoteExact = '\nNote personnelle critique : vérifier cadence A320 à Toulouse — émoji §€ 100% préservé.\nLigne 2 intacte.\n';
    const rawAir = fs.readFileSync(airNotePath, 'utf8');
    const editedAir = rawAir.replace(
      /<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/,
      `<!-- HUMAN:START -->${humanNoteExact}<!-- HUMAN:END -->`
    );
    fs.writeFileSync(airNotePath, editedAir, 'utf8');

    for (let cycle = 1; cycle <= 3; cycle++) {
      await vault.syncAllFromDb(db);
      const after = fs.readFileSync(airNotePath, 'utf8');
      const extracted = extractBlock(after, '<!-- HUMAN:START -->', '<!-- HUMAN:END -->');
      assert.equal(extracted, humanNoteExact, `Le bloc HUMAN doit être préservé octet pour octet (cycle ${cycle})`);
    }

    // 3. Conflit sur modification manuelle d'un bloc AUTO -> journalisé dans 00_Inbox/conflicts/ sans perdre HUMAN
    const beforeConflict = fs.readFileSync(airNotePath, 'utf8');
    const tamperedAuto = beforeConflict.replace('<!-- AUTO:START:company -->\n', '<!-- AUTO:START:company -->\nMODIFICATION_MANUELLE_AUTO\n');
    fs.writeFileSync(airNotePath, tamperedAuto, 'utf8');

    const upsertRes = await vault.upsertNote({
      id: 'co_AIR_PA',
      type: 'company',
      ticker: 'AIR.PA',
      filename: 'AIR.PA.md',
      autoBody: '# AIR.PA — Mise à jour moteur après conflit',
    });
    assert.equal(upsertRes.conflict, true, 'Le conflit sur bloc AUTO doit être détecté');
    const conflictFiles = fs.readdirSync(path.join(vaultPath, '00_Inbox', 'conflicts'));
    assert.ok(conflictFiles.some((f) => f.startsWith('CONFLICT--')), 'Un fichier de conflit doit être créé dans 00_Inbox/conflicts/');
    const afterConflictHuman = extractBlock(fs.readFileSync(airNotePath, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->');
    assert.equal(afterConflictHuman, humanNoteExact, 'Le bloc HUMAN doit survivre même en cas de conflit AUTO');

    // 4. Vault verrouillé -> écriture mise en file persistante vault_queue -> rejouée proprement
    vault.simulateUnavailable = true;
    const queuedRes = await vault.upsertNote({
      id: 'news_queued_test',
      type: 'news',
      ticker: 'AIR.PA',
      filename: 'NEWS--2026-12-01--queued.md',
      autoBody: '# Note écrite pendant verrouillage',
    });
    assert.equal(queuedRes.queued, true);
    assert.equal(vault.getStatus().pending_writes, 1);

    vault.simulateUnavailable = false;
    const replay = await vault.replayQueue();
    assert.equal(replay.replayed, 1);
    assert.equal(replay.remaining, 0);
    assert.ok(fs.existsSync(path.join(vaultPath, '09_Actualites', 'NEWS--2026-12-01--queued.md')));

    // 5. Git backup & snapshot quotidien
    const gitRes = await vault.gitBackup();
    assert.equal(gitRes.committed, true);
    assert.ok(gitRes.files > 0);
    const snap = await vault.createSnapshot();
    assert.equal(snap.created, true);
    assert.ok(fs.existsSync(snap.path));
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Vault : resynchronisation sans changement → aucune note réécrite ; index modifié hors processus → cache invalidé', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-cache-'));
  const db = openDatabase(path.join(tmp, 'test.db'));
  const vaultPath = path.join(tmp, 'Méridien-Vault');
  try {
    migrateUp(db);
    seedDatabase(db);
    const vault = new ObsidianVaultClient({ vaultPath, backupDir: path.join(tmp, 'bk'), db });
    await vault.syncAllFromDb(db);

    const writes = [];
    const originalWrite = vault.storage.write.bind(vault.storage);
    vault.storage.write = async (rel, content) => { writes.push(rel); return originalWrite(rel, content); };
    const airPath = path.join(vaultPath, '01_Entreprises', 'AIR.PA.md');
    const before = fs.readFileSync(airPath, 'utf8');
    await vault.syncAllFromDb(db);
    assert.deepEqual(writes.filter((rel) => rel.endsWith('.md')), [], 'aucune note réécrite lors d’une resynchronisation identique');
    assert.equal(fs.readFileSync(airPath, 'utf8'), before, 'champ updated stable : fichier identique octet pour octet');

    // Un autre processus (ou un humain) réécrit l'index : l'entrée retirée doit être relue, pas servie du cache.
    const indexPath = path.join(vaultPath, 'vault_index.json');
    const contextBefore = await vault.getCompanyContext('AIR.PA');
    const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const airEntry = Object.values(idx.entries).find((e) => e.path === '01_Entreprises/AIR.PA.md');
    assert.ok(airEntry, 'entrée AIR.PA indexée');
    delete idx.entries[airEntry.id];
    fs.writeFileSync(`${indexPath}.ext`, JSON.stringify(idx));
    fs.renameSync(`${indexPath}.ext`, indexPath);
    const contextAfter = await vault.getCompanyContext('AIR.PA');
    assert.equal(contextAfter.total_related_notes, contextBefore.total_related_notes - 1,
      'le contexte reflète l’index modifié hors processus (cache invalidé par l’empreinte du fichier)');
    const reread = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    assert.equal(reread.entries[airEntry.id], undefined, 'la lecture n’a pas réécrit l’index depuis un cache périmé');

    // L'upsert suivant voit l'entrée manquante, reconstruit l'index et ne crée aucun doublon.
    await vault.syncAllFromDb(db);
    const integrity = await vault.integrityCheck();
    assert.equal(integrity.duplicate_ids.length, 0);
    const finalIdx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    assert.equal(finalIdx.entries[airEntry.id]?.path, '01_Entreprises/AIR.PA.md');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Vault : un secteur exposé sans société suivie est cité en texte, jamais lié (aucun lien cassé)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-vault-sector-'));
  const db = openDatabase(path.join(tmp, 'test.db'));
  try {
    migrateUp(db);
    seedDatabase(db);
    db.prepare(`INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
      VALUES ('m_fantome', 'Taux', 'Indicateur fantôme', 1.5, '%', '2026-12', 'hausse', 30, 'moyen', ?, 'fixture:macro', 1, 'x', 'x')`)
      .run(JSON.stringify(['Secteur Fantôme']));
    const vault = new ObsidianVaultClient({ vaultPath: path.join(tmp, 'vault'), backupDir: path.join(tmp, 'bk'), db });
    await vault.syncAllFromDb(db);
    const integrity = await vault.integrityCheck();
    assert.equal(integrity.broken_links_count, 0, JSON.stringify(integrity.broken_links));
    const macroDir = path.join(tmp, 'vault', '08_Macro_Secteurs');
    const note = fs.readdirSync(macroDir).map((f) => fs.readFileSync(path.join(macroDir, f), 'utf8')).find((c) => c.includes('Indicateur fantôme'));
    assert.match(note, /Secteur Fantôme \(secteur non suivi\)/);
    assert.doesNotMatch(note, /\[\[SECTEUR--secteur-fantome\]\]/);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
