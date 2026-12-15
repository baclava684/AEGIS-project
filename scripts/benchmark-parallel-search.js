/**
 * P4-9 — banc de vitesse de l'évaluation parallèle (`search.workers`).
 *
 * Même configuration, mêmes données synthétiques, `search.workers` ∈ {1, 2, 3} (ou --workers=1,2,4).
 * Mesure le temps mural de `engine.run()` et vérifie que les expériences produites sont identiques
 * (id, étape, statut, métriques). Chaque configuration est répétée (--repeats, défaut 2) en ordre
 * alterné ; on retient la médiane et le minimum. À lancer sur une machine sans autre charge :
 * le script enregistre la charge moyenne et le nombre de cœurs pour interpréter le résultat.
 *
 * Aucune de ces mesures ne démontre une performance de marché.
 *
 * Usage : node scripts/benchmark-parallel-search.js [--workers=1,2,3] [--repeats=2] [--out=fichier.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DiscoveryEngine } from '../src/engine/discovery/engine.js';
import { syntheticPanel } from '../src/engine/discovery/synthetic.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const workersList = arg('workers', '1,2,3').split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 1);
const repeats = Math.max(1, Number(arg('repeats', '2')));
const out = arg('out', null);

const PANEL = { symbols: 30, days: 520, seed: 2026, predictive: true };
const config = (workers, runIndex) => ({
  datasetName: 'p4-9-bench', seed: 909, target: { horizon: 1, field: 'value' }, holdout: { fraction: 0.2, minDates: 60 },
  search: {
    budget: 36, folds: 3, minTrainDates: 120, minResource: 1, maxResource: 4, reductionFactor: 2,
    modelTypes: ['mean', 'ridge', 'elastic_net', 'random_forest', 'gradient_boosting'], workers,
  },
  validation: { folds: 3, minTrainDates: 120, maxCandidates: 3 },
  portfolio: { mode: 'long_short', topFraction: 0.3, maxWeight: 0.2, longOnly: false },
  costs: { transactionCostBps: 3, slippageBps: 1 },
  artifactsDir: path.join(os.tmpdir(), `meridien-p4-9-bench-${workers}-${runIndex}-${process.pid}`),
});

async function once(workers, runIndex, bars) {
  const engine = new DiscoveryEngine({ dbPath: ':memory:', config: config(workers, runIndex) });
  try {
    const started = performance.now();
    const result = await engine.run({ bars, dataset: { source: 'benchmark-synthetic' } });
    const ms = performance.now() - started;
    const rows = engine.store.listExperiments({ limit: 1_000_000 })
      .map((e) => [e.id, e.stage, e.status, JSON.stringify(e.metrics)]).sort();
    return { ms, rows, experiments: rows.length, validated: result.summary.independently_validated };
  } finally {
    engine.close();
    fs.rmSync(config(workers, runIndex).artifactsDir, { recursive: true, force: true });
  }
}

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const bars = syntheticPanel(PANEL);
const loadBefore = os.loadavg();
const times = Object.fromEntries(workersList.map((w) => [w, []]));
let reference = null;
let identical = true;
let runIndex = 0;
for (let r = 0; r < repeats; r += 1) {
  const order = r % 2 === 0 ? workersList : [...workersList].reverse();
  for (const w of order) {
    const res = await once(w, runIndex += 1, bars);
    times[w].push(res.ms);
    const signature = JSON.stringify(res.rows);
    if (reference === null) reference = { signature, rows: res.rows, experiments: res.experiments, validated: res.validated };
    else if (signature !== reference.signature || res.validated !== reference.validated) {
      identical = false;
      const first = res.rows.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(reference.rows[i]));
      process.stderr.write(`ÉCART workers=${w} : validés ${res.validated} vs ${reference.validated} ; première ligne différente #${first}\n`
        + (() => {
          const x = JSON.stringify(reference.rows[first] ?? null); const y = JSON.stringify(res.rows[first] ?? null);
          let k = 0; while (k < x.length && x[k] === y[k]) k += 1;
          return `  écart à la position ${k} : référence « ${x.slice(Math.max(0, k - 120), k + 120)} »\n  ce run « ${y.slice(Math.max(0, k - 120), k + 120)} »\n`;
        })());
    }
    process.stderr.write(`workers=${w} run ${r + 1}/${repeats} : ${(res.ms / 1000).toFixed(2)} s, ${res.experiments} expériences\n`);
  }
}
const baseline = median(times[workersList[0]]);
const report = {
  measured_at: new Date().toISOString(),
  machine: { cpus: os.cpus().length, model: os.cpus()[0]?.model ?? null, node: process.version, loadavg_before: loadBefore, loadavg_after: os.loadavg() },
  panel: PANEL,
  search: { budget: 36, modelTypes: config(1, 0).search.modelTypes, maxResource: 4 },
  repeats,
  experiments: reference.experiments,
  independently_validated: reference.validated,
  identical_results_across_workers: identical,
  results: workersList.map((w) => ({
    workers: w,
    runs_ms: times[w].map((v) => Math.round(v)),
    median_ms: Math.round(median(times[w])),
    min_ms: Math.round(Math.min(...times[w])),
    speedup_vs_first_median: Number((baseline / median(times[w])).toFixed(3)),
  })),
  note: 'Temps mural de engine.run() complet (recherche + validation + rapport) ; seule la recherche est parallélisée.',
};
console.log(JSON.stringify(report, null, 2));
if (out) fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
if (!identical) process.exitCode = 1;
