import type { ReactNode } from 'react';
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { Caption, Chip, Cut, DemoTag, Frame, Mark, N, Stage } from './parts';
import { C, FPS, INOUT, MONO, ramp, s, SANS } from './theme';

const cap = (name: string) => staticFile(`captures/${name}`);

/** A recorded clip, as frames extracted by setup.mjs. The last frame is held. */
const Clip = ({ name, count, fps = 30, rate = 1, start = 0, width, height }: { name: string; count: number; fps?: number; rate?: number; start?: number; width: number; height: number }) => {
  const frame = useCurrentFrame();
  const i = Math.min(count, 1 + Math.floor((start + (frame / FPS) * rate) * fps));
  return <Img src={staticFile(`frames/${name}/${String(i).padStart(4, '0')}.jpg`)} style={{ width, height, display: 'block' }} />;
};

/** 1. Hook. */
export const Hook = () => {
  const frame = useCurrentFrame();
  const line = (words: string[], from: number, neon = false) => (
    <div style={{ display: 'flex', gap: 26, justifyContent: 'center' }}>
      {words.map((w, i) => {
        const at = from + i * 0.11;
        return <span key={w} style={{ display: 'inline-block', opacity: ramp(frame, at, at + 0.35), translate: `0 ${ramp(frame, at, at + 0.6, 34, 0)}px`, color: neon ? C.neon : C.hi, textShadow: neon ? '0 0 40px rgba(61,242,164,.55)' : 'none' }}>{w}</span>;
      })}
    </div>
  );
  return (
    <Stage glow={0.08}>
      <Cut inS={0} outS={0.3}>
        <AbsoluteFill style={{ justifyContent: 'center', fontFamily: MONO, fontWeight: 500, fontSize: 88, lineHeight: 1.4, letterSpacing: -2, scale: String(ramp(frame, 0, 3.4, 1, 1.05, (n) => n)) }}>
          {line(['A', 'forecast', 'without', 'doubt'], 0.1)}
          {line(['is', 'just', 'a', 'guess.'], 1.15, true)}
        </AbsoluteFill>
      </Cut>
    </Stage>
  );
};

/** 2. The real launch animation of the desktop application. */
export const Reveal = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.void }}>
      <Cut inS={0.2} outS={0.3}>
        <Clip name="launch" count={336} fps={60} width={1920} height={1080} />
        <div style={{ position: 'absolute', left: 0, right: 0, top: 792, textAlign: 'center', fontFamily: SANS, fontWeight: 500, fontSize: 54, color: C.hi, opacity: ramp(frame, 3.35, 3.8), translate: `0 ${ramp(frame, 3.35, 3.95, 20, 0)}px` }}>
          The trading research terminal that shows its <N>evidence</N>
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 904, display: 'flex', gap: 22, justifyContent: 'center' }}>
          {['Open source', 'Self-hosted', 'Simulation only'].map((x, i) => <div key={x} style={{ opacity: ramp(frame, 3.7 + i * 0.14, 4.1 + i * 0.14) }}><Chip>{x}</Chip></div>)}
          <div style={{ opacity: ramp(frame, 4.12, 4.5) }}><Chip tone={C.warn}>Work in progress</Chip></div>
        </div>
      </Cut>
    </AbsoluteFill>
  );
};

/** 3. The whole terminal: real pages, one per beat and a half. */
const PAGES = [['command.jpg', 'Command center'], ['decisions.jpg', 'Decision center'], ['forecasts.jpg', 'Forecasts'], ['record.jpg', 'Public track record'], ['stress.jpg', 'Stress tests']];
export const Overview = () => {
  const frame = useCurrentFrame();
  const step = 0.833; // 1.5 beats
  let p = 0;
  for (let i = 1; i < PAGES.length; i += 1) p += ramp(frame, i * step - 0.1, i * step + 0.5, 0, 1, INOUT);
  const current = Math.round(p);
  return (
    <Stage>
      <Cut outS={0.25}>
        <AbsoluteFill style={{ perspective: 2100, scale: String(ramp(frame, 0, 0.9, 1.16, 1)) }}>
          {PAGES.map(([file], i) => {
            const d = i - p; const a = Math.abs(d);
            if (a > 2.3) return null;
            return (
              <Frame key={file} style={{ width: 1376, height: 774, left: 272, top: 132, zIndex: 10 - Math.round(a * 4), opacity: Math.max(0, 1 - Math.max(0, a - 1.4) * 1.2),
                transform: `translateX(${d * 1010}px) translateZ(${-a * 520}px) rotateY(${-d * 34}deg)` }}>
                <Img src={cap(file)} style={{ width: '100%', height: '100%' }} />
                <div style={{ position: 'absolute', inset: 0, background: C.void, opacity: Math.min(0.62, a * 0.62) }} />
              </Frame>
            );
          })}
        </AbsoluteFill>
        <div style={{ position: 'absolute', top: 36, left: 60, fontFamily: MONO, fontWeight: 500, fontSize: 40, color: C.hi }}>
          <span style={{ color: C.neon }}>{`0${current + 1}`}</span>  {PAGES[current][1]}
        </div>
        <DemoTag />
        <Caption from={0.1} to={4.35}>Your <N>whole research</N>, in one terminal</Caption>
      </Cut>
    </Stage>
  );
};

/** Camera over a capture of the interface. Coordinates are those of the interface (1600 × 900). */
type Shot = [at: number, cx: number, cy: number, zoom: number];
const W = 1504; const H = 846;
const Camera = ({ shots, children, move = 0.95 }: { shots: Shot[]; children: ReactNode; move?: number }) => {
  const frame = useCurrentFrame();
  const at = (k: 1 | 2 | 3) => shots.slice(1).reduce((v, shot, i) => v + (shot[k] - shots[i][k]) * ramp(frame, shot[0], shot[0] + move, 0, 1, INOUT), shots[0][k]);
  const zoom = at(3) * (1 + frame * 0.00004); const k = (W / 1600) * zoom;
  const x = Math.min(0, Math.max(W - 1600 * k, W / 2 - at(1) * k)); const y = Math.min(0, Math.max(H - 900 * k, H / 2 - at(2) * k));
  return (
    <AbsoluteFill style={{ perspective: 2200 }}>
      <Frame style={{ width: W, height: H, left: (1920 - W) / 2, top: 64, transform: `rotateX(${ramp(frame, 0, 1.1, 13, 0)}deg) translateY(${ramp(frame, 0, 0.9, 90, 0)}px)`, transformOrigin: '50% 100%' }}>
        <div style={{ position: 'absolute', width: 1600, height: 900, transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${k})` }}>{children}</div>
      </Frame>
    </AbsoluteFill>
  );
};

/** 4. Forecast: range, then labelled arguments. */
export const Forecast = () => {
  const frame = useCurrentFrame();
  const cone = ramp(frame, 1.9, 2.9) * ramp(frame, 4.3, 4.7, 1, 0);
  const x = 617 + (909 - 617) * cone;
  const y = (end: number) => 402 + (end - 402) * cone;
  return (
    <Stage>
      <Cut>
        <Camera shots={[[0, 800, 450, 1], [1.0, 700, 385, 1.85], [4.35, 1300, 500, 2.2]]}>
          <Clip name="forecast" count={210} rate={0.78} width={1600} height={900} />
          <svg viewBox="0 0 1600 900" style={{ position: 'absolute', inset: 0, opacity: cone }}>
            <path d={`M617 402L${x} ${y(291)}L${x} ${y(487)}Z`} fill="rgba(61,242,164,.13)" stroke={C.neon} strokeWidth="1.6" style={{ filter: 'drop-shadow(0 0 6px rgba(61,242,164,.8))' }} />
          </svg>
        </Camera>
        <DemoTag />
        <Caption from={0.15} to={4.3}>A forecast is a <N>range</N>: P10, P50, P90</Caption>
        <Caption from={4.45} to={8.75}>Each argument: <N>fact</N>, <N>estimate</N> or <N>hypothesis</N></Caption>
      </Cut>
    </Stage>
  );
};

/** 5. Paper trading and risk engine: the refusal is the real answer of the engine. */
export const Risk = () => (
  <Stage>
    <Cut>
      <Camera move={0.7} shots={[[0, 800, 400, 1.02], [0.15, 916, 400, 1.2], [1.95, 916, 560, 1.22], [3.4, 800, 640, 1.58]]}>
        <Clip name="order" count={212} start={0.4} width={1600} height={900} />
      </Camera>
      <DemoTag />
      <Caption from={0.15} to={1.95}>Paper trading: try an <N>oversized order</N></Caption>
      <Caption from={2.1} to={6.55}><N>Refused.</N> No model can override risk limits</Caption>
    </Cut>
  </Stage>
);

/** 6. What failed. Source: docs/research/AEGIS-VALIDATION-2026-12.md. */
const TESTED = ['Inverse volatility', 'Momentum 12-1', 'Absolute momentum', 'Regime filter', 'Linear model on Alpha158', 'Turbulence exit', '15% target volatility', 'Minimum variance', 'Hierarchical risk parity', 'Minimum CDaR'];
export const Honest = () => {
  const frame = useCurrentFrame();
  const at = (i: number) => 0.55 + i * 0.139;
  const rejected = TESTED.filter((_, i) => frame >= s(at(i))).length;
  return (
    <Stage glow={0.1}>
      <Cut>
        <div style={{ position: 'absolute', left: 150, top: 150, fontFamily: MONO, fontWeight: 500, color: C.hi }}>
          <div style={{ fontSize: 230, lineHeight: 0.95, letterSpacing: -10 }}>10</div>
          <div style={{ fontSize: 50, color: C.mid }}>strategies tested</div>
          <div style={{ fontSize: 230, lineHeight: 0.95, letterSpacing: -10, marginTop: 44, color: C.down, textShadow: '0 0 60px rgba(232,103,95,.45)', fontVariantNumeric: 'tabular-nums' }}>{rejected}</div>
          <div style={{ fontSize: 50, color: C.mid }}>rejected</div>
        </div>
        <div style={{ position: 'absolute', right: 150, top: 128, width: 960 }}>
          {TESTED.map((name, i) => {
            const on = ramp(frame, at(i), at(i) + 0.22);
            return (
              <div key={name} style={{ display: 'flex', alignItems: 'center', height: 71, borderBottom: `1.5px solid ${C.line}`, fontFamily: SANS, fontWeight: 500, fontSize: 36, color: on > 0.5 ? C.low : C.hi, opacity: ramp(frame, i * 0.03, 0.3 + i * 0.03) }}>
                <span>{name}</span>
                <span style={{ marginLeft: 'auto', fontFamily: MONO, fontSize: 28, color: C.down, border: `1.5px solid ${C.down}`, padding: '4px 14px', opacity: on, scale: String(1.35 - 0.35 * on) }}>REJECTED</span>
              </div>
            );
          })}
        </div>
        <Caption from={0.15} to={4.35}>None beat the benchmark. <N>We publish that too.</N></Caption>
      </Cut>
    </Stage>
  );
};

/** 7. Installation: the exact command of the README, and the real output of the program. */
const COMMAND = ['git clone https://github.com/baclava684/AEGIS-project.git && \\', 'cd AEGIS-project && \\', 'SEED_DEMO_DATA=true ENABLE_LIVE_FETCH=false DB_PATH=./data/demo.db \\', 'OBSIDIAN_VAULT_PATH=./Demo-Vault npm start'];
const OUTPUT: [number, string, string][] = [[2.0, C.mid, "Cloning into 'AEGIS-project'..."], [2.45, C.mid, '> aegis@1.0.0 start'], [2.52, C.mid, '> node src/server.js'], [2.95, C.neon, 'AEGIS started on http://127.0.0.1:3000']];
export const Install = () => {
  const frame = useCurrentFrame();
  const total = COMMAND.join('').length;
  let left = Math.floor(ramp(frame, 0.25, 1.75, 0, total, (n) => n));
  const show = ramp(frame, 3.35, 4.0);
  return (
    <Stage>
      <Cut>
        <Frame style={{ left: 120, top: 110, width: 1680, height: 640, background: 'rgba(8,11,10,.95)', translate: `0 ${ramp(frame, 0, 0.6, 60, 0)}px` }}>
          <div style={{ height: 58, borderBottom: `1.5px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 14, padding: '0 24px', fontFamily: MONO, fontSize: 25, color: C.low }}>
            <Mark size={30} /> demo — Linux · macOS
          </div>
          <div style={{ padding: '30px 36px', fontFamily: MONO, fontWeight: 500, fontSize: 36, lineHeight: 1.52, color: C.hi, whiteSpace: 'pre' }}>
            {COMMAND.map((text, i) => {
              const part = text.slice(0, Math.max(0, left)); const typing = left >= 0 && left <= text.length; left -= text.length;
              if (!part && !(i === 0)) return <div key={text}>{' '}</div>;
              return <div key={text}><span style={{ color: C.neon }}>{i ? '  ' : '$ '}</span>{part}{typing && <span style={{ background: C.neon, color: C.neon }}>_</span>}</div>;
            })}
            <div style={{ height: 14 }} />
            {OUTPUT.map(([t, color, text]) => <div key={text} style={{ color, opacity: frame >= s(t) ? 1 : 0, fontSize: 33, textShadow: color === C.neon ? '0 0 22px rgba(61,242,164,.5)' : 'none' }}>{text}</div>)}
          </div>
        </Frame>
        {show > 0 && (
          <Frame style={{ right: 84, top: 424, width: 848, height: 477, opacity: show, translate: `0 ${(1 - show) * 120}px`, scale: String(0.94 + 0.06 * show) }}>
            <Img src={cap('command.jpg')} style={{ width: '100%', height: '100%' }} />
          </Frame>
        )}
        {show > 0.5 && <DemoTag />}
        <Caption from={0.15} to={5.45}>One command. Only <N>Git</N> and <N>Node.js 22.16+</N></Caption>
      </Cut>
    </Stage>
  );
};

/** 8. Call to action, limits and music credit. */
export const Join = () => {
  const frame = useCurrentFrame();
  return (
    <Stage glow={0.2}>
      <Cut outS={0.7}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 118, display: 'flex', justifyContent: 'center', opacity: ramp(frame, 0, 0.5), scale: String(ramp(frame, 0, 0.8, 0.86, 1)) }}><Mark size={190} /></div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 352, textAlign: 'center', fontFamily: MONO, fontWeight: 500, fontSize: 92, letterSpacing: -2, color: C.hi }}>
          {['Try it.', 'Question it.', 'Improve it.'].map((x, i) => <span key={x} style={{ display: 'inline-block', margin: '0 22px', opacity: ramp(frame, 0.3 + i * 0.5, 0.65 + i * 0.5), translate: `0 ${ramp(frame, 0.3 + i * 0.5, 0.9 + i * 0.5, 30, 0)}px`, color: i === 2 ? C.neon : C.hi, textShadow: i === 2 ? '0 0 40px rgba(61,242,164,.55)' : 'none' }}>{x}</span>)}
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 540, display: 'flex', justifyContent: 'center', opacity: ramp(frame, 1.6, 2.0) }}>
          <div style={{ fontFamily: MONO, fontWeight: 500, fontSize: 50, color: C.void, background: C.neon, padding: '16px 36px', boxShadow: '0 0 70px rgba(61,242,164,.4)' }}>github.com/baclava684/AEGIS-project</div>
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 712, textAlign: 'center', fontFamily: SANS, fontWeight: 500, fontSize: 38, lineHeight: 1.5, color: C.hi, opacity: ramp(frame, 1.9, 2.3) }}>
          <span style={{ color: C.warn }}>Work in progress.</span> Research tool, not investment advice.<br />
          The integrated trading bot is planned, not available.
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 62, textAlign: 'center', fontFamily: SANS, fontSize: 27, color: C.mid, opacity: ramp(frame, 2.1, 2.5) }}>
          Music: “Beauty Flow” by Kevin MacLeod (incompetech.com), CC BY 4.0, excerpt with fades
        </div>
      </Cut>
    </Stage>
  );
};
