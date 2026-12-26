/**
 * Local AI and knowledge index, as seen by the rest of AEGIS: two scheduled jobs, a search, an answer with its sources, and a state.
 * Turned off (the default), it opens no file, sends no request and adds no job.
 */
import path from 'node:path';
import { recordLlmCall } from '../engine/aiUsage.js';
import { KnowledgeIndexer } from '../knowledge/indexer.js';
import { Retriever } from '../knowledge/retriever.js';
import { indexFile, KnowledgeStore } from '../knowledge/store.js';
import { WorkQueue } from '../queue/workQueue.js';
import { BRIEF, fitDocuments, planBriefs, publicSource, writeBrief } from './brief.js';
import { LocalAiError } from './errors.js';
import { checkClaims, plainText } from './grounding.js';
import { fitModel, largestModelGb, readHardware } from './hardware.js';
import { inferenceMetrics, listModels, pruneLocalCalls, recordModels } from './modelRegistry.js';
import { readPressure } from './pressure.js';
import { LocalAiRuntime } from './runtime.js';
import { answerQuestion } from './tasks.js';

const EMBED_BATCH = 16;
const POSTPONE_MS = 10 * 60_000;
const HARDWARE_FOR_MS = 10 * 60_000;

export const KNOWLEDGE_JOB_SPEC = Object.freeze({ name: 'knowledge_index', schedule: { everyMs: 30 * 60_000 }, timeoutMs: 5 * 60_000, window: '24/7, every 30 min (opt-in)', retries: 1 });
export const LOCAL_AI_JOB_SPEC = Object.freeze({ name: 'local_ai_worker', schedule: { everyMs: 10 * 60_000 }, timeoutMs: 45 * 60_000, window: '24/7, every 10 min, when the computer is free (opt-in)', retries: 1 });

export class LocalIntelligence {
  /**
   * @param {{ db: object, vault: object, config: object, logger?: object, fetchImpl?: typeof fetch, provider?: object, pressure?: typeof readPressure, now?: () => number }} parts
   */
  constructor({ db, vault, config, logger = null, fetchImpl = fetch, provider = null, pressure = readPressure, now = Date.now }) {
    Object.assign(this, { db, vault, config, logger, pressure, now });
    this.settings = config.localAi;
    this.runtime = new LocalAiRuntime(this.settings, { fetchImpl, provider, now, recordCall: (call) => recordLlmCall(db, call) });
    this.queue = new WorkQueue(db, { now });
    this.store = null; this.lastPressure = null; this.hardware = null;
    if (config.enableKnowledgeIndex) this.#openIndex();
  }

  /** The index is a convenience: when its file cannot be opened, AEGIS starts without it and says so. */
  #openIndex() {
    try {
      this.store = new KnowledgeStore(indexFile(this.config.dbPath));
      this.indexer = new KnowledgeIndexer({ db: this.db, vault: this.vault, store: this.store, now: this.now });
      this.retriever = new Retriever({ store: this.store, runtime: this.runtime });
    } catch (err) {
      this.store = null;
      this.logger?.warn('Knowledge index unavailable', { job: 'knowledge_index', errorClass: 'permanent', context: { code: err.code || err.name } });
    }
  }

  /** Jobs to add to the scheduler, with their work. */
  jobs() {
    return [
      this.store && { spec: KNOWLEDGE_JOB_SPEC, run: () => this.#indexJob() },
      this.store && this.settings.enabled && { spec: LOCAL_AI_JOB_SPEC, run: () => this.#workJob() },
    ].filter(Boolean);
  }

  async #indexJob() {
    const result = await this.indexer.run({ budgetMs: 4 * 60_000 });
    return { rows: result.changed, details: { complete: result.complete, ...result.origins, ...(this.settings.enabled ? { briefs: planBriefs({ db: this.db, store: this.store, queue: this.queue, now: this.now() }) } : {}) } };
  }

  /** Vectors first: they make the answers better for everyone, and one group takes seconds. @returns {Promise<number>} passages done, 0 when nothing is left */
  async #embedSome() {
    const space = this.runtime.embeddingSpace();
    const rows = space ? this.store.withoutVector(space, EMBED_BATCH) : [];
    if (!rows.length) return 0;
    const out = await this.runtime.embed(rows.map((r) => [r.title, r.heading, r.text].filter(Boolean).join('\n')));
    this.store.putVectors(rows.map((row, i) => ({ id: row.id, text: row.text, vector: out.vectors[i] })), out.space);
    return rows.length;
  }

  /** @returns {Promise<'done' | 'none' | 'stopped' | 'dead' | 'retry'>} */
  async #oneItem() {
    const item = this.runtime.can('chat') ? this.queue.claim([BRIEF]) : null;
    if (!item) return 'none';
    try {
      await writeBrief({ db: this.db, store: this.store, vault: this.vault, runtime: this.runtime, language: this.settings.language }, item, this.now());
      this.queue.done(item);
      return 'done';
    } catch (err) {
      if (!(err instanceof LocalAiError)) { this.queue.fail(item, err?.code || err?.name || 'ERROR'); throw err; }
      if (err.postpone) { this.queue.postpone(item, POSTPONE_MS); return 'stopped'; }
      return this.queue.fail(item, err.code) === 'dead' ? 'dead' : 'retry';
    }
  }

  /**
   * One step at a time, and the state of the computer is read again before each: the user opens a heavy program, the next step waits.
   * A model that is absent is not a fault of AEGIS: the job says why it did nothing, and is not marked as incomplete.
   */
  async #workJob({ budgetMs = 9 * 60_000 } = {}) {
    const until = this.now() + budgetMs;
    const done = { vectors: 0, briefs: 0, retried: 0, failed: 0 };
    let stopped = null;
    recordModels(this.db, `local_${this.settings.provider}`, await this.runtime.refresh({ force: true }));
    pruneLocalCalls(this.db, { now: this.now() });
    const { state } = this.runtime.health();
    if (state !== 'ready') return { rows: 0, details: { skipped: state } };
    while (this.now() < until && !stopped) {
      this.lastPressure = { ...await this.pressure(this.settings), read_at: new Date(this.now()).toISOString() };
      if (!this.lastPressure.ok) { stopped = `computer_busy_${this.lastPressure.reason}`; break; }
      const outcome = await this.#oneItem();
      if (outcome === 'stopped') { stopped = 'model_unavailable'; break; }
      if (outcome === 'done') done.briefs += 1;
      if (outcome === 'retry') done.retried += 1;
      if (outcome === 'dead') done.failed += 1;
      const vectors = await this.#embedSome().catch((err) => { if (!(err instanceof LocalAiError)) throw err; stopped = err.code.toLowerCase(); return 0; });
      done.vectors += vectors;
      if (outcome === 'none' && !vectors) break;
    }
    return { rows: done.briefs + done.vectors, degraded: done.failed > 0, details: { ...done, ...(stopped ? { stopped } : {}) } };
  }

  #needIndex() {
    if (!this.store) throw Object.assign(new Error('The knowledge index is turned off: set ENABLE_KNOWLEDGE_INDEX=true, then restart AEGIS.'), { statusCode: 409, code: 'KNOWLEDGE_DISABLED' });
  }

  /** @param {string} query @param {object} [options] see `Retriever.search` */
  async search(query, options) { this.#needIndex(); return this.retriever.search(query, options); }

  /** Statements that each cite a passage, or an explicit "nothing found": a free answer is never given. */
  async ask(question, { limit = 8, ...filter } = {}) {
    this.#needIndex();
    const { mode, results } = await this.retriever.search(question, { ...filter, limit });
    if (!results.length) return { answered: false, reason: 'nothing_found', mode, claims: [], missing: '', sources: [], refused: 0, origin: null };
    const documents = fitDocuments(results, this.settings.contextTokens);
    const { value, origin } = await answerQuestion(this.runtime, { question, documents, language: this.settings.language });
    const { accepted, refused } = checkClaims(value.claims, documents);
    return {
      answered: accepted.length > 0, reason: accepted.length ? null : 'nothing_supported', mode, claims: accepted, missing: plainText(value.missing),
      sources: documents.map(publicSource), refused: refused.length, origin,
    };
  }

  rebuild() { this.#needIndex(); this.indexer.reset(); }

  /** Public: a state and counts, nothing about what the user follows or writes. */
  health() {
    return { local_ai: this.runtime.health(), knowledge: this.store ? { state: 'ready', last_pass_at: this.store.lastPassAt() } : { state: this.config.enableKnowledgeIndex ? 'unavailable' : 'disabled' } };
  }

  async #hardwareNow() {
    if (!this.hardware || this.now() - this.hardware.at > HARDWARE_FOR_MS) {
      const dir = this.config.dbPath === ':memory:' ? '.' : path.dirname(this.config.dbPath);
      this.hardware = { at: this.now(), value: await readHardware({ dir }) };
    }
    return this.hardware.value;
  }

  /** For the administrator. */
  async status() {
    await this.runtime.refresh();
    const hardware = await this.#hardwareNow();
    const { contextTokens } = this.settings;
    return {
      runtime: this.runtime.status(),
      models: listModels(this.db).map((model) => ({ ...model, fit: fitModel(model, hardware, contextTokens) })),
      hardware: { ...hardware, largest_model_gb: largestModelGb(hardware, contextTokens) },
      inference: inferenceMetrics(this.db, { now: this.now() }),
      pressure: { limits: { max_cpu_percent: this.settings.maxCpuPercent, min_free_memory_mb: this.settings.minFreeMemoryMb }, last: this.lastPressure },
      queue: { ...this.queue.stats(), set_aside: this.queue.dead(20) },
      knowledge: this.store ? { state: 'ready', ...this.store.stats() } : this.health().knowledge,
    };
  }

  close() { this.store?.close(); this.store = null; }
}
