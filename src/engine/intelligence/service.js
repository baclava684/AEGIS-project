/** Façade : lance le calcul hors du fil HTTP, enregistre décisions et régime, sert les lectures. */
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { runTask } from './tasks.js';
import { recordStudy, syncRegistry } from '../modelRegistry.js';
import { inTransaction } from '../../db/transaction.js';

const parse = (raw, fallback) => { try { return JSON.parse(raw); } catch { return fallback; } };

function runWorker(dbPath, task, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: { dbPath, task, args } });
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); worker.terminate(); fn(value); };
    const timer = setTimeout(() => finish(reject, Object.assign(new Error('Computation too long: stopped without saving a result.'), { code: 'INTELLIGENCE_TIMEOUT', statusCode: 503 })), timeoutMs);
    worker.once('message', (value) => finish(resolve, value));
    worker.once('error', (err) => finish(reject, err));
    worker.once('exit', (code) => finish(reject, new Error(`Worker thread stopped (${code}).`)));
  });
}

/** The latest first. A decision found again after another one of the same day counts from that moment: a portfolio opened then archived left its restriction on the page. */
const LATEST_FIRST = (row) => `${row}.as_of DESC, COALESCE(${row}.confirmed_at, ${row}.created) DESC, ${row}.rowid DESC`;

export function persistIntelligence(db, result, { now = new Date() } = {}) {
  const at = now.toISOString();
  const { index, basket, ...regime } = result.regime;
  return inTransaction(db, () => {
    db.prepare(`INSERT INTO market_regimes (as_of, engine_version, regime, volatility_state, liquidity_state, uncertainty, details_json, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(as_of) DO UPDATE SET engine_version = excluded.engine_version, regime = excluded.regime, volatility_state = excluded.volatility_state,
        liquidity_state = excluded.liquidity_state, uncertainty = excluded.uncertainty, details_json = excluded.details_json, created = excluded.created`)
      .run(regime.as_of, regime.engine_version, regime.regime, regime.volatility_state, regime.liquidity_state, regime.uncertainty,
        JSON.stringify({ metrics: regime.metrics, votes: regime.votes, basket, index: index.slice(-504).map((p) => [p.date, Number(p.level.toFixed(3))]) }), at);
    let inserted = 0;
    const foundAgain = db.prepare(`UPDATE decision_records SET confirmed_at = ? WHERE ticker = ? AND as_of = ? AND input_hash = ?
      AND rowid <> (SELECT x.rowid FROM decision_records x WHERE x.ticker = decision_records.ticker AND x.as_of = decision_records.as_of ORDER BY ${LATEST_FIRST('x')} LIMIT 1)`);
    for (const d of result.decisions) {
      const added = Number(db.prepare(`INSERT INTO decision_records (id, ticker, as_of, engine_version, state, score, confidence, uncertainty, net_edge_pct, input_hash, record_json, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(ticker, as_of, input_hash) DO NOTHING`)
        .run(`dec_${crypto.randomBytes(9).toString('hex')}`, d.ticker, d.as_of, d.engine_version, d.state, d.score, d.confidence, d.uncertainty, d.net_edge_pct, d.input_hash, JSON.stringify(d), at).changes);
      if (added) inserted += added; else foundAgain.run(at, d.ticker, d.as_of, d.input_hash);
    }
    return { as_of: result.as_of, regime: regime.regime, decisions: result.decisions.length, new_records: inserted };
  });
}

export class IntelligenceService {
  #running = new Map();

  constructor({ db, dbPath, timeoutMs = 120_000 }) { this.db = db; this.dbPath = dbPath; this.timeoutMs = timeoutMs; }

  get running() { return [...this.#running.keys()]; }

  /** Un seul calcul par tâche à la fois : une demande concurrente attend le même résultat. */
  #once(task, args, persist) {
    if (this.#running.has(task)) return this.#running.get(task);
    const work = (async () => persist(this.dbPath === ':memory:' ? runTask(this.db, task, args) : await runWorker(this.dbPath, task, args, this.timeoutMs)))()
      .finally(() => { this.#running.delete(task); });
    this.#running.set(task, work);
    return work;
  }

  refresh({ tickers = null, now = new Date() } = {}) {
    return this.#once('decisions', { tickers, now: now.toISOString() }, (result) => { syncRegistry(this.db, { now }); return persistIntelligence(this.db, result, { now }); });
  }

  /** Étude walk-forward complète : met à jour le registre, n'active jamais un modèle. */
  study({ now = new Date() } = {}) {
    return this.#once('study', {}, (result) => { syncRegistry(this.db, { now }); return recordStudy(this.db, result, { now }); });
  }
}

export function latestRegime(db) {
  const row = db.prepare('SELECT * FROM market_regimes ORDER BY as_of DESC LIMIT 1').get();
  if (!row) return null;
  const { details_json: raw, ...rest } = row;
  const details = parse(raw, {});
  return { ...rest, metrics: details.metrics ?? null, votes: details.votes ?? null, basket: details.basket ?? null, index: details.index ?? [] };
}

export function regimeHistory(db, limit = 250) {
  return db.prepare('SELECT as_of, regime, volatility_state, liquidity_state, uncertainty FROM market_regimes ORDER BY as_of DESC LIMIT ?').all(limit);
}

/**
 * Latest decision of each stock followed, or held by the simulated portfolio (`d`), one search per stock. The condition used to be checked on each row of the history: a search per
 * decision ever made, each one longer with every day of use. A stock that is no longer followed gets no new decision: its last one stayed on the page, as if it were of the day.
 */
export const LATEST_DECISIONS = `(SELECT ticker FROM companies WHERE watchlist = 1
    UNION SELECT p.ticker FROM paper_positions p JOIN paper_portfolios f ON f.id = p.portfolio_id WHERE f.archived_at IS NULL) t CROSS JOIN decision_records d
    ON d.rowid = (SELECT x.rowid FROM decision_records x WHERE x.ticker = t.ticker ORDER BY ${LATEST_FIRST('x')} LIMIT 1)`;

/** Dernière décision de chaque titre, sans le détail des modules. */
export function latestDecisions(db, { state = null } = {}) {
  return db.prepare(`SELECT d.*, c.name, c.sector FROM ${LATEST_DECISIONS} JOIN companies c ON c.ticker = d.ticker ${state ? 'WHERE d.state = ?' : ''}
    ORDER BY d.ticker`).all(...(state ? [state] : [])).map((d) => {
    const r = parse(d.record_json, {});
    return { id: d.id, ticker: d.ticker, name: d.name, sector: d.sector, as_of: d.as_of, state: d.state, score: d.score, confidence: d.confidence, uncertainty: d.uncertainty, net_edge_pct: d.net_edge_pct,
      coverage: r.coverage ?? null, contradiction: r.contradiction ?? null, supporting: r.supporting ?? [], contradicting: r.contradicting ?? [], reasons: r.reasons ?? [], created: d.created };
  });
}

export function decisionDetail(db, ticker, { history = 60 } = {}) {
  const rows = db.prepare(`SELECT d.* FROM decision_records d WHERE d.ticker = ? ORDER BY ${LATEST_FIRST('d')} LIMIT ?`).all(ticker, history);
  if (!rows.length) return null;
  return { id: rows[0].id, created: rows[0].created, name: db.prepare('SELECT name FROM companies WHERE ticker = ?').get(ticker)?.name ?? null, ...parse(rows[0].record_json, {}), history: rows.map((r) => ({ id: r.id, as_of: r.as_of, state: r.state, score: r.score, uncertainty: r.uncertainty, engine_version: r.engine_version, created: r.created })) };
}
