// npm run render              → ../assets/promo.mp4 and promo.webp
// npm run render -- 1.5 12    → still images at 1.5 s and 12 s, in out/
import './setup.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { bundle } from '@remotion/bundler';
import { ensureBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer';

const here = import.meta.dirname;
const assets = path.join(here, '..', 'assets');
// CHROMIUM_PATH uses an installed browser instead of downloading one.
const browserExecutable = process.env.CHROMIUM_PATH || null;
if (!browserExecutable) await ensureBrowser();
const serveUrl = await bundle({ entryPoint: path.join(here, 'src', 'index.ts') });
const composition = await selectComposition({ serveUrl, id: 'Promo', browserExecutable });
const common = { serveUrl, composition, browserExecutable };
const stills = process.argv.slice(2).map(Number);

if (stills.length) {
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  for (const t of stills) await renderStill({ ...common, frame: Math.round(t * composition.fps), output: path.join(here, 'out', `${t.toFixed(2)}.png`) });
} else {
  const mp4 = path.join(assets, 'promo.mp4');
  let last = -1;
  await renderMedia({ ...common, codec: 'h264', crf: 25, x264Preset: 'slower', encodingMaxRate: '4M', encodingBufferSize: '8M', audioBitrate: '160k', imageFormat: 'jpeg', jpegQuality: 92, colorSpace: 'bt709', outputLocation: mp4, concurrency: '100%',
    onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== last) { last = p; console.log(`${p * 10} %`); } } });
  // The whole video without sound, for the README: GitHub plays no video file of the repository there. Colors are converted from BT.709.
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-vf', 'fps=15,scale=960:-1:flags=lanczos:in_color_matrix=bt709,format=bgra',
    '-c:v', 'libwebp_anim', '-q:v', '80', '-g', '30', '-compression_level', '4', '-loop', '0', path.join(assets, 'promo.webp')]);
}
