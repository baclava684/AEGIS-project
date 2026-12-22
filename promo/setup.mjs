// The fonts of the video are the ones of the interface: copied from vendor/, never duplicated in Git.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const here = import.meta.dirname;
const target = path.join(here, 'public', 'fonts');
fs.mkdirSync(target, { recursive: true });
for (const name of ['mono-latin-400', 'mono-latin-500', 'sans-latin-400', 'sans-latin-500', 'sans-latin-600']) {
  fs.copyFileSync(path.join(here, '..', 'vendor', 'ibm-plex', `ibm-plex-${name}-normal.woff2`), path.join(target, `${name}.woff2`));
}

// Clips are read as JPEG frames: much faster to render than seeking in a 3200 × 1800 video.
for (const clip of ['launch', 'forecast', 'order']) {
  const frames = path.join(here, 'public', 'frames', clip);
  const source = path.join(here, 'public', 'captures', `${clip}.mp4`);
  if (fs.existsSync(frames) && fs.statSync(frames).mtimeMs > fs.statSync(source).mtimeMs) continue;
  fs.rmSync(frames, { recursive: true, force: true });
  fs.mkdirSync(frames, { recursive: true });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-i', source, '-q:v', '2', path.join(frames, '%04d.jpg')]);
}
