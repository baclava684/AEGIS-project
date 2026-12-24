// Every field that a page reads on an answer of the API must exist in at least one answer.
// A wrong name shows nothing, or "Missing data", and no other test sees it: the macro signals of the calendar had no name and no date from the
// first version on. The pages are the ones of the menu, so a new page is covered without a change here.
//
// Part of a page is only written after a click: one button of each kind is pressed, and every section opened. The requests that would change something
// are cut, as if AEGIS had stopped. Nothing changes in the instance, and each of these actions must then say that it had no answer.
// Usage: FIELDS_BASE_URL=http://127.0.0.1:3097 FIELDS_OWNER_KEY=… node tests/browser/answer-fields.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, settled, texts } = require('./support.cjs');

const base = process.env.FIELDS_BASE_URL; const ownerKey = process.env.FIELDS_OWNER_KEY;
if (!base || !ownerKey) throw new Error('FIELDS_BASE_URL and FIELDS_OWNER_KEY required (isolated demo instance).');

/** Fields that the demo legitimately never contains, and why. */
const OPTIONAL = [
  [/^\/api\/v1\/admin\/providers\.usage -> /, 'one entry per provider, once it has been called'],
  [/\.watcher -> last_refresh_at$/, 'the vault is not watched during the checks'],
  [/^\/api\/v1\/command-center\.alerts\[\] -> at$/, 'only the alerts that have a date'],
  [/^\/api\/v1\/macro\..* -> kind$/, 'only the calculated series'],
  [/^\/api\/v1\/model\/validation\.validation\.details -> summary$/, 'written by a real run, not by the published study of the demo'],
  [/\.benchmark_metrics -> ratio_definition$/, 'absent from the studies made before ADR-027'],
  [/\.methodology -> selection_(?:missing_volatility|unverified_data)$/, 'only the strategies concerned'],
];

/** Runs in the page, before AEGIS: each object of an answer notes the names that are read on it, and whether they exist. */
function watchAnswers() {
  const seen = new Map(); window.fieldsRead = seen;
  const ignored = new Set(['then', 'toJSON', 'constructor', 'length']);
  const watch = (value, where) => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => watch(item, `${where}[]`));
    for (const key of Object.keys(value)) value[key] = watch(value[key], `${where}.${key}`);
    return new Proxy(value, { get(target, key, receiver) {
      // A ticker or a currency used as a key is data, not a field.
      if (typeof key === 'string' && !ignored.has(key) && !/^[A-Z0-9.^-]+$/.test(key)) { const name = `${where} -> ${key}`; seen.set(name, seen.get(name) || key in target); }
      return Reflect.get(target, key, receiver);
    } });
  };
  // api() reads the text of an answer, then parses it: the text is the link between the two.
  const routes = new Map(); const { text } = Response.prototype; const { parse } = JSON;
  Response.prototype.text = async function read() { const body = await text.call(this); routes.set(body, new URL(this.url).pathname.replace(/\/[A-Z0-9]+\.[A-Z]{1,3}(?=\/|$)/g, '/:ticker')); return body; };
  JSON.parse = function parsed(body, ...rest) { const value = parse.call(this, body, ...rest); return routes.has(body) ? watch(value, routes.get(body)) : value; };
}

/** Follows the requests of a page: `networkidle` only speaks of its first load. */
function follow(page) {
  const waiting = new Set(); const actions = [];
  page.on('request', (r) => { waiting.add(r); if (r.method() !== 'GET') actions.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (r) => waiting.delete(r));
  return { actions, async quiet() { await page.waitForTimeout(30); for (let i = 0; i < 200 && waiting.size; i += 1) await page.waitForTimeout(15); await page.waitForTimeout(15); } };
}

/**
 * Presses one button of each kind and opens every closed section. Two buttons are of the same kind when they have the same class and the same
 * attributes, whatever the values: "3 months" and "1 year", or the same button on each line of a table.
 * @param {{ requests: ReturnType<typeof follow>, noAnswer: string[], read: () => Promise<void> }} options `noAnswer`: the message in each language, since one
 *   of the buttons changes it; `read`: notes the fields read so far, before the page is opened again
 * @returns {Promise<{ pressed: number, silent: string[] }>} `silent`: actions that said nothing when they had no answer
 */
async function pressEverything(page, url, { requests, noAnswer, read }) {
  const known = []; const silent = [];
  for (;;) {
    const kind = await page.evaluate(({ done, messages }) => {
      for (const details of document.querySelectorAll('#app-main details:not([open])')) details.open = true;
      // The message of the button pressed before must not count for this one.
      for (const el of document.querySelectorAll('body *')) if (!el.children.length && messages.some((m) => el.textContent.includes(m))) el.textContent = '';
      for (const el of document.querySelectorAll('#app-main button, #app-main select')) {
        if (el.disabled || !el.checkVisibility()) continue;
        const name = [el.tagName, el.id, el.className, ...el.getAttributeNames().filter((n) => n.startsWith('data-')).sort()].join(' ');
        if (done.includes(name)) continue;
        if (el.tagName === 'SELECT') { el.selectedIndex = el.options.length - 1; el.dispatchEvent(new Event('change', { bubbles: true })); } else el.click();
        return name;
      }
      return null;
    }, { done: known, messages: noAnswer });
    if (kind === null) return { pressed: known.length, silent };
    known.push(kind); requests.actions.length = 0; await requests.quiet();
    if (requests.actions.length && !(await page.evaluate((messages) => messages.some((m) => document.body.innerText.includes(m)), noAnswer))) silent.push(`${url}: ${requests.actions.join(', ')} (${kind})`);
    if (new URL(page.url()).pathname !== url) { await read(); await page.goto(`${base}${url}`, { waitUntil: 'networkidle' }); await settled(page); }
  }
}

(async () => {
  const { NAV_GROUPS } = await import(pathToFileURL(path.resolve(__dirname, '../../src/web/navigation.js')).href);
  const pages = [...new Set([...NAV_GROUPS.flatMap((group) => group.items.map(([href]) => href)), '/analyses/AIR.PA', '/decisions/AIR.PA'])];
  const browser = await launch(); const errors = []; const silent = []; const fields = new Map(); let pressed = 0;
  const noAnswer = await Promise.all(['en', 'fr-FR'].map(async (locale) => (await texts(locale)).t('common.noAnswerAction')));
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await context.addInitScript(watchAnswers);
    assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: ownerKey }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
    await context.route('**/api/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
    const queue = [...pages];
    await Promise.all([0, 1].map(async () => {
      const page = await context.newPage(); page.on('pageerror', (e) => errors.push(`${page.url()} ${e.message}`)); page.on('dialog', (d) => d.accept('test')); const requests = follow(page);
      for (let url = queue.shift(); url; url = queue.shift()) {
        await page.goto(`${base}${url}`, { waitUntil: 'networkidle' }); await settled(page);
        const read = async () => { for (const [name, exists] of await page.evaluate(() => [...window.fieldsRead])) { const field = fields.get(name) || { exists: false, url }; field.exists ||= exists; fields.set(name, field); } };
        const result = await pressEverything(page, url, { requests, noAnswer, read }); await read(); pressed += result.pressed; silent.push(...result.silent);
      }
    }));
  } finally { await browser.close(); }
  assert.deepEqual(errors, [], 'errors that nobody handles');
  assert.deepEqual(silent, [], 'actions that say nothing when AEGIS does not answer');
  // Without this, a change in the way api() reads its answers would make the check pass without looking at anything.
  assert.ok(pressed > 80, `${pressed} buttons pressed: they are no longer found`);
  assert.ok(fields.size > 800, `${fields.size} fields read: the answers are no longer watched`);
  const unknown = [...fields].filter(([name, field]) => !field.exists && !OPTIONAL.some(([pattern]) => pattern.test(name))).map(([name, field]) => `${name} (${field.url})`).sort();
  assert.deepEqual(unknown, [], 'fields read by a page and never sent by the API');
  console.log(`${pages.length} pages, ${pressed} buttons pressed, ${fields.size} fields read, all of them sent by the API.`);
})().catch((err) => { console.error(err); process.exitCode = 1; });
