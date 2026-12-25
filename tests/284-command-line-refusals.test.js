import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';

/** Maintenance commands tried with their mistakes. An unknown option was ignored: `backfill --ticker=AIR.PA` collected every share, `admin:key --help` replaced the key. A refusal was the trace of a program. */
const ROOT = path.resolve(import.meta.dirname, '..');
const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const folder = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-commands-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
/** The command as `npm run <name>` starts it, in an empty folder. */
function command(dir, name, ...args) {
  const [program, ...first] = scripts[name].split(' '); assert.equal(program, 'node');
  const env = { ...process.env, AEGIS_IGNORE_DOTENV: '1', NODE_ENV: 'development', DB_PATH: path.join(dir, 'aegis.sqlite'), OBSIDIAN_VAULT_PATH: path.join(dir, 'vault'), VAULT_BACKUP_DIR: path.join(dir, 'backups'), ENABLE_LIVE_FETCH: 'false' }; delete env.NODE_OPTIONS; delete env.AEGIS_TRACE;
  const { status, stdout, stderr } = spawnSync(process.execPath, [...first.map((a) => (a.startsWith('scripts/') ? path.join(ROOT, a) : a)), ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60_000 });
  return { status, stdout, stderr };
}
const database = (dir, change = () => {}) => { const db = openDatabase(path.join(dir, 'aegis.sqlite')); migrateUp(db); change(db); db.close(); };

const COMMANDS = ['backfill', 'migrate', 'seed', 'vault:sync', 'admin:key', 'db:backup', 'db:restore', 'db:verify-backup', 'db:purge-holiday-bars', 'import:market', 'bootstrap:real', 'research:validate'];

test('A wrong option, or --help: how to write the command, and nothing is done', (t) => {
  for (const name of COMMANDS) {
    const dir = folder(t);
    const wrong = command(dir, name, '--nope'); assert.equal(wrong.status, 2, `${name}: ${wrong.stderr}`); assert.match(wrong.stderr, /^Unknown option '--nope'\.\n\nUsage: npm run /, name); assert.equal(wrong.stdout, '', name);
    const help = command(dir, name, '--help'); assert.equal(help.status, 0, `${name}: ${help.stderr}`); assert.match(help.stdout, new RegExp(`^Usage: npm run ${name}\\b`), name); assert.equal(help.stderr, '', name);
    assert.deepEqual(fs.readdirSync(dir), [], `${name} has written something`);
  }
});

test('Collection: a share, a section or a number written wrong never means "all of them"', (t) => {
  const dir = folder(t);
  for (const [args, said] of [[['--ticker=AIR.PA'], /Unknown option '--ticker'/], [['--tickers='], /'--tickers' is empty/], [['--tickers=,'], /list is empty/], [['--sections=quote'], /Unknown section: quote\./], [['--range=5years'], /Unknown range: 5years/], [['--concurrency=lots'], /from 1 to 16/], [['AIR.PA'], /Not understood: AIR\.PA/]]) {
    const { status, stderr } = command(dir, 'backfill', '--dry-run', ...args); assert.equal(status, 2, args[0]); assert.match(stderr, said);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  const right = command(dir, 'backfill', '--dry-run', '--tickers', 'air.pa, MC.PA', '--sections=quotes', '--concurrency=2'); assert.equal(right.status, 0, right.stderr); const report = JSON.parse(right.stdout);
  assert.deepEqual([report.tickers, report.sections, report.concurrency], [['AIR.PA', 'MC.PA'], ['quotes'], 2]); assert.equal(right.stderr, '', 'and no notice of Node about its own SQLite');
});

test('Restoring: a missing or wrong file is one sentence, and the database stays', (t) => {
  const dir = folder(t); database(dir, (db) => db.exec("INSERT INTO companies (id, ticker, name, sector, country, currency, source, created, updated) VALUES ('c', 'KEPT', 'Kept', 'x', 'FR', 'EUR', 'x', 'x', 'x')")); fs.writeFileSync(path.join(dir, 'wrong.sqlite'), 'not a database');
  for (const [args, said] of [[['nowhere.sqlite', '--force'], /^Error: .*not found/], [['wrong.sqlite', '--force'], /^Error: file is not a database\n$/], [['wrong.sqlite'], /^Error: .*--force is required/]]) {
    const { status, stderr, stdout } = command(dir, 'db:restore', ...args); assert.equal(status, 1, stderr); assert.match(stderr, said); assert.doesNotMatch(stderr, /\n\s+at /, 'no trace of the program'); assert.equal(stdout, '');
  }
  assert.equal(command(dir, 'db:restore').status, 2); assert.equal(command(dir, 'db:restore', 'a.sqlite', 'b.sqlite').status, 2);
  const db = openDatabase(path.join(dir, 'aegis.sqlite')); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 1); db.close();

  const made = command(dir, 'db:backup'); assert.equal(made.status, 0, made.stderr); const { path: copy } = JSON.parse(made.stdout);
  assert.equal(command(dir, 'db:verify-backup', copy).status, 0); assert.equal(command(dir, 'db:restore', copy, '--force').status, 0);
});

test('Import and migrations: the reason, without a trace', (t) => {
  const dir = folder(t); fs.writeFileSync(path.join(dir, 'cut.json'), '{"companies": ['); fs.writeFileSync(path.join(dir, 'other.json'), '{}');
  for (const [file, said] of [['nowhere.json', /^Error: No file at nowhere\.json\.\n$/], ['cut.json', /^Error: cut\.json cannot be read: /], ['other.json', /^Error: Expected format: /]]) { const { status, stderr } = command(dir, 'import:market', file); assert.equal(status, 1); assert.match(stderr, said); assert.doesNotMatch(stderr, /\n\s+at /); }
  for (const args of [['dwon'], ['down', 'all'], ['down', '0'], ['down', '1', '2']]) assert.equal(command(dir, 'migrate', ...args).status, 2, args.join(' '));
  assert.equal(command(dir, 'migrate').status, 0);
});

test('The administrator key is replaced only when it is asked for', (t) => {
  const dir = folder(t); database(dir); const keys = () => { const db = openDatabase(path.join(dir, 'aegis.sqlite')); const rows = db.prepare('SELECT * FROM api_keys ORDER BY id').all().map((r) => ({ ...r })); db.close(); return JSON.stringify(rows); };
  const before = keys(); command(dir, 'admin:key', '--help'); command(dir, 'admin:key', 'now'); assert.equal(keys(), before);
  assert.equal(command(dir, 'admin:key').status, 0); assert.notEqual(keys(), before);
});
