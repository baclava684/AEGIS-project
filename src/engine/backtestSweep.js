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
 * - plusieurs configurations testées = tests multiples (ADR-048) : chaque écart est comparé au PLUS GRAND écart que le
 *   hasard donnerait sur toutes les configurations, avec les mêmes tirages (White 2000, Romano & Wolf 2005) ;
 * - pour information : ratio de Sharpe déflaté (Bailey & López de Prado) de la meilleure configuration, qui dit si elle
 *   fait mieux que ZÉRO et non mieux qu'une règle simple, et probabilité de surapprentissage du backtest (PBO, CSCV).
 *
 * Verdict prudent : une configuration « bat » une règle simple seulement si cette probabilité corrigée est d'au plus
 * 2,5 % (un côté d'un intervalle à 95 %). Rétrospectif : allocation actuelle appliquée au passé (biais de sélection),
 * clôtures brutes sans dividendes.
 */
import { PURCHASE_TAX_LIMIT, historicalBacktest } from './backtest.js';
import { annualizedSharpe, clamp, hashSeed, mulberry32, periodicRate, standardDeviation } from './statistics.js';
import { deflatedSharpeRatio, probabilityOfBacktestOverfitting } from './research/statistics.js';

export const SWEEP_VERSION = 'aegis-backtest-sweep-2.2.0';
export const SWEEP_REBALANCE = Object.freeze(['none', 'monthly', 'quarterly', 'annually']);
export const SWEEP_DEFAULT_COSTS_BPS = Object.freeze([0, 10, 25]);
const MAX_COSTS = 5;
/** One side of a 95 % interval. */
const BEATS_LEVEL = 0.025;

const round = (value, digits = 4) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

function returnsFromCurve(curve) {
  const out = [];
  for (let i = 1; i < curve.length; i += 1) out.push(curve[i] / curve[i - 1] - 1);
  return out;
}

export { annualizedSharpe };

/** Écart observé et écarts tirés, dans l'ordre des tirages : avec la même graine et la même longueur, le tirage n° i prend les mêmes jours. */
function sharpeGapDraws(a, b, { samples = 1000, seed = 20261221, rfPerPeriod = 0, blockLength = null } = {}) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) throw new RangeError('Return series are not aligned.');
  const gap = (x, y) => {
    const [sx, sy] = [annualizedSharpe(x, { rfPerPeriod }), annualizedSharpe(y, { rfPerPeriod })];
    return sx === null || sy === null ? null : sx - sy;
  };
  const observed = gap(a, b);
  if (observed === null) return { observed, draws: [], block: null };
  const n = a.length;
  const block = blockLength ?? clamp(Math.round(Math.sqrt(n)), 2, 60);
  const random = mulberry32(seed);
  const draws = [];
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
    draws.push(gap(ra, rb));
  }
  return { observed, draws, block };
}

function describeGap({ observed, draws, block }) {
  if (observed === null) return { difference: null, ci95: null, distinguishable: false, reason: 'insufficient_or_constant_returns' };
  const diffs = draws.filter((value) => value !== null).sort((x, y) => x - y);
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

/**
 * Écart de Sharpe apparié (a − b) par bootstrap par blocs mobiles : les mêmes indices de blocs sont tirés pour
 * les deux séries, ce qui conserve leur corrélation (elles partagent les mêmes titres et les mêmes jours).
 */
export const pairedSharpeDifference = (a, b, options) => describeGap(sharpeGapDraws(a, b, options));

/**
 * For each gap, the probability that chance alone gives one as large somewhere among all the configurations tried. In each draw, the largest deviation from what was
 * observed is kept, in units of its own spread: this is how large the best of N looks when none is really better. A gap that never varies (same returns) has none.
 * @param {Array<{ observed: number | null, draws: Array<number | null> }>} gaps made with the same seed
 * @returns {Array<number | null>}
 */
export function adjustedForTrials(gaps) {
  const spreads = gaps.map(({ observed, draws }) => (observed === null || draws.includes(null) ? 0 : standardDeviation(draws, { sample: true })));
  const usable = gaps.map((gap, k) => ({ ...gap, spread: spreads[k] })).filter(({ spread }) => spread > 1e-9);
  if (!usable.length) return gaps.map(() => null);
  const largest = usable[0].draws.map((_, i) => Math.max(...usable.map(({ observed, draws, spread }) => (draws[i] - observed) / spread)));
  return gaps.map(({ observed }, k) => (spreads[k] > 1e-9
    ? (1 + largest.filter((value) => value >= observed / spreads[k]).length) / (1 + largest.length) : null));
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
    throw Object.assign(new Error(`rebalance: non-empty subset of ${SWEEP_REBALANCE.join(', ')}.`), { statusCode: 400 });
  }
  if (!Array.isArray(costsBps) || !costsBps.length || costsBps.length > MAX_COSTS || costsBps.some((c) => !Number.isFinite(c) || c < 0 || c > 200)) {
    throw Object.assign(new Error(`costs_bps: 1 to ${MAX_COSTS} costs between 0 and 200 basis points.`), { statusCode: 400 });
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
  const rate = Number.isFinite(riskFreeRatePct) ? riskFreeRatePct : 0; // comparaison de configurations : le taux utilisé est renvoyé et affiché
  const rfPerPeriod = periodicRate(rate);
  const common = { now, years, timezone, riskFreeRatePct, reinvestDividends: false, purchaseTaxes: true };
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
        note: 'Insufficient common attested history (at least 40 returns required): no sweep.',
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
        vs_buy_and_hold: frequency === 'none' ? null : sharpeGapDraws(s.returns, bh.returns, { samples, seed, rfPerPeriod }),
        vs_equal_weight: sharpeGapDraws(s.returns, ew.returns, { samples, seed: seed + 1, rfPerPeriod }),
      });
    }
  }

  // Tests multiples : chaque écart est jugé contre le plus grand que donnerait le hasard sur l'ensemble des configurations.
  for (const rule of ['vs_buy_and_hold', 'vs_equal_weight']) {
    const compared = configs.filter((c) => c[rule]);
    const adjusted = adjustedForTrials(compared.map((c) => c[rule]));
    compared.forEach((c, k) => { c[rule] = { ...describeGap(c[rule]), p_adjusted: round(adjusted[k]) }; });
  }
  const best = configs.reduce((top, c) => ((c.metrics.sharpe ?? -Infinity) > (top?.metrics.sharpe ?? -Infinity) ? c : top), null);
  const deflated = best ? deflatedSharpeRatio(best.returns.map((value) => value - rfPerPeriod), { trials: configs.length }) : null;
  let pbo = null;
  if (configs.length >= 2) {
    const n = configs[0].returns.length;
    const partitions = n >= 160 ? 8 : 4; // CSCV : nombre pair entre 4 et 10
    try { pbo = probabilityOfBacktestOverfitting(configs.map((c) => c.returns), { partitions }); } catch { pbo = null; }
  }
  const smallest = (rule) => {
    const found = configs.map((c) => c[rule]?.p_adjusted ?? null).filter((p) => p !== null);
    return found.length ? Math.min(...found) : null;
  };
  const [pBuyHold, pEqualWeight] = [smallest('vs_buy_and_hold'), smallest('vs_equal_weight')];
  const beats = (p) => p !== null && p <= BEATS_LEVEL;
  const gapSeen = configs.some((c) => c.vs_buy_and_hold?.distinguishable && c.vs_buy_and_hold.difference > 0);
  const verdict = {
    beats_buy_and_hold: beats(pBuyHold),
    beats_equal_weight: beats(pEqualWeight),
    p_buy_and_hold: pBuyHold,
    p_equal_weight: pEqualWeight,
    configs_tested: configs.length,
    best_config: best ? best.id : null,
    deflated_sharpe_probability: round(deflated?.probability ?? null),
    pbo: pbo && Number.isFinite(pbo.pbo) ? round(pbo.pbo) : null,
    summary: beats(pBuyHold)
      ? 'At least one configuration beats buy-and-hold distinguishably, after multiple-testing correction.'
      : gapSeen
        ? 'A gap appears, but it does not survive multiple-testing correction: chance gives one as large among that many configurations.'
        : 'No configuration stands out from buy-and-hold: the Sharpe differences are compatible with noise.',
    summary_equal_weight: beats(pEqualWeight)
      ? 'At least one configuration beats the 1/N rule distinguishably, after multiple-testing correction.'
      : 'No configuration beats the 1/N rule distinguishably.',
  };

  return {
    version: SWEEP_VERSION,
    status: 'calculated',
    period: reference.period,
    start_date: reference.start_date,
    end_date: reference.end_date,
    observations: reference.observations,
    grid: { rebalance: grid.rebalance, costs_bps: grid.costsBps },
    risk_free_rate_pct: rate,
    bootstrap: { method: 'paired_moving_block', samples, confidence: 0.95 },
    configs: configs.map(({ returns: _returns, ...rest }) => rest),
    baselines: Object.fromEntries(Object.entries(baselines).map(([cost, b]) => [cost, {
      buy_and_hold: b.buy_and_hold.metrics, equal_weight_monthly: b.equal_weight_monthly.metrics,
    }])),
    verdict,
    limitations: [
      'Current allocation applied retrospectively: look-ahead and selection bias.',
      'Raw closes, excluding dividends and FX; flat costs and taxes on purchases, with no spread or market impact.',
      PURCHASE_TAX_LIMIT,
      'Daily returns on the same date are correlated across configurations: the paired bootstrap accounts for this, not the independence assumption.',
    ],
  };
}
