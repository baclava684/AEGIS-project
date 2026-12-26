// What an owner does on the administration pages: `ADMIN_UI_BASE_URL=http://127.0.0.1:3097 ADMIN_UI_KEY=… node tests/browser/admin-pages.cjs` (isolated demo instance).
// A key shown only once was erased by the next action; a request was rejected and a model retired in one click; the journal stopped at twenty articles; two tabs undid each other's settings.
const assert = require('node:assert/strict');
const { BROWSER, launch, settled } = require('./support.cjs');

const base = process.env.ADMIN_UI_BASE_URL; const key = process.env.ADMIN_UI_KEY; if (!base || !key) throw new Error('ADMIN_UI_BASE_URL and ADMIN_UI_KEY required (isolated instance).');

(async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' }); const headers = { 'X-Requested-With': 'aegis-spa' };
    assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers })).status(), 200);
    const post = async (route, data) => { const res = await context.request.post(base + route, { data, headers }); assert.ok(res.ok(), `${route}: ${res.status()} ${await res.text()}`); return res.json(); };
    const page = await context.newPage(); const errors = []; page.on('pageerror', (err) => errors.push(err.message)); const questions = []; let agree = true; page.on('dialog', (dialog) => { questions.push(dialog.message()); return agree ? dialog.accept() : dialog.dismiss(); });
    const open = async (address, where = page) => { await where.goto(base + address); await settled(where); };

    // Two requests: the first is approved, the second rejected before the key of the first was copied.
    for (const [prenom, email] of [['Ada', 'ada@example.org'], ['Alan', 'alan@example.org']]) await post('/api/v1/access-requests', { prenom, nom: 'Test', email, telephone: '+33 1 02 03 04 05', profil: 'professionnel', objectif: 'Read the research pages', rgpd: true, _company: '' });
    await open('/admin'); const text = await page.locator('#app-main').innerText(); assert.match(text, /\+33 1 02 03 04 05/); assert.match(text, /Professional/); assert.doesNotMatch(text, /professionnel/);
    const card = page.locator('#adm-issued-key'); const secret = () => card.locator('code').innerText();
    await page.locator('[data-approve]').first().click(); await card.locator('code').waitFor(); const issued = await secret(); assert.match(issued, /^mrd_/);
    agree = false; await page.locator('[data-reject]').first().click(); assert.match(questions.at(-1), /Reject the request of (Ada|Alan) Test\?/); assert.equal(await page.locator('[data-reject]').count(), 1, 'the answer "no" is respected');
    agree = true; await page.locator('[data-reject]').first().click(); await page.waitForFunction(() => !document.querySelector('[data-reject]')); await settled(page); assert.equal(await secret(), issued, 'the key is still there');
    await open('/methode'); await page.locator('#adm-issued-key').waitFor({ state: 'detached' }); await page.locator('#main-nav a[href="/admin"]').evaluate((link) => link.click()); await settled(page); assert.equal(await page.locator('#adm-issued-key code').count(), 0, 'a page loaded again has forgotten it');
    console.log('ok - a key shown once stays until it is hidden; a request is rejected after a question that names the person');

    // A key made from the form at the bottom of the page is brought into view.
    await page.getByLabel('New key').fill('Seen at once'); await page.locator('#adm-key-form button[type="submit"]').click(); await card.locator('code').waitFor(); const box = await card.locator('code').boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= 900, `key at ${Math.round(box.y)} px`);
    if (BROWSER === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }); // the others have no such permission await page.locator('[data-key-copy]').first().click(); await page.locator('#app-toast').filter({ hasText: /copied|Ctrl\+C/ }).waitFor(); // A second one does not replace the first; each is hidden by itself.
    await page.getByLabel('New key').fill('Second one'); await page.locator('#adm-key-form button[type="submit"]').click(); await page.waitForFunction(() => document.querySelectorAll('#adm-issued-key code').length === 2); const two = await card.locator('code').allInnerTexts(); assert.equal(new Set(two).size, 2);
    await page.locator('[data-key-done]').first().click(); assert.deepEqual(await card.locator('code').allInnerTexts(), [two[1]]); await page.locator('[data-key-done]').click(); assert.equal(await card.innerText(), '');

    // The provider chosen and the key being typed survive the test of another one; the result of a collection stays, in words.
    const second = page.locator('#provider-key-form input[name="provider"]').nth(1);
    if (await second.count() && await second.isEnabled()) { await second.evaluate((el) => el.click()); const chosen = await second.inputValue(); await page.locator('#provider-key-secret').fill('typed-but-not-saved'); await page.locator('#btn-backfill-run').click(); await page.locator('#backfill-status').filter({ hasText: /not started/ }).waitFor(); assert.equal(await page.locator('#provider-key-form input[name="provider"]:checked').inputValue(), chosen); assert.equal(await page.locator('#provider-key-secret').inputValue(), 'typed-but-not-saved'); }
    else { await page.locator('#btn-backfill-run').click(); await page.locator('#backfill-status').filter({ hasText: /not started/ }).waitFor(); }
    assert.match(await page.locator('#backfill-status').innerText(), /ENABLE_LIVE_FETCH/); console.log('ok - a new key is in view; the result of a collection stays on the page');

    // The operations on the notes and the audit trail answer in words.
    const answer = page.locator('#adm-vault-result'); for (const [button, words] of [['integrity', /^Integrity check — [\d,]+ file\(s\) checked\. /], ['replay', / — 0 waiting writing\(s\) done, 0 still waiting\.$/], ['snapshot', / — Copy made: \S+vault-snapshot-\S+\. \d+ copy\(ies\) kept, \d+ old one\(s\) removed\.$/]]) { await page.locator(`#adm-${button}`).click(); await page.waitForFunction((re) => new RegExp(re).test(document.getElementById('adm-vault-result').innerText), words.source); assert.doesNotMatch(await answer.innerText(), /[{}"]/); }
    await open('/admin'); const trail = await page.locator('section.c-card').last().innerText(); assert.match(trail, /api_key_create/); assert.match(trail, /role: viewer · scopes: read:data, read:vault/); assert.doesNotMatch(trail, /\{"/); console.log('ok - the operations on the notes and the audit trail are in words');

    // A model: retired after a question, and restored.
    await open('/modeles'); const models = page.locator('details.c-details'); const at = await models.evaluateAll((list) => list.findIndex((el) => el.querySelector('[data-status="retired"]'))); assert.ok(at >= 0); const id = await models.nth(at).locator('[data-status="retired"]').getAttribute('data-model');
    const press = async (status) => { await page.locator(`[data-model="${id}"][data-status="${status}"]`).evaluate((el) => el.click()); }; const asked = questions.length; const stateOf = async () => (await (await context.request.get(`${base}/api/v1/models`)).json()).models.find((m) => m.id === id).status; const first = await stateOf();
    agree = false; await press('retired'); assert.equal(questions.length, asked + 1); assert.equal(await stateOf(), first); agree = true; await press('retired'); await page.locator(`[data-model="${id}"][data-status="candidate"]`).waitFor({ state: 'attached' }); assert.equal(await stateOf(), 'retired');
    await press('candidate'); await page.locator(`[data-model="${id}"][data-status="retired"]`).waitFor({ state: 'attached' }); assert.notEqual(await stateOf(), 'retired'); console.log('ok - a model is retired after a question, and can be restored');

    // The journal: every article can be reached.
    const { pagination } = await (await context.request.get(`${base}/api/v1/journal`)).json(); for (let i = pagination.total; i < 23; i += 1) await post('/api/v1/journal', { title: `Article number ${i} of the check`, body_md: 'A text long enough to be accepted by the journal, written by the check of the browser only. '.repeat(2) });
    await open('/journal'); assert.equal(await page.locator('#app-main article').count(), 20); await page.locator('#journal-next').click(); await page.locator('#journal-prev:not([disabled])').waitFor(); assert.equal(await page.locator('#app-main article').count(), Math.max(23, pagination.total) - 20); assert.ok(await page.locator('#journal-next').isDisabled()); console.log('ok - the journal goes past its twentieth article');

    // Two tabs: each change is kept.
    const other = await context.newPage(); await open('/parametres'); await open('/parametres', other); const kept = () => page.evaluate(() => Object.values(localStorage).filter((v) => v.includes('"density"')).map((v) => JSON.parse(v))[0]);
    await page.locator('[data-accent]').nth(2).click(); const accent = (await kept()).accent; const density = other.locator('input[name="density"]:not(:checked)').first(); const value = await density.inputValue(); await other.waitForFunction((x) => Object.values(localStorage).some((v) => v.includes(`"accent":"${x}"`)), accent); await density.evaluate((el) => el.click()); await page.waitForFunction((x) => Object.values(localStorage).some((v) => v.includes(`"density":"${x}"`)), value); const now = await kept(); assert.equal(now.accent, accent, 'the colour chosen in the first tab'); assert.equal(now.density, value); console.log('ok - two tabs do not undo each other');

    // The refusals of the settings of the notes are in the language of the page.
    await page.locator('[data-locale="fr-FR"]').click(); await page.waitForFunction(() => document.documentElement.lang === 'fr'); await settled(page); const folder = page.locator('#settings-obsidian input[name="vault_path"]'); await folder.waitFor(); await folder.fill('relative/folder'); await page.locator('[data-obs-action="test"]').click(); const alert = page.locator('#obsidian-result [role="alert"]'); await alert.waitFor(); assert.match(await alert.innerText(), /doit être complet/);
    assert.deepEqual(errors, []); console.log('ok - the refusals are in the language of the page');
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
