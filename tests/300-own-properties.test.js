import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { splitManagedNote } from '../src/vault/managedNote.js';
import { ObsidianVaultClient, ownProperties, parseFrontmatter } from '../src/vault/vaultClient.js';
import { rng } from './helpers/market-fixture.js';

/**
 * A person who writes everywhere in their notes, while AEGIS writes them again. Of 916 words typed at random on 25 December 2026, 241 were lost: the properties and the tags added to a note,
 * and the first of two changes made on the same day to the part that AEGIS manages.
 */
const folder = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-own-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const open = (dir) => new ObsidianVaultClient({ vaultPath: path.join(dir, 'v'), backupDir: path.join(dir, 'b') });
const files = (dir) => fs.readdirSync(path.join(dir, 'v'), { recursive: true }).filter((name) => name.endsWith('.md')).map((name) => path.join(dir, 'v', name));
const forecast = (more = {}) => ({ id: 'fc_1', type: 'forecast', filename: 'FC.md', autoBody: '# Forecast\nfirst', tags: ['prevision', 'air.pa', 'open'], links: ['AIR.PA'], status: 'open', ...more });
const edit = (file, change) => fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));
/** What Obsidian does to the whole front matter when one property is changed on the screen. */
const asObsidian = (text) => text.replace(/^---\n[\s\S]*?\n---/, (head) => head.replace(/^(\w+): (\[.+\])$/gm, (_, key, list) => [`${key}:`, ...JSON.parse(list).map((item) => `  - ${/[:#[\]{},"]/.test(item) ? JSON.stringify(item) : item}`)].join('\n')));

test('The properties of the user stay as they were written; those of AEGIS follow the note', async (t) => {
  const dir = folder(t); const vault = open(dir); const { path: rel } = await vault.upsertNote(forecast()); const file = path.join(dir, 'v', rel);
  const mine = 'note_perso: 4\n# a comment\nlivres:\n  - "Graham: l\'investisseur"\n  - Bogle\nresume: |\n  ligne: un\n\n  ligne deux';
  edit(file, (text) => text.replace('\nstatus: open', `\n${mine}\nstatus: closed_by_hand`).replace('tags: [', 'tags: ["a-relire", '));
  assert.deepEqual(ownProperties(fs.readFileSync(file, 'utf8')).join('\n'), mine);
  await vault.upsertNote(forecast({ autoBody: '# Forecast\nsecond', status: 'resolved', tags: ['prevision', 'air.pa', 'resolved'] }));
  const text = fs.readFileSync(file, 'utf8'); const { meta } = parseFrontmatter(text); assert.ok(text.includes(`\n${mine}\n---\n`), text.slice(0, 900));
  assert.deepEqual(meta.tags, ['prevision', 'air.pa', 'resolved', 'a-relire'], 'the state that has passed is not taken for a tag of the user'); assert.deepEqual(meta.auto_tags, ['prevision', 'air.pa', 'resolved']); assert.equal(meta.status, 'resolved');
  // The same update again writes nothing; a tag that the user takes away stays away.
  assert.equal((await vault.upsertNote(forecast({ autoBody: '# Forecast\nsecond', status: 'resolved', tags: ['prevision', 'air.pa', 'resolved'] }), { skipUnchanged: true })).unchanged, true); assert.equal(fs.readFileSync(file, 'utf8'), text);
  edit(file, (now) => now.replace(', "a-relire"', '')); await vault.upsertNote(forecast({ autoBody: '# Forecast\nthird' })); assert.deepEqual(parseFrontmatter(fs.readFileSync(file, 'utf8')).meta.tags, ['prevision', 'air.pa', 'open']);
});

test('A front matter written again by Obsidian is read in full, and a note of an earlier version loses only what AEGIS had written', async (t) => {
  const dir = folder(t); const vault = open(dir); const { path: rel } = await vault.upsertNote(forecast({ aliases: ['Airbus: 3M'] })); const file = path.join(dir, 'v', rel); const before = parseFrontmatter(fs.readFileSync(file, 'utf8')).meta;
  edit(file, asObsidian); assert.match(fs.readFileSync(file, 'utf8'), /\ntags:\n {2}- prevision\n/); const { meta } = parseFrontmatter(fs.readFileSync(file, 'utf8')); for (const key of ['links', 'tags', 'aliases', 'auto_tags', 'id', 'status']) assert.deepEqual(meta[key], before[key], key);
  assert.deepEqual(parseFrontmatter("---\ntags:\n- a\n-  'l''été'\n-\nempty:\nsource:\n  name: x\n  id: not-the-one\nid: n\n---\nbody").meta, { tags: ['a', "l'été"], empty: '', source: '', id: 'n' });
  edit(file, (text) => text.replace('\ntags:\n', '\ntags:\n  - mine\n').replace(/\nauto_tags:(\n {2}- .*)+/, '')); await vault.upsertNote(forecast({ autoBody: 'x', status: 'resolved', tags: ['prevision', 'air.pa', 'resolved'] }));
  assert.deepEqual(parseFrontmatter(fs.readFileSync(file, 'utf8')).meta.tags, ['prevision', 'air.pa', 'resolved', 'mine']);
});

/** Forms that Obsidian accepts, found by an independent review: a comment inside a list, brackets on several lines, a key between quotes, a text in place of a list. */
test('A front matter written in another way stays readable, and keeps what was added', async (t) => {
  const forms = [
    ['tags:\n  - prevision\n# mine\n  - perso', '# mine'], ['tags:\n  - prevision\n# mine: x\n  - perso # beside', '# mine: x\n# beside'], ['tags: [\n  prevision, # first\n  "perso"\n]', '# first'], ['"tags": [prevision, perso] # note', '# note'], ["'tags': ['prevision', 'perso']", ''], ['tags: prevision perso', ''], ['tags: prevision, perso', ''],
    ['tags:\n- prevision\n- perso\n"ma clé: longue": oui\nliste: [\n  un, # a ] here\n  deux\n]\nfin: "a # b"', '"ma clé: longue": oui\nliste: [\n  un, # a ] here\n  deux\n]\nfin: "a # b"'],
  ];
  for (const [form, kept] of forms) {
    const dir = folder(t); const vault = open(dir); const { path: rel } = await vault.upsertNote(forecast()); const file = path.join(dir, 'v', rel);
    edit(file, (text) => text.replace(/\ntags: .*/, () => `\n${form}`).replace(/\nauto_tags: .*/, '').replace('\nid: fc_1', "\n'id': 'fc_1'").replace(/\naliases: .*/, '\naliases: Mon Airbus, SE'));
    for (const autoBody of ['a', 'b', 'c']) await vault.upsertNote(forecast({ autoBody })); const text = fs.readFileSync(file, 'utf8'); const { meta } = parseFrontmatter(text);
    assert.deepEqual(meta.tags, ['prevision', 'air.pa', 'open', 'perso'], form); assert.deepEqual(meta.aliases, ['Mon Airbus, SE', 'fc_1'], form); assert.equal(text.slice(4, text.indexOf('\n---\n', 4)).split(/\nauto_hash: .*\n?/)[1], kept, form); assert.equal(text.match(/^["']?tags/gm).length, 1, form);
    assert.equal((await vault.upsertNote(forecast({ autoBody: 'c' }), { skipUnchanged: true })).unchanged, true, form);
  }
  assert.deepEqual(parseFrontmatter("---\ntags: ['Airbus, SE', l'avion, C# net]\na:b: 1\ntitre: l'eau # c\n---\n").meta, { tags: ['Airbus, SE', "l'avion", 'C# net'], 'a:b': 1, titre: "l'eau" });
});

test('Each change to the managed part is saved in its own file, once; line ends alone are not a change', async (t) => {
  const dir = folder(t); const vault = open(dir); const { path: rel } = await vault.upsertNote(forecast()); const file = path.join(dir, 'v', rel); const saved = () => files(dir).filter((name) => name.includes('CONFLICT')).map((name) => fs.readFileSync(name, 'utf8'));
  for (const word of ['one', 'two', 'two', 'three']) { edit(file, (text) => text.replace('first', `first\n${word} by hand`)); assert.equal((await vault.upsertNote(forecast())).conflict, true); }
  assert.equal(saved().length, 3, 'the same text twice is saved once'); for (const word of ['one', 'two', 'three']) assert.ok(saved().some((text) => text.includes(`${word} by hand`)), word);
  edit(file, (text) => text.replaceAll('\n', '\r\n')); assert.equal((await vault.upsertNote(forecast())).conflict, false); assert.equal(saved().length, 3);
});

test('Whatever is typed anywhere in a note is still in the folder after any sequence of updates', async (t) => {
  const PLACES = {
    personal: (text, word) => text.replace('<!-- HUMAN:START -->', `<!-- HUMAN:START -->\n${word}`), above: (text, word) => text.replace('<!-- AUTO:START', `${word}\n<!-- AUTO:START`), below: (text, word) => `${text}\n${word}\n`,
    managed: (text, word) => text.replace(/(<!-- AUTO:START:\w+ -->)/, `$1\n${word}`), between: (text, word) => text.replace(/(<!-- AUTO:END:\w+ -->)/, `$1\n${word}`), property: (text, word) => text.replace(/\n---/, `\nprop_${word}:\n  - ${word}\n---`),
    tag: (text, word) => text.replace(/\ntags: \[/, `\ntags: ["${word}", `).replace(/\ntags:\n/, `\ntags:\n  - ${word}\n`), alias: (text, word) => text.replace(/\naliases: \[/, `\naliases: ["${word}", `).replace(/\naliases:\n/, `\naliases:\n  - ${word}\n`),
  };
  for (let seed = 1; seed <= 4; seed += 1) {
    const dir = folder(t); let vault = open(dir); const random = rng(seed * 101); const pick = (list) => list[Math.floor(random() * list.length)]; const typed = [];
    const notes = ['fc_a', 'AIR.PA', `${'x'.repeat(70)}1`, `${'x'.repeat(70)}2`].map((id) => ({ id, type: 'forecast', filename: `${id}.md`, tags: ['a'] })); const update = (note) => vault.upsertNote({ ...note, autoBody: `text ${Math.floor(random() * 3)}`, status: pick(['open', 'resolved']) }, { skipUnchanged: random() < 0.5 }); for (const note of notes) await update(note);
    for (let k = 0; k < 40; k += 1) {
      const file = pick(files(dir).filter((name) => notes.some(({ id }) => parseFrontmatter(fs.readFileSync(name, 'utf8')).meta?.id === id))); const place = pick([...Object.keys(PLACES), 'obsidian', 'renamed', 'restart']); const word = `word${seed}x${k}z`;
      if (place === 'obsidian') edit(file, asObsidian); else if (place === 'renamed') fs.renameSync(file, path.join(path.dirname(file), `renamed ${k}.md`)); else if (place === 'restart') vault = open(dir); else { edit(file, (text) => PLACES[place](text, word)); typed.push({ word, place }); }
      if (random() < 0.7) await update(pick(notes)); const all = files(dir).map((name) => fs.readFileSync(name, 'utf8')).join('\n'); for (const { word: w, place: p } of typed) assert.ok(all.includes(w), `seed ${seed}, step ${k} (${place}): ${w}, typed in: ${p}`);
    }
  }
});

test('A note whose marks are damaged is refused, whichever mark it is; blocks side by side are not', () => {
  const [A, Z, H, E] = ['<!-- AUTO:START:x -->', '<!-- AUTO:END:x -->', '<!-- HUMAN:START -->', '<!-- HUMAN:END -->']; const split = (...parts) => splitManagedNote(parts.join('mine'), 'N.md');
  for (const parts of [[A, Z, H], [A, Z, E], [A, Z], [A, Z, E, H], [A, Z, H, H, E], [A, Z, H, E, E], [A, Z, H, E, H]]) assert.throws(() => split(...parts), { code: 'VAULT_HUMAN_BLOCK_INVALID' }, parts.join(' '));
  for (const parts of [[A, H, E], [Z, H, E], [H, E], [Z, A, H, E], [H, E, A, Z], [A, H, Z, E], [A, H, E, Z], [A, A, Z, H, E], [A, Z, Z, H, E], [A, '<!-- AUTO:END:y -->', H, E]]) assert.throws(() => split(...parts), { code: 'VAULT_LAYOUT_INVALID' }, parts.join(' '));
  assert.deepEqual(splitManagedNote(A + Z + H + E, 'N.md'), { prefix: '', middle: '', human: '', suffix: '', autoStart: A, auto: '' }); const { prefix, auto, middle, human, suffix } = splitManagedNote(`1${A}2${Z}3${H}4${E}5`, 'N.md'); assert.deepEqual([prefix, auto, middle, human, suffix], ['1', '2', '3', '4', '5']);
});
