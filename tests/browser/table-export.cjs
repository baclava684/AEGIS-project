// Contrôle navigateur optionnel : export CSV / Excel des tableaux du terminal (instance isolée de démonstration).
// Usage : TABLE_EXPORT_BASE_URL=http://127.0.0.1:3097 node tests/browser/table-export.cjs
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = process.env.TABLE_EXPORT_BASE_URL;
if (!base) throw new Error('TABLE_EXPORT_BASE_URL requis (instance isolée).');

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const checks = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    // Tableau vide (calendrier des dividendes sans événement) : message explicite, aucun fichier.
    await page.goto(`${base}/dividendes`);
    const emptyTools = page.locator('#app-main .c-table-tools').first();
    await emptyTools.waitFor();
    await emptyTools.getByRole('button', { name: /CSV/ }).click();
    await page.waitForFunction(() => document.querySelector('#app-main .c-table-tools [data-export-status]').textContent.length > 0);
    checks.push(`tableau vide : « ${await emptyTools.locator('[data-export-status]').textContent()} »`);
    for (const route of ['/', '/previsions', '/dividendes', '/donnees']) {
      await page.goto(`${base}${route}`);
      await page.locator('#app-main table.c-table').first().waitFor({ timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('#app-main .c-table-tools').length > 0);
      const tables = await page.locator('#app-main table.c-table:not([data-export="off"])').count();
      const toolbars = await page.locator('#app-main .c-table-tools').count();
      assert.equal(toolbars, tables, `${route} : une barre d'export par tableau exportable (${toolbars}/${tables})`);
      checks.push(`${route}: ${tables} tableaux, ${toolbars} barres`);
    }
    // Premier tableau non vide de la page Données : export Excel (BOM + point-virgule) puis CSV.
    await page.goto(`${base}/donnees`);
    await page.locator('#app-main .c-table-tools').first().waitFor();
    const index = await page.evaluate(() => [...document.querySelectorAll('#app-main .c-table-tools')]
      .findIndex((tools) => [...(tools.nextElementSibling.querySelector('table') || tools.nextElementSibling).querySelectorAll('tbody tr')]
        .some((tr) => tr.cells.length > 1)));
    assert.ok(index >= 0, 'au moins un tableau non vide sur /donnees');
    const tools = page.locator('#app-main .c-table-tools').nth(index);

    const [excel] = await Promise.all([page.waitForEvent('download'), tools.getByRole('button', { name: /Excel/ }).click()]);
    const excelText = fs.readFileSync(await excel.path(), 'utf8');
    assert.ok(excelText.startsWith('\ufeff'), 'BOM UTF-8');
    assert.ok(excelText.split('\r\n')[0].includes(';'), 'séparateur point-virgule');
    assert.match(excel.suggestedFilename(), /^meridien-.+-\d{4}-\d{2}-\d{2}-excel\.csv$/);
    const [csv] = await Promise.all([page.waitForEvent('download'), tools.getByRole('button', { name: /CSV/ }).click()]);
    const csvText = fs.readFileSync(await csv.path(), 'utf8');
    assert.ok(!csvText.startsWith('\ufeff') && csvText.split('\r\n')[0].includes(','), 'CSV standard');
    assert.ok(!/Exporter/.test(csvText), 'les boutons ne sont pas exportés');
    assert.match(await tools.locator('[data-export-status]').textContent(), /lignes exportées/);
    checks.push(`export: ${excel.suggestedFilename()} / ${csv.suggestedFilename()} ; en-tête « ${csvText.split('\r\n')[0].slice(0, 80)} »`);
    assert.deepEqual(errors, [], 'aucune erreur JavaScript');
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
