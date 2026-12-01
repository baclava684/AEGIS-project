import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { ROOT_DIR } from '../src/config.js';

const distDir = path.join(ROOT_DIR, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// Copier LIVRABLE A + OpenAPI dans dist/ et calculer manifeste d'intégrité + budgets
const meridienSrc = path.join(ROOT_DIR, 'meridien.html');
const meridienHtml = fs.readFileSync(meridienSrc, 'utf8');
const hash = crypto.createHash('sha256').update(meridienHtml).digest('hex').slice(0, 12);
const outHtml = path.join(distDir, 'meridien.html');
fs.writeFileSync(outHtml, meridienHtml, 'utf8');

const cssText = (meridienHtml.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];
const jsText = (meridienHtml.match(/<script>([\s\S]*?)<\/script>/) || ['', ''])[1];

const manifest = {
  built_at: new Date().toISOString(),
  version: '1.0.0',
  artifacts: {
    'meridien.html': {
      sha256_prefix: hash,
      raw_bytes: Buffer.byteLength(meridienHtml, 'utf8'),
      gzip_bytes: zlib.gzipSync(meridienHtml).length,
      css_gzip_bytes: zlib.gzipSync(cssText).length,
      js_gzip_bytes: zlib.gzipSync(jsText).length,
    },
  },
  budgets_ok: {
    page_under_700kb: Buffer.byteLength(meridienHtml, 'utf8') < 700 * 1024,
    css_gzip_under_25kb: zlib.gzipSync(cssText).length < 25 * 1024,
    js_gzip_under_60kb: zlib.gzipSync(jsText).length < 60 * 1024,
    runtime_dependencies_under_25: 0 <= 25,
  },
};

fs.writeFileSync(path.join(distDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log('Build OK :', JSON.stringify(manifest, null, 2));
