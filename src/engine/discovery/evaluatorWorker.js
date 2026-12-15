import { parentPort, workerData } from 'node:worker_threads';
import { DiscoveryEngine } from './engine.js';

// Reconstruction déterministe de l'évaluateur : base mémoire jetable, aucune écriture partagée.
const engine = new DiscoveryEngine({ dbPath: ':memory:', config: workerData.config });
const prepared = engine.prepareDataset(workerData.bars, workerData.dataset || {});
const evaluator = engine.createEvaluator(prepared);
parentPort.postMessage({ type: 'ready' });
parentPort.on('message', ({ id, candidate, options }) => {
  try {
    parentPort.postMessage({ id, evaluation: evaluator.evaluate(candidate, options) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
