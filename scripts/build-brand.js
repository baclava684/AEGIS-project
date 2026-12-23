/**
 * Génère les fichiers de marque AEGIS à partir de `src/web/brand.js` et `assets/brand/outlines.json`.
 *
 *   node scripts/build-brand.js           écrit les SVG
 *   node scripts/build-brand.js --check   échoue si un SVG versionné diffère de la source
 *   node scripts/build-brand.js --png     écrit aussi les PNG et favicon.ico (exige Playwright)
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ROOT_DIR } from '../src/config.js';
import { TASKBAR_SIZES } from '../desktop/shortcuts.js';
import { BRAND_COLORS, MARK } from '../src/web/brand.js';

const BRAND_DIR = path.join(ROOT_DIR, 'assets', 'brand');
const ICON_DIR = path.join(ROOT_DIR, 'assets', 'icons');
const outlines = JSON.parse(fs.readFileSync(path.join(BRAND_DIR, 'outlines.json'), 'utf8'));
const { dark, light } = BRAND_COLORS;
const TITLE = '<title>AEGIS</title>';

const mark = (c, transform = '') => `<g${transform ? ` transform="${transform}"` : ''}><path fill="${c.body}" d="${MARK.body}"/><path fill="${c.keel}" d="${MARK.keel}"/></g>`;
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img">${TITLE}${body}</svg>\n`;
const DESCRIPTOR_X = Math.ceil(78 + outlines.wordmark.width + 34);
const word = (fill, x, y, scale = 1) => `<path fill="${fill}" transform="translate(${x} ${y})${scale === 1 ? '' : ` scale(${scale})`}" d="${outlines.wordmark.path}"/>`;

/** Principal : symbole + nom, nom centré optiquement sur le corps de l'écu. */
const primary = (c) => svg(Math.ceil(78 + outlines.wordmark.width + 8), 64, mark(c) + word(c.body, 78, 45.2));
/** Secondaire : ajoute le descripteur officiel sur deux lignes, séparé par un filet. */
const secondary = (c) => svg(Math.ceil(DESCRIPTOR_X + Math.max(...outlines.descriptor.map((d) => d.width)) + 8), 64, mark(c) + word(c.body, 78, 45.2)
  + `<path fill="${c.keel}" d="M${DESCRIPTOR_X - 16} 18H${DESCRIPTOR_X - 14.5}V46H${DESCRIPTOR_X - 16}Z"/>`
  + outlines.descriptor.map((d, i) => `<path fill="${c.body}" transform="translate(${DESCRIPTOR_X} ${27.5 + i * 17})" d="${d.path}"/>`).join(''));
/** Empilé : usages étroits (écran de démarrage, couverture de rapport). */
const stacked = (c) => { const w = Math.ceil(outlines.wordmark.width + 16); return svg(w, 132, mark(c, `translate(${w / 2 - 40} 0) scale(1.25)`) + word(c.body, 8, 122)); };
/** Icône d'application : fond plein, symbole dans la zone sûre « maskable » (80 % central). */
const appIcon = (c, size = 512, radius = 88, ratio = 0.62) => {
  const s = (size * ratio) / 58;
  const x = size / 2 - 32 * s;
  const y = size / 2 - 32 * s;
  return svg(size, size, `<rect width="${size}" height="${size}" rx="${radius}" fill="${c.bg}"/>${mark(c, `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${s.toFixed(4)})`)}`);
};
/**
 * Small icon drawn on the pixel grid: every vertical and horizontal edge falls on a whole pixel, so nothing is blurred at its real size.
 * Only the slanted edges are smoothed. Same shape as MARK, measured from its center (32, 32).
 */
const pixelIcon = (c, n) => {
  const s = (n * 0.86) / 58; const mid = n / 2; const px = (u) => Math.sign(u) * Math.max(1, Math.round(Math.abs(u) * s));
  const [wick, body] = [px(2), px(6.5)]; const inner = Math.max(body + 1, px(9.5)); const outer = px(25);
  const at = (x, y) => `${mid + x} ${mid + y}`;
  const flank = (k) => `M${at(k * outer, px(-17))}L${at(k * inner, px(-24))}L${at(k * inner, px(21))}L${at(k * outer, px(5.5))}Z`;
  const bar = (half, top, bottom) => `M${at(-half, px(top))}H${mid + half}V${mid + px(bottom)}H${mid - half}Z`;
  return svg(n, n, `<rect width="${n}" height="${n}" rx="${Math.round(n / 8)}" fill="${c.bg}"/><path fill="${c.body}" d="${flank(-1)}${flank(1)}"/><path fill="${c.keel}" d="${bar(wick, -29, 29)}${bar(body, -19, 13)}"/>`);
};
const mono = (fill) => ({ body: fill, keel: fill });
/** Favicon : symbole seul, suit le thème du navigateur, sans fond pour rester lisible à 16 px. */
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="3 3 58 58">${TITLE}<style>.b{fill:${light.body}}.k{fill:${light.keel}}@media (prefers-color-scheme:dark){.b{fill:${dark.body}}.k{fill:${dark.keel}}}</style><path class="b" d="${MARK.body}"/><path class="k" d="${MARK.keel}"/></svg>\n`;
/** Chargement : la quille balaie, sans mouvement si l'utilisateur a demandé sa réduction. */
const loader = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img">${TITLE}<style>.k{animation:p 1.4s ease-in-out infinite}@keyframes p{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.k{animation:none}}</style><path fill="${light.body}" d="${MARK.body}"/><path class="k" fill="${light.keel}" d="${MARK.keel}"/></svg>\n`;

export const BRAND_FILES = {
  'brand/aegis-primary-dark.svg': primary(dark),
  'brand/aegis-primary-light.svg': primary(light),
  'brand/aegis-primary-mono-black.svg': primary(mono('#000000')),
  'brand/aegis-primary-mono-white.svg': primary(mono('#FFFFFF')),
  'brand/aegis-secondary-dark.svg': secondary(dark),
  'brand/aegis-secondary-light.svg': secondary(light),
  'brand/aegis-stacked-dark.svg': stacked(dark),
  'brand/aegis-stacked-light.svg': stacked(light),
  'brand/aegis-symbol-dark.svg': svg(64, 64, mark(dark)),
  'brand/aegis-symbol-light.svg': svg(64, 64, mark(light)),
  'brand/aegis-symbol-mono-black.svg': svg(64, 64, mark(mono('#000000'))),
  'brand/aegis-symbol-mono-white.svg': svg(64, 64, mark(mono('#FFFFFF'))),
  'brand/aegis-app-icon.svg': appIcon(dark),
  'brand/aegis-loader.svg': loader,
  'icons/favicon.svg': favicon,
  'icons/logo.svg': appIcon(dark),
  // Données de l'écran de lancement (application de bureau) : même géométrie, jamais recopiée à la main.
  '../desktop/launch/brand-data.js': `// Generated by scripts/build-brand.js — do not edit.\nwindow.AEGIS_BRAND = ${JSON.stringify({ colors: dark, wordmark: { width: outlines.wordmark.width, glyphs: outlines.wordmark.glyphs } })};\n`,
};

function check() {
  const stale = Object.entries(BRAND_FILES)
    .filter(([rel, body]) => { try { return fs.readFileSync(path.join(ROOT_DIR, 'assets', rel), 'utf8') !== body; } catch { return true; } })
    .map(([rel]) => rel);
  if (stale.length) {
    console.error(`Brand files to regenerate (npm run build:brand): ${stale.join(', ')}`);
    return 1;
  }
  console.log(`Brand: ${Object.keys(BRAND_FILES).length} SVG files match the source.`);
  return 0;
}

/** Conteneur ICO dont chaque image est un PNG (pris en charge depuis Windows Vista). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, at);
    head.writeUInt8(size >= 256 ? 0 : size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.png)]);
}

async function rasterize() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const shot = async (markup, size) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
    return page.screenshot({ omitBackground: true });
  };
  for (const size of [192, 256, 512, 1024]) fs.writeFileSync(path.join(ICON_DIR, `icon-${size}.png`), await shot(appIcon(dark), size));
  // iOS applique son propre masque : fond plein, coins droits.
  fs.writeFileSync(path.join(ICON_DIR, 'apple-touch-icon.png'), await shot(appIcon(dark, 512, 0), 180));
  const images = [];
  // Tailles demandées par Windows de 100 à 300 % (16, 24, 32 et 48 px à l'échelle de l'écran) : sans elles, il réduit une autre image.
  for (const size of [16, 20, 24, 28, 30, 32, 36, 40, 42, 48, 54, 60, 64, 72, 96, 128, 256]) images.push({ size, png: await shot(size <= 96 ? pixelIcon(dark, size) : appIcon(dark, 512, 64, 0.66), size) });
  fs.writeFileSync(path.join(ICON_DIR, 'favicon.ico'), ico(images));
  // Exécutable, installeur et raccourci de l'application de bureau.
  const desktopDir = path.join(ROOT_DIR, 'desktop', 'build');
  fs.writeFileSync(path.join(desktopDir, 'icon.ico'), ico(images));
  fs.copyFileSync(path.join(ICON_DIR, 'icon-1024.png'), path.join(desktopDir, 'icon.png'));
  fs.mkdirSync(path.join(desktopDir, 'icons'), { recursive: true });
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) fs.writeFileSync(path.join(desktopDir, 'icons', `${size}x${size}.png`), await shot(size <= 64 ? pixelIcon(dark, size) : appIcon(dark, 512, 88, 0.64), size));
  // Barre des tâches de Windows (desktop/shortcuts.js) : une image par échelle d'écran.
  fs.mkdirSync(path.join(desktopDir, 'taskbar'), { recursive: true });
  for (const size of TASKBAR_SIZES) fs.writeFileSync(path.join(desktopDir, 'taskbar', `${size}.png`), await shot(pixelIcon(dark, size), size));
  fs.writeFileSync(path.join(desktopDir, 'tray.png'), await shot(pixelIcon(dark, 32), 32));
  await browser.close();
}

if (process.argv.includes('--check')) {
  process.exitCode = check();
} else {
  for (const [rel, body] of Object.entries(BRAND_FILES)) fs.writeFileSync(path.join(ROOT_DIR, 'assets', rel), body);
  if (process.argv.includes('--png')) await rasterize();
  console.log(`Brand generated: ${Object.keys(BRAND_FILES).length} SVG files${process.argv.includes('--png') ? ', 4 PNG, favicon.ico' : ''}.`);
}
