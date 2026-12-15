import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

/**
 * P4-9 — pool de travailleurs pour les évaluations de recherche.
 *
 * Chaque travailleur reconstruit l'évaluateur à l'identique (même configuration, mêmes barres, même préparation
 * déterministe) puis évalue les candidats qu'on lui confie. Les écritures SQLite et les artefacts restent dans le
 * fil principal ; seul le calcul pur est réparti. Les résultats sont rendus dans l'ordre de soumission par l'appelant.
 */
const WORKER = fileURLToPath(new URL('./evaluatorWorker.js', import.meta.url));

export class EvaluatorPool {
  constructor({ size, config, bars, dataset }) {
    if (!Number.isInteger(size) || size < 2 || size > 32) throw new RangeError('Taille de pool entre 2 et 32.');
    this.workers = [];
    this.queue = [];
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    for (let i = 0; i < size; i += 1) {
      const worker = new Worker(WORKER, { workerData: { config, bars, dataset } });
      const slot = { worker, busy: null, ready: false };
      worker.on('message', (msg) => this.#onMessage(slot, msg));
      worker.on('error', (err) => this.#fail(slot, err));
      worker.on('exit', (code) => { if (!this.closed && code !== 0) this.#fail(slot, new Error(`Travailleur arrêté (code ${code}).`)); });
      this.workers.push(slot);
    }
  }

  #onMessage(slot, msg) {
    if (msg.type === 'ready') { slot.ready = true; this.#pump(); return; }
    const job = this.pending.get(msg.id);
    if (!job) return;
    this.pending.delete(msg.id);
    slot.busy = null;
    if (msg.error) job.reject(Object.assign(new Error(msg.error), { remote: true }));
    else job.resolve(msg.evaluation);
    this.#pump();
  }

  #fail(slot, err) {
    if (slot.busy) {
      const job = this.pending.get(slot.busy);
      this.pending.delete(slot.busy);
      job?.reject(err);
    }
    slot.busy = null;
    slot.ready = false;
  }

  #pump() {
    for (const slot of this.workers) {
      if (!slot.ready || slot.busy || !this.queue.length) continue;
      const job = this.queue.shift();
      slot.busy = job.id;
      this.pending.set(job.id, job);
      slot.worker.postMessage({ id: job.id, candidate: job.candidate, options: job.options });
    }
  }

  evaluate(candidate, options) {
    if (this.closed) return Promise.reject(new Error('Pool fermé.'));
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, candidate, options, resolve, reject });
      this.#pump();
    });
  }

  async close() {
    this.closed = true;
    await Promise.all(this.workers.map((slot) => slot.worker.terminate()));
  }
}

/** Exécute `fn` sur chaque élément avec au plus `limit` appels simultanés ; résultats dans l'ordre d'entrée. */
export async function mapOrdered(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
