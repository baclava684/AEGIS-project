/**
 * Politique de risque : bornes configurables, plafonds durs non configurables.
 *
 * Ce module et `engine.js` n'importent RIEN du moteur d'analyse (`src/engine/intelligence`, `pipeline.js`…) :
 * un score, une confiance ou une prévision ne peuvent ni assouplir ni contourner une limite (ADR-020,
 * vérifié par tests/123-risk-engine.test.js).
 */

/** [valeur par défaut, minimum, maximum] — le maximum est un plafond dur, y compris pour un administrateur. */
export const POLICY_FIELDS = Object.freeze({
  max_position_pct: [10, 1, 25],
  max_gross_exposure_pct: [80, 5, 100],
  max_sector_pct: [30, 5, 60],
  max_positions: [20, 1, 60],
  max_drawdown_pct: [12, 2, 30],
  max_order_pct: [5, 0.5, 15],
  max_adv_participation_pct: [2, 0.1, 10],
  max_annual_volatility_pct: [60, 10, 120],
  max_correlation: [0.85, 0.3, 0.99],
  min_history_sessions: [250, 60, 1250],
  max_data_age_sessions: [3, 1, 10],
  max_daily_move_pct: [20, 5, 50],
  max_orders_per_day: [20, 1, 200],
  fee_bps: [10, 0, 200],
  slippage_bps: [8, 0, 200],
  max_volume_share_pct: [5, 0.5, 20],
  gtc_sessions: [20, 1, 120],
});

export const DEFAULT_POLICY = Object.freeze(Object.fromEntries(Object.entries(POLICY_FIELDS).map(([k, v]) => [k, v[0]])));

const INTEGER_FIELDS = new Set(['max_positions', 'max_orders_per_day', 'min_history_sessions', 'max_data_age_sessions', 'gtc_sessions']);

function invalid(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

/** Fusionne une modification avec la politique courante ; refuse tout champ inconnu ou hors plafond dur. */
export function validatePolicy(input, base = DEFAULT_POLICY) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('Politique de risque : objet JSON requis.');
  const out = { ...base };
  for (const [key, value] of Object.entries(input)) {
    const field = Object.hasOwn(POLICY_FIELDS, key) ? POLICY_FIELDS[key] : null;
    if (!field) throw invalid(`Politique de risque : champ inconnu (${String(key).slice(0, 40)}).`);
    const [, min, max] = field;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw invalid(`${key} doit être compris entre ${min} et ${max}.`);
    if (INTEGER_FIELDS.has(key) && !Number.isInteger(value)) throw invalid(`${key} doit être un entier.`);
    out[key] = value;
  }
  if (out.max_order_pct > out.max_position_pct) throw invalid('max_order_pct ne peut pas dépasser max_position_pct.');
  if (out.max_position_pct > out.max_gross_exposure_pct) throw invalid('max_position_pct ne peut pas dépasser max_gross_exposure_pct.');
  return out;
}

/** Politique en vigueur. Une version enregistrée illisible ou hors bornes ne désactive rien : les défauts s'appliquent. */
export function currentPolicy(db) {
  const row = db.prepare('SELECT version, policy_json, actor, reason, created FROM risk_policies ORDER BY version DESC LIMIT 1').get();
  if (!row) return { version: 0, policy: { ...DEFAULT_POLICY }, actor: null, reason: null, created: null, fallback: false };
  try {
    return { version: row.version, policy: validatePolicy(JSON.parse(row.policy_json)), actor: row.actor, reason: row.reason, created: row.created, fallback: false };
  } catch {
    return { version: row.version, policy: { ...DEFAULT_POLICY }, actor: row.actor, reason: row.reason, created: row.created, fallback: true };
  }
}

export function updatePolicy(db, changes, { actor, reason, now = new Date() }) {
  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.length > 500) throw invalid('Motif requis (5 à 500 caractères).');
  const { policy } = currentPolicy(db);
  const next = validatePolicy(changes, policy);
  const at = now.toISOString();
  db.prepare('INSERT INTO risk_policies (policy_json, actor, reason, created) VALUES (?, ?, ?, ?)').run(JSON.stringify(next), actor, reason.trim(), at);
  db.prepare("INSERT INTO risk_events (portfolio_id, kind, actor, detail, at) VALUES (NULL, 'policy_changed', ?, ?, ?)").run(actor, reason.trim(), at);
  return currentPolicy(db);
}
