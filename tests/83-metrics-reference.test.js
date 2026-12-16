import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { performanceMetrics } from '../src/engine/discovery/backtest.js';

// Test différentiel : métriques de Méridien contre quantstats (Apache-2.0), valeurs calculées hors runtime par
// scripts/reference/quantstats_reference.py. Une égalité attendue est vérifiée à 1e-9 ; une différence de
// convention est vérifiée telle quelle (relation exacte), jamais masquée par une tolérance large.
const REF = JSON.parse(fs.readFileSync(new URL('./fixtures/quantstats-reference.json', import.meta.url), 'utf8'));
const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)), `${label} : ${actual} ≠ ${expected}`);

test('Métriques (discovery/backtest) = quantstats : Sharpe, volatilité, drawdown, VaR historique, meilleur/pire jour', () => {
  assert.ok(REF.cases.length >= 3 && REF.quantstats);
  for (const c of REF.cases) {
    const m0 = performanceMetrics(c.dates, c.equity, { riskFreeRatePct: 0 });
    const m2 = performanceMetrics(c.dates, c.equity, { riskFreeRatePct: 2 });
    const r = c.reference;
    close(m0.sharpe, r.sharpe_rf0, 1e-9, `${c.name} Sharpe rf=0`);
    close(m2.sharpe, r.sharpe_rf2pct, 1e-9, `${c.name} Sharpe rf=2 %`);
    close(m0.annualized_volatility_pct / 100, r.volatility_annualized, 1e-9, `${c.name} volatilité`);
    close(m0.max_drawdown_pct / 100, r.max_drawdown, 1e-9, `${c.name} drawdown max`);
    close(m0.daily_var_95_pct / 100, r.historical_var_5pct_numpy_linear, 1e-9, `${c.name} VaR historique 5 %`);
    close(m0.best_day_pct / 100, r.best, 1e-9, `${c.name} meilleur jour`);
    close(m0.worst_day_pct / 100, r.worst, 1e-9, `${c.name} pire jour`);
  }
});

test('Métriques : conventions différentes de quantstats, vérifiées et documentées (CAGR, Sortino)', () => {
  for (const c of REF.cases) {
    const m = performanceMetrics(c.dates, c.equity, { riskFreeRatePct: 0 });
    const r = c.reference;
    // CAGR : jours calendaires / 365,25 (Méridien) contre nombre de séances / 252 (quantstats) ; null sous un an.
    if (r.cagr_calendar_365_25 === null) assert.equal(m.cagr_pct, null, `${c.name} : CAGR non annualisé sous un an`);
    else close(m.cagr_pct / 100, r.cagr_calendar_365_25, 1e-9, `${c.name} CAGR calendaire`);
    // Sortino : même dénominateur (écart à la baisse sur toutes les séances), numérateur différent :
    // Méridien = CAGR / (écart × √252) ; quantstats = moyenne arithmétique / écart × √252.
    if (m.sortino !== null) {
      const den = r.downside_deviation_daily * Math.sqrt(252);
      close(m.sortino, (m.cagr_pct / 100) / den, 1e-9, `${c.name} Sortino Méridien`);
      const returns = c.equity.slice(1).map((v, i) => v / c.equity[i] - 1);
      const meanDaily = returns.reduce((a, b) => a + b, 0) / returns.length;
      close(r.sortino_rf0, meanDaily / r.downside_deviation_daily * Math.sqrt(252), 1e-9, `${c.name} Sortino quantstats`);
    } else {
      assert.equal(r.cagr_calendar_365_25, null, `${c.name} : Sortino null seulement sans CAGR`);
    }
  }
});
