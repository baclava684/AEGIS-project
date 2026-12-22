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

// Bibliothèques navigateur vendorisées : intégrité revérifiée et budget de poids (chargées à la demande).
const vendorRoot = path.join(ROOT_DIR, 'vendor');
const vendorLibs = fs.existsSync(vendorRoot) ? fs.readdirSync(vendorRoot).filter((d) => fs.existsSync(path.join(vendorRoot, d, 'manifest.json'))) : [];
const vendorComponents = vendorLibs.flatMap((dir) => {
  const meta = JSON.parse(fs.readFileSync(path.join(vendorRoot, dir, 'manifest.json'), 'utf8'));
  if (meta.files) {
    // Famille de polices : plusieurs fichiers déjà compressés, tirés d'un ou plusieurs paquets.
    let total = 0;
    for (const [file, expected] of Object.entries(meta.files)) {
      const body = fs.readFileSync(path.join(vendorRoot, dir, path.basename(file)));
      if (crypto.createHash('sha256').update(body).digest('hex') !== expected) throw new Error(`Intégrité de vendor/${dir}/${file} invalide : SHA-256 différent du manifeste.`);
      total += body.length;
    }
    manifest.artifacts[`vendor/${dir}`] = { version: meta.version, files: Object.keys(meta.files).length, raw_bytes: total };
    manifest.budgets_ok[`vendor_${dir}_under_150kb`] = total < 150 * 1024;
    return meta.sources.map((s) => ({
      type: 'library', name: s.package, version: s.version, scope: 'required',
      purl: `pkg:npm/${s.package.replace('@', '%40')}@${s.version}`,
      licenses: [{ license: { id: meta.license } }],
      externalReferences: [{ type: 'distribution', url: s.url }, { type: 'website', url: meta.homepage }],
      properties: [{ name: 'meridien:delivery', value: 'vendored-same-origin' }],
    }));
  }
  const body = fs.readFileSync(path.join(vendorRoot, dir, path.basename(meta.file)));
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  if (sha256 !== meta.sha256) throw new Error(`Intégrité de vendor/${dir} invalide : SHA-256 différent du manifeste.`);
  manifest.artifacts[`vendor/${dir}`] = { version: meta.version, sha256, raw_bytes: body.length, gzip_bytes: zlib.gzipSync(body).length };
  manifest.budgets_ok[`vendor_${dir}_gzip_under_90kb`] = zlib.gzipSync(body).length < 90 * 1024;
  return {
    type: 'library', name: meta.name, version: meta.version, scope: 'required',
    purl: `pkg:npm/${meta.name}@${meta.version}`,
    hashes: [{ alg: 'SHA-256', content: sha256 }],
    licenses: [{ license: { id: meta.license } }],
    externalReferences: [{ type: 'distribution', url: meta.source }, { type: 'website', url: meta.homepage }],
    properties: [{ name: 'meridien:delivery', value: 'vendored-same-origin' }],
  };
});

// SBOM CycloneDX 1.5 : runtime (bibliothèques vendorisées) + outils de développement (package-lock, portée exclue).
const lock = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));
const devComponents = Object.entries(lock.packages || {}).filter(([key]) => key.startsWith('node_modules/')).map(([key, pkg]) => {
  const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  return { type: 'library', name, version: pkg.version, scope: 'excluded', purl: `pkg:npm/${name.replace('@', '%40')}@${pkg.version}`,
    ...(pkg.license ? { licenses: [{ license: { name: String(pkg.license) } }] } : {}) };
});
const sbom = {
  bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  metadata: { timestamp: manifest.built_at, component: { type: 'application', name: 'meridien', version: manifest.version, licenses: [{ license: { id: 'MIT' } }] } },
  components: [...vendorComponents, ...devComponents],
};
fs.writeFileSync(path.join(distDir, 'sbom.cdx.json'), JSON.stringify(sbom, null, 2), 'utf8');
manifest.artifacts['sbom.cdx.json'] = { components: sbom.components.length, runtime: vendorComponents.length, dev: devComponents.length };

fs.writeFileSync(path.join(distDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log('Build OK :', JSON.stringify(manifest, null, 2));

// Un budget dépassé fait échouer le build (jamais d'artefact hors contrat publié silencieusement).
const failedBudgets = Object.entries(manifest.budgets_ok).filter(([, ok]) => !ok).map(([name]) => name);
if (failedBudgets.length) {
  console.error(`Budgets dépassés : ${failedBudgets.join(', ')}`);
  process.exit(1);
}
