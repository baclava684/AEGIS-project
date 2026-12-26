/** Orchestration du calcul : contexte partagé (régime, univers), modules, contrôle de risque, décision. Lecture seule. */
import { officialReleases } from '../../ingestion/amf.js';
import { detectRegime } from './regime.js';
import { runModule } from './contract.js';
import { createDefaultRegistry } from './modules.js';
import { DECISION_POLICY, decide } from './decision.js';
import { isUntrustedSource } from '../marketQuotes.js';
import { sharesSince } from '../stockSplits.js';
import { evaluateOrder } from '../../risk/engine.js';
import { currentPolicy } from '../../risk/policy.js';
import { annualVolatilityPct, loadBars, marketFacts, returnsOf } from '../../risk/marketFacts.js';
import { committedTickers, lastFinalDate, openPortfolio, portfolioView } from '../../paper/engine.js';
import { LATEST_PERIOD_FIRST } from '../yearBefore.js';

const MIN_UNIVERSE = 20;

/** Rangs transversaux causaux (momentum 12-1 et faible volatilité) sur les titres cotés récemment. */
export function crossSection(db, asOf) {
  const minDate = new Date(Date.parse(`${asOf}T00:00:00Z`) - 14 * 86_400_000).toISOString().slice(0, 10);
  const rows = [];
  for (const { ticker } of db.prepare('SELECT ticker FROM companies').all()) {
    const bars = loadBars(db, ticker, { asOf, limit: 253 });
    if (bars.length < 253 || bars.at(-1).date < minDate || isUntrustedSource(bars.at(-1).source)) continue;
    const vol = annualVolatilityPct(returnsOf(bars.slice(-61)));
    if (!(vol > 0)) continue;
    rows.push({ ticker, momentum_value: bars.at(-22).close / bars[0].close - 1, vol });
  }
  if (rows.length < MIN_UNIVERSE) return null;
  const rank = (key, sign) => new Map([...rows].sort((a, b) => sign * (a[key] - b[key]) || a.ticker.localeCompare(b.ticker)).map((r, i) => [r.ticker, i / (rows.length - 1)]));
  const mom = rank('momentum_value', 1); const low = rank('vol', -1);
  return { size: rows.length, ranks: new Map(rows.map((r) => [r.ticker, { momentum: mom.get(r.ticker), momentum_value: r.momentum_value, low_volatility: low.get(r.ticker) }])) };
}

function macroAt(db, asOf) {
  const out = new Map();
  const get = db.prepare('SELECT series_id, provider, unit, period_date, value FROM macro_observations WHERE series_id = ? AND period_date <= ? ORDER BY period_date DESC LIMIT 7');
  for (const id of ['ecb_yc_10y', 'ecb_yc_2y', 'ecb_dfr', 'eurostat_hicp_ea', 'oecd_cli_g7']) {
    const rows = get.all(id, asOf);
    if (rows.length) out.set(id, { ...rows[0], previous: rows[6]?.value ?? null });
  }
  return out;
}

const eligible = (rows) => rows.filter((r) => !isUntrustedSource(r.source));

/** The forecast in the shares of today, like the price it is compared with. The published forecast is not rewritten. */
function inSharesOfToday(db, ticker, forecast) {
  const shares = forecast ? sharesSince(db, { ...forecast, ticker }) : 1;
  return shares === 1 ? forecast : { ...forecast, p10: forecast.p10 / shares, p50: forecast.p50 / shares, p90: forecast.p90 / shares, split_ratio: shares };
}

export function defaultTickers(db) {
  return db.prepare(`SELECT ticker FROM companies WHERE watchlist = 1 UNION
    SELECT p.ticker FROM paper_positions p JOIN paper_portfolios f ON f.id = p.portfolio_id WHERE f.archived_at IS NULL ORDER BY 1`).all().map((r) => r.ticker);
}

export function computeIntelligence(db, { tickers = null, now = new Date(), registry = createDefaultRegistry() } = {}) {
  const asOf = lastFinalDate(now);
  const regime = detectRegime(db, asOf);
  const cross = crossSection(db, asOf);
  const macro = macroAt(db, asOf);
  const { policy: riskPolicy, version } = currentPolicy(db);
  const pf = openPortfolio(db);
  const view = pf ? portfolioView(db, pf, { now }) : null;
  const held = (view?.positions || []).map((p) => ({ ticker: p.ticker, returns: returnsOf(loadBars(db, p.ticker, { asOf })) }));
  const validation = db.prepare('SELECT id, created, n, brier_skill_score, coverage_p10_p90 FROM model_validation_runs ORDER BY created DESC LIMIT 1').get() || null;
  const marketReturns = regime.index.map((p) => ({ date: p.date, value: p.ret }));
  const weights = Object.fromEntries(registry.list().filter((m) => m.role === 'directional').map((m) => [m.id, m.weight]));
  const monthAgo = new Date(Date.parse(`${asOf}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);

  const decisions = (tickers || defaultTickers(db)).map((ticker) => {
    const bars = loadBars(db, ticker, { asOf, limit: 760 }).filter((b) => !isUntrustedSource(b.source));
    const forecasts = eligible(db.prepare("SELECT id, issued_at, target_date, horizon, reference_price, p10, p50, p90, source FROM forecasts WHERE ticker = ? AND status = 'open' AND target_date > ? ORDER BY issued_at DESC LIMIT 5").all(ticker, asOf));
    const ctx = {
      ticker, asOf, currency: db.prepare('SELECT currency FROM companies WHERE ticker = ?').get(ticker)?.currency ?? null, bars, returns: returnsOf(bars), regime, crossSection: cross, macro, marketReturns, validation, policy: DECISION_POLICY,
      held: held.filter((h) => h.ticker !== ticker), forecast: forecasts[0] || null,
      earnings: eligible(db.prepare(`SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? ${LATEST_PERIOD_FIRST} LIMIT 12`).all(ticker, asOf)), // enough to hold the same period of the year before
      news: eligible(db.prepare('SELECT date, title, source, sentiment, impact, regulation FROM news WHERE date >= ? AND substr(date, 1, 10) <= ? AND EXISTS (SELECT 1 FROM json_each(news.tickers_json) j WHERE j.value = ?) ORDER BY date DESC LIMIT 60').all(monthAgo, asOf, ticker)),
      releases: officialReleases(db, ticker, { from: monthAgo, to: asOf }),
    };
    const modules = registry.list().map((m) => runModule(m, ctx));
    const facts = marketFacts(db, ticker, { now, heldTickers: view ? committedTickers(view) : [] });
    let risk = null;
    if (view) {
      // Contrôle à la taille maximale autorisée par ordre : si elle passe, une taille inférieure passe aussi.
      const quantity = facts.price > 0 ? Math.floor(view.equity * riskPolicy.max_order_pct / 100 / facts.price) : 0;
      const verdict = quantity > 0 ? evaluateOrder({ policy: riskPolicy, portfolio: view, order: { ticker, side: 'buy', quantity }, market: facts }) : { breaches: [{ rule: 'order_size', observed: null, limit: riskPolicy.max_order_pct }] };
      risk = { protection: view.protection, policy_version: version, breaches: verdict.breaches };
    }
    return decide({ ticker, asOf, modules, weights, forecast: inSharesOfToday(db, ticker, ctx.forecast), facts, risk, costs: { feeBps: riskPolicy.fee_bps, slippageBps: riskPolicy.slippage_bps, taxBps: facts.purchase_tax_bps }, regimeUncertainty: regime.uncertainty });
  });
  return { as_of: asOf, regime, decisions, cross_section: cross ? { size: cross.size } : null };
}
