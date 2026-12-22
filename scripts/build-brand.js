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
import { BRAND_COLORS, MARK } from '../src/web/brand.js';

const BRAND_DIR = path.join(ROOT_DIR, 'assets', 'brand');
const ICON_DIR = path.join(ROOT_DIR, 'assets', 'icons');
const outlines = JSON.parse(fs.readFileSync(path.join(BRAND_DIR, 'outlines.json'), 'utf8'));
const { dark, light } = BRAND_COLORS;
const TITLE = '<title>AEGIS</title>';

const mark = (c, transform = '') => `<g${transform ? ` transform="${transform}"` : ''}><path fill="${c.body}" d="${MARK.body}"/><path fill="${c.keel}" d="${MARK.keel}"/></g>`;
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img">${TITLE}${body}</svg>\n`;
const word = (fill, x, y, scale = 1) => `<path fill="${fill}" transform="translate(${x} ${y})${scale === 1 ? '' : ` scale(${scale})`}" d="${outlines.wordmark.path}"/>`;

/** Principal : symbole + nom, nom centré optiquement sur le corps de l'écu. */
const primary = (c) => svg(238, 64, mark(c) + word(c.body, 76, 44));
/** Secondaire : ajoute le descripteur officiel sur deux lignes, séparé par un filet. */
const secondary = (c) => svg(Math.ceil(258 + Math.max(...outlines.descriptor.map((d) => d.width)) + 8), 64, mark(c) + word(c.body, 76, 44)
  + `<path fill="${c.keel}" d="M242 13.3H243.5V44H242Z"/>`
  + outlines.descriptor.map((d, i) => `<path fill="${c.body}" transform="translate(258 ${23.6 + i * 18})" d="${d.path}"/>`).join(''));
/** Empilé : usages étroits (écran de démarrage, couverture de rapport). */
const stacked = (c) => svg(168, 124, mark(c, 'translate(44 0) scale(1.25)') + word(c.body, 9.7, 118));
/** Icône d'application : fond plein, symbole dans la zone sûre « maskable » (80 % central). */
const appIcon = (c, size = 512, radius = 88, ratio = 0.6) => {
  const s = (size * ratio) / 54;
  const x = size / 2 - 32 * s;
  const y = size / 2 - 33 * s;
  return svg(size, size, `<rect width="${size}" height="${size}" rx="${radius}" fill="${c.bg}"/>${mark(c, `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${s.toFixed(4)})`)}`);
};
const mono = (fill) => ({ body: fill, keel: fill });
/** Favicon : symbole seul, suit le thème du navigateur, sans fond pour rester lisible à 16 px. */
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 3 56 60">${TITLE}<style>.b{fill:${light.body}}.k{fill:${light.keel}}@media (prefers-color-scheme:dark){.b{fill:${dark.body}}.k{fill:${dark.keel}}}</style><path class="b" d="${MARK.body}"/><path class="k" d="${MARK.keel}"/></svg>\n`;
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
};

function check() {
  const stale = Object.entries(BRAND_FILES)
    .filter(([rel, body]) => { try { return fs.readFileSync(path.join(ROOT_DIR, 'assets', rel), 'utf8') !== body; } catch { return true; } })
    .map(([rel]) => rel);
  if (stale.length) {
    console.error(`Fichiers de marque à régénérer (npm run build:brand) : ${stale.join(', ')}`);
    return 1;
  }
  console.log(`Marque : ${Object.keys(BRAND_FILES).length} SVG conformes à la source.`);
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
  for (const size of [192, 256, 512]) fs.writeFileSync(path.join(ICON_DIR, `icon-${size}.png`), await shot(appIcon(dark), size));
  // iOS applique son propre masque : fond plein, coins droits.
  fs.writeFileSync(path.join(ICON_DIR, 'apple-touch-icon.png'), await shot(appIcon(dark, 512, 0), 180));
  const images = [];
  // Petites tailles : le symbole occupe presque toute la tuile, sinon la réserve du « A » se bouche.
  for (const size of [16, 32, 48, 256]) images.push({ size, png: await shot(appIcon(dark, 512, 64, size <= 48 ? 0.8 : 0.6), size) });
  fs.writeFileSync(path.join(ICON_DIR, 'favicon.ico'), ico(images));
  await browser.close();
}

if (process.argv.includes('--check')) {
  process.exitCode = check();
} else {
  for (const [rel, body] of Object.entries(BRAND_FILES)) fs.writeFileSync(path.join(ROOT_DIR, 'assets', rel), body);
  if (process.argv.includes('--png')) await rasterize();
  console.log(`Marque générée : ${Object.keys(BRAND_FILES).length} SVG${process.argv.includes('--png') ? ', 4 PNG, favicon.ico' : ''}.`);
}
