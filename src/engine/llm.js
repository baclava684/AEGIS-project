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
 * Crée le router LLM. `providers` est la liste des fournisseurs activés
 * (filtrée par présence de clé pour les fournisseurs non keyless).
 * `usageRecorder` (optionnel) reçoit chaque appel fournisseur réellement tenté
 * (statut, latence, jetons) pour le journal d'usage — best-effort, jamais bloquant.
 */
export function createLlmRouter({ providers, fetchImpl = fetch, timeoutMs = 20_000, logger = null, usageRecorder = null }) {
  const active = [...providers].sort((a, b) => a.priority - b.priority);
  const breakers = new Map(active.map((p) => [p.name, new CircuitBreaker(p.name, { failureThreshold: 4, openDurationMs: 5 * 60_000 })]));
  const cache = new StaleWhileRevalidateCache();

  /** Journalisation best-effort : un échec d'enregistrement ne casse jamais l'analyse. */
  function record(entry) {
    if (typeof usageRecorder !== 'function') return;
    try {
      usageRecorder(entry);
    } catch {
      /* ignoré délibérément : le signal déterministe passe avant la télémétrie */
    }
  }

  async function callProvider(provider, messages, purpose) {
    const startedAt = Date.now();
    const url = `${provider.baseUrl.replace(/\/$/, '')}/chat/completions`;
    try {
      const res = await fetchImpl(url, {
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content ?? '';
      const parsed = extractJson(text);
      if (!parsed) throw new Error('Réponse LLM non JSON.');
      const tilt = Number(parsed.tilt);
      const usage = data?.usage && typeof data.usage === 'object' ? data.usage : null;
      record({
        provider: provider.name,
        model: provider.model,
        purpose,
        status: 'ok',
        latency_ms: Date.now() - startedAt,
        tokens_prompt: usage?.prompt_tokens ?? null,
        tokens_completion: usage?.completion_tokens ?? null,
        cost_eur: 0,
      });
      return {
        narrative: typeof parsed.narrative === 'string' ? parsed.narrative.slice(0, 400) : '',
        tilt: Number.isFinite(tilt) ? Math.max(-0.15, Math.min(0.15, tilt)) : 0,
      };
    } catch (err) {
      record({
        provider: provider.name,
        model: provider.model,
        purpose,
        status: 'error',
        latency_ms: Date.now() - startedAt,
        tokens_prompt: null,
        tokens_completion: null,
        cost_eur: 0,
      });
      throw err;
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
    let lastError = null;

    for (const provider of active) {
      const br = breakers.get(provider.name);
      try {
        const value = await br.execute(() => callProvider(provider, messages, layerKey));
        const out = { ...value, provider: provider.name, model: provider.model, degraded: false };
        cache.set(cacheKey, out, CACHE_TTLS.fundamentals);
        return out;
      } catch (err) {
        sourcesDown.push(provider.name);
        lastError = err;
        logger?.warn(`Fournisseur LLM en échec (${provider.name})`, {
          job: 'llm_analyze', context: { provider: provider.name, error: 'Échec du connecteur LLM (détails masqués).' },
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
      error: lastError ? 'Tous les fournisseurs LLM indisponibles.' : null,
    };
  }

  /** Santé des fournisseurs LLM (reprise du pattern getSourcesHealth). */
  function getHealth() {
    const out = {};
    for (const provider of active) {
      const st = breakers.get(provider.name).status();
      let health;
      if (st.state === 'OPEN') health = 'down';
      else if (st.consecutive_failures > 0) health = 'degraded';
      else if (!st.last_success_at) health = 'never_run';
      else health = 'ok';
      out[provider.name] = {
        ...st, status: health, model: provider.model, keyless: provider.keyless,
        last_error: st.last_error ? 'Erreur de fournisseur LLM : consulter les journaux.' : null,
      };
    }
    const entries = Object.entries(out);
    const down = entries.filter(([, v]) => v.status === 'down' || v.status === 'degraded').map(([k]) => k);
    const unverified = entries.filter(([, v]) => v.status === 'never_run').map(([k]) => k);
    return {
      overall: entries.length === 0 ? 'disabled' : (down.length || unverified.length ? 'degraded' : 'ok'),
      mode: entries.length ? 'live' : 'disabled',
      sourcesDown: down, sourcesUnverified: unverified, sources: out,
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
