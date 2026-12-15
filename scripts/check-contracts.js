import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT_DIR } from '../src/config.js';

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function relLum([r, g, b]) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrastRatio(hex1, hex2) {
  const l1 = relLum(hexToRgb(hex1));
  const l2 = relLum(hexToRgb(hex2));
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

let failures = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error('CONTRACT FAIL:', msg);
    failures += 1;
  }
}

// 1. Vérification mathématique des contrastes WCAG 2.2 AA (≥ 4.5:1 corps)
const pairs = [
  ['dark text-hi / bg-base', '#F2F5F6', '#07090B', 4.5],
  ['dark text-mid / bg-elev-1', '#A6AEB5', '#0C0F12', 4.5],
  ['dark text-low / bg-elev-1', '#7B848C', '#0C0F12', 4.5],
  ['dark accent / bg-elev-1', '#C8A96A', '#0C0F12', 4.5],
  ['dark up / bg-elev-1', '#22C58B', '#0C0F12', 4.5],
  ['dark down / bg-elev-1', '#F0554F', '#0C0F12', 4.5],
  ['dark cta primary', '#05070A', '#F2F5F6', 4.5],
  ['light text-hi / bg-base', '#0B0E11', '#F7F6F2', 4.5],
  ['light text-mid / bg-elev-1', '#3F4750', '#FFFFFF', 4.5],
  ['light text-low / bg-elev-1', '#58616B', '#FFFFFF', 4.5],
  ['light accent / bg-elev-1', '#735720', '#FFFFFF', 4.5],
  // Puces « estimation » : accent sur son propre fond translucide (12 %) composé sur chaque surface claire.
  ['light accent / chip on bg-elev-1', '#735720', '#EEEBE4', 4.5],
  ['light accent / chip on bg-elev-2', '#735720', '#E0DBCF', 4.5],
  ['light accent / chip on bg-base', '#735720', '#E7E3D9', 4.5],
  ['dark accent / chip on bg-elev-2', '#C8A96A', '#2B2B24', 4.5],
];
for (const [label, fg, bg, min] of pairs) {
  const cr = contrastRatio(fg, bg);
  assert(cr >= min, `Contraste insuffisant pour ${label}: ${cr}:1 < ${min}:1`);
}

// 2. Budgets & contrats meridien.html (§19, §24, §25)
const html = fs.readFileSync(path.join(ROOT_DIR, 'meridien.html'), 'utf8');
const rawBytes = Buffer.byteLength(html, 'utf8');
const cssText = (html.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
const jsText = (html.match(/<script>([\s\S]*?)<\/script>/) || ['', ''])[1];
const cssGzip = zlib.gzipSync(cssText).length;
const jsGzip = zlib.gzipSync(jsText).length;

assert(rawBytes < 700 * 1024, `Poids meridien.html (${rawBytes} B) >= 700 Ko`);
assert(cssGzip < 25 * 1024, `CSS gzip (${cssGzip} B) >= 25 Ko`);
assert(jsGzip < 60 * 1024, `JS gzip (${jsGzip} B) >= 60 Ko`);
assert(html.includes('LANDING_VARIANT : 1'), 'Numéro de variante absent de l’en-tête meridien.html');
assert((html.match(/<h1[\s>]/g) || []).length === 1, 'Il doit y avoir exactement 1 <h1> dans meridien.html');
assert(html.includes('prefers-reduced-motion: reduce'), 'prefers-reduced-motion manquant');
assert(html.includes(':focus-visible'), ':focus-visible manquant');
assert(html.includes('u-skip'), 'skip-link manquant');
assert(html.includes('name="_company"'), 'honeypot _company manquant');
assert(html.includes('consent-banner'), 'bannière RGPD manquante');
assert(html.includes('Vos') && html.includes('repartent'), 'H1 héros §15 manquant');
assert(!/garantie de rendement|sans risque|imbattable/i.test(html), 'Terme interdit §25 détecté dans meridien.html');

// 3. Docs IA obligatoires (§12)
const requiredDocs = [
  'README.md', 'ARCHITECTURE.md', 'AGENTS.md', 'openapi.yaml', 'MCP.md',
  'DEPENDENCIES.md', 'TESTS.md', 'RUNBOOK.md', 'SECURITY.md',
  'docs/adr/001-storage-sqlite-and-vault-split.md',
  'docs/adr/002-obsidian-vault-sync-and-locking.md',
  'docs/adr/003-seven-layer-scoring-and-calibration.md',
  'docs/adr/004-autonomous-scheduler-and-resilience.md',
  'docs/adr/005-source-selection-and-compliance.md',
  'docs/adr/006-security-scopes-and-ai-interfaces.md',
];
for (const doc of requiredDocs) {
  assert(fs.existsSync(path.join(ROOT_DIR, doc)), `Documentation obligatoire manquante : ${doc}`);
}

if (failures > 0) {
  console.error(`Check-contracts échoué (${failures} violation(s)).`);
  process.exit(1);
}
console.log(JSON.stringify({
  contracts: 'OK',
  wcag_pairs_verified: pairs.length,
  meridien_html_raw_kb: Number((rawBytes / 1024).toFixed(1)),
  css_gzip_kb: Number((cssGzip / 1024).toFixed(2)),
  js_gzip_kb: Number((jsGzip / 1024).toFixed(2)),
  docs_verified: requiredDocs.length,
}, null, 2));
