// Without a mouse: `KEYBOARD_UI_BASE_URL=http://127.0.0.1:3097 KEYBOARD_WIDTH=390 node tests/browser/keyboard.cjs` (isolated demo instance).
// The mark of the keyboard went under the bars, or in the folded menu of a phone, off the screen; and a page drawn again after a filter forgot where the keyboard was.
const assert = require('node:assert/strict');
const { launch, settled } = require('./support.cjs');

const base = process.env.KEYBOARD_UI_BASE_URL; if (!base) throw new Error('KEYBOARD_UI_BASE_URL required (isolated instance).');
const width = Number(process.env.KEYBOARD_WIDTH || 1280);
const PAGES = ['/', '/movers', '/analyses', '/decisions', '/recommandations', '/portefeuille', '/risque', '/rapports', '/dividendes', '/donnees', '/status'];

(async () => {
  const browser = await launch();
  try {
    const page = await (await browser.newContext({ viewport: { width, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    /** What holds the keyboard: where it is, and whether it can be seen (WCAG 2.2, 2.4.7 and 2.4.11). */
    const mark = () => page.evaluate(() => {
      const held = document.activeElement; if (!held || held === document.body) return null;
      const e = held.getBoundingClientRect().width <= 2 ? held.closest('label') ?? held : held; const box = e.getBoundingClientRect(); // a choice shows its label, not its dot
      const x = Math.min(innerWidth - 1, Math.max(0, box.left + box.width / 2));
      const free = [box.top + 2, box.top + box.height / 2, box.bottom - 2].some((y) => { const at = y >= 0 && y < innerHeight ? document.elementFromPoint(x, y) : null; return at && (e.contains(at) || at.contains(e)); });
      return { name: `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || e.name || '').trim().slice(0, 40)}"`, free, box: [box.left, box.top, box.right, box.bottom].map(Math.round) };
    });
    /** WebKit moves the page to what holds the keyboard at its next drawing, a moment after the key. */
    const seen = async () => { let at = await mark(); for (let i = 0; at && !at.free && i < 10; i += 1) { await page.waitForTimeout(50); at = await mark(); } return at; };
    let stops = 0;
    for (const route of PAGES) {
      await page.goto(base + route); await settled(page);
      for (let i = 0; i < 90; i += 1) { await page.keyboard.press('Tab'); const at = await seen(); if (!at) break; stops += 1; assert.ok(at.free, `${route}: ${at.name} is reached and not seen ${JSON.stringify(at.box)}`); }
    }
    console.log(`ok - ${stops} stops on ${PAGES.length} pages, all of them seen (${width}px)`);

    const press = async (target, key = 'Enter') => { await target.focus(); await page.keyboard.press(key); await page.waitForTimeout(700); await settled(page); return mark(); };
    await page.goto(`${base}/decisions`); await settled(page);
    const filters = page.locator('#app-main .c-seg button'); const second = (await filters.nth(1).innerText()).trim();
    assert.equal((await press(filters.nth(1))).name, `button "${second}"`, 'the filter keeps the keyboard'); await page.keyboard.press('Shift+Tab'); assert.equal((await mark()).name, `button "${(await filters.nth(0).innerText()).trim()}"`, 'and its neighbours are next to it');
    await page.goto(`${base}/dividendes`); await settled(page); const apply = page.locator('#app-main form button[type="submit"]').first(); const label = (await apply.innerText()).trim();
    assert.equal((await press(apply)).name, `button "${label}"`, 'the button of a form too');

    // The control is gone, or the page is another one: the reading goes on from the content.
    await page.goto(`${base}/`); await settled(page); await press(page.locator('#app-main a[href="/decisions"]').first()); assert.equal(new URL(page.url()).pathname, '/decisions');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'app-main', 'a link of the content leads to the content of the next page');
    // A click elsewhere is a choice: nothing is brought back.
    await page.goto(`${base}/decisions`); await settled(page); await filters.nth(0).focus(); await page.locator('h1').click(); await page.evaluate(() => { document.querySelector('#app-main').append(document.createElement('i')); }); await page.waitForTimeout(600);
    assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BUTTON');
    console.log('ok - a page drawn again keeps the keyboard where it was');

    // High contrast of the system: backgrounds go away, and a button drawn or a choice shown by a background alone went with them.
    const plain = await (await browser.newContext({ viewport: { width, height: 800 }, locale: 'en-US', forcedColors: 'active', colorScheme: 'dark', reducedMotion: 'reduce' })).newPage();
    const paint = (selector) => plain.locator(selector).first().evaluate((e) => getComputedStyle(e).backgroundColor); const system = (name) => plain.evaluate((color) => { const e = document.body.appendChild(document.createElement('b')); e.style.cssText = `forced-color-adjust:none;background:${color}`; const seen = getComputedStyle(e).backgroundColor; e.remove(); return seen; }, name);
    await plain.goto(`${base}/strategies`); await settled(plain); if (width < 980) assert.equal(await paint('.c-burger i'), await system('CanvasText'), 'the button of the menu'); assert.equal(await paint('.c-choice__opt input:checked + span'), await system('Highlight'), 'the choice made');
    await plain.goto(`${base}/decisions`); await settled(plain); assert.equal(await paint('.c-seg button[aria-pressed="true"]'), await system('Highlight'), 'the filter in use');
    console.log('ok - high contrast: the menu and the choices are seen');
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
