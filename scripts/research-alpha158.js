#!/usr/bin/env node
/**
 * Étude Alpha158 sur l'univers réel : IC et rank IC transversaux de chacun des 157 facteurs
 * (expressions Qlib, src/engine/research/alpha158.js) contre le rendement futur.
 *
 * Protocole (lecture seule de la base) :
 * - univers : sociétés dont les cours ne proviennent pas d'une source de démonstration, avec au
 *   moins `--min-bars` séances sur la période ;
 * - étiquette sans anticipation, convention Qlib : rendement de t+1 à t+1+h (le signal calculé
 *   à la clôture t n'est exploitable qu'à partir de t+1) ;
 * - dates d'observation espacées de h séances (étiquettes sans chevauchement) ;
 * - IC moyen, ICIR, t de Student (IC / (σ/√n)) et correction de Benjamini-Hochberg sur les
 *   157 tests (FDR 10 %).
 *
 * Résultat : JSON dans data/research-artifacts/ et note de recherche dans le vault (upsertNote).
 * Limites : univers actuel (biais du survivant), coûts ignorés, descriptif — pas un signal validé.
 *
 * Usage : node scripts/research-alpha158.js [--years 3] [--horizon 5] [--min-bars 300] [--no-vault]
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isMain } from '../src/cli/isMain.js';
import { config, ROOT_DIR } from '../src/config.js';
import { computeAlpha158 } from '../src/engine/research/alpha158.js';
import { calcIc } from '../src/engine/research/factorAnalytics.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : fallback;
};
const YEARS = arg('years', 3);
const HORIZON = arg('horizon', 5);
const MIN_BARS = arg('min-bars', 300);
const WRITE_VAULT = !process.argv.includes('--no-vault');
const WARMUP = 70; // fenêtre max (60) + marge pour Ref(...,1)

/** Fonction de répartition normale (Abramowitz-Stegun 7.1.26), pour une p-valeur bilatérale approchée. */
function normalCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

function benjaminiHochberg(pValues, q = 0.10) {
  const order = pValues.map((p, i) => [p, i]).filter(([p]) => Number.isFinite(p)).sort((a, b) => a[0] - b[0]);
  const m = order.length;
  let cutoff = -1;
  order.forEach(([p], k) => { if (p <= ((k + 1) / m) * q) cutoff = k; });
  const accepted = new Set(order.slice(0, cutoff + 1).map(([, i]) => i));
  return pValues.map((_, i) => accepted.has(i));
}

export function runAlpha158Study(db, { years = YEARS, horizon = HORIZON, minBars = MIN_BARS } = {}) {
  const end = db.prepare('SELECT max(date) AS d FROM quotes_daily').get().d;
  if (!end) throw new Error('Aucun cours en base.');
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - years);
  const start = startDate.toISOString().slice(0, 10);
  const loadFrom = new Date(startDate.getTime() - 140 * 86_400_000).toISOString().slice(0, 10);

  const tickers = db.prepare(`SELECT q.ticker, COUNT(*) AS n FROM quotes_daily q
    WHERE q.date BETWEEN ? AND ? AND q.close > 0 AND q.source NOT LIKE 'seed:%' AND q.source NOT LIKE '%demo%'
    GROUP BY q.ticker HAVING n >= ? ORDER BY q.ticker`).all(start, end, minBars).map((r) => r.ticker);
  const barsStmt = db.prepare('SELECT date, open, high, low, close, volume FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? AND close > 0 ORDER BY date ASC');

  // Calendrier commun : séances présentes pour au moins la moitié de l'univers, une sur `horizon`.
  const counts = new Map();
  const perTicker = new Map();
  for (const ticker of tickers) {
    const bars = barsStmt.all(ticker, loadFrom, end).map((b) => ({
      date: b.date, close: b.close,
      open: b.open > 0 ? b.open : null, high: b.high > 0 ? b.high : null, low: b.low > 0 ? b.low : null,
      volume: Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : null,
    }));
    perTicker.set(ticker, bars);
    for (const b of bars) if (b.date >= start) counts.set(b.date, (counts.get(b.date) || 0) + 1);
  }
  const calendar = [...counts.entries()].filter(([, n]) => n >= tickers.length / 2).map(([d]) => d).sort();
  const sampleDates = calendar.filter((_, i) => i % horizon === 0).slice(0, -2); // dernières dates sans étiquette complète
  const sampleIndex = new Map(sampleDates.map((d, i) => [d, i]));

  let names = null;
  let panels = null; // panels[f][dateIndex] = items[]
  const latest = new Map(); // ticker -> valeurs des facteurs à la dernière séance commune (instantané)
  for (const ticker of tickers) {
    const bars = perTicker.get(ticker);
    if (bars.length < WARMUP + horizon + 2) continue;
    const { names: featureNames, columns } = computeAlpha158(bars);
    if (!names) {
      names = featureNames;
      panels = names.map(() => sampleDates.map(() => []));
    }
    for (let t = WARMUP; t < bars.length - horizon - 1; t += 1) {
      const di = sampleIndex.get(bars[t].date);
      if (di === undefined) continue;
      const entry = bars[t + 1].close;
      const exit = bars[t + 1 + horizon].close;
      const label = exit / entry - 1;
      if (!Number.isFinite(label)) continue;
      names.forEach((name, f) => {
        const pred = columns[name][t];
        if (Number.isFinite(pred)) panels[f][di].push({ id: ticker, pred, label });
      });
    }
    const lastIndex = bars.length - 1;
    if (bars[lastIndex].date === end) latest.set(ticker, names.map((name) => columns[name][lastIndex]));
    perTicker.delete(ticker);
  }
  if (!names) throw new Error('Univers insuffisant pour l’étude.');

  const rows = names.map((name, f) => {
    const panel = sampleDates.map((date, i) => ({ date, items: panels[f][i] }));
    const ic = calcIc(panel, { minNames: 30 });
    const n = ic.rankIc.filter(Number.isFinite).length;
    const tStat = ic.rankIcStd > 0 && n > 1 ? ic.rankIcMean / (ic.rankIcStd / Math.sqrt(n)) : null;
    const pValue = tStat === null ? null : 2 * (1 - normalCdf(Math.abs(tStat)));
    return { factor: name, dates: n, ic_mean: ic.icMean, rank_ic_mean: ic.rankIcMean, rank_icir: ic.rankIcir, t_stat: tStat, p_value: pValue };
  });
  const significant = benjaminiHochberg(rows.map((r) => r.p_value ?? NaN), 0.10);
  rows.forEach((r, i) => { r.fdr_10pct = significant[i]; });
  rows.sort((a, b) => Math.abs(b.t_stat ?? 0) - Math.abs(a.t_stat ?? 0));
  // Instantané : percentile transversal (rang moyen, 0–100) de chaque société à la dernière séance,
  // pour les 8 familles significatives au |t| le plus élevé. Le sens de l'IC indique quel extrême
  // a été historiquement associé à un rendement relatif supérieur — descriptif, non prédictif.
  // Une seule fenêtre par famille (MIN5 et MIN10 mesurent presque la même chose).
  const seenFamilies = new Set();
  const snapshotFactors = rows.filter((r) => r.fdr_10pct).filter((r) => {
    const family = r.factor.replace(/\d+$/, '');
    if (seenFamilies.has(family)) return false;
    seenFamilies.add(family);
    return true;
  }).slice(0, 8).map((r) => r.factor);
  const percentiles = {};
  for (const factor of snapshotFactors) {
    const f = names.indexOf(factor);
    const values = [...latest.entries()].map(([ticker, v]) => [ticker, v[f]]).filter(([, v]) => Number.isFinite(v)).sort((a, b) => a[1] - b[1]);
    let i = 0;
    while (i < values.length) {
      let j = i;
      while (j + 1 < values.length && values[j + 1][1] === values[i][1]) j += 1;
      const pct = values.length > 1 ? (((i + j) / 2) / (values.length - 1)) * 100 : 50;
      for (let k = i; k <= j; k += 1) (percentiles[values[k][0]] ||= {})[factor] = Math.round(pct * 10) / 10;
      i = j + 1;
    }
  }
  return {
    generated_at: new Date().toISOString(),
    protocol: { start, end, years, horizon_sessions: horizon, label: `close[t+1+${horizon}] / close[t+1] - 1`, sampling: `une séance sur ${horizon}`, min_names_per_date: 30, fdr: 'Benjamini-Hochberg 10 %' },
    universe: { tickers: tickers.length, sample_dates: sampleDates.length },
    factors: rows,
    snapshot: { date: end, factors: snapshotFactors, tickers: latest.size, percentiles },
    limitations: [
      'Univers des sociétés actuellement suivies : biais du survivant.',
      'Coûts de transaction, liquidité et capacité ignorés.',
      'Facteurs de retour à la moyenne (MIN, RESI, KLEN) possiblement gonflés par le rebond acheteur-vendeur des petites valeurs peu liquides.',
      'Les 157 facteurs sont fortement corrélés entre eux : les tests ne sont pas indépendants.',
      'Statistique descriptive : un facteur significatif ici n’est pas un signal validé hors échantillon.',
    ],
  };
}

const fmt = (v, d = 4) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));

export function studyMarkdown(study) {
  const top = study.factors.slice(0, 20);
  const nSig = study.factors.filter((r) => r.fdr_10pct).length;
  return `# Étude Alpha158 — IC transversal sur l'univers réel

- Période : ${study.protocol.start} → ${study.protocol.end} · horizon ${study.protocol.horizon_sessions} séances · ${study.universe.tickers} sociétés · ${study.universe.sample_dates} dates d'observation
- Étiquette : \`${study.protocol.label}\` (sans anticipation) · échantillonnage : ${study.protocol.sampling}
- Facteurs significatifs après correction ${study.protocol.fdr} : **${nSig} / ${study.factors.length}**

## 20 facteurs au |t| le plus élevé (rank IC)

| Facteur | Rank IC moyen | Rank ICIR | t | p | FDR 10 % |
|---|---|---|---|---|---|
${top.map((r) => `| ${r.factor} | ${fmt(r.rank_ic_mean)} | ${fmt(r.rank_icir, 3)} | ${fmt(r.t_stat, 2)} | ${fmt(r.p_value, 4)} | ${r.fdr_10pct ? 'oui' : 'non'} |`).join('\n')}

## Limites
${study.limitations.map((l) => `- ${l}`).join('\n')}

Source : \`scripts/research-alpha158.js\`, facteurs \`src/engine/research/alpha158.js\` (expressions Qlib, MIT).`;
}

if (isMain(import.meta.url)) {
  const t0 = performance.now();
  const db = new DatabaseSync(config.dbPath, { readOnly: true });
  const study = runAlpha158Study(db);
  db.close();
  const outDir = path.join(ROOT_DIR, 'data', 'research-artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `alpha158-ic-${study.protocol.end}.json`);
  fs.writeFileSync(outFile, JSON.stringify(study, null, 2));
  const md = studyMarkdown(study);
  console.log(md);
  console.log(`\nRésultat : ${path.relative(ROOT_DIR, outFile)} (${Math.round(performance.now() - t0)} ms)`);
  if (WRITE_VAULT) {
    const { ObsidianVaultClient } = await import('../src/vault/vaultClient.js');
    const vault = new ObsidianVaultClient({ vaultPath: config.vaultPath, backupDir: config.vaultBackupDir });
    await vault.upsertNote({
      id: 'research_alpha158_ic', type: 'research', folder: '11_Apprentissage', filename: 'RECHERCHE--Alpha158-IC.md',
      sectionName: 'research', status: 'active', links: [], tags: ['recherche', 'alpha158', 'facteurs'],
      source: { name: 'scripts/research-alpha158.js', url: null, retrieved_at: study.generated_at },
      autoBody: md,
    });
    console.log('Note du vault : 11_Apprentissage/RECHERCHE--Alpha158-IC.md');
  }
}
