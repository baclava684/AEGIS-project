import crypto from 'node:crypto';
import { slugify } from '../vault/vaultClient.js';
import { httpError } from '../errors.js';
import { historicalBacktest } from './backtest.js';
import { hasVerifiedClose, isDemoSource, isUntrustedSource, marketDate, marketSchedule } from './marketQuotes.js';

export async function proposeStrategy(db, vault, constraints = {}, { timezone = 'Europe/Paris' } = {}) {
  const {
    name = null, risk_level = 'moderee', max_drawdown_pct = 15, target_volatility = 14,
    sectors = [], exclusions = [], horizon = '3A', yield_ratio = 40,
    reinvest_dividends = true, author = 'engine',
  } = constraints;
  if (!['faible', 'moderee', 'elevee'].includes(risk_level) || !['engine', 'user'].includes(author) || !['1A', '3A', '5A'].includes(horizon) || typeof reinvest_dividends !== 'boolean') {
    throw httpError(400, 'Niveau de risque, horizon, réinvestissement ou auteur invalide.');
  }
  if (!Array.isArray(sectors) || !Array.isArray(exclusions)) throw httpError(400, 'Secteurs et exclusions doivent être des listes.');
  if (!Number.isFinite(Number(yield_ratio)) || Number(yield_ratio) < 0 || Number(yield_ratio) > 100 ||
      !Number.isFinite(Number(max_drawdown_pct)) || Number(max_drawdown_pct) <= 0 ||
      !Number.isFinite(Number(target_volatility)) || Number(target_volatility) <= 0) {
    throw httpError(400, 'Contraintes numériques invalides.');
  }

  const exclSet = new Set(exclusions.map((e) => String(e).trim().toUpperCase()).filter(Boolean));
  const sectorFilter = sectors.map((s) => String(s).toLowerCase().trim()).filter(Boolean);
  const companies = db.prepare('SELECT * FROM companies').all();
  const pool = companies.filter((c) => !exclSet.has(c.ticker.toUpperCase()) &&
    (sectorFilter.length === 0 || sectorFilter.some((s) => c.sector.toLowerCase().includes(s))));
  if (pool.length === 0) throw httpError(422, 'Aucune société compatible avec les secteurs et exclusions demandés.');

  const now = new Date();
  const nowIso = now.toISOString();
  const today = marketDate(now, timezone);
  const scored = pool.map((co) => {
    const div = db.prepare('SELECT yield_pct, source FROM dividends WHERE ticker = ? AND (announce_date IS NULL OR announce_date <= ?) AND julianday(created) <= julianday(?) ORDER BY fiscal_year DESC LIMIT 1').get(co.ticker, today, nowIso);
    const earn = db.prepare('SELECT ebit_margin_pct, source FROM earnings WHERE ticker = ? AND date_publication <= ? AND julianday(created) <= julianday(?) ORDER BY date_publication DESC LIMIT 1').get(co.ticker, today, nowIso);
    const fc = db.prepare("SELECT expected_return_pct, source, sources_json FROM forecasts WHERE ticker = ? AND status = 'open' AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC LIMIT 1").get(co.ticker, nowIso);
    const quoteToday = marketDate(now, marketSchedule(co.ticker)?.timezone || timezone);
    const availableQuotes = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date < ? ORDER BY date DESC LIMIT 45').all(co.ticker, quoteToday);
    const quotes = availableQuotes.filter((quote) => Number.isFinite(quote.close) && quote.close > 0 && hasVerifiedClose(quote, { now }));
    const rets = [];
    const gaps = [];
    for (let i = 0; i < quotes.length - 1; i++) {
      rets.push(quotes[i].close / quotes[i + 1].close - 1);
      gaps.push((Date.parse(`${quotes[i].date}T00:00:00Z`) - Date.parse(`${quotes[i + 1].date}T00:00:00Z`)) / 86400000);
    }
    const span = gaps.reduce((sum, gap) => sum + gap, 0);
    const age = quotes.length ? (Date.parse(`${quoteToday}T00:00:00Z`) - Date.parse(`${quotes[0].date}T00:00:00Z`)) / 86400000 : Infinity;
    const regular = rets.length >= 20 && span > 0 && rets.length / span * 365.25 >= 200 && gaps.every((gap) => gap > 0 && gap <= 7) && age <= 7;
    const mean = regular ? rets.reduce((a, b) => a + b, 0) / rets.length : null;
    const vol = regular ? Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length) * Math.sqrt(252) * 100 : null;
    const divYield = Number.isFinite(div?.yield_pct) ? div.yield_pct : null;
    const growthComponents = [fc?.expected_return_pct, Number.isFinite(earn?.ebit_margin_pct) ? earn.ebit_margin_pct / 4 : null].filter(Number.isFinite);
    const growthScore = growthComponents.length ? growthComponents.reduce((a, b) => a + b, 0) : null;
    const riskPenalty = vol === null ? 0 : vol * (risk_level === 'faible' ? 0.45 : risk_level === 'moderee' ? 0.2 : 0.05);
    const yWeight = Number(yield_ratio) / 100;
    const score = Math.max(1, 20 + (divYield === null ? 0 : yWeight * divYield * 3.2) +
      (growthScore === null ? 0 : (1 - yWeight) * growthScore) - riskPenalty);
    let forecastSources = [];
    if (fc?.sources_json) {
      try {
        const parsed = JSON.parse(fc.sources_json);
        forecastSources = Array.isArray(parsed) ? parsed.flatMap((item) => {
          const names = typeof item === 'string' ? [item] : [item?.name, item?.source];
          const valid = names.filter((name) => typeof name === 'string' && name.trim());
          return valid.length ? valid : ['unverified:legacy / source de prévision invalide'];
        }) : ['unverified:legacy / liste de sources de prévision invalide'];
      } catch { forecastSources = ['unverified:legacy / liste de sources de prévision invalide']; }
    }
    const inputs = [co.source, div?.source, earn?.source, fc?.source, ...forecastSources, ...quotes.map((q) => q.source)].filter(Boolean);
    const quality = inputs.some(isDemoSource) ? 'demo' : inputs.some(isUntrustedSource) ? 'unverified' : 'declared';
    return { co, divYield, vol: vol === null ? null : Number(vol.toFixed(2)), score, inputs, quality };
  }).sort((a, b) => b.score - a.score);

  const selected = scored.slice(0, Math.min(4, scored.length));
  const scoreSum = selected.reduce((a, s) => a + s.score, 0);
  const allocations = selected.map((s) => ({
    ticker: s.co.ticker, name: s.co.name, sector: s.co.sector,
    weight: Number((s.score / scoreSum).toFixed(3)), dividend_yield: s.divYield, volatility: s.vol,
    source_quality: s.quality,
    rationale: `Rendement ${s.divYield === null ? 'donnée manquante' : `${s.divYield.toFixed(2)} %`}, volatilité ${s.vol === null ? 'donnée manquante' : `${s.vol.toFixed(1)} %`}, secteur ${s.co.sector}${s.quality === 'demo' ? ' ; données de démonstration' : s.quality === 'unverified' ? ' ; provenance à vérifier' : ''}.`,
  }));
  const wSum = allocations.reduce((a, b) => a + b.weight, 0);
  allocations[0].weight = Number((allocations[0].weight + (1 - wSum)).toFixed(3));

  const years = ({ '1A': 1, '3A': 3, '5A': 5 })[horizon] || 3;
  const run = historicalBacktest(db, allocations, { now, years, reinvestDividends: reinvest_dividends, timezone });
  // La sélection de l'allocation dépend de tout le pool classé, pas seulement des valeurs retenues.
  const selectionSources = [...new Set(scored.flatMap((s) => s.inputs))].sort();
  const selectionDemo = selectionSources.some(isDemoSource);
  const selectionUnverified = selectionSources.some((source) => isUntrustedSource(source) && !isDemoSource(source));
  run.methodology.selection_sources = selectionSources;
  run.methodology.selection_demo_data = selectionDemo;
  run.methodology.selection_unverified_data = selectionUnverified;
  run.methodology.demo_data ||= selectionDemo;
  if (selectionDemo) run.methodology.limitations.push('La sélection de l’allocation utilise des données de démonstration ; cette proposition ne représente pas le marché réel.');
  if (selectionUnverified) run.methodology.limitations.push('La sélection de l’allocation utilise une provenance historique incertaine qui exige une revue humaine.');
  run.methodology.selection_missing_volatility = selected.filter((item) => item.vol === null).map((item) => item.co.ticker);
  run.methodology.limitations.push('Volatilité de sélection calculée sur au moins 20 rendements récents et réguliers issus de clôtures attestées.');
  if (run.methodology.selection_missing_volatility.length) {
    run.methodology.limitations.push(`Volatilité manquante pour ${run.methodology.selection_missing_volatility.join(', ')} : le classement n’applique pas de pénalité de volatilité à ces valeurs ; le niveau de risque demandé ne peut pas être vérifié.`);
  }
  const strategySource = selectionDemo ? 'seed:derived-strategy / strategy-engine'
    : selectionUnverified ? 'unverified:legacy-derived / strategy-engine' : 'strategy-engine';
  const backtestSource = selectionDemo ? 'seed:derived-backtest / quotes_daily'
    : selectionUnverified ? 'unverified:legacy-derived / quotes_daily' : 'quotes_daily';
  const stratName = name || `Stratégie ${risk_level} · ${horizon} (${yield_ratio}% div.)`;
  const slug = `${slugify(stratName)}-${crypto.randomBytes(2).toString('hex')}`;
  const id = `strat_${slug}`;
  const runId = `backtest_${slug}`;
  const usedSectors = [...new Set(allocations.map((a) => a.sector))];
  const thesis = `Allocation ${author === 'engine' ? 'proposée par le moteur' : 'définie par l’utilisateur'} sur horizon ${horizon}, risque ${risk_level}. Drawdown cible ${max_drawdown_pct} % et volatilité cible ${target_volatility} % : objectifs indicatifs non garantis par le classement.`;
  const storedConstraints = { max_drawdown_pct, target_volatility, sectors, exclusions, yield_ratio, reinvest_dividends };
  db.exec('BEGIN;');
  try {
    db.prepare(`
      INSERT INTO strategies
      (id, slug, name, author, thesis, horizon, risk_level, sectors_json, constraints_json, allocations_json, status, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposée', ?, 1, ?, ?)
    `).run(id, slug, stratName, author, thesis, horizon, risk_level, JSON.stringify(usedSectors), JSON.stringify(storedConstraints), JSON.stringify(allocations), strategySource, nowIso, nowIso);
    db.prepare(`
      INSERT INTO strategy_backtests
      (id, strategy_slug, period, start_date, end_date, observations, total_return, cagr, volatility, sharpe, max_drawdown, dividend_yield, vs_benchmark, benchmark_name, holdings_json, curve_json, methodology_json, source, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(runId, slug, run.period, run.start_date, run.end_date, run.observations, run.total_return, run.cagr, run.volatility,
      run.sharpe, run.max_drawdown, run.dividend_yield, run.vs_benchmark, run.benchmark_name, JSON.stringify(allocations),
      JSON.stringify(run.curve), JSON.stringify(run.methodology), backtestSource, nowIso, nowIso);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  if (vault) {
    const metric = (value) => value === null ? 'donnée manquante' : `${value} %`;
    await vault.upsertNote({
      id, type: 'strategy', filename: `STRAT--${slug}.md`, status: 'proposée',
      links: allocations.map((a) => a.ticker), tags: ['strategie', author, risk_level],
      source: { name: strategySource, url: null, retrieved_at: nowIso },
      autoBody: `# Stratégie — ${stratName}\n\n## Thèse & contraintes\n- ${thesis}\n\n## Reconstitution historique des cours\n- ${run.period} · ${run.observations} observations · rendement ${metric(run.total_return)} · CAGR ${metric(run.cagr)} · drawdown ${metric(run.max_drawdown)}.\n- ${run.methodology.limitations.join(' ')}\n\n## Allocation justifiée\n${allocations.map((a) => `- [[${a.ticker}]] : **${(a.weight * 100).toFixed(1)} %** — ${a.rationale}`).join('\n')}`,
    });
  }
  return { id, slug, name: stratName, author, status: 'proposée', thesis, horizon, risk_level, source: strategySource,
    sectors: usedSectors, allocations, run: { id: runId, ...run } };
}

/** Dernier calcul historique, ou ancien résultat étiqueté comme simulation non vérifiée. */
export function listStrategies(db) {
  return db.prepare(`
    SELECT s.*,
      CASE WHEN b.id IS NOT NULL THEN b.cagr ELSE r.cagr END AS cagr,
      CASE WHEN b.id IS NOT NULL THEN b.volatility ELSE r.volatility END AS volatility,
      CASE WHEN b.id IS NOT NULL THEN b.sharpe ELSE r.sharpe END AS sharpe,
      CASE WHEN b.id IS NOT NULL THEN b.max_drawdown ELSE r.max_drawdown END AS max_drawdown,
      CASE WHEN b.id IS NOT NULL THEN b.dividend_yield ELSE r.dividend_yield END AS dividend_yield,
      CASE WHEN b.id IS NOT NULL THEN b.vs_benchmark ELSE r.vs_benchmark END AS vs_benchmark,
      CASE WHEN b.id IS NOT NULL THEN b.benchmark_name ELSE r.benchmark_name END AS benchmark_name,
      CASE WHEN b.id IS NOT NULL THEN b.curve_json ELSE r.curve_json END AS curve_json,
      CASE WHEN b.id IS NOT NULL THEN b.period ELSE r.period END AS period,
      b.start_date, b.end_date, b.observations, b.total_return, b.methodology_json,
      CASE WHEN b.id IS NOT NULL THEN 'historical_price_only' WHEN r.id IS NOT NULL THEN 'legacy_simulation' ELSE 'missing' END AS run_kind
    FROM strategies s
    LEFT JOIN strategy_backtests b ON b.id = (SELECT id FROM strategy_backtests WHERE strategy_slug = s.slug ORDER BY created DESC, id DESC LIMIT 1)
    LEFT JOIN strategy_runs r ON r.id = (SELECT id FROM strategy_runs WHERE strategy_slug = s.slug ORDER BY created DESC, id DESC LIMIT 1)
    ORDER BY s.created DESC
  `).all().map((row) => ({
    ...row,
    methodology: row.methodology_json ? JSON.parse(row.methodology_json) : {
      kind: row.run_kind,
      label: row.run_kind === 'legacy_simulation' ? 'Simulation ou résultat antérieur non vérifié' : 'Donnée manquante',
      limitations: row.run_kind === 'legacy_simulation' ? ['Résultat antérieur : sources et méthode non vérifiées, à ne pas interpréter comme un backtest.'] : [],
    },
  }));
}
