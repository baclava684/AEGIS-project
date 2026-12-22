/**
 * Bibliothèques navigateur tierces servies depuis la même origine (jamais de CDN).
 *
 * Chaque bibliothèque est copiée dans `vendor/<nom>/` avec sa licence, son NOTICE et un
 * `manifest.json` (version, intégrité du paquet npm d'origine, SHA-256 du fichier servi).
 * Le fichier n'est servi que si son SHA-256 correspond au manifeste : une modification locale
 * ou une corruption est refusée (503) au lieu d'exécuter un script inattendu dans le terminal.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';

const VENDOR_LIBS = ['lightweight-charts'];
const cache = new Map();

function loadLib(name) {
  if (cache.has(name)) return cache.get(name);
  const dir = path.join(ROOT_DIR, 'vendor', name);
  let entry;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const body = fs.readFileSync(path.join(dir, path.basename(manifest.file)));
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    entry = { manifest, body, ok: sha256 === manifest.sha256, sha256 };
  } catch {
    entry = { manifest: null, body: null, ok: false, sha256: null };
  }
  cache.set(name, entry);
  return entry;
}

/** Chemin public versionné (mise en cache immuable sûre : une nouvelle version change l'URL). */
export function vendorAssetPath(name) {
  const lib = loadLib(name);
  return lib.manifest ? `/vendor/${name}-${lib.manifest.version}.js` : null;
}

export function vendorAssetsStatus() {
  return VENDOR_LIBS.map((name) => {
    const lib = loadLib(name);
    return { name, version: lib.manifest?.version ?? null, license: lib.manifest?.license ?? null, integrity_ok: lib.ok, path: vendorAssetPath(name) };
  });
}

/**
 * Sert `/vendor/<nom>-<version>.js`. Retourne `true` si la requête a été traitée.
 */
export function sendVendorAsset(res, pathname) {
  const m = /^\/vendor\/([a-z0-9-]+?)-(\d+\.\d+\.\d+)\.js$/.exec(pathname);
  if (!m || !VENDOR_LIBS.includes(m[1])) return false;
  const lib = loadLib(m[1]);
  if (!lib.manifest || lib.manifest.version !== m[2]) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end('Bibliothèque introuvable.');
    return true;
  }
  if (!lib.ok) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end('Intégrité de la bibliothèque non vérifiée : fichier refusé.');
    return true;
  }
  res.writeHead(200, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    ETag: `"${lib.sha256.slice(0, 32)}"`,
  });
  res.end(lib.body);
  return true;
}

/** Polices IBM Plex : mêmes règles que les scripts (liste du manifeste, SHA-256 vérifié, même origine). */
const FONT_DIR = path.join(ROOT_DIR, 'vendor', 'ibm-plex');
let fontManifest = null;
export function sendFontAsset(res, pathname) {
  const m = /^\/vendor\/fonts\/([a-z0-9-]+\.woff2)$/.exec(pathname);
  if (!m) return false;
  let body = cache.get(`font:${m[1]}`);
  if (body === undefined) {
    try {
      fontManifest ||= JSON.parse(fs.readFileSync(path.join(FONT_DIR, 'manifest.json'), 'utf8'));
      const file = Object.hasOwn(fontManifest.files, m[1]) ? fs.readFileSync(path.join(FONT_DIR, m[1])) : null;
      body = file && crypto.createHash('sha256').update(file).digest('hex') === fontManifest.files[m[1]] ? file : null;
    } catch {
      body = null;
    }
    // Un nom inconnu n'est pas mémorisé : la table ne peut pas grossir au gré des requêtes.
    if (body) cache.set(`font:${m[1]}`, body);
  }
  if (!body) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end('Police introuvable ou intégrité non vérifiée.');
    return true;
  }
  res.writeHead(200, {
    'Content-Type': 'font/woff2',
    'Content-Length': String(body.length),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
  return true;
}

/** Réservé aux tests : oublie les fichiers chargés. */
export function resetVendorCache() {
  cache.clear();
}
