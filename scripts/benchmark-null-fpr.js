#!/usr/bin/env node
/**
 * P4-10 — Taux de faux positifs du moteur de découverte sur des mondes sans signal.
 *
 * Chaque run génère un panel synthétique SANS signal prédictif (graine distincte), exécute le pipeline
 * complet (criblage → recherche → validation indépendante) avec la configuration du banc de
 * calibration, et compte les candidats « validés indépendamment ». Tout candidat validé dans un monde
 * nul est, par construction, un faux positif.
 *
 * Sortie : proportion de runs avec ≥ 1 faux positif et intervalle exact de Clopper-Pearson (95 %),
 * plus l'intervalle de Wilson pour comparaison. Les seuils du moteur ne sont pas modifiés.
 *
 * Usage : node scripts/benchmark-null-fpr.js [--runs 100] [--concurrency 3] [--config default|matched]
 *                                            [--world null|signal] [--historical] [--seed-base 1000] [--out fichier.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);

/** Configuration identique au banc de calibration (scripts/benchmark-discovery.js, section 6). */
export function nullRunConfig({ seed, matched, strict = true }) {
  return {
    datasetName: `fpr-${matched ? 'matched' : 'default'}-null-${seed}`,
    seed: 5000 + seed,
    target: matched ? { horizon: 1, field: 'value' } : undefined,
    holdout: { fraction: 0.2, minDates: 40 },
    search: { budget: 8, folds: 3, minTrainDates: 80, minResource: 1, maxResource: 2, reductionFactor: 2, modelTypes: ['mean', 'ridge', 'random_forest'] },
    // Explicite dans les deux sens : le défaut du moteur est strict depuis le 15/12/2026.
    validation: { folds: 3, minTrainDates: 80, maxCandidates: 3, requireComputableChecks: strict },
    ...(matched ? {
      portfolio: { mode: 'long_short', topFraction: 0.3, maxWeight: 0.2, longOnly: false },
      costs: { transactionCostBps: 3, slippageBps: 1 },
    } : {}),
    artifactsDir: path.join(os.tmpdir(), 'aegis-fpr-artifacts', `${matched ? 'matched' : 'default'}-${seed}`),
  };
}

// ------------------------------------------------------------------ statistiques exactes
function logGamma(x) {
  // Lanczos (g = 7, n = 9) : précision ~1e-15, suffisante pour des sommes binomiales.
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i += 1) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

function binomPmf(k, n, p) {
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  return Math.exp(logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

/** P(X ≥ k) pour X ~ Binomiale(n, p). */
function upperTail(k, n, p) {
  let s = 0;
  for (let i = k; i <= n; i += 1) s += binomPmf(i, n, p);
  return Math.min(1, s);
}

function bisect(fn, lo = 0, hi = 1) {
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (fn(mid)) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Intervalle exact de Clopper-Pearson (bilatéral, niveau 1 − alpha). */
export function clopperPearson(k, n, alpha = 0.05) {
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(k) || k < 0 || k > n) throw new Error('Invalid k and n.');
  const lower = k === 0 ? 0 : bisect((p) => upperTail(k, n, p) >= alpha / 2);
  const upper = k === n ? 1 : bisect((p) => 1 - upperTail(k + 1, n, p) <= alpha / 2);
  return { lower, upper };
}

export function wilson(k, n, z = 1.959963984540054) {
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { lower: Math.max(0, centre - half), upper: Math.min(1, centre + half) };
}

// ------------------------------------------------------------------ exécution d'un run
async function runOne({ seed, matched, strict = true, predictive = false }) {
  const { syntheticPanel } = await import('../src/engine/discovery/synthetic.js');
  const { DiscoveryEngine } = await import('../src/engine/discovery/engine.js');
  const bars = syntheticPanel({ symbols: 16, days: 420, seed, predictive });
  const engine = new DiscoveryEngine({ dbPath: ':memory:', config: nullRunConfig({ seed, matched, strict }) });
  const started = performance.now();
  try {
    const out = await engine.run({ bars, dataset: { source: 'bench-null-fpr' } });
    const summary = out.summary;
    return {
      seed,
      duration_ms: Math.round(performance.now() - started),
      experiments: summary.experiments_total,
      screen_passes: summary.initial_screen_passes,
      validated: summary.independently_validated,
      statistical_detection: summary.independent_validation?.evaluations
        ?.filter((item) => item.checks?.fdr_significant && item.checks?.positive_rank_ic).length ?? 0,
      pbo: summary.independent_validation?.pbo?.pbo ?? null,
      reality_check_p: summary.independent_validation?.reality_check?.p_value ?? null,
      spa_p: summary.independent_validation?.superior_predictive_ability?.p_value ?? null,
      error: null,
    };
  } catch (err) {
    return { seed, duration_ms: Math.round(performance.now() - started), error: String(err?.message || err).slice(0, 300) };
  } finally {
    engine.close();
  }
}

if (!isMainThread) {
  // Travailleur : exécute séquentiellement les graines reçues et renvoie chaque résultat.
  for (const seed of workerData.seeds) parentPort.postMessage(await runOne({ seed, matched: workerData.matched, strict: workerData.strict, predictive: workerData.predictive }));
} else if (process.argv[1] === SELF) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const runs = Number(arg('runs', '100'));
  const concurrency = Math.max(1, Math.min(Number(arg('concurrency', String(Math.max(1, os.cpus().length - 1)))), 16));
  const configName = arg('config', 'default');
  const seedBase = Number(arg('seed-base', '1000'));
  const outFile = arg('out', null);
  // Strict par défaut (défaut du moteur) ; --historical reproduit l'ancien comportement pour comparaison.
  const strict = !process.argv.includes('--historical');
  const world = arg('world', 'null');
  if (!['null', 'signal'].includes(world)) { console.error('--world: null or signal.'); process.exit(2); }
  const predictive = world === 'signal';
  if (!Number.isInteger(runs) || runs < 1 || !['default', 'matched'].includes(configName) || !Number.isInteger(seedBase)) {
    console.error('Invalid parameters.');
    process.exit(2);
  }
  const matched = configName === 'matched';
  const seeds = Array.from({ length: runs }, (_, i) => seedBase + i);
  const buckets = Array.from({ length: concurrency }, (_, w) => seeds.filter((_, i) => i % concurrency === w)).filter((b) => b.length);
  const started = performance.now();
  const results = [];
  await Promise.all(buckets.map((bucket) => new Promise((resolve, reject) => {
    const worker = new Worker(SELF, { workerData: { seeds: bucket, matched, strict, predictive } });
    worker.on('message', (r) => {
      results.push(r);
      if (results.length % 10 === 0 || results.length === runs) process.stderr.write(`… ${results.length}/${runs} runs\n`);
    });
    worker.on('error', reject);
    worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exit ${code}`))));
  })));
  results.sort((a, b) => a.seed - b.seed);
  const ok = results.filter((r) => !r.error);
  const fpRuns = ok.filter((r) => r.validated > 0).length;
  const detectRuns = ok.filter((r) => r.statistical_detection > 0).length;
  const totalValidated = ok.reduce((s, r) => s + r.validated, 0);
  const totalExperiments = ok.reduce((s, r) => s + (r.experiments || 0), 0);
  const report = {
    task: 'P4-10',
    generated_at: new Date().toISOString(),
    node: process.version,
    config: { name: configName, strict, ...nullRunConfig({ seed: 0, matched, strict }), datasetName: undefined, seed: undefined, artifactsDir: undefined },
    world,
    panel: { symbols: 16, days: 420, predictive, seeds: { from: seedBase, to: seedBase + runs - 1 } },
    runs_requested: runs,
    runs_completed: ok.length,
    runs_failed: results.length - ok.length,
    false_positive_runs: fpRuns,
    false_positive_run_rate: ok.length ? fpRuns / ok.length : null,
    clopper_pearson_95: ok.length ? clopperPearson(fpRuns, ok.length) : null,
    wilson_95: ok.length ? wilson(fpRuns, ok.length) : null,
    statistical_detection_runs: detectRuns,
    statistical_detection_clopper_pearson_95: ok.length ? clopperPearson(detectRuns, ok.length) : null,
    validated_candidates_total: totalValidated,
    experiments_total: totalExperiments,
    wall_clock_s: Math.round((performance.now() - started) / 1000),
    concurrency,
    per_run: results,
    interpretation: predictive
      ? 'World with an injected signal: proportion of runs validating at least one candidate (detection power). The false_positive_* field here denotes validations, not errors.'
      : 'Proportion of null worlds where at least one candidate is independently validated (run-level family-wise error rate). Measurement valid for this synthetic generator and this configuration only.',
  };
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (outFile) fs.writeFileSync(outFile, json);
  const pct = (x) => `${(100 * x).toFixed(2)} %`;
  console.log(`World ${world}${strict ? ' (mandatory checks)' : ' (historical mode)'} — runs: ${ok.length}/${runs} completed (${report.runs_failed} failed), ${report.wall_clock_s} s, ${concurrency} workers`);
  if (ok.length) {
    console.log(`${predictive ? 'Validated detections' : 'False positives'} (≥ 1 validated candidate): ${fpRuns}/${ok.length} = ${pct(report.false_positive_run_rate)}`);
    console.log(`95% CI Clopper-Pearson: [${pct(report.clopper_pearson_95.lower)}, ${pct(report.clopper_pearson_95.upper)}]`);
    console.log(`95% CI Wilson: [${pct(report.wilson_95.lower)}, ${pct(report.wilson_95.upper)}]`);
    console.log(`Statistical detections (FDR + rank IC > 0): ${detectRuns}/${ok.length}`);
  }
}
