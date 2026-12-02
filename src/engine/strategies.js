import crypto from 'node:crypto';
import { slugify } from '../vault/vaultClient.js';
import { httpError } from '../errors.js';

export async function proposeStrategy(db, vault, constraints = {}) {
  const {
    name = null,
    risk_level = 'moderee',
    max_drawdown_pct = 15,
    target_volatility = 14,
    sectors = [],
    exclusions = [],
    horizon = '3A',
    yield_ratio = 40,
    reinvest_dividends = true,
    author = 'engine',
  } = constraints;

  const exclSet = new Set(exclusions.map((e) => String(e).trim().toUpperCase()).filter(Boolean));
  const sectorFilter = Array.isArray(sectors) ? sectors.map((s) => s.toLowerCase().trim()).filter(Boolean) : [];

  const companies = db.prepare('SELECT * FROM companies').all();
  const candidates = companies.filter((c) => {
    if (exclSet.has(c.ticker.toUpperCase())) return false;
    if (sectorFilter.length > 0 && !sectorFilter.some((s) => c.sector.toLowerCase().includes(s))) return false;
    return true;
  });

  const pool = candidates.length >= 2 ? candidates : companies.filter((c) => !exclSet.has(c.ticker.toUpperCase()));
  if (pool.length === 0) throw httpError(422, 'Aucune société compatible avec ces exclusions.');

  // Scorer chaque candidat selon rendement dividende, résultats FCF, prévisions et volatilité
  const scored = pool.map((co) => {
    const div = db.prepare('SELECT yield_pct, amount FROM dividends WHERE ticker = ? ORDER BY fiscal_year DESC LIMIT 1').get(co.ticker);
    const earn = db.prepare('SELECT ebit_margin_pct, fcf, per FROM earnings WHERE ticker = ? ORDER BY date_publication DESC LIMIT 1').get(co.ticker);
    const fc = db.prepare("SELECT expected_return_pct, confidence FROM forecasts WHERE ticker = ? ORDER BY issued_at DESC LIMIT 1").get(co.ticker);
    const quotes = db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 45').all(co.ticker);

    const rets = [];
    for (let i = 0; i < quotes.length - 1; i++) {
      rets.push((quotes[i].close - quotes[i + 1].close) / Math.max(0.01, quotes[i + 1].close));
    }
    const mean = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length);
    const vol = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, rets.length)) * Math.sqrt(252) * 100;

    const divYield = div?.yield_pct ?? 1.2;
    const growthScore = (fc?.expected_return_pct ?? 4.5) + ((earn?.ebit_margin_pct ?? 14) / 4);
    const riskPenalty = risk_level === 'faible' ? vol * 0.45 : risk_level === 'moderee' ? vol * 0.2 : vol * 0.05;
    const yWeight = Math.max(0, Math.min(100, Number(yield_ratio))) / 100;
    const totalScore = yWeight * (divYield * 3.2) + (1 - yWeight) * growthScore - riskPenalty + 20;

    return { co, divYield, vol: Number(vol.toFixed(2)), growthScore, score: Math.max(1, totalScore), fcf: earn?.fcf ?? null };
  }).sort((a, b) => b.score - a.score);

  const selected = scored.slice(0, Math.min(4, scored.length));
  const scoreSum = selected.reduce((a, s) => a + s.score, 0) || 1;
  const allocations = selected.map((s) => ({
    ticker: s.co.ticker,
    name: s.co.name,
    sector: s.co.sector,
    weight: Number((s.score / scoreSum).toFixed(3)),
    dividend_yield: s.divYield,
    volatility: s.vol,
    rationale: `Rendement ${s.divYield.toFixed(2)} %, volatilité estimée ${s.vol.toFixed(1)} %, secteur ${s.co.sector}.`,
  }));

  // Normaliser exactement à 1.000
  const wSum = allocations.reduce((a, b) => a + b.weight, 0);
  if (allocations.length > 0) {
    allocations[0].weight = Number((allocations[0].weight + (1 - wSum)).toFixed(3));
  }

  // Métriques simulées cohérentes
  const portDiv = Number(allocations.reduce((a, b) => a + b.weight * b.dividend_yield, 0).toFixed(2));
  const portVol = Number(Math.max(7.5, allocations.reduce((a, b) => a + b.weight * b.volatility, 0) * 0.85).toFixed(2));
  const portCagr = Number(Math.max(4.5, (reinvest_dividends ? portDiv : portDiv * 0.4) + (risk_level === 'elevee' ? 10.5 : risk_level === 'moderee' ? 8.2 : 6.0)).toFixed(2));
  const sharpe = Number(((portCagr - 2.75) / Math.max(1, portVol)).toFixed(2));
  const maxDd = Number((-Math.min(max_drawdown_pct, portVol * 1.15)).toFixed(2));
  const benchmarkCagr = 8.9;

  const curve = [100];
  for (let i = 1; i < 12; i++) {
    const step = (portCagr / 100) / 4;
    const wobble = Math.sin(i * 1.3) * (portVol / 400);
    curve.push(Number((curve[i - 1] * (1 + step + wobble)).toFixed(1)));
  }

  const now = new Date().toISOString();
  const stratName = name || `Stratégie ${risk_level} · ${horizon} (${yield_ratio}% div.)`;
  const slug = `${slugify(stratName)}-${crypto.randomBytes(2).toString('hex')}`;
  const id = `strat_${slug}`;
  const usedSectors = [...new Set(allocations.map((a) => a.sector))];
  const thesis = `Allocation ${author === 'engine' ? 'proposée par le moteur' : 'définie par l’utilisateur'} sur horizon ${horizon}, risque ${risk_level}, drawdown cible <= ${max_drawdown_pct} %, rendement dividendes pondéré ${portDiv} %.`;

  db.prepare(`
    INSERT INTO strategies
    (id, slug, name, author, thesis, horizon, risk_level, sectors_json, constraints_json, allocations_json, status, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposée', 'strategy-engine', 1, ?, ?)
  `).run(
    id, slug, stratName, author, thesis, horizon, risk_level,
    JSON.stringify(usedSectors),
    JSON.stringify({ max_drawdown_pct, target_volatility, sectors, exclusions, yield_ratio, reinvest_dividends }),
    JSON.stringify(allocations),
    now, now
  );

  const runId = `run_${slug}_sim`;
  db.prepare(`
    INSERT INTO strategy_runs
    (id, strategy_slug, period, cagr, volatility, sharpe, max_drawdown, dividend_yield, vs_benchmark, benchmark_name, holdings_json, curve_json, source, schema_version, created, updated)
    VALUES (?, ?, '3A simulé', ?, ?, ?, ?, ?, ?, 'CAC 40 GR', ?, ?, 'strategy-engine', 1, ?, ?)
  `).run(
    runId, slug, portCagr, portVol, sharpe, maxDd, portDiv,
    Number((portCagr - benchmarkCagr).toFixed(2)),
    JSON.stringify(allocations), JSON.stringify(curve), now, now
  );

  if (vault) {
    await vault.upsertNote({
      id,
      type: 'strategy',
      filename: `STRAT--${slug}.md`,
      status: 'proposée',
      links: allocations.map((a) => a.ticker),
      tags: ['strategie', author, risk_level],
      source: { name: 'strategy-engine', url: null, retrieved_at: now },
      autoBody: `# Stratégie — ${stratName}

## Thèse & contraintes
- Statut : **proposée** · Auteur : **${author}** · Horizon : **${horizon}** · Risque : **${risk_level}**
- Drawdown max accepté : ${max_drawdown_pct} % · Part dividende : ${yield_ratio} % · Réinvestissement : ${reinvest_dividends ? 'oui' : 'non'}
- ${thesis}

## Performance simulée (vs CAC 40 GR)
- CAGR estimé : **${portCagr} %** · Volatilité : **${portVol} %** · Sharpe : **${sharpe}** · Max DD : **${maxDd} %** · Dividende : **${portDiv} %**

## Allocation justifiée
${allocations.map((a) => `- [[${a.ticker}]] : **${(a.weight * 100).toFixed(1)} %** — ${a.rationale}`).join('\n')}`,
    });
  }

  return {
    id, slug, name: stratName, author, status: 'proposée', thesis, horizon, risk_level,
    sectors: usedSectors, allocations,
    run: { id: runId, cagr: portCagr, volatility: portVol, sharpe, max_drawdown: maxDd, dividend_yield: portDiv, vs_benchmark: Number((portCagr - benchmarkCagr).toFixed(2)), curve },
  };
}
