// npm run render              → ../assets/promo.mp4 and promo.gif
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
  // Silent preview for the README: a few moments of the video, in seconds.
  const cuts = [[6.6, 8.5], [8.95, 12.3], [15.6, 17.4], [18.8, 20.6], [24.4, 27.6]];
  const trims = cuts.map(([from, to], i) => `[0:v]trim=${from}:${to},setpts=PTS-STARTPTS[c${i}]`).join(';');
  const filter = `${trims};${cuts.map((_, i) => `[c${i}]`).join('')}concat=n=${cuts.length},fps=12,scale=860:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-filter_complex', filter, '-loop', '0', path.join(assets, 'promo.gif')]);
}
