/**
 * Journal des appels LLM + résumé de coûts/usage (patterns : compteur de charges
 * par modèle, synthèse today/7d/30d). Clean-room — aucune ligne reprise d'un dépôt tiers.
 *
 * Principes :
 * - Zéro secret : ni prompt, ni clé, ni message stocké — uniquement métadonnées
 *   d'appel (fournisseur, modèle, usage, latence, statut).
 * - Les fournisseurs du catalogue étant gratuits, `cost_eur` reste à 0 tant que
 *   l'opérateur n'a pas branché un tarif ; jamais de prix inventé.
 * - L'écriture est best-effort : un échec d'enregistrement ne casse jamais un
 *   appel LLM (la narration déterministe reste prioritaire).
 */

export const LLM_USAGE_PERIODS = Object.freeze(['today', '7d', '30d']);
const LLM_STATUSES = Object.freeze(['ok', 'error', 'degraded']);
const MAX_LEN = 120;

function hasUsageTable(db) {
  try {
    return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='llm_calls'").get());
  } catch {
    return false;
  }
}

function text(value, fallback) {
  const s = typeof value === 'string' ? value.trim() : '';
  return s ? s.slice(0, MAX_LEN) : fallback;
}

function intOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** Début de période en ISO UTC (bornes journalières UTC, comme les compteurs de quota). */
export function periodCutoff(period, now = new Date()) {
  if (!LLM_USAGE_PERIODS.includes(period)) throw new Error(`Période invalide : ${period}`);
  if (period === 'today') return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const days = period === '7d' ? 7 : 30;
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

/**
 * Enregistre un appel LLM. Best-effort : retourne false si la table est absente
 * ou si l'entrée est invalide, sans jamais lever.
 * @param {object} db
 * @param {{provider?: string, model?: string, purpose?: string, status?: string,
 *          latency_ms?: number, tokens_prompt?: number, tokens_completion?: number,
 *          cost_eur?: number, called_at?: string}} entry
 */
export function recordLlmCall(db, entry) {
  try {
    if (!hasUsageTable(db) || !entry) return false;
    const status = LLM_STATUSES.includes(entry.status) ? entry.status : 'error';
    const provider = text(entry.provider, 'unknown');
    const model = text(entry.model, 'unknown');
    const calledAt = Number.isFinite(Date.parse(entry.called_at)) ? new Date(entry.called_at).toISOString() : new Date().toISOString();
    const cost = Number(entry.cost_eur);
    const id = `llm_${calledAt.replace(/[-:.TZ]/g, '').slice(0, 14)}_${Math.random().toString(36).slice(2, 10)}`;
    db.prepare(`
      INSERT INTO llm_calls (id, called_at, provider, model, purpose, status, latency_ms, tokens_prompt, tokens_completion, cost_eur, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, calledAt, provider, model,
      entry.purpose == null ? null : text(entry.purpose, null),
      status,
      intOrNull(entry.latency_ms),
      intOrNull(entry.tokens_prompt),
      intOrNull(entry.tokens_completion),
      Number.isFinite(cost) && cost >= 0 ? cost : 0,
      new Date().toISOString(),
    );
    return true;
  } catch {
    return false;
  }
}

function groupBy(rows, column) {
  const field = column === 'model' ? 'model' : 'provider';
  const map = new Map();
  for (const row of rows) {
    const k = text(row[column], 'unknown');
    const agg = map.get(k) || { name: k, count: 0, tokens_prompt: 0, tokens_completion: 0, cost_eur: 0 };
    agg.count += 1;
    agg.tokens_prompt += row.tokens_prompt || 0;
    agg.tokens_completion += row.tokens_completion || 0;
    agg.cost_eur += row.cost_eur || 0;
    map.set(k, agg);
  }
  return [...map.values()]
    .map((a) => ({ [field]: a.name, count: a.count, tokens_prompt: a.tokens_prompt, tokens_completion: a.tokens_completion, cost_eur: Number(a.cost_eur.toFixed(6)) }))
    .sort((a, b) => b.count - a.count || a[field].localeCompare(b[field]));
}

/**
 * Résumé d'usage LLM sur la période demandée (format synthèse : total, count, by_model).
 * @param {object} db
 * @param {{period?: string, now?: Date}} options
 */
export function summarizeLlmUsage(db, { period = 'today', now = new Date() } = {}) {
  const since = periodCutoff(period, now);
  if (!hasUsageTable(db)) {
    return { period, since, total: 0, count: 0, by_model: [], by_provider: [], by_status: { ok: 0, error: 0, degraded: 0 }, tokens: { prompt: 0, completion: 0 }, avg_latency_ms: null, cost_eur_total: 0, table_present: false };
  }
  const rows = db.prepare('SELECT provider, model, purpose, status, latency_ms, tokens_prompt, tokens_completion, cost_eur FROM llm_calls WHERE called_at >= ? ORDER BY called_at DESC').all(since);
  const byStatus = { ok: 0, error: 0, degraded: 0 };
  let tokenPrompt = 0;
  let tokenCompletion = 0;
  let costTotal = 0;
  let latencySum = 0;
  let latencyCount = 0;
  for (const r of rows) {
    if (byStatus[r.status] !== undefined) byStatus[r.status] += 1;
    tokenPrompt += r.tokens_prompt || 0;
    tokenCompletion += r.tokens_completion || 0;
    costTotal += r.cost_eur || 0;
    if (Number.isFinite(r.latency_ms)) {
      latencySum += r.latency_ms;
      latencyCount += 1;
    }
  }
  return {
    period,
    since,
    total: rows.length,
    count: rows.length,
    by_model: groupBy(rows, 'model'),
    by_provider: groupBy(rows, 'provider'),
    by_status: byStatus,
    tokens: { prompt: tokenPrompt, completion: tokenCompletion },
    avg_latency_ms: latencyCount ? Math.round(latencySum / latencyCount) : null,
    cost_eur_total: Number(costTotal.toFixed(6)),
    table_present: true,
  };
}
