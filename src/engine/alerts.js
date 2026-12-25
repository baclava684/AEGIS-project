import crypto from 'node:crypto';
import { isEligibleIntelligenceSource, registerSourcePolicy } from './sourcePolicy.js';
import { isValidCivilDate, hasVerifiedClose } from './marketQuotes.js';
import { consolidatePayments, withoutDividend } from './dividends.js';
import { FORECAST_HORIZON_DAYS } from './horizons.js';
import { priceInSharesOfForecast } from './stockSplits.js';

/**
 * Alertes de marché (cahier des charges §5.5).
 *
 * - Règles possédées par une clé API (`owner_key_id`) : une clé ne voit ni ne modifie celles d'une autre.
 * - Évaluation sur les cours locaux éligibles (démonstration/non vérifié exclus), jamais sur des
 *   données inventées ; une observation trop ancienne ne déclenche pas (données retardées signalées).
 * - Séances clôturées seulement : la ligne du jour est réécrite pendant la séance ; elle n'est évaluée
 *   que si sa clôture est attestée. Un déclenchement n'est donc jamais figé sur un cours intrajournalier.
 * - Seules les règles de clés actives sont évaluées (et celles de « local-demo » en démonstration explicite).
 * - Anti-doublon : (règle, titre, date d'observation) unique ; réévaluer est idempotent.
 * - Langage neutre : un déclenchement décrit une observation, il n'en affirme jamais la cause.
 */

export const ALERT_KINDS = Object.freeze(['price_change_pct', 'volume_ratio', 'price_cross', 'insider_filing', 'insider_cluster', 'political_transaction',
  'disclosure_delay', 'dividend_event', 'forecast_band_exit', 'regulatory_publication', 'job_health']);
/** Types évalués sur des documents (dépôts, déclarations, dividendes, publications réglementaires) plutôt que sur des cours. */
export const DOCUMENT_KINDS = Object.freeze(['political_transaction', 'disclosure_delay', 'dividend_event', 'regulatory_publication']);
/** Types système : déclenchés par le planificateur (échec de job), jamais par l'évaluation de marché. Réservés à l'administration. */
export const SYSTEM_KINDS = Object.freeze(['job_health']);
export const BAND_SIDES = Object.freeze(['above', 'below', 'either']);
/** Pseudo-symbole des déclenchements système : `job:<nom>` (un déclenchement par job et par jour). */
export const JOB_EVENT_PREFIX = 'job:';
export const INSIDER_KINDS = Object.freeze(['insider_filing', 'insider_cluster']);
/**
 * Filtre de sources des alertes dividendes : `any` (tout événement), `concordant` (≥ 2 sources distinctes,
 * même montant et même devise), `divergent` (sources en désaccord). « Distinctes » ≠ « indépendantes » :
 * deux fournisseurs peuvent reprendre la même origine.
 */
export const DIVIDEND_SOURCE_FILTERS = Object.freeze(['any', 'concordant', 'divergent']);
/** Codes SEC Form 4 courants : achat, vente, attribution, exercice, retenue fiscale, don. */
export const INSIDER_CODES = Object.freeze(['P', 'S', 'A', 'M', 'F', 'G']);
export const MAX_RULES_PER_OWNER = 50;
/** Âge maximal (jours calendaires) d'une observation pour déclencher : couvre un week-end prolongé. */
export const MAX_OBSERVATION_AGE_DAYS = 4;
const DAY_MS = 86_400_000;
/** Tolérance relative aux arrondis flottants : 100 → 101,1 doit atteindre un seuil de 1,1 %. */
const EPS = 1e-9;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Valide et normalise les paramètres d'une règle ; aucune valeur par défaut silencieuse hors `lookback`. */
export function validateRuleInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'JSON object expected.');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 1 || name.length > 120) throw httpError(400, 'Name required (1 to 120 characters).');
  if (!ALERT_KINDS.includes(input.kind)) throw httpError(400, `Invalid type: ${ALERT_KINDS.join(', ')}.`);
  let ticker = null;
  if (input.ticker !== undefined && input.ticker !== null && input.ticker !== '') {
    if (typeof input.ticker !== 'string' || !/^[A-Za-z0-9.^_-]{1,24}$/.test(input.ticker)) throw httpError(400, 'Invalid symbol.');
    ticker = input.ticker.toUpperCase();
  }
  const p = input.params && typeof input.params === 'object' && !Array.isArray(input.params) ? input.params : null;
  if (!p) throw httpError(400, 'Parameters required.');
  let params;
  if (input.kind === 'price_change_pct') {
    if (!finite(p.threshold_pct, 0.1, 100)) throw httpError(400, 'threshold_pct between 0.1 and 100 required.');
    if (!['up', 'down', 'either'].includes(p.direction)) throw httpError(400, 'direction: up, down or either.');
    params = { threshold_pct: p.threshold_pct, direction: p.direction };
  } else if (input.kind === 'volume_ratio') {
    if (!finite(p.min_ratio, 1, 100)) throw httpError(400, 'min_ratio between 1 and 100 required.');
    const lookback = p.lookback === undefined ? 20 : p.lookback;
    if (!Number.isInteger(lookback) || lookback < 5 || lookback > 60) throw httpError(400, 'lookback must be an integer between 5 and 60.');
    params = { min_ratio: p.min_ratio, lookback };
  } else if (input.kind === 'insider_filing') {
    const windowDays = p.window_days === undefined ? 3 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 30) throw httpError(400, 'window_days must be an integer between 1 and 30.');
    let codes = null;
    if (p.codes !== undefined && p.codes !== null) {
      if (!Array.isArray(p.codes) || p.codes.length === 0 || p.codes.some((c) => !INSIDER_CODES.includes(c))) throw httpError(400, `codes: non-empty subset of ${INSIDER_CODES.join(', ')}.`);
      codes = [...new Set(p.codes)].sort();
    }
    params = { window_days: windowDays, codes };
  } else if (input.kind === 'political_transaction') {
    const windowDays = p.window_days === undefined ? 7 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 60) throw httpError(400, 'window_days must be an integer between 1 and 60.');
    params = { window_days: windowDays };
  } else if (input.kind === 'disclosure_delay') {
    if (!Number.isInteger(p.max_days) || p.max_days < 1 || p.max_days > 365) throw httpError(400, 'max_days must be an integer between 1 and 365.');
    if (!['insider', 'political', 'both'].includes(p.scope)) throw httpError(400, 'scope: insider, political or both.');
    const windowDays = p.window_days === undefined ? 7 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 60) throw httpError(400, 'window_days must be an integer between 1 and 60.');
    params = { max_days: p.max_days, scope: p.scope, window_days: windowDays };
  } else if (input.kind === 'dividend_event') {
    const horizonDays = p.horizon_days === undefined ? 14 : p.horizon_days;
    if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 90) throw httpError(400, 'horizon_days must be an integer between 1 and 90.');
    const sources = p.sources === undefined ? 'any' : p.sources;
    if (!DIVIDEND_SOURCE_FILTERS.includes(sources)) throw httpError(400, `sources: ${DIVIDEND_SOURCE_FILTERS.join(', ')}.`);
    params = { horizon_days: horizonDays, sources };
  } else if (input.kind === 'forecast_band_exit') {
    const side = p.side === undefined ? 'either' : p.side;
    if (!BAND_SIDES.includes(side)) throw httpError(400, `side: ${BAND_SIDES.join(', ')}.`);
    const horizon = p.horizon === undefined || p.horizon === null ? null : p.horizon;
    if (horizon !== null && !Object.hasOwn(FORECAST_HORIZON_DAYS, horizon)) throw httpError(400, `horizon: ${Object.keys(FORECAST_HORIZON_DAYS).join(', ')} or null.`);
    params = { side, horizon };
  } else if (input.kind === 'regulatory_publication') {
    const windowDays = p.window_days === undefined ? 3 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 30) throw httpError(400, 'window_days must be an integer between 1 and 30.');
    let typeCodes = null;
    if (p.type_codes !== undefined && p.type_codes !== null) {
      if (!Array.isArray(p.type_codes) || p.type_codes.length === 0 || p.type_codes.length > 20
        || p.type_codes.some((c) => typeof c !== 'string' || !/^[A-Za-z0-9_-]{1,12}$/.test(c))) throw httpError(400, 'type_codes: 1 to 20 AMF codes (1 to 12 characters).');
      typeCodes = [...new Set(p.type_codes)].sort();
    }
    params = { window_days: windowDays, type_codes: typeCodes };
  } else if (input.kind === 'job_health') {
    if (ticker) throw httpError(400, 'A job health alert does not apply to any symbol.');
    let jobs = null;
    if (p.jobs !== undefined && p.jobs !== null) {
      if (!Array.isArray(p.jobs) || p.jobs.length === 0 || p.jobs.length > 50 || p.jobs.some((j) => typeof j !== 'string' || !/^[a-z0-9_]{1,64}$/.test(j))) {
        throw httpError(400, 'jobs: 1 to 50 job names (lowercase, digits, "_"), or null for all.');
      }
      jobs = [...new Set(p.jobs)].sort();
    }
    if (p.include_degraded !== undefined && typeof p.include_degraded !== 'boolean') throw httpError(400, 'include_degraded must be a boolean.');
    params = { jobs, include_degraded: p.include_degraded === true };
  } else if (input.kind === 'insider_cluster') {
    if (!Number.isInteger(p.min_owners) || p.min_owners < 2 || p.min_owners > 20) throw httpError(400, 'min_owners must be an integer between 2 and 20.');
    const windowDays = p.window_days === undefined ? 30 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) throw httpError(400, 'window_days must be an integer between 1 and 90.');
    params = { min_owners: p.min_owners, window_days: windowDays };
  } else {
    if (!ticker) throw httpError(400, 'A price crossing requires a specific symbol.');
    if (!finite(p.level, 1e-6, 1e9)) throw httpError(400, 'level must be strictly positive.');
    if (!['above', 'below'].includes(p.direction)) throw httpError(400, 'direction: above or below.');
    params = { level: p.level, direction: p.direction };
  }
  return { name, kind: input.kind, ticker, params };
}

function ruleView(row) {
  return {
    id: row.id, name: row.name, kind: row.kind, ticker: row.ticker, scope: row.ticker ? 'ticker' : 'watchlist',
    params: JSON.parse(row.params_json), active: row.active === 1, created_at: row.created_at, updated_at: row.updated_at,
  };
}

export function createAlertRule(db, ownerKeyId, input, { now = new Date() } = {}) {
  const rule = validateRuleInput(input);
  if (rule.ticker && !db.prepare('SELECT 1 FROM companies WHERE ticker = ?').get(rule.ticker)) {
    throw httpError(400, `Symbol unknown locally: ${rule.ticker}.`);
  }
  const count = db.prepare('SELECT COUNT(*) AS n FROM alert_rules WHERE owner_key_id = ?').get(ownerKeyId).n;
  if (count >= MAX_RULES_PER_OWNER) throw httpError(409, `Limit of ${MAX_RULES_PER_OWNER} rules reached.`);
  const id = `alr_${crypto.randomBytes(8).toString('hex')}`;
  const ts = now.toISOString();
  db.prepare(`INSERT INTO alert_rules (id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, ownerKeyId, rule.name, rule.kind, rule.ticker, JSON.stringify(rule.params), ts, ts);
  return ruleView(db.prepare('SELECT * FROM alert_rules WHERE id = ?').get(id));
}

export function listAlertRules(db, ownerKeyId) {
  return db.prepare('SELECT * FROM alert_rules WHERE owner_key_id = ? ORDER BY created_at DESC, id').all(ownerKeyId).map(ruleView);
}

/** Active/désactive ou supprime une règle du propriétaire ; une règle d'autrui est introuvable (404). */
export function updateAlertRule(db, ownerKeyId, id, { active = undefined, remove = false } = {}, { now = new Date() } = {}) {
  const row = db.prepare('SELECT * FROM alert_rules WHERE id = ? AND owner_key_id = ?').get(String(id), ownerKeyId);
  if (!row) throw httpError(404, 'Rule not found.');
  if (remove) {
    db.prepare('DELETE FROM alert_rules WHERE id = ? AND owner_key_id = ?').run(row.id, ownerKeyId);
    return { id: row.id, deleted: true };
  }
  if (typeof active !== 'boolean') throw httpError(400, 'Boolean "active" field required.');
  db.prepare('UPDATE alert_rules SET active = ?, updated_at = ? WHERE id = ?').run(active ? 1 : 0, now.toISOString(), row.id);
  return ruleView(db.prepare('SELECT * FROM alert_rules WHERE id = ?').get(row.id));
}

export function listAlertEvents(db, ownerKeyId, { unreadOnly = false, limit = 50, offset = 0 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) throw httpError(400, 'Invalid pagination.');
  const filter = unreadOnly ? 'AND e.read_at IS NULL' : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM alert_events e WHERE e.owner_key_id = ? ${filter}`).get(ownerKeyId).n;
  const unread = db.prepare('SELECT COUNT(*) AS n FROM alert_events WHERE owner_key_id = ? AND read_at IS NULL').get(ownerKeyId).n;
  const rows = db.prepare(`SELECT e.*, r.name AS rule_name, r.kind AS rule_kind FROM alert_events e JOIN alert_rules r ON r.id = e.rule_id
    WHERE e.owner_key_id = ? ${filter} ORDER BY e.triggered_at DESC, e.id LIMIT ? OFFSET ?`).all(ownerKeyId, limit, offset);
  return {
    data: rows.map((r) => ({
      id: r.id, rule_id: r.rule_id, rule_name: r.rule_name, kind: r.rule_kind, ticker: r.ticker,
      observation_date: r.observation_date, triggered_at: r.triggered_at, measured_value: r.measured_value,
      threshold: r.threshold, details: JSON.parse(r.details_json), read_at: r.read_at ?? null,
    })),
    unread,
    pagination: { limit, offset, total, has_more: offset + rows.length < total },
  };
}

export function markAlertEventsRead(db, ownerKeyId, { ids = null, all = false } = {}, { now = new Date() } = {}) {
  const ts = now.toISOString();
  if (all === true) {
    return { updated: db.prepare('UPDATE alert_events SET read_at = ? WHERE owner_key_id = ? AND read_at IS NULL').run(ts, ownerKeyId).changes };
  }
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || ids.some((id) => typeof id !== 'string' || id.length > 64)) {
    throw httpError(400, '"ids" list (1 to 200) or "all: true" required.');
  }
  const stmt = db.prepare('UPDATE alert_events SET read_at = ? WHERE id = ? AND owner_key_id = ? AND read_at IS NULL');
  let updated = 0;
  for (const id of new Set(ids)) updated += stmt.run(ts, id, ownerKeyId).changes;
  return { updated };
}

/**
 * A stock split (ADR-041): "below 300" on a stock that is now worth 90 would never ring again. The level follows, and keeps what the user typed. A rule made on the day of
 * the split or later was already typed in the new shares.
 * @param {{ ticker: string, exDate: string, ratio: number, at: string }} split
 * @returns {number} rules changed
 */
export function applySplitToAlerts(db, { ticker, exDate, ratio, at }) {
  const rules = db.prepare("SELECT id, params_json FROM alert_rules WHERE kind = 'price_cross' AND ticker = ? AND substr(created_at, 1, 10) < ?").all(ticker, exDate);
  const update = db.prepare('UPDATE alert_rules SET params_json = ?, updated_at = ? WHERE id = ?');
  for (const rule of rules) {
    const params = JSON.parse(rule.params_json);
    update.run(JSON.stringify({ ...params, level: Number((params.level / ratio).toFixed(6)), typed_level: params.typed_level ?? params.level, split_date: exDate }), at, rule.id);
  }
  return rules.length;
}

/** Number of documents behind an event: publications, disclosures, late filings or Form 4. */
const documentCount = (details) => details.count ?? details.accession_count ?? 0;

/**
 * Filers who acted separately. Those of one filing (a fund, its manager and its owner) declare the same transactions together: they count once.
 * @param {{ accession_number: string, reporting_owner_cik: string }[]} rows
 */
export function separateFilers(rows) {
  const group = new Map(); // filer → another one of the same group, or itself
  const root = (cik) => { let at = cik; while (group.get(at) !== at) at = group.get(at); return at; };
  const firstOf = new Map(); // filing → its first filer
  for (const { accession_number: filing, reporting_owner_cik: cik } of rows) {
    if (!group.has(cik)) group.set(cik, cik);
    if (firstOf.has(filing)) group.set(root(cik), root(firstOf.get(filing)));
    else firstOf.set(filing, cik);
  }
  return [...group.keys()].filter((cik) => group.get(cik) === cik).length;
}

/**
 * Évalue toutes les règles actives (ou celles d'un propriétaire) à la date `asOf`.
 * Retourne un rapport ; les déclenchements déjà enregistrés ne sont jamais dupliqués. Un document de plus à la même date complète le déclenchement, qui redevient
 * non lu : un avertissement du soir ne doit pas disparaître derrière un avis du matin.
 */
export function evaluateAlerts(db, { asOf, now = new Date(), ownerKeyId = null, allowDemoOwner = false } = {}) {
  if (!isValidCivilDate(asOf)) throw httpError(400, 'Invalid reference date.');
  registerSourcePolicy(db);
  // Clé révoquée ou inconnue : ses règles ne sont plus évaluées (rien ne s'accumule sans lecteur possible).
  const rules = db.prepare(`SELECT r.* FROM alert_rules r WHERE r.active = 1
    AND (EXISTS (SELECT 1 FROM api_keys k WHERE k.id = r.owner_key_id AND k.active = 1) OR (r.owner_key_id = 'local-demo' AND ? = 1))
    ${ownerKeyId ? 'AND r.owner_key_id = ?' : ''} ORDER BY r.id`)
    .all(allowDemoOwner ? 1 : 0, ...(ownerKeyId ? [ownerKeyId] : []));
  const watchlist = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((r) => r.ticker);
  const quotesStmt = db.prepare(`SELECT ticker, date, close, volume, source, close_verified_at, close_verification FROM quotes_daily
    WHERE ticker = ? AND date <= ? AND aegis_source_eligible(source) = 1 AND close > 0 ORDER BY date DESC LIMIT ?`);
  const insert = db.prepare(`INSERT OR IGNORE INTO alert_events
    (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const sameDay = db.prepare('SELECT id, details_json FROM alert_events WHERE rule_id = ? AND ticker = ? AND observation_date = ?');
  const complete = db.prepare('UPDATE alert_events SET triggered_at = ?, measured_value = ?, threshold = ?, details_json = ?, read_at = NULL WHERE id = ?');
  const report = { as_of: asOf, rules: rules.length, checked: 0, triggered: 0, duplicates_ignored: 0, new_events: [], skipped: { insufficient_data: 0, stale_observation: 0, session_not_closed: 0, no_open_forecast: 0 } };
  const cache = new Map();
  const history = (ticker, n) => {
    const key = `${ticker}:${n}`;
    if (!cache.has(key)) cache.set(key, quotesStmt.all(ticker, asOf, n).filter((q) => isEligibleIntelligenceSource(q.source)));
    return cache.get(key);
  };
  const triggeredAt = now.toISOString();
  const insiderStmt = db.prepare(`SELECT accession_number, reporting_owner_cik, reporting_owner_name, officer_title, is_director, is_officer,
      is_ten_percent_owner, transaction_code, transaction_date, filing_date, form_type, filing_url, source
    FROM insider_transactions WHERE ticker = ? AND filing_date > ? AND filing_date <= ? AND aegis_source_eligible(source) = 1
    ORDER BY filing_date, accession_number`);
  const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  const politicalStmt = db.prepare(`SELECT id, source, person_name, role, country, transaction_type, transaction_date, filing_date, publication_date,
      amount_min, amount_max, currency, source_url, verification_status, asset_name
    FROM political_disclosures WHERE ticker = ? AND is_current = 1 AND record_kind = 'transaction'
      AND COALESCE(publication_date, filing_date) > ? AND COALESCE(publication_date, filing_date) <= ?
    ORDER BY COALESCE(publication_date, filing_date), id`);
  const insiderDelayStmt = db.prepare(`SELECT accession_number, reporting_owner_name, transaction_date, filing_date, transaction_code, filing_url, source
    FROM insider_transactions WHERE ticker = ? AND filing_date > ? AND filing_date <= ? AND aegis_source_eligible(source) = 1
      AND (form_type IS NOT '4/A' OR transaction_timeliness = 'L') -- a correction repeats transactions declared in time: only the filer can say that one is late
    ORDER BY filing_date, accession_number`);
  const dividendStmt = db.prepare(`SELECT id, label, amount, currency, ex_date, pay_date, announce_date, status, source, created FROM dividends
    WHERE ticker = ? AND ex_date > ? AND ex_date <= ? AND aegis_source_eligible(source) = 1 AND status NOT IN ('cancelled')
      AND COALESCE(announce_date, substr(created, 1, 10)) <= ?
    ORDER BY ex_date, id`);
  const regulatoryStmt = db.prepare(`SELECT id, title, type_code, type_label_fr, subtype_label_fr, published_date, published_at_raw,
      document_url, licence, issuer_name, isin, source
    FROM regulatory_publications WHERE ticker = ? AND published_date > ? AND published_date <= ?
    ORDER BY published_date, id`);
  const bandForecastStmt = db.prepare(`SELECT id, horizon, issued_at, target_date, reference_price, p10, p50, p90 FROM forecasts
    WHERE ticker = ? AND status = 'open' AND substr(issued_at, 1, 10) <= ? AND target_date >= ? AND (? IS NULL OR horizon = ?)
      AND p10 > 0 AND p90 >= p10
    ORDER BY issued_at DESC, id LIMIT 1`);
  const neutral = 'Public document: no transaction is labeled positive, negative, suspicious or illegal.';
  const record = (rule, ticker, obsDate, measured, threshold, details) => {
    let id = `ale_${crypto.randomBytes(8).toString('hex')}`;
    let isNew = insert.run(id, rule.id, rule.owner_key_id, ticker, obsDate, triggeredAt, measured, threshold, JSON.stringify(details)).changes > 0;
    if (!isNew) {
      const known = sameDay.get(rule.id, ticker, obsDate);
      isNew = documentCount(details) > documentCount(JSON.parse(known.details_json));
      if (isNew) { id = known.id; complete.run(triggeredAt, measured, threshold, JSON.stringify(details), id); }
    }
    if (isNew) {
      report.triggered += 1;
      report.new_events.push({
        id,
        alert_id: rule.id,
        owner_id: rule.owner_key_id,
        kind: rule.kind,
        ticker,
        date: obsDate,
        summary: details?.note || `${rule.kind} (${ticker}: ${measured} / threshold ${threshold})`,
        payload: { measured, threshold, ...details },
      });
    } else report.duplicates_ignored += 1;
  };
  const delayDays = (from, to) => (from && to ? daysBetween(from, to) : null);
  const evaluateDocumentRule = (rule, params, ticker) => {
    if (rule.kind === 'political_transaction') {
      const rows = politicalStmt.all(ticker, shift(asOf, -params.window_days), asOf);
      const byDate = new Map();
      for (const r of rows) {
        const key = r.publication_date ?? r.filing_date;
        byDate.set(key, [...(byDate.get(key) || []), r]);
      }
      for (const [date, list] of byDate) {
        record(rule, ticker, date, list.length, 1, {
          disclosures: list.slice(0, 20).map((r) => ({
            person: r.person_name, role: r.role ?? null, country: r.country, source: r.source, asset: r.asset_name ?? null,
            transaction_type: r.transaction_type ?? null, transaction_date: r.transaction_date ?? null, filing_date: r.filing_date ?? null,
            publication_date: r.publication_date ?? null,
            // Fourchette déclarée uniquement : jamais de montant exact déduit.
            amount_range: { min: r.amount_min ?? null, max: r.amount_max ?? null, currency: r.currency ?? null },
            disclosure_delay_days: delayDays(r.transaction_date, r.filing_date), verification_status: r.verification_status,
            source_url: r.source_url,
          })),
          count: list.length, params, note: neutral,
        });
      }
      return;
    }
    if (rule.kind === 'regulatory_publication') {
      // Un déclenchement par date de publication : toutes les publications du jour sont regroupées.
      const rows = regulatoryStmt.all(ticker, shift(asOf, -params.window_days), asOf)
        .filter((r) => !params.type_codes || (r.type_code && params.type_codes.includes(r.type_code)));
      const byDate = new Map();
      for (const r of rows) byDate.set(r.published_date, [...(byDate.get(r.published_date) || []), r]);
      for (const [date, list] of byDate) {
        record(rule, ticker, date, list.length, 1, {
          publications: list.slice(0, 20).map((r) => ({
            id: r.id, title: r.title, type_code: r.type_code ?? null, type_label: r.type_label_fr ?? null, subtype_label: r.subtype_label_fr ?? null,
            published_at: r.published_at_raw, document_url: r.document_url ?? null, issuer: r.issuer_name, isin: r.isin ?? null,
            source: r.source, licence: r.licence,
          })),
          count: list.length, params,
          note: 'Official regulatory publication (AMF): its presence says nothing about its content or effect. Read the original document.',
        });
      }
      return;
    }
    if (rule.kind === 'dividend_event') {
      // Un déclenchement par ex-date (clé unique règle/ticker/date) : toutes les lignes de cette date sont
      // consolidées — plusieurs versements d'une source s'additionnent, deux sources sont comparées.
      // Avant : seule la première ligne déclenchait, les autres étaient comptées comme doublons.
      const rows = dividendStmt.all(ticker, asOf, shift(asOf, params.horizon_days), asOf).filter((r) => isEligibleIntelligenceSource(r.source));
      const byId = new Map(rows.map((r) => [r.id, r]));
      const filter = params.sources || 'any';
      for (const payment of consolidatePayments(rows)) {
        const concordance = payment.divergent ? 'divergent' : payment.source_count > 1 ? 'concordant' : 'single_source';
        if (filter !== 'any' && filter !== concordance) continue;
        const daysUntilEx = daysBetween(asOf, payment.ex_date);
        const first = byId.get(payment.sources[0].rows[0].id);
        record(rule, ticker, payment.ex_date, daysUntilEx, params.horizon_days, {
          // Montant consolidé seulement si les sources concordent ; sinon null et montants par source.
          amount: payment.amount, currency: payment.currency, ex_date: payment.ex_date,
          pay_date: first.pay_date ?? null, announce_date: first.announce_date ?? null, status: first.status, source: first.source,
          concordance, source_count: payment.source_count,
          sources: payment.sources.map((src) => ({
            source: src.source, amount: src.amount, currency: src.currency,
            rows: src.rows.map((row) => {
              const raw = byId.get(row.id);
              return { id: row.id, label: row.label, amount: row.amount, currency: row.currency, status: raw.status, announce_date: raw.announce_date ?? null, pay_date: raw.pay_date ?? null };
            }),
          })),
          days_until_ex: daysUntilEx, params: { ...params, sources: filter },
          note: concordance === 'divergent'
            ? 'Sources disagree on the amount or currency: no amount is retained. See the original documents.'
            : 'Announced or stored event: a dividend can be changed or cancelled before its ex-dividend date. Distinct sources does not mean independent ones.',
        });
      }
      return;
    }
    // disclosure_delay : délai entre opération et dépôt supérieur au seuil (déclarations déposées dans la fenêtre).
    const late = [];
    if (params.scope !== 'political') {
      for (const r of insiderDelayStmt.all(ticker, shift(asOf, -params.window_days), asOf)) {
        if (!isEligibleIntelligenceSource(r.source)) continue;
        const d = delayDays(r.transaction_date, r.filing_date);
        if (d !== null && d > params.max_days) late.push({ kind: 'insider', filing_date: r.filing_date, transaction_date: r.transaction_date, delay_days: d, who: r.reporting_owner_name, reference: r.accession_number, url: r.filing_url ?? null });
      }
    }
    if (params.scope !== 'insider') {
      for (const r of politicalStmt.all(ticker, shift(asOf, -params.window_days), asOf)) {
        const d = delayDays(r.transaction_date, r.filing_date);
        if (d !== null && d > params.max_days) late.push({ kind: 'political', filing_date: r.filing_date, transaction_date: r.transaction_date, delay_days: d, who: r.person_name, reference: r.id, url: r.source_url });
      }
    }
    const byDate = new Map();
    for (const l of late) byDate.set(l.filing_date, [...(byDate.get(l.filing_date) || []), l]);
    for (const [date, list] of byDate) {
      // Dédoublonnage par référence de dépôt : plusieurs lignes d'une même déclaration comptent une fois, with the longest of their delays.
      const unique = [...new Map(list.toSorted((a, b) => a.delay_days - b.delay_days).map((l) => [`${l.kind}:${l.reference}`, l])).values()].sort((a, b) => b.delay_days - a.delay_days);
      record(rule, ticker, date, Math.max(...unique.map((l) => l.delay_days)), params.max_days, {
        late: unique.slice(0, 20), count: unique.length, params,
        note: 'Observed reporting delay (transaction date → filing date). A long delay is not, in itself, an irregularity.',
      });
    }
  };
  for (const rule of rules) {
    if (SYSTEM_KINDS.includes(rule.kind)) continue; // déclenchées par le planificateur (recordJobHealthEvents)
    const params = JSON.parse(rule.params_json);
    const tickers = rule.ticker ? [rule.ticker] : watchlist;
    if (DOCUMENT_KINDS.includes(rule.kind)) {
      for (const ticker of tickers) {
        report.checked += 1;
        evaluateDocumentRule(rule, params, ticker);
      }
      continue;
    }
    if (INSIDER_KINDS.includes(rule.kind)) {
      for (const ticker of tickers) {
        report.checked += 1;
        const rows = insiderStmt.all(ticker, shift(asOf, -params.window_days), asOf)
          .filter((r) => isEligibleIntelligenceSource(r.source) && (!params.codes || params.codes.includes(r.transaction_code)));
        if (!rows.length) continue;
        const summarize = (list) => {
          const accessions = [...new Set(list.map((r) => r.accession_number))];
          const owners = [...new Map(list.map((r) => [r.reporting_owner_cik, { cik: r.reporting_owner_cik, name: r.reporting_owner_name, title: r.officer_title || null,
            director: r.is_director === 1, officer: r.is_officer === 1, ten_percent_owner: r.is_ten_percent_owner === 1 }])).values()];
          return {
            accessions: accessions.slice(0, 20), accession_count: accessions.length, owners: owners.slice(0, 20), owner_count: owners.length,
            codes: [...new Set(list.map((r) => r.transaction_code))].sort(),
            transaction_dates: { from: list.map((r) => r.transaction_date).sort()[0], to: list.map((r) => r.transaction_date).sort().at(-1) },
            filing_dates: { from: list[0].filing_date, to: list.at(-1).filing_date },
            amendments: list.some((r) => r.form_type === '4/A'),
            filing_urls: [...new Set(list.map((r) => r.filing_url).filter(Boolean))].slice(0, 5),
            params,
            note: 'Public disclosure (SEC Form 4): neither a purchase nor a sale is labeled positive, negative or suspicious.',
          };
        };
        // Via record() : le déclenchement rejoint `new_events` et donc la diffusion par webhook.
        const insertEvent = (obsDate, measuredValue, thresholdValue, list) => record(rule, ticker, obsDate, measuredValue, thresholdValue, summarize(list));
        if (rule.kind === 'insider_filing') {
          // Un déclenchement par date de dépôt : plusieurs déclarations le même jour sont regroupées.
          const byDate = new Map();
          for (const r of rows) byDate.set(r.filing_date, [...(byDate.get(r.filing_date) || []), r]);
          for (const [filingDate, list] of byDate) insertEvent(filingDate, new Set(list.map((r) => r.accession_number)).size, 1, list);
        } else {
          const filers = separateFilers(rows);
          // Nouvelle observation seulement quand un dépôt plus récent prolonge le regroupement.
          if (filers >= params.min_owners) insertEvent(rows.at(-1).filing_date, filers, params.min_owners, rows);
        }
      }
      continue;
    }
    for (const ticker of tickers) {
      report.checked += 1;
      const need = rule.kind === 'volume_ratio' ? params.lookback + 1 : 2;
      let quotes = history(ticker, need + 1);
      // Ligne de la séance en cours non attestée : ignorée, on évalue la dernière séance clôturée.
      if (quotes.length && quotes[0].date >= asOf && !hasVerifiedClose(quotes[0])) {
        report.skipped.session_not_closed += 1;
        quotes = quotes.slice(1);
      }
      quotes = quotes.slice(0, need);
      if (quotes.length < need) { report.skipped.insufficient_data += 1; continue; }
      const [current, previous] = quotes;
      const age = daysBetween(current.date, asOf);
      if (age > MAX_OBSERVATION_AGE_DAYS) { report.skipped.stale_observation += 1; continue; }
      let measured = null;
      let threshold = null;
      let hit = false;
      let bandContext = null;
      const changePct = (current.close / previous.close - 1) * 100;
      if (rule.kind === 'price_change_pct') {
        measured = changePct;
        threshold = params.threshold_pct;
        hit = params.direction === 'up' ? changePct >= threshold - EPS
          : params.direction === 'down' ? changePct <= -threshold + EPS : Math.abs(changePct) >= threshold - EPS;
      } else if (rule.kind === 'forecast_band_exit') {
        // Bande P10–P90 de la dernière prévision ouverte émise au plus tard à la séance observée et non échue.
        const forecast = bandForecastStmt.get(ticker, current.date, current.date, params.horizon, params.horizon);
        if (!forecast) { report.skipped.no_open_forecast += 1; continue; }
        const inShares = (close) => priceInSharesOfForecast(db, { ...forecast, ticker }, close);
        const observed = inShares(current.close);
        const inBand = (close) => inShares(close) >= forecast.p10 && inShares(close) <= forecast.p90;
        // Changement d'état : la séance précédente était dans la bande (ou antérieure à l'émission, la bande
        // étant construite autour du cours de référence) et la séance observée en sort.
        const issuedDate = forecast.issued_at.slice(0, 10);
        const previousInside = previous.date < issuedDate || inBand(previous.close);
        const side = observed > forecast.p90 ? 'above' : observed < forecast.p10 ? 'below' : null;
        hit = previousInside && side !== null && (params.side === 'either' || params.side === side);
        measured = observed;
        threshold = side === 'below' ? forecast.p10 : forecast.p90;
        if (hit) bandContext = { forecast_id: forecast.id, horizon: forecast.horizon, issued_at: forecast.issued_at, target_date: forecast.target_date,
          reference_price: forecast.reference_price, p10: forecast.p10, p50: forecast.p50, p90: forecast.p90, side };
      } else if (rule.kind === 'price_cross') {
        measured = current.close;
        threshold = params.level;
        // Changement d'état symétrique : « au-dessus » = de < niveau à ≥ niveau ; « en dessous » = de ≥ niveau à < niveau.
        hit = params.direction === 'above' ? previous.close < params.level && current.close >= params.level
          : previous.close >= params.level && current.close < params.level;
      } else {
        const past = quotes.slice(1);
        if (!Number.isFinite(current.volume) || past.some((q) => !Number.isFinite(q.volume))) { report.skipped.insufficient_data += 1; continue; }
        const avg = past.reduce((s, q) => s + q.volume, 0) / past.length;
        if (!(avg > 0)) { report.skipped.insufficient_data += 1; continue; }
        measured = current.volume / avg;
        threshold = params.min_ratio;
        hit = measured >= threshold - EPS;
      }
      if (!hit || !Number.isFinite(measured)) continue;
      const details = {
        close: current.close, previous_close: previous.close, previous_date: previous.date, change_pct: changePct,
        volume: Number.isFinite(current.volume) ? current.volume : null,
        source: current.source, previous_source: previous.source,
        close_attested: hasVerifiedClose(current), observation_age_days: age,
        comparison: 'previous_available_observation_not_necessarily_previous_session',
        gap_days: daysBetween(previous.date, current.date),
        params,
        note: 'Market observation, not an explanation: no cause is attributed.',
      };
      const paid = rule.kind === 'volume_ratio' ? null : withoutDividend(db, ticker, previous.date, current.date, { close: current.close, previous_close: previous.close });
      if (paid) details.dividend = paid;
      if (bandContext) {
        details.forecast = bandContext;
        details.note = 'Exit from the P10–P90 interval of an open forecast. A forecast is judged at maturity: '
          + 'a temporary exit along the way is common and does not invalidate it. No cause is attributed.';
      }
      record(rule, ticker, current.date, measured, threshold, details);
    }
  }
  return report;
}

/**
 * Déclenchements « santé des jobs » : appelé par le planificateur quand une exécution se termine en échec
 * (ou dégradée si la règle le demande). Seules les règles actives de clés actives sont servies ; un
 * déclenchement par (règle, job, jour) — un job qui échoue en boucle ne produit pas une avalanche.
 * Le message d'erreur est tronqué et débarrassé de tout ce qui ressemble à un secret ou une URL.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{job: string, status: string, error?: string|null, started_at?: string, ended_at?: string, attempt?: number, correlation_id?: string|null}} run
 * @returns {{triggered: number, duplicates_ignored: number, new_events: object[]}}
 */
export function recordJobHealthEvents(db, run, { now = new Date() } = {}) {
  const report = { triggered: 0, duplicates_ignored: 0, new_events: [] };
  if (!run || typeof run.job !== 'string' || !['failed', 'degraded'].includes(run.status)) return report;
  const rules = db.prepare(`SELECT r.* FROM alert_rules r WHERE r.active = 1 AND r.kind = 'job_health'
    AND EXISTS (SELECT 1 FROM api_keys k WHERE k.id = r.owner_key_id AND k.active = 1) ORDER BY r.id`).all();
  if (!rules.length) return report;
  const triggeredAt = now.toISOString();
  const day = (run.ended_at || run.started_at || triggeredAt).slice(0, 10);
  const error = run.error ? sanitizeJobError(run.error) : null;
  const insert = db.prepare(`INSERT OR IGNORE INTO alert_events
    (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const rule of rules) {
    const params = JSON.parse(rule.params_json);
    if (params.jobs && !params.jobs.includes(run.job)) continue;
    if (run.status === 'degraded' && !params.include_degraded) continue;
    const id = `ale_${crypto.randomBytes(8).toString('hex')}`;
    const subject = `${JOB_EVENT_PREFIX}${run.job}`;
    const details = {
      job: run.job, status: run.status, error, attempt: run.attempt ?? null, started_at: run.started_at ?? null, ended_at: run.ended_at ?? null,
      correlation_id: run.correlation_id ?? null, params,
      note: run.status === 'failed'
        ? 'Scheduled job failure: check /admin (job history) and the logs by correlation ID.'
        : 'Degraded run of a scheduled job: partial result, check in /admin.',
    };
    const res = insert.run(id, rule.id, rule.owner_key_id, subject, day, triggeredAt, run.status === 'failed' ? 1 : 0.5, 1, JSON.stringify(details));
    if (res.changes) {
      report.triggered += 1;
      report.new_events.push({ id, alert_id: rule.id, owner_id: rule.owner_key_id, kind: rule.kind, ticker: subject, date: day,
        summary: `Job ${run.job}: ${run.status === 'failed' ? 'failed' : 'degraded'}${error ? ` — ${error}` : ''}`, payload: details });
    } else report.duplicates_ignored += 1;
  }
  return report;
}

/** Message d'erreur sûr pour une notification : 240 caractères, URLs et jetons masqués. */
export function sanitizeJobError(message) {
  return String(message)
    .replace(/https?:\/\/\S+/gi, '[URL hidden]')
    .replace(/\b(?:mrd|sk|pk|xox[abp]|ghp|gho|ghs|glpat)[-_][A-Za-z0-9_-]{8,}\b/g, '[token hidden]')
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g, '[value hidden]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}
