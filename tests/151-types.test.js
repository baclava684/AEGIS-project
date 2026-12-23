import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb } from './helpers/market-fixture.js';

const ROOT = path.resolve(import.meta.dirname, '..'); const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
/** Folders entirely checked. The list only grows. */
const CHECKED = ['src/risk', 'src/paper', 'src/http', 'src/security'];
const tsc = path.join(ROOT, 'node_modules/typescript/bin/tsc');

test('Types: each table described in src/db/rows.js has the columns, the types and the possible nulls of the migrations', () => {
  const db = freshDb(); const problems = []; const tables = [...read('src/db/rows.js').matchAll(/@typedef \{object\} \w+ table (\w+)(, columns read[^\n]*)?\n([\s\S]*?)\*\//g)];
  assert.ok(tables.length >= 10, `${tables.length} tables`);
  for (const [, table, partial, body] of tables) {
    const described = new Map([...body.matchAll(/@property \{([^}]+)\} (\w+)/g)].map(([, type, name]) => [name, type]));
    for (const column of db.prepare(`PRAGMA table_info(${table})`).all()) {
      const type = described.get(column.name); described.delete(column.name);
      if (!type) { if (!partial) problems.push(`${table}.${column.name}: not described`); continue; }
      if (/\bnull\b/.test(type) !== (!column.notnull && !column.pk)) problems.push(`${table}.${column.name}: ${type}, but NOT NULL is ${Boolean(column.notnull)}`);
      if (/\bnumber\b/.test(type) !== /INT|REAL/.test(column.type)) problems.push(`${table}.${column.name}: ${type}, but ${column.type}`);
    }
    for (const name of described.keys()) problems.push(`${table}.${name}: no such column`);
  }
  db.close(); assert.deepEqual(problems, []);
});

test('Types: a value allowed by a CHECK constraint is in the type, and the other way round', () => {
  const rows = read('src/db/rows.js'); const db = freshDb(); const sql = (table) => db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table).sql;
  const values = (text) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  for (const [type, table, column] of [['Protection', 'paper_portfolios', 'protection'], ['Side', 'paper_orders', 'side'], ['OrderType', 'paper_orders', 'type'], ['TimeInForce', 'paper_orders', 'time_in_force'], ['OrderStatus', 'paper_orders', 'status']]) {
    const constraint = new RegExp(`${column} IN \\(([^)]*)\\)`).exec(sql(table))[1]; const typedef = new RegExp(`@typedef \\{([^}]*)\\} ${type}\\b`).exec(rows)[1];
    assert.deepEqual(values(typedef), values(constraint), type);
  }
  db.close();
});

test('Types: every file of the checked folders is checked, and nothing hides an error', () => {
  const files = CHECKED.flatMap((folder) => fs.readdirSync(path.join(ROOT, folder), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `${folder}/${f}`)); assert.ok(files.length >= 15);
  for (const file of files) assert.match(read(file), /^(?:#![^\n]*\n)?\/\/ @ts-check\n/, `${file} must start with // @ts-check`);
  const config = read('tsconfig.json'); for (const folder of CHECKED) assert.ok(config.includes(`"${folder}/**/*.js"`), `${folder} is missing from tsconfig.json`); assert.match(config, /"strict": true/);
  const everywhere = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src', 'scripts', 'desktop'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.js') && fs.existsSync(path.join(ROOT, f)));
  // `any`, `*`, `Function` and `Object` switch the check off as surely as `@ts-ignore`.
  const hidden = /@ts-(?:ignore|nocheck|expect-error)|@(?:type|param|returns?|property|typedef|template)\s*\{[^}\n]*(?:\bany\b|(?<![\w/])\*(?![\w/])|\bFunction\b)/;
  for (const file of everywhere) if (/^\/\/ @ts-check/m.test(read(file))) read(file).split('\n').forEach((line, i) => assert.doesNotMatch(line, hidden, `${file}:${i + 1}`));
  const { scripts } = JSON.parse(read('package.json')); assert.match(scripts['verify:all'], /check:types/);
});

test('Types: the check really refuses a wrong field, a forgotten null and a wrong order side', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-types-')); const source = path.join(dir, 'wrong.js');
  const risk = path.join(ROOT, 'src/risk/engine.js'); const paper = path.join(ROOT, 'src/paper/engine.js');
  fs.writeFileSync(source, `// @ts-check\nimport { drawdownPct } from ${JSON.stringify(risk)};\nimport { openPortfolio } from ${JSON.stringify(paper)};\nimport { DatabaseSync } from 'node:sqlite';\nconst pf = openPortfolio(new DatabaseSync(':memory:'));\nconsole.log(pf.cash);\nif (pf) console.log(pf.cahs);\ndrawdownPct(1, 2)?.toFixed(1);\ndrawdownPct(1, 2).toFixed(1);\n/** @type {import(${JSON.stringify(path.join(ROOT, 'src/db/rows.js'))}).Side} */ export const side = 'hold';\n`);
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json'), compilerOptions: { typeRoots: [path.join(ROOT, 'node_modules/@types')] }, include: [source] }));
  try {
    const { status, stdout } = spawnSync(process.execPath, [tsc, '-p', dir, '--pretty', 'false'], { encoding: 'utf8' }); assert.notEqual(status, 0);
    assert.deepEqual([...stdout.matchAll(/wrong\.js\((\d+),\d+\): error (TS\d+)/g)].map((m) => `${m[1]} ${m[2]}`), ['6 TS18047', '7 TS2339', '9 TS2531', '10 TS2322'], stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
