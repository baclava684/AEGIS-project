// Records the real terminal in demo mode. Start the demo first, on an empty demo database (see README.md), then:
//   BASE_URL=http://127.0.0.1:3000 npm run capture
// Needs Playwright with Chromium, and ffmpeg. Frames are real screenshots of the running interface: nothing is drawn or edited.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let KEY; // Administrator key of the local demo, read from the configuration of the server. Never shown on screen.
const OUT = path.join(__dirname, 'public', 'captures');
const FPS = 30;
const LAUNCH_FPS = 60;
fs.mkdirSync(OUT, { recursive: true });

const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

async function open(browser) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, locale: 'en-US' });
  const page = await context.newPage();
  return page;
}
const go = async (page, url) => { await page.goto(BASE + url, { waitUntil: 'networkidle' }); await page.waitForTimeout(700); };

/** Screenshots taken while `steps` drives the page, encoded as a clip. */
function recorder(page, name, fps = FPS) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-${name}-`));
  let n = 0;
  const shot = async () => { await page.screenshot({ path: path.join(dir, `${String(n).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 95 }); n += 1; };
  const hold = async (seconds) => { await shot(); for (let i = 1; i < seconds * fps; i += 1) { fs.copyFileSync(path.join(dir, `${String(n - 1).padStart(4, '0')}.jpg`), path.join(dir, `${String(n).padStart(4, '0')}.jpg`)); n += 1; } };
  const finish = () => {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(dir, '%04d.jpg'), '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-g', '15', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', path.join(OUT, `${name}.mp4`)]);
    fs.rmSync(dir, { recursive: true });
    console.log(`${name}.mp4: ${n} frames (${(n / fps).toFixed(2)} s)`);
  };
  return { shot, hold, finish };
}

const jobs = {
  // Forecast: the crosshair really moves over the interactive chart.
  async forecast(browser) {
    const page = await open(browser);
    await go(page, '/analyses/AIR.PA');
    const box = await page.locator('canvas').first().boundingBox();
    const rec = recorder(page, 'forecast');
    const total = 7 * FPS;
    for (let i = 0; i < total; i += 1) {
      const t = ease(Math.min(1, i / (total * 0.8)));
      await page.mouse.move(box.x + 40 + t * 560 * 0.52, box.y + 190 - Math.sin(t * 2.6) * 70);
      await rec.shot();
    }
    rec.finish();
  },
  // Paper trading: an oversized simulated order, refused by the real risk engine.
  async order(browser) {
    const page = await open(browser);
    const headers = { Authorization: `Bearer ${KEY}` };
    await page.request.post(`${BASE}/api/v1/decisions/refresh`, { headers, data: {} });
    await page.request.post(`${BASE}/api/v1/paper/portfolio`, { headers, data: { name: 'Demo portfolio', initial_cash: 100000 } });
    await go(page, '/admin');
    await page.locator('#admin-login-form input').first().fill(KEY);
    await page.locator('#login-submit').click();
    await page.waitForTimeout(2500);
    await go(page, '/simulation');
    const rec = recorder(page, 'order');
    await rec.hold(0.6);
    await page.locator('#so-ticker').focus();
    for (const c of 'AIR.PA') { await page.keyboard.type(c); await rec.hold(0.08); }
    await page.locator('#so-qty').focus();
    await rec.hold(0.15);
    for (const c of '900') { await page.keyboard.type(c); await rec.hold(0.12); }
    await rec.hold(0.3);
    await page.locator('#sim-order .c-btn--primary').hover();
    await rec.hold(0.3);
    await page.locator('#sim-order .c-btn--primary').click();
    await page.waitForSelector('[data-order]');
    await page.waitForTimeout(500);
    await rec.hold(1.1);
    await page.locator('[data-order]').first().click();
    await page.waitForTimeout(600);
    await rec.hold(3.6);
    rec.finish();
  },
  // Launch animation of the desktop application, at fixed times. The start-up steps are hidden: nothing is starting here.
  async launch(browser) {
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    const file = `file://${path.join(__dirname, '..', 'desktop', 'launch', 'index.html')}`;
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => { document.getElementById('boot').style.display = 'none'; }));
    const rec = recorder(page, 'launch', LAUNCH_FPS);
    for (let i = 0; i < 5.6 * LAUNCH_FPS; i += 1) { await page.goto(`${file}?intro=full&seek=${(i / LAUNCH_FPS).toFixed(4)}`); await rec.shot(); }
    rec.finish();
  },
  async stills(browser) {
    const page = await open(browser);
    const pages = { command: '/', forecasts: '/previsions', record: '/registre', decisions: '/decisions', stress: '/risque/resistance' };
    for (const [name, url] of Object.entries(pages)) {
      await go(page, url);
      await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 90 });
      console.log(`${name}.jpg`);
    }
  },
};

(async () => {
  const wanted = process.argv.slice(2);
  KEY = (await import('../src/config.js')).loadConfig().defaultAdminApiKey;
  const browser = await chromium.launch();
  for (const [name, job] of Object.entries(jobs)) if (!wanted.length || wanted.includes(name)) await job(browser);
  await browser.close();
})();
