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
    // On a phone, a long list shows its first ten rows, then the rest on request. The export has them all, and the choice is kept.
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', acceptDownloads: true });
    const small = await phone.newPage(); small.on('pageerror', (e) => errors.push(e.message));
    await small.goto(`${base}/previsions`); await small.locator('[data-more-rows]').waitFor(); await settled(small);
    const rows = small.locator('#app-main table.c-table', { has: small.locator('tr[data-rest]') }).locator('tbody tr'); const total = await rows.count();
    const visible = () => small.locator('#app-main table.c-table tbody tr:visible').count();
    assert.ok(total > 12 && await visible() === 10, `${await visible()} of ${total} rows shown at first`);
    assert.match(await small.locator('[data-more-rows]').innerText(), new RegExp(`^Show ${total - 10} more rows \\(10 of ${total} shown\\)$`));
    const [all] = await Promise.all([small.waitForEvent('download'), small.locator('.c-table-tools').getByRole('button', { name: /CSV/ }).first().click()]);
    assert.equal(fs.readFileSync(await all.path(), 'utf8').trim().split('\r\n').length, total + 1, 'the export has the rows that are not shown');
    await small.locator('[data-more-rows]').click(); assert.equal(await visible(), total); assert.equal(await small.locator('[data-more-rows]').isVisible(), false);
    assert.equal(await small.evaluate(() => [...document.activeElement.parentElement.rows].indexOf(document.activeElement)), 10, 'focus on the first new row');
    await small.evaluate(() => document.querySelector('#app-main a[data-link]').click()); await small.waitForFunction(() => location.pathname !== '/previsions'); await settled(small);
    await small.goBack(); await small.waitForFunction(() => document.querySelectorAll('#app-main table.c-table tbody tr').length > 12); await settled(small);
    assert.equal(await visible(), total, 'still unfolded when the page is displayed again');
    await small.reload(); await small.locator('[data-more-rows]').waitFor(); await small.setViewportSize({ width: 1000, height: 844 });
    assert.deepEqual([await visible(), await small.locator('[data-more-rows]').isVisible()], [total, false], 'a wider screen shows everything');
    checks.push(`phone: 10 of ${total} rows, then all of them`);
    // On a computer too, once a list is longer than three screens: what comes after it can be reached. On paper, everything.
    assert.ok(total > 27, `${total} rows`); await small.setViewportSize({ width: 1280, height: 300 }); await small.reload(); const rest = small.locator('[data-more-rows]'); await rest.waitFor();
    assert.deepEqual([await visible(), await rest.innerText()], [25, `Show ${total - 25} more rows (25 of ${total} shown)`]);
    await small.emulateMedia({ media: 'print' }); assert.deepEqual([await visible(), await rest.isVisible()], [total, false], 'paper has every row'); await small.emulateMedia({ media: 'screen' });
    await rest.click(); assert.deepEqual([await visible(), await rest.isVisible()], [total, false], 'everything at once');
    checks.push(`computer: 25 of ${total} rows, then all of them, and all on paper`);
    assert.deepEqual(errors, [], 'no JavaScript error');
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
