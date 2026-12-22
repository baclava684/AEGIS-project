/**
 * Registre de modèles : identité, données, validation, barrière et statut.
 *
 *  - la barrière (`gate`) est calculée ici à partir de mesures enregistrées, jamais fournie par l'appelant ;
 *  - une synchronisation ne peut pas activer un modèle : elle ne pose que candidate / validated / rejected ;
 *  - `simulation_active` exige une action humaine ET une barrière franchie ; si une nouvelle validation échoue,
 *    le modèle actif est rétrogradé automatiquement (sécurité par défaut).
 */
import { inTransaction } from '../db/transaction.js';
import { DECISION_POLICY, DECISION_VERSION } from './intelligence/decision.js';
import { REGIME_PARAMS, REGIME_VERSION } from './intelligence/regime.js';

export const REGISTRY_GATES = Object.freeze({
  forecast: { min_n: 500, min_skill: 0.01, coverage: [0.75, 0.9] },
  regime: { min_months: 60 },
  strategy: { min_fold_wins: 0.6, max_drawdown_ratio: 1.1 },
  // Fixée avant l'étude 2.0.0 : pertes plus faibles à exposition égale, sans dégrader le rendement par unité de risque.
  protection: { min_fold_wins: 0.6, min_sharpe_gain: 0 },
  decision: { min_resolved: 100 },
});
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
const criterion = (id, value, limit, ok) => ({ id, value: value ?? null, limit, ok: value == null ? null : Boolean(ok) });
/** Une mesure absente ne vaut jamais réussite : verdict `not_evaluated`. */
const gate = (criteria) => ({ verdict: criteria.some((c) => c.ok === false) ? 'failed' : criteria.some((c) => c.ok === null) ? 'not_evaluated' : 'passed', criteria });

export function evaluateGate(kind, v) {
  const g = REGISTRY_GATES[kind];
  if (kind === 'forecast') return gate([
    criterion('sample_size', v?.n, g.min_n, v?.n >= g.min_n),
    criterion('brier_skill_score', v?.brier_skill_score, g.min_skill, v?.brier_skill_score >= g.min_skill),
    criterion('interval_coverage', v?.coverage_p10_p90, g.coverage, v?.coverage_p10_p90 >= g.coverage[0] && v?.coverage_p10_p90 <= g.coverage[1]),
  ]);
  if (kind === 'regime') return gate([
    criterion('sample_months', v?.months, g.min_months, v?.months >= g.min_months),
    criterion('edge_ci_low', v?.edge?.ci_low, 0, v?.edge?.ci_low > 0),
  ]);
  if (kind === 'strategy' && v?.role === 'protection') {
    const p = REGISTRY_GATES.protection; const saved = (v.folds || []).map((f) => f.drawdown_saved_pct);
    const wins = saved.length && saved.every(Number.isFinite) ? saved.filter((x) => x > 0).length / saved.length : null;
    return gate([
      criterion('protection_ci_high_pct', v.protection?.ci_high_pct, 0, v.protection?.ci_high_pct < 0),
      criterion('protection_fold_win_rate', wins, p.min_fold_wins, wins >= p.min_fold_wins),
      criterion('sharpe_gain', v.sharpe_gain, p.min_sharpe_gain, v.sharpe_gain >= p.min_sharpe_gain),
    ]);
  }
  if (kind === 'strategy') {
    const wins = v?.folds?.length ? v.folds.filter((f) => f.excess_pct > 0).length / v.folds.length : null;
    const ratio = v?.benchmark_max_drawdown_pct < 0 && Number.isFinite(v?.metrics?.max_drawdown_pct) ? v.metrics.max_drawdown_pct / v.benchmark_max_drawdown_pct : null;
    return gate([
      criterion('excess_ci_low_pct', v?.excess?.ci_low_pct, 0, v?.excess?.ci_low_pct > 0),
      criterion('fold_win_rate', wins, g.min_fold_wins, wins >= g.min_fold_wins),
      criterion('drawdown_vs_benchmark', ratio === null ? null : Number(ratio.toFixed(3)), g.max_drawdown_ratio, ratio <= g.max_drawdown_ratio),
    ]);
  }
  return gate([criterion('resolved_decisions', v?.resolved, g.min_resolved, v?.resolved >= g.min_resolved)]);
}

function upsert(db, m, at) {
  const verdict = evaluateGate(m.kind, m.validation);
  const id = `${m.name}@${m.version}`;
  const current = db.prepare('SELECT status FROM model_registry WHERE id = ?').get(id)?.status;
  const natural = { passed: 'validated', failed: 'rejected', not_evaluated: 'candidate' }[verdict.verdict];
  const status = current === 'retired' || (current === 'simulation_active' && verdict.verdict === 'passed') ? current : natural;
  db.prepare(`INSERT INTO model_registry (id, name, version, kind, status, training_start, training_end, data_sources_json, parameters_json, validation_json, gate_json, limitations_json, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status = excluded.status, training_start = excluded.training_start, training_end = excluded.training_end, data_sources_json = excluded.data_sources_json,
      parameters_json = excluded.parameters_json, validation_json = excluded.validation_json, gate_json = excluded.gate_json, limitations_json = excluded.limitations_json, updated = excluded.updated`)
    .run(id, m.name, m.version, m.kind, status, m.training?.[0] ?? null, m.training?.[1] ?? null, JSON.stringify(m.sources), JSON.stringify(m.parameters), JSON.stringify(m.validation), JSON.stringify(verdict), JSON.stringify(m.limitations), at, at);
  if (current === 'simulation_active' && status !== current) return { id, demoted: true };
  return { id, demoted: false };
}

/** Enregistre le modèle de prévision (dernière validation locale) et le moteur de décision. */
export function syncRegistry(db, { now = new Date() } = {}) {
  const at = now.toISOString();
  return inTransaction(db, () => {
    const out = [];
    const run = db.prepare('SELECT * FROM model_validation_runs ORDER BY created DESC LIMIT 1').get();
    if (run) {
      const span = db.prepare('SELECT MIN(issued_at) AS a, MAX(issued_at) AS b FROM model_replay_forecasts WHERE run_id = ?').get(run.id);
      out.push(upsert(db, {
        name: 'meridien-forecast', version: run.model_version, kind: 'forecast', training: [span?.a?.slice(0, 10), span?.b?.slice(0, 10)], sources: ['quotes_daily'], parameters: { horizon: run.horizon },
        validation: { run_id: run.id, evaluated_at: run.created, tickers: run.tickers, n: run.n, brier: run.brier, brier_skill_score: run.brier_skill_score, coverage_p10_p90: run.coverage_p10_p90, pinball_mean: run.pinball_mean, location_bias: run.location_bias },
        limitations: ['Validation par rejeu historique ; la direction n’a pas d’avantage démontré (ADR-013, ADR-019).'],
      }, at));
    }
    out.push(upsert(db, { name: 'aegis-decision', version: DECISION_VERSION, kind: 'decision', sources: ['quotes_daily', 'forecasts', 'news', 'earnings', 'macro_observations'], parameters: DECISION_POLICY, validation: { resolved: null },
      limitations: ['Aucune décision n’a encore été suivie jusqu’à son terme : la qualité des conclusions n’est pas mesurée.'] }, at));
    return out;
  });
}

/** Enregistre les résultats d'une étude (`validationStudy.js`). */
export function recordStudy(db, study, { now = new Date() } = {}) {
  if (study?.status !== 'completed') return { status: study?.status ?? 'invalid', recorded: 0 };
  const at = now.toISOString();
  return inTransaction(db, () => {
    const bench = study.strategies.find((s) => s.benchmark === null);
    const period = [study.data.first_date, study.data.test_start];
    const common = { study: study.study_version, evaluated_at: at, data_hash: study.data.hash, test_start: study.data.test_start, test_end: study.data.test_end, risk_free_pct: study.data.risk_free_pct };
    const ids = [];
    for (const s of study.strategies.filter((x) => x.benchmark)) ids.push(upsert(db, {
      name: s.name, version: study.study_version, kind: 'strategy', training: period, sources: ['quotes_daily', 'macro_observations'], parameters: { ...s.parameters, costs: { fee_bps: study.config.fee_bps, slippage_bps: study.config.slippage_bps } },
      validation: { ...common, role: s.role, protection: s.protection, sharpe_gain: s.sharpe_gain, metrics: s.metrics, folds: s.folds, excess: s.excess, curve: s.curve, benchmark: bench.name, benchmark_metrics: bench.metrics, benchmark_curve: bench.curve, benchmark_max_drawdown_pct: bench.metrics.max_drawdown_pct, excluded: study.data.excluded, universe_size: study.data.universe.length }, limitations: study.limitations,
    }, at));
    const r = study.regime;
    for (const [name, edge, groups, note] of [
      ['aegis-regime-trend', r.trend_edge, r.by_regime, 'Rendement à 21 séances après un régime haussier moins celui après un régime baissier ou de stress.'],
      ['aegis-regime-volatility', r.volatility_edge, r.by_volatility, 'Volatilité réalisée à 21 séances après un état élevé moins celle après un état bas.'],
    ]) ids.push(upsert(db, { name, version: REGIME_VERSION, kind: 'regime', training: period, sources: ['quotes_daily'], parameters: REGIME_PARAMS, validation: { ...common, months: r.months, persistence: r.persistence, edge, groups, measure: note }, limitations: [...study.limitations, 'Les régimes passés ne se répètent pas à l’identique.'] }, at));
    // Une ancienne version de l'étude ne reste ni affichée comme courante ni activable : la nouvelle mesure fait foi.
    db.prepare("UPDATE model_registry SET status = 'retired', updated = ? WHERE kind = 'strategy' AND version <> ? AND status <> 'retired'").run(at, study.study_version);
    return { status: 'completed', recorded: ids.length, demoted: ids.filter((x) => x.demoted).map((x) => x.id) };
  });
}

const view = (r, full) => {
  const validation = parse(r.validation_json) || {};
  const { curve, benchmark_curve: benchmarkCurve, folds, ...light } = validation;
  return { id: r.id, name: r.name, version: r.version, kind: r.kind, status: r.status, training_start: r.training_start, training_end: r.training_end, data_sources: parse(r.data_sources_json) || [], parameters: parse(r.parameters_json) || {},
    validation: full ? { ...light, folds, curve, benchmark_curve: benchmarkCurve } : light, gate: parse(r.gate_json), limitations: parse(r.limitations_json) || [], created: r.created, updated: r.updated };
};
/** `full` ajoute périodes et courbes, sauf pour les modèles retirés. */
export const listModels = (db, { full = false } = {}) => db.prepare('SELECT * FROM model_registry ORDER BY kind, name, version DESC').all().map((r) => view(r, full && r.status !== 'retired'));
export function getModel(db, id) { const r = db.prepare('SELECT * FROM model_registry WHERE id = ?').get(id); return r ? view(r, true) : null; }

/** Changement de statut demandé par un humain. La barrière est relue et recalculée : elle ne se contourne pas. */
export function setModelStatus(db, id, status, { now = new Date() } = {}) {
  if (!['candidate', 'simulation_active', 'retired'].includes(status)) throw fail('Statut admis : candidate, simulation_active ou retired.');
  const row = db.prepare('SELECT * FROM model_registry WHERE id = ?').get(id);
  if (!row) throw fail('Modèle introuvable.', 404);
  const verdict = evaluateGate(row.kind, parse(row.validation_json));
  if (status === 'simulation_active' && verdict.verdict !== 'passed') throw fail('Activation refusée : la barrière de validation n’est pas franchie.', 409);
  const next = status === 'candidate' ? { passed: 'validated', failed: 'rejected', not_evaluated: 'candidate' }[verdict.verdict] : status;
  db.prepare('UPDATE model_registry SET status = ?, updated = ? WHERE id = ?').run(next, now.toISOString(), id);
  return getModel(db, id);
}

/** Statistique de Kolmogorov-Smirnov à deux échantillons et p-valeur asymptotique. */
export function ksTest(a, b) {
  if (a.length < 20 || b.length < 20) return null;
  const x = [...a].sort((p, q) => p - q); const y = [...b].sort((p, q) => p - q);
  let i = 0; let j = 0; let d = 0;
  while (i < x.length && j < y.length) { const v = Math.min(x[i], y[j]); while (x[i] <= v) i += 1; while (y[j] <= v) j += 1; d = Math.max(d, Math.abs(i / x.length - j / y.length)); }
  const n = Math.sqrt(x.length * y.length / (x.length + y.length)); const t = (n + 0.12 + 0.11 / n) * d;
  let p = 0; for (let k = 1; k <= 100; k += 1) p += 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * t * t);
  return { statistic: Number(d.toFixed(4)), p_value: Number(Math.min(1, Math.max(0, t < 0.2 ? 1 : p)).toFixed(4)) };
}

/**
 * Dérive : la distribution récente des rendements du marché diffère-t-elle de l'année qui précède, et la dernière
 * validation du modèle s'est-elle dégradée ? Un signal de dérive demande une revalidation ; il n'ajuste rien seul.
 */
export function driftReport(db) {
  const row = db.prepare('SELECT as_of, details_json FROM market_regimes ORDER BY as_of DESC LIMIT 1').get();
  const index = parse(row?.details_json || 'null')?.index || [];
  const returns = index.slice(1).map((p, i) => p[1] / index[i][1] - 1);
  const ks = returns.length >= 315 ? ksTest(returns.slice(-63), returns.slice(-315, -63)) : null;
  const runs = db.prepare('SELECT created, brier_skill_score, coverage_p10_p90 FROM model_validation_runs ORDER BY created DESC LIMIT 2').all();
  const delta = (k) => (runs.length === 2 && runs.every((r) => Number.isFinite(r[k])) ? Number((runs[0][k] - runs[1][k]).toFixed(4)) : null);
  return {
    as_of: row?.as_of ?? null, recent_sessions: 63, reference_sessions: 252, market_distribution: ks,
    status: ks === null ? 'unavailable' : ks.p_value < 0.01 ? 'drift_detected' : 'stable',
    forecast_stability: { runs: runs.length, skill_change: delta('brier_skill_score'), coverage_change: delta('coverage_p10_p90') },
  };
}
