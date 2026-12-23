import { isTradingDay } from '../../src/engine/exchangeCalendar.js';
import { openDatabase } from '../../src/db/database.js';
import { migrateUp } from '../../src/db/migrator.js';

/** Base en mémoire migrée et séries d'essai déterministes (source « fixture: ») : jamais une donnée applicative. */
export function freshDb() { const db = openDatabase(':memory:'); migrateUp(db); return db; }

export function sessions(count, end) {
  const out = [];
  for (let t = Date.parse(`${end}T12:00:00Z`); out.length < count; t -= 86_400_000) { const day = new Date(t).toISOString().slice(0, 10); if (isTradingDay('PA', day)) out.unshift(day); }
  return out;
}
export function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }

/** ISIN d'un pays fictif : aucune taxe d'achat, sauf dans les tests 164 qui en choisissent un autre. */
export function addCompany(db, ticker, { sector = 'Industrie', currency = 'EUR', watchlist = 1, isin = 'XF0000000000' } = {}) {
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, isin, watchlist, source, created, updated) VALUES (?, ?, ?, ?, 'FR', ?, ?, ?, 'fixture:societe', 'x', 'x')").run(`co_${ticker}`, ticker, `Société ${ticker}`, sector, currency, isin, watchlist);
}
export function addBar(db, ticker, date, { open, high, low, close, volume = 1_000_000, source = 'fixture:cours' }) {
  const o = open ?? close;
  db.prepare(`INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', 'x')`)
    .run(`q_${ticker}_${date}`, ticker, date, o, high ?? Math.max(o, close) * 1.01, low ?? Math.min(o, close) * 0.99, close, volume, source);
}
/** Marche aléatoire déterministe ; `drift` et `vol` journaliers, `market` partagé entre titres si fourni. */
export function addSeries(db, ticker, days, { price = 50, drift = 0, vol = 0.01, seed = 1, volume = 1_000_000, market = null, beta = 0 } = {}) {
  const rand = rng(seed); let close = price;
  days.forEach((date, i) => {
    const open = close;
    close = Math.max(0.5, close * (1 + drift + (rand() - 0.5) * 2 * vol + (market ? market[i] * beta : 0)));
    addBar(db, ticker, date, { open, close, volume });
  });
  return close;
}
