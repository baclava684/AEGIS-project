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
    const vault = new ObsidianVaultClient({ vaultPath, backupDir, db });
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
