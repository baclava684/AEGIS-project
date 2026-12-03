// Tests de la couche performance (2026-12-03) : TWR, Modified Dietz, XIRR —
// port Vibe performance.py (MIT). Les valeurs dorées viennent de calculs
// indépendants (bissection numpy hors repo pour XIRR, algebra à la main pour
// TWR/Dietz) et des invariances documentées dans le module amont.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DAYS_PER_YEAR,
  UnsolvableRateError,
  externalFlows,
  moneyWeightedReturn,
  modifiedDietzReturn,
  timeWeightedReturn,
  xirr,
} from '../src/engine/quant/performance.js';

test('timeWeightedReturn : chaînage exact et invariance aux flux (TWR vrai)', () => {
  // Même talent du gestionnaire, trois chemins de cash différents :
  // A) 100 → 110 sans flux : r = 10 %.
  // B) 100 → marché → +50 à la fin → 160 : r = (160−50)/100 − 1 = 10 %.
  // C) même B avec +500 : clôture 610 → (610−500)/100 − 1 = 10 %.
  // Ni la taille ni la date du flux ne bougent le résultat : c'est le contrat.
  const noFlow = timeWeightedReturn([['2026-01-01', 100], ['2026-02-01', 110]], null);
  assert.ok(Math.abs(noFlow.totalReturn - 0.10) < 1e-12);
  const withFlow = timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 160]],
    [{ date: '2026-02-01', amount: -50, kind: 'contribution' }],
    { flowTiming: 'end' },
  );
  assert.ok(Math.abs(withFlow.totalReturn - 0.10) < 1e-12, `twr=${withFlow.totalReturn}`);
  assert.equal(withFlow.subPeriods.length, 1);
  assert.ok(Math.abs(withFlow.subPeriods[0].periodReturn - 0.10) < 1e-12);
  assert.equal(withFlow.subPeriods[0].externalFlow, 50); // côté portefeuille
  assert.equal(withFlow.netExternalFlow, 50);
  const bigFlow = timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 610]],
    [{ date: '2026-02-01', amount: -500, kind: 'subscription' }],
    { flowTiming: 'end' },
  );
  assert.ok(Math.abs(bigFlow.totalReturn - 0.10) < 1e-12, `twr=${bigFlow.totalReturn}`);
  // Chaînage multi-intervalles : 100 → 160 (flux +50, fin) → 152 (aucun).
  const chained = timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 160], ['2026-03-01', 152]],
    [{ date: '2026-02-01', amount: -50, kind: 'contribution' }],
    { flowTiming: 'end' },
  );
  const expected = 1.1 * (152 / 160) - 1;
  assert.ok(Math.abs(chained.totalReturn - expected) < 1e-12);
  assert.equal(chained.subPeriods.length, 2);
  assert.ok(Math.abs(chained.subPeriods[0].periodReturn - 0.10) < 1e-12);
  assert.ok(Math.abs(chained.subPeriods[1].periodReturn - (152 / 160 - 1)) < 1e-12);
  assert.equal(chained.startDate, '2026-01-01');
  assert.equal(chained.endDate, '2026-03-01');
  // Sous un an → annualizedReturn null (pas d'extrapolation).
  assert.equal(chained.annualizedReturn, null);
});

test('timeWeightedReturn : timing start vs end change chaque intervalle porteur de flux', () => {
  const valuations = [['2026-01-01', 100], ['2026-02-01', 160], ['2026-03-01', 152]];
  const flows = [{ date: '2026-02-01', amount: -50, kind: 'contribution' }];
  const start = timeWeightedReturn(valuations, flows, { flowTiming: 'start' });
  // 'start' : flux sur dates[1] ouvre l'intervalle suivant (bucket1) :
  // r0 = 160/100 − 1 ; r1 = 152/(160+50) − 1.
  const expected = 1.6 * (152 / 210) - 1;
  assert.ok(Math.abs(start.totalReturn - expected) < 1e-12, `got ${start.totalReturn}`);
  const end = timeWeightedReturn(valuations, flows, { flowTiming: 'end' });
  // 'end' : flux clôture bucket0 : r0 = (160−50)/100 − 1 ; r1 = 152/160 − 1.
  assert.ok(Math.abs(end.totalReturn - (1.1 * (152 / 160) - 1)) < 1e-12);
  assert.notEqual(start.totalReturn, end.totalReturn);
});

test('timeWeightedReturn : garde-fous (fenêtre, timing, base nulle)', () => {
  assert.throws(() => timeWeightedReturn([['2026-01-01', 100]]), RangeError);
  assert.throws(() => timeWeightedReturn([['2026-01-01', 100], ['2026-01-01', 101]]), RangeError); // date dupliquée
  assert.throws(() => timeWeightedReturn([['2026-01-01', 100], ['2026-02-01', NaN]]), RangeError);
  assert.throws(() => timeWeightedReturn([['2026-01-01', 100], ['2026-02-01', 110]], null, { flowTiming: 'middle' }), RangeError);
  // Flux hors fenêtre : jamais droppé silencieusement.
  assert.throws(() => timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 110]],
    [{ date: '2026-03-15', amount: -10, kind: 'contribution' }],
  ), RangeError);
  // 'end' + flux à la date d'ouverture → double comptage refusé.
  assert.throws(() => timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 110]],
    [{ date: '2026-01-01', amount: -10, kind: 'contribution' }],
    { flowTiming: 'end' },
  ), RangeError);
  // 'start' + flux à la date de clôture → après la fenêtre refusé.
  assert.throws(() => timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 110]],
    [{ date: '2026-02-01', amount: -10, kind: 'contribution' }],
    { flowTiming: 'start' },
  ), RangeError);
  // Base d'investissement nulle : pas de pourcentage honnête.
  assert.throws(() => timeWeightedReturn(
    [['2026-01-01', 0], ['2026-02-01', 10]],
  ), RangeError);
  // Kind non classé : refusé, jamais supposé interne.
  assert.throws(() => timeWeightedReturn(
    [['2026-01-01', 100], ['2026-02-01', 110]],
    [{ date: '2026-02-01', amount: -5, kind: 'mystery' }],
  ), RangeError);
});

test('externalFlows : négation côté portefeuille, kind normalisés, overlap refusé', () => {
  const flows = [
    { date: '2026-01-05', amount: -1000, kind: 'Capital Call' }, // détenteur : sortant
    { date: '2026-01-10', amount: 250, kind: 'dividend' }, // interne → ignoré
    { date: '2026-01-15', amount: -300, kind: 'redemption' }, // détenteur : sortant (retrait)
  ];
  const selected = externalFlows(flows);
  assert.equal(selected.length, 2);
  assert.deepEqual(selected[0], ['2026-01-05', 1000]); // flip : entre au portefeuille
  assert.deepEqual(selected[1], ['2026-01-15', 300]);
  assert.throws(() => externalFlows([{ date: '2026-01-01', amount: 1, kind: 'mystery' }]), RangeError);
  assert.throws(() => externalFlows(flows, { externalKinds: ['contribution'], internalKinds: ['contribution'] }), RangeError);
  assert.deepEqual(externalFlows(null), []);
  // Un kind interne ne bouge pas le TWR (déjà dans les valorisations).
  const valuations = [['2026-01-01', 100], ['2026-02-01', 110]];
  const withDividend = timeWeightedReturn(valuations, [
    { date: '2026-01-20', amount: 5, kind: 'dividend' },
  ]);
  assert.equal(withDividend.netExternalFlow, 0);
  assert.ok(Math.abs(withDividend.totalReturn - 0.10) < 1e-12);
});

test('modifiedDietzReturn : formule exacte + audit des pondérations', () => {
  // V0=100 → V1=110, +50 au milieu d'une période de 10 jours :
  // R = (110−100−50)/(100+50×0.5) = −40/125 = −0.32.
  const valuations = [['2026-01-01', 100], ['2026-01-11', 110]];
  const dietz = modifiedDietzReturn(valuations, [
    { date: '2026-01-06', amount: -50, kind: 'contribution' },
  ]);
  assert.ok(Math.abs(dietz.totalReturn - -0.32) < 1e-12);
  assert.equal(dietz.netExternalFlow, 50);
  assert.ok(Math.abs(dietz.weightedExternalFlow - 25) < 1e-12);
  assert.ok(Math.abs(dietz.averageCapital - 125) < 1e-12);
  // Audit ligne à ligne : (date, montant, poids).
  assert.equal(dietz.flowWeights.length, 1);
  const [when, amount, weight] = dietz.flowWeights[0];
  assert.equal(when, '2026-01-06');
  assert.equal(amount, 50);
  assert.ok(Math.abs(weight - 0.5) < 1e-12);
  // Sans flux : (V1−V0)/V0.
  const noFlow = modifiedDietzReturn(valuations, null);
  assert.ok(Math.abs(noFlow.totalReturn - 0.10) < 1e-12);
  // Jour 0 → poids 1 ; jour de clôture → poids 0.
  const edges = modifiedDietzReturn(valuations, [
    { date: '2026-01-01', amount: -10, kind: 'contribution' },
    { date: '2026-01-11', amount: -20, kind: 'contribution' },
  ]);
  assert.equal(edges.flowWeights[0][2], 1);
  assert.equal(edges.flowWeights[1][2], 0);
  // Sous un an → annualisé null.
  assert.equal(dietz.annualizedReturn, null);
  // Garde-fous.
  assert.throws(() => modifiedDietzReturn([['2026-01-01', 100], ['2026-01-01', 101]]), RangeError);
  assert.throws(() => modifiedDietzReturn(
    [['2026-01-01', 100], ['2026-01-11', 110]],
    [{ date: '2026-02-01', amount: -5, kind: 'contribution' }],
  ), RangeError);
  // Capital moyen non positif → indéfini : retrait (redemption détenteur +100
  // → portefeuille −100, poids 1) sur V0=10 → base −90.
  assert.throws(() => modifiedDietzReturn(
    [['2026-01-01', 10], ['2026-01-11', 20]],
    [{ date: '2026-01-01', amount: 100, kind: 'redemption' }],
  ), RangeError);
});

test('xirr : racine dorée 42.848 % (docs XIRR, bissection numpy de référence)', () => {
  const stream = [
    ['2008-01-01', -10000],
    ['2008-03-01', 2750],
    ['2008-10-30', 4250],
    ['2008-11-15', 3250],
    ['2009-02-01', 2750],
  ];
  const rate = xirr(stream);
  assert.ok(Math.abs(rate - 0.42848102320044135) < 1e-9);
  // Croissance simple sans flux : 100 → 110 sur 365 j = 10 %.
  const simple = xirr([['2007-01-01', -100], ['2008-01-01', 110]]); // 365 j nets
  assert.ok(Math.abs(simple - 0.10) < 1e-9);
  // Ordre indifférent, montants même date sommés.
  const shuffled = [...stream].reverse();
  assert.ok(Math.abs(xirr(shuffled) - rate) < 1e-9);
  const merged = xirr([['2008-01-01', -6000], ['2008-01-01', -4000], ...stream.slice(1)]);
  assert.ok(Math.abs(merged - rate) < 1e-9);
  // Flux unidirectionnel → UnsolvableRateError.
  assert.throws(() => xirr([['2008-01-01', -100], ['2009-01-01', -50]]), UnsolvableRateError);
  assert.throws(() => xirr([['2008-01-01', -100]]), RangeError);
  assert.throws(() => xirr([['2008-01-01', -100], ['2008-01-01', 100]]), RangeError); // pas d'amplitude
  assert.throws(() => xirr([['2008-01-01', -100], ['2009-01-01', Infinity]]), RangeError);
});

test('moneyWeightedReturn : XIRR de la fenêtre + réconciliation TWR', () => {
  // Ouverture 1000, clôture 1210, 730 jours, sans flux → 10 %/an.
  const valuations = [['2017-01-01', 1000], ['2019-01-01', 1210]]; // 730 j (aucune bissextile traversée)
  const mwr = moneyWeightedReturn(valuations, null);
  assert.ok(Math.abs(mwr.annualizedReturn - 0.10) < 1e-9, `rate=${mwr.annualizedReturn}`);
  assert.ok(Math.abs(mwr.periodReturn - 0.21) < 1e-9); // (1.1)² − 1 = 0.21
  assert.ok(Math.abs(mwr.years - 2) < 1e-12);
  assert.ok(mwr.iterations > 0);
  // Avec flux : le MWR bouge, le TWR non (contrat « jamais l'un pour l'autre »).
  const withFlowVals = [['2024-01-01', 1000], ['2025-01-01', 900], ['2026-01-01', 1080]];
  const flows = [{ date: '2025-01-01', amount: -500, kind: 'contribution' }];
  const twr = timeWeightedReturn(withFlowVals, flows, { flowTiming: 'start' });
  const mwrFlow = moneyWeightedReturn(withFlowVals, flows);
  // 'start' : flux à dates[1] ouvre l'intervalle suivant (bucket1) :
  // r0 = 900/1000 − 1 ; r1 = 1080/(900+500) − 1 → produit = 0.9×1080/1400 − 1.
  assert.ok(Math.abs(twr.totalReturn - (0.9 * (1080 / 1400) - 1)) < 1e-12);
  // MWR : stream −1000, −500, +1080 sur 2 ans → racine distincte du TWR.
  assert.notEqual(mwrFlow.annualizedReturn, twr.totalReturn);
  assert.ok(mwrFlow.annualizedReturn < 0); // le client a perdu malgré le « −28 % » TWR différent
  // net_external_flow côté portefeuille.
  assert.equal(mwrFlow.netExternalFlow, 500);
  // Fenêtre d'un jour minimum.
  assert.throws(() => moneyWeightedReturn([['2024-01-01', 100], ['2024-01-01', 101]]), RangeError);
  // Clôture à zéro sans distribution → flux unidirectionnel.
  assert.throws(() => moneyWeightedReturn([['2024-01-01', 100], ['2025-01-01', 0]]), UnsolvableRateError);
});

test('annualisation : base 365, wipeout −1, pas d’extrapolation sous un an', () => {
  // Fenêtre ≥ 365 j : annualisé présent.
  const long = timeWeightedReturn([['2024-01-01', 100], ['2025-01-01', 105]]);
  assert.ok(long.annualizedReturn !== null);
  assert.ok(Math.abs(long.annualizedReturn - (1.05 ** (365 / 366) - 1)) < 1e-12); // 2024 bissextile
  // Wipeout : growth ≤ 0 → −1.0 (pas de racine fractionnaire d'un négatif).
  const wipe = timeWeightedReturn([['2024-01-01', 100], ['2025-01-01', 0]]);
  assert.equal(wipe.totalReturn, -1);
  assert.equal(wipe.annualizedReturn, -1);
  assert.equal(DAYS_PER_YEAR, 365);
});
