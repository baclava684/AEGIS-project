import test from 'node:test';
import assert from 'node:assert/strict';
import { createLlmRouter, parseRetryAfterMs, classifyHttpStatus } from '../src/engine/llm.js';

// Banc d'essai : horloge, sommeil et aléa injectés, fetch factice scénarisé.
const SECRET = 'sk-SECRET-KEY-DO-NOT-LEAK-123456';
const ctx = (n) => ({ ticker: `T${n}.PA`, label: `cas ${n}`, direction: 0.1, evidence: [] });
const okBody = (usage) => ({ choices: [{ message: { content: JSON.stringify({ narrative: 'ok', tilt: 0.01 }) } }], ...(usage ? { usage } : {}) });

function bench({ providers, script, latency = {} }) {
  const clock = { t: 1_700_000_000_000 };
  const sleeps = [];
  const calls = [];
  const fetchImpl = async (url, init) => {
    const name = providers.find((p) => url.startsWith(p.baseUrl))?.name;
    calls.push({ name, url, auth: init.headers.Authorization });
    clock.t += latency[name] ?? 10;
    const step = script(name, calls.filter((c) => c.name === name).length, calls.length);
    return {
      ok: step.status === undefined || step.status < 400,
      status: step.status ?? 200,
      headers: new Map(Object.entries(step.headers || {}).map(([k, v]) => [k.toLowerCase(), v])),
      json: async () => step.body ?? okBody(step.usage),
    };
  };
  const router = createLlmRouter({
    providers, fetchImpl, now: () => clock.t, random: () => 0.5,
    sleep: async (ms) => { sleeps.push(ms); clock.t += ms; },
  });
  return { router, clock, sleeps, calls };
}

const prov = (name, extra = {}) => ({
  name, baseUrl: `https://${name}.example.test/v1`, apiKey: '', model: `m-${name}`, keyless: true, priority: 1, ...extra,
});

test('classifyHttpStatus et parseRetryAfterMs', () => {
  assert.equal(classifyHttpStatus(429), 'rate_limit');
  assert.equal(classifyHttpStatus(401), 'auth');
  assert.equal(classifyHttpStatus(403), 'auth');
  assert.equal(classifyHttpStatus(404), 'not_found');
  assert.equal(classifyHttpStatus(408), 'timeout');
  assert.equal(classifyHttpStatus(503), 'server');
  assert.equal(classifyHttpStatus(400), 'client');
  assert.equal(parseRetryAfterMs('30'), 30_000);
  assert.equal(parseRetryAfterMs('99999'), 600_000, 'plafonné à 10 min');
  assert.equal(parseRetryAfterMs('Wed, 21 Oct 2015 07:28:30 GMT', Date.parse('Wed, 21 Oct 2015 07:28:00 GMT')), 30_000);
  assert.equal(parseRetryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('Thu, 22 Oct 2015 07:28:00 GMT')), null, 'date passée : inconnu');
  assert.equal(parseRetryAfterMs('n’importe quoi'), null);
  assert.equal(parseRetryAfterMs(null), null);
});

test('400 répétés : disjoncteur fermé, aucun retry, pas de refroidissement', async () => {
  const a = prov('a');
  const { router, calls, sleeps } = bench({ providers: [a], script: () => ({ status: 400 }) });
  for (let i = 0; i < 5; i += 1) {
    const r = await router.analyzeLayer('x', ctx(i));
    assert.equal(r.degraded, true);
  }
  assert.equal(calls.length, 5, 'un seul appel par tentative, aucun retry');
  assert.equal(sleeps.length, 0);
  const h = router.getHealth().sources.a;
  assert.equal(h.state, 'CLOSED');
  assert.equal(h.cooldown_remaining_ms, null);
  assert.equal(h.telemetry.failure_count, 5);
  assert.equal(h.last_error_kind, 'client');
});

test('429 + Retry-After: 30 : refroidissement ≈ 30 s et fournisseur suivant utilisé', async () => {
  const a = prov('a', { priority: 1 });
  const b = prov('b', { priority: 2 });
  const { router, calls, sleeps } = bench({
    providers: [a, b],
    script: (name) => (name === 'a' ? { status: 429, headers: { 'Retry-After': '30' } } : {}),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.equal(r.provider, 'b');
  assert.equal(sleeps.length, 0, 'un repli existe : pas d’attente sur le même fournisseur');
  assert.deepEqual(calls.map((c) => c.name), ['a', 'b']);
  const h = router.getHealth().sources.a;
  assert.equal(h.cooldown_kind, 'rate_limit');
  assert.equal(h.cooldown_ms, 30_000);
  assert.ok(Math.abs(h.cooldown_remaining_ms - 30_000) <= 50);
  // Deuxième appel : « a » est en refroidissement et n'est pas rappelé.
  const r2 = await router.analyzeLayer('x', ctx(2));
  assert.equal(r2.provider, 'b');
  assert.equal(calls.filter((c) => c.name === 'a').length, 1);
});

test('429 sans Retry-After : refroidissement par défaut de 30 s (pas 5 min)', async () => {
  const { router } = bench({ providers: [prov('a')], script: () => ({ status: 429 }) });
  await router.analyzeLayer('x', ctx(1));
  assert.equal(router.getHealth().sources.a.cooldown_ms, 30_000);
});

test('429 sur le dernier fournisseur avec Retry-After court : une reprise après attente', async () => {
  const { router, sleeps, calls } = bench({
    providers: [prov('a')],
    script: (n, nth) => (nth === 1 ? { status: 429, headers: { 'Retry-After': '2' } } : {}),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.equal(r.provider, 'a');
  assert.equal(calls.length, 2);
  assert.equal(sleeps[0], 2000 + 0.75 * 0.5 * 1000);
});

test('503 puis 200 : un retry réussit sur le même fournisseur (backoff 0,5 s + jitter)', async () => {
  const a = prov('a'); const b = prov('b', { priority: 2 });
  const { router, calls, sleeps } = bench({
    providers: [a, b],
    script: (name, nth) => (name === 'a' && nth === 1 ? { status: 503 } : {}),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.equal(r.provider, 'a');
  assert.deepEqual(calls.map((c) => c.name), ['a', 'a']);
  assert.equal(sleeps.length, 1);
  assert.equal(sleeps[0], 500 + 0.75 * 0.5 * 1000);
  const h = router.getHealth().sources.a;
  assert.equal(h.state, 'CLOSED');
  assert.equal(h.telemetry.success_count, 1);
  assert.equal(h.telemetry.failure_count, 1);
});

test('503 persistant : un seul retry puis fournisseur suivant ; 4 échecs ouvrent le disjoncteur', async () => {
  const { router, calls } = bench({
    providers: [prov('a'), prov('b', { priority: 2 })],
    script: (name) => (name === 'a' ? { status: 503 } : {}),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.equal(r.provider, 'b');
  assert.equal(calls.filter((c) => c.name === 'a').length, 2);
  for (let i = 2; i < 5; i += 1) await router.analyzeLayer('x', ctx(i));
  assert.equal(router.getHealth().sources.a.state, 'OPEN');
});

test('500 : compté (server) mais non rejoué sur le même fournisseur', async () => {
  const { router, calls } = bench({
    providers: [prov('a'), prov('b', { priority: 2 })],
    script: (name) => (name === 'a' ? { status: 500 } : {}),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.equal(r.provider, 'b');
  assert.equal(calls.filter((c) => c.name === 'a').length, 1);
  assert.equal(router.getHealth().sources.a.consecutive_failures, 1);
});

test('401 : refroidissement long (6 h) + avertissement, aucun retry ni nouvel appel', async () => {
  const a = prov('a', { keyless: false, apiKey: SECRET });
  const { router, calls, sleeps } = bench({
    providers: [a, prov('b', { priority: 2 })],
    script: (name) => (name === 'a' ? { status: 401 } : {}),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.equal(r.provider, 'b');
  assert.equal(sleeps.length, 0);
  await router.analyzeLayer('x', ctx(2));
  assert.equal(calls.filter((c) => c.name === 'a').length, 1);
  const health = router.getHealth();
  const h = health.sources.a;
  assert.equal(h.cooldown_ms, 6 * 3_600_000);
  assert.equal(h.cooldown_kind, 'auth');
  assert.equal(h.status, 'down');
  assert.equal(h.state, 'CLOSED', 'pas une panne : le disjoncteur n’est pas ouvert');
  assert.match(h.warning, /clé API/);
  assert.equal(health.warnings.length, 1);
});

test('404 : refroidissement long, avertissement « introuvable »', async () => {
  const { router } = bench({ providers: [prov('a')], script: () => ({ status: 404 }) });
  await router.analyzeLayer('x', ctx(1));
  const h = router.getHealth().sources.a;
  assert.equal(h.cooldown_kind, 'not_found');
  assert.match(h.warning, /introuvable/);
});

test('rpm=2 : le troisième appel dans la minute passe au fournisseur suivant, sans échec compté', async () => {
  const { router, calls, clock } = bench({
    providers: [prov('a', { rpm: 2 }), prov('b', { priority: 2 })],
    script: () => ({}),
  });
  const names = [];
  for (let i = 0; i < 3; i += 1) names.push((await router.analyzeLayer('x', ctx(i))).provider);
  assert.deepEqual(names, ['a', 'a', 'b']);
  const h = router.getHealth().sources.a;
  assert.equal(h.telemetry.failure_count, 0);
  assert.equal(h.consecutive_failures, 0);
  assert.equal(h.telemetry.rpm_skips, 1);
  assert.equal(h.telemetry.rpm_limit, 2);
  clock.t += 61_000;
  assert.equal((await router.analyzeLayer('x', ctx(9))).provider, 'a', 'fenêtre glissante : « a » redevient disponible');
  assert.equal(calls.length, 4);
});

test('tous les fournisseurs à leur rpm : dégradé avec sources_skipped, sans échec', async () => {
  const { router } = bench({ providers: [prov('a', { rpm: 1 })], script: () => ({}) });
  await router.analyzeLayer('x', ctx(1));
  const r = await router.analyzeLayer('x', ctx(2));
  assert.equal(r.degraded, true);
  assert.deepEqual(r.sources_skipped, ['a']);
  assert.deepEqual(r.sources_down, []);
});

test('latence : à priorité égale, le fournisseur le plus rapide passe en premier (priorité reste première)', async () => {
  const slow = prov('slow'); const fast = prov('fast'); const later = prov('later', { priority: 2 });
  const { router, calls } = bench({
    providers: [slow, fast, later], script: () => ({}), latency: { slow: 400, fast: 20, later: 1 },
  });
  for (let i = 0; i < 10; i += 1) await router.analyzeLayer('x', ctx(i));
  const last = calls.slice(-5).map((c) => c.name);
  assert.deepEqual(last, ['fast', 'fast', 'fast', 'fast', 'fast']);
  assert.ok(!calls.some((c) => c.name === 'later'), 'priorité explicite prioritaire sur la latence');
  const h = router.getHealth().sources;
  assert.ok(h.fast.telemetry.mean_latency_ms < h.slow.telemetry.mean_latency_ms);
  assert.ok(h.fast.telemetry.latencies_ms.length <= 10);
  assert.equal(h.later.telemetry.mean_latency_ms, null, 'latence inconnue = null, jamais 0');
});

test('télémétrie : anneau de 10 latences et tokens cumulés depuis usage', async () => {
  const { router } = bench({
    providers: [prov('a')],
    script: () => ({ usage: { prompt_tokens: 100, completion_tokens: 20 } }),
  });
  for (let i = 0; i < 12; i += 1) await router.analyzeLayer('x', ctx(i));
  const t = router.getHealth().sources.a.telemetry;
  assert.equal(t.latencies_ms.length, 10);
  assert.equal(t.success_count, 12);
  assert.equal(t.prompt_tokens, 1200);
  assert.equal(t.completion_tokens, 240);
  assert.equal(t.total_tokens, 1440);
});

test('tokens inconnus : null et non 0', async () => {
  const { router } = bench({ providers: [prov('a')], script: () => ({}) });
  await router.analyzeLayer('x', ctx(1));
  const t = router.getHealth().sources.a.telemetry;
  assert.equal(t.prompt_tokens, null);
  assert.equal(t.total_tokens, null);
});

test('timeout / réseau : classés et rejoués une fois ; aucune clé ni URL dans les erreurs, la santé ou les journaux', async () => {
  const logs = [];
  const a = prov('a', { keyless: false, apiKey: SECRET });
  const clock = { t: 0 };
  const router = createLlmRouter({
    providers: [a],
    now: () => clock.t, random: () => 0, sleep: async (ms) => { clock.t += ms; },
    logger: { warn: (m, c) => logs.push(JSON.stringify([m, c])) },
    fetchImpl: async (url, init) => {
      const e = new TypeError(`fetch failed ${url} ${init.headers.Authorization}`);
      e.name = 'TypeError';
      throw e;
    },
  });
  const r = await router.analyzeLayer('x', ctx(1));
  const h = router.getHealth();
  const dump = JSON.stringify([r, h, logs]);
  assert.equal(r.degraded, true);
  assert.equal(h.sources.a.last_error_kind, 'network');
  assert.equal(h.sources.a.telemetry.failure_count, 2, 'tentative + un retry');
  assert.ok(!dump.includes(SECRET), 'la clé ne doit apparaître nulle part');
  assert.ok(!dump.includes('example.test'), 'l’URL ne doit pas fuiter');
});

test('AbortSignal.timeout : classé timeout', async () => {
  const router = createLlmRouter({
    providers: [prov('a')], maxRetries: 0,
    fetchImpl: async () => { const e = new Error('The operation was aborted'); e.name = 'TimeoutError'; throw e; },
  });
  await router.analyzeLayer('x', ctx(1));
  assert.equal(router.getHealth().sources.a.last_error_kind, 'timeout');
});

test('compatibilité : en-têtes absents (mocks historiques) et forme de réponse inchangée', async () => {
  const router = createLlmRouter({
    providers: [prov('a')],
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => okBody() }),
  });
  const r = await router.analyzeLayer('x', ctx(1));
  assert.deepEqual(Object.keys(r).sort(), ['degraded', 'model', 'narrative', 'provider', 'tilt']);
  const h = router.getHealth();
  for (const k of ['overall', 'mode', 'sourcesDown', 'sourcesUnverified', 'sources']) assert.ok(k in h);
  assert.equal(h.sources.a.status, 'ok');
});
