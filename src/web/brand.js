/**
 * Identité AEGIS : géométrie du symbole et couleurs de marque.
 *
 * Trois verticales forment un écu. Celle du centre est un chandelier haussier : le marché, tenu entre deux flancs.
 * Quatre rectangles et deux coupes, rien d'autre : le symbole reste lisible à 16 px (mèche et réserves ≥ 3 unités).
 * Source unique : la coque web, l'écran de connexion et `scripts/build-brand.js` (fichiers SVG/PNG)
 * utilisent ces tracés. Grille de 64 unités, marge de 6 à 8 unités.
 */
export const BRAND_NAME = 'AEGIS';
export const BRAND_FULL_NAME = 'AEGIS — Autonomous Financial Intelligence & Risk Management System';

export const MARK = Object.freeze({
  viewBox: '0 0 64 64',
  body: 'M7 15L22.5 8V53L7 37.5ZM57 15L41.5 8V53L57 37.5Z',
  keel: 'M30 3H34V13H38.5V45H34V61H30V45H25.5V13H30Z',
});

export const BRAND_COLORS = Object.freeze({
  dark: { body: '#E8EAE6', keel: '#2FAE78', bg: '#080B0A' },
  light: { body: '#101512', keel: '#0F7A50', bg: '#F2F4F1' },
});

/** Displayed name: `BRAND_NAME` when set, AEGIS otherwise (ADR-021). */
export function resolveBrandName(value) {
  return String(value ?? '').trim() || BRAND_NAME;
}

/** Symbole en ligne, coloré par les variables CSS du thème actif. */
export function markSvg({ className = '', label = '' } = {}) {
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true" focusable="false"';
  return `<svg class="${className}" viewBox="${MARK.viewBox}" ${a11y}><path fill="var(--brand-body)" d="${MARK.body}"/><path fill="var(--brand-keel)" d="${MARK.keel}"/></svg>`;
}
