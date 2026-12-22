import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import {
  ALERT_KINDS, SYSTEM_KINDS, createAlertRule, evaluateAlerts, listAlertEvents, recordJobHealthEvents, sanitizeJobError, validateRuleInput,
} from '../src/engine/alerts.js';
import { applyDirectionalGate } from '../src/engine/validator.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { upFrom, downFrom } from './helpers/migrations.js';

const NOW = '2026-12-15T00:00:00Z';

// Jeu d'essai déterministe (sources « live:… » fictives de test, jamais une donnée applicative).
function fixtureDb() {
  const db = openDatabase(':memory:');
  migrateUp(db);
  const company = db.prepare(`INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated)
    VALUES (?, ?, ?, 'Test', 'FR', 'EUR', ?, 'fixture:test', ?, ?)`);
  company.run('c1', 'AAA', 'Alpha', 1, NOW, NOW);
  company.run('c2', 'BBB', 'Beta', 1, NOW, NOW);
  const key = db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES (?, ?, ?, '[\"read:data\"]', ?, ?)");
  key.run('key_a', 'key_a', 'hash_a', 1, NOW);
  key.run('key_off', 'key_off', 'hash_off', 0, NOW);
  const q = db.prepare('INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  q.run('a1', 'AAA', '2026-12-02', 100, 1000, 'live:quotes_primary', NOW, NOW);
  q.run('a2', 'AAA', '2026-12-03', 110, 1000, 'live:quotes_primary', NOW, NOW);
  q.run('b1', 'BBB', '2026-12-02', 50, 1000, 'live:quotes_primary', NOW, NOW);
  q.run('b2', 'BBB', '2026-12-03', 51, 1000, 'live:quotes_primary', NOW, NOW);
  return db;
}

function insertForecast(db, { id, ticker, issuedAt, target = '2027-03-01', p10, p50, p90, horizon = '3M', status = 'open' }) {
  db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence,
    scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, status, source, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0.5, '[]', '[]', '[]', '{}', '[]', ?, 'fixture:test', ?, ?)`)
    .run(id, ticker, issuedAt, horizon, target, p50, p10, p50, p90, status, NOW, NOW);
}

function insertPublication(db, { id, ticker, date, typeCode, title }) {
  db.prepare(`INSERT INTO regulatory_publications (id, source, ticker, issuer_name, title, type_code, type_label_fr, published_date, published_at_raw,
    document_url, retrieved_at, created, updated) VALUES (?, 'amf_info_financiere', ?, 'Alpha SA', ?, ?, 'Informations réglementées continues', ?, ?, ?, ?, ?, ?)`)
    .run(id, ticker, title, typeCode, date, `${date}T07:00:00+01:00`, `https://www.info-financiere.gouv.fr/doc/${id}`, NOW, NOW, NOW);
}

test('Moniteurs : validation stricte des nouveaux types', () => {
  assert.ok(ALERT_KINDS.includes('forecast_band_exit') && ALERT_KINDS.includes('regulatory_publication') && ALERT_KINDS.includes('job_health'));
  assert.deepEqual(SYSTEM_KINDS, ['job_health']);
  assert.deepEqual(validateRuleInput({ name: 'b', kind: 'forecast_band_exit', params: {} }).params, { side: 'either', horizon: null });
  assert.deepEqual(validateRuleInput({ name: 'b', kind: 'forecast_band_exit', params: { side: 'below', horizon: '6M' } }).params, { side: 'below', horizon: '6M' });
  assert.throws(() => validateRuleInput({ name: 'b', kind: 'forecast_band_exit', params: { side: 'up' } }), /side/);
  assert.throws(() => validateRuleInput({ name: 'b', kind: 'forecast_band_exit', params: { horizon: '2Y' } }), /horizon/);
  assert.deepEqual(validateRuleInput({ name: 'r', kind: 'regulatory_publication', params: { type_codes: ['013006', '001006', '001006'] } }).params,
    { window_days: 3, type_codes: ['001006', '013006'] });
  assert.throws(() => validateRuleInput({ name: 'r', kind: 'regulatory_publication', params: { window_days: 31 } }), /window_days/);
  assert.throws(() => validateRuleInput({ name: 'r', kind: 'regulatory_publication', params: { type_codes: ['<script>'] } }), /type_codes/);
  assert.deepEqual(validateRuleInput({ name: 'j', kind: 'job_health', params: { jobs: ['vault_backup', 'ingest_quotes'] } }).params,
    { jobs: ['ingest_quotes', 'vault_backup'], include_degraded: false });
  assert.throws(() => validateRuleInput({ name: 'j', kind: 'job_health', ticker: 'AAA', params: {} }), /does not apply to any symbol/);
  assert.throws(() => validateRuleInput({ name: 'j', kind: 'job_health', params: { jobs: ['DROP TABLE'] } }), /jobs/);
  assert.throws(() => validateRuleInput({ name: 'j', kind: 'job_health', params: { include_degraded: 'oui' } }), /boolean/);
});

test('Sortie de bande P10–P90 : changement d’état, côté, horizon, anti-doublon et diffusion par webhook', () => {
  const db = fixtureDb();
  try {
    insertForecast(db, { id: 'fc_a', ticker: 'AAA', issuedAt: '2026-11-20T17:45:00Z', p10: 95, p50: 100, p90: 105 });
    // Prévision échue ou résolue : jamais utilisée.
    insertForecast(db, { id: 'fc_old', ticker: 'AAA', issuedAt: '2026-11-25T17:45:00Z', target: '2026-12-01', p10: 1, p50: 2, p90: 3 });
    insertForecast(db, { id: 'fc_res', ticker: 'AAA', issuedAt: '2026-11-26T17:45:00Z', p10: 1, p50: 2, p90: 3, status: 'resolved' });
    // BBB : déjà hors bande la veille → pas de nouvelle sortie.
    insertForecast(db, { id: 'fc_b', ticker: 'BBB', issuedAt: '2026-11-20T17:45:00Z', p10: 40, p50: 45, p90: 49 });
    const either = createAlertRule(db, 'key_a', { name: 'Bande', kind: 'forecast_band_exit', params: {} });
    createAlertRule(db, 'key_a', { name: 'Bande basse', kind: 'forecast_band_exit', params: { side: 'below' } });
    createAlertRule(db, 'key_a', { name: 'Bande 6M', kind: 'forecast_band_exit', params: { horizon: '6M' } });
    const price = createAlertRule(db, 'key_a', { name: 'Hausse', kind: 'price_change_pct', ticker: 'AAA', params: { threshold_pct: 5, direction: 'up' } });

    const report = evaluateAlerts(db, { asOf: '2026-12-04', now: new Date('2026-12-04T10:00:00Z') });
    const events = listAlertEvents(db, 'key_a', { limit: 50 }).data;
    const band = events.filter((e) => e.kind === 'forecast_band_exit');
    assert.deepEqual(band.map((e) => `${e.rule_name}:${e.ticker}`), ['Bande:AAA'], 'seule la sortie haussière de AAA (BBB déjà hors bande, filtre bas, horizon 6M absent)');
    const [event] = band;
    assert.equal(event.measured_value, 110);
    assert.equal(event.threshold, 105, 'seuil franchi = P90');
    assert.equal(event.details.forecast.forecast_id, 'fc_a', 'prévision ouverte non échue la plus récente');
    assert.equal(event.details.forecast.side, 'above');
    assert.match(event.details.note, /judged at maturity/);
    assert.equal(report.skipped.no_open_forecast, 2, 'règle 6M : aucune prévision ouverte de cet horizon (AAA et BBB)');
    // Correctif : les alertes de cours rejoignent aussi new_events (donc les webhooks).
    assert.ok(report.new_events.some((e) => e.alert_id === either.id), 'sortie de bande diffusée');
    assert.ok(report.new_events.some((e) => e.alert_id === price.id), 'alerte de cours diffusée');
    const again = evaluateAlerts(db, { asOf: '2026-12-04', now: new Date('2026-12-04T11:00:00Z') });
    assert.equal(again.triggered, 0);
    assert.equal(again.new_events.length, 0, 'aucune rediffusion');
  } finally { closeDatabase(db); }
});

test('Sortie de bande : prévision émise après la séance précédente → la veille compte comme dans la bande', () => {
  const db = fixtureDb();
  try {
    insertForecast(db, { id: 'fc_late', ticker: 'BBB', issuedAt: '2026-12-03T08:00:00Z', p10: 52, p50: 55, p90: 58 });
    createAlertRule(db, 'key_a', { name: 'Bande', kind: 'forecast_band_exit', ticker: 'BBB', params: { side: 'below' } });
    evaluateAlerts(db, { asOf: '2026-12-04', now: new Date('2026-12-04T10:00:00Z') });
    const [event] = listAlertEvents(db, 'key_a').data;
    assert.equal(event.threshold, 52, 'seuil franchi = P10');
    assert.equal(event.details.forecast.side, 'below');
  } finally { closeDatabase(db); }
});

test('Publications AMF : regroupées par date, fenêtre, filtre de type, lien officiel', () => {
  const db = fixtureDb();
  try {
    insertPublication(db, { id: 'p1', ticker: 'AAA', date: '2026-12-03', typeCode: '001006', title: 'Communiqué de résultats' });
    insertPublication(db, { id: 'p2', ticker: 'AAA', date: '2026-12-03', typeCode: '013006', title: 'Déclaration des droits de vote' });
    insertPublication(db, { id: 'p3', ticker: 'AAA', date: '2026-11-20', typeCode: '001006', title: 'Ancien' });
    insertPublication(db, { id: 'p4', ticker: 'AAA', date: '2026-12-05', typeCode: '001006', title: 'Futur à la date d’évaluation' });
    createAlertRule(db, 'key_a', { name: 'Toutes', kind: 'regulatory_publication', ticker: 'AAA', params: {} });
    createAlertRule(db, 'key_a', { name: 'Résultats', kind: 'regulatory_publication', params: { type_codes: ['001006'] } });
    const report = evaluateAlerts(db, { asOf: '2026-12-04', now: new Date('2026-12-04T10:00:00Z') });
    const events = listAlertEvents(db, 'key_a').data;
    const all = events.find((e) => e.rule_name === 'Toutes');
    const results = events.find((e) => e.rule_name === 'Résultats');
    assert.equal(events.length, 2);
    assert.equal(all.observation_date, '2026-12-03');
    assert.equal(all.measured_value, 2);
    assert.deepEqual(all.details.publications.map((p) => p.id), ['p1', 'p2']);
    assert.equal(results.measured_value, 1);
    assert.match(results.details.publications[0].document_url, /^https:\/\/www\.info-financiere\.gouv\.fr\//);
    assert.match(all.details.note, /says nothing about its content/);
    assert.equal(report.new_events.length, 2);
  } finally { closeDatabase(db); }
});

test('Santé des jobs : un déclenchement par job et par jour, filtres, clé révoquée, erreur assainie ; ignoré par l’évaluation de marché', () => {
  const db = fixtureDb();
  try {
    const all = createAlertRule(db, 'key_a', { name: 'Tous', kind: 'job_health', params: {} });
    createAlertRule(db, 'key_a', { name: 'Sauvegarde', kind: 'job_health', params: { jobs: ['vault_backup'], include_degraded: true } });
    createAlertRule(db, 'key_off', { name: 'Révoquée', kind: 'job_health', params: {} });
    const failed = { job: 'ingest_quotes', status: 'failed', attempt: 3, started_at: '2026-12-04T09:00:00Z', ended_at: '2026-12-04T09:00:05Z',
      correlation_id: 'cor_x', error: 'GET https://api.example.com/q?apikey=abc échoue ; token mrd_0123456789abcdef0123 refusé' };
    const first = recordJobHealthEvents(db, failed, { now: new Date('2026-12-04T09:00:06Z') });
    assert.equal(first.triggered, 1, 'règle « Tous » seulement (filtre de job, clé révoquée)');
    assert.equal(first.new_events[0].alert_id, all.id);
    assert.equal(first.new_events[0].ticker, 'job:ingest_quotes');
    const stored = listAlertEvents(db, 'key_a').data[0];
    assert.equal(stored.details.job, 'ingest_quotes');
    assert.doesNotMatch(stored.details.error, /example\.com|mrd_0123/, 'URL et jeton masqués');
    assert.match(stored.details.error, /\[URL hidden\]/);
    assert.equal(recordJobHealthEvents(db, { ...failed, ended_at: '2026-12-04T15:00:00Z' }).duplicates_ignored, 1, 'même job, même jour');
    assert.equal(recordJobHealthEvents(db, { job: 'vault_backup', status: 'degraded', ended_at: '2026-12-04T03:00:00Z' }).triggered, 1, 'dégradé seulement si demandé');
    assert.equal(recordJobHealthEvents(db, { job: 'ingest_quotes', status: 'ok' }).triggered, 0);
    assert.equal(recordJobHealthEvents(db, null).triggered, 0);
    const market = evaluateAlerts(db, { asOf: '2026-12-04', now: new Date('2026-12-04T10:00:00Z') });
    assert.equal(market.checked, 0, 'règles système ignorées par l’évaluation de marché');
    assert.equal(sanitizeJobError('a'.repeat(500)).length <= 240, true);
    assert.equal(sanitizeJobError('clé sk-ABCDEFGHIJKLMNOP refusée'), 'clé [token hidden] refusée');
  } finally { closeDatabase(db); }
});

test('Planificateur : un job en échec crée l’alerte de santé sans changer son statut', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-jobhealth-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    ctx.db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES ('key_ops', 'ops', 'hash_ops', '[\"admin:jobs\"]', 1, ?)").run(NOW);
    createAlertRule(ctx.db, 'key_ops', { name: 'Échecs', kind: 'job_health', params: { jobs: ['healthcheck'] } });
    ctx.scheduler.handlers.healthcheck = async () => { throw new Error('panne simulée'); };
    const run = await ctx.scheduler.runJob('healthcheck');
    assert.equal(run.status, 'failed');
    const [event] = listAlertEvents(ctx.db, 'key_ops').data;
    assert.equal(event.kind, 'job_health');
    assert.equal(event.details.job, 'healthcheck');
    assert.ok(event.details.error, 'message d’erreur présent');
    assert.doesNotMatch(event.details.error, /panne simulée/, 'le planificateur masque déjà le détail (safeJobError)');
  } finally { ctx.close(); }
});

test('API : une alerte de santé des jobs exige admin:jobs', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-jobhealth-api-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const analyst = ctx.security.createApiKey({ name: 'analyste', scopes: ['read:data', 'write:analyses'] });
    const admin = ctx.security.createApiKey({ name: 'ops', scopes: ['read:data', 'write:analyses', 'admin:jobs'] });
    const post = (key, body) => fetch(`${base}/api/v1/alerts/rules`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const job = { name: 'Échecs', kind: 'job_health', params: {} };
    assert.equal((await post(analyst.key, job)).status, 403);
    assert.equal((await post(admin.key, job)).status, 201);
    const band = await post(analyst.key, { name: 'Bande', kind: 'forecast_band_exit', params: { side: 'either' } });
    assert.equal(band.status, 201, 'les moniteurs de marché restent ouverts aux analystes');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  }
});

test('Migration 032 : reconstruction sans perte ; rollback retirant seulement les nouveaux types', () => {
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    migrateDown(db, downFrom('032').length);
    db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES ('alr_div', 'k', 'd', 'dividend_event', NULL, '{}', 1, ?, ?)").run(NOW, NOW);
    db.prepare("INSERT INTO alert_events (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json, read_at) VALUES ('ale_1', 'alr_div', 'k', 'AAA', '2026-12-01', ?, 6, 5, '{}', ?)").run(NOW, NOW);
    assert.throws(() => db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES ('x', 'k', 'x', 'job_health', NULL, '{}', 1, ?, ?)").run(NOW, NOW), /CHECK/);
    assert.deepEqual(migrateUp(db), upFrom('032'));
    assert.equal(db.prepare("SELECT read_at FROM alert_events WHERE id = 'ale_1'").get().read_at, NOW, 'déclenchement et lecture conservés');
    db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES ('alr_job', 'k', 'j', 'job_health', NULL, '{}', 1, ?, ?)").run(NOW, NOW);
    db.prepare("INSERT INTO alert_events (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json) VALUES ('ale_2', 'alr_job', 'k', 'job:x', '2026-12-01', ?, 1, 1, '{}')").run(NOW);
    assert.throws(() => db.prepare("INSERT INTO alert_events (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json) VALUES ('y', 'nope', 'k', 'A', '2026-12-01', ?, 1, 1, '{}')").run(NOW), /FOREIGN KEY/);
    assert.deepEqual(migrateDown(db, downFrom('032').length), downFrom('032'));
    assert.deepEqual(db.prepare('SELECT id FROM alert_rules ORDER BY id').all().map((r) => r.id), ['alr_div']);
    assert.deepEqual(db.prepare('SELECT id FROM alert_events ORDER BY id').all().map((r) => r.id), ['ale_1']);
    db.prepare("DELETE FROM alert_rules WHERE id = 'alr_div'").run();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alert_events').get().n, 0, 'cascade intacte après rollback');
  } finally { closeDatabase(db); }
});

test('Garde-fou directionnel (ADR-019) : aucun appel acheter/vendre non validé', async () => {
  assert.deepEqual(applyDirectionalGate('conserver'), { action: 'conserver', gated: false });
  assert.deepEqual(applyDirectionalGate('surveiller'), { action: 'surveiller', gated: false });
  assert.deepEqual(applyDirectionalGate('acheter', { validated: true }), { action: 'acheter', gated: false });
  for (const action of ['acheter', 'vendre']) {
    const gate = applyDirectionalGate(action);
    assert.equal(gate.action, 'surveiller');
    assert.equal(gate.gated, true);
    assert.equal(gate.original_action, action);
    assert.match(gate.reason, /TD-001/);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-gate-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    assert.equal(ctx.pipeline.directionalSignalValidated, false, 'désactivé par défaut');
    for (const horizon of ['1M', '1A']) {
      const run = await ctx.pipeline.runForCompany('AIR.PA', { horizon });
      assert.ok(!['acheter', 'vendre'].includes(run.recommendation.action), `${horizon} : ${run.recommendation.action}`);
      assert.ok(run.recommendation.directional_gate, 'décision tracée dans la recommandation');
    }
  } finally { ctx.close(); }
});
