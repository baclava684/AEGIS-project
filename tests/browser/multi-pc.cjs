// Scénario d'acceptation « multi-PC » (cahier OSS, partie XV §5) dans Chromium : deux contextes de navigateur
// indépendants (cookies et localStorage séparés, comme deux ordinateurs) avec la même clé, plus une autre clé.
// Usage : MULTI_PC_BASE_URL=http://127.0.0.1:3094 node tests/browser/multi-pc.cjs <fichier clé A> <fichier clé autre utilisateur> [rapport.json]
const fs = require('node:fs'); const assert = require('node:assert/strict'); const { chromium } = require('playwright');
const base = process.env.MULTI_PC_BASE_URL;
if (!base) throw new Error('MULTI_PC_BASE_URL requis (instance isolée).');
const keyA = fs.readFileSync(process.argv[2], 'utf8').trim();
const keyOther = fs.readFileSync(process.argv[3], 'utf8').trim();
const CSRF = { 'X-Requested-With': 'meridien-spa' };
const steps = [];
const step = (name, detail = {}) => { steps.push({ step: steps.length + 1, name, ...detail }); console.log(`✔ ${steps.length}. ${name}`); };

(async () => {
  const browser = await chromium.launch();
  const pcA = await browser.newContext({ userAgent: 'Mozilla/5.0 (Meridien PC-A)' });
  const pcB = await browser.newContext({ userAgent: 'Mozilla/5.0 (Meridien PC-B)' });
  try {
    for (const ctx of [pcA, pcB]) assert.equal((await ctx.request.post(`${base}/api/v1/auth/login`, { data: { api_key: keyA }, headers: CSRF })).status(), 200);
    step('Connexion de la même clé depuis deux contextes indépendants');

    // 2–3. Modification sur A, lecture sur B (état persistant côté serveur) + latence observée.
    const name = `Règle multi-PC ${Date.now()}`;
    const t0 = Date.now();
    const created = await pcA.request.post(`${base}/api/v1/alerts/rules`, { data: { name, kind: 'price_change_pct', params: { threshold_pct: 7, direction: 'either' } }, headers: CSRF });
    assert.equal(created.status(), 201);
    const ruleId = (await created.json()).rule.id;
    const pageB = await pcB.newPage();
    await pageB.goto(`${base}/alertes`);
    await pageB.getByText(name).waitFor();
    step('Règle créée sur A visible sur B après rechargement (persistance serveur)', { propagation_ms: Date.now() - t0 });

    // 4. Modifications concurrentes du même enregistrement : confirmer la même action d'assistant depuis A et B.
    const conv = await (await pcA.request.post(`${base}/api/v1/assistant/conversations`, { data: { title: 'Concurrence' }, headers: CSRF })).json();
    const posted = await (await pcA.request.post(`${base}/api/v1/assistant/conversations/${conv.conversation.id}/messages`, { data: { text: 'Stratégie prudente horizon 3 ans perte maximale 10 %' }, headers: CSRF })).json();
    const action = posted.conversation.actions.find((a) => a.kind === 'save_strategy');
    assert.ok(action, 'action save_strategy proposée');
    const [r1, r2] = await Promise.all([pcA, pcB].map((ctx) => ctx.request.post(`${base}/api/v1/assistant/actions/${action.id}/confirm`, { data: {}, headers: CSRF })));
    const statuses = [r1.status(), r2.status()].sort();
    assert.deepEqual(statuses, [200, 409], `une seule exécution, l'autre refusée : ${statuses}`);
    const strategies = await (await pcB.request.get(`${base}/api/v1/assistant/conversations/${conv.conversation.id}`)).json();
    assert.equal(strategies.conversation.actions.filter((a) => a.id === action.id && a.status === 'executed').length, 1);
    step('Confirmation concurrente de la même action : exactement une exécution, l’autre reçoit 409', { statuses });

    // 5–6. B hors ligne, A modifie, B revient : état récupéré sans doublon ni perte.
    await pcB.setOffline(true);
    const offline = await pageB.evaluate(() => fetch('/api/v1/alerts/rules').then(() => 'ok', () => 'network_error'));
    assert.equal(offline, 'network_error');
    assert.equal((await pcA.request.post(`${base}/api/v1/alerts/rules/${ruleId}/active`, { data: { active: false }, headers: CSRF })).status(), 200);
    await pcB.setOffline(false);
    const rulesB = (await (await pcB.request.get(`${base}/api/v1/alerts/rules`)).json()).rules;
    assert.equal(rulesB.filter((r) => r.name === name).length, 1, 'aucun doublon');
    assert.equal(rulesB.find((r) => r.id === ruleId).active, false, 'modification faite pendant la coupure récupérée');
    step('Coupure réseau de B, modification sur A, reconnexion : état récupéré, sans doublon');

    // 9. localStorage n'est pas la source de vérité : effacé sur B, les données restent.
    await pageB.evaluate(() => localStorage.clear());
    await pageB.reload();
    await pageB.getByText(name).waitFor();
    step('localStorage effacé sur B : données toujours présentes (source de vérité serveur)');

    // 7. A révoque la session de B depuis l'interface (Admin > Sessions actives).
    const pageA = await pcA.newPage();
    pageA.on('dialog', (d) => d.accept());
    await pageA.goto(`${base}/admin`);
    const row = pageA.locator('#sessions tr', { hasText: 'PC-B' }).filter({ has: pageA.locator('[data-session-revoke]') }).first();
    await row.locator('[data-session-revoke]').click();
    await pageA.waitForFunction(() => !document.querySelector('#sessions tr td')?.closest('table')?.innerText.includes('PC-B') || [...document.querySelectorAll('#sessions tr')].some((tr) => tr.innerText.includes('PC-B') && !tr.querySelector('[data-session-revoke]')));
    assert.equal((await pcB.request.get(`${base}/api/v1/alerts/rules`)).status(), 401, 'session de B révoquée');
    assert.equal((await (await pcB.request.get(`${base}/api/v1/auth/me`)).json()).authenticated, false);
    assert.equal((await pcA.request.get(`${base}/api/v1/alerts/rules`)).status(), 200, 'A reste connecté');
    step('Session de B révoquée depuis l’interface de A : B n’accède plus aux données protégées, A reste connecté');

    // 8. Un autre utilisateur (autre clé) ne voit ni ne modifie les données de A.
    const other = await browser.newContext();
    assert.equal((await other.request.post(`${base}/api/v1/auth/login`, { data: { api_key: keyOther }, headers: CSRF })).status(), 200);
    const otherRules = (await (await other.request.get(`${base}/api/v1/alerts/rules`)).json()).rules;
    assert.ok(!otherRules.some((r) => r.id === ruleId));
    assert.equal((await other.request.post(`${base}/api/v1/alerts/rules/${ruleId}/active`, { data: { active: true }, headers: CSRF })).status(), 404);
    assert.equal((await other.request.get(`${base}/api/v1/assistant/conversations/${conv.conversation.id}`)).status(), 404);
    await other.close();
    step('Autre clé : aucune lecture ni écriture des données de A (404)');

    if (process.argv[4]) fs.writeFileSync(process.argv[4], `${JSON.stringify({ base_is_isolated_instance: true, steps }, null, 2)}\n`);
  } finally {
    await pcA.close(); await pcB.close(); await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
