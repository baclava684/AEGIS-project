/**
 * Marqueurs structurels réservés du vault.
 *
 * Les blocs AUTO/HUMAN sont interprétés par `vaultClient.js` : une valeur
 * externe qui contient ces marqueurs ne doit jamais être écrite telle quelle,
 * sous peine de rendre la note ambiguë puis de bloquer les synchronisations.
 */
const STRUCTURAL_MARKER_SOURCE = String.raw`<!--\s*(?:HUMAN:(?:START|END)|AUTO:(?:START|END)(?::[^>]*?)?)\s*-->`;
const STRUCTURAL_MARKER_RE = new RegExp(STRUCTURAL_MARKER_SOURCE, 'gi');

/** Vrai si le texte contient un marqueur réservé, quelle que soit la casse. */
export function hasVaultStructuralMarker(value) {
  STRUCTURAL_MARKER_RE.lastIndex = 0;
  return STRUCTURAL_MARKER_RE.test(String(value ?? ''));
}

/**
 * Neutralise les marqueurs réservés sous forme d'entités HTML. Obsidian affiche
 * alors le texte littéral sans que le parseur de blocs ne le confonde avec une
 * frontière AUTO/HUMAN.
 */
export function escapeVaultStructuralMarkers(value) {
  return String(value ?? '').replace(STRUCTURAL_MARKER_RE, (marker) =>
    marker.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
}
