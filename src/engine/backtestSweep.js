/**
 * Balayage de paramètres de backtest et comparaison à des règles simples (TD-008).
 *
 * Question posée : l'allocation proposée fait-elle mieux, de façon distinguable du bruit, que
 * (a) le **buy-and-hold** de la même allocation (achat initial, aucun rééquilibrage) et
 * (b) la règle **1/N** (équipondération des mêmes titres, rééquilibrage mensuel, DeMiguel et al. 2009) ?
 *
 * Méthode :
 * - grille fréquence de rééquilibrage × coût de transaction, mêmes titres et mêmes dates attestées ;
 * - écart de Sharpe apparié par bootstrap par blocs mobiles (mêmes blocs pour les deux séries), IC à 95 % ;
 * - plusieurs configurations testées = tests multiples : ratio de Sharpe déflaté (Bailey & López de Prado)
 *   de la meilleure configuration et probabilité de surapprentissage du backtest (PBO, CSCV).
 *
 * Verdict prudent : une configuration « bat » une règle simple seulement si l'IC de l'écart de Sharpe exclut 0
 * ET si le Sharpe déflaté de la meilleure configuration dépasse 95 %. Rétrospectif : allocation actuelle appliquée
 * au passé (biais de sélection), clôtures brutes sans dividendes.
 */
import { historicalBacktest } from './backtest.js';
import { clamp, hashSeed, mulberry32 } from './statistics.js';
import { deflatedSharpeRatio, probabilityOfBacktestOverfitting } from './research/statistics.js';

export const SWEEP_VERSION = 'meridien-backtest-sweep-1.0.0';
export const SWEEP_REBALANCE = Object.freeze(['none', 'monthly', 'quarterly', 'annually']);
export const SWEEP_DEFAULT_COSTS_BPS = Object.freeze([0, 10, 25]);
const MAX_COSTS = 5;
const ANNUALIZATION = 252;

const round = (value, digits = 4) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

function returnsFromCurve(curve) {
  const out = [];
  for (let i = 1; i < curve.length; i += 1) out.push(curve[i] / curve[i - 1] - 1);
  return out;
}

/** Sharpe annualisé (convention arithmétique) ; null si écart-type nul ou moins de 20 rendements. */
export function annualizedSharpe(returns, { rfPerPeriod = 0 } = {}) {
  if (!Array.isArray(returns) || returns.length < 20) return null;
  const excess = returns.map((r) => r - rfPerPeriod);
  const mean = excess.reduce((a, b) => a + b, 0) / excess.length;
  const variance = excess.reduce((a, r) => a + (r - mean) ** 2, 0) / (excess.length - 1);
  // Seuil numérique : des rendements constants laissent une variance d'arrondi (~1e-34) qui ferait exploser le ratio.
  if (!(Math.sqrt(variance) > 1e-12)) return null;
  return (mean / Math.sqrt(variance)) * Math.sqrt(ANNUALIZATION);
}

/**
 * Écart de Sharpe apparié (a − b) par bootstrap par blocs mobiles : les mêmes indices de blocs sont tirés pour
 * les deux séries, ce qui conserve leur corrélation (elles partagent les mêmes titres et les mêmes jours).
 */
export function pairedSharpeDifference(a, b, { samples = 1000, seed = 20261221, rfPerPeriod = 0, blockLength = null } = {}) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) throw new RangeError('Séries de rendements non alignées.');
  const observed = (() => {
    const sa = annualizedSharpe(a, { rfPerPeriod });
    const sb = annualizedSharpe(b, { rfPerPeriod });
    return sa === null || sb === null ? null : sa - sb;
  })();
  if (observed === null) return { difference: null, ci95: null, distinguishable: false, reason: 'insufficient_or_constant_returns' };
  const n = a.length;
  const block = blockLength ?? clamp(Math.round(Math.sqrt(n)), 2, 60);
  const random = mulberry32(seed);
  const diffs = [];
  for (let s = 0; s < samples; s += 1) {
    const ra = [];
    const rb = [];
    while (ra.length < n) {
      const start = Math.floor(random() * n);
      for (let k = 0; k < block && ra.length < n; k += 1) {
        ra.push(a[(start + k) % n]);
        rb.push(b[(start + k) % n]);
      }
    }
    const sa = annualizedSharpe(ra, { rfPerPeriod });
    const sb = annualizedSharpe(rb, { rfPerPeriod });
    if (sa !== null && sb !== null) diffs.push(sa - sb);
  }
  diffs.sort((x, y) => x - y);
  const q = (p) => diffs[Math.min(diffs.length - 1, Math.max(0, Math.floor(p * (diffs.length - 1))))];
  const ci95 = diffs.length ? [round(q(0.025)), round(q(0.975))] : null;
  return {
    difference: round(observed),
    ci95,
    distinguishable: Boolean(ci95 && (ci95[0] > 0 || ci95[1] < 0)),
    block_length: block,
    samples: diffs.length,
  };
}

function summarize(run, { rfPerPeriod }) {
  const returns = returnsFromCurve(run.curve);
  return {
    returns,
    metrics: {
      total_return_pct: run.total_return,
      cagr_pct: run.cagr,
      volatility_pct: run.volatility,
      sharpe: round(annualizedSharpe(returns, { rfPerPeriod })),
      max_drawdown_pct: run.max_drawdown,
      turnover_pct: run.methodology?.risk_metrics?.turnover_pct ?? null,
      rebalance_count: run.methodology?.risk_metrics?.rebalance_count ?? 0,
    },
  };
}

function validateGrid(rebalance, costsBps) {
  if (!Array.isArray(rebalance) || !rebalance.length || rebalance.some((r) => !SWEEP_REBALANCE.includes(r))) {
    throw Object.assign(new Error(`rebalance : sous-ensemble non vide de ${SWEEP_REBALANCE.join(', ')}.`), { statusCode: 400 });
  }
  if (!Array.isArray(costsBps) || !costsBps.length || costsBps.length > MAX_COSTS || costsBps.some((c) => !Number.isFinite(c) || c < 0 || c > 200)) {
    throw Object.assign(new Error(`costs_bps : 1 à ${MAX_COSTS} coûts entre 0 et 200 points de base.`), { statusCode: 400 });
  }
  return { rebalance: [...new Set(rebalance)], costsBps: [...new Set(costsBps)].sort((x, y) => x - y) };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Array<{ticker: string, weight: number}>} allocations
 * @param {{now?: Date, years?: number, timezone?: string, rebalance?: string[], costsBps?: number[], riskFreeRatePct?: number|null, bootstrapSamples?: number}} [options]
 */
export function runBacktestSweep(db, allocations, {
  now = new Date(),
  years = 3,
  timezone = 'Europe/Paris',
  rebalance = SWEEP_REBALANCE,
  costsBps = SWEEP_DEFAULT_COSTS_BPS,
  riskFreeRatePct = null,
  bootstrapSamples = 1000,
} = {}) {
  const grid = validateGrid(rebalance, costsBps);
  const rfPerPeriod = Number.isFinite(riskFreeRatePct) ? (1 + riskFreeRatePct / 100) ** (1 / ANNUALIZATION) - 1 : 0;
  const common = { now, years, timezone, riskFreeRatePct, reinvestDividends: false };
  const equalWeights = allocations.map((a) => ({ ticker: a.ticker, weight: 1 / allocations.length }));
  const seed = hashSeed(`${allocations.map((a) => `${a.ticker}:${a.weight}`).join('|')}|${years}`);
  const samples = clamp(Math.round(bootstrapSamples), 200, 5000);

  const configs = [];
  const baselines = {};
  let reference = null;
  for (const cost of grid.costsBps) {
    const buyHold = historicalBacktest(db, allocations, { ...common, rebalance: 'none', transactionCostBps: cost });
    if (buyHold.methodology.status !== 'calculated' || buyHold.curve.length < 41) {
      return {
        version: SWEEP_VERSION, status: buyHold.methodology.status === 'calculated' ? 'insufficient_data' : buyHold.methodology.status,
        observations: buyHold.observations, configs: [], baselines: {}, verdict: null,
        note: 'Historique attesté commun insuffisant (au moins 40 rendements requis) : aucun balayage.',
      };
    }
    reference ??= buyHold;
    const oneOverN = historicalBacktest(db, equalWeights, { ...common, rebalance: 'monthly', transactionCostBps: cost });
    const bh = summarize(buyHold, { rfPerPeriod });
    const ew = summarize(oneOverN, { rfPerPeriod });
    baselines[cost] = { buy_and_hold: bh, equal_weight_monthly: ew };
    for (const frequency of grid.rebalance) {
      const run = frequency === 'none' ? buyHold : historicalBacktest(db, allocations, { ...common, rebalance: frequency, transactionCostBps: cost });
      const s = frequency === 'none' ? bh : summarize(run, { rfPerPeriod });
      configs.push({
        id: `${frequency}@${cost}bp`, rebalance: frequency, cost_bps: cost, metrics: s.metrics, returns: s.returns,
        vs_buy_and_hold: frequency === 'none' ? null : pairedSharpeDifference(s.returns, bh.returns, { samples, seed, rfPerPeriod }),
        vs_equal_weight: pairedSharpeDifference(s.returns, ew.returns, { samples, seed: seed + 1, rfPerPeriod }),
      });
    }
  }

  // Tests multiples : la meilleure configuration est jugée contre le maximum attendu sous l'hypothèse nulle.
  const best = configs.reduce((top, c) => ((c.metrics.sharpe ?? -Infinity) > (top?.metrics.sharpe ?? -Infinity) ? c : top), null);
  const deflated = best ? deflatedSharpeRatio(best.returns, { trials: configs.length }) : null;
  let pbo = null;
  if (configs.length >= 2) {
    const n = configs[0].returns.length;
    const partitions = n >= 160 ? 8 : 4; // CSCV : nombre pair entre 4 et 10
    try { pbo = probabilityOfBacktestOverfitting(configs.map((c) => c.returns), { partitions }); } catch { pbo = null; }
  }
  const beatsBuyHold = configs.filter((c) => c.vs_buy_and_hold?.distinguishable && c.vs_buy_and_hold.difference > 0);
  const beatsOneOverN = configs.filter((c) => c.vs_equal_weight?.distinguishable && c.vs_equal_weight.difference > 0);
  const deflatedOk = Number.isFinite(deflated?.probability) && deflated.probability >= 0.95;
  const verdict = {
    beats_buy_and_hold: beatsBuyHold.length > 0 && deflatedOk,
    beats_equal_weight: beatsOneOverN.length > 0 && deflatedOk,
    configs_tested: configs.length,
    best_config: best ? best.id : null,
    deflated_sharpe_probability: round(deflated?.probability ?? null),
    pbo: pbo && Number.isFinite(pbo.pbo) ? round(pbo.pbo) : null,
    summary: beatsBuyHold.length && deflatedOk
      ? 'Au moins une configuration bat le buy-and-hold de façon distinguable, après correction des tests multiples.'
      : beatsBuyHold.length
        ? 'Un écart apparaît, mais il ne résiste pas à la correction des tests multiples (Sharpe déflaté < 95 %).'
        : 'Aucune configuration ne se distingue du buy-and-hold : les écarts de Sharpe sont compatibles avec le bruit.',
    summary_equal_weight: beatsOneOverN.length && deflatedOk
      ? 'Au moins une configuration bat la règle 1/N de façon distinguable, après correction des tests multiples.'
      : 'Aucune configuration ne bat la règle 1/N de façon distinguable.',
  };

  return {
    version: SWEEP_VERSION,
    status: 'calculated',
    period: reference.period,
    start_date: reference.start_date,
    end_date: reference.end_date,
    observations: reference.observations,
    grid: { rebalance: grid.rebalance, costs_bps: grid.costsBps },
    bootstrap: { method: 'paired_moving_block', samples, confidence: 0.95 },
    configs: configs.map(({ returns: _returns, ...rest }) => rest),
    baselines: Object.fromEntries(Object.entries(baselines).map(([cost, b]) => [cost, {
      buy_and_hold: b.buy_and_hold.metrics, equal_weight_monthly: b.equal_weight_monthly.metrics,
    }])),
    verdict,
    limitations: [
      'Allocation actuelle appliquée rétrospectivement : biais d’anticipation et de sélection.',
      'Clôtures brutes, sans dividendes, impôts ni change ; coûts forfaitaires sans spread ni impact de marché.',
      'Les rendements journaliers d’une même date sont corrélés entre configurations : le bootstrap apparié en tient compte, pas l’hypothèse d’indépendance.',
    ],
  };
}
