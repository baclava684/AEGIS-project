/**
 * Identité AEGIS : géométrie du symbole et couleurs de marque.
 *
 * Le symbole est un écu découpé par un « A » laissé en réserve : deux flancs, un triangle central
 * et une quille d'accent. Aucune lettre n'est dessinée, c'est la découpe qui la forme.
 * Source unique : la coque web, l'écran de connexion et `scripts/build-brand.js` (fichiers SVG/PNG)
 * utilisent ces tracés. Grille de 64 unités, marge de 6 à 8 unités.
 */
export const BRAND_NAME = 'AEGIS';
export const BRAND_FULL_NAME = 'AEGIS — Autonomous Financial Intelligence & Risk Management System';
/** Valeur historique de BRAND_NAME : les fichiers .env existants la contiennent encore. */
export const LEGACY_BRAND_NAMES = Object.freeze(['Méridien', 'Meridien', 'MÉRIDIEN', 'MERIDIEN']);

export const MARK = Object.freeze({
  viewBox: '0 0 64 64',
  body: 'M28 6H8V31.5L14.4 40.5ZM36 6H56V31.5L49.6 40.5ZM32 17L37.6 31H26.4Z',
  keel: 'M24.4 36H39.6L45 49L32 60L19 49Z',
});

export const BRAND_COLORS = Object.freeze({
  dark: { body: '#E9EEF2', keel: '#86B6E0', bg: '#0A0F14' },
  light: { body: '#0D1B2A', keel: '#1D5283', bg: '#F4F6F8' },
});

/** Nom affiché : la valeur historique est traitée comme absente (ADR-021), tout autre nom est respecté. */
export function resolveBrandName(value) {
  const name = String(value ?? '').trim();
  return !name || LEGACY_BRAND_NAMES.includes(name) ? BRAND_NAME : name;
}

/** Symbole en ligne, coloré par les variables CSS du thème actif. */
export function markSvg({ className = '', label = '' } = {}) {
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true" focusable="false"';
  return `<svg class="${className}" viewBox="${MARK.viewBox}" ${a11y}><path fill="var(--brand-body)" d="${MARK.body}"/><path fill="var(--brand-keel)" d="${MARK.keel}"/></svg>`;
}
