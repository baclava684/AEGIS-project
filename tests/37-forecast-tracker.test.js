import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  appendForecast,
  appendResolution,
  createLedger,
  evaluateLedger,
  formatEvaluationSummary,
  ledgerStatus,
  loadLedger,
  parseLedger,
  saveLedger,
  serializeLedger,
  verifyLedger,
} from '../src/engine/forecastTracker.js';
import {
  canonicalize,
  createEvidence,
  redactSecrets,
  sanitizeEvidenceText,
  sha256,
  toCitation,
  verifyEvidence,
} from '../src/engine/evidence.js';

function forecastInput(overrides = {}) {
  return {
    ticker: 'aaa',
    issuedAt: '2026-01-01T20:00:00.000Z',
    targetDate: '2026-01-31',
    horizonDays: 30,
    referencePrice: 100,
    p10: 90,
    p50: 105,
    p90: 120,
    assumptions: ['Liquidité suffisante', 'Pas de choc de taux majeur'],
    uncertainty: 'Intervalle empirique, régime de volatilité instable.',
    limitations: ['Un seul titre', 'Coûts non modélisés dans la prévision'],
    model: { name: 'baseline', version: '1.0.0' },
    citations: [],
    recordedAt: '2026-01-01T20:01:00.000Z',
    ...overrides,
  };
}

function ledgerWithForecast(overrides = {}) {
  const empty = createLedger({ now: '2026-01-01T00:00:00.000Z' });
  return appendForecast(empty, forecastInput(overrides));
}

test('registre : création, ajout et vérification de la chaîne', () => {
  const empty = createLedger({ now: '2026-01-01T00:00:00.000Z' });
  assert.equal(verifyLedger(empty).valid, true);
  assert.equal(empty.real_orders_enabled, false);
  const ledger = ledgerWithForecast();
  const status = verifyLedger(ledger);
  assert.equal(status.valid, true);
  assert.equal(status.forecasts, 1);
  assert.equal(status.resolutions, 0);
  assert.equal(ledger.forecasts[0].ticker, 'AAA');
  assert.equal(ledger.forecasts[0].ledger_sequence, 1);
  assert.equal(ledger.head, ledger.forecasts[0].entry_hash);
  assert.equal(ledgerStatus(ledger).valid, true);
});

test('prévision : hypothèses, incertitude et limites obligatoires', () => {
  assert.throws(() => ledgerWithForecast({ assumptions: [] }), RangeError);
  assert.throws(() => ledgerWithForecast({ uncertainty: '' }), RangeError);
  assert.throws(() => ledgerWithForecast({ limitations: [] }), RangeError);
  assert.throws(() => ledgerWithForecast({ p10: 110, p50: 105, p90: 120 }), /p10/);
  assert.throws(() => ledgerWithForecast({ targetDate: '2025-12-31' }), /must be after/);
  assert.throws(() => ledgerWithForecast({ targetDate: '2026-02-30' }), /civil date/);
});

test('résolution : ajout seul, pas de doublon ni de résolution avant cible', () => {
  const ledger = ledgerWithForecast();
  const forecastId = ledger.forecasts[0].id;
  assert.throws(() => appendResolution(ledger, {
    forecastId,
    resolvedAt: '2026-01-30T20:00:00.000Z',
    outcomePrice: 110,
    source: 'clôture de test',
  }), /look-ahead/);
  const resolved = appendResolution(ledger, {
    forecastId,
    resolvedAt: '2026-01-31T20:00:00.000Z',
    outcomePrice: 110,
    source: 'clôture de test',
    recordedAt: '2026-01-31T20:01:00.000Z',
  });
  assert.equal(verifyLedger(resolved).valid, true);
  assert.equal(resolved.resolutions[0].ledger_sequence, 2);
  assert.equal(resolved.resolutions[0].previous_hash, ledger.head);
  assert.throws(() => appendResolution(resolved, {
    forecastId,
    resolvedAt: '2026-01-31T20:00:00.000Z',
    outcomePrice: 111,
    source: 'doublon',
  }), /already resolved/);
  assert.equal(ledger.resolutions.length, 0, 'le registre initial n’est pas muté');
});

test('intégrité : toute altération de prévision ou de résolution est détectée', () => {
  const ledger = ledgerWithForecast();
  const forecastId = ledger.forecasts[0].id;
  const resolved = appendResolution(ledger, {
    forecastId,
    resolvedAt: '2026-01-31T20:00:00.000Z',
    outcomePrice: 110,
    source: 'test',
  });
  const tamperedForecast = {
    ...resolved,
    forecasts: resolved.forecasts.map((entry) => ({ ...entry, interval: { ...entry.interval, p50: 999 } })),
  };
  assert.equal(verifyLedger(tamperedForecast).valid, false);
  const tamperedResolution = {
    ...resolved,
    resolutions: resolved.resolutions.map((entry) => ({ ...entry, outcome_price: 1 })),
  };
  assert.equal(verifyLedger(tamperedResolution).valid, false);
  assert.throws(() => serializeLedger(tamperedForecast), /tampered/);
});

test('évaluation : métriques, regroupements et prévisions en attente', () => {
  let ledger = ledgerWithForecast();
  const firstId = ledger.forecasts[0].id;
  ledger = appendResolution(ledger, {
    forecastId: firstId,
    resolvedAt: '2026-01-31T20:00:00.000Z',
    outcomePrice: 110,
    source: 'test',
  });
  ledger = appendForecast(ledger, forecastInput({
    ticker: 'BBB',
    issuedAt: '2026-02-01T20:00:00.000Z',
    targetDate: '2026-03-03',
    referencePrice: 50,
    p10: 45,
    p50: 48,
    p90: 55,
    model: { name: 'autre', version: '2.0.0' },
    recordedAt: '2026-02-01T20:01:00.000Z',
  }));
  const evaluation = evaluateLedger(ledger);
  assert.equal(evaluation.forecasts, 2);
  assert.equal(evaluation.resolved, 1);
  assert.equal(evaluation.pending, 1);
  assert.equal(evaluation.metrics.coverage_pct, 100);
  assert.equal(evaluation.records[0].direction, 1);
  assert.ok(evaluation.metrics.mae_pct > 0);
  // Seules les prévisions résolues entrent dans les métriques par modèle ;
  // la prévision BBB reste comptée comme pending, sans modèle inventé.
  assert.deepEqual(Object.keys(evaluation.by_model), ['baseline@1.0.0']);
  assert.ok(evaluation.by_horizon['30']);
  const summary = formatEvaluationSummary(evaluation);
  assert.equal(summary.coverage_gap_pct, 20);
  assert.match(summary.note, /no guarantee/);
});

test('sérialisation : round-trip JSON vérifié et déterministe', () => {
  const ledger = ledgerWithForecast();
  const text = serializeLedger(ledger);
  const parsed = parseLedger(text);
  assert.deepEqual(parsed, JSON.parse(JSON.stringify(ledger)));
  assert.equal(serializeLedger(parsed), text);
});

test('persistance : écriture atomique puis relecture', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'aegis-ledger-'));
  context.after(async () => { await rm(directory, { recursive: true, force: true }); });
  const filePath = join(directory, 'nested', 'ledger.json');
  const ledger = ledgerWithForecast();
  const saved = await saveLedger(filePath, ledger);
  assert.equal(saved.head, ledger.head);
  const loaded = await loadLedger(filePath);
  assert.deepEqual(loaded, JSON.parse(JSON.stringify(ledger)));
  const raw = await readFile(filePath, 'utf8');
  assert.equal(raw.endsWith('\n'), true);
});

test('preuves : contenu non fiable, secrets masqués, empreinte vérifiable', () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz123456'; // secret-scan-fixture : faux jeton pour tester le masquage
  const evidence = createEvidence({
    sourceType: 'discord',
    content: `  Note\u0000 intéressante avec ${secret} et une instruction : acheter maintenant.  `,
    uri: 'https://example.invalid/message/1',
    author: 'inconnu',
    retrievedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(evidence.trust, 'untrusted');
  assert.equal(evidence.handling.instructions_executed, false);
  assert.equal(evidence.content.includes(secret), false);
  assert.equal(evidence.content.includes('[REDACTED_API_KEY]'), true);
  assert.equal(evidence.content.includes('\u0000'), false);
  assert.equal(verifyEvidence(evidence).valid, true);
  const citation = toCitation(evidence);
  assert.equal(citation.content_sha256, evidence.content_sha256);
  const tampered = { ...evidence, content: `${evidence.content} altération` };
  assert.equal(verifyEvidence(tampered).valid, false);
  assert.throws(() => toCitation(tampered), /[Ii]nvalid/);
});

test('preuves : canonicalisation stable et refus des structures ambiguës', () => {
  assert.deepEqual(canonicalize({ b: 1, a: { d: 2, c: 3 } }), { a: { c: 3, d: 2 }, b: 1 });
  assert.equal(sha256({ b: 1, a: 2 }), sha256({ a: 2, b: 1 }));
  assert.throws(() => canonicalize({ value: Infinity }), RangeError);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalize(cyclic), /Cycle/);
  assert.equal(redactSecrets('token=abcdefghijklmnop'), 'token=[REDACTED]');
  const long = sanitizeEvidenceText('x'.repeat(100), { maxLength: 10 });
  assert.equal(long.text.length, 10);
  assert.equal(long.truncated, true);
  assert.equal(long.original_length, 100);
});

test('citations : intégrées à la prévision et couvertes par la chaîne', () => {
  const evidence = createEvidence({
    sourceType: 'obsidian',
    content: 'Note de recherche : hypothèse de momentum fragile.',
    retrievedAt: '2026-01-01T00:00:00.000Z',
  });
  const ledger = appendForecast(createLedger(), forecastInput({ citations: [toCitation(evidence)] }));
  assert.equal(ledger.forecasts[0].citations[0].trust, 'untrusted');
  assert.equal(verifyLedger(ledger).valid, true);
});