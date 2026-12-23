// Contrôle navigateur optionnel : export CSV / Excel des tableaux du terminal (instance isolée de démonstration).
// Usage : TABLE_EXPORT_BASE_URL=http://127.0.0.1:3097 node tests/browser/table-export.cjs
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { launch, settled } = require('./support.cjs');

const base = process.env.TABLE_EXPORT_BASE_URL;
if (!base) throw new Error('TABLE_EXPORT_BASE_URL required (isolated instance).');

(async () => {
  const browser = await launch();
  const errors = [];
  const checks = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    // Tableau vide (calendrier des dividendes sans événement) : rien à exporter, donc aucun bouton.
    await page.goto(`${base}/dividendes`);
    await settled(page);
    assert.ok(await page.locator('#app-main table.c-table').count() > 0, 'the empty calendar is displayed');
    assert.equal(await page.locator('#app-main .c-table-tools').count(), 0, 'no export button on an empty table');
    checks.push('empty table: no export button');
    for (const route of ['/', '/previsions', '/strategies', '/donnees']) {
      await page.goto(`${base}${route}`);
      await page.locator('#app-main table.c-table').first().waitFor({ timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('#app-main .c-table-tools').length > 0);
      await settled(page);
      const tables = await page.locator('#app-main table.c-table:not([data-export="off"])').evaluateAll((all) => all.filter((table) => [...table.tBodies].some((body) => [...body.rows].some((row) => row.cells.length > 1))).length);
      const toolbars = await page.locator('#app-main .c-table-tools').count();
      assert.equal(toolbars, tables, `${route}: one export toolbar per exportable table (${toolbars}/${tables})`);
      checks.push(`${route}: ${tables} tables, ${toolbars} toolbars`);
    }
    // Premier tableau non vide de la page Données : export Excel (BOM + point-virgule) puis CSV.
    await page.goto(`${base}/donnees`);
    await page.locator('#app-main .c-table-tools').first().waitFor();
    const index = await page.evaluate(() => [...document.querySelectorAll('#app-main .c-table-tools')]
      .findIndex((tools) => [...(tools.nextElementSibling.querySelector('table') || tools.nextElementSibling).querySelectorAll('tbody tr')]
        .some((tr) => tr.cells.length > 1)));
    assert.ok(index >= 0, 'at least one non-empty table on /donnees');
    const tools = page.locator('#app-main .c-table-tools').nth(index);

    const [excel] = await Promise.all([page.waitForEvent('download'), tools.getByRole('button', { name: /Excel/ }).click()]);
    const excelText = fs.readFileSync(await excel.path(), 'utf8');
    assert.ok(excelText.startsWith('\ufeff'), 'UTF-8 BOM');
    assert.ok(excelText.split('\r\n')[0].includes(';'), 'semicolon separator');
    assert.match(excel.suggestedFilename(), /^aegis-.+-\d{4}-\d{2}-\d{2}-excel\.csv$/);
    const [csv] = await Promise.all([page.waitForEvent('download'), tools.getByRole('button', { name: /CSV/ }).click()]);
    const csvText = fs.readFileSync(await csv.path(), 'utf8');
    assert.ok(!csvText.startsWith('\ufeff') && csvText.split('\r\n')[0].includes(','), 'standard CSV');
    assert.ok(!/Export (CSV|Excel)/.test(csvText), 'buttons are not exported');
    assert.match(await tools.locator('[data-export-status]').textContent(), /rows exported/);
    checks.push(`export: ${excel.suggestedFilename()} / ${csv.suggestedFilename()} ; header "${csvText.split('\r\n')[0].slice(0, 80)}"`);
    assert.deepEqual(errors, [], 'no JavaScript error');
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
