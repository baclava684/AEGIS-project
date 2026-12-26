import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { formatTable, parseArgs, runCli, CLI_VERSION } from '../src/cli/aegis.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';

function capture() {
  const out = [];
  const err = [];
  return { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, out: () => out.join(''), err: () => err.join('') };
}

// Base d'essai : jeu déterministe « fixture », jamais une donnée applicative.
function fixtureDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cli-'));
  const dbPath = path.join(dir, 'db.sqlite');
  const db = openDatabase(dbPath);
  migrateUp(db);
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c1', 'AIR.PA', 'Airbus', 'Industrie', 'FR', 'EUR', 1, 'fixture:test', 'x', 'x')").run();
  db.prepare(`INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated, close_verified_at, close_verification)
    VALUES ('q1', 'AIR.PA', '2026-12-16', 171.5, 1000, 'live:quotes_primary', 'x', 'x', '2026-12-16T18:00:00Z', 'fixture')`).run();
  const forecast = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence,
    scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, status, source, created, updated)
    VALUES (?, 'AIR.PA', ?, '3M', '2027-03-16', 171.5, 150, 170.2, 195, -0.8, 0.5, '[]', '[]', '[]', '{}', '[]', 'open', ?, 'x', 'x')`);
  forecast.run('f1', '2026-12-16T18:00:00Z', 'pipeline:test');
  forecast.run('f_demo', '2026-12-15T18:00:00Z', 'seed:demo');
  const report = db.prepare(`INSERT INTO weekly_reports (id, week_iso, published_at, status, word_count, summary, decisions_json, deep_dives_json, calibration_json,
    risks_json, unknowns_json, markdown, source, created, updated) VALUES (?, ?, 'x', ?, 1300, 'Résumé', '[]', '[]', '{}', '[]', '[]', ?, 'fixture', 'x', 'x')`);
  for (const [week, state] of [['2026-W50', 'published'], ['2026-W51', 'incomplet'], ['2026-W52', 'rejected']]) report.run(week, week, state, `# Rapport ${week}`);
  closeDatabase(db);
  return { dir, dbPath };
}

test('Analyse des arguments et tableau texte', () => {
  assert.deepEqual(parseArgs(['forecasts', '--limit', '5', 'extra']), { command: 'forecasts', args: ['extra'], options: { limit: '5' } });
  assert.throws(() => parseArgs(['forecasts', '--limit']), /Missing value/);
  assert.equal(formatTable([], [{ label: 'a', value: () => 1 }]), '(no rows)');
  const table = formatTable([{ a: 'x', b: 12 }], [{ label: 'A', value: (r) => r.a }, { label: 'Nombre', value: (r) => r.b, align: 'right' }]);
  assert.equal(table.split('\n')[2], 'x      12');
});

test('CLI : aide, version, commandes inconnues et base absente', () => {
  let io = capture();
  assert.equal(runCli(['--version'], io), 0);
  assert.equal(io.out().trim(), `aegis ${CLI_VERSION}`);
  io = capture();
  assert.equal(runCli([], io), 0);
  assert.match(io.out(), /Usage: aegis/);
  io = capture();
  assert.equal(runCli(['vendre-tout'], io), 2);
  assert.match(io.err(), /Unknown command/);
  io = capture();
  assert.equal(runCli(['status', '--db', '/nonexistent/x.sqlite'], io), 1);
  assert.match(io.err(), /Database not found/);
});

test('CLI : status, forecasts (table/json/csv/excel), track-record, company, ask, report — lecture seule', () => {
  const { dir, dbPath } = fixtureDb();
  try {
    const before = fs.statSync(dbPath).mtimeMs;
    const run = (...argv) => { const io = capture(); const code = runCli([...argv, '--db', dbPath], { ...io, env: { VAULT_BACKUP_DIR: path.join(dir, 'bk') } }); return { code, out: io.out(), err: io.err() }; };

    const status = run('status', '--format', 'json');
    assert.equal(status.code, 0, status.err);
    const s = JSON.parse(status.out);
    assert.equal(s.companies, 1);
    assert.equal(s.quotes.last_date, '2026-12-16');
    // The same ones as `forecasts`: the two commands gave different numbers on the demonstration, without a word.
    assert.deepEqual(s.forecasts, { open: 1, resolved: 0, left_out: 1 });
    assert.match(run('status').out, /1 open · 0 resolved · 1 of the demonstration, left out/);
    assert.equal(s.backups.count, 0);
    assert.match(run('status').out, /Real quotes/);

    const json = JSON.parse(run('forecasts', '--format', 'json').out);
    assert.deepEqual(json.map((f) => f.id), ['f1'], 'prévision de démonstration exclue');
    assert.equal(json[0].in_band, null, 'pas de résultat : null, jamais 0');
    const table = run('forecasts');
    assert.match(table.out, /AIR\.PA/);
    assert.match(table.out, /170\.20/, 'nombres au format anglais');
    const csv = run('forecasts', '--format', 'csv').out;
    assert.match(csv.split('\r\n')[0], /^id,ticker,horizon/);
    assert.equal(run('forecasts', '--ticker', 'NONE', '--format', 'csv').out.trim(), csv.split('\r\n')[0].trim(), 'the header also without a row');
    assert.deepEqual(JSON.parse(run('forecasts', '--limit', '1', '--format', 'json').out).map((f) => f.id), ['f1'], 'a forecast left out does not take a place');
    const excel = run('forecasts', '--format', 'excel').out;
    assert.ok(excel.startsWith('\ufeff') && excel.includes(';'));
    assert.equal(run('forecasts', '--status', 'perdu').code, 2);
    assert.equal(run('forecasts', '--limit', '0').code, 2);
    assert.equal(run('forecasts', '--format', 'pdf').code, 2);

    const record = run('track-record');
    assert.equal(record.code, 0, record.err);
    assert.match(record.out, /Directional call: not validated/);
    assert.match(record.out, /Balanced accuracy: 50% = chance/);
    assert.equal(JSON.parse(run('track-record', '--format', 'json').out).live.published, 1);

    const company = run('company', 'air.pa'); assert.equal(run('company', 'Airbus').out, company.out, 'by its usual name too');
    assert.match(company.out, /AIR\.PA — Airbus/);
    assert.match(company.out, /171\.50 EUR on 2026-12-16/);
    assert.match(company.out, /P10 150\.00 · P50 170\.20 · P90 195\.00/);
    assert.equal(run('company', 'ZZZ.PA').code, 1);
    assert.equal(run('company').code, 2);

    const ask = run('ask', 'stratégie', 'prudente', 'sur', 'AIR.PA', 'momentum');
    assert.equal(ask.code, 0, ask.err);
    assert.match(ask.out, /Recognized stocks: AIR\.PA/);
    assert.match(ask.out, /not executed/);
    assert.match(ask.out, /AIR\.PA — Airbus/);
    assert.equal(JSON.parse(run('ask', 'AIR.PA', '--format', 'json').out).briefings.length, 1);
    assert.equal(run('ask').code, 2);

    assert.equal(run('report').out.trim(), '# Rapport 2026-W51', 'an incomplete report is the usual one and is shown; a rejected one is not');
    assert.equal(JSON.parse(run('report', '--week', '2026-W51', '--format', 'json').out).word_count, 1300);
    assert.equal(run('report', '--week', '2026-W01').code, 1);
    assert.equal(run('report', '--week', '51').code, 2);

    assert.equal(fs.statSync(dbPath).mtimeMs, before, 'aucune écriture dans la base');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI : exécutable bin/aegis.js et code de sortie', () => {
  const out = execFileSync(process.execPath, ['bin/aegis.js', '--version'], { encoding: 'utf8' });
  assert.equal(out.trim(), `aegis ${CLI_VERSION}`);
  assert.throws(() => execFileSync(process.execPath, ['bin/aegis.js', 'inconnue'], { stdio: 'pipe' }), (err) => err.status === 2);
});
