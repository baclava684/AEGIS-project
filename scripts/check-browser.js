/** Audit navigateur optionnel (outils installés hors dépendances runtime).
 * Voir docs/V8-VERIFICATION.md. Serveur de test isolé obligatoire, jamais production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const toolsPath = process.env.BROWSER_TOOLS_PATH;
const base = process.env.BROWSER_BASE_URL;
if (!toolsPath || !base) throw new Error('BROWSER_TOOLS_PATH et BROWSER_BASE_URL requis (instance de test isolée).');
const require = createRequire(path.resolve(toolsPath, 'package.json'));
const { chromium: playwright } = require('playwright-core');
const chromium = require('@sparticuz/chromium').default;
const browser = await playwright.launch({
  executablePath: await chromium.executablePath(), headless: true,
  args: chromium.args.filter((arg) => !['--disable-web-security','--allow-running-insecure-content','--disable-site-isolation-trials'].includes(arg)),
});
const output = process.env.BROWSER_OUTPUT_DIR || 'data/research-artifacts/browser-v8';
fs.mkdirSync(output, { recursive: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
const errors = [], checks = [];
page.on('pageerror', (err) => errors.push(err.message));
const assert = (ok, message) => { if (!ok) throw new Error(message); };
let adminChecked = false;
try {
  for (const theme of ['dark','light']) {
    for (const width of [1440,390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const route of ['/insider','/politique','/movers','/cross-ref/AIR.PA','/recherche']) {
        await page.goto(new URL(route,base).href);
        await page.locator('#app-main h1').waitFor();
        await page.locator('#app-splash').waitFor({ state:'hidden' });
        await page.evaluate((value) => document.documentElement.setAttribute('data-theme',value), theme);
        assert(!await page.locator('#app-main').innerText().then((text) => text.includes('Erreur API')), `Erreur API ${route}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        await page.evaluate(fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8'));
        const audit = await page.evaluate(async () => await window.axe.run(document, { runOnly:{ type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa'] } }));
        checks.push({ theme, width, route, overflow, violations:audit.violations.map((v) => ({ id:v.id, impact:v.impact, targets:v.nodes.map((n) => n.target) })) });
        if (width === 390 && route === '/politique' && theme === 'dark') await page.screenshot({ path:path.join(output,'politique-mobile.png'),fullPage:true });
      }
    }
  }
  await page.goto(new URL('/insider',base).href);
  await page.locator('#app-splash').waitFor({state:'hidden'});
  const toggle = page.getByRole('button',{name:'Signaux',exact:true});
  await toggle.focus(); await page.keyboard.press('Enter');
  assert(await toggle.getAttribute('aria-expanded') === 'true','Menu clavier fermé');
  await page.keyboard.press('Escape');
  assert(await toggle.getAttribute('aria-expanded') === 'false','Échap ne ferme pas le menu');
  await toggle.click(); await page.getByRole('link',{name:'Déclarations politiques',exact:true}).click();
  await page.getByRole('heading',{name:'Déclarations politiques — documents et opérations'}).waitFor();
  await page.getByLabel('Déclarant',{exact:true}).fill('aucun');
  await page.getByRole('button',{name:'Rechercher',exact:true}).click();
  await page.getByText('0 ligne(s)',{exact:false}).first().waitFor();
  await page.goto(new URL('/cross-ref',base).href);
  await page.getByLabel('Symbole exact').fill('AIR.PA');
  await page.getByRole('button',{name:'Croiser les documents'}).click();
  await page.getByRole('heading',{name:/AIR.PA ·/}).waitFor();
  if (process.env.BROWSER_ADMIN_KEY) {
    await page.goto(new URL('/admin',base).href);
    await page.getByLabel('Clé API',{exact:true}).fill(process.env.BROWSER_ADMIN_KEY);
    await page.getByRole('button',{name:'Se connecter',exact:true}).click();
    await page.getByText('Demandes d’accès en attente',{exact:false}).first().waitFor();
    await page.goto(new URL('/recherche',base).href);
    await page.getByRole('heading',{name:'Tester une hypothèse'}).waitFor();
    adminChecked = true;
  }
  const result = { checked_at:new Date().toISOString(),browser_version:browser.version(),checks,errors,keyboard:'passed',forms:'passed',research_admin:adminChecked?'passed':'not_checked' };
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
  assert(!errors.length,'Erreur JavaScript navigateur');
  assert(!checks.some((r) => r.overflow || r.violations.length),'Débordement ou violation axe détectée');
} finally { await browser.close(); }
