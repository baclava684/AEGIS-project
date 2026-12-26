/**
 * Tests des contraintes de risque de `proposeStrategy`.
 *
 * Deux défauts corrigés le 2026-12-03 sont épinglés ici :
 *
 * 1. **Sens de l'ajustement de drawdown** — une cible de drawdown plus serrée
 *    doit réduire le plafond de position, pas l'augmenter.
 * 2. **Corrélation alignée sur les dates** — deux séries de longueurs
 *    différentes doivent être corrélées sur leurs dates communes, pas par
 *    indice (un appariement par indice peut rapporter +1 là où la
 *    corrélation réelle est −1).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { proposeStrategy } from '../src/engine/strategies.js';
import { correlationBetween } from '../src/engine/portfolio.js';
import { simpleReturns } from '../src/engine/statistics.js';

const DAY_MS = 86400000;

function businessDates(count, end = '2026-11-30') {
  const dates = [];
  let cursor = Date.parse(`${end}T00:00:00Z`);
  while (dates.length < count) {
    const day = new Date(cursor).getUTCDay();
    if (day !== 0 && day !== 6) dates.unshift(new Date(cursor).toISOString().slice(0, 10));
    cursor -= DAY_MS;
  }
  return dates;
}

function createDatabase() {
  const db = openDatabase(':memory:');
  migrateUp(db);
  seedDatabase(db);
  // Les sociétés de démonstration ont des cours non attestés : on les retire
  // pour que le pool ne contienne que les séries vérifiées du test.
  db.exec('DELETE FROM quotes_daily; DELETE FROM companies;');
  return db;
}

function insertCompany(db, ticker, sector) {
  db.prepare(`INSERT INTO companies (id, ticker, name, sector, country, currency, market_cap, source, created, updated)
    VALUES (?, ?, ?, ?, 'FR', 'EUR', 1000000000, 'test:verified', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`).run(`co_${ticker}`, ticker, ticker, sector);
}

function insertQuotes(db, ticker, dates, priceAt) {
  const insert = db.prepare(`INSERT INTO quotes_daily (id, ticker, date, close, volume, source, close_verified_at, close_verification, created, updated)
    VALUES (?, ?, ?, ?, 1000, 'test:verified', ?, 'Clôture de test attestée', ?, ?)`);
  for (const date of dates) {
    // Clôture vérifiée le lendemain à 20:00 UTC, soit plus d'une heure après
    // la clôture de Paris (17:30) — exigence de `hasVerifiedClose`.
    const verifiedAt = `${new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)}T20:00:00Z`;
    insert.run(`q_${ticker}_${date}`, ticker, date, Number(priceAt(date).toFixed(4)), verifiedAt, `${date}T20:00:00Z`, `${date}T20:00:00Z`);
  }
}

function setupPool(db, { count = 6, sectors = 3 } = {}) {
  const dates = businessDates(80);
  const tickers = [];
  for (let index = 0; index < count; index += 1) {
    const ticker = `T${index}.PA`;
    tickers.push(ticker);
    insertCompany(db, ticker, `Secteur${index % sectors}`);
    // Trajectoires distinctes, déterministes, sans dépendance commune.
    insertQuotes(db, ticker, dates, (date) => {
      const day = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / DAY_MS);
      return 100 * Math.exp(0.0004 * day + 0.03 * Math.sin(day / (3 + index)) + 0.002 * index);
    });
  }
  return { tickers, dates };
}

test('contrainte de drawdown : une cible plus serrée réduit le plafond de position', async () => {
  const db = createDatabase();
  setupPool(db);
  const caps = [];
  for (const maxDrawdown of [5, 10, 14, 15, 25, 35]) {
    const strategy = await proposeStrategy(db, null, { risk_level: 'moderee', max_drawdown_pct: maxDrawdown, yield_ratio: 40 });
    const constraints = strategy.run.methodology.risk_constraints;
    assert.equal(constraints.requested.max_drawdown_pct, maxDrawdown);
    caps.push({ maxDrawdown, requested: constraints.requested.position_cap_pct, applied: constraints.applied.position_cap_pct });
    // Le plafond **appliqué** doit être respecté par l'allocation, et c'est
    // lui qui doit être publié (avant le 2026-12-03, le rapport annonçait le
    // plafond demandé même quand l'optimiseur l'avait relevé).
    for (const allocation of strategy.allocations) {
      assert.ok(allocation.weight <= constraints.applied.position_cap_pct / 100 + 0.0005, // weights have three decimals
        `${allocation.ticker} ${allocation.weight} > ${constraints.applied.position_cap_pct}`);
    }
    const raised = constraints.applied.position_cap_pct > constraints.requested.position_cap_pct;
    assert.equal(raised, strategy.run.methodology.limitations.some((text) => /Requested position cap .* infeasible/.test(text)));
  }
  // Monotone croissant en la cible : plus on tolère de drawdown, plus on peut
  // concentrer ; plus on est strict, moins on concentre. (Le sens était inversé
  // avant le 2026-12-03 : 5 % de drawdown maximum relevait le plafond.)
  for (let index = 1; index < caps.length; index += 1) {
    assert.ok(caps[index].requested >= caps[index - 1].requested, `demandé ${caps[index].requested} (dd ${caps[index].maxDrawdown}) < ${caps[index - 1].requested} (dd ${caps[index - 1].maxDrawdown})`);
    assert.ok(caps[index].applied >= caps[index - 1].applied);
  }
  assert.deepEqual(caps.map((item) => item.maxDrawdown), [5, 10, 14, 15, 25, 35]);
  assert.deepEqual(caps.map((item) => item.requested), [21, 23.33, 32.67, 35, 45.5, 45.5]);
  assert.deepEqual(caps.map((item) => item.applied), [25, 25, 32.67, 35, 45.5, 45.5]);
});

test('corrélation de sélection : calculée sur les dates communes, pas par indice', async () => {
  const db = createDatabase();
  const dates = businessDates(80);
  insertCompany(db, 'A.PA', 'Test');
  insertCompany(db, 'B.PA', 'Test');
  // A : 80 séances. B : les 60 **premières** séances, mais avec les prix de A
  // décalés de 20 séances dans le temps : B(dⱼ) = A(dⱼ₊₂₀).
  // - Appariement par indice (ancien calcul) : les 59 derniers rendements de A
  //   sont exactement ceux de B → corrélation +1 → pénalité maximale.
  // - Appariement par date (calcul correct) : B est en avance de 20 séances
  //   sur une période de 40 → corrélation −1 → aucune pénalité.
  const priceA = (date) => 100 * Math.exp(0.05 * Math.sin((2 * Math.PI * dates.indexOf(date)) / 40));
  const priceB = (date) => priceA(dates[dates.indexOf(date) + 20]);
  insertQuotes(db, 'A.PA', dates, priceA);
  insertQuotes(db, 'B.PA', dates.slice(0, 60), priceB);

  const indexAligned = correlationBetween(simpleReturns(dates.map(priceA)), simpleReturns(dates.slice(0, 60).map(priceB)));
  assert.ok(indexAligned > 0.99, `corrélation par indice ${indexAligned}`);

  const strategy = await proposeStrategy(db, null, { risk_level: 'moderee', max_drawdown_pct: 15, yield_ratio: 40, sectors: ['test'] });
  assert.equal(strategy.allocations.length, 2);
  const diversification = strategy.run.methodology.selection_diversification;
  assert.ok(diversification.average_pairwise_correlation < -0.99, `corrélation ${diversification.average_pairwise_correlation}`);
  const second = diversification.diagnostics[1];
  assert.ok(Math.abs(second.average_correlation - diversification.average_pairwise_correlation) < 1e-3);
  assert.ok(second.correlation_penalty < 1e-6, `pénalité ${second.correlation_penalty}`);
  // `returnsFromCommonCloses` renvoie les dates de rendement (n − 1).
  assert.equal(strategy.run.methodology.risk_constraints.aligned_common_dates, 59);
});

test('proposeStrategy : données non attestées → aucune métrique inventée', async () => {
  const db = createDatabase();
  // Sociétés sans cotations : la proposition doit rester calculable mais
  // refuser de fabriquer volatilité, corrélation ou backtest.
  for (const ticker of ['X1.PA', 'X2.PA']) insertCompany(db, ticker, 'Vide');
  const strategy = await proposeStrategy(db, null, { risk_level: 'faible', max_drawdown_pct: 15, yield_ratio: 50, sectors: ['vide'] });
  assert.equal(strategy.run.methodology.status, 'insufficient_data');
  assert.equal(strategy.run.total_return, null);
  assert.equal(strategy.run.methodology.risk_metrics, undefined);
  assert.equal(strategy.run.methodology.risk_constraints.estimated_portfolio_volatility_pct, null);
  assert.equal(strategy.run.methodology.risk_constraints.target_volatility_respected, null);
  assert.equal(strategy.run.methodology.selection_diversification.average_pairwise_correlation, null);
  assert.ok(strategy.run.methodology.limitations.some((text) => /look-ahead and selection bias/i.test(text)));
});

test('proposeStrategy : deux stratégies du même nom ne prennent jamais le même identifiant', async (t) => {
  const db = createDatabase();
  setupPool(db);
  const drawn = ['aaaa', 'aaaa', 'aaaa', 'bbbb'];
  const real = crypto.randomBytes;
  t.mock.method(crypto, 'randomBytes', (size) => (size === 2 && drawn.length ? Buffer.from(drawn.shift(), 'hex') : real(size)));
  const [first, second] = [await proposeStrategy(db, null, {}), await proposeStrategy(db, null, {})];
  assert.match(first.slug, /-aaaa$/);
  assert.match(second.slug, /-bbbb$/, 'drawn again while the first one is taken');
});
