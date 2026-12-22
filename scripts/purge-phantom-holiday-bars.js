#!/usr/bin/env node
/**
 * Barres fantômes de jour férié déjà stockées (TD-018) : recensement, puis suppression sur demande.
 *
 * Une barre est fantôme si elle tombe un jour férié de sa place (src/engine/exchangeCalendar.js) ET si
 * elle est plate (O = H = L = C) avec un volume nul ou absent : recopie de la clôture précédente par le
 * fournisseur. Les barres de jour férié avec volume ou amplitude réels ne sont jamais supprimées (listées).
 *
 * Par défaut : simulation, lecture seule. `--apply` : sauvegarde SQLite vérifiée par un essai de
 * restauration, puis suppression transactionnelle. Service arrêté recommandé (un seul écrivain).
 *
 * Usage : node scripts/purge-phantom-holiday-bars.js [--apply] [--db <chemin>] [--json]
 */
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isMain } from '../src/cli/isMain.js';
import { config } from '../src/config.js';
import { backupDatabase, verifyRestore } from '../src/db/backup.js';
import { exchangeOf } from '../src/engine/marketQuotes.js';
import { holidayName, isTradingDay } from '../src/engine/exchangeCalendar.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const json = args.includes('--json');
const dbIndex = args.indexOf('--db');
const dbPath = path.resolve(dbIndex >= 0 ? args[dbIndex + 1] : config.dbPath);

/** Recense les barres de jour férié d'une base ouverte. */
export function scanHolidayBars(db) {
  const rows = db.prepare(`SELECT id, ticker, date, open, high, low, close, volume, source FROM quotes_daily
    WHERE CAST(strftime('%w', date) AS INTEGER) BETWEEN 1 AND 5 ORDER BY date, ticker`).all();
  const phantom = [];
  const suspicious = [];
  for (const row of rows) {
    const exchange = exchangeOf(row.ticker);
    if (!exchange || isTradingDay(exchange, row.date)) continue;
    const prices = [row.open, row.high, row.low, row.close].filter((v) => v !== null);
    const flat = prices.every((v) => v === row.close);
    const noVolume = row.volume === null || row.volume === 0;
    (flat && noVolume ? phantom : suspicious).push({ ...row, exchange, holiday: holidayName(exchange, row.date) });
  }
  return { phantom, suspicious };
}

function summarize(list) {
  const byDate = new Map();
  for (const row of list) {
    const key = `${row.date} ${row.exchange} (${row.holiday})`;
    byDate.set(key, (byDate.get(key) || 0) + 1);
  }
  return Object.fromEntries(byDate);
}

async function main() {
  const db = new DatabaseSync(dbPath, apply ? {} : { readOnly: true });
  try {
    const { phantom, suspicious } = scanHolidayBars(db);
    const report = {
      database: dbPath,
      mode: apply ? 'apply' : 'dry-run',
      phantom_bars: phantom.length,
      phantom_by_date: summarize(phantom),
      suspicious_holiday_bars_kept: suspicious.length,
      suspicious_by_date: summarize(suspicious),
      backup: null,
      deleted: 0,
    };
    if (apply && phantom.length) {
      const backup = await backupDatabase(db, path.join(config.vaultBackupDir, 'sqlite'));
      report.backup = { path: backup.path, restore_test: verifyRestore(backup.path) };
      const del = db.prepare('DELETE FROM quotes_daily WHERE id = ? AND (volume IS NULL OR volume = 0)');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const row of phantom) report.deleted += del.run(row.id).changes;
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
    if (json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Barres fantômes de jour férié : ${report.phantom_bars} (${report.mode})`);
      for (const [key, n] of Object.entries(report.phantom_by_date)) console.log(`  ${key} : ${n}`);
      console.log(`Barres de jour férié avec volume ou amplitude (conservées, à examiner) : ${report.suspicious_holiday_bars_kept}`);
      for (const [key, n] of Object.entries(report.suspicious_by_date)) console.log(`  ${key} : ${n}`);
      if (report.backup) console.log(`Sauvegarde vérifiée : ${report.backup.path} ; ${report.deleted} lignes supprimées.`);
      else if (!apply && report.phantom_bars) console.log('Simulation : relancer avec --apply (service arrêté) pour supprimer après sauvegarde vérifiée.');
    }
  } finally {
    db.close();
  }
}

if (isMain(import.meta.url)) {
  main().catch((err) => {
    console.error(`Erreur : ${err.message}`);
    process.exitCode = 1;
  });
}
