import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { importMarketData } from '../src/db/importMarketData.js';
import { findClosingQuote, expectedClosingDate, hasVerifiedClose, isSessionDate, marketDate } from '../src/engine/marketQuotes.js';
import { historicalBacktest } from '../src/engine/backtest.js';
import { computeCalibrationScorecard, recalibrateWeights, resolveForecast } from '../src/engine/learning.js';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { proposeStrategy, listStrategies } from '../src/engine/strategies.js';
import { parseStooqCsv, parseYahooChart, fetchText } from '../src/ingestion/live.js';
import { createAppContext } from '../src/app.js';
import { ingestDiscordMessage } from '../src/engine/discord.js';
import { resolveDueDiscordForecasts } from '../src/engine/discordSync.js';

const AS_OF = new Date('2026-12-02T20:00:00Z');
const company = (ticker, currency = 'EUR') => ({ ticker, name: `Société ${ticker}`, sector: 'Industrie', country: 'FR', currency, source: 'fixture:autorisee' });
const quote = (ticker, date, close, extra = {}) => ({ ticker, date, close, source: 'fixture:cours', ...extra });
const proof = (date) => ({ close_verified_at: `${date}T19:00:00Z`, close_verification: 'Fixture : clôture officiellement attestée' });

function makeDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-integrite-finance-'));
  const db = openDatabase(path.join(tmp, 'test.db'));
  migrateUp(db);
  return { db, tmp, close() { closeDatabase(db); fs.rmSync(tmp, { recursive: true, force: true }); } };
}

function insertResolved(db, { id, date, brier, verified = true, source = 'fixture:prevision' }) {
  db.prepare(`INSERT INTO forecasts
    (id,ticker,issued_at,horizon,target_date,reference_price,p10,p50,p90,expected_return_pct,confidence,
     scenarios_json,drivers_json,invalidation_json,epistemic_json,sources_json,regime,status,resolved_at,outcome_price,
     direction_correct,in_band,brier,source,created,updated,outcome_quote_date,outcome_quote_source,outcome_quote_verified_at,outcome_quote_verification)
    VALUES (?,?,?,'3M',?,100,80,110,130,10,0.6,'{}','[]','[]','{}','[]','neutre','resolved',?,120,1,1,?,?,?, ?,?,?,?,?)`)
    .run(id, 'AAA.PA', '2026-10-01T08:00:00Z', date, `${date}T20:00:00Z`, brier, source,
      '2026-10-01T08:00:00Z', `${date}T20:00:00Z`, verified ? date : null, verified ? 'fixture:cours' : null,
      verified ? `${date}T19:00:00Z` : null, verified ? 'Clôture de fixture' : null);
}

test('Clôture : séance exacte, preuve explicite et horodatage après clôture, jamais le dernier cours antérieur', () => {
  const h = makeDb();
  try {
    importMarketData(h.db, { companies: [company('AAA.PA')], quotes: [
      quote('AAA.PA', '2026-11-30', 100, proof('2026-11-30')),
      quote('AAA.PA', '2026-12-01', 105), // intrajournalier, non attesté même le lendemain
    ] }, { now: AS_OF });
    assert.equal(expectedClosingDate('2026-11-28'), '2026-11-30');
    assert.equal(expectedClosingDate('2026-11-29'), '2026-11-30');
    assert.equal(expectedClosingDate('2026-02-30'), null);
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-12-01', { now: AS_OF }), null);
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-12-02', { now: AS_OF }), null);
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-11-28', { now: AS_OF }).close, 100);
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-11-30', { now: new Date('2026-11-30T17:29:00Z') }), null);
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-11-30', { now: new Date('2026-11-30T18:59:00Z') }), null, 'une preuve future ne compte pas');
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-11-30', { now: new Date('2026-11-30T19:01:00Z') }).date, '2026-11-30');
    assert.equal(hasVerifiedClose({ date: '2026-12-01', source: 'x', close_verified_at: '2026-12-01T10:00:00Z', close_verification: 'preuve' }, { now: AS_OF }), false);
    assert.equal(hasVerifiedClose({ date: '2026-12-01', source: 'x', close_verified_at: '2026-12-01T19:00:00Z' }, { now: AS_OF }), false);
  } finally { h.close(); }
});

test('Import : transactionnel, sans cours inventé, preuve validée et invalidée si le cours ou la source change', () => {
  const h = makeDb();
  try {
    const payload = { companies: [company('AAA.PA')], quotes: [quote('AAA.PA', '2026-11-30', 100, proof('2026-11-30'))] };
    assert.deepEqual({ ...importMarketData(h.db, payload, { now: AS_OF }), imported_at: undefined }, { companies: 1, quotes: 1, imported_at: undefined });
    importMarketData(h.db, payload, { now: AS_OF });
    assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM quotes_daily').get().n, 1);
    const initial = h.db.prepare('SELECT open, high, low, adj_close, close_verified_at FROM quotes_daily').get();
    assert.equal(initial.open, null); assert.equal(initial.high, null); assert.equal(initial.low, null); assert.equal(initial.adj_close, null);
    assert.ok(initial.close_verified_at);
    // Relecture identique sans attestation ne détruit pas la preuve existante.
    importMarketData(h.db, { companies: [], quotes: [quote('AAA.PA', '2026-11-30', 100)] }, { now: AS_OF });
    assert.ok(h.db.prepare('SELECT close_verified_at FROM quotes_daily').get().close_verified_at);
    importMarketData(h.db, { companies: [], quotes: [quote('AAA.PA', '2026-11-30', 101)] }, { now: AS_OF });
    assert.equal(h.db.prepare('SELECT close_verified_at FROM quotes_daily').get().close_verified_at, null);
    assert.equal(findClosingQuote(h.db, 'AAA.PA', '2026-11-30', { now: AS_OF }), null);
    assert.throws(() => importMarketData(h.db, { companies: [], quotes: [quote('AAA.PA', '2026-12-01', 110, { close_verified_at: '2026-12-01T10:00:00Z', close_verification: 'trop tôt' })] }, { now: AS_OF }), /attestation/);
    assert.throws(() => importMarketData(h.db, { companies: [], quotes: [quote('AAA.PA', '2026-12-01', 110, { close_verified_at: '2026-12-02T19:00:00Z' })] }, { now: AS_OF }), /close_verification/);
    assert.throws(() => importMarketData(h.db, { companies: [company('BBB.PA')], quotes: [quote('UNKNOWN.PA', '2026-11-30', 20)] }, { now: AS_OF }), /unknown company/);
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM companies WHERE ticker='BBB.PA'").get().n, 0, 'rollback intégral');
    assert.throws(() => importMarketData(h.db, { companies: [], quotes: [quote('AAA.PA', '2026-02-30', 3)] }, { now: AS_OF }), /[Ii]nvalid/);
  } finally { h.close(); }
});

test('Résolution automatique des prévisions et signaux : rien sans clôture attestée, puis provenance conservée et idempotence', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-resolution-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(tmp, 'test.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup') } });
  try {
    const current = new Date();
    // Une séance il y a deux semaines : la fixture reste passée quelle que soit la date d'exécution.
    const day = expectedClosingDate(new Date(current.getTime() - 14 * 86400000).toISOString().slice(0, 10));
    const issued = new Date(Date.parse(`${day}T00:00:00Z`) - 30 * 86400000).toISOString();
    const run = await ctx.pipeline.runForCompany('AIR.PA');
    ctx.db.prepare("UPDATE forecasts SET issued_at=?, target_date=?, source=?, sources_json='[]' WHERE id=?").run(issued, day, 'fixture:prevision', run.forecast.id);
    // Le seed peut ne pas couvrir ce jour ; insérer un vrai enregistrement de fixture non attesté.
    ctx.db.prepare(`INSERT INTO quotes_daily (id,ticker,date,close,source,created,updated)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(ticker,date) DO UPDATE SET close=excluded.close,source=excluded.source,close_verified_at=NULL,close_verification=NULL`)
      .run(`fixture_${day}`, 'AIR.PA', day, 180, 'fixture:cours', issued, issued);
    const msg = ingestDiscordMessage(ctx.db, { raw_text: `Achat $AIR.PA à 172€, cible 190€ avant ${day}.`, author: 'test_resolution',
      source_slug: 'bourse-europe-alpha', posted_at: issued }, { knownTickers: ['AIR.PA'] });
    assert.equal(msg.accepted, true);
    const pending = await ctx.scheduler.runJob('resolve_forecasts');
    assert.equal(pending.status, 'degraded');
    assert.ok(pending.details.pending.some((x) => x.id === run.forecast.id));
    assert.equal(resolveDueDiscordForecasts(ctx.db, { now: current }).resolved, 0);
    assert.equal(ctx.db.prepare('SELECT status FROM forecasts WHERE id=?').get(run.forecast.id).status, 'open');
    ctx.db.prepare("UPDATE quotes_daily SET close_verified_at=?, close_verification='Fixture fournisseur' WHERE ticker='AIR.PA' AND date=?")
      .run(`${day}T19:00:00Z`, day);
    const resolved = await ctx.scheduler.runJob('resolve_forecasts');
    assert.equal(resolved.rows, 1);
    const row = ctx.db.prepare('SELECT * FROM forecasts WHERE id=?').get(run.forecast.id);
    assert.equal(row.outcome_price, 180); assert.equal(row.outcome_quote_date, day);
    assert.equal(row.outcome_quote_source, 'fixture:cours'); assert.equal(row.outcome_quote_verification, 'Fixture fournisseur');
    const disc = resolveDueDiscordForecasts(ctx.db, { now: current });
    assert.equal(disc.resolved, 1);
    const drow = ctx.db.prepare('SELECT * FROM discord_forecasts WHERE id=?').get(msg.forecast.id);
    assert.equal(drow.outcome_quote_date, day); assert.equal(drow.outcome_quote_verified_at, `${day}T19:00:00Z`);
    assert.equal(resolveDueDiscordForecasts(ctx.db, { now: current }).resolved, 0);
    assert.equal((await ctx.scheduler.runJob('resolve_forecasts')).rows, 0);
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Scorecard : exclusion des résultats non attestés, aucune imputation et alerte seulement avec 3 semaines réelles', async () => {
  const h = makeDb();
  try {
    importMarketData(h.db, { companies: [company('AAA.PA')], quotes: [] }, { now: AS_OF });
    insertResolved(h.db, { id: 'r1', date: '2026-11-16', brier: 0.1 });
    insertResolved(h.db, { id: 'r2', date: '2026-11-23', brier: 0.2 });
    insertResolved(h.db, { id: 'r3', date: '2026-11-30', brier: 0.3 });
    insertResolved(h.db, { id: 'r4', date: '2026-11-30', brier: 0.99, verified: false });
    insertResolved(h.db, { id: 'r5', date: '2026-11-30', brier: null });
    const card = await computeCalibrationScorecard(h.db, null, { now: AS_OF });
    assert.equal(card.n_resolved, 5); assert.equal(card.n_verified, 4); assert.equal(card.n_unverified, 1);
    assert.equal(card.n_brier_scored, 3); assert.equal(card.brier_mean, 0.2); assert.equal(card.brier_alert_3w, true);
    h.db.prepare("UPDATE forecasts SET brier=NULL WHERE id='r2'").run();
    const missingWeek = await computeCalibrationScorecard(h.db, null, { now: AS_OF });
    assert.equal(missingWeek.brier_mean, 0.2); assert.equal(missingWeek.n_brier_scored, 2); assert.equal(missingWeek.brier_alert_3w, false);
    h.db.prepare('UPDATE forecasts SET brier=NULL').run();
    assert.equal((await computeCalibrationScorecard(h.db, null, { now: AS_OF })).brier_mean, null);
    assert.equal(recalibrateWeights(h.db, { now: AS_OF.toISOString() }).recalibrated, false);
  } finally { h.close(); }
});

test('Reconstitution : cours attestés, pondérations observables, pas de performances ou de change inventés', async () => {
  const h = makeDb();
  try {
    const days = ['2026-11-23', '2026-11-24', '2026-11-25'];
    importMarketData(h.db, { companies: [company('AAA.PA'), company('BBB.PA')], quotes: [
      ...days.map((date, i) => quote('AAA.PA', date, [100, 80, 110][i], proof(date))),
      ...days.map((date, i) => quote('BBB.PA', date, [200, 200, 180][i], proof(date))),
      quote('AAA.PA', '2026-11-26', 999), quote('BBB.PA', '2026-11-26', 1),
    ] }, { now: AS_OF });
    const allocations = [{ ticker: 'AAA.PA', weight: 0.6 }, { ticker: 'BBB.PA', weight: 0.4 }];
    const result = historicalBacktest(h.db, allocations, { now: AS_OF });
    assert.deepEqual(result.curve, [100, 88, 102]);
    assert.equal(result.total_return, 2); assert.equal(result.max_drawdown, -12);
    assert.equal(result.observations, 3); assert.equal(result.cagr, null); assert.equal(result.volatility, null);
    assert.equal(result.sharpe, null); assert.equal(result.dividend_yield, null); assert.equal(result.vs_benchmark, null);
    assert.match(result.methodology.limitations.join(' '), /look-ahead and selection bias/);
    h.db.prepare("UPDATE companies SET currency='USD' WHERE ticker='BBB.PA'").run();
    const mixed = historicalBacktest(h.db, allocations, { now: AS_OF });
    assert.equal(mixed.methodology.status, 'incompatible_currencies'); assert.equal(mixed.total_return, null);
    h.db.prepare('UPDATE quotes_daily SET close_verified_at=NULL, close_verification=NULL').run();
    h.db.prepare("UPDATE companies SET currency='EUR'").run();
    assert.equal(historicalBacktest(h.db, allocations, { now: AS_OF }).total_return, null);
    const proposed = await proposeStrategy(h.db, null, { name: 'Sans historique', horizon: '3A' });
    assert.equal(proposed.run.total_return, null);
    assert.equal(listStrategies(h.db).find((s) => s.slug === proposed.slug).run_kind, 'historical_price_only');
  } finally { h.close(); }
});

test('Rapport : données absentes explicites, aucune valeur ou agenda de substitution, semaine historique refusée', async () => {
  const h = makeDb();
  try {
    importMarketData(h.db, { companies: [company('AAA.PA'), company('BBB.PA'), company('CCC.PA')], quotes: [] }, { now: AS_OF });
    const rep = await generateWeeklyReport(h.db, null, { now: AS_OF, sourcesHealth: { mode: 'local', sourcesDown: [] } });
    assert.equal(rep.validation.valid, true, rep.validation.errors.join(' ; '));
    assert.equal(rep.status, 'incomplet'); assert.ok(rep.validation.word_count >= 1200);
    assert.match(rep.markdown, /Price missing: AAA\.PA/);
    assert.match(rep.markdown, /No event recorded in this window/);
    assert.match(rep.markdown, /no substitute value/i);
    assert.doesNotMatch(rep.markdown, /100 EUR|annonce BCE figée/i);
    await assert.rejects(generateWeeklyReport(h.db, null, { now: AS_OF, weekIso: '2025-W01' }), /current week/);
  } finally { h.close(); }
});

test('Parseurs et transport : date et OHLC absents ne sont pas fabriqués ; erreurs réseau sans URL secrète', async () => {
  const q = parseStooqCsv('Date,Open,High,Low,Close,Volume\n2026-12-01,,,,10,\n', 'AAA.PA');
  assert.equal(q.open, null); assert.equal(q.high, null); assert.equal(q.low, null); assert.equal(q.volume, null);
  assert.throws(() => parseStooqCsv('Date,Close\n,10', 'AAA.PA'), /price date/);
  assert.throws(() => parseYahooChart({ chart: { result: [{ meta: { regularMarketPrice: 10 } }] } }, 'AAA.PA'), /price date/);
  const secret = 'jeton-confidentiel-ici';
  await assert.rejects(fetchText(`https://exemple.test/?token=${secret}`, { fetchImpl: async () => { throw new Error(`URL ${secret}`); } }),
    (err) => !err.message.includes(secret));
  await assert.rejects(fetchText(`https://exemple.test/?token=${secret}`, { fetchImpl: async () => ({ ok: false, status: 403 }) }),
    (err) => /403/.test(err.message) && !err.message.includes(secret));
});

test('Résolution manuelle non attestée : information conservée mais sans leçon ni calibration', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-manuel-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(tmp, 'test.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup') } });
  try {
    const run = await ctx.pipeline.runForCompany('AIR.PA');
    const out = await resolveForecast(ctx.db, ctx.vault, run.forecast.id, run.forecast.p50 * 0.5);
    assert.equal(out.outcome_verified, false); assert.equal(out.lesson, null); assert.equal(out.brier, null);
    const card = await computeCalibrationScorecard(ctx.db);
    assert.equal(card.n_verified, 0); assert.equal(card.brier_mean, null); assert.ok(card.n_unverified >= 1);
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Fuseaux et changement d’heure : clôture locale, preuve horodatée et prévision antérieure à la séance', async () => {
  const { hasVerifiedOutcome } = await import('../src/engine/marketQuotes.js');
  const { getIsoWeek } = await import('../src/engine/weeklyReport.js');
  const verified = (ticker, date, instant) => ({ ticker, date, source: 'fixture:source', close_verified_at: instant, close_verification: 'Attestation de fixture' });
  const later = new Date('2026-04-02T20:00:00Z');
  assert.equal(hasVerifiedClose(verified('AAA.PA', '2026-03-27', '2026-03-27T17:29:59Z'), { now: later }), false);
  assert.equal(hasVerifiedClose(verified('AAA.PA', '2026-03-27', '2026-03-27T17:30:00Z'), { now: later }), true);
  assert.equal(hasVerifiedClose(verified('AAA.PA', '2026-03-30', '2026-03-30T16:29:59Z'), { now: later }), false);
  assert.equal(hasVerifiedClose(verified('AAA.PA', '2026-03-30', '2026-03-30T16:30:00Z'), { now: later }), true);
  assert.equal(hasVerifiedClose(verified('AAA.L', '2026-03-30', '2026-03-30T16:30:00Z'), { now: later }), true);
  assert.equal(hasVerifiedClose(verified('AAA.PA', '2026-02-27', '2026-02-30T19:00:00Z'), { now: later }), false, 'horodatage civil impossible');
  assert.equal(hasVerifiedClose(verified('AAA.XY', '2026-03-30', '2026-03-30T19:00:00Z'), { now: later }), false);

  const row = { ticker: 'AAA.PA', target_date: '2026-03-30', issued_at: '2026-03-29T21:59:59Z', source: 'fixture:prévision',
    sources_json: JSON.stringify([{ name: 'fixture:données' }]), outcome_price: 110, resolved_at: '2026-03-30T18:00:00Z',
    outcome_quote_date: '2026-03-30', outcome_quote_source: 'fixture:cours', outcome_quote_verified_at: '2026-03-30T16:30:00Z', outcome_quote_verification: 'Fixture' };
  assert.equal(hasVerifiedOutcome(row, { now: later }), true);
  assert.equal(hasVerifiedOutcome({ ...row, issued_at: '2026-03-29T22:00:00Z' }, { now: later }), false, 'minuit local au début de séance');
  assert.equal(hasVerifiedOutcome({ ...row, source: 'seed:exemple' }, { now: later }), false);
  assert.equal(hasVerifiedOutcome({ ...row, outcome_quote_source: 'unverified:legacy / source' }, { now: later }), false);
  assert.equal(hasVerifiedOutcome({ ...row, sources_json: JSON.stringify([{ name: 'fixture:source', source: 'seed:exemple' }]) }, { now: later }), false);
  assert.equal(hasVerifiedOutcome({ ...row, sources_json: JSON.stringify([null]) }, { now: later }), false);
  assert.equal(hasVerifiedOutcome({ ...row, resolved_at: '2026-03-30T16:29:59Z' }, { now: later }), false, 'la preuve doit préexister à la résolution');
  assert.equal(getIsoWeek(new Date('2021-01-01T12:00:00Z')), '2020-W53');
  assert.equal(getIsoWeek(new Date('2026-12-27T23:30:00Z'), 'Europe/Paris'), '2026-W53');
  assert.equal(getIsoWeek(new Date('2026-12-27T23:30:00Z'), 'Europe/London'), '2026-W52');
});

test('Scorecard : frontières de semaines civiles au changement de jour local', async () => {
  const h = makeDb();
  try {
    importMarketData(h.db, { companies: [company('AAA.PA')], quotes: [] }, { now: AS_OF });
    for (const [id, date, brier, resolved] of [
      ['week1', '2026-11-13', 0.1, '2026-11-15T23:30:00Z'],
      ['week2', '2026-11-20', 0.2, '2026-11-22T23:30:00Z'],
      ['week3', '2026-11-27', 0.3, '2026-11-29T23:30:00Z'],
    ]) {
      insertResolved(h.db, { id, date, brier });
      h.db.prepare('UPDATE forecasts SET resolved_at=?,updated=? WHERE id=?').run(resolved, resolved, id);
    }
    const beforeMonday = await computeCalibrationScorecard(h.db, null, { now: new Date('2026-11-29T22:30:00Z') });
    assert.equal(beforeMonday.n_verified, 2); assert.equal(beforeMonday.brier_alert_3w, false);
    const afterMonday = await computeCalibrationScorecard(h.db, null, { now: new Date('2026-11-30T00:30:00Z') });
    assert.equal(afterMonday.n_verified, 3); assert.equal(afterMonday.brier_alert_3w, true);
  } finally { h.close(); }
});

test('Discord : une cible, une durée ou une date invalide ne deviennent jamais un prix de référence', async () => {
  const { extractDiscordForecast, hasExplicitReferencePrice } = await import('../src/engine/discord.js');
  const h = makeDb();
  try {
    importMarketData(h.db, { companies: [company('AIR.PA')], quotes: [] }, { now: AS_OF });
    const posted = '2026-11-15T10:00:00Z';
    for (const raw of [
      'Achat $AIR.PA, cible à 200 avant 2027-02-28.',
      'Achat $AIR.PA objectif de cours à 200 avant 2027-02-28.',
      'Achat $AIR.PA à 3 mois avant 2027-02-28.',
      'Achat $AIR.PA, objectif d’entrée à 200.',
    ]) {
      const rejected = ingestDiscordMessage(h.db, { raw_text: raw, author: 'tester', posted_at: posted });
      assert.equal(rejected.accepted, false, raw);
      assert.equal(rejected.extracted.needs_human_review, 1, 'une extraction sans prix explicite doit être signalée');
      assert.equal(hasExplicitReferencePrice({ raw_text: raw, reference_price: 200 }), false);
    }
    const valid = ingestDiscordMessage(h.db, { raw_text: 'Achat $AIR.PA à 172€, cible à 200 avant 2027-02-28.', author: 'tester', posted_at: posted });
    assert.equal(valid.accepted, true); assert.equal(valid.forecast.reference_price, 172); assert.equal(valid.forecast.target_price, 200);
    const invalidDate = ingestDiscordMessage(h.db, { raw_text: 'Achat $AIR.PA à 172€.', author: 'tester', posted_at: '2026-02-30T10:00:00Z' });
    assert.equal(invalidDate.accepted, false); assert.equal(invalidDate.reason, 'invalid_or_missing_posted_at');
    assert.equal(extractDiscordForecast('Achat $AIR.PA à 172€, cible 200.', { postedAt: posted }).deadline, null);
    const noTicker = extractDiscordForecast('Achat à 172€, cible 200 avant 2027-02-28.', { postedAt: posted });
    assert.equal(noTicker.needs_human_review, 1);
    assert.equal(extractDiscordForecast('Achat $AIR.PA à 172€.', {}).posted_at, null);
  } finally { h.close(); }
});

test('Stratégies : volatilité de sélection absente si historique court, calculée si régulier et attesté', async () => {
  const h = makeDb();
  try {
    const now = new Date();
    const midnight = Date.parse(`${marketDate(now, 'Europe/Paris')}T00:00:00Z`);
    const days = [];
    for (let back = 1; days.length < 30; back++) {
      const day = new Date(midnight - back * 86400000);
      // Market holidays too: a close of 25 December is refused, and this test failed every year from 26 December to mid-February.
      if (isSessionDate('AAA.PA', day.toISOString().slice(0, 10))) days.push(day.toISOString().slice(0, 10));
    }
    const quotes = days.map((day, i) => quote('AAA.PA', day, 100 + i * 0.2 + (i % 3), proof(day)));
    importMarketData(h.db, { companies: [company('AAA.PA')], quotes: quotes.slice(0, 3) }, { now });
    const short = await proposeStrategy(h.db, null, { name: 'Historique court', horizon: '3A' });
    assert.equal(short.allocations[0].volatility, null);
    assert.deepEqual(short.run.methodology.selection_missing_volatility, ['AAA.PA']);
    assert.match(short.run.methodology.limitations.join(' '), /requested risk level cannot be verified/);
    importMarketData(h.db, { companies: [], quotes: quotes.slice(3) }, { now });
    const regular = await proposeStrategy(h.db, null, { name: 'Historique régulier', horizon: '3A' });
    assert.ok(Number.isFinite(regular.allocations[0].volatility));
    assert.deepEqual(regular.run.methodology.selection_missing_volatility, []);
  } finally { h.close(); }
});

test('Stratégies : provenance de sélection propagée et volatilité non inventée à partir de cours non attestés', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-strategie-provenance-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true,
    configOverrides: { dbPath: path.join(tmp, 'test.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup') } });
  try {
    const report = await generateWeeklyReport(ctx.db, ctx.vault);
    assert.match(report.source, /^seed:/);
    assert.equal(ctx.db.prepare('SELECT source FROM weekly_reports WHERE id=?').get(report.id).source, report.source);
    const reportNote = fs.readFileSync(path.join(tmp, 'vault', '12_Rapports_Hebdo', `RAPPORT--${report.week_iso}.md`), 'utf8');
    assert.match(reportNote, /seed:derived-report/);
    const generated = await proposeStrategy(ctx.db, ctx.vault, { name: 'Proposition avec données de démonstration', horizon: '3A' });
    assert.match(generated.source, /^seed:/);
    assert.equal(generated.run.methodology.selection_demo_data, true);
    assert.equal(generated.run.methodology.demo_data, true);
    assert.ok(generated.allocations.every((allocation) => allocation.source_quality === 'demo' && allocation.volatility === null));
    assert.equal(ctx.db.prepare('SELECT source FROM strategies WHERE id=?').get(generated.id).source, generated.source);
    assert.match(ctx.db.prepare('SELECT source FROM strategy_backtests WHERE strategy_slug=?').get(generated.slug).source, /^seed:/);
    const listed = listStrategies(ctx.db).find((item) => item.id === generated.id);
    assert.equal(listed.methodology.demo_data, true);
    const note = fs.readFileSync(path.join(tmp, 'vault', '07_Strategies', `STRAT--${generated.slug}.md`), 'utf8');
    assert.match(note, /demo data/i);
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Discord : extraction linéaire sur des blancs répétés (ReDoS signalé par semgrep)', async () => {
  const { extractDiscordForecast } = await import('../src/engine/discord.js');
  const { extractDiscordMessage } = await import('../src/engine/discordImport.js');
  const adversarial = `Achat $AIR.PA cible${' '.repeat(200_000)}x stop${'\t'.repeat(200_000)}y`;
  let t = performance.now();
  extractDiscordForecast(adversarial, { postedAt: '2026-01-01T00:00:00Z' });
  assert.ok(performance.now() - t < 250, `extractDiscordForecast : ${(performance.now() - t).toFixed(0)} ms`);
  t = performance.now();
  extractDiscordMessage(adversarial, { companies: [{ ticker: 'AIR.PA', name: 'Airbus', sector: 'Aéronautique' }] });
  assert.ok(performance.now() - t < 250, `extractDiscordMessage : ${(performance.now() - t).toFixed(0)} ms`);
  // Comportement conservé : les blancs multiples ne changent pas la cible lue.
  assert.equal(extractDiscordForecast('Achat $AIR.PA à 172€,   cible    200.', { postedAt: '2026-01-01T00:00:00Z' }).target_price ?? extractDiscordForecast('Achat $AIR.PA à 172€,   cible    200.', { postedAt: '2026-01-01T00:00:00Z' }).targetPrice, 200);
});
