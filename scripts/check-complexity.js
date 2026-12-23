#!/usr/bin/env node
/**
 * The complexity limit only goes down: `npm run check:complexity`, part of `check:lint`.
 *
 * ESLint refuses a function above `limit` (config/complexity.json). Files that were above it when the limit was introduced keep their own
 * maximum in `exceptions`. This check refuses what ESLint cannot see: a maximum raised or added since the base branch, one left far above
 * the code once it became simpler, and one that no longer serves.
 *
 *   npm run check:complexity -- --tighten     lowers every maximum to what the code needs today
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { isMain } from '../src/cli/isMain.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const FILE = 'config/complexity.json';
/** A function may become a little simpler without touching the file; beyond, the gain must be kept. */
export const SLACK = 5;

/** What went up between two versions of the file. */
export function raised(base, current) {
  const out = current.limit > base.limit ? [`limit: ${base.limit} → ${current.limit}`] : [];
  for (const [file, max] of Object.entries(current.exceptions)) {
    const before = base.exceptions[file];
    if (before === undefined) out.push(`${file}: new exception (${max}); split the function to stay under ${current.limit}`);
    else if (max > before) out.push(`${file}: ${before} → ${max}`);
  }
  return out;
}

/** Exceptions that no longer match the code. `actual`: highest complexity measured in each file. */
export function outdated({ limit, exceptions }, actual) {
  return Object.entries(exceptions).flatMap(([file, max]) => {
    if (actual[file] === undefined) return [`${file}: the file no longer exists`];
    if (max - actual[file] <= SLACK) return [];
    return [`${file}: ${max} allowed, ${actual[file] <= limit ? 'no exception needed any more' : `${actual[file]} needed`}`];
  });
}

async function measure(files) {
  const eslint = new ESLint({ cwd: ROOT, overrideConfig: { rules: { complexity: ['warn', 1] } } });
  const results = await eslint.lintFiles(files.filter((file) => fs.existsSync(path.join(ROOT, file))));
  return Object.fromEntries(results.map(({ filePath, messages }) => [path.relative(ROOT, filePath).split(path.sep).join('/'),
    Math.max(1, ...messages.filter((m) => m.ruleId === 'complexity').map((m) => Number(/complexity of (\d+)/.exec(m.message)[1])))]));
}

/** The file on the base branch: first parent of the tested commit in CI, common ancestor with `main` elsewhere. Null when it cannot be read. */
function baseVersion() {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let ref;
  try { ref = process.env.CI ? git('rev-parse', 'HEAD^1') : git('merge-base', 'HEAD', 'origin/main'); } catch { return { ref: null, content: null }; }
  try { return { ref, content: JSON.parse(git('show', `${ref}:${FILE}`)) }; } catch { return { ref, content: null }; }
}

async function main() {
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, FILE), 'utf8'));
  const actual = await measure(Object.keys(current.exceptions));
  if (process.argv.includes('--tighten')) {
    current.exceptions = Object.fromEntries(Object.entries(current.exceptions).filter(([file]) => actual[file] > current.limit).map(([file, max]) => [file, Math.min(max, actual[file])]));
    fs.writeFileSync(path.join(ROOT, FILE), `${JSON.stringify(current, null, 2)}\n`);
    console.log(`${FILE}: ${Object.keys(current.exceptions).length} exceptions left.`); return;
  }
  const problems = outdated(current, actual).map((p) => `${p} (npm run check:complexity -- --tighten)`);
  const base = baseVersion();
  if (base.content) problems.push(...raised(base.content, current).map((p) => `raised since ${base.ref.slice(0, 7)}: ${p}`));
  else if (!base.ref && process.env.CI) problems.push('the previous commit is missing: fetch-depth must be at least 2');
  if (problems.length) { console.error(`COMPLEXITY FAIL\n${problems.join('\n')}`); process.exitCode = 1; return; }
  console.log(`Complexity: ${current.limit} at most, ${Object.keys(current.exceptions).length} older files with their own maximum${base.content ? ', none raised' : ' (no earlier version to compare with)'}.`);
}

if (isMain(import.meta.url)) await main();
