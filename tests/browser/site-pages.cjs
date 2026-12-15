// Contrôle navigateur transversal (instance isolée) : toutes les routes du terminal, visiteur puis session admin,
// 1440/390 px, thèmes clair/sombre : erreurs JS, débordement horizontal, axe WCAG 2.2 AA, aria-current.
// Usage : SITE_UI_BASE_URL=http://127.0.0.1:3091 SITE_UI_ADMIN_KEY=<clé de test> AXE_TOOLS_DIR=<dossier axe-core>
//         node tests/browser/site-pages.cjs [rapport.json]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = require('playwright');

const base = process.env.SITE_UI_BASE_URL;
const adminKey = process.env.SITE_UI_ADMIN_KEY;
if (!base || !adminKey) throw new Error('SITE_UI_BASE_URL et SITE_UI_ADMIN_KEY requis (instance isolée).');
const axeSource = process.env.AXE_TOOLS_DIR
  ? fs.readFileSync(createRequire(path.join(process.env.AXE_TOOLS_DIR, 'package.json')).resolve('axe-core/axe.min.js'), 'utf8')
  : null;
const ROUTES = ['/', '/analyses', '/analyses/AIR.PA', '/previsions', '/recommandations', '/strategies', '/discord', '/assistant', '/calendrier',
  '/insider', '/politique', '/movers', '/dividendes', '/alertes', '/cross-ref', '/recherche', '/rapports', '/journal', '/methode',
  '/admin', '/donnees', '/acces', '/status', '/settings'];

(async () => {
  const browser = await chromium.launch();
  const results = [];
  const errors = [];
  try {
    for (const session of ['visitor', 'admin']) {
      for (const width of [1440, 390]) {
        for (const theme of ['dark', 'light']) {
          const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
          const page = await context.newPage();
          page.on('pageerror', (e) => errors.push(`${session} ${width} ${theme} ${page.url()} : ${e.message}`));
          await page.addInitScript((value) => localStorage.setItem('meridien_theme', value), theme);
          if (session === 'admin') {
            const login = await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: adminKey }, headers: { 'X-Requested-With': 'meridien-spa' } });
            assert.equal(login.status(), 200);
          }
          for (const route of ROUTES) {
            const res = await page.goto(`${base}${route}`);
            assert.equal(res.status(), 200, route);
            await page.waitForFunction(() => document.querySelector('#app-main h1') && !document.querySelector('#app-main [aria-busy="true"]'), null, { timeout: 15000 });
            await page.waitForTimeout(250);
            const navLink = page.locator(`#main-nav a[href="${route}"]`);
            const current = (await navLink.count()) ? await navLink.first().getAttribute('aria-current') : 'n/a';
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            let violations = [];
            if (axeSource) {
              await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
              if (!(await page.evaluate(() => Boolean(window.axe)))) await page.evaluate(axeSource);
              const r = await page.evaluate(async () => await window.axe.run(document.querySelector('#app-main'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } }));
              violations = r.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, targets: v.nodes.slice(0, 2).map((n) => n.target) }));
            }
            results.push({ session, width, theme, route, overflow, aria_current: current, axe_violations: violations });
          }
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  const failures = results.filter((r) => r.overflow || r.axe_violations.length || (r.aria_current !== 'n/a' && r.aria_current !== 'page'));
  const report = { checked_at: new Date().toISOString(), base_url_kind: 'isolated-local-demo-data', routes: ROUTES.length, combinations: results.length, failures, page_errors: errors };
  if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, failures: failures.slice(0, 20) }, null, 2));
  assert.equal(errors.length, 0, 'aucune erreur JS');
  assert.equal(failures.length, 0, 'aucun débordement, aucune violation axe, aria-current correct');
})().catch((err) => { console.error(err); process.exit(1); });
