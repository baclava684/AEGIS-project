import type { FC } from 'react';
import { Audio, Composition, Folder, Series, staticFile } from 'remotion';
import { Forecast, Honest, Hook, Install, Join, Overview, Reveal, Risk } from './scenes';
import { bars, FPS } from './theme';

// Duration in bars of music (2.22 s each): 20 bars, 44.4 s.
const SCENES: [string, FC, number][] = [
  ['Hook', Hook, 1.5], ['Reveal', Reveal, 2.5], ['Overview', Overview, 2], ['Forecast', Forecast, 4],
  ['Risk', Risk, 3], ['Honest', Honest, 2], ['Install', Install, 2.5], ['Join', Join, 2.5],
];
const size = { width: 1920, height: 1080, fps: FPS };

const Promo = () => (
  <>
    <Series>{SCENES.map(([id, Scene, n]) => <Series.Sequence key={id} name={id} durationInFrames={bars(n)}><Scene /></Series.Sequence>)}</Series>
    <Audio src={staticFile('music/beauty-flow-excerpt.m4a')} />
  </>
);

export const Root = () => (
  <>
    <Composition id="Promo" component={Promo} durationInFrames={SCENES.reduce((sum, [, , n]) => sum + bars(n), 0)} {...size} />
    <Folder name="Scenes">{SCENES.map(([id, Scene, n]) => <Composition key={id} id={id} component={Scene} durationInFrames={bars(n)} {...size} />)}</Folder>
  </>
);
