/**
 * The only door to a local model. The rest of AEGIS asks for a task (JSON, summary, classification, vectors) and never knows which model or server answers.
 *
 * One request at a time by default: two on the same computer only slow each other down. A person who waits goes before the background work.
 * No tool is ever given to the model: it reads text and writes text, it cannot act.
 */
import { CircuitBreaker } from '../ingestion/circuitBreaker.js';
import { localBaseUrl, localClient } from './endpoint.js';
import { LocalAiError } from './errors.js';
import { createOllamaProvider, sameModel } from './providers/ollama.js';
import { createOpenAiProvider } from './providers/openaiCompatible.js';
import { readJson, validateShape } from './schema.js';

const PROVIDERS = { ollama: createOllamaProvider, openai: createOpenAiProvider };
const PROBE_TIMEOUT_MS = 5000;
const PROBE_EVERY_MS = 30_000;
/** Failures that say something about the server, and not about one text. */
const SERVER_FAILURES = new Set(['AI_UNAVAILABLE', 'AI_TIMEOUT']);

/** Careful estimate (3 characters per token): French and figures take more tokens than English prose. */
export const estimateTokens = (text) => Math.ceil(String(text).length / 3);

/** Work done one by one. `background` only starts when nobody waits; `limit`: beyond it, the answer is "busy" at once. */
class Line {
  constructor(limit) { this.limit = limit; this.running = false; this.waiting = { interactive: [], background: [] }; }
  get length() { return this.waiting.interactive.length + this.waiting.background.length; }
  async run(priority, work) {
    if (this.running) {
      if (this.length >= this.limit) throw new LocalAiError('AI_BUSY');
      await new Promise((resolve) => { this.waiting[priority].push(resolve); });
    }
    this.running = true;
    try { return await work(); } finally {
      const next = this.waiting.interactive.shift() || this.waiting.background.shift();
      if (next) next(); else this.running = false;
    }
  }
}

export class LocalAiRuntime {
  /**
   * @param {object} settings `localAi` of the configuration
   * @param {{ fetchImpl?: typeof fetch, recordCall?: (call: object) => void, provider?: object, now?: () => number, maxWaiting?: number }} [options]
   */
  constructor(settings, { fetchImpl = fetch, recordCall = () => {}, provider = null, now = Date.now, maxWaiting = 8 } = {}) {
    this.settings = settings;
    this.recordCall = recordCall;
    this.now = now;
    this.line = new Line(maxWaiting);
    this.breaker = new CircuitBreaker('local_ai', { failureThreshold: 3, openDurationMs: 60_000 });
    this.models = [];
    this.state = settings.enabled ? 'unchecked' : 'disabled';
    this.checkedAt = null;
    this.problem = null;
    this.provider = provider;
    if (settings.enabled && !provider) this.#connect(fetchImpl);
  }

  /** A wrong setting turns the local AI off and is explained in its state: it never prevents AEGIS from starting. */
  #connect(fetchImpl) {
    try {
      const create = PROVIDERS[this.settings.provider];
      if (!create) throw new LocalAiError('AI_UNAVAILABLE', 'LOCAL_AI_PROVIDER must be ollama or openai.');
      const baseUrl = localBaseUrl(this.settings.baseUrl, this.settings);
      this.provider = create({ request: localClient({ baseUrl, apiKey: this.settings.apiKey, fetchImpl }), contextTokens: this.settings.contextTokens });
    } catch (err) { this.state = 'misconfigured'; this.problem = err.message; }
  }

  get enabled() { return this.settings.enabled && this.provider !== null; }

  #find(name) { return name ? this.models.find((m) => sameModel(m.name, name)) ?? null : null; }

  /** What a role can use now. A model that runs on the internet behind the local address is refused. */
  #modelFor(role) {
    if (!this.enabled) throw new LocalAiError(this.state === 'misconfigured' ? 'AI_NOT_LOCAL' : 'AI_DISABLED');
    const name = role === 'embed' ? this.settings.embedModel : this.settings.chatModel;
    if (!name) throw new LocalAiError('AI_MODEL_MISSING', `${role === 'embed' ? 'LOCAL_AI_EMBED_MODEL' : 'LOCAL_AI_CHAT_MODEL'} is empty.`);
    const model = this.#find(name);
    if (!model) throw new LocalAiError(this.state === 'unreachable' ? 'AI_UNAVAILABLE' : 'AI_MODEL_MISSING');
    if (model.remote) throw new LocalAiError('AI_NOT_LOCAL', 'This model runs on the servers of its publisher.');
    return model;
  }

  /** True when the role can be used without waiting for anything. */
  can(role) { try { this.#modelFor(role); return this.breaker.state !== 'OPEN'; } catch { return false; } }

  /** Asks the server which models it has. The answer is kept 30 s. @returns {Promise<object[]>} */
  async refresh({ force = false } = {}) {
    if (!this.enabled || (!force && this.checkedAt !== null && this.now() - this.checkedAt < PROBE_EVERY_MS)) return this.models;
    this.checkedAt = this.now();
    try {
      this.models = await this.provider.listModels({ timeoutMs: PROBE_TIMEOUT_MS, detailsFor: [this.settings.chatModel, this.settings.embedModel].filter(Boolean) });
      this.state = 'reachable'; this.problem = null;
    } catch (err) { this.models = []; this.state = 'unreachable'; this.problem = err.message; }
    return this.models;
  }

  async #call(role, purpose, priority, work) {
    await this.refresh();
    const model = this.#modelFor(role);
    return this.line.run(priority, async () => {
      if (!this.breaker.canRequest(this.now())) throw new LocalAiError('AI_UNAVAILABLE', 'Several failures in a row: next try in a minute.');
      const started = this.now();
      const record = (status, usage) => this.recordCall({ provider: `local_${this.provider.kind}`, model: model.name, purpose, status, latency_ms: this.now() - started,
        tokens_prompt: usage?.prompt ?? null, tokens_completion: usage?.completion ?? null, cost_eur: 0 });
      try {
        const out = await work(model);
        this.breaker.recordSuccess(this.now()); record('ok', out.usage);
        return { ...out, model };
      } catch (err) {
        if (SERVER_FAILURES.has(err.code)) this.breaker.recordFailure(err, this.now());
        record('error', err.usage);
        throw err;
      }
    });
  }

  /** Where a generated text comes from: kept with it, everywhere. */
  #origin(model, promptVersion) {
    return { generated: true, provider: `local_${this.provider.kind}`, model: model.name, digest: model.digest, prompt_version: promptVersion, generated_at: new Date(this.now()).toISOString() };
  }

  /** @returns {Promise<{ text: string, origin: object }>} */
  async generateText({ messages, purpose, promptVersion = '1', maxTokens = 800, temperature = 0.1, schema = null, priority = 'background' }) {
    const size = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0) + maxTokens;
    if (size > this.settings.contextTokens) throw new LocalAiError('AI_INPUT_TOO_LARGE');
    const out = await this.#call('chat', purpose, priority, async (model) => {
      const answer = await this.provider.chat({ model: model.name, messages, schema, maxTokens, temperature, timeoutMs: this.settings.timeoutMs });
      if (answer.truncated || !answer.text.trim()) throw Object.assign(new LocalAiError('AI_INVALID_OUTPUT', 'Empty or cut answer.'), { usage: answer.usage });
      return answer;
    });
    return { text: out.text, origin: this.#origin(out.model, promptVersion) };
  }

  /** JSON of the requested form. A wrong answer is given back once to the model, with what is wrong. @returns {Promise<{ value: any, origin: object }>} */
  async generateJson({ schema, messages, ...options }) {
    let errors = ['no JSON'];
    let asked = messages;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { text, origin } = await this.generateText({ ...options, messages: asked, schema });
      const parsed = readJson(text);
      const result = parsed === null ? { errors: ['no JSON'] } : validateShape(schema, parsed);
      if (!result.errors.length) return { value: result.value, origin };
      errors = result.errors;
      asked = [...messages, { role: 'user', content: `Your previous answer was refused: ${errors.slice(0, 5).join('; ')}. Answer again with the requested JSON only.` }];
    }
    throw new LocalAiError('AI_INVALID_OUTPUT', errors.slice(0, 3).join('; '));
  }

  /** Vectors of length 1, in the order of the texts. `kind`: some models expect a different prefix for a question and for a document. */
  async embed(texts, { kind = 'document', purpose = 'embed', priority = 'background' } = {}) {
    const prefix = kind === 'query' ? this.settings.embedQueryPrefix : this.settings.embedDocumentPrefix;
    const out = await this.#call('embed', purpose, priority, async (model) => {
      const answer = await this.provider.embed({ model: model.name, inputs: texts.map((t) => prefix + t), timeoutMs: this.settings.timeoutMs });
      return { ...answer, vectors: normalized(answer.vectors, texts.length) };
    });
    return { vectors: out.vectors, space: this.#space(out.model) };
  }

  /** Vectors can only be compared when they come from the same model, version and prefixes. */
  #space(model) { return JSON.stringify([model.name, model.digest, this.settings.embedDocumentPrefix, this.settings.embedQueryPrefix]); }

  /** Identity of the vectors made now; `null` without an embedding model. */
  embeddingSpace() { return this.can('embed') ? this.#space(this.#modelFor('embed')) : null; }

  /** For `/health`: public, so neither address nor key. */
  health() {
    return { state: this.#overall(), checked_at: this.checkedAt === null ? null : new Date(this.checkedAt).toISOString() };
  }

  #overall() {
    if (this.state !== 'reachable') return this.state;
    if (this.breaker.state === 'OPEN') return 'failing';
    return this.can('chat') || this.can('embed') ? 'ready' : 'model_missing';
  }

  status() {
    const role = (name, configured) => ({ model: configured || null, available: this.can(name) });
    return {
      ...this.health(), problem: this.problem, provider: this.settings.provider, context_tokens: this.settings.contextTokens,
      roles: { chat: role('chat', this.settings.chatModel), embed: role('embed', this.settings.embedModel) },
      running: this.line.running, waiting: this.line.length, breaker: this.breaker.status(),
    };
  }
}

/** Refuses vectors that would silently spoil the index: wrong number, wrong size, not a number, null length. */
function normalized(vectors, expected) {
  const size = vectors?.[0]?.length;
  if (!Array.isArray(vectors) || vectors.length !== expected || !size) throw new LocalAiError('AI_INVALID_OUTPUT', 'Wrong number of vectors.');
  return vectors.map((raw) => {
    const vector = Float32Array.from(raw);
    const length = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
    if (vector.length !== size || !Number.isFinite(length) || length === 0) throw new LocalAiError('AI_INVALID_OUTPUT', 'Unusable vector.');
    return vector.map((x) => x / length);
  });
}
