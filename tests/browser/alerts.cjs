// Contrôle navigateur optionnel de /alertes (instance isolée, cours fixtures « fixture:browser-check »).
// Usage : ALERTS_UI_BASE_URL=http://127.0.0.1:3091 ALERTS_UI_KEY=<clé de test write:analyses> AXE_TOOLS_DIR=<dossier axe-core>
//         node tests/browser/alerts.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.ALERTS_UI_BASE_URL;
const key = process.env.ALERTS_UI_KEY;
if (!base || !key) throw new Error('ALERTS_UI_BASE_URL et ALERTS_UI_KEY requis (instance isolée).');
const axeSource = process.env.AXE_TOOLS_DIR
  ? fs.readFileSync(createRequire(path.join(process.env.AXE_TOOLS_DIR, 'package.json')).resolve('axe-core/axe.min.js'), 'utf8')
  : null;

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
        // Sans session : invitation à se connecter, aucune donnée.
        if (!mutated) {
          await page.goto(`${base}/alertes`);
          await page.getByText('Les alertes sont propres à chaque clé').waitFor();
        }
        assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'meridien-spa' } })).status(), 200);
        await page.goto(`${base}/alertes`);
        await page.getByRole('heading', { name: 'Nouvelle règle' }).waitFor();
        if (!mutated) {
          // Champs dépendant du type : seuls ceux du type choisi sont visibles.
          assert.equal(await page.getByLabel('Volume ≥ × moyenne').isVisible(), false);
          await page.locator('#al-kind input[value="volume_ratio"] + span').click();
          assert.equal(await page.getByLabel('Volume ≥ × moyenne').isVisible(), true);
          assert.equal(await page.getByLabel('Seuil (%)').isVisible(), false);
          await page.locator('#al-kind input[value="price_change_pct"] + span').click();
          await page.getByLabel('Nom').fill('Variation 5 %');
          await page.getByLabel('Seuil (%)').fill('5');
          await page.locator('#al-dir input[value="either"] + span').click();
          const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/alerts/rules') && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Créer la règle' }).click();
          assert.equal((await created).status(), 201);
          await page.getByText('Variation 5 %').first().waitFor();
          const evaluated = page.waitForResponse((r) => r.url().endsWith('/api/v1/alerts/evaluate'));
          await page.getByRole('button', { name: 'Évaluer maintenant' }).click();
          assert.equal((await evaluated).status(), 200);
          // Fixtures : AIR.PA +6 % et MC.PA −6 % déclenchent ; ASML.AS +1 % non.
          await page.waitForFunction(() => document.querySelectorAll('[data-alert-read]').length === 2);
          const table = await page.getByRole('region', { name: 'Déclenchements d’alertes' }).innerText();
          assert.ok(table.includes('AIR.PA') && table.includes('MC.PA') && !table.includes('ASML.AS'), table);
          assert.ok(/6,00 %/.test(table) && /−6,00 %|-6,00 %/.test(table), 'mesures affichées');
          // Réévaluation : aucun doublon.
          await page.getByRole('button', { name: 'Évaluer maintenant' }).click();
          await page.waitForFunction(() => document.querySelector('#alerts-status')?.textContent.includes('0 nouveau'));
          assert.equal(await page.locator('[data-alert-read]').count(), 2);
          // Badge de navigation : nombre de non-lus, mis à jour après lecture.
          await page.waitForFunction(() => document.getElementById('nav-alerts-link')?.textContent.trim() === 'Alertes (2)');
          assert.equal(await page.locator('#nav-alerts-link').getAttribute('aria-label'), 'Alertes, 2 non lue(s)');
          await page.locator('[data-alert-read]').first().click();
          await page.waitForFunction(() => document.querySelectorAll('[data-alert-read]').length === 1);
          await page.waitForFunction(() => document.getElementById('nav-alerts-link')?.textContent.trim() === 'Alertes (1)');
          // Alerte d'initiés : déclarants, codes et lien SEC affichés, langage neutre.
          await page.locator('#al-kind input[value="insider_filing"] + span').click();
          assert.equal(await page.getByLabel('Fenêtre (jours de dépôt)').isVisible(), true);
          assert.equal(await page.getByLabel('Seuil (%)').isVisible(), false);
          await page.getByLabel('Nom').fill('Dépôts AIR');
          await page.getByLabel('Symbole').fill('AIR.PA');
          await page.getByLabel('Fenêtre (jours de dépôt)').fill('5');
          const insiderRule = page.waitForResponse((r) => r.url().endsWith('/api/v1/alerts/rules') && r.request().method() === 'POST');
          await page.getByRole('button', { name: 'Créer la règle' }).click();
          assert.equal((await insiderRule).status(), 201);
          await page.getByText('Dépôts AIR').first().waitFor();
          await page.getByRole('button', { name: 'Évaluer maintenant' }).click();
          await page.waitForFunction(() => document.querySelector('[aria-label="Déclenchements d’alertes"]')?.textContent.includes('Fixture Owner A'));
          const insiderTable = await page.getByRole('region', { name: 'Déclenchements d’alertes' }).innerText();
          assert.ok(insiderTable.includes('2 déclaration(s)') && insiderTable.includes('Fixture Owner B') && /codes : p, s/i.test(insiderTable), insiderTable);
          assert.ok(!/suspect/i.test(insiderTable));
          assert.equal(await page.locator('a[href="https://www.sec.gov/Archives/fixture-a"]').count(), 1);
          // Suppression : refus de confirmation = aucune écriture.
          let posts = 0;
          page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/delete')) posts += 1; });
          page.once('dialog', (d) => d.dismiss());
          await page.locator('[data-alert-delete]').first().click();
          await page.waitForTimeout(150);
          assert.equal(posts, 0);
          mutated = true;
        }
        await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        let axeViolations = null;
        if (axeSource) {
          await page.evaluate(axeSource);
          const result = await page.evaluate(async () => await window.axe.run(document.querySelector('#app-main'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
          axeViolations = result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target) }));
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        if (process.env.ALERTS_UI_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.ALERTS_UI_SCREENSHOT_DIR, `alerts-${width}-${theme}.png`), fullPage: true });
        checks.push({ width, theme, overflow, axe_violations: axeViolations });
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const report = { checked_at: new Date().toISOString(), base_url_kind: 'isolated-local-fixtures', data: 'fixture:browser-check (non réelles)', checks, page_errors: errors };
  if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  assert.equal(errors.length, 0, 'aucune erreur JS');
  assert.ok(checks.every((c) => !c.overflow), 'aucun débordement horizontal global');
  if (axeSource) assert.ok(checks.every((c) => c.axe_violations.length === 0), 'aucune violation axe');
})().catch((err) => { console.error(err); process.exit(1); });
