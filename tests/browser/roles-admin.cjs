// Contrôle navigateur optionnel des rôles et permissions (instance isolée, jamais production).
// Usage : ROLES_UI_BASE_URL=http://127.0.0.1:3091 ROLES_UI_OWNER_KEY=<clé propriétaire de test>
//         AXE_TOOLS_DIR=<dossier contenant node_modules/axe-core> node tests/browser/roles-admin.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { axeSource, loadAxe, launch } = require('./support.cjs');

const base = process.env.ROLES_UI_BASE_URL;
const ownerKey = process.env.ROLES_UI_OWNER_KEY;
if (!base || !ownerKey) throw new Error('ROLES_UI_BASE_URL and ROLES_UI_OWNER_KEY required (isolated instance).');

(async () => {
  const browser = await launch();
  const checks = [];
  const errors = [];
  let mutated = false;
  try {
    for (const width of [1440, 390]) {
      for (const theme of ['dark', 'light']) {
        const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript((value) => localStorage.setItem('aegis_theme', value), theme);
        const login = await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: ownerKey }, headers: { 'X-Requested-With': 'aegis-spa' } });
        assert.equal(login.status(), 200);
        await page.goto(`${base}/admin`);
        const matrix = page.locator('section[aria-labelledby="adm-permissions-title"]');
        await matrix.getByRole('heading', { name: 'Roles and permissions' }).waitFor();
        assert.equal(await matrix.locator('tbody tr').count(), 9, 'nine capabilities');
        const ownerRow = await matrix.locator('tbody tr').filter({ has: page.locator('th, td', { hasText: /^Administrator API keys/ }) }).innerText();
        assert.equal((ownerRow.match(/✓/g) || []).length, 1, 'only the owner manages administrator keys');

        if (!mutated) {
          const posts = [];
          page.on('request', (r) => { if (r.method() === 'POST') posts.push(r.url()); });
          // Création par rôle : la clé affichée une fois porte exactement les scopes du rôle.
          await page.getByLabel('New key').fill('Clé navigateur chercheur');
          await page.locator('#adm-key-role input[value="researcher"] + span').click();
          assert.equal(await page.locator('#adm-custom-scopes').isHidden(), true, 'free scopes hidden outside "Custom"');
          const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/admin/api-keys') && r.request().method() === 'POST');
          await page.locator('#adm-key-form button[type="submit"]').click();
          const res = await created;
          assert.equal(res.status(), 201);
          const body = await res.json();
          assert.equal(body.api_key.role, 'researcher');
          await page.waitForFunction((id) => document.querySelector(`[data-role-select="${id}"]`), body.api_key.id);
          // La clé chercheur accède au laboratoire mais pas à l'audit (contrôle serveur).
          const asResearcher = { headers: { Authorization: `Bearer ${body.api_key.key}` } };
          assert.equal((await context.request.get(`${base}/api/v1/admin/research/experiments`, asResearcher)).status(), 200);
          assert.equal((await context.request.get(`${base}/api/v1/admin/audit`, asResearcher)).status(), 403);

          // Session chercheur dans un navigateur distinct : page « Ma session » puis laboratoire accessible.
          const rContext = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
          const rPage = await rContext.newPage();
          rPage.on('pageerror', (e) => errors.push(`researcher: ${e.message}`));
          assert.equal((await rContext.request.post(`${base}/api/v1/auth/login`, { data: { api_key: body.api_key.key }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
          await rPage.goto(`${base}/admin`);
          await rPage.getByRole('heading', { name: 'My session' }).waitFor();
          await rPage.getByRole('link', { name: 'Open the quantitative lab' }).click();
          // #app-main seulement : le catalogue de traductions injecté dans la page contient aussi le message de refus.
          await rPage.waitForFunction(() => location.pathname === '/recherche' && document.querySelector('#app-main h1')?.textContent.includes('Quantitative laboratory')
            && !document.querySelector('#app-main').textContent.includes('Scope research:run required') && document.querySelector('#app-main form'));
          await rContext.close();

          // Changement de rôle : confirmation refusée = aucune écriture ; acceptée = rôle appliqué.
          const select = page.locator(`[data-role-select="${body.api_key.id}"]`);
          await select.locator('input[value="analyst"] + span').click();
          const before = posts.length;
          page.once('dialog', (d) => d.dismiss());
          await page.locator(`[data-role-apply="${body.api_key.id}"]`).click();
          await page.waitForTimeout(150);
          assert.equal(posts.length, before, 'confirmation declined: no POST');
          page.once('dialog', (d) => d.accept());
          const changed = page.waitForResponse((r) => r.url().endsWith(`/api-keys/${body.api_key.id}/role`));
          await page.locator(`[data-role-apply="${body.api_key.id}"]`).click();
          assert.equal((await changed).status(), 200);
          assert.equal((await context.request.get(`${base}/api/v1/admin/research/experiments`, asResearcher)).status(), 403, 'analyst: no more lab access');

          // Jobs: named and dated like on the status page, and the row follows a run started from here.
          const job = page.locator('tr', { has: page.locator('[data-run-job="integrity_check"]') });
          assert.match(await job.innerText(), /Never run|OK|Partial/);
          assert.doesNotMatch(await job.innerText(), /never_run|degraded/);
          await job.locator('button').click();
          await page.waitForFunction(() => /\d{4}/.test(document.querySelector('[data-run-job="integrity_check"]').closest('tr').cells[3].textContent));
          assert.match(await job.locator('td').nth(1).innerText(), /OK|Partial/);
          assert.match(await page.locator('#app-toast').innerText(), /^[A-Z][^_]*: (OK|Partial)$/);

          // Révocation avec confirmation.
          await page.waitForFunction((id) => document.querySelector(`[data-revoke="${id}"]`), body.api_key.id);
          page.once('dialog', (d) => d.dismiss());
          const beforeRevoke = posts.length;
          await page.locator(`[data-revoke="${body.api_key.id}"]`).click();
          await page.waitForTimeout(150);
          assert.equal(posts.length, beforeRevoke, 'revocation not confirmed: no POST');
          page.once('dialog', (d) => d.accept());
          const revoked = page.waitForResponse((r) => r.url().endsWith(`/api-keys/${body.api_key.id}/revoke`));
          await page.locator(`[data-revoke="${body.api_key.id}"]`).click();
          assert.equal((await revoked).status(), 200);
          mutated = true;
        }

        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await loadAxe(page);
          const result = await page.evaluate(async () => await window.axe.run(document.querySelector('#app-main'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
          axeViolations = result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target) }));
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        if (process.env.ROLES_UI_SCREENSHOT_DIR) await matrix.screenshot({ path: path.join(process.env.ROLES_UI_SCREENSHOT_DIR, `roles-${width}-${theme}.png`) });
        checks.push({ width, theme, overflow, axe_violations: axeViolations });
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const report = { checked_at: new Date().toISOString(), base_url_kind: 'isolated-local', scope: '/admin (whole page for axe)', checks, page_errors: errors };
  if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  assert.equal(errors.length, 0, 'no JS error');
  assert.ok(checks.every((c) => !c.overflow), 'no global horizontal overflow');
  if (axeSource) assert.ok(checks.every((c) => c.axe_violations.length === 0), 'no axe violation');
})().catch((err) => { console.error(err); process.exit(1); });
