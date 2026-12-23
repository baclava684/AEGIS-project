#!/usr/bin/env node
/**
 * Documentation check: `npm run check:docs`, called by `check:contracts`, so part of `verify:all`.
 *
 *  1. Every link to a file, an image or a title of this repository leads somewhere, in every document.
 *  2. Every file named between backquotes in a living document exists.
 *  3. A living document never contains a number of tests: it is wrong at the next test. The command gives it.
 *  4. The state of the project is in docs/STATUS.md and what comes next in docs/ROADMAP.md, nowhere else.
 *
 * Living: the files at the root, `docs/*.md` and `docs/design/`. The rest is dated: decisions (docs/adr), evidence (docs/research, docs/oss,
 * docs/experiments, docs/verification) and docs/archive. A dated document keeps its figures: they were true that day.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../src/cli/isMain.js';

const ROOT = path.resolve(import.meta.dirname, '..');
export const isLiving = (file) => /^[^/]+\.md$|^docs\/[^/]+\.md$|^docs\/design\//.test(file);
/** Names that belonged to a second state, roadmap or backlog. They are in docs/archive: a new one would start the confusion again. */
const SECOND_OPINION = /(?:^|\/)(?:NEXT[_-]?ACTIONS|TASK[_-]?BACKLOG|READINESS|(?:IMPLEMENTATION[_-])?STATUS|TECH[_-]?DEBT|(?:.*[_-])?ROADMAP|PLAN[_-]PRIORISE|SESSION[_-]NOTES|EXECUTION[_-]LOG)\.md$/i;
const REFERENCES = ['docs/STATUS.md', 'docs/ROADMAP.md'];
/** Named in the documents, absent from the repository: folders made by a command, notes of the vault, files of the packaged application, libraries. */
const NOT_IN_REPOSITORY = /(?:^|\/)(?:data|dist|logs|backups?|vault|node_modules|\d{2}_\w+)\/|^[A-Z]+--|^LICENSES\.chromium\.html$|^chart\.js$/;
const NUMBER_OF_TESTS = /(?<![\w.,-])\d[\d,]*(?:\s+(?!and\b|to\b|or\b)[a-z-]+)?\s+tests\b|\bnumber of tests\b[^\n]*?\d+/gi;

const withoutCode = (text) => text.replace(/^(```|~~~)[\s\S]*?^\1/gm, (block) => block.replace(/[^\n]/g, ' ')).replace(/`[^`\n]*`/g, (code) => ' '.repeat(code.length));
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** Anchor that GitHub gives to a title. */
export function anchors(text) {
  const seen = new Map(); const out = new Set([...text.matchAll(/<a (?:id|name)="([^"]+)"/g)].map((m) => m[1]));
  for (const [, title] of text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const slug = title.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(slug) ?? 0; seen.set(slug, n + 1); out.add(n ? `${slug}-${n}` : slug);
  }
  return out;
}

/** Links of a document: Markdown, HTML and references. The code blocks are examples, not links. */
function linksOf(text) {
  const prose = withoutCode(text);
  return [/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, /(?:src|href|srcset)="([^"\s]+)"/g, /^\[[^\]]+\]:\s+(\S+)/gm]
    .flatMap((pattern) => [...prose.matchAll(pattern)]).map((m) => ({ link: m[1], index: m.index })).filter(({ link }) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link));
}

function brokenLinks(file, text, documents, exists) {
  const found = [];
  for (const { link, index } of linksOf(text)) {
    const [target, anchor] = link.split('#').map(decodeURIComponent);
    const full = target ? path.posix.normalize(path.posix.join(path.posix.dirname(file), target)) : file;
    if (!exists(full)) found.push({ index, message: `broken link: ${link}` });
    else if (anchor && documents.has(full) && !anchors(documents.get(full)).has(anchor)) found.push({ index, message: `no such title: ${link}` });
  }
  return found;
}

function missingFiles(file, text, files, exists) {
  const known = (name) => exists(name) || exists(path.posix.join(path.posix.dirname(file), name)) || [...files].some((f) => f.endsWith(`/${name}`));
  return [...text.matchAll(/`((?:[\w.-]+\/)+[\w.-]+|\w[\w.-]*)\.(md|[mc]?js|ya?ml|sh|sql|html)`/g)].map((m) => ({ name: `${m[1]}.${m[2]}`, index: m.index }))
    .filter(({ name }) => !NOT_IN_REPOSITORY.test(name) && !known(name)).map(({ name, index }) => ({ index, message: `no such file: ${name}` }));
}

/** @param {Map<string, string>} documents path → text @param {Set<string>} files every file of the repository @returns {string[]} */
export function documentationProblems(documents, files) {
  const folders = new Set([...files].flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  const exists = (target) => files.has(target) || folders.has(target.replace(/\/$/, '')) || /^\.\/?$/.test(target);
  const problems = REFERENCES.filter((file) => !documents.has(file)).map((file) => `${file}: missing`);
  for (const [file, text] of documents) {
    const found = brokenLinks(file, text, documents, exists);
    if (SECOND_OPINION.test(file) && !REFERENCES.includes(file) && !file.startsWith('docs/archive/')) {
      found.push({ index: 0, message: `the state is in ${REFERENCES[0]} and the next actions in ${REFERENCES[1]}: move this document to docs/archive/` });
    }
    if (isLiving(file)) {
      found.push(...missingFiles(file, text, files, exists));
      for (const { 0: count, index } of text.matchAll(NUMBER_OF_TESTS)) found.push({ index, message: `number of tests written by hand: “${count.trim()}”` });
    }
    problems.push(...found.sort((a, b) => a.index - b.index).map(({ index, message }) => `${file}:${lineOf(text, index)}: ${message}`));
  }
  return problems;
}

function main() {
  const files = new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && fs.existsSync(path.join(ROOT, f))));
  const documents = new Map([...files].filter((f) => f.endsWith('.md')).sort().map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
  const problems = documentationProblems(documents, files);
  if (problems.length) { console.error(`DOCS FAIL (${problems.length})\n${problems.join('\n')}`); process.exitCode = 1; return; }
  console.log(`Documentation: ${documents.size} documents, ${[...documents.keys()].filter(isLiving).length} living, no broken link.`);
}

if (isMain(import.meta.url)) main();
