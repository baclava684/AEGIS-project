import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ElasticNetModel, LogisticModel, RidgeModel } from '../src/engine/discovery/models.js';
import { rng } from './helpers/market-fixture.js';

/**
 * The linear models of the discovery engine against scikit-learn. With holes in the data, Ridge and Elastic Net shifted all their predictions, the second one twice over; and the logistic
 * regression penalised its constant, which pulled the probability of a rise towards one half.
 */
const REF = JSON.parse(fs.readFileSync(new URL('./fixtures/linear-models-reference.json', import.meta.url), 'utf8'));
/** 160 rows, five features of which two go together and one is uneven, a small target as a daily return, and the same rows with holes. */
export function cases() {
  const random = rng(291); const bell = () => { let sum = -6; for (let i = 0; i < 12; i += 1) sum += random(); return sum; }; const short = (v) => Number(v.toFixed(6));
  const full = Array.from({ length: 160 }, () => { const a = bell(); return [a, 0.8 * a + 0.6 * bell(), Math.exp(0.7 * bell()), bell(), bell()].map(short); });
  return { full, holes: full.map((row) => row.map((v, k) => (random() < (k === 2 ? 0.25 : 0.08) ? null : v))),
    y: full.map((x) => Number((0.0004 + 0.002 * x[0] - 0.0015 * x[3] + 0.001 * x[2] + 0.01 * bell()).toFixed(8))), c: full.map((x) => (0.9 + 0.8 * x[0] - 0.5 * x[2] + bell() > 0 ? 1 : 0)) };
}
const data = cases(); const near = (value, expected, name) => assert.ok(Math.abs(value - expected) < 1e-7, `${name}: ${value}, scikit-learn ${expected}`);
const MODELS = { ridge: () => new RidgeModel({ alpha: 0.1 }), elastic_net: () => new ElasticNetModel({ alpha: 0.0005, l1Ratio: 0.5, tolerance: 1e-12, maxIterations: 5000 }), logistic: () => new LogisticModel({ l2: 0.1 }) };

for (const rows of ['full', 'holes']) {
  test(`Ridge, Elastic Net and logistic regression, as scikit-learn: ${rows === 'full' ? 'complete data' : 'data with holes'}`, () => {
    for (const [name, make] of Object.entries(MODELS)) {
      const target = name === 'logistic' ? data.c : data.y; const model = make().fit(data[rows], target); const ref = REF[rows][name];
      near(model.intercept_, ref.constant, `${name}, constant`); model.coefficients_.forEach((b, i) => near(b, ref.coefficients[i], `${name}, coefficient ${i}`)); const predictions = model.predict(data[rows]); ref.first_predictions.forEach((p, i) => near(predictions[i], p, `${name}, prediction ${i}`));
      const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length; near(mean(predictions), mean(target), `${name}: on average, the target`);
    }
  });
}

test('Elastic Net says how many rounds it really took', () => {
  const { iterations_: rounds } = new ElasticNetModel({ alpha: 0.0005, maxIterations: 500 }).fit(data.full, data.y); assert.ok(rounds > 1 && rounds < 100, String(rounds));
});

test('Logistic regression: rare rises do not make it run away', () => {
  // The whole step of Newton overshot, then each one went further: a constant of -54,000,000 for one rise in ten.
  const random = rng(77); let worst = 0;
  for (let round = 0; round < 400; round += 1) {
    const n = 20 + Math.floor(random() * 40); const X = Array.from({ length: n }, () => Array.from({ length: 4 }, () => (random() - 0.5) * 6)); const y = X.map((x) => (random() < 0.1 || x[0] > 2.8 ? 1 : 0)); if (new Set(y).size < 2) continue;
    const model = new LogisticModel({ l2: 1e-3, maxIterations: 200 }).fit(X, y); const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
    worst = Math.max(worst, Math.abs(mean(model.predict(X)) - mean(y))); // at the optimum of an unpenalised constant, the two are equal
  }
  assert.ok(worst < 1e-5, String(worst));
});
