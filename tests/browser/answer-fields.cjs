// Every field that a page reads on an answer of the API must exist in at least one answer.
// A wrong name shows nothing, or "Missing data", and no other test sees it: the macro signals of the calendar had no name and no date from the
// first version on. The pages are the ones of the menu, so a new page is covered without a change here.
// Usage: FIELDS_BASE_URL=http://127.0.0.1:3097 FIELDS_OWNER_KEY=… node tests/browser/answer-fields.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, settled } = require('./support.cjs');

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

(async () => {
  const { NAV_GROUPS } = await import(pathToFileURL(path.resolve(__dirname, '../../src/web/navigation.js')).href);
  const pages = [...new Set([...NAV_GROUPS.flatMap((group) => group.items.map(([href]) => href)), '/analyses/AIR.PA', '/decisions/AIR.PA'])];
  const browser = await launch(); const errors = []; const fields = new Map();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await context.addInitScript(watchAnswers);
    assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: ownerKey }, headers: { 'X-Requested-With': 'aegis-spa' } })).status(), 200);
    const queue = [...pages];
    await Promise.all([0, 1].map(async () => {
      const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
      for (let url = queue.shift(); url; url = queue.shift()) {
        await page.goto(`${base}${url}`, { waitUntil: 'networkidle' }); await settled(page);
        for (const [name, exists] of await page.evaluate(() => [...window.fieldsRead])) { const field = fields.get(name) || { exists: false, url }; field.exists ||= exists; fields.set(name, field); }
      }
    }));
  } finally { await browser.close(); }
  assert.deepEqual(errors, []);
  // Without this, a change in the way api() reads its answers would make the check pass without looking at anything.
  assert.ok(fields.size > 800, `${fields.size} fields read: the answers are no longer watched`);
  const unknown = [...fields].filter(([name, field]) => !field.exists && !OPTIONAL.some(([pattern]) => pattern.test(name))).map(([name, field]) => `${name} (${field.url})`).sort();
  assert.deepEqual(unknown, [], 'fields read by a page and never sent by the API');
  console.log(`${pages.length} pages, ${fields.size} fields read, all of them sent by the API.`);
})().catch((err) => { console.error(err); process.exitCode = 1; });
