import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { ObsidianVaultClient, VAULT_FOLDERS, extractBlock } from '../src/vault/vaultClient.js';
import { ROOT_DIR } from '../src/config.js';
import { buildAdrNotes, buildDocumentNotes, buildRepositoryNotes, buildProviderNotes, syncTechnicalMemory, TECH_FOLDER, TECH_DOCUMENTS } from '../src/vault/techMemory.js';
import { PROVIDER_CATALOG } from '../src/ingestion/providerRegistry.js';

test('Mémoire technique : ADR et fournisseurs publiés dans 16_Technique, idempotents, HUMAN préservé, aucun secret', async () => {
  assert.ok(VAULT_FOLDERS.includes(TECH_FOLDER));
  const adrs = buildAdrNotes(ROOT_DIR);
  const adrFiles = fs.readdirSync(path.join(ROOT_DIR, 'docs', 'adr')).filter((f) => /^\d{3}-.*\.md$/.test(f));
  assert.equal(adrs.length, adrFiles.length, 'une note par ADR versionné');
  assert.ok(adrs.some((n) => n.id === 'adr_014' && n.status === 'accepted'));

  const secretLike = 'sk_test_valeur_qui_ne_doit_jamais_apparaitre';
  const keyed = PROVIDER_CATALOG.find((p) => p.auth_type === 'api_key');
  const views = [{ id: keyed.id, connection_state: 'untested', credential: { present: true, origin: 'stored', fingerprint: secretLike, last_test: null } }];
  const providers = buildProviderNotes(views);
  assert.equal(providers.length, PROVIDER_CATALOG.length);
  const keyedNote = providers.find((n) => n.id === `api_provider_${keyed.id}`);
  assert.match(keyedNote.autoBody, /présente \(origine : coffre chiffré\)/);
  assert.ok(!providers.some((n) => n.autoBody.includes(secretLike)), 'aucune empreinte ni valeur de clé écrite');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-tech-'));
  try {
    const vault = new ObsidianVaultClient({ vaultPath: path.join(tmp, 'vault'), backupDir: path.join(tmp, 'bk') });
    const fakeProviders = { list: () => views };
    const first = await syncTechnicalMemory(vault, { rootDir: ROOT_DIR, providers: fakeProviders });
    assert.equal(first.failed, 0);
    const docs = buildDocumentNotes(ROOT_DIR);
    assert.equal(docs.length, TECH_DOCUMENTS.length, 'chaque document d’état référencé existe dans le dépôt');
    const repos = buildRepositoryNotes(ROOT_DIR);
    assert.ok(repos.length >= 40, 'chaque dépôt évalué a sa note');
    assert.equal(new Set(repos.map((n) => n.id)).size, repos.length, 'identifiants uniques');
    assert.ok(repos.every((n) => ['integre', 'porte', 'idees', 'ecarte'].includes(n.status)));
    assert.equal(first.written, adrs.length + docs.length + repos.length + providers.length);

    const notePath = path.join(tmp, 'vault', TECH_FOLDER, 'ADR--014-vault-index-cache-and-quiet-resync.md');
    const human = '\nMa remarque sur cette décision.\n';
    fs.writeFileSync(notePath, fs.readFileSync(notePath, 'utf8').replace(/<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/, `<!-- HUMAN:START -->${human}<!-- HUMAN:END -->`));

    const second = await syncTechnicalMemory(vault, { rootDir: ROOT_DIR, providers: fakeProviders });
    assert.equal(second.written, 0, 'aucune réécriture sans changement');
    assert.equal(second.unchanged, first.written);
    assert.equal(extractBlock(fs.readFileSync(notePath, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), human);

    const integrity = await vault.integrityCheck();
    assert.equal(integrity.duplicate_ids.length, 0);
    await vault.buildNavigation();
    const moc = fs.readFileSync(path.join(tmp, 'vault', '00_Home', 'MOC--Decisions-ADR.md'), 'utf8');
    assert.match(moc, /ADR--014/, 'la carte « Décisions, ADR & technique » référence les ADR');
    assert.match(moc, /API--sec_edgar/, 'et les fournisseurs d’API');
    assert.match(moc, /SECURITE--Audit/, 'et l’audit de sécurité');
    assert.match(moc, /DEPOT--microsoft-qlib/, 'et les dépôts évalués');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
