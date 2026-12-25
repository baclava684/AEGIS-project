/**
 * Content of the demo beyond the raw seed: price history, simulated portfolio, decisions, regimes and models.
 *
 * Nothing is typed in by hand. The engines refuse demo prices on purpose, so they run here in a temporary in-memory
 * database where the fictitious market carries a neutral label. Their results are then copied into the demo database
 * and labelled `seed:`, so that no research, calibration or real portfolio can ever pick them up.
 *
 * One exception, shown as such in the interface: the model registry holds the measured results of the published
 * validation study (`demoStudy.json`), which come from real prices.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { migrateUp } from './migrator.js';
import { inTransaction } from './transaction.js';
import { DEMO_PORTFOLIO_ID } from './demoData.js';
import { DEMO_END, demoMarket } from './demoMarket.js';
import { SEED_COMPANIES } from './seed.js';
import { historicalBacktest } from '../engine/backtest.js';
import { buildMarketFeatures, projectForecastDistribution } from '../engine/forecasting.js';
import { computeIntelligence } from '../engine/intelligence/engine.js';
import { persistIntelligence } from '../engine/intelligence/service.js';
import { createPortfolio, openPortfolio, portfolioView, processPortfolio, submitOrder } from '../paper/engine.js';

const SOURCE = 'seed:aegis-demo-2026';
const NEUTRAL = 'aegis-fictitious-market';
const START = '2026-03-30';
const CAPITAL = 100_000;
/** Evening of a session: its bar is final, and an order decided then can only fill at the next one. */
const evening = (date) => new Date(`${date}T20:00:00Z`);

/**
 * Orders of a fictitious operator. `weight` is a share of the portfolio in percent; `limit` and `stop` are relative to
 * the last close. Three of them are too large on purpose: the risk engine must be seen refusing.
 */
const ORDERS = [
  ['2026-03-30', 'AIR.PA', 'buy', { weight: 4.8 }], ['2026-03-30', 'SU.PA', 'buy', { weight: 4.8 }], ['2026-03-30', 'SAN.PA', 'buy', { weight: 4.8 }],
  ['2026-03-31', 'MC.PA', 'buy', { weight: 12 }],
  ['2026-04-08', 'TTE.PA', 'buy', { weight: 4.8 }], ['2026-04-08', 'OR.PA', 'buy', { weight: 4.6 }],
  ['2026-04-22', 'SAF.PA', 'buy', { weight: 4.8 }], ['2026-04-22', 'ASML.AS', 'buy', { weight: 4.5, limit: 0.93 }],
  ['2026-05-12', 'SAN.PA', 'buy', { weight: 4.5 }], ['2026-05-12', 'SU.PA', 'buy', { weight: 4.5 }],
  ['2026-06-10', 'MC.PA', 'buy', { weight: 4.6 }], ['2026-06-11', 'AIR.PA', 'buy', { weight: 4.5 }],
  ['2026-06-24', 'SU.PA', 'buy', { weight: 4.8 }],
  ['2026-07-15', 'TTE.PA', 'buy', { weight: 4.5 }], ['2026-07-15', 'OR.PA', 'sell', { share: 1, stop: 0.95 }],
  ['2026-09-10', 'AIR.PA', 'sell', { share: 0.5 }],
  ['2026-10-06', 'ASML.AS', 'buy', { weight: 4.8 }], ['2026-10-06', 'SAF.PA', 'buy', { weight: 9 }],
  ['2026-11-05', 'SAF.PA', 'buy', { weight: 4.5 }],
  ['2026-11-26', 'TTE.PA', 'sell', { share: 0.4, limit: 1.06 }],
];
/** Evenings on which decisions and market regime are computed; the first one precedes the quarterly results. */
const DECISION_DATES = ['2026-10-09', '2026-11-13', DEMO_END];

const study = () => JSON.parse(fs.readFileSync(new URL('./demoStudy.json', import.meta.url), 'utf8'));

/** Copies rows between two databases that share the same schema. */
function copy(from, to, table, { where = '', params = [], map = (row) => row } = {}) {
  const rows = from.prepare(`SELECT * FROM ${table} ${where}`).all(...params).map(map);
  if (!rows.length) return 0;
  const columns = Object.keys(rows[0]);
  const insert = to.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
  for (const row of rows) insert.run(...columns.map((c) => row[c]));
  return rows.length;
}

function writeQuotes(db, market, source, { attested }) {
  const insert = db.prepare(`INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated, close_verified_at, close_verification)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`);
  for (const [ticker, bars] of market) for (const b of bars) {
    const at = `${b.date}T19:30:00Z`;
    insert.run(`q_${ticker}_${b.date}`, ticker, b.date, b.open, b.high, b.low, b.close, b.volume, b.close, source, at, at, attested ? at : null, attested ? 'fictitious market' : null);
  }
}

/** Opens a three-month forecast per company with the production model, as the scheduler would have done. */
function issueForecasts(db, market, date) {
  const now = evening(date);
  const target = new Date(Date.parse(`${date}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
  const insert = db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json,
    invalidation_json, epistemic_json, sources_json, status, source, schema_version, created, updated) VALUES (?, ?, ?, '3M', ?, ?, ?, ?, ?, ?, ?, '{}', '[]', '[]', '{}', '[]', 'open', ?, 1, ?, ?)`);
  for (const [ticker, bars] of market) {
    const quotes = bars.filter((b) => b.date <= date).map((b) => ({ ...b, source: NEUTRAL, close_verified_at: `${b.date}T19:30:00Z`, close_verification: 'fictitious market' }));
    const features = buildMarketFeatures(quotes, { now, ticker });
    const p = projectForecastDistribution(features, { horizonDays: 90, signalCoverage: 0.5, now });
    insert.run(`fc_demo_${ticker}_${date}`, ticker, now.toISOString(), target, features.last_close, p.p10, p.p50, p.p90, p.expected_return_pct, p.confidence, NEUTRAL, now.toISOString(), now.toISOString());
  }
}

function placeOrder(db, [date, ticker, side, plan], index) {
  const now = evening(date);
  processPortfolio(db, { now });
  const view = portfolioView(db, openPortfolio(db), { now });
  const price = db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(ticker, date).close;
  const held = view.positions.find((p) => p.ticker === ticker)?.quantity ?? 0;
  const quantity = side === 'buy' ? Math.floor(view.equity * plan.weight / 100 / price) : Math.floor(held * plan.share);
  if (quantity < 1) return;
  const relative = plan.limit ?? plan.stop;
  submitOrder(db, {
    ticker, side, quantity, client_order_id: `demo-${String(index + 1).padStart(2, '0')}`, type: plan.limit ? 'limit' : plan.stop ? 'stop' : 'market',
    ...(relative ? { [plan.limit ? 'limit_price' : 'stop_price']: Number((price * relative).toFixed(2)), time_in_force: 'gtc' } : {}),
  }, { actor: 'demo-operator', now });
}

/** Runs the real engines on the fictitious market, in memory. */
function simulate(seeded, market, published) {
  const db = new DatabaseSync(':memory:');
  migrateUp(db);
  // `seed:` would be refused by the engines; the label is restored when the results leave this database.
  const neutral = (row) => ({ ...row, source: NEUTRAL });
  for (const table of ['companies', 'earnings', 'dividends', 'news']) copy(seeded, db, table, { map: neutral });
  copy(seeded, db, 'layer_weights');
  inTransaction(db, () => {
    writeQuotes(db, market, NEUTRAL, { attested: true });
    db.prepare(`INSERT INTO model_validation_runs (${Object.keys(published.validation_run).join(', ')}) VALUES (${Object.keys(published.validation_run).map(() => '?').join(', ')})`).run(...Object.values(published.validation_run));
  });

  createPortfolio(db, { name: 'Demo portfolio', initialCash: CAPITAL, now: evening(START) });
  const steps = [...ORDERS.map((order, i) => ({ date: order[0], run: () => placeOrder(db, order, i) })),
    ...DECISION_DATES.map((date) => ({ date, run: () => {
      processPortfolio(db, { now: evening(date) });
      issueForecasts(db, market, date);
      persistIntelligence(db, computeIntelligence(db, { now: evening(date) }), { now: evening(date) });
    } }))].sort((a, b) => a.date.localeCompare(b.date));
  for (const step of steps) step.run();
  processPortfolio(db, { now: evening(DEMO_END) });
  return db;
}

/** Demo strategies: the seed gave invented results; they are recomputed on the fictitious market. */
function backtestStrategies(scratch, db) {
  const now = new Date(Date.parse(evening(DEMO_END)) + 86_400_000);
  const rate = db.prepare("SELECT value FROM macro_signals WHERE id = 'macro_bce_taux'").get().value;
  const insert = db.prepare(`INSERT INTO strategy_backtests (id, strategy_slug, period, start_date, end_date, observations, total_return, cagr, volatility, sharpe, max_drawdown, dividend_yield, vs_benchmark,
    benchmark_name, holdings_json, curve_json, methodology_json, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const s of db.prepare('SELECT slug, allocations_json FROM strategies').all()) {
    const run = historicalBacktest(scratch, JSON.parse(s.allocations_json), { now, years: 3, reinvestDividends: false, riskFreeRatePct: rate, rebalance: 'quarterly', transactionCostBps: 10, purchaseTaxes: true });
    const methodology = relabel(JSON.stringify({ ...run.methodology, demo_data: true, limitations: [...run.methodology.limitations, 'Demo prices are fictitious: the results do not describe the real market.'] }));
    insert.run(`backtest_demo_${s.slug}`, s.slug, run.period, run.start_date, run.end_date, run.observations, run.total_return, run.cagr, run.volatility, run.sharpe, run.max_drawdown, run.dividend_yield,
      run.vs_benchmark, run.benchmark_name, s.allocations_json, JSON.stringify(run.curve), methodology, SOURCE, now.toISOString(), now.toISOString());
  }
  // A strategy that no study has validated is a proposal, never an active one.
  db.prepare("UPDATE strategies SET status = 'proposée' WHERE source LIKE 'seed:%'").run();
}

const relabel = (text) => text.replaceAll(NEUTRAL, SOURCE);

function publishModels(db, published) {
  const run = published.validation_run;
  db.prepare(`INSERT INTO model_validation_runs (${Object.keys(run).join(', ')}) VALUES (${Object.keys(run).map(() => '?').join(', ')})`).run(...Object.values(run));
  const insert = db.prepare(`INSERT INTO model_registry (id, name, version, kind, status, training_start, training_end, data_sources_json, parameters_json, validation_json, gate_json, limitations_json, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const m of published.models) {
    const validation = { ...m.validation, ...(m.kind === 'strategy' ? published.shared : {}), published_report: published.report };
    insert.run(m.id, m.name, m.version, m.kind, m.status, m.training_start, m.training_end, JSON.stringify(m.data_sources), JSON.stringify(m.parameters), JSON.stringify(validation), JSON.stringify(m.gate), JSON.stringify(m.limitations), m.updated, m.updated);
  }
}

/** Fills a database that `seedDatabase` has just initialized. */
export function seedDemoShowcase(db) {
  const market = demoMarket(SEED_COMPANIES);
  const published = study();
  const scratch = simulate(db, market, published);
  try {
    const owned = (row) => ({ ...row, ...('portfolio_id' in row ? { portfolio_id: DEMO_PORTFOLIO_ID } : {}) });
    inTransaction(db, () => {
      db.prepare("DELETE FROM quotes_daily WHERE source LIKE 'seed:%'").run();
      writeQuotes(db, market, SOURCE, { attested: false });
      copy(scratch, db, 'market_regimes');
      copy(scratch, db, 'decision_records', { map: (r) => ({ ...r, record_json: relabel(r.record_json) }) });
      copy(scratch, db, 'paper_portfolios', { map: (r) => ({ ...r, id: DEMO_PORTFOLIO_ID }) });
      for (const table of ['paper_orders', 'paper_order_events', 'paper_fills', 'paper_positions', 'paper_dividends', 'paper_equity', 'risk_events']) {
        copy(scratch, db, table, { map: (r) => ({ ...owned(r), ...('bar_source' in r ? { bar_source: SOURCE } : {}) }) });
      }
      backtestStrategies(scratch, db);
      publishModels(db, published);
    });
  } finally { scratch.close(); }
}
