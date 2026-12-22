import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, MARK, MONO, ramp, s, SANS } from './theme';

/** Dark stage: a perspective grid that drifts slowly, and one green light. */
export const Stage = ({ children, glow = 0.16 }: { children?: ReactNode; glow?: number }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.void, overflow: 'hidden' }}>
      <AbsoluteFill style={{ background: `radial-gradient(1100px 620px at 50% 46%, rgba(47,174,120,${glow}), transparent 72%)` }} />
      <div style={{
        position: 'absolute', left: -900, right: -900, top: 640, height: 900, transform: 'perspective(620px) rotateX(62deg)', transformOrigin: '50% 0',
        backgroundImage: 'linear-gradient(rgba(61,242,164,.20) 1.5px, transparent 1.5px), linear-gradient(90deg, rgba(61,242,164,.20) 1.5px, transparent 1.5px)',
        backgroundSize: '92px 92px', backgroundPosition: `0 ${(frame * 0.55) % 92}px`,
        maskImage: 'linear-gradient(transparent, #000 40%, transparent 96%)', WebkitMaskImage: 'linear-gradient(transparent, #000 40%, transparent 96%)', opacity: 0.55,
      }} />
      {children}
    </AbsoluteFill>
  );
};

/** Fades the scene in and out on its own edges. */
export const Cut = ({ children, inS = 0.25, outS = 0.25 }: { children: ReactNode; inS?: number; outS?: number }) => {
  const frame = useCurrentFrame(); const { durationInFrames } = useVideoConfig();
  const end = durationInFrames / 60;
  const opacity = (inS ? ramp(frame, 0, inS) : 1) * (outS ? ramp(frame, end - outS, end, 1, 0) : 1);
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>;
};

/** Subtitle: same place, same size in every scene. `mark` is the neon part. */
export const Caption = ({ from = 0, to, children }: { from?: number; to: number; children: ReactNode }) => {
  const frame = useCurrentFrame();
  if (frame < s(from) || frame > s(to)) return null;
  const y = ramp(frame, from, from + 0.45, 22, 0);
  const opacity = ramp(frame, from, from + 0.3) * ramp(frame, to - 0.2, to, 1, 0);
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 58, display: 'flex', justifyContent: 'center', opacity, translate: `0 ${y}px` }}>
      <div style={{ fontFamily: MONO, fontWeight: 500, fontSize: 45, lineHeight: 1.25, color: C.hi, background: 'rgba(5,7,6,.9)', padding: '15px 32px', borderLeft: `5px solid ${C.neon}`, boxShadow: '0 0 44px rgba(61,242,164,.14)', whiteSpace: 'nowrap' }}>{children}</div>
    </div>
  );
};
export const N = ({ children }: { children: ReactNode }) => <span style={{ color: C.neon, textShadow: '0 0 22px rgba(61,242,164,.5)' }}>{children}</span>;

/** Always visible when the interface is on screen. */
export const DemoTag = () => (
  <div style={{ position: 'absolute', top: 9, right: 208, fontFamily: MONO, fontWeight: 500, fontSize: 25, letterSpacing: 1, color: C.warn, background: 'rgba(5,7,6,.88)', border: `1.5px solid ${C.warn}`, padding: '4px 14px' }}>
    DEMO DATA · FICTITIOUS FIGURES
  </div>
);

export const Mark = ({ size, style }: { size: number; style?: CSSProperties }) => (
  <svg viewBox="0 0 64 64" width={size} height={size} style={style}><path fill={C.hi} d={MARK.body} /><path fill={C.green} d={MARK.keel} style={{ filter: 'drop-shadow(0 0 5px rgba(61,242,164,.6))' }} /></svg>
);

export const Chip = ({ children, tone = C.hi }: { children: ReactNode; tone?: string }) => (
  <span style={{ fontFamily: MONO, fontWeight: 500, fontSize: 32, color: tone, border: `1.5px solid ${tone === C.hi ? 'rgba(196,212,203,.4)' : tone}`, padding: '9px 20px', background: 'rgba(5,7,6,.7)', whiteSpace: 'nowrap' }}>{children}</span>
);

export const Frame = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <div style={{ position: 'absolute', overflow: 'hidden', background: C.base, border: '1.5px solid rgba(61,242,164,.42)', borderRadius: 6, boxShadow: '0 0 90px rgba(61,242,164,.16), 0 50px 120px rgba(0,0,0,.75)', ...style }}>{children}</div>
);
export const sans = SANS;
