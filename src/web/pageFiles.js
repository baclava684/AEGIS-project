/**
 * The files that the page downloads: its program and its texts, each at an address that holds the version of its content. The browser keeps them without asking again: a new version has
 * another address, and the page that names it is asked for at each visit. Without its version, or with another one, a file is still answered, and asked for again each time.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';
import { PAGE_CATALOG, pageTexts, SUPPORTED_LOCALES } from './i18n.js';

const versionOf = (content) => crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);

/** A program of `src/web`, read again when the file changes: `npm run build:client` needs no restart. */
function program(name) {
  const file = path.join(ROOT_DIR, 'src', 'web', name); let kept = null;
  return () => {
    const { mtimeMs, size } = fs.statSync(file);
    if (kept?.mtimeMs !== mtimeMs || kept.size !== size) { const content = fs.readFileSync(file, 'utf8'); kept = { mtimeMs, size, content, version: versionOf(content) }; }
    return kept;
  };
}
/** Added to what is there: the page that changes its language keeps the first one. */
function texts(catalog) {
  const content = `globalThis.AEGIS_TEXTS = Object.assign(globalThis.AEGIS_TEXTS || {}, ${JSON.stringify(catalog)});\n`; const kept = { content, version: versionOf(content) };
  return () => kept;
}

const FILES = new Map([
  ['/start.js', program('startClient.js')], ['/app.js', program('appClient.js')],
  ...SUPPORTED_LOCALES.map((locale) => /** @type {const} */ ([`/texts.${locale}.js`, texts(pageTexts(locale))])),
  // Both languages: an application installed before 26 December 2026 asks for it before it accepts an update.
  ['/texts.js', texts(PAGE_CATALOG)],
]);

/** @returns {{ content: string, version: string } | null} */
export const pageFile = (pathname) => FILES.get(pathname)?.() ?? null;
export const pageFileAddress = (pathname) => `${pathname}?v=${pageFile(pathname).version}`;
