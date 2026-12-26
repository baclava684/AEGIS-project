import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedDatabase } from '../src/db/seed.js';
import { FsVaultStorage } from '../src/vault/storage.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { compareWithRecord, digest } from './helpers/characterization.js';
import { freshDb } from './helpers/market-fixture.js';

const NOW = Date.parse('2026-12-15T18:45:00Z');

/** A real vault on disk. `calls` lists what reaches the disk, in order: a write moved before a check would show. */
function openVault(t, db) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-vault-record-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const calls = []; const logs = []; const real = new FsVaultStorage(path.join(root, 'vault'));
  const storage = new Proxy(real, { get(target, name) {
    const value = target[name]; if (typeof value !== 'function') return value;
    return (...args) => { if (['read', 'write', 'exists', 'remove'].includes(name)) calls.push([name, args[0], ...(name === 'write' ? [digest(args[1])] : [])].join(' ')); else calls.push(name); return value.apply(target, args); };
  } });
  const log = (level) => (message, context) => { logs.push([level, message, context]); };
  const client = new ObsidianVaultClient({ vaultPath: real.rootPath, storage, db, logger: { info: log('info'), warn: log('warn'), error: log('error') } });
  const file = (rel) => path.join(real.rootPath, rel);
  const files = () => Object.fromEntries(fs.readdirSync(real.rootPath, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(real.rootPath, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort().map((rel) => [rel, fs.readFileSync(file(rel), 'utf8')]));
  return { client, calls, logs, files, read: (rel) => fs.readFileSync(file(rel), 'utf8'), put: (rel, text) => { fs.mkdirSync(path.dirname(file(rel)), { recursive: true }); fs.writeFileSync(file(rel), text); }, edit: (rel, from, to) => { const text = fs.readFileSync(file(rel), 'utf8'); if (!text.includes(from)) throw new Error(`${from} is not in ${rel}`); fs.writeFileSync(file(rel), text.replace(from, to)); } };
}

const NOTE = { id: 'fc_1', type: 'forecast', ticker: 'AIR.PA', filename: 'Forecast.md', status: 'open', confidence: 0.6, links: ['AIR.PA', 'AIR.PA', 'x'], tags: ['prevision'], source: { name: 'check', url: null, retrieved_at: '2026-12-01T00:00:00Z' }, autoBody: '# Forecast\n\nText' };
const REL = '05_Previsions/Forecast.md';
/** Each case starts from a vault that contains NOTE. `prepare` changes the vault, then `note` is written. */
const CASES = {
  'new note, few fields': { note: { id: 'n1', filename: 'Note.md' } },
  'name of a note of the structure': { note: { id: 'n3', folder: '01_Entreprises', filename: '_Index.md' } },
  'new note in a folder': { note: { id: 'n2', folder: '01_Entreprises', filename: 'Check.md', sectionName: 'index', created: '2025-01-01T00:00:00Z', updated: '2025-01-02T00:00:00Z', aliases: ['Index', 'Index'], tags: ['a', 'a'] } },
  'same note again': { note: NOTE },
  'same note, unchanged skipped': { note: NOTE, options: { skipUnchanged: true } },
  'changed text': { note: { ...NOTE, autoBody: 'Other' }, options: { skipUnchanged: true } },
  ...Object.fromEntries([['type', 'lesson'], ['ticker', null], ['status', 'resolved'], ['confidence', 0.7], ['links', []], ['tags', ['b']], ['aliases', ['Other name']], ['sectionName', 'other']].map(([field, value]) => [`changed ${field}`, { note: { ...NOTE, [field]: value }, options: { skipUnchanged: true } }])),
  'personal text kept': { prepare: (v) => { v.edit(REL, '<!-- HUMAN:START -->\n', '<!-- HUMAN:START -->\nMy  notes é\r\n\t- kept\n'); v.edit(REL, '<!-- AUTO:START', 'Before\n<!-- AUTO:START'); v.edit(REL, '## Personal notes', '## My title'); v.edit(REL, '<!-- HUMAN:END -->', '<!-- HUMAN:END -->\nAfter'); }, note: { ...NOTE, autoBody: 'Other' } },
  'personal text, unchanged skipped': { prepare: (v) => v.edit(REL, '<!-- HUMAN:START -->\n', '<!-- HUMAN:START -->\nMine\n'), note: NOTE, options: { skipUnchanged: true } },
  'aliases added by hand': { prepare: (v) => v.edit(REL, 'aliases: [', 'aliases: [Mine, '), note: { ...NOTE, autoBody: 'Other' } },
  'conflict: AUTO block edited by hand': { prepare: (v) => v.edit(REL, 'Text', 'Text changed by hand'), note: NOTE },
  'conflict, unchanged not skipped': { prepare: (v) => v.edit(REL, 'Text', 'Text changed by hand'), note: { ...NOTE, ticker: null }, options: { skipUnchanged: true } },
  'reserved markers in the text': { note: { ...NOTE, autoBody: 'a <!-- HUMAN:END --> b <!-- AUTO:START:x --> c' } },
  'file moved in Obsidian': { prepare: (v) => { const text = v.read(REL); v.put('99_Mine/Moved.md', text); fs.rmSync(path.join(v.client.vaultPath, REL)); }, note: { ...NOTE, autoBody: 'Other' } },
  'index lost': { prepare: (v) => { for (const rel of Object.keys(v.files())) if (rel.endsWith('vault_index.json')) fs.rmSync(path.join(v.client.vaultPath, rel)); }, note: NOTE, options: { skipUnchanged: true } },
  'other note under the same name': { note: { ...NOTE, id: 'fc_2' } },
  'file without identifier under the same name': { prepare: (v) => v.put('05_Previsions/Mine.md', '# Mine\n'), note: { ...NOTE, id: 'fc_3', filename: 'Mine.md' } },
  'two files with the same identifier': { prepare: (v) => { v.put('99_Mine/Copy.md', v.read(REL)); }, note: { ...NOTE, id: 'fc_4', filename: 'Four.md' }, then: { ...NOTE, autoBody: 'Other' } },
  'HUMAN block removed': { prepare: (v) => v.edit(REL, '<!-- HUMAN:START -->', ''), note: NOTE },
  'HUMAN block twice': { prepare: (v) => v.edit(REL, '<!-- HUMAN:END -->', '<!-- HUMAN:END -->\n<!-- HUMAN:START -->\n<!-- HUMAN:END -->'), note: NOTE },
  'AUTO block removed': { prepare: (v) => v.edit(REL, '<!-- AUTO:START:forecast -->', ''), note: NOTE },
  'AUTO block with two names': { prepare: (v) => v.edit(REL, '<!-- AUTO:END:forecast -->', '<!-- AUTO:END:other -->'), note: NOTE },
  'AUTO block twice': { prepare: (v) => v.edit(REL, '<!-- AUTO:END:forecast -->', '<!-- AUTO:END:forecast -->\n<!-- AUTO:START:b -->\n<!-- AUTO:END:b -->'), note: NOTE },
  'blocks in the wrong order': { prepare: (v) => { v.edit(REL, '<!-- AUTO:START:forecast -->', '@1'); v.edit(REL, '<!-- AUTO:END:forecast -->', '<!-- AUTO:START:forecast -->'); v.edit(REL, '@1', '<!-- AUTO:END:forecast -->'); }, note: NOTE },
  'no identifier': { note: { filename: 'a.md' } }, 'no note': { note: null }, 'not a note file': { note: { id: 'a', filename: 'a.txt' } }, 'invalid section': { note: { id: 'a', filename: 'a.md', sectionName: 'x -->' } },
  'outside the vault, file': { note: { id: 'a', filename: '../a.md' } }, 'outside the vault, folder': { note: { id: 'a', folder: '../..', filename: 'a.md' } }, 'absolute file': { note: { id: 'a', filename: '/etc/a.md' } },
  'vault locked: queued': { prepare: (v) => { v.client.simulateUnavailable = true; }, note: NOTE }, 'vault locked: refused': { prepare: (v) => { v.client.simulateUnavailable = true; }, note: NOTE, options: { skipQueueOnFail: true } },
  'disk lost during the write: queued': { prepare: (v) => failWrites(v, 'VAULT_UNAVAILABLE'), note: { ...NOTE, autoBody: 'Other' } },
  'write refused: reported': { prepare: (v) => failWrites(v, 'EACCES'), note: { ...NOTE, autoBody: 'Other' } },
};
function failWrites(v, code) { const { storage } = v.client; v.client.storage = new Proxy(storage, { get: (target, name) => (name === 'write' ? async (rel) => { throw Object.assign(new Error(`write of ${rel} failed`), { code }); } : target[name]) }); }

/** Local paths and lock owners change from one run to the next. */
const settle = (vault, value) => JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(vault.client.vaultPath).slice(1, -1), '<vault>'));

test('Vault, one note: same file, same refusals, same disk accesses in the same order as recorded', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW }); const cases = [];
  for (const [name, { prepare, note, options, then }] of Object.entries(CASES)) {
    const db = freshDb(); const v = openVault(t, db); await v.client.upsertNote(NOTE); prepare?.(v); v.calls.length = 0; v.logs.length = 0; t.mock.timers.tick(60_000);
    const answers = []; for (const payload of [note, ...(then ? [then] : [])]) { try { answers.push(await v.client.upsertNote(payload, options)); } catch (err) { answers.push({ refused: err.message, code: err.code ?? null, statusCode: err.statusCode ?? null }); } }
    const queue = db.prepare('SELECT note_id, folder, filename, attempts, last_error FROM vault_queue').all(); db.close();
    cases.push({ name, summary: answers.map((a) => (a.refused ? `${a.code || 'error'}: ${a.refused.slice(0, 50)}` : Object.keys(a).filter((k) => a[k] === true).join(' ') || 'written')).join(', then '), output: settle(v, { answers, queue, logs: v.logs, calls: v.calls, files: v.files() }) });
  }
  compareWithRecord('vault-note', cases);
});

test('Vault, full synchronization: same notes, same result, same disk accesses in the same order as recorded', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW }); t.mock.method(performance, 'now', () => Date.now()); // otherwise a busy computer lists the folder more often
  const db = freshDb(); seedDatabase(db); const v = openVault(t, db);
  const insert = (table, row) => { const keys = Object.keys(row); db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row)); };
  const base = { source: 'fixture:check', created: '2026-12-10T00:00:00Z', updated: '2026-12-10T00:00:00Z' };
  // What the demo does not contain: an attested price, news with the same title, an untracked sector, an attested outcome, a price reconstruction, a lesson and a report.
  insert('quotes_daily', { id: 'q_check', ticker: 'AIR.PA', date: '2026-12-15', close: 180.5, close_verified_at: '2026-12-15T18:00:00Z', close_verification: 'check', ...base });
  for (const id of ['news_same_1', 'news_same_2']) insert('news', { id, date: '2026-12-14', title: 'Same title', url: 'https://example.org', summary: 'Check', sentiment: 0.2, tickers_json: '["AIR.PA","MC.PA"]', sectors_json: '["Luxe","Télécoms"]', impact: 'fort', regulation: id.endsWith('1') ? 1 : 0, ...base });
  insert('macro_signals', { id: 'macro_check', theme: 'Check', indicator: 'Check rate', value: 2, unit: '%', period: '2026-11', direction: 1, impact_duration_days: 30, severity: 0.5, sectors_json: '["Luxe","Télécoms"]', ...base });
  insert('forecasts', { id: 'fc_attested', ticker: 'AIR.PA', issued_at: '2026-08-01T10:00:00Z', horizon: '3M', target_date: '2026-10-30', reference_price: 100, p10: 90, p50: 104, p90: 118, expected_return_pct: 4, confidence: 0.6, scenarios_json: '{}', drivers_json: '[{"layer":"macro","direction":0.2,"weight":0.15,"label":"Check"}]', invalidation_json: '[{"condition":"close < 90","action":"review"}]', epistemic_json: '{}', sources_json: '["fixture:check"]', status: 'resolved', resolved_at: '2026-10-30T19:00:00Z', outcome_price: 108, error_pct: 3.8, brier: 0.1, outcome_quote_date: '2026-10-30', outcome_quote_source: 'fixture:check', outcome_quote_verified_at: '2026-10-30T18:00:00Z', outcome_quote_verification: 'check', ...base });
  insert('recommendations', { id: 'reco_check', ticker: 'AIR.PA', forecast_id: 'fc_attested', action: 'surveiller', conviction: 0.6, thesis: 'Check', arguments_json: '[{"tag":"FAIT","text":"Check","source":null}]', risks_json: '[]', potential_json: '{}', expected_return: 1, volatility: 20, sector_comparison_json: '{}', invalidation_level: 'Close < 90', review_date: '2026-12-30', data_sources_json: '[]', status: 'en_cours', ...base });
  if (!db.prepare('SELECT 1 FROM lessons').get()) insert('lessons', { id: 'lesson_check', date: '2026-10-31', ticker: 'AIR.PA', trigger_forecast: 'fc_attested', responsible_layer: 'macro', error_type: 'check', error_pct: 3.8, description: 'Check', policy_change: 'None', ...base });
  if (!db.prepare('SELECT 1 FROM weekly_reports').get()) insert('weekly_reports', fill('weekly_reports', { id: 'report_check', week_iso: '2026-W50', status: 'published', markdown: '# Week 50', ...base }));
  const [first, second] = db.prepare('SELECT slug FROM strategies ORDER BY slug').all();
  function fill(table, row) { const out = { ...row }; for (const c of db.prepare(`PRAGMA table_info(${table})`).all()) if (c.notnull && c.dflt_value === null && !(c.name in out)) out[c.name] = c.name.endsWith('_json') ? '{}' : /REAL|INT|NUM/i.test(c.type) ? 1 : 'check'; return out; }
  if (first) insert('strategy_backtests', fill('strategy_backtests', { id: 'bt_check', strategy_slug: first.slug, period: '2024–2026', observations: 500, total_return: 12.5, cagr: null, max_drawdown: 8, methodology_json: '{"limitations":["Check A.","Check B."]}', created: base.created }));
  if (second) insert('strategy_backtests', fill('strategy_backtests', { id: 'bt_unreadable', strategy_slug: second.slug, period: '2025', observations: 20, total_return: 1, cagr: 1, max_drawdown: 1, methodology_json: 'unreadable', created: base.created }));

  const cases = []; const step = async (name) => { v.calls.length = 0; v.logs.length = 0; const result = await v.client.syncAllFromDb(db); const files = v.files(); const { navigation, ...counts } = result; const writes = v.calls.filter((c) => c.startsWith('write')).length;
    cases.push({ name, summary: `${counts.written} written, ${counts.errors.length} refused, ${Object.keys(files).length} files, ${writes} writes`, output: settle(v, { counts, navigation, logs: v.logs, calls: v.calls, files }) }); return files; };
  const files = await step('empty vault'); t.mock.timers.tick(3_600_000); await step('nothing new');
  // By folder, so that a failure says which kind of note changed.
  for (const folder of [...new Set(Object.keys(files).map((rel) => rel.split('/')[0]))]) { const own = Object.fromEntries(Object.entries(files).filter(([rel]) => rel.split('/')[0] === folder)); cases.push({ name: `folder ${folder}`, summary: `${Object.keys(own).length} files`, output: settle(v, own) }); }
  t.mock.timers.tick(3_600_000); const forecast = Object.keys(files).find((rel) => rel.startsWith('05_') && files[rel].includes('fc_attested')); v.edit(forecast, '<!-- HUMAN:END -->', ''); v.edit('01_Entreprises/MC.PA.md', '## Context', '## Changed by hand');
  db.exec("UPDATE companies SET country='DE' WHERE ticker='SU.PA'; DELETE FROM dividends WHERE ticker='SU.PA'; UPDATE discord_forecasts SET ticker=NULL WHERE id=(SELECT MIN(id) FROM discord_forecasts)");
  await step('one damaged note, one conflict, changed data');
  // Rows with as little as the database accepts: the notes say what is missing.
  const bare = { source: 'fixture:check', created: '2026-12-10T00:00:00Z', updated: '2026-12-10T00:00:00Z' };
  insert('companies', { id: 'co_new', ticker: 'NEW.PA', name: 'New', sector: 'Luxe', country: 'FR', ...bare });
  insert('quotes_daily', { id: 'q_new', ticker: 'OR.PA', date: '2026-12-15', close: 10, ...bare });
  insert('dividends', { id: 'div_new', ticker: 'NEW.PA', fiscal_year: 2026, amount: 1, ...bare });
  insert('earnings', { id: 'earn_new', ticker: 'NEW.PA', period: 'FY2025', date_publication: '2026-02-01', ...bare });
  insert('forecasts', { id: 'fc_open', ticker: 'NEW.PA', issued_at: '2026-12-14T10:00:00Z', horizon: '3M', target_date: '2027-03-14', reference_price: 10, p10: 9, p50: 10, p90: 11, expected_return_pct: 0, confidence: 0.5, scenarios_json: '{}', drivers_json: '', invalidation_json: '', epistemic_json: '{}', sources_json: '[]', degraded: 1, status: 'open', ...bare });
  insert('news', { id: 'news_new', date: '2026-12-15', title: 'New', summary: 'Check', sentiment: 0, tickers_json: '["NEW.PA"]', sectors_json: '', impact: 'faible', ...bare }); insert('news', { id: 'news_alone', date: '2026-12-15', title: 'Alone', summary: 'Check', sentiment: 0, tickers_json: '', sectors_json: '', impact: 'faible', ...bare });
  for (const [id, period] of [['macro_new', '2026-12'], ['macro_old', '2026-10']]) insert('macro_signals', { id, theme: 'Alone', indicator: '', value: 1, period, direction: 0, impact_duration_days: 1, severity: 0, sectors_json: '', ...bare });
  insert('lessons', { id: 'lesson_new', date: '2026-12-15', responsible_layer: 'macro', error_type: 'check', description: 'Check', policy_change: 'None', ...bare });
  insert('contributors', { id: 'contrib_new', handle: 'new', server: 'Second server', ...bare });
  await step('rows with missing values'); db.close();
  compareWithRecord('vault-sync', cases);
});
