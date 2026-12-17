import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { eligibleUniverseCompanies } from '../src/engine/strategies.js';

// Séries d'essai déterministes : jeu de test, jamais une donnée applicative.
function seed(db, ticker, { n = 800, jumpAt = null, volume = 100_000, price = 50 } = {}) {
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES (?, ?, ?, 'Non classé', 'FR', 'EUR', 0, 'test', 'x', 'x')").run(`co_${ticker}`, ticker, ticker);
  const ins = db.prepare("INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, 'test:fixture', 'x', 'x')");
  const d = new Date('2022-01-03T00:00:00Z');
  for (let i = 0; i < n; i += 1) {
    d.setUTCDate(d.getUTCDate() + 1);
    const close = (jumpAt !== null && i >= n - jumpAt ? price * 100 : price) * (1 + 0.001 * Math.sin(i));
    ins.run(`q_${ticker}_${i}`, ticker, d.toISOString().slice(0, 10), close, volume);
  }
}

test('Univers : seules les séries longues, continues et liquides alimentent une allocation', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    seed(db, 'GOOD.PA');                                // 50 € × 100 000 = 5 M€/jour
    seed(db, 'SHORT.PA', { n: 300 });                   // historique trop court
    seed(db, 'JUMP.PA', { jumpAt: 100 });               // regroupement ×100 non ajusté
    seed(db, 'ILLIQ.PA', { volume: 1_000 });            // 50 k€/jour
    assert.deepEqual(eligibleUniverseCompanies(db).map((c) => c.ticker), ['GOOD.PA']);
  } finally { closeDatabase(db); }
});
