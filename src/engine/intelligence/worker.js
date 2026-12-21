/** Exécution dans un fil séparé : connexion SQLite en lecture seule, le serveur HTTP n'est jamais bloqué. */
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { computeIntelligence } from './engine.js';

const db = new DatabaseSync(workerData.dbPath, { readOnly: true });
try {
  db.exec('PRAGMA busy_timeout = 5000');
  // Une seule transaction de lecture : tout le calcul voit le même état de la base.
  db.exec('BEGIN');
  parentPort.postMessage(computeIntelligence(db, { tickers: workerData.tickers, now: new Date(workerData.now) }));
} finally {
  db.close();
}
