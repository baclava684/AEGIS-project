#!/usr/bin/env node
/**
 * Registre de dépôts open source — rafraîchissement des métadonnées (outil de développement, hors runtime).
 *
 * Source : docs/oss/catalogue-input.tsv (numéro du cahier des charges, domaine, owner/repo ou @organisation).
 * Pour chaque dépôt, uniquement avec le CLI git (l'API GitHub n'est pas supposée disponible) :
 *   - existence et branche par défaut (`git ls-remote --symref`) ;
 *   - tags de version (`git ls-remote --tags --refs`) : nombre et plus récent par tri de version ;
 *   - clone superficiel sans blobs (`--depth 1 --filter=blob:none --no-checkout`) : commit et date du dernier
 *     commit, fichiers racine, langage principal présumé (manifestes), fichiers de licence lus et classés.
 * Rien n'est installé ni exécuté depuis ces dépôts. Les clones vont dans un répertoire temporaire, supprimés ensuite.
 * Sortie : docs/oss/registry.json (fusion : les champs saisis à la main — décision, scores, notes — sont conservés).
 *
 * Usage : node scripts/oss-registry-refresh.js [--only=owner/repo,...] [--concurrency=6]
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { classifyLicence } from './oss-licence.js';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INPUT = path.join(ROOT, 'docs/oss/catalogue-input.tsv');
const OUTPUT = path.join(ROOT, 'docs/oss/registry.json');
const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const only = arg('only', null)?.split(',');
const concurrency = Number(arg('concurrency', '6'));
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' };

async function git(args, opts = {}) {
  const { stdout } = await run('git', args, { env: GIT_ENV, maxBuffer: 64 * 1024 * 1024, timeout: 240_000, ...opts });
  return stdout;
}

function versionKey(tag) {
  const m = tag.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}

const MANIFESTS = [
  ['Cargo.toml', 'Rust'], ['go.mod', 'Go'], ['pyproject.toml', 'Python'], ['setup.py', 'Python'], ['package.json', 'JavaScript/TypeScript'],
  ['pom.xml', 'Java'], ['build.gradle', 'Java/Kotlin'], ['build.gradle.kts', 'Kotlin'], ['CMakeLists.txt', 'C/C++'], ['configure.ac', 'C'],
  ['pubspec.yaml', 'Dart'], ['mix.exs', 'Elixir'], ['composer.json', 'PHP'], ['Gemfile', 'Ruby'], ['DESCRIPTION', 'R'],
];

async function inspect(entry, workdir) {
  const base = { id: entry.id, domain: entry.domain, slug: entry.slug, url: `https://github.com/${entry.slug.replace(/^@/, '')}`, checked_at: new Date().toISOString() };
  if (entry.slug.startsWith('@')) return { ...base, kind: 'organisation', status: 'organisation_not_swept', note: 'Organisation : évaluer chaque sous-dépôt séparément.' };
  const url = `${base.url}.git`;
  let head;
  try { head = await git(['ls-remote', '--symref', url, 'HEAD']); } catch (err) {
    return { ...base, kind: 'repository', status: 'unreachable', error: String(err.stderr || err.message).split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 200) ?? null };
  }
  const defaultBranch = head.match(/ref: refs\/heads\/(\S+)\s+HEAD/)?.[1] ?? null;
  let tags = [];
  try { tags = (await git(['ls-remote', '--tags', '--refs', url])).split('\n').filter(Boolean).map((l) => l.split('refs/tags/')[1]); } catch { tags = []; }
  const versioned = tags.filter((t) => versionKey(t) && !/(alpha|beta|rc|dev|pre|nightly|canary|next)/i.test(t));
  versioned.sort((a, b) => { const x = versionKey(a); const y = versionKey(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  const dir = path.join(workdir, entry.slug.replace('/', '__'));
  const record = { ...base, kind: 'repository', status: 'reachable', default_branch: defaultBranch, tag_count: tags.length, latest_version_tag: versioned.at(-1) ?? null };
  try {
    await git(['clone', '--quiet', '--depth', '1', '--filter=blob:none', '--no-checkout', url, dir]);
    const [sha, date] = (await git(['-C', dir, 'log', '-1', '--format=%H|%cI'])).trim().split('|');
    const rootFiles = (await git(['-C', dir, 'ls-tree', '--name-only', 'HEAD'])).split('\n').filter(Boolean);
    const licenceFiles = rootFiles.filter((f) => /^(licen[cs]e|copying|notice|license-|licenses?)(\.|$|-)/i.test(f) || /^(LICENSE|COPYING|NOTICE)/.test(f)).slice(0, 6);
    let licenceText = '';
    for (const f of licenceFiles) {
      try {
        const blob = await git(['-C', dir, 'show', `HEAD:${f}`]);
        licenceText += `\n=== ${f} ===\n${blob.slice(0, 40_000)}`;
      } catch { /* répertoire LICENSES/ ou fichier binaire : ignoré */ }
    }
    let manifestLicence = null;
    for (const m of ['package.json', 'pyproject.toml', 'Cargo.toml']) {
      if (!rootFiles.includes(m)) continue;
      try {
        const text = await git(['-C', dir, 'show', `HEAD:${m}`]);
        manifestLicence = (m === 'package.json' ? JSON.parse(text).license : text.match(/^\s*license\s*=\s*(?:\{[^}]*text\s*=\s*)?["']([^"']+)["']/m)?.[1]) ?? manifestLicence;
      } catch { /* manifeste illisible : ignoré */ }
    }
    Object.assign(record, {
      last_commit: sha, last_commit_date: date,
      language_hint: MANIFESTS.filter(([f]) => rootFiles.includes(f)).map(([, l]) => l).filter((v, i, a) => a.indexOf(v) === i),
      root_files: rootFiles.slice(0, 80),
      licence_files: licenceFiles,
      licence_manifest: manifestLicence,
      licence_detected: classifyLicence(licenceText, manifestLicence),
    });
  } catch (err) {
    record.status = 'clone_failed';
    record.error = String(err.stderr || err.message).split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 200) ?? null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return record;
}

const entries = fs.readFileSync(INPUT, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => { const [id, domain, slug] = l.split('\t'); return { id, domain, slug: slug.trim() }; })
  .filter((e) => !only || only.includes(e.slug));
const previous = fs.existsSync(OUTPUT) ? JSON.parse(fs.readFileSync(OUTPUT, 'utf8')) : { repositories: [] };
const prevBySlug = new Map(previous.repositories.map((r) => [r.slug, r]));
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'oss-registry-'));
const results = new Array(entries.length);
let next = 0;
let done = 0;
await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => {
  while (next < entries.length) {
    const i = next; next += 1;
    const fresh = await inspect(entries[i], workdir);
    const old = prevBySlug.get(entries[i].slug) || {};
    // Les champs d'évaluation saisis à la main (assessment) ne sont jamais écrasés par le balayage automatique.
    results[i] = { ...fresh, assessment: old.assessment ?? null };
    done += 1;
    process.stderr.write(`[${done}/${entries.length}] ${entries[i].slug} : ${fresh.status}${fresh.licence_detected ? ` · ${fresh.licence_detected.spdx}` : ''}\n`);
  }
}));
fs.rmSync(workdir, { recursive: true, force: true });
const merged = only ? previous.repositories.filter((r) => !only.includes(r.slug)).concat(results) : results;
merged.sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
fs.writeFileSync(OUTPUT, `${JSON.stringify({ generated_at: new Date().toISOString(), method: 'git ls-remote + clone --depth 1 --filter=blob:none ; aucun code exécuté', repositories: merged }, null, 2)}\n`);
console.log(`Registre écrit : ${path.relative(ROOT, OUTPUT)} (${merged.length} entrées)`);
