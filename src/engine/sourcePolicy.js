import { isUntrustedSource } from './marketQuotes.js';

const registered = new WeakSet();

/** Absence de marqueur d’exclusion, PAS certification de la source. */
export function isEligibleIntelligenceSource(value) {
  return typeof value === 'string' && value.trim().length > 0 && !isUntrustedSource(value);
}

/** Connexions normales ou read-only : aucune écriture du schéma ni du fichier. */
export function registerSourcePolicy(db) {
  if (registered.has(db)) return;
  db.function('meridien_source_eligible', { deterministic:true, directOnly:true },
    (value) => isEligibleIntelligenceSource(value) ? 1 : 0);
  registered.add(db);
}
