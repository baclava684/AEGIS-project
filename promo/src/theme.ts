import { continueRender, delayRender, Easing, interpolate, staticFile } from 'remotion';

// Colors of the interface (src/web/styles.js, src/web/brand.js). The neon tone is the brand green, brightened for video only.
export const C = {
  void: '#050706', base: '#090C0B', panel: '#0E1211', hi: '#E8EAE6', mid: '#A6ADA8', low: '#7F8883',
  green: '#2FAE78', neon: '#3DF2A4', down: '#E8675F', warn: '#D3A24A', line: 'rgba(196,212,203,.17)',
};
export const MONO = '"Plex Mono", monospace';
export const SANS = '"Plex Sans", sans-serif';
export const MARK = {
  body: 'M7 15L22.5 8V53L7 37.5ZM57 15L41.5 8V53L57 37.5Z',
  keel: 'M30 3H34V13H38.5V45H34V61H30V45H25.5V13H30Z',
};

export const FPS = 60;
/** One bar of the music: 4 beats at 108 bpm. Every cut falls on a bar or half a bar. */
export const BAR = (60 / 108) * 4;
export const bars = (n: number) => Math.round(n * BAR * FPS);
export const s = (seconds: number) => Math.round(seconds * FPS);

export const OUT = Easing.bezier(0.16, 1, 0.3, 1);
export const INOUT = Easing.bezier(0.65, 0, 0.35, 1);
export const ramp = (frame: number, from: number, to: number, a = 0, b = 1, easing: (n: number) => number = OUT) =>
  interpolate(frame, [s(from), s(to)], [a, b], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing });

if (typeof document !== 'undefined') {
  const wait = delayRender('fonts');
  Promise.all(([['Plex Mono', 'mono-latin-400', '400'], ['Plex Mono', 'mono-latin-500', '500'], ['Plex Sans', 'sans-latin-400', '400'],
    ['Plex Sans', 'sans-latin-500', '500'], ['Plex Sans', 'sans-latin-600', '600']] as const).map(async ([family, file, weight]) => {
    (document.fonts as unknown as Set<FontFace>).add(await new FontFace(family, `url(${staticFile(`fonts/${file}.woff2`)})`, { weight }).load());
  })).then(() => continueRender(wait));
}
