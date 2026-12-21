#!/usr/bin/env node
/**
 * Audit de biais des colonnes de Méridien (indicateurs techniques + Alpha158) :
 * anticipation (look-ahead) et sensibilité à l'amorçage des indicateurs récursifs.
 * Méthode : src/engine/research/biasAudit.js (protocole inspiré de freqtrade, réimplémenté).
 *
 * Données : cours éligibles du titre `--ticker` en base (lecture seule) ; à défaut, série
 * synthétique déterministe (jeu de contrôle, jamais une donnée applicative).
 * Sortie : tableau texte ; code de sortie 1 si une anticipation est détectée.
 *
 * Usage : node scripts/audit-bias.js [--ticker MC.PA] [--bars 1000] [--json]
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../src/config.js';
import { auditMeridienFeatures, formatRecursiveTable } from '../src/engine/research/biasAudit.js';

const argValue = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? null : null;
};
const TICKER = argValue('ticker');
const BARS = Number(argValue('bars') ?? 1000);

function syntheticBars(n, seed = 20261221) {
  let x = seed;
  const rand = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  let close = 100;
  return Array.from({ length: n }, (_, i) => {
    const open = close;
    close *= Math.exp((rand() - 0.5) * 0.03);
    return { date: `synthetique-${i}`, open, high: Math.max(open, close) * 1.004, low: Math.min(open, close) * 0.996, close, volume: 1e6 * (0.5 + rand()) };
  });
}

function loadBars(ticker, limit) {
  if (!ticker || !fs.existsSync(config.dbPath)) return null;
  const db = new DatabaseSync(config.dbPath, { readOnly: true });
  try {
    const rows = db.prepare(`SELECT date, open, high, low, close, volume FROM quotes_daily
      WHERE ticker = ? AND close > 0 AND source NOT LIKE 'seed:%' AND source NOT LIKE '%demo%'
      ORDER BY date DESC LIMIT ?`).all(ticker, limit);
    return rows.reverse().map((b) => ({
      date: b.date, close: b.close,
      open: b.open > 0 ? b.open : null, high: b.high > 0 ? b.high : null, low: b.low > 0 ? b.low : null,
      volume: Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : null,
    }));
  } finally {
    db.close();
  }
}

const real = loadBars(TICKER, BARS);
const bars = real && real.length >= 200 ? real : syntheticBars(BARS);
const source = bars === real ? `base (${TICKER})` : 'série synthétique de contrôle';
const result = auditMeridienFeatures(bars);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ source, ...result }, null, 2));
} else {
  console.log(`Audit de biais ${result.version} — ${bars.length} séances, ${source}\n`);
  for (const [family, audit] of Object.entries(result.families)) {
    console.log(`## ${family}`);
    console.log(`Anticipation : ${audit.biasedColumns.length ? `DÉTECTÉE (${audit.biasedColumns.join(', ')})` : 'aucune'} sur ${audit.lookahead.columns.length} colonnes, ${audit.lookahead.checkpoints.length} points de contrôle.`);
    console.log(`Colonnes sensibles à l'amorçage (> 0,1 %) : ${audit.recursiveColumns.length}`);
    if (family === 'technical') console.log(`\n${formatRecursiveTable(audit.recursive)}`);
    console.log('');
  }
}
process.exitCode = result.biased ? 1 : 0;
