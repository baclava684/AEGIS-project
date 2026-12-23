import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  SUPPORTED_EXCHANGES, earlyCloseTime, easterSunday, exchangeHolidays, holidayName, isTradingDay, nextTradingDay, previousTradingDay, tradingDaysBetween,
} from '../src/engine/exchangeCalendar.js';
import { expectedClosingDate, hasVerifiedClose, isSessionDate } from '../src/engine/marketQuotes.js';
import { dropPhantomHolidayBars, parseYahooHistory } from '../src/ingestion/quoteHistory.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { scanHolidayBars } from '../scripts/purge-phantom-holiday-bars.js';

test('Pâques grégorien : dates connues', () => {
  for (const [year, date] of [[2019, '2019-04-21'], [2020, '2020-04-12'], [2024, '2024-03-31'], [2025, '2025-04-20'], [2026, '2026-04-05'], [2027, '2027-03-28'], [2038, '2038-04-25']]) {
    assert.equal(easterSunday(year), date, String(year));
  }
  assert.throws(() => easterSunday(1500), RangeError);
});

test('Euronext Paris/Amsterdam : jours fériés publiés et séances écourtées', () => {
  // Calendrier Euronext 2024 : 1er janvier, 29 mars, 1er avril, 1er mai, 25 et 26 décembre.
  assert.deepEqual(Object.keys(exchangeHolidays('PA', 2024)), ['2024-01-01', '2024-03-29', '2024-04-01', '2024-05-01', '2024-12-25', '2024-12-26']);
  assert.deepEqual(exchangeHolidays('AS', 2024), exchangeHolidays('PA', 2024));
  // 2022 : 1er janvier un samedi (pas de report sur Euronext), 1er mai un dimanche, 25 décembre un dimanche.
  assert.deepEqual(Object.keys(exchangeHolidays('PA', 2022)), ['2022-04-15', '2022-04-18', '2022-12-26']);
  assert.equal(isTradingDay('PA', '2024-07-14'), false, 'dimanche');
  assert.equal(isTradingDay('PA', '2025-07-14'), true, 'fête nationale : Euronext ouvert');
  assert.equal(isTradingDay('PA', '2025-08-15'), true, 'Assomption : Euronext Paris ouvert');
  assert.equal(holidayName('PA', '2026-04-03'), 'Vendredi saint');
  assert.deepEqual(earlyCloseTime('PA', '2026-12-24'), { hour: 14, minute: 5 });
  assert.deepEqual(earlyCloseTime('PA', '2026-12-31'), { hour: 14, minute: 5 });
  assert.equal(earlyCloseTime('PA', '2026-12-23'), null);
  assert.equal(earlyCloseTime('PA', '2026-12-25'), null, 'jour férié : pas de séance du tout');
});

test('Xetra, Borsa Italiana, LSE : règles propres et jours de substitution', () => {
  assert.equal(isTradingDay('DE', '2024-12-24'), false);
  assert.equal(isTradingDay('DE', '2024-12-31'), false);
  assert.equal(isTradingDay('DE', '2024-10-03'), true, 'Jour de l’unité : Xetra ouvert');
  assert.equal(holidayName('MI', '2024-08-15'), 'Ferragosto');
  // LSE : Noël 2021 un samedi → lundi 27 et mardi 28 ; Noël 2022 un dimanche → lundi 26 (Boxing) et mardi 27.
  assert.ok(['2021-12-27', '2021-12-28'].every((d) => !isTradingDay('L', d)));
  assert.ok(['2022-12-26', '2022-12-27'].every((d) => !isTradingDay('L', d)));
  // Nouvel an 2022 un samedi → lundi 3 janvier ; jours fériés de mai : premier et dernier lundi.
  assert.equal(isTradingDay('L', '2022-01-03'), false);
  assert.equal(isTradingDay('L', '2024-05-06'), false);
  assert.equal(isTradingDay('L', '2024-05-27'), false);
  assert.equal(isTradingDay('L', '2024-08-26'), false);
  // Exceptions : 2020 (8 mai au lieu du 4 mai), 2022 (2-3 juin au lieu du 30 mai, 19 septembre), 2023 (8 mai).
  assert.equal(isTradingDay('L', '2020-05-08'), false);
  assert.equal(isTradingDay('L', '2020-05-04'), true, 'jour férié déplacé');
  assert.equal(isTradingDay('L', '2022-05-30'), true, 'jour férié déplacé');
  for (const d of ['2022-06-02', '2022-06-03', '2022-09-19', '2023-05-08']) assert.equal(isTradingDay('L', d), false, d);
  assert.deepEqual(earlyCloseTime('L', '2024-12-24'), { hour: 12, minute: 30 });
  assert.deepEqual(SUPPORTED_EXCHANGES, ['PA', 'AS', 'DE', 'MI', 'L', 'US']);
  assert.throws(() => exchangeHolidays('NY', 2024), /Unsupported exchange/);
  assert.throws(() => isTradingDay('PA', '2024-02-30'), /[Ii]nvalid/);
});

test('Navigation entre séances', () => {
  assert.equal(nextTradingDay('PA', '2026-04-03'), '2026-04-07', 'Vendredi saint → week-end → lundi de Pâques → mardi');
  assert.equal(previousTradingDay('PA', '2026-04-06'), '2026-04-02');
  assert.equal(nextTradingDay('PA', '2026-12-25'), '2026-12-28');
  assert.equal(nextTradingDay('PA', '2026-12-23'), '2026-12-23');
  assert.equal(tradingDaysBetween('PA', '2026-12-23', '2026-12-31'), 5, '24, 28, 29, 30 et 31 décembre (25 férié, 26-27 week-end)');
  assert.equal(tradingDaysBetween('PA', '2026-12-31', '2026-12-23'), 0);
});

test('Échéances et attestations : jours fériés sautés, séance écourtée respectée, place inconnue inchangée', () => {
  assert.equal(expectedClosingDate('2026-12-25', { ticker: 'MC.PA' }), '2026-12-28');
  assert.equal(expectedClosingDate('2026-04-03', { ticker: 'MC.PA' }), '2026-04-07');
  assert.equal(expectedClosingDate('2026-12-25'), '2026-12-25', 'sans place : comportement historique (week-end seul)');
  assert.equal(expectedClosingDate('2026-12-26', { ticker: 'NESN.SW' }), '2026-12-28', 'place non prise en charge : week-end seul');
  assert.equal(isSessionDate('MC.PA', '2026-12-25'), false);
  assert.equal(isSessionDate('NESN.SW', '2026-12-25'), true);
  const attested = (date, verifiedAt) => hasVerifiedClose({ ticker: 'MC.PA', date, source: 'live:quotes_primary', close_verified_at: verifiedAt, close_verification: 'relevé test' }, { now: new Date('2027-01-05T00:00:00Z') });
  assert.equal(attested('2026-12-24', '2026-12-24T14:30:00Z'), true, 'clôture 14:05 CET + 1 h = 14:05 UTC');
  assert.equal(attested('2026-12-24', '2026-12-24T13:30:00Z'), false, 'moins d’une heure après la clôture écourtée');
  assert.equal(attested('2026-12-23', '2026-12-23T14:30:00Z'), false, 'séance normale : 17:30 CET + 1 h');
  assert.equal(attested('2026-12-25', '2026-12-25T20:00:00Z'), false, 'aucune clôture attestable un jour férié');
});

test('Barres fantômes : écartées à l’ingestion, barres de jour férié réelles conservées et signalées', () => {
  const bar = (date, close, extra = {}) => ({ ticker: 'MC.PA', date, open: close, high: close, low: close, close, volume: 0, ...extra });
  const out = dropPhantomHolidayBars([
    bar('2019-12-24', 414.1, { open: 413, high: 415.5, low: 412.5, volume: 65511 }),
    bar('2019-12-25', 414.1),
    bar('2019-12-26', 414.1, { volume: 12 }),
    bar('2019-12-27', 417.6, { open: 417, high: 419.45, low: 415.2, volume: 364536 }),
  ], 'MC.PA');
  assert.deepEqual(out.bars.map((b) => b.date), ['2019-12-24', '2019-12-26', '2019-12-27']);
  assert.deepEqual(out.dropped, ['2019-12-25']);
  assert.deepEqual(out.suspicious, ['2019-12-26'], 'volume réel un jour férié : conservé, signalé');
  assert.deepEqual(dropPhantomHolidayBars([bar('2019-12-25', 1)], 'NESN.SW').dropped, [], 'place inconnue : aucun filtrage');
  // Parseur Yahoo : la barre du 25 décembre recopiée par le fournisseur disparaît.
  const ts = (date) => Date.parse(`${date}T08:00:00Z`) / 1000;
  const payload = { chart: { result: [{ meta: { currency: 'EUR' }, timestamp: ['2019-12-24', '2019-12-25', '2019-12-27'].map(ts),
    indicators: { quote: [{ open: [413, 414.1, 417], high: [415.5, 414.1, 419.45], low: [412.5, 414.1, 415.2], close: [414.1, 414.1, 417.6], volume: [65511, 0, 364536] }] } }] } };
  const parsed = parseYahooHistory(payload, 'MC.PA', { now: new Date('2020-01-10T00:00:00Z') });
  assert.deepEqual(parsed.bars.map((b) => b.date), ['2019-12-24', '2019-12-27']);
  assert.deepEqual(parsed.holiday_bars, { dropped: ['2019-12-25'], suspicious: [] });
});

test('Purge des barres fantômes stockées : recensement exact, barres réelles intactes', () => {
  const db = openDatabase(':memory:');
  try {
    migrateUp(db);
    const company = db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'T', 'FR', 'EUR', 0, 'fixture:test', 'x', 'x')");
    for (const [id, ticker] of [['c1', 'MC.PA'], ['c2', 'OR.PA'], ['c3', 'NESN.SW']]) company.run(id, ticker, ticker);
    const q = db.prepare('INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    q.run('q1', 'MC.PA', '2019-12-24', 413, 415.5, 412.5, 414.1, 65511, 'quotes_history:yahoo-chart', 'x', 'x');
    q.run('q2', 'MC.PA', '2019-12-25', 414.1, 414.1, 414.1, 414.1, 0, 'quotes_history:yahoo-chart', 'x', 'x');
    q.run('q3', 'OR.PA', '2019-12-25', 264.5, 266, 263, 264.5, 0, 'quotes_history:yahoo-chart', 'x', 'x');
    q.run('q4', 'NESN.SW', '2019-12-25', 1, 1, 1, 1, 0, 'quotes_history:yahoo-chart', 'x', 'x');
    const { phantom, suspicious } = scanHolidayBars(db);
    assert.deepEqual(phantom.map((r) => r.id), ['q2']);
    assert.deepEqual(suspicious.map((r) => r.id), ['q3'], 'amplitude réelle : conservée pour examen');
  } finally { closeDatabase(db); }
});

test('Vérification empirique : calendrier Euronext Paris contre les séances réellement cotées en base', { skip: !fs.existsSync('data/aegis.db') && 'base locale absente' }, () => {
  const db = new DatabaseSync(path.resolve('data/aegis.db'), { readOnly: true });
  try {
    const rows = db.prepare(`SELECT date, COUNT(DISTINCT ticker) AS n FROM quotes_daily WHERE ticker LIKE '%.PA'
      AND source NOT LIKE 'seed:%' AND source NOT LIKE '%demo%' AND NOT (volume = 0 AND open = close AND high = close AND low = close)
      GROUP BY date`).all();
    if (rows.length < 1000) return; // base de démonstration : rien à vérifier
    const quoted = new Map(rows.map((r) => [r.date, r.n]));
    const from = rows[0].date;
    const to = rows.at(-1).date;
    const holidaysQuoted = [];
    const sessionsMissing = [];
    for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const day = d.toISOString().slice(0, 10);
      if ([0, 6].includes(d.getUTCDay())) continue;
      const trading = isTradingDay('PA', day);
      if (!trading && quoted.has(day)) holidaysQuoted.push(day);
      if (trading && !quoted.has(day)) sessionsMissing.push(day);
    }
    assert.deepEqual(holidaysQuoted, [], 'aucune séance réelle un jour férié calculé');
    assert.deepEqual(sessionsMissing, [], 'chaque jour ouvré sans cotation est un jour férié calculé');
  } finally { db.close(); }
});
