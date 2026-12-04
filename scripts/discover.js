/**
 * Étude de découverte reproductible en ligne de commande.
 *
 * Cycle : ingestion → contrôle qualité → matrice de variables → recherche
 * multi-candidats (successive halving par défaut) → front de Pareto →
 * validation indépendante (walk-forward purgé, FDR, PSR/DSR, PBO, reality
 * check) → holdout final optionnel et unique.
 *
 * Aucun ordre n'est passé et aucune connexion courtier n'est utilisée.
 *
 * Usage :
 *   node scripts/discover.js --symbols SYN01,SYN02 --days 400 --budget 8
 *   node scripts/discover.js --input data/prices.csv --budget 12 --holdout
 *   node scripts/discover.js --input data/prices.json --out data/discovery-runs/etude-1
 *   node scripts/discover.js --dry-run --symbols SYN01,SYN02,SYN03 --days 300
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DiscoveryEngine, DEFAULT_DISCOVERY_CONFIG } from '../src/engine/discovery/engine.js';
import { loadMarketFile, loadBarsFromDatabase, ingestionProvenance } from '../src/engine/discovery/ingest.js';
import { syntheticPanel } from '../src/engine/discovery/synthetic.js';

function parseArguments(argv) {
  const options = {
    input: null,
    db: null,
    symbols: null,
    days: 420,
    seed: 20261203,
    budget: 8,
    folds: 3,
    maxResource: 2,
    reductionFactor: 2,
    validationFolds: 3,
    maxValidationCandidates: 2,
    holdout: false,
    predictive: false,
    signalLag: 2,
    dryRun: false,
    out: null,
    json: false,
    quiet: false,
    modelTypes: null,
    transactionCostBps: 5,
    slippageBps: 2,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`Valeur manquante pour ${token}`);
      return argv[index];
    };
    switch (token) {
      case '--input': options.input = next(); break;
      case '--db': options.db = next(); break;
      case '--symbols': options.symbols = next().split(',').map((value) => value.trim()).filter(Boolean); break;
      case '--days': options.days = Number(next()); break;
      case '--seed': options.seed = Number(next()); break;
      case '--budget': options.budget = Number(next()); break;
      case '--folds': options.folds = Number(next()); break;
      case '--max-resource': options.maxResource = Number(next()); break;
      case '--reduction-factor': options.reductionFactor = Number(next()); break;
      case '--validation-folds': options.validationFolds = Number(next()); break;
      case '--max-validation-candidates': options.maxValidationCandidates = Number(next()); break;
      case '--models': options.modelTypes = next().split(',').map((value) => value.trim()).filter(Boolean); break;
      case '--cost-bps': options.transactionCostBps = Number(next()); break;
      case '--slippage-bps': options.slippageBps = Number(next()); break;
      case '--out': options.out = next(); break;
      case '--holdout': options.holdout = true; break;
      case '--predictive': options.predictive = true; break;
      case '--signal-lag': options.signalLag = Number(next()); break;
      case '--dry-run': options.dryRun = true; break;
      case '--json': options.json = true; break;
      case '--quiet': options.quiet = true; break;
      case '--help': case '-h': options.help = true; break;
      default: throw new Error(`Option inconnue : ${token}`);
    }
  }
  return options;
}

function describe(options) {
  return [
    'Méridien — étude de découverte (recherche historique uniquement, aucun ordre réel).',
    '',
    `  source        : ${options.input ? options.input : options.db ? `${options.db} (base Méridien)` : 'panel synthétique'}`,
    `  budget        : ${options.budget} candidats, ${options.folds} plis de recherche, ressource max ${options.maxResource}`,
    `  validation    : ${options.validationFolds} plis indépendants, ${options.maxValidationCandidates} candidats max`,
    `  holdout final : ${options.holdout ? 'oui (accès unique)' : 'non'}`,
    `  graine        : ${options.seed}`,
    '',
  ].join('\n');
}

function loadBars(options) {
  if (options.input) {
    const parsed = loadMarketFile(options.input, { source: path.basename(options.input) });
    return {
      bars: parsed.bars,
      provenance: ingestionProvenance({ format: parsed.format, source: parsed.source, path: parsed.path || options.input, rows: parsed.bars.length, errors: parsed.errors || [] }),
      dataset: { source: parsed.source, timeframe: '1d' },
    };
  }
  if (options.db) {
    const db = new DatabaseSync(options.db, { readOnly: true });
    try {
      const bars = loadBarsFromDatabase(db, { symbols: options.symbols });
      return {
        bars,
        provenance: ingestionProvenance({ format: 'sqlite', source: options.db, path: options.db, rows: bars.length, errors: [] }),
        dataset: { source: 'meridien-db', timeframe: '1d' },
      };
    } finally {
      db.close();
    }
  }
  const symbols = options.symbols || Array.from({ length: 6 }, (_, index) => `SYN${String(index + 1).padStart(2, '0')}`);
  const bars = syntheticPanel({
    symbols,
    days: options.days,
    seed: options.seed,
    predictive: options.predictive,
    signalLag: options.signalLag,
  });
  return {
    bars,
    provenance: {
      format: 'synthetic',
      source: 'synthetic-panel',
      rows_read: bars.length,
      rejected_or_unparseable: 0,
      note: options.predictive
        ? `autocorrélation de lag ${options.signalLag} injectée : sert à tester la puissance de détection, pas une performance de marché`
        : 'marche aléatoire : sert à vérifier l’absence de faux positifs',
      read_at: new Date().toISOString(),
    },
    dataset: { source: 'synthetic' },
  };
}

function buildConfig(options, artifactsDir) {
  return {
    seed: options.seed,
    datasetName: `discover-${options.seed}`,
    holdout: { ...DEFAULT_DISCOVERY_CONFIG.holdout },
    search: {
      budget: options.budget,
      folds: options.folds,
      minResource: 1,
      maxResource: options.maxResource,
      reductionFactor: options.reductionFactor,
      ...(options.modelTypes ? { modelTypes: options.modelTypes } : {}),
    },
    validation: {
      folds: options.validationFolds,
      maxCandidates: options.maxValidationCandidates,
    },
    costs: {
      transactionCostBps: options.transactionCostBps,
      slippageBps: options.slippageBps,
    },
    artifactsDir,
    finalHoldout: false,
  };
}

function renderReport({ options, provenance, result, config }) {
  const summary = result.summary;
  const lines = [];
  lines.push('# Étude de découverte — rapport d’exécution');
  lines.push('');
  lines.push(`Générée le ${new Date().toISOString()} — **recherche historique uniquement, aucun ordre passé**.`);
  lines.push('');
  lines.push('## 1. Données et provenance');
  lines.push('');
  lines.push(`- Source : \`${provenance.source}\` (format ${provenance.format})`);
  lines.push(`- Lignes lues : ${provenance.rows_read} ; rejetées non parseables : ${provenance.rejected_or_unparseable}`);
  lines.push(`- Jeu de données : \`${summary.dataset_id}\``);
  lines.push(`- Statut qualité : ${result.prepared.quality.status} ; doublons ${result.prepared.quality.duplicate_rows}, lignes rejetées ${result.prepared.quality.rejected_rows}`);
  if (provenance.note) lines.push(`- Note : ${provenance.note}`);
  lines.push('');
  lines.push('## 2. Configuration');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify({
    seed: config.seed,
    execution_lag: summary.execution_lag,
    search_window: summary.search_window,
    validation_window: summary.validation_window,
    search: { budget: config.search.budget, folds: config.search.folds, maxResource: config.search.maxResource, reductionFactor: config.search.reductionFactor },
    validation: config.validation,
    costs: config.costs,
  }, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## 3. Compteurs (distincts)');
  lines.push('');
  lines.push('| Étape | Valeur |');
  lines.push('| --- | --- |');
  lines.push(`| Candidats générés | ${summary.generated_candidates} |`);
  lines.push(`| Expériences enregistrées | ${summary.experiments_total} |`);
  lines.push(`| Expériences terminées | ${summary.status_counts.completed ?? 0} |`);
  lines.push(`| Élaguées | ${summary.status_counts.pruned ?? 0} |`);
  lines.push(`| Rejetées | ${summary.status_counts.rejected ?? 0} |`);
  lines.push(`| Échouées (conservées) | ${summary.status_counts.failed ?? 0} |`);
  lines.push(`| Passes du crible initial | ${summary.initial_screen_passes} |`);
  lines.push(`| Validées indépendamment | ${summary.independently_validated} |`);
  lines.push(`| Holdout final consommé | ${summary.holdout_locked ? 'oui' : 'non'} |`);
  lines.push('');
  lines.push(`Durée : ${summary.duration_ms} ms. Front de Pareto : ${summary.search.pareto_size} point(s).`);
  lines.push('');
  lines.push('## 4. Front de Pareto (meilleurs scores, non modèles sélectionnés)');
  lines.push('');
  if (!summary.search.pareto.length) lines.push('_Aucun point admissible._');
  else {
    lines.push('| Type | IC rang | Sharpe portefeuille | Pire drawdown % | Score crible |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const point of summary.search.pareto.slice(0, 10)) {
      const objectives = point.objectives || {};
      lines.push(`| ${point.candidate.model?.type ?? '?'} | ${format(objectives.rank_ic)} | ${format(objectives.portfolio_sharpe)} | ${format(objectives.max_drawdown_pct)} | ${format(point.score)} |`);
    }
  }
  lines.push('');
  lines.push('## 5. Validation indépendante');
  lines.push('');
  if (!summary.independent_validation) lines.push('_Aucune validation exécutée._');
  else {
    const validation = summary.independent_validation;
    lines.push(`- Testés : ${validation.tested} ; validés : ${validation.validated} (sur ${validation.trial_count} essais de recherche déclarés pour la correction FDR)`);
    if (validation.fdr) lines.push(`- FDR ${validation.fdr.method} : ${validation.fdr.rejected}/${validation.fdr.tested} rejetés à alpha ${config.validation.fdrAlpha}`);
    if (validation.pbo) lines.push(`- PBO : ${format(validation.pbo.pbo)} (${validation.pbo.interpretation}, ${validation.pbo.combinations} combinaisons)`);
    if (validation.reality_check) lines.push(`- White reality check : p = ${format(validation.reality_check.p_value)}`);
    lines.push('');
    lines.push('| Candidat | Décision | q-value | IC rang | Sharpe | Contrôles |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const item of validation.evaluations) {
      lines.push(`| ${item.candidate.model?.type ?? '?'} | ${item.decision ?? '?'} | ${format(item.q_value)} | ${format(item.rank_ic)} | ${format(item.portfolio_sharpe)} | ${item.checks ? Object.entries(item.checks).map(([key, value]) => `${key}=${value ? 'oui' : 'non'}`).join(', ') : '—'} |`);
    }
  }
  lines.push('');
  lines.push('## 6. Holdout final');
  lines.push('');
  if (!summary.final_holdout) lines.push('_Non exécuté._');
  else {
    const holdout = summary.final_holdout;
    lines.push(`- Expérience : \`${holdout.experiment_id}\``);
    lines.push(`- IC rang : ${format(holdout.rank_ic)} ; p = ${format(holdout.p_value)}`);
    lines.push(`- Sharpe portefeuille : ${format(holdout.portfolio_sharpe)} ; rendement total : ${format(holdout.total_return_pct)} %`);
    lines.push(`- Artefact : \`${holdout.artifact.path}\` (sha256 ${holdout.artifact.sha256.slice(0, 16)}…)`);
  }
  lines.push('');
  lines.push('## 7. Limites');
  lines.push('');
  lines.push('- Le front de Pareto et les scores proviennent d’un seul jeu de données : ils ne constituent pas une preuve de performance future.');
  lines.push('- Les coûts sont paramétrés explicitement mais restent des hypothèses ; aucun carnet d’ordres réel n’est simulé.');
  lines.push('- Les échecs et rejets sont conservés dans la base de recherche du run ; ils ne sont jamais supprimés.');
  lines.push('');
  return lines.join('\n');
}

function format(value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(4);
  return String(value);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(describe({ ...options, input: null, db: null, holdout: false, budget: 8, folds: 3, maxResource: 2, validationFolds: 3, maxValidationCandidates: 2, seed: 20261203 }) + '\nOptions : --input, --db, --symbols, --days, --seed, --budget, --folds, --max-resource, --reduction-factor, --validation-folds, --max-validation-candidates, --models, --cost-bps, --slippage-bps, --holdout, --predictive, --signal-lag, --dry-run, --out, --json, --quiet');
    return;
  }
  if (!options.quiet) console.log(describe(options));
  const runRoot = options.out || path.join('data', 'discovery-runs', `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const artifactsDir = path.join(runRoot, 'artifacts');
  const researchDb = path.join(runRoot, 'research.db');
  const loaded = loadBars(options);
  if (!loaded.bars.length) throw new Error('Aucune barre chargée : vérifier le fichier ou les symboles demandés.');
  const config = buildConfig(options, artifactsDir);
  const engine = new DiscoveryEngine({ dbPath: researchDb, config, codeCommit: process.env.MERIDIAN_CODE_COMMIT || null });
  try {
    if (options.dryRun) {
      const prepared = engine.prepareDataset(loaded.bars, loaded.dataset);
      const generated = engine.generateCandidates();
      const output = {
        dry_run: true,
        dataset_id: prepared.datasetId,
        rows: prepared.dataset.rows.length,
        symbols: prepared.dataset.symbols.length,
        quality: prepared.quality,
        holdout: { start_date: prepared.dataset.holdout.start_date, end_date: prepared.dataset.holdout.end_date, rows: prepared.dataset.holdoutIndices.length },
        candidates_would_generate: generated.candidates.length,
        model_types: generated.candidates.map((candidate) => candidate.model.type),
      };
      if (options.json) process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
      else {
        console.log(`Essai à blanc : ${output.rows} lignes, ${output.symbols} symboles, qualité ${output.quality.status}.`);
        console.log(`Holdout réservé : ${output.holdout.start_date} → ${output.holdout.end_date} (${output.holdout.rows} lignes).`);
        console.log(`Candidats qui seraient lancés : ${output.candidates_would_generate} (${[...new Set(output.model_types)].join(', ')}).`);
      }
      return;
    }
    const result = await engine.run({ bars: loaded.bars, dataset: loaded.dataset, finalHoldout: false });
    let holdoutOutcome = null;
    let holdoutError = null;
    if (options.holdout) {
      if (!result.validation?.validated?.length) {
        holdoutError = 'aucun candidat validé indépendamment : holdout non consommé (règle de gouvernance)';
      } else {
        const best = result.validation.validated[0];
        try {
          holdoutOutcome = await engine.evaluateFinalHoldout({
            prepared: result.prepared,
            evaluator: result.evaluator,
            candidate: best.candidate,
            candidateId: best.experimentId,
          });
        } catch (error) {
          holdoutError = String(error?.message || error);
        }
      }
    }
    const runRecord = engine.store.getRun(result.runId);
    const runSummary = runRecord?.summary || result.summary;
    const finalSummary = {
      ...runSummary,
      ...engine.summary(result.prepared.datasetId, result.runId),
      search: runSummary.search,
      independent_validation: runSummary.independent_validation,
      duration_ms: runSummary.duration_ms,
      final_holdout: holdoutOutcome ? {
        experiment_id: holdoutOutcome.experimentId,
        rank_ic: holdoutOutcome.evaluation.metrics.rank_ic,
        p_value: holdoutOutcome.evaluation.metrics.p_value,
        portfolio_sharpe: holdoutOutcome.evaluation.objectives.portfolio_sharpe,
        total_return_pct: holdoutOutcome.evaluation.objectives.total_return_pct,
        artifact: holdoutOutcome.artifact,
      } : null,
    };
    const report = renderReport({
      options,
      provenance: loaded.provenance,
      result: { ...result, summary: finalSummary },
      config: engine.config,
    });
    fs.mkdirSync(runRoot, { recursive: true });
    fs.writeFileSync(path.join(runRoot, 'REPORT.md'), report);
    fs.writeFileSync(path.join(runRoot, 'summary.json'), `${JSON.stringify({
      run_id: result.runId,
      dataset_id: finalSummary.dataset_id,
      execution_lag: finalSummary.execution_lag,
      search_window: finalSummary.search_window,
      validation_window: finalSummary.validation_window,
      counters: {
        generated: finalSummary.generated_candidates,
        experiments: finalSummary.experiments_total,
        completed: finalSummary.status_counts.completed ?? 0,
        pruned: finalSummary.status_counts.pruned ?? 0,
        rejected: finalSummary.status_counts.rejected ?? 0,
        failed: finalSummary.status_counts.failed ?? 0,
        screen_passes: finalSummary.initial_screen_passes,
        validated: finalSummary.independently_validated,
      },
      pareto: finalSummary.search.pareto.map((point) => ({ model: point.candidate.model.type, score: point.score, objectives: point.objectives })),
      validation: finalSummary.independent_validation,
      holdout: finalSummary.final_holdout,
      holdout_requested: options.holdout,
      holdout_error: holdoutError,
      provenance: loaded.provenance,
      config: {
        seed: engine.config.seed,
        search: { budget: engine.config.search.budget, folds: engine.config.search.folds, maxResource: engine.config.search.maxResource },
        validation: engine.config.validation,
        costs: engine.config.costs,
      },
    }, null, 2)}\n`);
    if (options.json) process.stdout.write(`${JSON.stringify(finalSummary, null, 2)}\n`);
    else {
      console.log(`Étude terminée : ${finalSummary.experiments_total} expériences, ${finalSummary.initial_screen_passes} passes du crible, ${finalSummary.independently_validated} validation(s) indépendante(s).`);
      if (options.holdout) console.log(holdoutError ? `Holdout : ${holdoutError}` : 'Holdout final évalué une seule fois (voir rapport).');
      console.log(`Rapport : ${path.join(runRoot, 'REPORT.md')}`);
      console.log(`Synthèse : ${path.join(runRoot, 'summary.json')}`);
      console.log(`Base de recherche : ${researchDb}`);
    }
  } finally {
    engine.close();
  }
}

main().catch((error) => {
  console.error(`Échec de l’étude : ${error?.message || error}`);
  if (process.env.MERIDIAN_DEBUG) console.error(error?.stack || error);
  process.exitCode = 1;
});
