#!/usr/bin/env node
/**
 * Banc synthétique du simulateur événementiel.
 *
 * Objectif : vérifier de bout en bout que le moteur, les baselines, le
 * walk-forward, les coûts, les régimes et le bootstrap fonctionnent ensemble
 * et produisent un rapport reproductible. Ce n'est **pas** une preuve de
 * performance : les barres OHLC/volume sont dérivées d'un DGP synthétique.
 *
 * Usage : node scripts/benchmark-simulation.js [--seed n] [--days n]
 *         [--folds n] [--json <fichier>]
 *
 * @module scripts/benchmark-simulation
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  baselineStrategies,
  compareStrategies,
  inverseVolatilityStrategy,
  momentumTopKStrategy,
} from '../src/engine/simulation/strategies.js';
import {
  blockBootstrapStrategy,
  buildRunCard,
  marketFingerprint,
  regimePerformance,
  runCostSensitivity,
  runWalkForwardBacktest,
} from '../src/engine/simulation/validation.js';
import { causalVolatilityRegimes, equalWeightedMarketIndex } from '../src/engine/validation/realData.js';
import { regimeSwitchingMarket } from '../src/engine/validation/synthetic.js';

function parseArgs(argv) {
  const options = { seed: 20261202, days: 800, folds: 4, json: 'docs/benchmarks/event-simulation-synthetic.json' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index];
    if (arg === '--seed') options.seed = Number(next());
    else if (arg === '--days') options.days = Number(next());
    else if (arg === '--folds') options.folds = Number(next());
    else if (arg === '--json') options.json = next();
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage : node scripts/benchmark-simulation.js [--seed n] [--days n] [--folds n] [--json <fichier>]');
      process.exit(0);
    } else throw new Error(`Argument inconnu : ${arg}`);
  }
  return options;
}

/** Convertit les clôtures du DGP en barres OHLC synthétiques déterministes. */
export function syntheticBars(rowsByTicker) {
  const bars = [];
  for (const [ticker, rows] of rowsByTicker) {
    let previous = null;
    for (const row of rows) {
      const open = previous ?? row.close;
      bars.push({
        ticker,
        date: row.date,
        open,
        high: Math.max(open, row.close) * 1.001,
        low: Math.min(open, row.close) * 0.999,
        close: row.close,
        volume: 1000000,
      });
      previous = row.close;
    }
  }
  return bars;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const market = regimeSwitchingMarket({ seed: options.seed, days: options.days });
  const bars = syntheticBars(market.rowsByTicker);
  const tickers = market.tickers;
  const fingerprint = marketFingerprint(bars);
  const baseConfig = {
    initialCash: 100000,
    feeBps: 5,
    slippageBps: 5,
    maxVolumeShare: 0.1,
    maxPositionWeight: 0.5,
    maxGrossExposure: 1,
    riskFreeRatePct: 0,
  };
  const strategyFactories = {
    buy_and_hold_equal: () => baselineStrategies(tickers).buy_and_hold_equal,
    equal_weight_monthly: () => baselineStrategies(tickers).equal_weight,
    momentum_63_top2: () => momentumTopKStrategy(tickers, { lookback: 63, topK: 2, absolute: true }),
    inverse_volatility_63: () => inverseVolatilityStrategy(tickers, { lookback: 63 }),
  };

  const comparison = compareStrategies({
    bars,
    ...baseConfig,
    strategies: Object.fromEntries(Object.entries(strategyFactories).map(([name, factory]) => [name, factory()])),
  });

  const walkForward = {};
  for (const [name, factory] of Object.entries(strategyFactories)) {
    const result = runWalkForwardBacktest({
      bars,
      ...baseConfig,
      folds: options.folds,
      trainSize: 200,
      testSize: 80,
      embargo: 5,
      expanding: true,
      strategyFactory: factory,
    });
    walkForward[name] = {
      folds: result.folds.map((fold) => ({
        fold: fold.fold,
        train: fold.train,
        test: fold.test,
        total_return_pct: fold.metrics.total_return_pct,
        sharpe: fold.metrics.sharpe,
        max_drawdown_pct: fold.metrics.max_drawdown_pct,
      })),
      out_of_sample: {
        total_return_pct: result.out_of_sample.metrics.total_return_pct,
        sharpe: result.out_of_sample.metrics.sharpe,
        max_drawdown_pct: result.out_of_sample.metrics.max_drawdown_pct,
        total_fees: result.out_of_sample.metrics.total_fees,
        observations: result.out_of_sample.metrics.observations,
      },
    };
  }

  const costs = runCostSensitivity({
    bars,
    ...baseConfig,
    strategyFactory: () => baselineStrategies(tickers).equal_weight,
    scenarios: [
      { name: 'zero', feeBps: 0, slippageBps: 0, maxVolumeShare: null },
      { name: 'base', feeBps: 5, slippageBps: 5, maxVolumeShare: 0.1 },
      { name: 'eleve', feeBps: 25, slippageBps: 25, fixedFee: 1, maxVolumeShare: 0.02 },
    ],
  });

  const equalWeightRun = comparison.runs.equal_weight_monthly;
  const index = equalWeightedMarketIndex(market.rowsByTicker);
  const regimes = causalVolatilityRegimes(index, { minObservations: 63 });
  const regimeMetrics = regimePerformance(equalWeightRun.daily, regimes);
  const bootstrap = blockBootstrapStrategy(equalWeightRun.daily, {
    blockLength: 20,
    iterations: 500,
    seed: options.seed,
  });

  const report = {
    model: 'meridien-event-simulation-benchmark',
    version: '1.0.0',
    mode: 'research_synthetic_only',
    real_orders_enabled: false,
    warning: 'DGP synthétique : OHLC dérivés des clôtures, volume constant. Aucun résultat de marché réel ou de profitabilité.',
    generated_at: new Date().toISOString(),
    seed: options.seed,
    data: fingerprint,
    config: baseConfig,
    comparison: comparison.summary,
    walk_forward: walkForward,
    cost_sensitivity: costs.scenarios,
    causal_regimes: regimeMetrics,
    bootstrap_equal_weight: bootstrap,
    run_cards: Object.fromEntries(Object.entries(comparison.runs).map(([name, run]) => [name, buildRunCard({
      run,
      strategyName: name,
      data: fingerprint,
      now: '2026-12-03T00:00:00.000Z',
    })])),
  };

  const output = resolve(options.json);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`Banc synthétique : ${tickers.length} actifs, ${fingerprint.sessions} séances, empreinte ${fingerprint.hash.slice(0, 16)}…`);
  for (const [name, metrics] of Object.entries(comparison.summary)) {
    console.log(`  ${name.padEnd(22)} rendement ${metrics.total_return_pct} %  Sharpe ${metrics.sharpe}  maxDD ${metrics.max_drawdown_pct} %  frais ${metrics.total_fees}`);
  }
  console.log('  Walk-forward OOS :');
  for (const [name, result] of Object.entries(walkForward)) {
    console.log(`    ${name.padEnd(22)} rendement ${result.out_of_sample.total_return_pct} %  Sharpe ${result.out_of_sample.sharpe}  maxDD ${result.out_of_sample.max_drawdown_pct} %`);
  }
  console.log(`  JSON écrit : ${options.json}`);
}

main();