import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { ObsidianVaultClient, VAULT_FOLDERS, extractBlock, parseFrontmatter } from '../src/vault/vaultClient.js';
import { FsVaultStorage } from '../src/vault/storage.js';
import { auditVault } from '../src/vault/audit.js';
import { DASHBOARD_SPECS, HUB_SPECS, TEMPLATE_SPECS, STANDARD_FRONTMATTER_KEYS, renderBaseBlock } from '../src/vault/organisation.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HUMAN_RE = /<!-- HUMAN:START -->[\s\S]*?<!-- HUMAN:END -->/;
const LEGACY_FOLDERS = [
  '00_Inbox', '01_Entreprises', '02_Historique', '03_Resultats', '04_Dividendes', '05_Previsions', '06_Recommandations',
  '07_Strategies', '08_Macro_Secteurs', '09_Actualites', '10_Discord', '11_Apprentissage', '12_Rapports_Hebdo',
  '13_Templates', '14_Attachments', '15_Journal',
];

function walk(dir, prefix = '') {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...walk(path.join(dir, ent.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

function snapshot(vaultPath, { markdownOnly = false } = {}) {
  const out = new Map();
  for (const rel of walk(vaultPath)) {
    if (markdownOnly && !rel.endsWith('.md')) continue;
    out.set(rel, crypto.createHash('sha256').update(fs.readFileSync(path.join(vaultPath, rel))).digest('hex'));
  }
  return out;
}

function vaultHash(vaultPath) {
  const h = crypto.createHash('sha256');
  for (const [rel, digest] of snapshot(vaultPath)) h.update(`${rel}\0${digest}\n`);
  for (const rel of walk(vaultPath)) h.update(`${rel}:${fs.statSync(path.join(vaultPath, rel)).mtimeMs}\n`);
  return h.digest('hex');
}

function wikilinkTargets(markdown) {
  return [...markdown.matchAll(/\[\[([^[\]]+)\]\]/g)].map((m) => m[1].split('|')[0]);
}

function tmpVault() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-orga-'));
  return { tmp, vaultPath: path.join(tmp, 'vault') };
}

test('Organisation : accueil, cartes et modèles créés de façon additive, liens tous résolus, frontmatter standard', async () => {
  const { tmp, vaultPath } = tmpVault();
  const db = openDatabase(path.join(tmp, 'orga.db'));
  try {
    migrateUp(db);
    seedDatabase(db);
    const vault = new ObsidianVaultClient({ vaultPath, db });
    const res = await vault.syncAllFromDb(db);
    assert.deepEqual(res.navigation.errors, []);

    // Les 16 dossiers historiques sont intacts ; 00_Home est un ajout.
    for (const folder of LEGACY_FOLDERS) assert.ok(VAULT_FOLDERS.includes(folder) && fs.statSync(path.join(vaultPath, folder)).isDirectory(), folder);
    assert.ok(VAULT_FOLDERS.includes('00_Home'));
    assert.ok(fs.existsSync(path.join(vaultPath, '01_Entreprises', 'AIR.PA.md')), 'chemins existants inchangés');

    const home = fs.readFileSync(path.join(vaultPath, '00_Home', 'MOC--Accueil.md'), 'utf8');
    for (const hub of HUB_SPECS) {
      const rel = `00_Home/${hub.filename}`;
      assert.ok(fs.existsSync(path.join(vaultPath, rel)), rel);
      assert.ok(home.includes(`[[00_Home/${hub.filename.slice(0, -3)}|`), `accueil -> ${hub.id}`);
    }
    for (const tpl of TEMPLATE_SPECS) {
      const raw = fs.readFileSync(path.join(vaultPath, '13_Templates', tpl.filename), 'utf8');
      assert.match(raw, /^---\nid: "\{\{title\}\}"\ntype: /);
      assert.equal(raw.split('<!-- HUMAN:START -->').length, 2);
    }
    assert.equal(TEMPLATE_SPECS.length, 11);

    // Chaque wikilink généré pointe vers un fichier existant (aucun lien artificiel).
    for (const file of fs.readdirSync(path.join(vaultPath, '00_Home'))) {
      const raw = fs.readFileSync(path.join(vaultPath, '00_Home', file), 'utf8');
      const { meta } = parseFrontmatter(raw);
      for (const key of STANDARD_FRONTMATTER_KEYS) assert.notEqual(meta[key], undefined, `${file} : ${key}`);
      assert.equal(meta.type, 'moc');
      for (const target of wikilinkTargets(raw)) assert.ok(fs.existsSync(path.join(vaultPath, `${target}.md`)), `${file} -> ${target}`);
    }
    const companies = fs.readFileSync(path.join(vaultPath, '00_Home', 'MOC--Entreprises.md'), 'utf8');
    assert.ok(companies.includes('[[01_Entreprises/AIR.PA|AIR.PA]]'));
    const decisions = fs.readFileSync(path.join(vaultPath, '00_Home', 'MOC--Decisions-ADR.md'), 'utf8');
    assert.ok(decisions.includes('[[13_Templates/TEMPLATE--decision-architecture|'), 'aucune ADR : seul le modèle existant est proposé');

    const integrity = await vault.integrityCheck();
    assert.equal(integrity.ok, true, JSON.stringify(integrity));
    const audit = await auditVault(new FsVaultStorage(vaultPath));
    assert.equal(audit.counts.broken_links, 0, JSON.stringify(audit.broken_links));
    assert.equal(audit.counts.orphan_notes, 0, JSON.stringify(audit.orphan_notes));
    assert.equal(audit.counts.incomplete_frontmatter, 0, JSON.stringify(audit.incomplete_frontmatter));

    // Double sync : cartes et modèles identiques octet pour octet, aucun doublon.
    const before = snapshot(vaultPath, { markdownOnly: true });
    const again = await vault.syncAllFromDb(db);
    assert.ok(again.navigation.hubs.every((h) => h.status === 'unchanged'), JSON.stringify(again.navigation.hubs));
    assert.equal(again.navigation.templates.created.length, 0);
    const after = snapshot(vaultPath, { markdownOnly: true });
    assert.deepEqual([...after.keys()], [...before.keys()], 'aucun fichier créé ni supprimé');
    for (const [rel, digest] of before) {
      if (rel.startsWith('00_Home/') || rel.startsWith('13_Templates/')) assert.equal(after.get(rel), digest, rel);
    }
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Organisation : blocs HUMAN des cartes et modèles édités par un utilisateur préservés octet pour octet', async () => {
  const { tmp, vaultPath } = tmpVault();
  try {
    const vault = new ObsidianVaultClient({ vaultPath });
    await vault.upsertNote({ id: 'co_alpha', type: 'company', ticker: 'ALP.PA', filename: 'ALP.PA.md', tags: ['entreprise'], autoBody: '# ALP.PA' });
    await vault.buildNavigation();

    const homePath = path.join(vaultPath, '00_Home', 'MOC--Accueil.md');
    const hubPath = path.join(vaultPath, '00_Home', 'MOC--Intelligence-Marche.md');
    const tplPath = path.join(vaultPath, '13_Templates', 'TEMPLATE--recherche.md');
    const humanHome = '\nMes raccourcis — accents éàü, émoji ✅, § et [[ALP.PA]] conservés.\n  indentation   et espaces finaux   \n';
    const humanHub = '\nVeille personnelle : ne pas toucher.\r\nFin de ligne Windows incluse.\n';
    fs.writeFileSync(homePath, fs.readFileSync(homePath, 'utf8').replace(HUMAN_RE, `<!-- HUMAN:START -->${humanHome}<!-- HUMAN:END -->`), 'utf8');
    fs.writeFileSync(hubPath, fs.readFileSync(hubPath, 'utf8').replace(HUMAN_RE, `<!-- HUMAN:START -->${humanHub}<!-- HUMAN:END -->`), 'utf8');
    const tplEdited = fs.readFileSync(tplPath, 'utf8')
      .replace('## Méthode', '## Méthode (adaptée par moi)')
      .replace(HUMAN_RE, '<!-- HUMAN:START -->\nMa checklist de recherche.\n<!-- HUMAN:END -->');
    fs.writeFileSync(tplPath, tplEdited, 'utf8');
    const homeBytes = fs.readFileSync(homePath);

    // Sans changement de contenu : rien n'est réécrit.
    const second = await vault.buildNavigation();
    assert.ok(second.hubs.every((h) => h.status === 'unchanged'), JSON.stringify(second.hubs));
    assert.deepEqual(fs.readFileSync(homePath), homeBytes);
    assert.equal(fs.readFileSync(tplPath, 'utf8'), tplEdited, 'modèle édité jamais réécrit');

    // Avec une nouvelle note : la carte est régénérée, le bloc HUMAN reste identique.
    await vault.upsertNote({ id: 'news_beta', type: 'news', ticker: 'ALP.PA', filename: 'NEWS--2026-12-10--beta.md', links: ['ALP.PA'], tags: ['actualite'], autoBody: '# Bêta\n[[ALP.PA]]' });
    const third = await vault.buildNavigation();
    assert.equal(third.hubs.find((h) => h.id === 'moc_intelligence').status, 'written');
    const hubAfter = fs.readFileSync(hubPath, 'utf8');
    assert.ok(hubAfter.includes('[[09_Actualites/NEWS--2026-12-10--beta|'));
    assert.equal(extractBlock(hubAfter, '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), humanHub);
    assert.equal(extractBlock(fs.readFileSync(homePath, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), humanHome);
    assert.equal(fs.readFileSync(tplPath, 'utf8'), tplEdited);

    // Un modèle supprimé est recréé, sans doublon ; les autres restent intacts.
    fs.rmSync(path.join(vaultPath, '13_Templates', 'TEMPLATE--depot.md'));
    const fourth = await vault.buildNavigation();
    assert.deepEqual(fourth.templates.created, ['13_Templates/TEMPLATE--depot.md']);
    assert.equal(fs.readdirSync(path.join(vaultPath, '13_Templates')).filter((f) => f.endsWith('.md')).length, TEMPLATE_SPECS.length + 1);
    assert.equal(fs.readdirSync(path.join(vaultPath, '00_Home')).length, HUB_SPECS.length + 2, 'zéro doublon de carte (cartes + accueil + tableaux de bord)');

    const integrity = await vault.integrityCheck();
    assert.equal(integrity.ok, true, JSON.stringify(integrity));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Organisation : une carte au bloc HUMAN invalide est signalée sans écriture ni blocage', async () => {
  const { tmp, vaultPath } = tmpVault();
  try {
    const vault = new ObsidianVaultClient({ vaultPath });
    await vault.buildNavigation();
    const hubPath = path.join(vaultPath, '00_Home', 'MOC--Rapports-Journal.md');
    const broken = fs.readFileSync(hubPath, 'utf8').replace('<!-- HUMAN:END -->', '');
    fs.writeFileSync(hubPath, broken, 'utf8');
    await vault.upsertNote({ id: 'post_x', type: 'journal', filename: 'POST--x.md', tags: ['journal'], autoBody: '# Billet' });
    const res = await vault.buildNavigation();
    assert.deepEqual(res.errors.map((e) => [e.id, e.code]), [['moc_rapports', 'VAULT_HUMAN_BLOCK_INVALID']]);
    assert.equal(fs.readFileSync(hubPath, 'utf8'), broken, 'aucune écriture sur une note ambiguë');
    assert.ok(!fs.readFileSync(path.join(vaultPath, '00_Home', 'MOC--Accueil.md'), 'utf8').includes('MOC--Rapports-Journal|'), "l'accueil ne lie pas une carte non régénérée");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Audit vault : détecte liens cassés, orphelines, frontmatter absent, doublons et notes vides — sans jamais écrire', async () => {
  const { tmp, vaultPath } = tmpVault();
  try {
    const vault = new ObsidianVaultClient({ vaultPath });
    await vault.upsertNote({ id: 'co_alpha', type: 'company', ticker: 'ALP.PA', filename: 'ALP.PA.md', tags: ['entreprise'], autoBody: '# ALP.PA\n\n[[NOTE-ABSENTE]]' });
    await vault.buildNavigation();
    // Notes plantées APRÈS la navigation : elles ne sont liées par aucune carte.
    fs.writeFileSync(path.join(vaultPath, '09_Actualites', 'sans-frontmatter.md'), 'Texte libre sans frontmatter.\n', 'utf8');
    fs.writeFileSync(path.join(vaultPath, '15_Journal', 'vide.md'), '---\nid: note_vide\ntype: journal\n---\n## Titre seul\n<!-- commentaire -->\n', 'utf8');
    fs.writeFileSync(path.join(vaultPath, '15_Journal', 'ALP.PA.md'), '---\nid: co_alpha\ntype: journal\n---\nCopie manuelle.\n', 'utf8');
    fs.writeFileSync(path.join(vaultPath, '15_Journal', 'genere.md'), '---\nid: genere_incomplet\ntype: news\ngenerated_by: test\n---\nContenu.\n', 'utf8');
    fs.writeFileSync(path.join(vaultPath, '13_Templates', 'Mon-modele.md'), '# {{title}}\n[[CIBLE-FICTIVE]]\n', 'utf8');

    const beforeHash = vaultHash(vaultPath);
    const report = await auditVault(new FsVaultStorage(vaultPath));
    assert.equal(vaultHash(vaultPath), beforeHash, "l'audit ne modifie aucun fichier");
    assert.equal(fs.existsSync(path.join(vaultPath, '.vault.lock')), false);

    assert.equal(report.read_only, true);
    assert.equal(report.ok, false);
    assert.deepEqual(report.broken_links, [{ from: '01_Entreprises/ALP.PA.md', target: 'NOTE-ABSENTE' }], 'les modèles et leurs placeholders sont ignorés');
    assert.ok(report.orphan_notes.includes('09_Actualites/sans-frontmatter.md'));
    assert.ok(report.orphan_notes.includes('15_Journal/vide.md'));
    assert.ok(!report.orphan_notes.includes('01_Entreprises/ALP.PA.md'), 'liée par la carte Entreprises');
    assert.ok(!report.orphan_notes.includes('00_Home/MOC--Accueil.md'), "l'accueil est la racine");
    assert.deepEqual(report.missing_frontmatter, ['09_Actualites/sans-frontmatter.md']);
    assert.deepEqual(report.empty_notes, ['15_Journal/vide.md']);
    assert.deepEqual(report.duplicate_ids, [{ id: 'co_alpha', files: ['01_Entreprises/ALP.PA.md', '15_Journal/ALP.PA.md'] }]);
    assert.deepEqual(report.duplicate_titles, [{ title: 'alp.pa', files: ['01_Entreprises/ALP.PA.md', '15_Journal/ALP.PA.md'] }]);
    assert.deepEqual(report.incomplete_frontmatter, [{ file: '15_Journal/genere.md', missing: ['created', 'updated', 'source', 'tags'] }]);

    // CLI : JSON sur stdout, code de sortie 0, vault inchangé.
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'vault-audit.js'), '--vault', vaultPath], {
      cwd: ROOT, encoding: 'utf8', env: { ...process.env, OBSIDIAN_REST_URL: '', OBSIDIAN_REST_KEY: '' },
    });
    const cli = JSON.parse(out);
    assert.equal(cli.mode, 'filesystem');
    assert.equal(cli.counts.broken_links, 1);
    assert.equal(cli.counts.missing_frontmatter, 1);
    assert.equal(vaultHash(vaultPath), beforeHash, 'la CLI ne modifie aucun fichier');

    // Vault absent : rapport d'erreur, aucun dossier créé.
    const missing = path.join(tmp, 'inexistant');
    const absent = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'vault-audit.js'), '--vault', missing], { cwd: ROOT, encoding: 'utf8' }));
    assert.equal(absent.ok, false);
    assert.match(absent.error, /introuvable/);
    assert.equal(fs.existsSync(missing), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Tableaux de bord Bases : structure YAML attendue, modèles et cartes exclus, comptes issus de l’index, lien depuis l’accueil', async () => {
  for (const spec of DASHBOARD_SPECS) {
    const lines = renderBaseBlock(spec).split('\n');
    assert.equal(lines[0], '```base');
    assert.equal(lines.at(-1), '```');
    // Indentation YAML par multiples de 2, aucune tabulation ; filtres d'exclusion présents pour chaque tableau.
    assert.ok(lines.slice(1, -1).every((l) => !l.includes('\t') && (l.length - l.trimStart().length) % 2 === 0), spec.key);
    assert.ok(lines.includes('        - file.inFolder("13_Templates")') && lines.includes('        - file.inFolder("00_Home")'));
    for (const type of spec.types) assert.ok(lines.includes(`        - ${JSON.stringify(`type == "${type}"`)}`), `${spec.key}:${type}`);
    assert.ok(lines.includes(`      property: note.${spec.groupBy}`));
    for (const column of spec.columns) assert.ok(lines.includes(`      - note.${column}`), `${spec.key}:${column}`);
  }
  const { tmp, vaultPath } = tmpVault();
  try {
    const vault = new ObsidianVaultClient({ vaultPath });
    await vault.upsertNote({ id: 'news_a', type: 'news', ticker: 'ALP.PA', filename: 'NEWS--a.md', tags: ['actualite'], autoBody: '# A' });
    await vault.upsertNote({ id: 'news_b', type: 'news', ticker: 'ALP.PA', filename: 'NEWS--b.md', tags: ['actualite'], autoBody: '# B' });
    const first = await vault.buildNavigation();
    assert.equal(first.hubs.find((h) => h.id === 'moc_tableaux_de_bord').status, 'written');
    const dash = fs.readFileSync(path.join(vaultPath, '00_Home', 'MOC--Tableaux-de-bord.md'), 'utf8');
    assert.match(dash, /## Intelligence de marché \(2\)/);
    assert.match(dash, /`news` 2/);
    assert.doesNotMatch(dash, /`project` [1-9]/, 'les modèles (type project) ne sont pas comptés');
    assert.match(fs.readFileSync(path.join(vaultPath, '00_Home', 'MOC--Accueil.md'), 'utf8'), /\[\[00_Home\/MOC--Tableaux-de-bord\|Tableaux de bord\]\]/);
    const again = await vault.buildNavigation();
    assert.equal(again.hubs.find((h) => h.id === 'moc_tableaux_de_bord').status, 'unchanged', 'idempotent');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
