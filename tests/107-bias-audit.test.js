import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BIAS_AUDIT_VERSION,
  auditMeridienFeatures,
  formatRecursiveTable,
  lookaheadAudit,
  recursiveAudit,
  spreadCheckpoints,
  technicalIndicatorColumns,
} from '../src/engine/research/biasAudit.js';

// Série d'essai déterministe (marche aléatoire à graine fixe) : jeu de test, jamais une donnée applicative.
function bars(n = 400, seed = 11) {
  let x = seed;
  const rand = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  let close = 100;
  const out = [];
  for (let i = 0; i < n; i++) {
    const open = close;
    close *= Math.exp((rand() - 0.5) * 0.03);
    out.push({ date: `d${i}`, open, high: Math.max(open, close) * 1.004, low: Math.min(open, close) * 0.996, close, volume: 1e6 * (0.5 + rand()) });
  }
  return out;
}

const closes = (slice) => slice.map((b) => b.close);

test('Anticipation : une colonne causale (rendement passé) passe l’audit', () => {
  const audit = lookaheadAudit(bars(), (slice) => ({
    ret1: closes(slice).map((c, i, a) => (i === 0 ? null : c / a[i - 1] - 1)),
  }));
  assert.equal(audit.version, BIAS_AUDIT_VERSION);
  assert.equal(audit.biased, false);
  assert.ok(audit.checkpoints.length > 3);
  assert.ok(audit.columns[0].compared > 0);
});

test('Anticipation : shift négatif, moyenne globale et z-score plein échantillon sont détectés', () => {
  const audit = lookaheadAudit(bars(), (slice) => {
    const c = closes(slice);
    const mean = c.reduce((s, v) => s + v, 0) / c.length;
    const sd = Math.sqrt(c.reduce((s, v) => s + (v - mean) ** 2, 0) / c.length);
    return {
      futureReturn: c.map((v, i) => (i + 1 < c.length ? c[i + 1] / v - 1 : null)), // shift(-1)
      aboveGlobalMean: c.map((v) => (v > mean ? 1 : 0)),
      zFullSample: c.map((v) => (v - mean) / sd),
      clean: c.map((v, i) => (i < 5 ? null : v / c[i - 5])),
    };
  });
  const byName = Object.fromEntries(audit.columns.map((c) => [c.name, c]));
  assert.equal(audit.biased, true);
  assert.equal(byName.futureReturn.biased, true);
  assert.equal(byName.futureReturn.example.truncated, null, 'la valeur n’existe pas sans le futur');
  assert.equal(byName.zFullSample.biased, true);
  assert.ok(byName.zFullSample.mismatches > 0);
  assert.equal(byName.aboveGlobalMean.biased, true);
  assert.equal(byName.clean.biased, false);
});

test('Anticipation : points de contrôle explicites, comparaison au seul indice t, colonne disparue', () => {
  const series = bars(50);
  const audit = lookaheadAudit(series, (slice) => (slice.length === series.length
    ? { a: closes(slice), onlyFull: closes(slice) }
    : { a: closes(slice) }), { checkpoints: [10, 20, 49, -1, 3.5], compareHistory: false });
  assert.deepEqual(audit.checkpoints, [10, 20], 'points hors bornes ignorés (la dernière barre n’a pas de futur)');
  const onlyFull = audit.columns.find((c) => c.name === 'onlyFull');
  assert.equal(onlyFull.biased, true);
  assert.equal(onlyFull.example.truncated, null);
  assert.equal(audit.columns.find((c) => c.name === 'a').compared, 2);
});

test('Anticipation : accepte le format { columns } et les Float64Array avec NaN', () => {
  const audit = lookaheadAudit(bars(80), (slice) => ({ columns: { f: Float64Array.from(slice, (b, i) => (i < 3 ? NaN : b.close)) } }));
  assert.equal(audit.biased, false);
});

test('Audits : erreurs de contrat explicites', () => {
  assert.throws(() => lookaheadAudit('x', () => ({})), TypeError);
  assert.throws(() => lookaheadAudit([], null), TypeError);
  assert.throws(() => lookaheadAudit(bars(10), () => null), TypeError);
  assert.throws(() => lookaheadAudit(bars(10), () => ({ a: 3 })), TypeError);
  assert.throws(() => lookaheadAudit(bars(10), (s) => ({ a: new Array(s.length + 1).fill(1) })), RangeError);
  assert.throws(() => recursiveAudit(bars(1), () => ({})), RangeError);
  assert.throws(() => recursiveAudit(bars(10), 'f'), TypeError);
  assert.throws(() => recursiveAudit(bars(10), () => ({}), { tolerancePct: -1 }), RangeError);
  assert.throws(() => spreadCheckpoints(10, 0), RangeError);
});

test('spreadCheckpoints : bornes et dédoublonnage', () => {
  assert.deepEqual(spreadCheckpoints(10, 1), [8]);
  assert.deepEqual(spreadCheckpoints(1, 3), []);
  assert.deepEqual(spreadCheckpoints(5, 10, { first: 1 }), [1, 2, 3]);
});

test('Amorçage récursif : un compteur cumulatif est récursif, une SMA ne l’est pas', () => {
  const audit = recursiveAudit(bars(300), (slice) => ({
    steps: slice.map((_, i) => i), // exemple « steps » : dépend de la longueur chargée
    sma10: slice.map((_, i, a) => (i < 9 ? null : a.slice(i - 9, i + 1).reduce((s, b) => s + b.close, 0) / 10)),
    zero: slice.map(() => 0),
    zeroRefNonZero: slice.map((_, i, a) => (i === a.length - 1 && a.length === 300 ? 0 : 1)),
  }), { startups: [5, 20, 100, 100, 299, 1000] });
  assert.deepEqual(audit.startups, [5, 20, 100], 'tailles invalides, dupliquées ou trop longues écartées');
  const byName = Object.fromEntries(audit.columns.map((c) => [c.name, c]));
  assert.equal(byName.steps.recursive, true);
  assert.equal(byName.steps.minStableStartup, null);
  assert.ok(Math.abs(byName.steps.deviationsPct[100] - ((100 - 299) / 299) * 100) < 1e-9);
  assert.equal(byName.sma10.deviationsPct[5], null, 'historique insuffisant → n/d, jamais 0');
  assert.equal(byName.sma10.recursive, false);
  assert.equal(byName.sma10.minStableStartup, 20);
  assert.equal(byName.zero.deviationsPct[20], 0);
  assert.equal(byName.zeroRefNonZero.deviationsPct[20], null);
  const table = formatRecursiveTable(audit);
  assert.match(table, /\| steps/);
  assert.match(table, /non atteint/);
  assert.match(table, /n\/d/);
});

test('Indicateurs Méridien : aucune anticipation ; MACD et RSI exigent un amorçage long', () => {
  const series = bars(700);
  const result = auditMeridienFeatures(series, { checkpointCount: 5, alpha158Windows: [5, 20] });
  assert.equal(result.biased, false, JSON.stringify(result.families.technical.biasedColumns));
  assert.deepEqual(result.families.alpha158.biasedColumns, []);
  const tech = Object.fromEntries(result.families.technical.recursive.columns.map((c) => [c.name, c]));
  assert.equal(tech.sma_20.recursive, false);
  assert.equal(tech.bollinger_upper.recursive, false);
  assert.equal(tech.rsi_14.recursive, true, 'RSI de Wilder : récursif');
  assert.ok(tech.macd_signal.minStableStartup >= 100, 'MACD : au moins 100 séances d’amorçage');
  assert.equal(technicalIndicatorColumns([1, 2, 3]).sma_20.length, 3, 'accepte aussi des clôtures brutes');
});
