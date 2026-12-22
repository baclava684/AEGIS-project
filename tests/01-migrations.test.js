import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { upFrom, downFrom } from './helpers/migrations.js';

test('Migrations SQLite : up -> down -> up rejouées à blanc sans erreur (toutes les migrations du répertoire)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mig-'));
  const dbPath = path.join(tmp, 'mig.db');
  const db = openDatabase(dbPath);
  try {
    const up1 = migrateUp(db);
    assert.deepEqual(up1, upFrom('001'));

    // Idempotence de migrateUp
    const upAgain = migrateUp(db);
    assert.deepEqual(upAgain, []);

    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM companies').get().c, 8);

    // 004 conserve les corrections de provenance ; 003 et 002 suppriment leurs colonnes.
    const down2 = migrateDown(db, downFrom('002').length);
    assert.deepEqual(down2, downFrom('002'));
    assert.ok(!db.prepare('PRAGMA table_info(forecasts)').all().some((r) => r.name === 'model_json'));
    assert.ok(!db.prepare('PRAGMA table_info(forecasts)').all().some((r) => r.name === 'outcome_quote_date'));
    const colsAfterDown = db.prepare('PRAGMA table_info(access_requests)').all().map((r) => r.name);
    assert.ok(!colsAfterDown.includes('status'), 'La colonne status doit disparaître avec 002');
    assert.ok(!db.prepare('PRAGMA table_info(discord_forecasts)').all().some((r) => r.name === 'source_message_id'));
    const reUp2 = migrateUp(db);
    assert.deepEqual(reUp2, upFrom('002'));
    assert.ok(db.prepare('PRAGMA table_info(access_requests)').all().some((r) => r.name === 'status'));

    // Down complet : plus aucune table
    const down = migrateDown(db, downFrom('001').length);
    assert.deepEqual(down, downFrom('001'));
    const remainingTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    assert.equal(remainingTables.length, 0);

    // Replay up propre
    const up2 = migrateUp(db);
    assert.deepEqual(up2, upFrom('001'));
    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM dividends').get().c, 12);

    // Les nouvelles colonnes ont bien leurs défauts
    const req = db.prepare("INSERT INTO access_requests (id, reference, prenom, nom, email, profil, objectif, rgpd_consent, created) VALUES ('a1','ACC-2026-000001','A','B','a@b.fr','particulier','test',1,'2026-12-01T00:00:00Z')").run();
    assert.equal(req.changes, 1);
    assert.equal(db.prepare('SELECT status FROM access_requests WHERE id = ?').get('a1').status, 'pending');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Migration 004 : répare une variante 003 incomplète sans effacer les données ni qualifier à tort une vraie source', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-legacy-'));
  const db = openDatabase(path.join(tmp, 'legacy.db'));
  try {
    migrateUp(db);
    migrateDown(db, downFrom('003').length);
    // Variante historique de 003 : une partie seulement des colonnes avait été ajoutée
    // et la table de reconstitution était absente.
    db.exec(`ALTER TABLE quotes_daily ADD COLUMN close_verified_at TEXT;
      ALTER TABLE forecasts ADD COLUMN outcome_quote_date TEXT;
      INSERT INTO schema_migrations (version, applied_at) VALUES ('003_outcomes_and_backtests', '2026-12-01T00:00:00Z');`);
    seedDatabase(db);
    db.prepare("UPDATE earnings SET source='seed:legacy-example / Communiqué Airbus T3 2026' WHERE id='earn_AIR.PA_2026-Q3'").run();
    db.prepare(`INSERT INTO earnings (id,ticker,period,date_publication,revenue,source,created,updated)
      VALUES ('earn_reel','AIR.PA','2026-Q4','2026-11-30',123456,'seed:legacy-example / Fournisseur autorisé',
      '2026-12-02T10:00:00Z','2026-12-02T10:00:00Z')`).run();
    db.prepare("UPDATE dividends SET source='seed:legacy-example / Source réellement révisée', updated='2026-12-02T10:00:00Z' WHERE id='div_AIR.PA_2025_annuel'").run();
    // Known demo rows are recognised whatever product name their source or URL host carried.
    db.prepare("UPDATE dividends SET amount=2.10, source='seed:legacy-example / Estimation Other / politique Airbus', created='2026-12-01T07:00:00+01:00', updated='2026-12-01T07:00:00+01:00' WHERE id='div_AIR.PA_2026_annuel'").run();
    db.prepare("UPDATE news SET url='https://other.local/sources/air-nov-2026', source='seed:legacy-example / Communiqué presse / AMF', created='2026-12-01T07:00:00+01:00', updated='2026-12-01T07:00:00+01:00' WHERE id='news_2026_11_27_air_cadence'").run();
    db.prepare("UPDATE news SET url='https://example.org/real-article', source='seed:legacy-example / Dépêche énergie', created='2026-12-01T07:00:00+01:00', updated='2026-12-01T07:00:00+01:00' WHERE id='news_2026_11_26_tte_gnl'").run();
    db.prepare("UPDATE discord_forecasts SET brier=0.4 WHERE id='dfc_2026_08_10_mc'").run();
    db.prepare("UPDATE contributors SET brier=0.3 WHERE handle='v_delacroix'").run();
    const count = db.prepare('SELECT COUNT(*) AS n FROM earnings').get().n;

    assert.deepEqual(migrateUp(db), upFrom('004'));
    for (const [table, names] of Object.entries({
      quotes_daily: ['close_verified_at', 'close_verification'],
      forecasts: ['outcome_quote_date', 'outcome_quote_source', 'outcome_quote_verified_at', 'outcome_quote_verification'],
      discord_forecasts: ['outcome_quote_date', 'outcome_quote_source', 'outcome_quote_verified_at', 'outcome_quote_verification'],
    })) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
      for (const name of names) assert.ok(columns.includes(name), `${table}.${name}`);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM earnings').get().n, count);
    assert.equal(db.prepare("SELECT source FROM earnings WHERE id='earn_AIR.PA_2026-Q3'").get().source, 'seed:legacy-example / Communiqué Airbus T3 2026');
    const real = db.prepare("SELECT revenue,source FROM earnings WHERE id='earn_reel'").get();
    assert.equal(real.revenue, 123456);
    assert.equal(real.source, 'unverified:legacy / Fournisseur autorisé');
    assert.equal(db.prepare("SELECT source FROM dividends WHERE id='div_AIR.PA_2025_annuel'").get().source, 'unverified:legacy / Source réellement révisée');
    assert.equal(db.prepare("SELECT source FROM dividends WHERE id='div_AIR.PA_2026_annuel'").get().source, 'seed:legacy-example / Estimation Other / politique Airbus');
    assert.equal(db.prepare("SELECT source FROM news WHERE id='news_2026_11_27_air_cadence'").get().source, 'seed:legacy-example / Communiqué presse / AMF');
    assert.equal(db.prepare("SELECT source FROM news WHERE id='news_2026_11_26_tte_gnl'").get().source, 'unverified:legacy / Dépêche énergie');
    assert.equal(db.prepare("SELECT brier FROM discord_forecasts WHERE id='dfc_2026_08_10_mc'").get().brier, null);
    assert.equal(db.prepare("SELECT brier FROM contributors WHERE handle='v_delacroix'").get().brier, null);
    assert.equal(db.prepare("SELECT close_verification FROM quotes_daily LIMIT 1").get().close_verification, null);
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='strategy_backtests'").get());

    // L'annulation de 004 ne réintroduit pas les données trompeuses ; rejouer 004 est stable.
    assert.deepEqual(migrateDown(db, downFrom('005').length), downFrom('005'));
    assert.equal(db.prepare("SELECT source FROM earnings WHERE id='earn_reel'").get().source, real.source);
    assert.deepEqual(migrateUp(db), upFrom('005'));
    assert.equal(db.prepare("SELECT source FROM earnings WHERE id='earn_reel'").get().source, real.source);
    assert.deepEqual(migrateDown(db, downFrom('004').length), downFrom('004'));
    assert.deepEqual(migrateUp(db), upFrom('004'));
    assert.equal(db.prepare("SELECT revenue FROM earnings WHERE id='earn_reel'").get().revenue, 123456);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Migration 039: the forecast model keeps one row, with its status and validation, under the AEGIS name', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-model-name-'));
  const db = openDatabase(path.join(tmp, 'models.db'));
  try {
    migrateUp(db);
    migrateDown(db, downFrom('039').length);
    const add = db.prepare(`INSERT INTO model_registry (id, name, version, kind, status, data_sources_json, parameters_json, validation_json, gate_json, limitations_json, created, updated)
      VALUES (?, ?, '2.0.0', ?, 'rejected', '[]', '{}', '{"n":7}', '{}', '[]', 'x', 'x')`);
    add.run('other-forecast@2.0.0', 'other-forecast', 'forecast');
    add.run('aegis-decision@2.0.0', 'aegis-decision', 'decision');
    assert.deepEqual(migrateUp(db), upFrom('039'));
    assert.deepEqual(db.prepare('SELECT id, name, status, validation_json AS v FROM model_registry ORDER BY id').all().map((r) => ({ ...r })), [
      { id: 'aegis-decision@2.0.0', name: 'aegis-decision', status: 'rejected', v: '{"n":7}' },
      { id: 'aegis-forecast@2.0.0', name: 'aegis-forecast', status: 'rejected', v: '{"n":7}' },
    ]);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
