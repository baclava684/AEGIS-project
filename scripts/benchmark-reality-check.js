#!/usr/bin/env node
/**
 * Reality Check (White) against SPA (Hansen): how often does each one report a signal, when there is none and when there is one?
 * Synthetic returns, 5% level. Evidence for ADR-040. About one minute on four cores.
 *
 * Usage: node scripts/benchmark-reality-check.js [--runs 1000]
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { superiorPredictiveAbility } from '../src/engine/discovery/spa.js';
import { whiteRealityCheck } from '../src/engine/discovery/statistics.js';
import { mulberry32 } from '../src/engine/statistics.js';

const WORKERS = 4;
const SCENARIOS = [
  { name: '3 candidates', width: 3, dates: 101 },
  { name: '3 candidates, fat tails, autocorrelation 0.3', width: 3, dates: 101, memory: 0.3, fatTails: true },
  { name: '3 candidates, correlation 0.7', width: 3, dates: 101, common: 0.7 },
  { name: '20 candidates', width: 20, dates: 250 },
  { name: '20 candidates, 17 of them bad and volatile', width: 20, dates: 250, bad: 17 },
];

function simulate({ width, dates, memory = 0, common = 0, fatTails = false, bad = 0 }, edge, random) {
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const previous = new Array(width).fill(0);
  return Array.from({ length: dates }, () => {
    const market = normal();
    return previous.map((last, column) => {
      let shock = common * market + Math.sqrt(1 - common ** 2) * normal();
      if (fatTails) shock /= Math.sqrt((normal() ** 2 + normal() ** 2 + normal() ** 2 + normal() ** 2 + normal() ** 2) / 5); // Student, 5 degrees of freedom
      previous[column] = memory * last + shock;
      const isBad = column >= width - bad;
      return 0.01 * (isBad ? 3 * previous[column] - 0.6 : previous[column] + (column === 0 ? edge : 0));
    });
  });
}

if (isMainThread) {
  const index = process.argv.indexOf('--runs');
  const runs = Math.ceil(Number(index > 0 ? process.argv[index + 1] : 1000) / WORKERS);
  if (!Number.isInteger(runs) || runs < 1) { console.error('--runs: a positive number.'); process.exit(2); }
  const parts = await Promise.all(Array.from({ length: WORKERS }, (_, id) => new Promise((resolve, reject) => {
    new Worker(fileURLToPath(import.meta.url), { workerData: { id, runs } }).once('message', resolve).once('error', reject);
  })));
  console.table(parts[0].map((row, i) => {
    const rate = (key) => `${((100 * parts.reduce((sum, part) => sum + part[i][key], 0)) / (runs * WORKERS)).toFixed(1)}%`;
    return { signal: row.edge ? 'one real signal' : 'none', scenario: row.name, 'Reality Check': rate('realityCheck'), SPA: rate('spa') };
  }));
} else {
  const random = mulberry32(20261223 + workerData.id);
  parentPort.postMessage([0, 0.25].flatMap((edge) => SCENARIOS.map((scenario) => {
    const row = { name: scenario.name, edge, realityCheck: 0, spa: 0 };
    for (let run = 1; run <= workerData.runs; run += 1) {
      const matrix = simulate(scenario, edge, random);
      if (whiteRealityCheck(matrix, { iterations: 300, seed: run }).p_value <= 0.05) row.realityCheck += 1;
      if (superiorPredictiveAbility(matrix, { iterations: 300, seed: run }).p_value <= 0.05) row.spa += 1;
    }
    return row;
  })));
}
