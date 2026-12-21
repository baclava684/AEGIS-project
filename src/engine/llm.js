import crypto from 'node:crypto';
import { CircuitBreaker } from '../ingestion/circuitBreaker.js';
import { StaleWhileRevalidateCache, CACHE_TTLS } from '../ingestion/cache.js';

/**
 * Moteur LLM multi-fournisseurs pour l'enrichissement des 7 couches d'analyse.
 *
 * Philosophie du projet (§ épistémique, ADR) :
 * - Le LLM ne remplace **jamais** les faits déterministes. Il ne produit qu'une narration
 *   et un léger ajustement directionnel étiqueté ESTIMATION, borné, qui vient
 *   affiner — pas fabriquer — le signal déjà calculé par le pipeline déterministe.
 * - Si tous les fournisseurs sont indisponibles, le router dégrade gracieusement :
 *   les couches conservent leur signal déterministe, aucune valeur n'est inventée.
 * - Chaque fournisseur porte son propre disjoncteur ; la rotation ordonnée des
 *   fournisseurs (clé sans clé en premier, puis clés fournies par l'opérateur)
 *   multiplie les sources disponibles et limite l'impact d'une quota épuisée.
 */

// Catalogue des fournisseurs LLM gratuits (OpenAI-compatible) issus des listes
// awesome-free-llm-apis / awesome-freellm-apis. Les fournisseurs `keyless`
// répondent sans clé ; les autres activent leur connecteur dès que la clé
// correspondante est fournie par l'opérateur dans l'environnement.
export const LLM_PROVIDER_CATALOG = [
  {
    name: 'llm_ovh',
    baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    apiKeyEnv: '',
    model: 'Meta-Llama-3_3-70B-Instruct',
    keyless: true,
    rpm: 2,
    priority: 1,
    region: 'EU',
  },
  {
    name: 'llm_kilo',
    baseUrl: 'https://api.kilo.ai/api/gateway',
    apiKeyEnv: '',
    model: 'kilo-auto/free',
    keyless: true,
    rpm: 200,
    priority: 2,
    region: 'US',
  },
  {
    name: 'llm_llm7',
    baseUrl: 'https://api.llm7.io/v1',
    apiKeyEnv: '',
    model: 'gpt-oss:20b',
    keyless: true,
    rpm: 10,
    priority: 3,
    region: 'UK',
  },
  {
    name: 'llm_groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKeyEnv: 'GROQ_API_KEY',
    model: 'openai/gpt-oss-20b',
    keyless: false,
    rpm: 30,
    priority: 4,
    region: 'US',
  },
  {
    name: 'llm_openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    model: 'google/gemma-4-26b-a4b-it:free',
    keyless: false,
    rpm: 20,
    priority: 5,
    region: 'US',
  },
  {
    name: 'llm_gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKeyEnv: 'GEMINI_API_KEY',
    model: 'gemini-2.5-flash',
    keyless: false,
    rpm: 15,
    priority: 6,
    region: 'US',
  },
  {
    name: 'llm_cloudflare',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1',
    apiKeyEnv: 'CLOUDFLARE_API_KEY',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    keyless: false,
    rpm: 10,
    priority: 7,
    region: 'US',
  },
  {
    name: 'llm_nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKeyEnv: 'NVIDIA_API_KEY',
    model: 'nvidia/nemotron-3.5-lightning',
    keyless: false,
    rpm: 20,
    priority: 8,
    region: 'US',
  },
  {
    name: 'llm_modelscope',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    apiKeyEnv: 'MODELSCOPE_API_KEY',
    model: 'Qwen/Qwen3.5-27B',
    keyless: false,
    rpm: 20,
    priority: 9,
    region: 'CN',
  },
  {
    name: 'llm_cohere',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    apiKeyEnv: 'COHERE_API_KEY',
    model: 'command-r7b',
    keyless: false,
    rpm: 20,
    priority: 10,
    region: 'CA',
  },
];

function hashKey(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex').slice(0, 32);
}

/** Extrait le premier objet JSON valide dans un texte de réponse (tolère le markdown). */
export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

/** Cadre prompt par couche d'analyse : le LLM ne fait qu'interpréter les faits fournis. */
function buildLayerPrompt(layerKey, context) {
  const { label, direction, evidence, ticker, facts } = context;
  return [
    {
      role: 'system',
      content: [
        'Tu es un analyste financier rigoureux intégrer dans Méridien.',
        'Tu reçois les faits déterministes déjà calculés pour une couche d’analyse.',
        'Tu ne fais que INTERPRÉTER ces faits : produis une narration courte et un ajustement',
        'directionnel BORNE. Tu ne fabriques aucune donnée, aucun chiffre, aucune source.',
        'Réponds strictement en JSON : {"narrative": string, "tilt": number}',
        'où tilt est un nombre entre -0.15 et 0.15 (réduction ou accroissement de la direction).',
        'Si les faits sont insuffisants, mets tilt à 0 et explique le manque dans narrative.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Ticker : ${ticker}`,
        `Couche : ${layerKey}`,
        `Signal déterministe : direction ${Number(direction).toFixed(3)}, libellé « ${label} ».`,
        `Faits disponibles : ${facts || 'aucun fait détaillé fourni'}`,
        `Évidence (identifiants de source) : ${evidence && evidence.length ? evidence.join(', ') : 'aucune'}.`,
        'Produis l’interprétation JSON demandée.',
      ].join('\n'),
    },
  ];
}

/**
 * Constantes de résilience du router (idées reprises de litellm, MIT — voir docs/LLM-ROUTER.md).
 * Aucune n'est un secret ; toutes sont surchargeables via les options de `createLlmRouter`.
 */
export const LLM_ROUTER_DEFAULTS = Object.freeze({
  maxRetries: 1, // litellm : DEFAULT_MAX_RETRIES=2 ; ici 1 seul retry car le router a déjà un repli multi-fournisseurs
  jitterSeconds: 0.75, // litellm : JITTER
  backoffBaseSeconds: 0.5,
  backoffMaxSeconds: 8,
  retryAfterMaxWaitMs: 60_000, // au-delà, on bascule sur le fournisseur suivant
  retryAfterCapMs: 10 * 60_000, // plafond d'un Retry-After lu en en-tête
  rateLimitCooldownMs: 30_000, // 429 sans Retry-After
  authCooldownMs: 6 * 60 * 60_000, // 401/402/403/404 : inutile de réessayer avant correction humaine
  rpmWindowMs: 60_000,
  latencySamples: 10, // litellm lowest_latency : 10 dernières mesures
  breakerThreshold: 4,
  breakerOpenMs: 5 * 60_000,
});

/** Statuts 5xx rejouables une fois (un 500 est souvent déterministe : pas de retry sur le même fournisseur). */
const RETRYABLE_SERVER_STATUSES = new Set([502, 503, 504]);
/** Classes d'erreur qui comptent vers l'ouverture du disjoncteur. */
const BREAKER_KINDS = new Set(['rate_limit', 'timeout', 'server', 'network', 'invalid_response']);

/** Classe un statut HTTP d'échec : rate_limit | auth | not_found | timeout | server | client. */
export function classifyHttpStatus(status) {
  if (status === 429) return 'rate_limit';
  if (status === 401 || status === 402 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 408) return 'timeout';
  if (status >= 500 && status <= 599) return 'server';
  return 'client';
}

/**
 * Lit l'en-tête Retry-After (secondes entières/décimales ou date HTTP) et le renvoie en ms,
 * plafonné à 10 min ; `null` si absent ou invalide (jamais 0 pour une valeur inconnue).
 */
export function parseRetryAfterMs(value, nowMs = Date.now(), capMs = LLM_ROUTER_DEFAULTS.retryAfterCapMs) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  let ms;
  if (/^\d+(\.\d+)?$/.test(raw)) ms = Number(raw) * 1000;
  else {
    const date = Date.parse(raw);
    if (!Number.isFinite(date)) return null;
    ms = date - nowMs;
  }
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(Math.round(ms), capMs);
}

function readHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key ? headers[key] : null;
}

/** Erreur HTTP sans fuite : message = « HTTP <statut> » (jamais l'URL ni la clé, ni le corps). */
function httpError(res, nowMs) {
  const err = new Error(`HTTP ${res.status}`);
  err.status = res.status;
  err.kind = classifyHttpStatus(res.status);
  const ms = readHeader(res.headers, 'retry-after-ms');
  const fromMs = ms !== null && ms !== undefined && Number.isFinite(Number(ms)) && Number(ms) >= 0
    ? Math.min(Number(ms), LLM_ROUTER_DEFAULTS.retryAfterCapMs) : null;
  err.retryAfterMs = fromMs ?? parseRetryAfterMs(readHeader(res.headers, 'retry-after'), nowMs);
  return err;
}

/** Normalise une exception levée par fetch (abort/timeout/réseau) sans conserver son message (peut contenir l'URL). */
function transportError(cause) {
  const name = cause?.name;
  const timeout = name === 'TimeoutError' || name === 'AbortError';
  const err = new Error(timeout ? 'Délai dépassé (timeout).' : 'Erreur réseau.');
  err.status = null;
  err.kind = timeout ? 'timeout' : 'network';
  err.retryAfterMs = null;
  return err;
}

function finiteNonNegative(v) {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Crée le router LLM. `providers` est la liste des fournisseurs activés
 * (filtrée par présence de clé pour les fournisseurs non keyless).
 *
 * `usageRecorder` (optionnel) reçoit chaque appel fournisseur réellement tenté
 * (statut, latence, jetons) pour le journal d'usage — best-effort, jamais bloquant.
 *
 * Options d'injection (tests) : `now` (horloge ms), `sleep(ms)`, `random()` ; réglages : `maxRetries`.
 */
export function createLlmRouter({
  providers, fetchImpl = fetch, timeoutMs = 20_000, logger = null,
  now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random = Math.random, maxRetries = LLM_ROUTER_DEFAULTS.maxRetries, usageRecorder = null,
} = {}) {
  const D = LLM_ROUTER_DEFAULTS;
  const active = [...providers].sort((a, b) => a.priority - b.priority);
  const breakers = new Map(active.map((p) => [p.name, new CircuitBreaker(p.name, { failureThreshold: D.breakerThreshold, openDurationMs: D.breakerOpenMs })]));
  const cache = new StaleWhileRevalidateCache();

  // État par fournisseur : télémétrie, fenêtre rpm glissante, refroidissement propre au router.
  const state = new Map(active.map((p) => [p.name, {
    successCount: 0, failureCount: 0, latencies: [], requestTimes: [],
    promptTokens: null, completionTokens: null,
    cooldown: null, // { until, durationMs, kind, status }
    lastErrorKind: null, lastErrorStatus: null, rpmSkips: 0,
  }]));

  const rpmLimit = (p) => { const n = Number(p.rpm); return Number.isFinite(n) && n > 0 ? n : null; };

  function pruneWindow(st, t) {
    st.requestTimes = st.requestTimes.filter((x) => t - x < D.rpmWindowMs);
  }

  function rpmReached(provider, t) {
    const limit = rpmLimit(provider);
    if (limit === null) return false;
    const st = state.get(provider.name);
    pruneWindow(st, t);
    return st.requestTimes.length >= limit;
  }

  function cooldownActive(name, t) {
    const cd = state.get(name).cooldown;
    if (!cd) return null;
    if (t >= cd.until) { state.get(name).cooldown = null; return null; }
    return cd;
  }

  /** Test d'admissibilité sans effet de bord (sert à savoir s'il reste un fournisseur de repli). */
  function peekAdmissible(provider, t) {
    if (cooldownActive(provider.name, t)) return false;
    if (rpmReached(provider, t)) return false;
    const br = breakers.get(provider.name);
    if (br.state === 'OPEN') return t - br.openedAt >= (br.cooldownMs || br.openDurationMs);
    if (br.state === 'HALF_OPEN') return !br.probeInFlight;
    return true;
  }

  function meanLatency(name) {
    const l = state.get(name).latencies;
    return l.length ? l.reduce((a, b) => a + b, 0) / l.length : null;
  }

  /** Ordre : priorité explicite d'abord ; à priorité égale, latence moyenne croissante (inconnue = explorée en premier). */
  function orderedProviders() {
    return active
      .map((p, i) => ({ p, i, lat: meanLatency(p.name) }))
      .sort((a, b) => {
        if (a.p.priority !== b.p.priority) return a.p.priority - b.p.priority;
        if (a.lat === null && b.lat !== null) return -1;
        if (a.lat !== null && b.lat === null) return 1;
        if (a.lat !== null && b.lat !== null && a.lat !== b.lat) return a.lat - b.lat;
        return a.i - b.i;
      })
      .map((x) => x.p);
  }

  /** Journalisation best-effort : un échec d'enregistrement ne casse jamais l'analyse. */
  function record(entry) {
    if (typeof usageRecorder !== 'function') return;
    try {
      usageRecorder(entry);
    } catch {
      /* ignoré délibérément : le signal déterministe passe avant la télémétrie */
    }
  }

  /** Appel instrumenté : chaque tentative réelle est journalisée (succès ou échec), sans contenu ni secret. */
  async function callProvider(provider, messages, purpose = null) {
    const started = now();
    try {
      const result = await callProviderRaw(provider, messages);
      record({ provider: provider.name, model: provider.model, purpose, status: 'ok', latency_ms: now() - started,
        tokens_prompt: result.usage.prompt, tokens_completion: result.usage.completion, cost_eur: 0 });
      return result.value;
    } catch (err) {
      record({ provider: provider.name, model: provider.model, purpose, status: 'error', latency_ms: now() - started,
        tokens_prompt: err?.usage?.prompt ?? null, tokens_completion: err?.usage?.completion ?? null, cost_eur: 0 });
      throw err;
    }
  }

  async function callProviderRaw(provider, messages) {
    const st = state.get(provider.name);
    const url = `${provider.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const started = now();
    st.requestTimes.push(started);
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
          'User-Agent': 'Meridien/1.0 (financial-analysis)',
        },
        body: JSON.stringify({
          model: provider.model,
          messages,
          temperature: 0.2,
          max_tokens: 512,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw transportError(cause);
    }
    if (!res.ok) throw httpError(res, now());
    let data;
    try {
      data = await res.json();
    } catch (cause) {
      const timeout = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
      if (timeout) throw transportError(cause);
      const err = new Error('Réponse LLM non JSON.');
      err.status = res.status ?? null; err.kind = 'invalid_response'; err.retryAfterMs = null;
      throw err;
    }
    // Consommation réelle (usage OpenAI-compatible) : comptée même si le contenu est inexploitable.
    const prompt = finiteNonNegative(data?.usage?.prompt_tokens);
    const completion = finiteNonNegative(data?.usage?.completion_tokens);
    if (prompt !== null) st.promptTokens = (st.promptTokens ?? 0) + prompt;
    if (completion !== null) st.completionTokens = (st.completionTokens ?? 0) + completion;
    const usage = { prompt, completion };
    const text = data?.choices?.[0]?.message?.content ?? '';
    const parsed = extractJson(text);
    if (!parsed) {
      const err = new Error('Réponse LLM non JSON.');
      err.status = res.status ?? null; err.kind = 'invalid_response'; err.retryAfterMs = null; err.usage = usage;
      throw err;
    }
    const latency = now() - started;
    if (Number.isFinite(latency) && latency >= 0) {
      st.latencies.push(latency);
      if (st.latencies.length > D.latencySamples) st.latencies.shift();
    }
    const tilt = Number(parsed.tilt);
    return {
      usage,
      value: {
        narrative: typeof parsed.narrative === 'string' ? parsed.narrative.slice(0, 400) : '',
        tilt: Number.isFinite(tilt) ? Math.max(-0.15, Math.min(0.15, tilt)) : 0,
      },
    };
  }

  /** Délai (ms) avant retry sur le même fournisseur, ou null si l'on doit passer au suivant. */
  function retryDelayMs(err, attempt, hasNext) {
    const jitterMs = D.jitterSeconds * random() * 1000;
    const ra = err.retryAfterMs;
    const raOk = ra !== null && ra !== undefined && ra <= D.retryAfterMaxWaitMs;
    if (err.kind === 'rate_limit') {
      // Un repli disponible vaut mieux qu'une attente ; sinon on respecte Retry-After s'il est court.
      if (hasNext || !raOk) return null;
      return ra + jitterMs;
    }
    const backoff = Math.min(D.backoffBaseSeconds * 2 ** attempt, D.backoffMaxSeconds) * 1000 + jitterMs;
    if (err.kind === 'timeout' || err.kind === 'network') return backoff;
    if (err.kind === 'server' && RETRYABLE_SERVER_STATUSES.has(err.status)) return raOk ? ra + jitterMs : backoff;
    return null;
  }

  /** Comptabilité d'un échec final sur un fournisseur : disjoncteur, refroidissement, télémétrie. */
  function recordFailure(provider, err, t) {
    const st = state.get(provider.name);
    const br = breakers.get(provider.name);
    st.failureCount += 1;
    st.lastErrorKind = err.kind || 'network';
    st.lastErrorStatus = err.status ?? null;
    if (err.kind === 'auth' || err.kind === 'not_found') {
      // Inutile de marteler : refroidissement long, hors disjoncteur (ce n'est pas une panne).
      st.cooldown = { until: t + D.authCooldownMs, durationMs: D.authCooldownMs, kind: err.kind, status: err.status ?? null };
      return;
    }
    if (!BREAKER_KINDS.has(err.kind)) return; // client (4xx) : jamais compté
    br.recordFailure(err, t);
    if (err.kind === 'rate_limit') {
      const dur = err.retryAfterMs > 0 ? err.retryAfterMs : D.rateLimitCooldownMs;
      st.cooldown = { until: t + dur, durationMs: dur, kind: 'rate_limit', status: err.status ?? 429 };
      if (br.state === 'OPEN') br.cooldownMs = dur; // un 429 n'impose pas les 5 min d'une panne
    }
  }

  /** Tente un fournisseur (avec au plus `maxRetries` reprises). Lève la dernière erreur classée. */
  async function tryProvider(provider, messages, purpose, hasNextFn) {
    const br = breakers.get(provider.name);
    const isProbe = br.state === 'HALF_OPEN';
    if (isProbe) br.probeInFlight = true;
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const value = await callProvider(provider, messages, purpose);
          const st = state.get(provider.name);
          st.successCount += 1;
          st.cooldown = null;
          br.recordSuccess(now());
          return value;
        } catch (e) {
          const err = e && e.kind ? e : Object.assign(new Error('Erreur interne du connecteur LLM.'), { kind: 'network', status: null, retryAfterMs: null });
          const delay = attempt < maxRetries ? retryDelayMs(err, attempt, hasNextFn()) : null;
          if (delay !== null && !rpmReached(provider, now())) {
            state.get(provider.name).failureCount += 1;
            await sleep(delay);
            continue;
          }
          recordFailure(provider, err, now());
          throw err;
        }
      }
    } finally {
      if (isProbe) br.probeInFlight = false;
    }
  }

  /**
   * Enrichit une couche. Tentative ordonnée des fournisseurs actifs ; dégradation
   * gracieuse si tous échouent (signal déterministe conservé, aucune valeur inventée).
   */
  async function analyzeLayer(layerKey, context) {
    const cacheKey = `llm:${layerKey}:${hashKey(JSON.stringify(context))}`;
    const hit = cache.get(cacheKey);
    if (hit.hit && !hit.stale) {
      return { ...hit.value, cached: true };
    }

    const messages = buildLayerPrompt(layerKey, context);
    const sourcesDown = [];
    const sourcesSkipped = [];
    let lastError = null;
    const order = orderedProviders();

    for (let i = 0; i < order.length; i += 1) {
      const provider = order[i];
      const t = now();
      if (cooldownActive(provider.name, t)) {
        sourcesDown.push(provider.name);
        lastError = lastError || Object.assign(new Error(`Fournisseur ${provider.name} en refroidissement.`), { kind: 'cooldown' });
        continue;
      }
      if (rpmReached(provider, t)) { // quota local atteint : on saute, sans compter d'échec
        state.get(provider.name).rpmSkips += 1;
        sourcesSkipped.push(provider.name);
        continue;
      }
      if (!breakers.get(provider.name).canRequest(t)) {
        sourcesDown.push(provider.name);
        lastError = lastError || Object.assign(new Error(`Circuit ouvert pour ${provider.name}.`), { kind: 'cooldown' });
        continue;
      }
      try {
        const value = await tryProvider(provider, messages, layerKey, () => order.slice(i + 1).some((p) => peekAdmissible(p, now())));
        const out = { ...value, provider: provider.name, model: provider.model, degraded: false };
        cache.set(cacheKey, out, CACHE_TTLS.fundamentals);
        return out;
      } catch (err) {
        sourcesDown.push(provider.name);
        lastError = err;
        logger?.warn(`Fournisseur LLM en échec (${provider.name})`, {
          job: 'llm_analyze',
          context: { provider: provider.name, kind: err.kind || null, status: err.status ?? null, error: 'Échec du connecteur LLM (détails masqués).' },
        });
      }
    }

    // Dégradation : aucun fournisseur n'a répondu. La couche conserve son signal déterministe.
    // Un appel « dégradé » est journalisé (aucun fournisseur n'a produit de réponse exploitable).
    record({ provider: 'none', model: 'none', purpose: layerKey, status: 'degraded', latency_ms: null, tokens_prompt: null, tokens_completion: null, cost_eur: 0 });
    return {
      narrative: '',
      tilt: 0,
      provider: null,
      model: null,
      degraded: true,
      sources_down: sourcesDown,
      ...(sourcesSkipped.length ? { sources_skipped: sourcesSkipped } : {}),
      error: lastError || sourcesSkipped.length ? 'Tous les fournisseurs LLM indisponibles.' : null,
    };
  }

  const WARNINGS = {
    auth: 'Authentification refusée par le fournisseur : vérifier la clé API (aucun nouvel essai avant la fin du refroidissement).',
    not_found: 'Modèle ou point d’accès introuvable chez le fournisseur : vérifier la configuration (aucun nouvel essai avant la fin du refroidissement).',
  };

  /** Santé des fournisseurs LLM (reprise du pattern getSourcesHealth) + télémétrie par fournisseur. */
  function getHealth() {
    const out = {};
    const warnings = [];
    const t = now();
    for (const provider of active) {
      const br = breakers.get(provider.name);
      const st = state.get(provider.name);
      const bs = br.status();
      const cd = cooldownActive(provider.name, t);
      let health;
      if (bs.state === 'OPEN' || (cd && (cd.kind === 'auth' || cd.kind === 'not_found'))) health = 'down';
      else if (bs.consecutive_failures > 0 || cd) health = 'degraded';
      else if (!bs.last_success_at) health = 'never_run';
      else health = 'ok';
      const warning = cd && WARNINGS[cd.kind] ? WARNINGS[cd.kind] : null;
      if (warning) warnings.push(`${provider.name} : ${warning}`);
      pruneWindow(st, t);
      const mean = meanLatency(provider.name);
      const tokens = st.promptTokens === null && st.completionTokens === null
        ? null : (st.promptTokens ?? 0) + (st.completionTokens ?? 0);
      out[provider.name] = {
        ...bs, status: health, model: provider.model, keyless: provider.keyless,
        ...(cd ? { cooldown_ms: cd.durationMs } : {}),
        last_error: bs.last_error || st.lastErrorKind ? 'Erreur de fournisseur LLM : consulter les journaux.' : null,
        last_error_kind: st.lastErrorKind,
        last_error_status: st.lastErrorStatus,
        cooldown_kind: cd ? cd.kind : null,
        cooldown_until: cd ? new Date(cd.until).toISOString() : null,
        cooldown_remaining_ms: cd ? Math.max(0, cd.until - t) : null,
        warning,
        telemetry: {
          success_count: st.successCount,
          failure_count: st.failureCount,
          latencies_ms: [...st.latencies],
          mean_latency_ms: mean === null ? null : Math.round(mean * 100) / 100,
          prompt_tokens: st.promptTokens,
          completion_tokens: st.completionTokens,
          total_tokens: tokens,
          rpm_limit: rpmLimit(provider),
          requests_last_minute: st.requestTimes.length,
          rpm_skips: st.rpmSkips,
        },
      };
    }
    const entries = Object.entries(out);
    const down = entries.filter(([, v]) => v.status === 'down' || v.status === 'degraded').map(([k]) => k);
    const unverified = entries.filter(([, v]) => v.status === 'never_run').map(([k]) => k);
    return {
      overall: entries.length === 0 ? 'disabled' : (down.length || unverified.length ? 'degraded' : 'ok'),
      mode: entries.length ? 'live' : 'disabled',
      sourcesDown: down, sourcesUnverified: unverified, warnings, sources: out,
    };
  }

  return { analyzeLayer, getHealth, providers: active };
}

/** Construit la liste des fournisseurs actifs à partir de la config. */
export function resolveLlmProviders(config) {
  const catalog = config.llmProviders || LLM_PROVIDER_CATALOG;
  return catalog.filter((p) => {
    if (p.keyless) return true;
    const key = p.apiKeyEnv ? (config.llmKeys?.[p.apiKeyEnv] || '') : '';
    return Boolean(key && key.trim());
  }).map((p) => {
    const key = p.apiKeyEnv ? (config.llmKeys?.[p.apiKeyEnv] || '') : '';
    return { ...p, apiKey: key.trim() };
  });
}
