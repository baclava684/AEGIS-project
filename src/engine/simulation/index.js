/**
 * Point d'entrée du simulateur de recherche / paper trading.
 * Aucun module n'ouvre de connexion à un courtier et aucun ordre réel n'est
 * possible. Voir `docs/EVENT-SIMULATION.md`.
 *
 * @module engine/simulation
 */

export { runEventBacktest } from './engine.js';
export { affordableBuyQuantity, simulateFill, triggeredPrice } from './execution.js';
export { barsAt, createHistoryView, normalizeMarketBars, trailingReturn, trailingVolatility } from './market.js';
export { summarizeSimulation } from './metrics.js';
export {
  baselineStrategies,
  buyAndHoldStrategy,
  compareStrategies,
  equalWeightStrategy,
  inverseVolatilityStrategy,
  momentumScore,
  momentumTopKStrategy,
} from './strategies.js';
export {
  blockBootstrapStrategy,
  buildRunCard,
  chronologicalSplits,
  marketFingerprint,
  parameterGrid,
  regimePerformance,
  runAblationStudy,
  runCostSensitivity,
  runParameterSensitivity,
  runWalkForwardBacktest,
  selectMetrics,
  sliceMarketBars,
} from './validation.js';
