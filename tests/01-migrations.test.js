import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';

test('Migrations SQLite : up -> down -> up rejouées à blanc sans erreur (001 à 017)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-mig-'));
  const dbPath = path.join(tmp, 'mig.db');
  const db = openDatabase(dbPath);
  try {
    const up1 = migrateUp(db);
    assert.deepEqual(up1, ['001_initial', '002_admin_and_sync', '003_outcomes_and_backtests', '004_legacy_integrity', '005_forecast_model_metadata', '006_dividend_event_identity', '007_quantitative_research', '008_insider_transactions', '009_political_disclosures', '010_ingestion_checkpoints', '011_insider_filing_metadata', '012_sec_filing_observations', '013_sec_filing_queue', '014_sec_shared_quota', '015_provider_registry', '016_api_key_roles', '017_market_alerts']);

    // Idempotence de migrateUp
    const upAgain = migrateUp(db);
    assert.deepEqual(upAgain, []);

    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM companies').get().c, 8);

    // 004 conserve les corrections de provenance ; 003 et 002 suppriment leurs colonnes.
    const down2 = migrateDown(db, 16);
    assert.deepEqual(down2, ['017_market_alerts', '016_api_key_roles', '015_provider_registry', '014_sec_shared_quota', '013_sec_filing_queue', '012_sec_filing_observations', '011_insider_filing_metadata', '010_ingestion_checkpoints', '009_political_disclosures', '008_insider_transactions', '007_quantitative_research', '006_dividend_event_identity', '005_forecast_model_metadata', '004_legacy_integrity', '003_outcomes_and_backtests', '002_admin_and_sync']);
    assert.ok(!db.prepare('PRAGMA table_info(forecasts)').all().some((r) => r.name === 'model_json'));
    assert.ok(!db.prepare('PRAGMA table_info(forecasts)').all().some((r) => r.name === 'outcome_quote_date'));
    const colsAfterDown = db.prepare('PRAGMA table_info(access_requests)').all().map((r) => r.name);
    assert.ok(!colsAfterDown.includes('status'), 'La colonne status doit disparaître avec 002');
    assert.ok(!db.prepare('PRAGMA table_info(discord_forecasts)').all().some((r) => r.name === 'source_message_id'));
    const reUp2 = migrateUp(db);
    assert.deepEqual(reUp2, ['002_admin_and_sync', '003_outcomes_and_backtests', '004_legacy_integrity', '005_forecast_model_metadata', '006_dividend_event_identity', '007_quantitative_research', '008_insider_transactions', '009_political_disclosures', '010_ingestion_checkpoints', '011_insider_filing_metadata', '012_sec_filing_observations', '013_sec_filing_queue', '014_sec_shared_quota', '015_provider_registry', '016_api_key_roles', '017_market_alerts']);
    assert.ok(db.prepare('PRAGMA table_info(access_requests)').all().some((r) => r.name === 'status'));

    // Down complet : plus aucune table
    const down = migrateDown(db, 17);
    assert.deepEqual(down, ['017_market_alerts', '016_api_key_roles', '015_provider_registry', '014_sec_shared_quota', '013_sec_filing_queue', '012_sec_filing_observations', '011_insider_filing_metadata', '010_ingestion_checkpoints', '009_political_disclosures', '008_insider_transactions', '007_quantitative_research', '006_dividend_event_identity', '005_forecast_model_metadata', '004_legacy_integrity', '003_outcomes_and_backtests', '002_admin_and_sync', '001_initial']);
    const remainingTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    assert.equal(remainingTables.length, 0);

    // Replay up propre
    const up2 = migrateUp(db);
    assert.deepEqual(up2, ['001_initial', '002_admin_and_sync', '003_outcomes_and_backtests', '004_legacy_integrity', '005_forecast_model_metadata', '006_dividend_event_identity', '007_quantitative_research', '008_insider_transactions', '009_political_disclosures', '010_ingestion_checkpoints', '011_insider_filing_metadata', '012_sec_filing_observations', '013_sec_filing_queue', '014_sec_shared_quota', '015_provider_registry', '016_api_key_roles', '017_market_alerts']);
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-legacy-'));
  const db = openDatabase(path.join(tmp, 'legacy.db'));
  try {
    migrateUp(db);
    migrateDown(db, 15);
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
    db.prepare("UPDATE discord_forecasts SET brier=0.4 WHERE id='dfc_2026_08_10_mc'").run();
    db.prepare("UPDATE contributors SET brier=0.3 WHERE handle='v_delacroix'").run();
    const count = db.prepare('SELECT COUNT(*) AS n FROM earnings').get().n;

    assert.deepEqual(migrateUp(db), ['004_legacy_integrity', '005_forecast_model_metadata', '006_dividend_event_identity', '007_quantitative_research', '008_insider_transactions', '009_political_disclosures', '010_ingestion_checkpoints', '011_insider_filing_metadata', '012_sec_filing_observations', '013_sec_filing_queue', '014_sec_shared_quota', '015_provider_registry', '016_api_key_roles', '017_market_alerts']);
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
    assert.equal(db.prepare("SELECT brier FROM discord_forecasts WHERE id='dfc_2026_08_10_mc'").get().brier, null);
    assert.equal(db.prepare("SELECT brier FROM contributors WHERE handle='v_delacroix'").get().brier, null);
    assert.equal(db.prepare("SELECT close_verification FROM quotes_daily LIMIT 1").get().close_verification, null);
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='strategy_backtests'").get());

    // L'annulation de 004 ne réintroduit pas les données trompeuses ; rejouer 004 est stable.
    assert.deepEqual(migrateDown(db, 13), ['017_market_alerts', '016_api_key_roles', '015_provider_registry', '014_sec_shared_quota', '013_sec_filing_queue', '012_sec_filing_observations', '011_insider_filing_metadata', '010_ingestion_checkpoints', '009_political_disclosures', '008_insider_transactions', '007_quantitative_research', '006_dividend_event_identity', '005_forecast_model_metadata']);
    assert.equal(db.prepare("SELECT source FROM earnings WHERE id='earn_reel'").get().source, real.source);
    assert.deepEqual(migrateUp(db), ['005_forecast_model_metadata', '006_dividend_event_identity', '007_quantitative_research', '008_insider_transactions', '009_political_disclosures', '010_ingestion_checkpoints', '011_insider_filing_metadata', '012_sec_filing_observations', '013_sec_filing_queue', '014_sec_shared_quota', '015_provider_registry', '016_api_key_roles', '017_market_alerts']);
    assert.equal(db.prepare("SELECT source FROM earnings WHERE id='earn_reel'").get().source, real.source);
    assert.deepEqual(migrateDown(db, 14), ['017_market_alerts', '016_api_key_roles', '015_provider_registry', '014_sec_shared_quota', '013_sec_filing_queue', '012_sec_filing_observations', '011_insider_filing_metadata', '010_ingestion_checkpoints', '009_political_disclosures', '008_insider_transactions', '007_quantitative_research', '006_dividend_event_identity', '005_forecast_model_metadata', '004_legacy_integrity']);
    assert.deepEqual(migrateUp(db), ['004_legacy_integrity', '005_forecast_model_metadata', '006_dividend_event_identity', '007_quantitative_research', '008_insider_transactions', '009_political_disclosures', '010_ingestion_checkpoints', '011_insider_filing_metadata', '012_sec_filing_observations', '013_sec_filing_queue', '014_sec_shared_quota', '015_provider_registry', '016_api_key_roles', '017_market_alerts']);
    assert.equal(db.prepare("SELECT revenue FROM earnings WHERE id='earn_reel'").get().revenue, 123456);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
