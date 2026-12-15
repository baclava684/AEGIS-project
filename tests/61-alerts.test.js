import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { createAlertRule, listAlertRules, updateAlertRule, listAlertEvents, markAlertEventsRead, evaluateAlerts, validateRuleInput, MAX_RULES_PER_OWNER } from '../src/engine/alerts.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { upFrom, downFrom } from './helpers/migrations.js';

const NOW = '2026-12-15T00:00:00Z';

function fixtureDb() {
  const db = openDatabase(':memory:');
  migrateUp(db);
  const company = db.prepare(`INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated)
    VALUES (?, ?, ?, 'Test', 'FR', 'EUR', ?, 'fixture:test', ?, ?)`);
  company.run('c1', 'AAA', 'Alpha', 1, NOW, NOW);
  company.run('c2', 'BBB', 'Beta', 1, NOW, NOW);
  company.run('c3', 'CCC', 'Gamma', 0, NOW, NOW);
  company.run('c4', 'DDD', 'Demo', 1, NOW, NOW);
  // Propriétaires actifs : les règles de clés révoquées ou inconnues ne sont pas évaluées.
  const key = db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES (?, ?, ?, '[\"read:data\"]', 1, ?)");
  for (const id of ['key_a', 'key_b', 'k']) key.run(id, id, `hash_${id}`, NOW);
  const q = db.prepare('INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  // 21 séances pour AAA (volume moyen 1000, dernier 5000), dernière hausse +10 %.
  for (let i = 0; i < 21; i += 1) {
    const d = new Date(Date.parse('2026-11-13') + i * 86400000).toISOString().slice(0, 10);
    const last = i === 20;
    q.run(`a${i}`, 'AAA', d, last ? 110 : 100, last ? 5000 : 1000, 'live:quotes_primary', NOW, NOW);
  }
  // BBB : baisse de 6 %, franchit 95 à la baisse.
  q.run('b1', 'BBB', '2026-12-02', 100, 800, 'live:quotes_primary', NOW, NOW);
  q.run('b2', 'BBB', '2026-12-03', 94, 900, 'live:quotes_primary', NOW, NOW);
  // CCC : hors watchlist, +20 %.
  q.run('c1', 'CCC', '2026-12-02', 10, 1, 'live:quotes_primary', NOW, NOW);
  q.run('c2', 'CCC', '2026-12-03', 12, 1, 'live:quotes_primary', NOW, NOW);
  // DDD : cours de démonstration uniquement → jamais évalué.
  q.run('d1', 'DDD', '2026-12-02', 10, 1, 'seed:demo', NOW, NOW);
  q.run('d2', 'DDD', '2026-12-03', 20, 1, 'seed:demo', NOW, NOW);
  return db;
}

test('Alertes : validation stricte des règles', () => {
  const bad = [
    null, [], { name: '', kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'up' } },
    { name: 'x', kind: 'magic', params: {} },
    { name: 'x', kind: 'price_change_pct', params: { threshold_pct: 0, direction: 'up' } },
    { name: 'x', kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'sideways' } },
    { name: 'x', kind: 'price_change_pct', params: { threshold_pct: '5', direction: 'up' } },
    { name: 'x', kind: 'volume_ratio', params: { min_ratio: 0.5 } },
    { name: 'x', kind: 'volume_ratio', params: { min_ratio: 2, lookback: 3 } },
    { name: 'x', kind: 'price_cross', params: { level: 10, direction: 'above' } },
    { name: 'x', kind: 'price_cross', ticker: 'AAA', params: { level: -1, direction: 'above' } },
    { name: 'x', kind: 'price_change_pct', ticker: "A'; DROP", params: { threshold_pct: 5, direction: 'up' } },
  ];
  for (const input of bad) assert.throws(() => validateRuleInput(input), (e) => e.statusCode === 400, JSON.stringify(input));
  assert.deepEqual(validateRuleInput({ name: ' v ', kind: 'volume_ratio', ticker: 'aaa', params: { min_ratio: 2 } }), { name: 'v', kind: 'volume_ratio', ticker: 'AAA', params: { min_ratio: 2, lookback: 20 } });
});

test('Alertes : déclenchements exacts, anti-doublon, démonstration et données anciennes exclues, isolation', () => {
  const db = fixtureDb();
  try {
    const up = createAlertRule(db, 'key_a', { name: 'Hausse 5 %', kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'up' } });
    const either = createAlertRule(db, 'key_a', { name: 'Variation 5 %', kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'either' } });
    const vol = createAlertRule(db, 'key_a', { name: 'Volume x3', kind: 'volume_ratio', ticker: 'AAA', params: { min_ratio: 3 } });
    const cross = createAlertRule(db, 'key_b', { name: 'BBB sous 95', kind: 'price_cross', ticker: 'BBB', params: { level: 95, direction: 'below' } });
    const offList = createAlertRule(db, 'key_b', { name: 'CCC', kind: 'price_change_pct', ticker: 'CCC', params: { threshold_pct: 5, direction: 'up' } });
    assert.throws(() => createAlertRule(db, 'key_a', { name: 'inconnu', kind: 'price_change_pct', ticker: 'ZZZ', params: { threshold_pct: 5, direction: 'up' } }), /inconnu/);

    const report = evaluateAlerts(db, { asOf: '2026-12-04', now: new Date('2026-12-04T10:00:00Z') });
    const events = (owner) => listAlertEvents(db, owner, { limit: 200 }).data;
    const a = events('key_a');
    const b = events('key_b');
    // key_a : hausse AAA (+10 %), variation AAA et BBB (−6 %), volume AAA (5000/1000 = 5).
    assert.deepEqual(a.map((e) => `${e.rule_name}:${e.ticker}`).sort(), ['Hausse 5 %:AAA', 'Variation 5 %:AAA', 'Variation 5 %:BBB', 'Volume x3:AAA'].sort());
    const volEvent = a.find((e) => e.rule_id === vol.id);
    assert.equal(volEvent.measured_value, 5);
    assert.equal(volEvent.observation_date, '2026-12-03');
    const bbb = a.find((e) => e.ticker === 'BBB');
    assert.ok(Math.abs(bbb.measured_value - -6) < 1e-9);
    assert.equal(bbb.details.close_attested, false);
    assert.match(bbb.details.note, /aucune cause/);
    // key_b : franchissement BBB à la baisse + CCC (hors watchlist mais ciblé explicitement).
    assert.deepEqual(b.map((e) => e.ticker).sort(), ['BBB', 'CCC']);
    assert.ok(!a.concat(b).some((e) => e.ticker === 'DDD'), 'cours de démonstration jamais évalués');
    assert.equal(report.triggered, 6);
    void up; void either; void cross; void offList;

    // Réévaluation : aucun doublon.
    const again = evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(again.triggered, 0);
    assert.equal(again.duplicates_ignored, 6);
    // Données trop anciennes : pas de déclenchement.
    const stale = evaluateAlerts(db, { asOf: '2026-12-20' });
    assert.equal(stale.triggered, 0);
    assert.ok(stale.skipped.stale_observation > 0);

    // Isolation : key_b ne peut ni lire ni modifier les règles/événements de key_a.
    assert.equal(listAlertRules(db, 'key_b').length, 2);
    assert.throws(() => updateAlertRule(db, 'key_b', up.id, { remove: true }), (e) => e.statusCode === 404);
    assert.equal(markAlertEventsRead(db, 'key_b', { ids: a.map((e) => e.id) }).updated, 0);
    assert.equal(listAlertEvents(db, 'key_a').unread, 4);
    assert.equal(markAlertEventsRead(db, 'key_a', { ids: [a[0].id, a[0].id] }).updated, 1);
    assert.equal(markAlertEventsRead(db, 'key_a', { all: true }).updated, 3);
    assert.equal(listAlertEvents(db, 'key_a', { unreadOnly: true }).data.length, 0);
    assert.throws(() => markAlertEventsRead(db, 'key_a', {}), /ids/);

    // Désactivation : plus d'évaluation ; suppression en cascade des événements.
    updateAlertRule(db, 'key_a', vol.id, { active: false });
    assert.equal(evaluateAlerts(db, { asOf: '2026-12-04', ownerKeyId: 'key_a' }).rules, 2);
    updateAlertRule(db, 'key_a', vol.id, { remove: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alert_events WHERE rule_id = ?').get(vol.id).n, 0);
  } finally { closeDatabase(db); }
});

test('Alertes : historique de volume insuffisant ignoré, limite de règles par clé', () => {
  const db = fixtureDb();
  try {
    createAlertRule(db, 'k', { name: 'Volume BBB', kind: 'volume_ratio', ticker: 'BBB', params: { min_ratio: 1 } });
    const r = evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(r.triggered, 0);
    assert.equal(r.skipped.insufficient_data, 1);
    for (let i = 1; i < MAX_RULES_PER_OWNER; i += 1) createAlertRule(db, 'k', { name: `r${i}`, kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'up' } });
    assert.throws(() => createAlertRule(db, 'k', { name: 'trop', kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'up' } }), (e) => e.statusCode === 409);
  } finally { closeDatabase(db); }
});

test('API alertes : 401/403, propriété par clé, CSRF de session, évaluation manuelle, page servie', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-alerts-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const call = (method, url, token, body, headers = {}) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const analystA = ctx.security.createApiKey({ name: 'A', role: 'analyst' }).key;
  const analystB = ctx.security.createApiKey({ name: 'B', role: 'analyst' }).key;
  const viewer = ctx.security.createApiKey({ name: 'V', role: 'viewer' }).key;
  const noRead = ctx.security.createApiKey({ name: 'N', scopes: ['research:run'] }).key;
  const rule = { name: 'Hausse AIR', kind: 'price_change_pct', ticker: 'AIR.PA', params: { threshold_pct: 3, direction: 'up' } };

  assert.equal((await call('GET', '/api/v1/alerts/rules')).status, 401);
  assert.equal((await call('POST', '/api/v1/alerts/rules', null, rule)).status, 401);
  assert.equal((await call('GET', '/api/v1/alerts/rules', noRead)).status, 403);
  assert.equal((await call('POST', '/api/v1/alerts/rules', viewer, rule)).status, 403, 'lecteur sans write:analyses');
  const created = await call('POST', '/api/v1/alerts/rules', analystA, rule);
  assert.equal(created.status, 201);
  const ruleId = (await created.json()).rule.id;
  assert.equal((await (await call('GET', '/api/v1/alerts/rules', analystA)).json()).rules.length, 1);
  assert.equal((await (await call('GET', '/api/v1/alerts/rules', analystB)).json()).rules.length, 0, 'isolation');
  assert.equal((await call('POST', `/api/v1/alerts/rules/${ruleId}/delete`, analystB)).status, 404);
  assert.equal((await call('POST', `/api/v1/alerts/rules/${ruleId}/active`, analystA, { active: 'non' })).status, 400);
  assert.equal((await call('POST', `/api/v1/alerts/rules/${ruleId}/active`, analystA, { active: false })).status, 200);
  assert.equal((await call('POST', '/api/v1/alerts/rules', analystA, { ...rule, kind: 'nope' })).status, 400);
  assert.equal((await call('GET', '/api/v1/alerts/events?unread=2', analystA)).status, 400);
  assert.equal((await call('GET', '/api/v1/alerts/events?foo=1', analystA)).status, 400);
  const events = await (await call('GET', '/api/v1/alerts/events?unread=1', analystA)).json();
  assert.deepEqual(events.data, []);
  const evaluated = await (await call('POST', '/api/v1/alerts/evaluate', analystA, {})).json();
  assert.equal(evaluated.report.rules, 0, 'règle désactivée non évaluée ; seuls les cours non démo comptent');
  assert.equal((await call('POST', '/api/v1/alerts/events/read', analystA, {})).status, 400);
  assert.equal((await call('GET', '/api/v1/alerts/unknown', analystA)).status, 404);
  // Session cookie sans en-tête anti-CSRF : écriture refusée.
  const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'meridien-spa' }, body: JSON.stringify({ api_key: analystA }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('POST', '/api/v1/alerts/rules', null, rule, { Cookie: cookie })).status, 403);
  assert.equal((await call('POST', '/api/v1/alerts/rules', null, rule, { Cookie: cookie, 'X-Requested-With': 'meridien-spa' })).status, 201);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'alert_rule_create'").get().n, 2);
  assert.equal((await fetch(`${base}/alertes`)).status, 200);
});

test('Revue : séance non clôturée ignorée, clé révoquée non évaluée, arrondi flottant, franchissement au niveau exact', () => {
  const db = fixtureDb();
  try {
    const q = db.prepare('INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const rule = createAlertRule(db, 'key_a', { name: 'BBB −5 %', kind: 'price_change_pct', ticker: 'BBB', params: { threshold_pct: 5, direction: 'down' } });
    // Ligne du jour (asOf) non attestée, cours intrajournalier −30 % : ignorée ; la comparaison porte sur les séances clôturées.
    q.run('b3', 'BBB', '2026-12-04', 65.8, 10, 'live:quotes_primary', NOW, NOW);
    const report = evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(report.skipped.session_not_closed, 1);
    const ev = listAlertEvents(db, 'key_a').data.find((e) => e.rule_id === rule.id);
    assert.equal(ev.observation_date, '2026-12-03', 'jamais figé sur un cours intrajournalier');
    assert.ok(Math.abs(ev.measured_value - -6) < 1e-9);
    // Clôture attestée (au moins une heure après la clôture de la place) : la séance du jour devient évaluable.
    db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('cz', 'ZZZ.PA', 'Zeta', 'T', 'FR', 'EUR', 0, 'fixture:test', ?, ?)").run(NOW, NOW);
    q.run('z1', 'ZZZ.PA', '2026-12-03', 100, 10, 'live:quotes_primary', NOW, NOW);
    q.run('z2', 'ZZZ.PA', '2026-12-04', 90, 10, 'live:quotes_primary', NOW, NOW);
    const zRule = createAlertRule(db, 'key_a', { name: 'Zeta', kind: 'price_change_pct', ticker: 'ZZZ.PA', params: { threshold_pct: 5, direction: 'down' } });
    evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(listAlertEvents(db, 'key_a').data.filter((e) => e.rule_id === zRule.id).length, 0, 'non attestée : pas de déclenchement le jour même');
    db.prepare("UPDATE quotes_daily SET close_verified_at = '2026-12-04T20:00:00Z', close_verification = 'provider_attested' WHERE id = 'z2'").run();
    evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.ok(listAlertEvents(db, 'key_a').data.some((e) => e.rule_id === zRule.id && e.observation_date === '2026-12-04' && e.details.close_attested === true));

    // Clé révoquée : ses règles ne déclenchent plus ; « local-demo » seulement en démonstration explicite.
    const revoked = createAlertRule(db, 'key_b', { name: 'CCC', kind: 'price_change_pct', ticker: 'CCC', params: { threshold_pct: 1, direction: 'up' } });
    db.prepare("UPDATE api_keys SET active = 0 WHERE id = 'key_b'").run();
    evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alert_events WHERE rule_id = ?').get(revoked.id).n, 0);
    const demo = createAlertRule(db, 'local-demo', { name: 'Démo', kind: 'price_change_pct', ticker: 'CCC', params: { threshold_pct: 1, direction: 'up' } });
    evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alert_events WHERE rule_id = ?').get(demo.id).n, 0);
    evaluateAlerts(db, { asOf: '2026-12-04', allowDemoOwner: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alert_events WHERE rule_id = ?').get(demo.id).n, 1);
  } finally { closeDatabase(db); }

  const db2 = openDatabase(':memory:');
  try {
    migrateUp(db2);
    db2.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('x', 'XXX', 'X', 'T', 'FR', 'EUR', 1, 'fixture:test', ?, ?)").run(NOW, NOW);
    db2.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created) VALUES ('o', 'o', 'h', '[]', 1, ?)").run(NOW);
    const q = db2.prepare('INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated) VALUES (?, ?, ?, ?, 1, ?, ?, ?)');
    q.run('1', 'XXX', '2026-12-01', 100, 'live:q', NOW, NOW);
    q.run('2', 'XXX', '2026-12-02', 101.1, 'live:q', NOW, NOW);
    createAlertRule(db2, 'o', { name: 'arrondi', kind: 'price_change_pct', ticker: 'XXX', params: { threshold_pct: 1.1, direction: 'up' } });
    assert.equal(evaluateAlerts(db2, { asOf: '2026-12-03' }).triggered, 1, '100 → 101,1 atteint 1,1 % malgré l’arrondi flottant');
    // Franchissement : 101,1 → 100 (niveau exact) puis 100 → 99 : « en dessous » au passage sous le niveau.
    q.run('3', 'XXX', '2026-12-03', 100, 'live:q', NOW, NOW);
    q.run('4', 'XXX', '2026-12-04', 99, 'live:q', NOW, NOW);
    createAlertRule(db2, 'o', { name: 'sous 100', kind: 'price_cross', ticker: 'XXX', params: { level: 100, direction: 'below' } });
    assert.equal(evaluateAlerts(db2, { asOf: '2026-12-04' }).skipped.session_not_closed, 2, 'séance du jour non attestée, comptée pour chacune des deux règles');
    const below = evaluateAlerts(db2, { asOf: '2026-12-05' });
    assert.equal(below.triggered, 1, 'de ≥ niveau à < niveau');
  } finally { closeDatabase(db2); }
});

test('Alertes initiés : nouvelle déclaration groupée par date de dépôt, regroupement de dirigeants, codes, démonstration exclue', () => {
  const db = fixtureDb();
  try {
    const ins = db.prepare(`INSERT INTO insider_transactions (transaction_index, instrument_type, cik, ticker, issuer_name, reporting_owner_cik, reporting_owner_name,
      officer_title, is_director, is_officer, transaction_date, filing_date, transaction_code, accession_number, filing_url, source, form_type)
      VALUES (?, 'non_derivative', '1', ?, 'Alpha', ?, ?, ?, 0, 1, ?, ?, ?, ?, ?, ?, ?)`);
    ins.run('0', 'AAA', '100', 'Owner One', 'CEO', '2026-11-28', '2026-12-01', 'P', '0000000001-26-000001', 'https://www.sec.gov/a1', 'sec_edgar', '4');
    ins.run('1', 'AAA', '100', 'Owner One', 'CEO', '2026-11-28', '2026-12-01', 'P', '0000000001-26-000001', 'https://www.sec.gov/a1', 'sec_edgar', '4');
    ins.run('0', 'AAA', '200', 'Owner Two', 'CFO', '2026-11-30', '2026-12-01', 'S', '0000000001-26-000002', 'https://www.sec.gov/a2', 'sec_edgar', '4');
    ins.run('0', 'AAA', '300', 'Owner Three', null, '2026-12-01', '2026-12-03', 'A', '0000000001-26-000003', null, 'sec_edgar', '4/A');
    ins.run('0', 'BBB', '900', 'Demo Owner', null, '2026-12-01', '2026-12-02', 'P', '0000000009-26-000009', null, 'seed:demo', '4');
    const filing = createAlertRule(db, 'key_a', { name: 'Dépôts AAA', kind: 'insider_filing', ticker: 'AAA', params: { window_days: 7 } });
    const buys = createAlertRule(db, 'key_a', { name: 'Achats', kind: 'insider_filing', params: { window_days: 7, codes: ['P'] } });
    const cluster = createAlertRule(db, 'key_a', { name: 'Trois dirigeants', kind: 'insider_cluster', params: { min_owners: 3, window_days: 30 } });
    assert.throws(() => createAlertRule(db, 'key_a', { name: 'x', kind: 'insider_filing', params: { codes: ['Z'] } }), /codes/);
    assert.throws(() => createAlertRule(db, 'key_a', { name: 'x', kind: 'insider_cluster', params: { min_owners: 1 } }), /min_owners/);

    evaluateAlerts(db, { asOf: '2026-12-04' });
    const events = listAlertEvents(db, 'key_a', { limit: 200 }).data;
    const of = (rule) => events.filter((e) => e.rule_id === rule.id).sort((a, b) => a.observation_date.localeCompare(b.observation_date));
    // Deux dates de dépôt → deux déclenchements ; le 1er décembre regroupe deux déclarations (lignes dédupliquées par accession).
    assert.deepEqual(of(filing).map((e) => [e.observation_date, e.measured_value]), [['2026-12-01', 2], ['2026-12-03', 1]]);
    const dec1 = of(filing)[0].details;
    assert.deepEqual(dec1.codes, ['P', 'S']);
    assert.equal(dec1.owner_count, 2);
    assert.match(dec1.note, /ni achat ni vente/);
    assert.equal(of(filing)[1].details.amendments, true, 'dépôt amendé 4/A signalé');
    // Filtre de codes : seuls les achats (P) ; BBB (démonstration) exclu.
    assert.deepEqual(of(buys).map((e) => [e.ticker, e.observation_date]), [['AAA', '2026-12-01']]);
    // Regroupement : 3 dirigeants distincts dans la fenêtre → un déclenchement daté du dernier dépôt.
    assert.deepEqual(of(cluster).map((e) => [e.ticker, e.observation_date, e.measured_value]), [['AAA', '2026-12-03', 3]]);
    // Idempotence ; fenêtre dépassée → rien de nouveau.
    assert.equal(evaluateAlerts(db, { asOf: '2026-12-04' }).triggered, 0);
    assert.equal(evaluateAlerts(db, { asOf: '2027-02-15' }).triggered, 0);
  } finally { closeDatabase(db); }
});

test('Migration 018 : reconstruction sans perte des déclenchements ; rollback retirant seulement les règles d’initiés', async () => {
  const { migrateDown } = await import('../src/db/migrator.js');
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    migrateDown(db, downFrom('018').length); // retour à 017, quelles que soient les migrations suivantes
    db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES ('alr_price', 'k', 'p', 'price_change_pct', NULL, '{}', 1, ?, ?)").run(NOW, NOW);
    db.prepare("INSERT INTO alert_events (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json, read_at) VALUES ('ale_1', 'alr_price', 'k', 'AAA', '2026-12-01', ?, 6, 5, '{}', ?)").run(NOW, NOW);
    assert.deepEqual(migrateUp(db), upFrom('018'));
    assert.equal(db.prepare("SELECT read_at FROM alert_events WHERE id = 'ale_1'").get().read_at, NOW, 'déclenchement et état de lecture conservés');
    db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES ('alr_ins', 'k', 'i', 'insider_filing', NULL, '{}', 1, ?, ?)").run(NOW, NOW);
    db.prepare("INSERT INTO alert_events (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json) VALUES ('ale_2', 'alr_ins', 'k', 'AAA', '2026-12-01', ?, 1, 1, '{}')").run(NOW);
    // La clé étrangère et la cascade sont toujours actives après reconstruction.
    assert.throws(() => db.prepare("INSERT INTO alert_events (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json) VALUES ('x', 'nope', 'k', 'A', '2026-12-01', ?, 1, 1, '{}')").run(NOW), /FOREIGN KEY/);
    assert.deepEqual(migrateDown(db, downFrom('018').length), downFrom('018'));
    assert.deepEqual(db.prepare('SELECT id FROM alert_rules ORDER BY id').all().map((r) => r.id), ['alr_price']);
    assert.deepEqual(db.prepare('SELECT id FROM alert_events ORDER BY id').all().map((r) => r.id), ['ale_1']);
    assert.throws(() => db.prepare("INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at) VALUES ('z', 'k', 'z', 'insider_cluster', NULL, '{}', 1, ?, ?)").run(NOW, NOW), /CHECK/);
    db.prepare("DELETE FROM alert_rules WHERE id = 'alr_price'").run();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alert_events').get().n, 0, 'cascade intacte après rollback');
  } finally { closeDatabase(db); }
});

test('Alertes politiques, délais de déclaration et dividendes à venir : fourchettes seulement, connaissance à la date, langage neutre', () => {
  const db = fixtureDb();
  try {
    const pol = db.prepare(`INSERT INTO political_disclosures (id, is_current, source, source_id, person_id, person_name, country, role, document_type, record_kind,
      ticker, asset_name, transaction_type, transaction_date, filing_date, publication_date, amount_min, amount_max, currency, source_url, verification_status,
      provenance_hash, retrieved_at, created_at, updated_at) VALUES (?, ?, 'house_clerk', ?, 'p1', 'Rep Fixture', 'US', 'Représentant', 'PTR', 'transaction',
      'AAA', 'Alpha', ?, ?, ?, ?, 1001, 15000, 'USD', 'https://disclosures-clerk.house.gov/fixture.pdf', 'human_reviewed', 'h', ?, ?, ?)`);
    pol.run('pd1', 1, 's1', 'purchase', '2026-10-01', '2026-12-02', '2026-12-02', NOW, NOW, NOW);
    pol.run('pd2', 0, 's2', 'sale', '2026-11-20', '2026-12-02', '2026-12-02', NOW, NOW, NOW); // version retirée : ignorée
    const ins = db.prepare(`INSERT INTO insider_transactions (transaction_index, instrument_type, cik, ticker, issuer_name, reporting_owner_cik, reporting_owner_name,
      transaction_date, filing_date, transaction_code, accession_number, source) VALUES (?, 'non_derivative', '1', 'AAA', 'Alpha', '7', 'Late Owner', ?, ?, 'S', ?, 'sec_edgar')`);
    ins.run('0', '2026-10-15', '2026-12-03', '0000000007-26-000001');
    ins.run('1', '2026-10-15', '2026-12-03', '0000000007-26-000001');
    ins.run('0', '2026-12-01', '2026-12-03', '0000000007-26-000002'); // délai de 2 jours : sous le seuil
    const div = db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, announce_date, ex_date, pay_date, currency, status, source, created, updated)
      VALUES (?, 'AAA', 2026, ?, ?, ?, ?, NULL, 'EUR', ?, ?, ?, ?)`);
    div.run('dv1', 'Annoncé', 1.2, '2026-11-30', '2026-12-10', 'announced', 'live:dividends-feed', NOW, NOW);
    div.run('dv2', 'Annulé', 0.5, '2026-11-30', '2026-12-11', 'cancelled', 'live:dividends-feed', NOW, NOW);
    div.run('dv3', 'Annoncé plus tard', 0.7, '2026-12-08', '2026-12-12', 'announced', 'live:dividends-feed', NOW, NOW);
    div.run('dv4', 'Démo', 9, '2026-11-01', '2026-12-09', 'announced', 'seed:demo', NOW, NOW);

    const political = createAlertRule(db, 'key_a', { name: 'Élus AAA', kind: 'political_transaction', ticker: 'AAA', params: { window_days: 7 } });
    const delay = createAlertRule(db, 'key_a', { name: 'Délais > 30 j', kind: 'disclosure_delay', ticker: 'AAA', params: { max_days: 30, scope: 'both' } });
    const dividend = createAlertRule(db, 'key_a', { name: 'Dividendes', kind: 'dividend_event', params: { horizon_days: 14 } });
    for (const bad of [{ kind: 'disclosure_delay', params: { max_days: 0, scope: 'both' } }, { kind: 'disclosure_delay', params: { max_days: 5, scope: 'all' } }, { kind: 'dividend_event', params: { horizon_days: 400 } }, { kind: 'dividend_event', params: { sources: 'independent' } }]) {
      assert.throws(() => createAlertRule(db, 'key_a', { name: 'x', ...bad }), (e) => e.statusCode === 400);
    }
    evaluateAlerts(db, { asOf: '2026-12-04' });
    const events = listAlertEvents(db, 'key_a', { limit: 200 }).data;
    const of = (r) => events.filter((e) => e.rule_id === r.id);
    const p = of(political);
    assert.equal(p.length, 1);
    assert.equal(p[0].details.count, 1, 'version retirée (is_current = 0) ignorée');
    assert.deepEqual(p[0].details.disclosures[0].amount_range, { min: 1001, max: 15000, currency: 'USD' });
    assert.equal(p[0].details.disclosures[0].disclosure_delay_days, 62);
    assert.match(p[0].details.note, /suspecte/);
    const d = of(delay);
    assert.equal(d.length, 2, 'un déclenchement par date de dépôt (politique 02/12, initié 03/12)');
    const insiderLate = d.find((e) => e.observation_date === '2026-12-03');
    assert.equal(insiderLate.details.count, 1, 'lignes d’une même accession comptées une fois ; délai de 2 jours exclu');
    assert.equal(insiderLate.measured_value, 49);
    assert.match(insiderLate.details.note, /pas, en soi, une irrégularité/);
    // Dividendes : annoncé et connu au 04/12 → oui ; annulé → non ; annoncé le 08/12 → pas encore connu ; démo → non.
    assert.deepEqual(of(dividend).map((e) => [e.ticker, e.observation_date, e.measured_value, e.details.amount, e.details.concordance]), [['AAA', '2026-12-10', 6, 1.2, 'single_source']]);
    evaluateAlerts(db, { asOf: '2026-12-08' });
    assert.deepEqual(listAlertEvents(db, 'key_a', { limit: 200 }).data.filter((e) => e.rule_id === dividend.id).map((e) => e.observation_date).sort(), ['2026-12-10', '2026-12-12']);
    assert.equal(evaluateAlerts(db, { asOf: '2026-12-08' }).triggered, 0, 'idempotent');
  } finally { closeDatabase(db); }
});

test('MCP : list_alert_events ne renvoie que les alertes de la clé appelante ; outils dividendes en lecture', async () => {
  const { invokeMcpTool } = await import('../src/mcp/tools.js');
  const { SecurityManager } = await import('../src/security/auth.js');
  const db = fixtureDb();
  try {
    createAlertRule(db, 'key_a', { name: 'A', kind: 'price_change_pct', params: { threshold_pct: 5, direction: 'either' } });
    createAlertRule(db, 'key_b', { name: 'B', kind: 'price_change_pct', ticker: 'CCC', params: { threshold_pct: 5, direction: 'up' } });
    evaluateAlerts(db, { asOf: '2026-12-04' });
    const ctx = { db, security: new SecurityManager({ db, sessionSecret: 'x'.repeat(40) }), config: { timezone: 'Europe/Paris' } };
    const a = await invokeMcpTool({ toolName: 'list_alert_events', args: {}, principal: { id: 'key_a', actor: 'a', scopes: ['read:data'] }, ctx });
    assert.ok(a.data.length > 0 && a.data.every((e) => e.rule_name === 'A'));
    const admin = await invokeMcpTool({ toolName: 'list_alert_events', args: {}, principal: { id: 'admin_x', actor: 'x', scopes: ['admin:jobs'] }, ctx });
    assert.equal(admin.data.length, 0, 'même un administrateur ne lit pas les alertes d’une autre clé');
    await assert.rejects(invokeMcpTool({ toolName: 'list_alert_events', args: {}, principal: { id: 'v', actor: 'v', scopes: ['research:run'] }, ctx }), (e) => e.statusCode === 403);
    await assert.rejects(invokeMcpTool({ toolName: 'list_dividend_events', args: { timing: 'soon' }, principal: { id: 'key_a', actor: 'a', scopes: ['read:data'] }, ctx }), (e) => e.statusCode === 400);
    const yields = await invokeMcpTool({ toolName: 'get_dividend_yields', args: { ticker: 'aaa' }, principal: { id: 'key_a', actor: 'a', scopes: ['read:data'] }, ctx });
    assert.ok(Array.isArray(yields.data) && yields.warnings.some((w) => w.includes('pas un meilleur investissement')));
  } finally { closeDatabase(db); }
});

test('Alertes dividendes : une ex-date à plusieurs lignes déclenche une fois, avec concordance ou divergence des sources', () => {
  const db = fixtureDb();
  try {
    const div = db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, announce_date, ex_date, pay_date, currency, status, source, created, updated)
      VALUES (?, 'AAA', 2026, ?, ?, '2026-11-30', ?, NULL, ?, 'announced', ?, ?, ?)`);
    div.run('c1', 'Ordinaire', 1.2, '2026-12-10', 'EUR', 'live:feed-a', NOW, NOW);
    div.run('c2', 'Ordinaire (flux B)', 1.2, '2026-12-10', 'EUR', 'live:feed-b', NOW, NOW); // même montant, autre source
    div.run('d1', 'Ordinaire', 0.8, '2026-12-11', 'EUR', 'live:feed-a', NOW, NOW);
    div.run('d2', 'Ordinaire (flux B)', 0.9, '2026-12-11', 'EUR', 'live:feed-b', NOW, NOW); // désaccord
    div.run('s1', 'Ordinaire', 0.5, '2026-12-12', 'EUR', 'live:feed-a', NOW, NOW);
    div.run('s2', 'Exceptionnel', 2, '2026-12-12', 'EUR', 'live:feed-a', NOW, NOW); // même source : versements additionnés
    const any = createAlertRule(db, 'key_a', { name: 'Tous', kind: 'dividend_event', ticker: 'AAA', params: { horizon_days: 14 } });
    const conc = createAlertRule(db, 'key_a', { name: 'Concordants', kind: 'dividend_event', ticker: 'AAA', params: { horizon_days: 14, sources: 'concordant' } });
    const div2 = createAlertRule(db, 'key_a', { name: 'Divergents', kind: 'dividend_event', ticker: 'AAA', params: { horizon_days: 14, sources: 'divergent' } });
    assert.equal(any.params.sources, 'any');
    const report = evaluateAlerts(db, { asOf: '2026-12-04' });
    assert.equal(report.duplicates_ignored, 0, 'aucune ligne perdue comme faux doublon');
    const events = listAlertEvents(db, 'key_a', { limit: 200 }).data;
    const of = (r) => events.filter((e) => e.rule_id === r.id).sort((a, b) => a.observation_date.localeCompare(b.observation_date));
    assert.deepEqual(of(any).map((e) => [e.observation_date, e.details.amount, e.details.concordance, e.details.source_count]), [
      ['2026-12-10', 1.2, 'concordant', 2],
      ['2026-12-11', null, 'divergent', 2],
      ['2026-12-12', 2.5, 'single_source', 1],
    ]);
    assert.deepEqual(of(any)[1].details.sources.map((x) => [x.source, x.amount]), [['live:feed-a', 0.8], ['live:feed-b', 0.9]]);
    assert.match(of(any)[1].details.note, /aucun montant n’est retenu/);
    assert.deepEqual(of(any)[2].details.sources[0].rows.map((r) => r.label).sort(), ['Exceptionnel', 'Ordinaire']);
    assert.deepEqual(of(conc).map((e) => e.observation_date), ['2026-12-10']);
    assert.deepEqual(of(div2).map((e) => e.observation_date), ['2026-12-11']);
    assert.ok(of(any).every((e) => e.measured_value === e.details.days_until_ex && e.threshold === 14));
  } finally { closeDatabase(db); }
});
