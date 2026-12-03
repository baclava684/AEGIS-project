import test from 'node:test';
import assert from 'node:assert/strict';
import { createLlmRouter, resolveLlmProviders, LLM_PROVIDER_CATALOG, extractJson } from '../src/engine/llm.js';

// Helper : construire un fetch mock qui renvoie une réponse OpenAI-compatible.
function mockFetch(payload, { ok = true, status = 200 } = {}) {
  return async () => ({
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  });
}

const okResponse = (narrative, tilt) => ({
  choices: [{ message: { content: JSON.stringify({ narrative, tilt }) } }],
});

test('LLM : extractJson tolère le markdown et extrait le premier objet JSON', () => {
  assert.deepEqual(extractJson('blabla {"narrative":"x","tilt":0.1} fin'), { narrative: 'x', tilt: 0.1 });
  assert.equal(extractJson('aucun json'), null);
  assert.equal(extractJson('{ malformé'), null);
});

test('LLM : resolveLlmProviders active les keyless et les fournis avec clé', () => {
  const cfg = { llmKeys: { GROQ_API_KEY: 'gsk_test_key_123', OPENROUTER_API_KEY: '' } };
  const providers = resolveLlmProviders(cfg);
  const names = providers.map((p) => p.name);
  // Les keyless (ovh, kilo, llm7) sont actifs sans clé
  assert.ok(names.includes('llm_ovh'));
  assert.ok(names.includes('llm_kilo'));
  assert.ok(names.includes('llm_llm7'));
  // Groq est actif car la clé est fournie
  assert.ok(names.includes('llm_groq'));
  const groq = providers.find((p) => p.name === 'llm_groq');
  assert.equal(groq.apiKey, 'gsk_test_key_123');
  // OpenRouter est exclu car la clé est vide
  assert.ok(!names.includes('llm_openrouter'));
});

test('LLM : analyse de couche retourne narration + tilt borné, avec fournisseur', async () => {
  const router = createLlmRouter({
    providers: [LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_ovh')],
    fetchImpl: mockFetch(okResponse('Fondamentaux solides.', 0.05)),
  });
  const res = await router.analyzeLayer('fondamentaux', {
    ticker: 'AIR.PA', label: 'résultats', direction: 0.3, evidence: ['e1'], facts: 'EBIT 15%',
  });
  assert.equal(res.degraded, false);
  assert.equal(res.provider, 'llm_ovh');
  assert.equal(res.tilt, 0.05);
  assert.match(res.narrative, /Fondamentaux/);
});

test('LLM : tilt est borné à ±0.15 même si le modèle dépasse', async () => {
  const router = createLlmRouter({
    providers: [LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_kilo')],
    fetchImpl: mockFetch(okResponse('trop', 9.9)),
  });
  const res = await router.analyzeLayer('macro', { ticker: 'MC.PA', label: 'x', direction: 0, evidence: [] });
  assert.equal(res.tilt, 0.15);
});

test('LLM : dégradation gracieuse si tous les fournisseurs échouent (aucune valeur inventée)', async () => {
  const router = createLlmRouter({
    providers: [
      LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_ovh'),
      LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_kilo'),
    ],
    fetchImpl: mockFetch({ error: 'boom' }, { ok: false, status: 503 }),
  });
  const res = await router.analyzeLayer('secteur', { ticker: 'AIR.PA', label: 'x', direction: 0.2, evidence: [] });
  assert.equal(res.degraded, true);
  assert.equal(res.tilt, 0);
  assert.equal(res.narrative, '');
  assert.equal(res.provider, null);
  assert.equal(res.sources_down.length, 2);
});

test('LLM : rotation — le deuxième fournisseur est essayé si le premier échoue', async () => {
  let call = 0;
  const fetchImpl = async () => {
    call += 1;
    if (call === 1) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => okResponse('récupération', 0.02) };
  };
  const router = createLlmRouter({
    providers: [
      LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_ovh'),
      LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_kilo'),
    ],
    fetchImpl,
  });
  const res = await router.analyzeLayer('dividendes', { ticker: 'MC.PA', label: 'x', direction: 0, evidence: [] });
  assert.equal(res.degraded, false);
  assert.equal(res.provider, 'llm_kilo');
  assert.equal(res.tilt, 0.02);
});

test('LLM : santé expose les fournisseurs actifs avec status', async () => {
  const router = createLlmRouter({
    providers: [LLM_PROVIDER_CATALOG.find((p) => p.name === 'llm_ovh')],
    fetchImpl: mockFetch(okResponse('ok', 0)),
  });
  await router.analyzeLayer('fondamentaux', { ticker: 'AIR.PA', label: 'x', direction: 0, evidence: [] });
  const health = router.getHealth();
  assert.equal(health.sources.llm_ovh.status, 'ok');
  assert.equal(health.sources.llm_ovh.keyless, true);
  assert.ok(health.sources.llm_ovh.model);
});

test('LLM : sans fournisseur actif, santé est disabled', () => {
  const router = createLlmRouter({ providers: [], fetchImpl: mockFetch(okResponse('x', 0)) });
  const health = router.getHealth();
  assert.equal(health.overall, 'disabled');
  assert.equal(health.mode, 'disabled');
});

test('LLM : désactivé par défaut (aucune sortie de données vers un tiers sans opt-in explicite)', async () => {
  const { loadConfig } = await import('../src/config.js');
  const previous = process.env.ENABLE_LLM;
  delete process.env.ENABLE_LLM;
  try {
    const config = loadConfig({});
    assert.equal(config.enableLlm, false, 'ENABLE_LLM doit être faux par défaut');
  } finally {
    if (previous !== undefined) process.env.ENABLE_LLM = previous;
  }
  process.env.ENABLE_LLM = 'true';
  try {
    assert.equal(loadConfig({}).enableLlm, true, 'l\'opt-in explicite doit rester possible');
  } finally {
    delete process.env.ENABLE_LLM;
    if (previous !== undefined) process.env.ENABLE_LLM = previous;
  }
});
