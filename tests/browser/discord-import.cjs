// Contrôle navigateur optionnel de l'import de message Discord dans l'assistant (instance isolée, données de démonstration).
// Usage : DISCORD_IMPORT_UI_BASE_URL=http://127.0.0.1:3093 node tests/browser/discord-import.cjs <fichier-clé analyste> <dossier axe-core> [capture.png]
const fs = require('node:fs'); const path = require('node:path'); const assert = require('node:assert/strict');
const { createRequire } = require('node:module'); const { chromium } = require('playwright');
const base = process.env.DISCORD_IMPORT_UI_BASE_URL;
if (!base) throw new Error('DISCORD_IMPORT_UI_BASE_URL requis (instance isolée).');
const key = fs.readFileSync(process.argv[2], 'utf8').trim();
const axe = fs.readFileSync(createRequire(path.join(process.argv[3], 'package.json')).resolve('axe-core/axe.min.js'), 'utf8');
const MESSAGE = 'Gros setup momentum sur AIR.PA et $XYZW : achat à 160, stop 170, TP1 150. Garanti, to the moon ! https://example.com/chart.png <img src=x onerror=alert(1)>';
(async () => {
  const browser = await chromium.launch(); const out = []; let imported = false;
  for (const width of [1440, 390]) for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const dialogs = []; page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
    await page.addInitScript((v) => localStorage.setItem('meridien_theme', v), theme);
    assert.equal((await ctx.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key }, headers: { 'X-Requested-With': 'meridien-spa' } })).status(), 200);
    await page.goto(`${base}/assistant`); await page.waitForLoadState('networkidle');
    if (!imported) {
      if (!(await page.locator('#assistant-import-box').evaluate((el) => el.open))) await page.locator('#assistant-import-box summary').click();
      await page.getByLabel('Texte du message').fill(MESSAGE);
      await page.getByLabel(/Lien du message/).fill('https://discord.com/channels/123456789012345678/223456789012345678/323456789012345678');
      await page.getByLabel(/Serveur/).fill('Serveur de démonstration');
      await page.getByRole('button', { name: 'Analyser le message' }).click();
      await page.locator('#assistant-origin-title').waitFor();
      imported = true;
    }
    const main = await page.locator('#app-main').innerText();
    assert.match(main, /Message d’origine \(Discord\)/i);
    assert.match(main, /Non validé/i);
    assert.match(main, /Aucune expérience exécutée/i);
    assert.match(main, /Stop 170 incohérent/);
    assert.match(main, /non suivis localement : XYZW/i);
    assert.match(main, /Promesses invérifiables[\s\S]*garanti/i);
    assert.match(main, /<img src=x onerror=alert\(1\)>/, 'balise affichée comme texte, jamais interprétée');
    assert.equal(await page.locator('#app-main img[src="x"]').count(), 0);
    assert.equal(await page.locator('a[href^="https://discord.com/channels/"]').count(), 1);
    assert.equal(await page.locator('a[href="https://example.com/chart.png"]').count(), 0, 'lien cité affiché en texte, non cliquable');
    if (width === 1440 && theme === 'dark') {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Markdown' }).click()]);
      const body = fs.readFileSync(await download.path(), 'utf8');
      assert.match(download.suggestedFilename(), /^ASSISTANT--cnv_[a-f0-9]{16}\.md$/);
      assert.match(body, /Message d’origine importé \(Discord\)/);
      assert.match(body, /\\<img src=x onerror=alert\(1\)\\>/, 'balise échappée dans l’export');
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    await page.evaluate(axe);
    const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id}:${v.nodes.length}`));
    if (process.argv[4] && width === 1440 && theme === 'light') await page.screenshot({ path: process.argv[4], fullPage: true });
    out.push({ width, theme, errors, dialogs, overflow, violations }); await ctx.close();
  }
  await browser.close(); console.log(JSON.stringify(out));
  if (out.some((o) => o.errors.length || o.dialogs.length || o.overflow || o.violations.length)) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
