// Qualité de l'historique Yahoo : fuseau de séance, doublons, splits, détection (sans réécriture).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYahooHistory as parseLive } from '../src/ingestion/live.js';
import { parseYahooHistory as parseQuoteHistory } from '../src/ingestion/quoteHistory.js';
import { assessBars, assessHistory, checkSplits, detectUnitMixups, parseYahooSplits } from '../src/ingestion/historyQuality.js';

const NOW = new Date('2026-12-17T19:00:00Z');

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoDay(n) { return new Date(Date.UTC(2023, 0, 2) + n * 86_400_000).toISOString().slice(0, 10); }

/** Barres propres : marche aléatoire, OHLC cohérent, volume positif. */
function cleanBars(n, { start = 50, seed = 7, vol = 0.012 } = {}) {
  const rand = rng(seed);
  const bars = [];
  let price = start;
  for (let i = 0; i < n; i += 1) {
    const open = price;
    const close = Math.max(0.5, open * (1 + (rand() - 0.5) * 2 * vol * 1.7));
    const high = Math.max(open, close) * (1 + rand() * 0.004);
    const low = Math.min(open, close) * (1 - rand() * 0.004);
    bars.push({ ticker: 'T', date: isoDay(i), open, high, low, close, volume: 100_000 + Math.floor(rand() * 50_000) });
    price = close;
  }
  return bars;
}

function payload({ timestamps, closes, tz, events }) {
  return {
    chart: {
      result: [{
        meta: { currency: 'AUD', ...(tz ? { exchangeTimezoneName: tz } : {}) },
        timestamp: timestamps,
        ...(events ? { events } : {}),
        indicators: {
          quote: [{
            open: closes, high: closes.map((c) => c + 0.1), low: closes.map((c) => c - 0.1), close: closes,
            volume: closes.map(() => 1000),
          }],
          adjclose: [{ adjclose: closes }],
        },
      }],
    },
  };
}

test('Fuseau de séance : Sydney 23:00Z → date locale du lendemain (live.js et quoteHistory.js)', () => {
  const ts = Date.parse('2024-03-14T23:00:00Z') / 1000;
  const p = payload({ timestamps: [ts], closes: [12.5], tz: 'Australia/Sydney' });
  assert.equal(parseLive(p, 'BHP.AX')[0].date, '2024-03-15');
  assert.equal(parseQuoteHistory(p, 'BHP.AX', { now: NOW }).bars[0].date, '2024-03-15');
  // Sans fuseau : comportement historique (UTC).
  assert.equal(parseLive(payload({ timestamps: [ts], closes: [12.5] }), 'BHP.AX')[0].date, '2024-03-14');
  // Fuseau invalide : repli UTC, pas d'exception.
  assert.equal(parseLive(payload({ timestamps: [ts], closes: [12.5], tz: 'Mars/Phobos' }), 'X')[0].date, '2024-03-14');
});

test('Doublons de date : une seule barre par jour, la première est conservée', () => {
  const t1 = Date.parse('2024-03-14T23:00:00Z') / 1000; // 2024-03-15 à Sydney
  const t2 = t1 + 3600; // même séance locale, barre « live »
  const t3 = t1 + 86_400;
  const p = payload({ timestamps: [t1, t2, t3], closes: [10, 99, 11], tz: 'Australia/Sydney' });
  const live = parseLive(p, 'X.AX');
  assert.deepEqual(live.map((r) => [r.date, r.close]), [['2024-03-15', 10], ['2024-03-16', 11]]);
  const qh = parseQuoteHistory(p, 'X.AX', { now: NOW }).bars;
  assert.deepEqual(qh.map((r) => [r.date, r.close]), [['2024-03-15', 10], ['2024-03-16', 11]]);
});

test('Splits Yahoo : analyse de events.splits, champ additif non énumérable côté live.js', () => {
  const ts = Date.parse('2024-03-14T23:00:00Z') / 1000;
  const events = { splits: { [ts]: { date: ts, numerator: 4, denominator: 1, splitRatio: '4:1' }, bad: { date: 'x' } } };
  const p = payload({ timestamps: [ts - 86_400, ts], closes: [100, 25], tz: 'Australia/Sydney', events });
  const splits = parseYahooSplits(events, 'Australia/Sydney');
  assert.deepEqual(splits, [{ date: '2024-03-15', numerator: 4, denominator: 1, splitRatio: '4:1', ratio: 4 }]);
  const rows = parseLive(p, 'X.AX');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.splits, splits);
  assert.equal(rows.quality.splits_suspect, 1, 'chute 100 → 25 au jour d\'un split 4:1 : historique non ajusté');
  assert.ok(!Object.keys(rows).includes('quality'), 'propriété non énumérable');
  assert.deepEqual(parseQuoteHistory(p, 'X.AX', { now: NOW }).splits, splits);
  assert.ok(parseQuoteHistory(p, 'X.AX', { now: NOW }).quality);
});

test('assessBars : clôture hors [bas, haut] signalée, valeur d\'origine intacte, copie nettoyée', () => {
  const bars = cleanBars(5);
  bars[2] = { ...bars[2], open: 10, high: 9, low: 8, close: 10 };
  const r = assessBars(bars);
  assert.ok(r.bars[2].quality_flags.includes('close_above_high'));
  assert.equal(r.bars[2].high, 9, 'valeurs d\'origine non modifiées');
  assert.equal(r.cleaned[2].close, 10, 'la clôture reste');
  assert.equal(r.cleaned[2].high, null, 'la borne fautive est annulée dans la copie nettoyée seulement');
  assert.equal(r.summary.by_flag.close_above_high, 1);
  assert.equal(bars[2].quality_flags, undefined, 'entrée non mutée');
});

test('assessBars : zéro / manquant, open hors bornes, volume nul', () => {
  const bars = cleanBars(6);
  bars[1] = { ...bars[1], low: 0 };
  bars[2] = { ...bars[2], open: null };
  bars[3] = { ...bars[3], open: bars[3].high * 1.1 };
  const r = assessBars(bars);
  assert.ok(r.bars[1].quality_flags.includes('low_zero'));
  assert.equal(r.cleaned[1].low, null, 'jamais 0 pour une valeur inconnue');
  assert.ok(r.bars[2].quality_flags.includes('open_missing'));
  assert.ok(r.bars[3].quality_flags.includes('open_above_high'));
  assert.equal(r.cleaned[3].open, null);
});

test('assessBars : volume nul + mouvement de 8 % signalé ; volume nul seul sans amplitude ne l\'est pas', () => {
  const bars = cleanBars(10);
  const prev = bars[4].close;
  bars[5] = { ...bars[5], close: prev * 1.08, high: prev * 1.09, low: prev * 0.99, open: prev, volume: 0 };
  const r = assessBars(bars);
  assert.ok(r.bars[5].quality_flags.includes('volume_zero_big_move'));
  assert.ok(r.bars[5].quality_flags.includes('volume_zero_with_range'));
  const flat = cleanBars(10);
  flat[5] = { ...flat[5], open: 50, high: 50, low: 50, close: 50, volume: 0 };
  flat[4] = { ...flat[4], close: 50 };
  assert.deepEqual(assessBars(flat).bars[5].quality_flags, []);
});

test('assessBars : sans flux de volume (FX, indice, volumes tous nuls) → contrôles de volume sautés', () => {
  const bars = cleanBars(10).map((b) => ({ ...b, volume: 0 }));
  assert.equal(assessBars(bars).summary.flagged, 0);
  assert.equal(assessBars(bars).summary.volume_checks, 'skipped');
  const fx = cleanBars(10);
  fx[3].volume = 0;
  assert.equal(assessBars(fx, { ticker: 'EURUSD=X' }).summary.by_flag.volume_zero_with_range, undefined);
});

test('detectUnitMixups : une barre à 5000 dans une série ≈ 50 → unit_x100_suspect, facteur 0,01, cet indice seul', () => {
  const bars = cleanBars(60, { start: 50 });
  bars[30] = { ...bars[30], close: bars[30].close * 100 };
  const r = detectUnitMixups(bars);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].index, 30);
  assert.equal(r.findings[0].flag, 'unit_x100_suspect');
  assert.equal(r.findings[0].factor, 0.01);
  assert.deepEqual(r.bars.flatMap((b, i) => (b.quality_flags.length ? [i] : [])), [30]);
  assert.equal(r.switches.length, 0);
});

test('detectUnitMixups : cas réciproque (÷100) → unit_div100_suspect, facteur 100', () => {
  const bars = cleanBars(60, { start: 50 });
  bars[20] = { ...bars[20], close: bars[20].close / 100 };
  const r = detectUnitMixups(bars);
  assert.deepEqual(r.findings.map((f) => [f.index, f.flag, f.factor]), [[20, 'unit_div100_suspect', 100]]);
});

test('detectUnitMixups : deux erreurs adjacentes et erreurs en bord de série', () => {
  const bars = cleanBars(60, { start: 50 });
  for (const i of [0, 30, 31, 59]) bars[i] = { ...bars[i], close: bars[i].close * 100 };
  const idx = detectUnitMixups(bars).findings.map((f) => f.index).sort((a, b) => a - b);
  assert.deepEqual(idx, [0, 30, 31, 59]);
});

test('detectUnitMixups : palier 5000 → 50 durable (≥ 5 barres) → unit_switch_suspect, pas d\'erreurs isolées', () => {
  const bars = cleanBars(80, { start: 50 });
  for (let i = 0; i < 40; i += 1) bars[i] = { ...bars[i], close: bars[i].close * 100 };
  const r = detectUnitMixups(bars);
  assert.equal(r.switches.length, 1);
  assert.equal(r.switches[0].index, 40);
  assert.equal(r.switches[0].flag, 'unit_switch_suspect');
  assert.equal(r.switches[0].factor, 100, 'ramener le palier 50 à l\'unité d\'avant (÷100 → ×100)');
  assert.ok(r.switches[0].persists_bars >= 5);
  assert.equal(r.findings.length, 0);
  // Sens inverse : 50 → 5000.
  const up = cleanBars(80, { start: 50 });
  for (let i = 40; i < 80; i += 1) up[i] = { ...up[i], close: up[i].close * 100 };
  const ru = detectUnitMixups(up);
  assert.deepEqual(ru.switches.map((s) => [s.index, s.factor]), [[40, 0.01]]);
});

test('checkSplits : split 4:1 avec chute non ajustée ×4 → split_unadjusted_suspect ; série ajustée → aucun drapeau', () => {
  const split = { date: isoDay(30), numerator: 4, denominator: 1, ratio: 4 };
  const unadjusted = cleanBars(60, { start: 100 });
  for (let i = 30; i < 60; i += 1) unadjusted[i] = { ...unadjusted[i], close: unadjusted[i].close / 4 };
  const r = checkSplits(unadjusted, [split]);
  assert.deepEqual(r.findings.map((f) => [f.index, f.flag, f.auto_fixable]), [[30, 'split_unadjusted_suspect', false]]);
  assert.ok(r.bars[30].quality_flags.includes('split_unadjusted_suspect'));
  const adjusted = cleanBars(60, { start: 100 });
  assert.equal(checkSplits(adjusted, [split]).findings.length, 0);
  // Regroupement 1:10 non ajusté : le prix saute ×10.
  const reverse = cleanBars(60, { start: 10 });
  for (let i = 30; i < 60; i += 1) reverse[i] = { ...reverse[i], close: reverse[i].close * 10 };
  assert.equal(checkSplits(reverse, [{ date: isoDay(30), ratio: 0.1 }]).findings[0].flag, 'split_unadjusted_suspect');
});

test('checkSplits : double ajustement signalé (jamais corrigé), splits proches de 1 et hors données ignorés', () => {
  const doubled = cleanBars(60, { start: 100 });
  for (let i = 0; i < 30; i += 1) doubled[i] = { ...doubled[i], close: doubled[i].close / 4 };
  const r = checkSplits(doubled, [{ date: isoDay(30), ratio: 4 }]);
  assert.equal(r.findings[0].flag, 'split_double_adjusted_suspect');
  assert.equal(r.findings[0].auto_fixable, false);
  const close = checkSplits(cleanBars(60), [{ date: isoDay(30), ratio: 1.1 }]);
  assert.equal(close.findings.length, 0);
  assert.equal(close.skipped[0].reason, 'ratio_proche_de_1');
  assert.equal(checkSplits(cleanBars(60), [{ date: '2019-01-01', ratio: 4 }]).skipped[0].reason, 'barre_absente');
});

test('Pas de faux positif sur une marche aléatoire propre de 500 barres (graine fixe)', () => {
  for (const seed of [1, 42, 20260617]) {
    const bars = cleanBars(500, { seed });
    const r = assessHistory(bars, { ticker: 'T', splits: [{ date: isoDay(250), ratio: 2 }] });
    assert.equal(r.summary.flagged, 0, JSON.stringify(r.summary));
    assert.equal(r.findings.unit_mixups.length + r.findings.unit_switches.length + r.findings.splits.length, 0);
  }
});

test('Parseurs : une série propre ne produit aucun drapeau et ne change aucune valeur', () => {
  const bars = cleanBars(30, { start: 20 });
  const ts = bars.map((_, i) => Date.parse(`${isoDay(i)}T09:00:00Z`) / 1000);
  const p = payload({ timestamps: ts, closes: bars.map((b) => b.close), tz: 'UTC' });
  const rows = parseLive(p, 'Z');
  assert.equal(rows.length, 30);
  assert.equal(rows.quality.flagged, 0);
  assert.equal(rows[10].close, Number(bars[10].close.toFixed(6)));
});
