// Pages on paper: `PRINT_UI_BASE_URL=http://127.0.0.1:3097 node tests/browser/print.cjs` (isolated demo instance).
// A browser prints no background: with the dark theme, light grey stayed on white, the hidden link to the content covered a line of each sheet, and the notice of the demo data was left out.
const assert = require('node:assert/strict');
const { launch, loadAxe, settled, texts } = require('./support.cjs');

const base = process.env.PRINT_UI_BASE_URL; if (!base) throw new Error('PRINT_UI_BASE_URL required (isolated instance).');
/** A4 between its margins, in CSS pixels. */
const PAPER = 703;
const PAGES = ['/', '/marche', '/decisions', '/analyses', '/analyses/AIR.PA', '/previsions', '/registre', '/recommandations', '/portefeuille', '/risque', '/modeles', '/strategies', '/rapports', '/dividendes', '/calendrier', '/donnees', '/status', '/methode', '/journal', '/discord'];

(async () => {
  const browser = await launch(); const { t } = await texts('fr-FR');
  try {
    for (const colorScheme of ['dark', 'light']) {
      const context = await browser.newContext({ viewport: { width: PAPER, height: 1000 }, colorScheme, reducedMotion: 'reduce' }); await context.addInitScript(() => { localStorage.setItem('aegis_locale', 'fr-FR'); });
      const page = await context.newPage();
      for (const route of PAGES) {
        await page.goto(base + route); await settled(page); await page.emulateMedia({ media: 'print' });
        // A pale accent chosen for the screen, as Settings writes it.
        await page.evaluate(() => { document.documentElement.style.setProperty('--accent', '#FBE7C6'); });
        const seen = await page.evaluate(() => {
          const shown = (e) => e.checkVisibility() && e.getBoundingClientRect().height > 0; const all = [...document.body.querySelectorAll('*')];
          return {
            text: getComputedStyle(document.querySelector('h1')).color, overflow: document.documentElement.scrollWidth - innerWidth,
            repeated: all.filter((e) => ['fixed', 'sticky'].includes(getComputedStyle(e).position) && shown(e)).map((e) => e.className || e.tagName),
            clickable: all.filter((e) => e.matches('.c-btn, .c-header, .c-side, .c-footer, .c-table-tools, .u-skip') && shown(e)).map((e) => e.className),
            cut: [...document.querySelectorAll('.c-table-wrap')].filter((e) => shown(e) && e.scrollWidth > e.clientWidth + 1).map((e) => e.getAttribute('aria-label')),
          };
        });
        const where = `${route} (${colorScheme})`;
        assert.equal(seen.text, 'rgb(16, 21, 18)', `${where}: dark text on paper`); assert.ok(seen.overflow <= 1, `${where}: ${seen.overflow}px too wide`);
        assert.deepEqual(seen.repeated, [], `${where}: printed on every sheet`); assert.deepEqual(seen.clickable, [], where); assert.deepEqual(seen.cut, [], `${where}: tables cut`);
        const banner = page.locator('#degraded-banner'); assert.ok(await banner.isVisible(), `${where}: the notice of the demo data`); assert.ok((await banner.innerText()).includes(t('common.demoDataNotice').trim()), where);
        await loadAxe(page); const faint = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } }).then((r) => r.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')))));
        assert.deepEqual(faint, [], `${where}: too pale on white`);
        await page.emulateMedia({ media: 'screen' });
      }
      console.log(`ok - ${PAGES.length} pages on paper, from the ${colorScheme} theme`); await context.close();
    }
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
