/**
 * Contrat commun des modules d'analyse AEGIS.
 *
 * Un module est `{ id, version, role, analyse(ctx) }`. `role` :
 *  - `directional` : vote signé dans [−1, 1], agrégé par le moteur de décision ;
 *  - `context`     : aucun vote ; alimente l'incertitude, les coûts et les explications.
 * `analyse` renvoie `{ status, score?, confidence?, metrics, evidence, warnings }`.
 * Toute sortie hors contrat (NaN, borne dépassée, exception) devient `invalid` et n'est jamais agrégée.
 */
export const MODULE_STATUS = Object.freeze(['ok', 'unavailable', 'stale', 'invalid']);

const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** Élément de preuve : ce qui a été observé, où, quand. `kind` : observed | derived | estimated. */
export function evidence(id, value, { unit = null, source, observed_at: observedAt = null, kind = 'derived' }) {
  return { id, value: typeof value === 'number' ? (Number.isFinite(value) ? Number(value.toPrecision(6)) : null) : value ?? null, unit, source, observed_at: observedAt, kind };
}

export function unavailable(reason, extra = {}) {
  return { status: 'unavailable', metrics: {}, evidence: [], warnings: [reason], ...extra };
}

export function runModule(module, ctx) {
  const base = { id: module.id, version: module.version, role: module.role };
  const invalid = (reason) => ({ ...base, status: 'invalid', score: null, confidence: null, metrics: {}, evidence: [], warnings: [reason] });
  let raw;
  try { raw = module.analyse(ctx); } catch (err) { return invalid(`module_error:${String(err?.code || err?.name || 'Error').slice(0, 40)}`); }
  if (!raw || typeof raw !== 'object' || !MODULE_STATUS.includes(raw.status)) return invalid('contract_status');
  const directional = module.role === 'directional';
  const usable = raw.status === 'ok';
  if (usable && directional && (!inRange(raw.score, -1, 1) || !inRange(raw.confidence, 0, 1))) return invalid('contract_score');
  if (!directional && raw.score != null) return invalid('contract_context_vote');
  const metrics = {};
  for (const [key, value] of Object.entries(raw.metrics || {})) {
    if (typeof value === 'number') { if (Number.isFinite(value)) metrics[key] = Number(value.toPrecision(8)); else metrics[key] = null; } else metrics[key] = value ?? null;
  }
  return {
    ...base, status: raw.status,
    score: usable && directional ? raw.score : null,
    confidence: usable && raw.confidence != null && inRange(raw.confidence, 0, 1) ? raw.confidence : null,
    metrics, evidence: raw.evidence || [], warnings: raw.warnings || [],
  };
}

/** Registre extensible : ajouter un module ne modifie ni les autres modules ni le moteur de décision. */
export class ModuleRegistry {
  #modules = new Map();

  register(module) {
    if (!/^[a-z_]{3,40}$/.test(module?.id || '') || typeof module.analyse !== 'function' || !module.version || !['directional', 'context'].includes(module.role)) throw new TypeError('Module d’analyse invalide.');
    if (module.role === 'directional' && !(module.weight > 0 && module.weight <= 1)) throw new TypeError(`Module ${module.id} : poids directionnel requis dans ]0, 1].`);
    if (this.#modules.has(module.id)) throw new Error(`Module déjà enregistré : ${module.id}.`);
    this.#modules.set(module.id, Object.freeze({ ...module }));
    return this;
  }

  list() { return [...this.#modules.values()]; }
}
