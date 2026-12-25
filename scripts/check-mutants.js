#!/usr/bin/env node
/**
 * Do the tests of a file notice an error in it? One error at a time (an operator, a number, a condition), in copies of the last commit; the working folder is never touched.
 * On demand, for the calculations that matter: `npm run check:mutants -- src/risk/engine.js [tests/x.test.js …]`. Without tests, those that import the file.
 * An error that nobody notices is a question, not always a gap: some of them change no result (`<` for `<=` on a value that is never reached).
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = 60_000;
/** An error that nobody notices runs every test: beyond this, one file would make the whole check last for many minutes. */
const SLOW_MS = 5_000;
const OPPOSITE = { '<': '<=', '<=': '<', '>': '>=', '>=': '>', '===': '!==', '!==': '===', '+': '-', '-': '+', '*': '/', '/': '*', '&&': '||', '||': '&&', '??': '&&' };
const ROUNDING = { min: 'max', max: 'min', floor: 'ceil', ceil: 'floor', round: 'floor' };
// The parser that the linter already brings.
const { parse } = createRequire(createRequire(import.meta.url).resolve('eslint'))('espree');

const isText = (node) => node.type === 'TemplateLiteral' || (node.type === 'Literal' && typeof node.value === 'string');
const otherNumber = (value) => (Number.isInteger(value) ? value + 1 : value * 1.1);

/** Changes that one node of the program allows: `[start, end, replacement]`. */
function changesOf(node, source) {
  const text = (part) => source.slice(...part.range);
  switch (node.type) {
    case 'BinaryExpression': case 'LogicalExpression': {
      if (!OPPOSITE[node.operator] || (node.operator === '+' && (isText(node.left) || isText(node.right)))) return [];
      const at = source.indexOf(node.operator, node.left.range[1]);
      return at < node.right.range[0] ? [[at, at + node.operator.length, OPPOSITE[node.operator]]] : [];
    }
    case 'Literal':
      if (typeof node.value === 'number') return [[...node.range, String(otherNumber(node.value))]];
      return typeof node.value === 'boolean' ? [[...node.range, String(!node.value)]] : [];
    case 'ConditionalExpression': case 'IfStatement': return [[...node.test.range, `!(${text(node.test)})`]];
    case 'UnaryExpression': return node.operator === '!' ? [[node.range[0], node.range[0] + 1, '']] : [];
    case 'MemberExpression': return node.object.name === 'Math' && ROUNDING[node.property.name] ? [[...node.property.range, ROUNDING[node.property.name]]] : [];
    default: return [];
  }
}

export function mutantsOf(source) {
  const found = new Map();
  const visit = (node) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== 'object') return;
    if (node.type) for (const [start, end, text] of changesOf(node, source)) found.set(`${start}:${end}:${text}`, { start, end, text, line: source.slice(0, start).split('\n').length, before: source.slice(start, end) });
    for (const [key, value] of Object.entries(node)) if (key !== 'range') visit(value);
  };
  visit(parse(source, { ecmaVersion: 'latest', sourceType: 'module', range: true }).body);
  return [...found.values()].sort((a, b) => a.start - b.start);
}

function testsOf(file) {
  return fs.readdirSync(path.join(ROOT, 'tests')).filter((test) => test.endsWith('.test.js') && fs.readFileSync(path.join(ROOT, 'tests', test), 'utf8').includes(`/${file}'`)).map((test) => `tests/${test}`);
}

function passes(folder, test) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', './tests/helpers/test-env.js', '--test', '--no-warnings', test], { cwd: folder, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.on('exit', (code) => { clearTimeout(timer); resolve(code === 0); });
  });
}

/** Each test on the copy as it is: those that pass, the quickest first. A test that needs the Git folder, for example, cannot run in a copy. */
async function usable(folders, tests) {
  const queue = [...tests];
  const timed = [];
  await Promise.all(folders.map(async (folder) => {
    for (let test = queue.shift(); test; test = queue.shift()) {
      const start = Date.now();
      const passed = await passes(folder, test);
      const ms = Date.now() - start;
      if (passed && ms <= SLOW_MS) timed.push({ test, ms });
      else console.log(`Set aside, ${passed ? `it takes ${Math.round(ms / 1000)} s` : 'it fails in a copy without any error added'}: ${test}`);
    }
  }));
  return timed.sort((a, b) => a.ms - b.ms).map(({ test }) => test);
}

/** One failing test is enough. */
async function unnoticed(folder, tests) {
  for (const test of tests) if (!(await passes(folder, test))) return false;
  return true;
}

async function main([file, ...given]) {
  if (!file || !fs.existsSync(path.join(ROOT, file))) throw new Error('Usage: npm run check:mutants -- <file of src> [test files]');
  const named = given.length ? given : testsOf(file);
  if (!named.length) throw new Error(`No test imports ${file}: name the ones to run.`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mutants-'));
  try {
    const archive = path.join(work, 'head.tar');
    execFileSync('git', ['-C', ROOT, 'archive', '-o', archive, 'HEAD']);
    const folders = Array.from({ length: Math.max(1, Math.min(4, os.availableParallelism())) }, (_, i) => path.join(work, String(i)));
    for (const folder of folders) {
      fs.mkdirSync(folder);
      execFileSync('tar', ['-xf', archive, '-C', folder]);
      fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'node_modules')), path.join(folder, 'node_modules'), 'junction');
    }
    const tests = await usable(folders, named);
    if (!tests.length) throw new Error('None of these tests passes on the last commit.');
    const source = fs.readFileSync(path.join(folders[0], file), 'utf8');
    const mutants = mutantsOf(source);
    const missed = [];
    const queue = [...mutants];
    await Promise.all(folders.map(async (folder) => {
      for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
        fs.writeFileSync(path.join(folder, file), source.slice(0, mutant.start) + mutant.text + source.slice(mutant.end));
        if (await unnoticed(folder, tests)) missed.push(mutant);
      }
    }));
    console.log(`${file}: ${mutants.length} errors tried with ${tests.length} test file(s), ${mutants.length - missed.length} noticed, ${missed.length} not.`);
    const lines = source.split('\n');
    for (const { line, before, text } of missed.sort((a, b) => a.start - b.start)) console.log(`  ${file}:${line}  ${before} → ${text}\n      ${lines[line - 1].trim().slice(0, 150)}`);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exitCode = 1; });
