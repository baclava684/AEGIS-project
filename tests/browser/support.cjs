// Shared by the browser checks of this folder: the browser, the accessibility engine and the rules every page must respect.
// Playwright and axe-core are development tools: never shipped, never loaded by AEGIS.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core'); const { chromium } = playwright;
/** BROWSER_NAME: `firefox`, or `webkit`, the engine of Safari, on a Mac and on every iPhone. Chromium otherwise. */
const BROWSER = process.env.BROWSER_NAME || 'chromium';

const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
/** How long a page may take. WebKit is several times slower than the others on the machines of GitHub, and not always at the same place. */
const PATIENCE = BROWSER === 'webkit' ? 90_000 : 20_000;
/** BROWSER_EXECUTABLE: a Chromium already on this machine, instead of the one installed by Playwright. */
const launch = async () => { const browser = await playwright[BROWSER].launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined }); return BROWSER === 'webkit' ? withoutNotice(browser) : browser; };
/** WebKit reports as an error that a change of size is handled at its next drawing, which is what a chart that follows its box asks for. It is not one (Resize Observer, "deliver resize loop error"). */
function withoutNotice(browser) {
  const quiet = (page) => { const on = page.on.bind(page); page.on = (name, then) => on(name, name === 'pageerror' ? (err) => { if (!/^ResizeObserver loop/.test(err.message)) then(err); } : then); return page; };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => { const context = await newContext(options); context.setDefaultTimeout(PATIENCE); const newPage = context.newPage.bind(context); context.newPage = async () => quiet(await newPage()); return context; };
  return browser;
}
/** Fields of the API that a text names on purpose. */
const API_FIELDS = new Set(['data.excluded']);
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Page displayed with its data: no skeleton left, a title, the launch screen gone, typefaces loaded. */
const settled = async (page) => {
  await page.waitForFunction(() => document.querySelector('h1') && !document.querySelector('.c-skeleton, #app-main [aria-busy="true"]') && (document.getElementById('app-splash')?.hidden ?? true), null, { timeout: PATIENCE });
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); })));
};

/** Texts of a language, read from the application itself: a check never copies a label. */
async function texts(locale) {
  const { translate, I18N_CATALOG } = await import(pathToFileURL(path.resolve(__dirname, '../../src/web/i18n.js')).href);
  return { t: (key, vars) => translate(locale, key, vars), families: new Set(Object.keys(I18N_CATALOG.en).filter((key) => key.includes('.')).map((key) => key.split('.')[0])) };
}

/**
 * Makes axe available in the page. The status bar stays at the bottom of the screen: a button that happens to be under it counts as too small
 * to touch, although scrolling frees it, and axe does not know. The bar therefore takes its place at the end of the page during the analysis.
 */
async function loadAxe(page) {
  await page.addStyleTag({ content: '.c-footer{position:static!important}' });
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.evaluate(axeSource);
}

/** What no page may show: horizontal overflow, accessibility violation, or a text key (`warning.no_news`) in place of a missing text. */
async function audit(page, { families = null } = {}) {
  const issues = [];
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) issues.push(`overflow ${overflow}px`);
  // On a phone, a table that does not fit becomes one card per row (92-table-export.js). Only the grids keep a sideways scroll: they are read in both directions.
  // Closed sections are opened for the time of the measure: their tables are one touch away, and a browser does not measure what it does not show.
  const cut = await page.evaluate(() => {
    if (window.innerWidth > 640) return [];
    const closed = [...document.querySelectorAll('details:not([open])')]; for (const section of closed) section.open = true;
    const names = [...document.querySelectorAll('.c-table-wrap:not(.c-month-grid) > table.c-table')].map((table) => table.parentElement).filter((wrap) => wrap.scrollWidth > wrap.clientWidth + 1).map((wrap) => `${wrap.getAttribute('aria-label') || 'table'} (${wrap.scrollWidth} in ${wrap.clientWidth})`);
    for (const section of closed) section.open = false; return names;
  });
  if (cut.length) issues.push(`tables cut on a phone: ${cut.join(', ')}`);
  const long = await page.evaluate(() => (innerWidth > 640 ? [] : [...document.querySelectorAll('table.c-table')].filter((table) => table.getBoundingClientRect().height > 2 * innerHeight
    && [...table.tBodies].flatMap((body) => [...body.rows]).filter((row) => row.checkVisibility()).length > 12).map((table) => table.closest('section, .c-card')?.querySelector('h1, h2, h3')?.textContent.trim() || 'table')));
  if (long.length) issues.push(`lists longer than two screens on a phone: ${long.join(', ')}`);
  await loadAxe(page);
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
  const violations = await page.evaluate((tags) => window.axe.run(document, { runOnly: tags }).then((r) => r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length}): ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)), WCAG);
  issues.push(...violations);
  if (families) {
    // Closed sections included: their text is one click away.
    const words = await page.evaluate(() => { const copy = document.querySelector('#app-main')?.cloneNode(true); copy?.querySelectorAll('script, style, code, pre, input, textarea').forEach((e) => e.remove()); return [...new Set(copy?.textContent.match(/(?<![\w./@-])[a-z][A-Za-z]*(?:\.[a-z_][\w]*)+(?![\w./@-])/g) || [])]; });
    const raw = words.filter((w) => families.has(w.split('.')[0]) && !API_FIELDS.has(w)); if (raw.length) issues.push(`missing text: ${raw.join(', ')}`);
  }
  return issues;
}

module.exports = { BROWSER, chromium, launch, axeSource, loadAxe, settled, texts, audit, WCAG };
