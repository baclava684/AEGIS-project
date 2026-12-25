/** Random but reproducible situations for the analysis pipeline: same seed, same database, same answers of the sources. Never application data. */
import { AnalysisPipeline } from '../../src/engine/pipeline.js';
import { expectedClosingDate } from '../../src/engine/marketQuotes.js';
import { WALK_FORWARD_VERSION } from '../../src/engine/walkForward.js';
import { freshDb, rng, sessions } from './market-fixture.js';

/** Tuesday, two hours after the close in Paris. The clock of the test must be stopped at this instant. */
export const SCENARIO_NOW = '2026-12-15T18:45:00.000Z';
const LAYERS = { fondamentaux: [0.25, 90], dividendes: [0.12, 180], macro: [0.15, 60], actualites: [0.15, 21], politique: [0.1, 120], secteur: [0.13, 90], discord: [0.1, 14] };
const shift = (iso, days) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();
const day = (iso) => iso.slice(0, 10);

/** `forced`: a ticker, or a `trouble` of the database, imposed on the scenario. */
export function buildScenario(seed, forced = {}) {
  const random = rng(seed * 7919 + 17); for (let i = 0; i < 5; i += 1) random();
  const chance = (p) => random() < p; const between = (a, b) => a + (b - a) * random(); const pick = (list) => list[Math.floor(random() * list.length)]; const round = (v, n = 2) => Number(v.toFixed(n));
  // One scenario out of three has every input, attested and favourable or unfavourable: the only way to a decision that is not "monitor".
  const complete = seed % 3 === 0; const mood = pick([1, -1]); const maybe = (p) => complete || chance(p);
  const db = freshDb(); const insert = (table, row) => { const keys = Object.keys(row); db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row)); };
  const replayed = !complete && chance(0.15); const now = replayed ? shift(SCENARIO_NOW, -60) : SCENARIO_NOW;
  const ticker = complete ? 'AAA.PA' : pick(['AAA.PA', 'AAA.PA', 'BBB.DE', 'CCC']); const sector = pick(['Industrie', 'Luxe']); const currency = pick(['EUR', 'EUR', 'USD']);
  const base = { source: 'fixture:check', created: shift(now, -400), updated: shift(now, -3) }; const horizon = pick(['1M', '3M', '6M', '1A']); const regime = chance(0.8) ? 'neutre' : 'tension';
  const origin = () => (complete ? 'fixture:check' : pick(['fixture:check', 'fixture:check', 'fixture:check', 'fixture:check', 'seed:check', 'unverified:check']));
  for (const [t, s] of [[ticker, sector], ['PEER.PA', sector], ['OTHER.PA', 'Santé'], ...(ticker === 'AAA.PA' ? [] : [['AAA.PA', 'Santé']])]) insert('companies', { id: `co_${t}`, ticker: t, name: `Company ${t}`, sector: s, country: 'FR', currency, ...base, source: t === ticker ? origin() : base.source });
  if (maybe(0.9)) for (const [layer, [weight, decay_days]] of Object.entries(LAYERS)) if (maybe(0.95)) insert('layer_weights', { id: `lw_${layer}`, layer, regime, weight, default_weight: weight, decay_days, updated_at: now, justification: 'check', ...base });

  // Prices, up to today, or old, or none.
  const count = complete ? 280 : pick([0, 1, 6, 30, 90, 200, 290]); const last = complete ? 0 : pick([0, 0, 0, 1, 4, 12]);
  const days = count ? sessions(count + last, day(now)).slice(0, count) : []; const volatility = pick([0, 0.004, 0.012, 0.03]) || (complete ? 0.012 : 0); let price = !complete && chance(0.04) ? 0.00002 : between(8, 700); const bars = [];
  for (const date of days) {
    price = Math.max(0.00001, price * (1 + mood * (complete ? 0.0012 : 0) + (random() - 0.5) * 2 * volatility)); const attested = maybe(0.8);
    bars.push({ ticker, date, open: price, high: price * 1.01, low: price * 0.99, close: price < 1 ? price : round(price), volume: chance(0.9) ? Math.round(between(1e3, 1e6)) : 0, source: 'fixture:check', close_verified_at: attested ? `${date}T18:00:00Z` : null, close_verification: attested ? 'check' : null });
  }
  if (bars.length && !complete && chance(0.2)) bars.at(-1).source = pick(['seed:check', 'unverified:check']);
  for (const bar of bars) insert('quotes_daily', { id: `q_${bar.date}`, ...bar, created: base.created, updated: base.updated });

  // Accounts: with a consensus, without one but with an earlier year, or alone.
  const earnings = complete ? 3 : pick([0, 1, 2, 9]); const consensus = chance(0.5); const strength = complete ? mood * 0.3 : between(-0.3, 0.3);
  for (let i = 0; i < earnings; i += 1) {
    const revenue = 1e10 * (1 + strength) ** -i; const eps = 5 * (1 + strength) ** -i; const blank = (v) => (maybe(0.85) ? v : null);
    insert('earnings', { id: `e_${i}`, ticker, period: `FY${2025 - i}`, date_publication: day(shift(now, -40 - 365 * i)), revenue: blank(revenue), revenue_est: consensus ? blank(revenue * (1 - strength / 3)) : null, eps: blank(eps), eps_est: consensus ? blank(eps * (1 - strength / 2)) : null,
      guidance: chance(0.5) ? 'Guidance kept' : null, fcf: blank(1e9), net_debt: 2e9, per: blank(18), ebit_margin_pct: blank(complete && mood < 0 ? 4 : between(2, 25)), ...base, source: chance(0.3) ? 'live:sec:USD:0001' : origin(), created: chance(0.95) ? shift(now, -30 - i) : shift(now, 1) });
  }
  // Dividends: published yield, yield computed over twelve months, or a yield too high to be recurring.
  const dividends = complete ? 2 : pick([0, 1, 2, 3]); const published = chance(0.5); const reference = bars.at(-1)?.close ?? 100; const amount = reference * pick([0.01, 0.02, 0.06]);
  for (let i = 0; i < dividends; i += 1) insert('dividends', { id: `d_${i}`, ticker, fiscal_year: 2026 - i, label: 'Check', amount: round(amount, 3), yield_pct: published ? round(amount / reference * 100) : null, announce_date: chance(0.7) ? day(shift(now, -100 - 200 * i)) : null, ex_date: maybe(0.8) ? day(shift(now, -90 - 200 * i)) : null, pay_date: null, currency: maybe(0.8) ? currency : 'GBP', status: 'paid', ...base, source: origin() });
  for (let i = 0, n = complete ? 3 : pick([0, 1, 4]); i < n; i += 1) insert('macro_signals', { id: `${pick(['m', 'fred_vix', 'fred_hy_oas', 'ecb_yield_10y', 'ecb_yield_2y', 'ecb_deposit_rate'])}_${i}`, theme: 'Check', indicator: `Indicator ${i}`, value: pick([between(-1, 5), between(5, 45)]), unit: '%', period: day(shift(now, -20 * i)), direction: complete ? mood * 0.8 : round(between(-1, 1)), impact_duration_days: Math.round(between(20, 200)), severity: pick([0, 0.3, 0.7, 1]), sectors_json: pick(['', '[]', JSON.stringify([sector]), '["Santé"]']), ...base, source: origin(), created: shift(now, -between(1, 150)) });
  for (let i = 0, n = complete ? 6 : pick([0, 2, 7, 45]); i < n; i += 1) {
    const regulation = complete ? i % 2 : chance(0.3); insert('news', { id: `n_${i}`, date: !complete && chance(0.05) ? '' : day(shift(now, -between(0, 25))), title: `News ${i} about the company and its suppliers, in a rather long title`, url: null, summary: 'Check', sentiment: complete ? mood * 0.9 : round(between(-1, 1)), tickers_json: JSON.stringify(pick([[ticker], [ticker, 'OTHER.PA'], []])), sectors_json: JSON.stringify(pick([[sector], ['Santé']])), impact: pick(['fort', 'moyen', 'faible']), regulation: regulation ? 1 : 0, ...base, source: origin() });
  }

  // Past forecasts with an attested outcome: they calibrate the next ones, and a lesson can refer to them.
  const outcomes = pick([0, 0, 6, 24, 40]); const sameHorizon = chance(0.5);
  for (let i = 0; i < outcomes; i += 1) {
    const issued = shift(now, -330 + 5 * i); const target = day(shift(issued, 90)); const expected = expectedClosingDate(target, { ticker: 'AAA.PA' }); const attested = chance(0.95); const p50 = 100 * between(0.95, 1.08);
    insert('forecasts', { id: `past_${i}`, ticker: 'AAA.PA', issued_at: issued, horizon: sameHorizon ? horizon : '6M', target_date: target, reference_price: 100, p10: p50 * 0.85, p50, p90: p50 * 1.17, expected_return_pct: p50 - 100, confidence: 0.55, scenarios_json: '{}', drivers_json: '[]', invalidation_json: '[]', epistemic_json: '{}', sources_json: '["fixture:check"]', regime: chance(0.8) ? regime : 'autre',
      status: 'resolved', resolved_at: `${expected}T19:00:00Z`, outcome_price: 100 * between(0.8, 1.25), outcome_quote_date: expected, outcome_quote_source: 'fixture:check', outcome_quote_verified_at: attested ? `${expected}T18:00:00Z` : null, outcome_quote_verification: attested ? 'check' : null, ...base, created: issued });
  }
  const lessons = outcomes ? pick([0, 1, 5]) : 0; for (let i = 0; i < lessons; i += 1) insert('lessons', { id: `lesson_${i}`, date: day(now), ticker, trigger_forecast: chance(0.8) ? `past_${i}` : null, responsible_layer: 'macro', error_type: 'check', description: 'Check', policy_change: 'Check', ...base });
  const replays = pick([0, 0, 40, 70, 260]); const own = chance(0.6);
  for (let i = 0; i < replays; i += 1) {
    const issued = shift(now, -1500 + 5 * i); const columns = { model_version: WALK_FORWARD_VERSION, ticker: own ? ticker : 'OTHER.PA', horizon, issued_at: issued, target_date: day(shift(issued, 90)), resolved_at: shift(issued, 91), reference_price: 100, p10: 88, p50: 101, p90: 116, outcome_price: 100 * between(0.82, 1.22) };
    const known = db.prepare('PRAGMA table_info(model_replay_forecasts)').all(); const row = { id: `r_${i}`, ...columns, annualized_volatility: between(0.1, 0.5), created: base.created, updated: base.updated };
    for (const c of known) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = /REAL|INT|NUM/i.test(c.type) ? 0 : 'check';
    insert('model_replay_forecasts', Object.fromEntries(Object.entries(row).filter(([k]) => known.some((c) => c.name === k))));
  }
  // A contributor counts from twenty attested outcomes.
  const calls = complete || chance(0.5) ? pick([5, 24]) : 0;
  if (calls) {
    insert('contributors', { id: 'contrib', handle: 'analyst', server: 'Check', ...base }); const attestedCall = expectedClosingDate(day(shift(now, -60)), { ticker: 'AAA.PA' });
    const call = (id, extra) => insert('discord_forecasts', { id, raw_text: 'AAA.PA long à 100', author: 'analyst', posted_at: shift(now, -120), ticker: 'AAA.PA', direction: 'bull', reference_price: 100, target_price: 110, deadline: day(shift(now, -60)), extraction_confidence: 0.9, needs_human_review: 0, ...base, ...extra });
    for (let i = 0; i < calls; i += 1) call(`call_${i}`, { status: 'réalisée', resolved_price: chance(0.8) ? 120 : 90, outcome_quote_date: attestedCall, outcome_quote_source: 'fixture:check', outcome_quote_verified_at: `${attestedCall}T18:00:00Z`, outcome_quote_verification: 'check', updated: `${attestedCall}T19:00:00Z` });
    for (let i = 0; i < pick([1, 3]); i += 1) call(`open_${i}`, { status: 'open', raw_text: `${ticker} long à 100`, ticker, posted_at: shift(now, -2 - i), deadline: day(shift(now, 30)), direction: complete ? (mood > 0 ? 'bull' : 'bear') : pick(['bull', 'bear']) });
  }
  if (chance(0.4)) insert('quote_consensus', { ticker, quote_date: day(now), consensus_close: reference, spread_bps: 12, providers_count: 3, valid_count: 2, outliers_count: 1, confidence: 0.8, contributing_json: '[]', status: pick(['consensus', 'single_source', 'disputed']), computed_at: now });

  // An analysis of the same day already exists: still open (replaced), or closed (never overwritten).
  if (chance(0.3)) {
    const id = `${day(now)}_${ticker.replace('.', '_')}`; const open = chance(0.5); const old = { ...base, created: now };
    insert('forecasts', { id: `fc_${id}`, ticker, issued_at: now, horizon: '3M', target_date: day(shift(now, 90)), reference_price: 1, p10: 1, p50: 2, p90: 3, expected_return_pct: 0, confidence: 0.5, scenarios_json: '{}', drivers_json: '[]', invalidation_json: '[]', epistemic_json: '{}', sources_json: '[]', status: open ? 'open' : 'resolved', ...old });
    insert('recommendations', { id: `reco_${id}`, ticker, forecast_id: `fc_${id}`, action: 'surveiller', conviction: 0.5, thesis: 'Check', arguments_json: '[]', risks_json: '[]', potential_json: '{}', expected_return: 0, volatility: 0, sector_comparison_json: '{}', invalidation_level: 'Check', review_date: day(shift(now, 20)), data_sources_json: '[]', status: open ? 'en_cours' : 'tenue', ...old });
    // Two more closed analyses of the same second: the next free identifier is used.
    if (!open) for (const suffix of ['184500', '184500-2']) { const { outcome: _, ...row } = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(`reco_${id}`); insert('recommendations', { ...row, id: `reco_${id}_${suffix}` }); }
  }

  // The database refuses a row, or another program closed it in the meantime: nothing may be half stored.
  const drawn = complete ? null : pick([...Array(30).fill(null), 'forecasts ABORT', 'recommendations ABORT', 'forecasts IGNORE', 'recommendations IGNORE']); const trouble = forced.trouble ?? drawn;
  if (trouble) { const [table, kind] = trouble.split(' '); db.exec(`CREATE TRIGGER trouble BEFORE INSERT ON ${table} BEGIN SELECT RAISE(${kind === 'ABORT' ? "ABORT, 'disk full'" : 'IGNORE'}); END`); }

  const calledInOrder = []; const logs = []; const latest = bars.at(-1); const answer = complete ? 'latest' : pick(['latest', 'latest', 'latest', 'nothing', 'failure', 'future', 'degraded', 'anonymous']);
  const ingestion = { fetchQuote: async (t) => {
    calledInOrder.push(`price ${t}`); if (answer === 'failure') throw new Error('sources down'); if (answer === 'nothing' || !latest) return { data: null, degraded: false, sourcesDown: [] };
    if (answer === 'future') return { data: { ...latest, date: day(shift(now, 3)) }, degraded: false, sourcesDown: [] };
    if (answer === 'anonymous') return { data: { ...latest, source: null }, degraded: false, sourcesDown: [] };
    return { data: { ...latest }, degraded: answer === 'degraded', sourcesDown: answer === 'degraded' ? ['quotes_primary'] : [] };
  } };
  const vault = !complete && chance(0.05) ? null : {
    getCompanyContext: async (t) => { calledInOrder.push(`vault read ${t}`); const notes = Array.from({ length: lessons }, (_, i) => ({ id: `lesson_${i}` })); return { read_at: now, total_related_notes: 4 + lessons, lessons: notes, open_forecasts: [], recent_news: [{ id: 'n' }] }; },
    upsertNote: async (note) => { calledInOrder.push(`vault write ${note.type}`, note); return { id: note.id, path: note.filename }; },
  };
  const mode = complete ? pick(['none', 'tilt']) : pick(['none', 'none', 'tilt', 'degraded', 'failure']);
  const llm = mode === 'none' ? null : { analyzeLayer: async (layer, input) => { calledInOrder.push(`llm ${layer}`, input); if (mode === 'failure') throw new Error('secret detail'); return mode === 'degraded' ? { degraded: true, sources_down: ['llm'] } : { provider: 'check', model: 'check-1', tilt: 0.05, narrative: `About ${layer}` }; } };
  const log = (level) => (message, context) => { logs.push([level, message, context]); }; const logger = { info: log('info'), warn: log('warn'), error: log('error') };
  const pipeline = new AnalysisPipeline({ db, vault, ingestion, logger, llm, regime, directionalSignalValidated: chance(0.6) });
  const options = { horizon: !complete && chance(0.03) ? '2W' : horizon, now: new Date(now), correlationId: `check_${seed}`, ...(!complete && chance(0.2) ? { forceDegradedLayers: ['macro', 'fondamentaux'] } : {}) };
  return { db, pipeline, options, ticker: forced.ticker ?? ticker, calledInOrder, logs };
}

/** Everything a scenario produces: the answer or the refusal, the rows stored, the logs, and every call in order. */
export async function runScenario(seed, forced = {}) {
  const { db, pipeline, options, ticker, calledInOrder, logs } = buildScenario(seed, forced); let result = null; let error = null;
  try { result = await pipeline.runForCompany(ticker, options); } catch (err) { error = { message: err.message, statusCode: err.statusCode ?? null, code: err.code ?? null }; }
  const stored = Object.fromEntries(['forecasts', 'recommendations'].map((table) => [table, db.prepare(`SELECT * FROM ${table} WHERE id NOT LIKE 'past_%' ORDER BY id`).all().map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, k.endsWith('_json') && v ? JSON.parse(v) : v])))]));
  const open = db.isTransaction; db.close();
  const summary = error ? `refused: ${error.message.slice(0, 60)}` : `${result.recommendation.action}, ${result.forecast.drivers.length} layers, P50 ${result.forecast.p50}, confidence ${result.forecast.confidence}${result.forecast.degraded ? ', degraded' : ''}`;
  return { name: [`scenario ${String(seed).padStart(3, '0')}`, ...Object.values(forced)].join(', '), summary, output: { error, result, stored, transaction_left_open: open, logs, calledInOrder } };
}
