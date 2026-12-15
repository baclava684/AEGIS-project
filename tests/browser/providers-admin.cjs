// Contrôle navigateur optionnel du registre fournisseurs (instance isolée, jamais production).
// Usage : PROVIDERS_UI_BASE_URL=http://127.0.0.1:3091 PROVIDERS_UI_ADMIN_KEY=<clé admin de test>
//         AXE_TOOLS_DIR=<dossier contenant node_modules/axe-core> node tests/browser/providers-admin.cjs [rapport.json]
// Playwright est celui pré-installé de l'environnement ; aucune dépendance ajoutée au dépôt.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.PROVIDERS_UI_BASE_URL;
const adminKey = process.env.PROVIDERS_UI_ADMIN_KEY;
if (!base || !adminKey) throw new Error('PROVIDERS_UI_BASE_URL et PROVIDERS_UI_ADMIN_KEY requis (instance isolée).');
const axeSource = process.env.AXE_TOOLS_DIR
  ? fs.readFileSync(createRequire(path.join(process.env.AXE_TOOLS_DIR, 'package.json')).resolve('axe-core/axe.min.js'), 'utf8')
  : null;
const SECRET = `ui_test_${Date.now()}_secret`;

(async () => {
  const browser = await chromium.launch();
  const checks = [];
  const errors = [];
  let mutated = false;
  try {
    for (const width of [1440, 390]) {
      for (const theme of ['dark', 'light']) {
        const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript((value) => localStorage.setItem('meridien_theme', value), theme);
        const login = await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: adminKey }, headers: { 'X-Requested-With': 'meridien-spa' } });
        assert.equal(login.status(), 200);
        await page.goto(`${base}/admin`);
        const panel = page.locator('#providers');
        await panel.getByRole('heading', { name: 'Fournisseurs de données et clés' }).waitFor();
        await page.waitForFunction(() => !document.querySelector('#providers')?.hasAttribute('aria-busy') && document.querySelector('#providers [data-provider-card]'));
        assert.equal(await panel.locator('[data-provider-card]').count(), 10, 'une fiche par fournisseur');

        if (!mutated) {
          const requests = [];
          page.on('request', (r) => { if (r.method() === 'POST') requests.push({ url: r.url(), body: r.postData() || '' }); });
          // Enregistrement d'une clé : champ vidé, secret absent du DOM et des réponses.
          await panel.getByLabel('Fournisseur', { exact: true }).selectOption('finnhub');
          await panel.getByLabel('Clé API (écriture seule)').fill(SECRET);
          const saved = page.waitForResponse((r) => r.url().endsWith('/providers/finnhub/credential'));
          await panel.getByRole('button', { name: 'Chiffrer et enregistrer' }).click();
          const res = await saved;
          assert.equal(res.status(), 201);
          assert.ok(!(await res.text()).includes(SECRET), 'réponse sans secret');
          await page.waitForFunction(() => document.querySelector('[data-provider-card="finnhub"]')?.textContent.includes('Coffre chiffré'));
          assert.equal(await panel.getByLabel('Clé API (écriture seule)').inputValue(), '', 'champ vidé');
          assert.ok(!(await page.content()).includes(SECRET), 'secret absent du DOM');
          const list = await (await context.request.get(`${base}/api/v1/admin/providers`)).text();
          assert.ok(!list.includes(SECRET), 'liste API sans secret');

          // Test : ENABLE_LIVE_FETCH=false → aucun appel réseau, état jamais « vérifié ».
          await panel.locator('[data-provider-test="finnhub"]').click();
          await page.waitForFunction(() => document.querySelector('#providers-status')?.textContent.includes('ENABLE_LIVE_FETCH'));
          const finnhubRow = panel.locator('[data-provider-card="finnhub"]');
          const finnhubText = await finnhubRow.innerText();
          assert.ok(/test non concluant/i.test(finnhubText), finnhubText);

          // Désactivation : refus de la confirmation → aucun POST ; acceptation → état « Désactivé ».
          const before = requests.length;
          page.once('dialog', (d) => d.dismiss());
          await panel.locator('[data-provider-toggle="stooq"]').click();
          await page.waitForTimeout(150);
          assert.equal(requests.length, before, 'confirmation refusée : aucune écriture');
          page.once('dialog', (d) => d.accept());
          await panel.locator('[data-provider-toggle="stooq"]').click();
          await page.waitForFunction(() => document.querySelector('[data-provider-card="stooq"]')?.textContent.includes('Désactivé'));
          page.once('dialog', (d) => d.accept());
          await panel.locator('[data-provider-revoke="finnhub"]').click();
          await page.waitForFunction(() => ![...document.querySelectorAll('[data-provider-revoke]')].length);
          await panel.locator('[data-provider-toggle="stooq"]').click();
          await page.waitForFunction(() => document.querySelector('[data-provider-toggle="stooq"]')?.dataset.enabled === '1');
          assert.ok(requests.every((r) => !r.url.includes('finnhub.io')), 'aucune requête directe du navigateur vers un fournisseur');
          const audit = await (await context.request.get(`${base}/api/v1/admin/audit?limit=50`)).text();
          assert.ok(audit.includes('provider_credential_set') && audit.includes('provider_credential_revoke') && !audit.includes(SECRET));
          mutated = true;
        }

        // Audit sur un état stable : haut de page, aucun focus résiduel (la barre collante peut sinon masquer une cible).
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await page.evaluate(axeSource);
          const result = await page.evaluate(async () => await window.axe.run(document.querySelector('#providers'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
          axeViolations = result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target) }));
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        const shot = process.env.PROVIDERS_UI_SCREENSHOT_DIR;
        if (shot) await panel.screenshot({ path: path.join(shot, `providers-${width}-${theme}.png`) });
        checks.push({ width, theme, overflow, axe_violations: axeViolations });
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const report = { checked_at: new Date().toISOString(), base_url_kind: 'isolated-local', checks, page_errors: errors };
  if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  assert.equal(errors.length, 0, 'aucune erreur JS');
  assert.ok(checks.every((c) => !c.overflow), 'aucun débordement horizontal global');
  if (axeSource) assert.ok(checks.every((c) => c.axe_violations.length === 0), 'aucune violation axe dans le panneau');
})().catch((err) => { console.error(err); process.exit(1); });
