import crypto from 'node:crypto';
import { isEligibleIntelligenceSource, registerSourcePolicy } from './sourcePolicy.js';
import { isValidCivilDate, hasVerifiedClose } from './marketQuotes.js';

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

export const ALERT_KINDS = Object.freeze(['price_change_pct', 'volume_ratio', 'price_cross', 'insider_filing', 'insider_cluster']);
export const INSIDER_KINDS = Object.freeze(['insider_filing', 'insider_cluster']);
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
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'Objet JSON attendu.');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 1 || name.length > 120) throw httpError(400, 'Nom requis (1 à 120 caractères).');
  if (!ALERT_KINDS.includes(input.kind)) throw httpError(400, `Type invalide : ${ALERT_KINDS.join(', ')}.`);
  let ticker = null;
  if (input.ticker !== undefined && input.ticker !== null && input.ticker !== '') {
    if (typeof input.ticker !== 'string' || !/^[A-Za-z0-9.^_-]{1,24}$/.test(input.ticker)) throw httpError(400, 'Symbole invalide.');
    ticker = input.ticker.toUpperCase();
  }
  const p = input.params && typeof input.params === 'object' && !Array.isArray(input.params) ? input.params : null;
  if (!p) throw httpError(400, 'Paramètres requis.');
  let params;
  if (input.kind === 'price_change_pct') {
    if (!finite(p.threshold_pct, 0.1, 100)) throw httpError(400, 'threshold_pct entre 0,1 et 100 requis.');
    if (!['up', 'down', 'either'].includes(p.direction)) throw httpError(400, 'direction : up, down ou either.');
    params = { threshold_pct: p.threshold_pct, direction: p.direction };
  } else if (input.kind === 'volume_ratio') {
    if (!finite(p.min_ratio, 1, 100)) throw httpError(400, 'min_ratio entre 1 et 100 requis.');
    const lookback = p.lookback === undefined ? 20 : p.lookback;
    if (!Number.isInteger(lookback) || lookback < 5 || lookback > 60) throw httpError(400, 'lookback entier entre 5 et 60.');
    params = { min_ratio: p.min_ratio, lookback };
  } else if (input.kind === 'insider_filing') {
    const windowDays = p.window_days === undefined ? 3 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 30) throw httpError(400, 'window_days entier entre 1 et 30.');
    let codes = null;
    if (p.codes !== undefined && p.codes !== null) {
      if (!Array.isArray(p.codes) || p.codes.length === 0 || p.codes.some((c) => !INSIDER_CODES.includes(c))) throw httpError(400, `codes : sous-ensemble de ${INSIDER_CODES.join(', ')}.`);
      codes = [...new Set(p.codes)].sort();
    }
    params = { window_days: windowDays, codes };
  } else if (input.kind === 'insider_cluster') {
    if (!Number.isInteger(p.min_owners) || p.min_owners < 2 || p.min_owners > 20) throw httpError(400, 'min_owners entier entre 2 et 20.');
    const windowDays = p.window_days === undefined ? 30 : p.window_days;
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) throw httpError(400, 'window_days entier entre 1 et 90.');
    params = { min_owners: p.min_owners, window_days: windowDays };
  } else {
    if (!ticker) throw httpError(400, 'Un franchissement de prix exige un symbole précis.');
    if (!finite(p.level, 1e-6, 1e9)) throw httpError(400, 'level strictement positif requis.');
    if (!['above', 'below'].includes(p.direction)) throw httpError(400, 'direction : above ou below.');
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
    throw httpError(400, `Symbole inconnu localement : ${rule.ticker}.`);
  }
  const count = db.prepare('SELECT COUNT(*) AS n FROM alert_rules WHERE owner_key_id = ?').get(ownerKeyId).n;
  if (count >= MAX_RULES_PER_OWNER) throw httpError(409, `Limite de ${MAX_RULES_PER_OWNER} règles atteinte.`);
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
  if (!row) throw httpError(404, 'Règle introuvable.');
  if (remove) {
    db.prepare('DELETE FROM alert_rules WHERE id = ? AND owner_key_id = ?').run(row.id, ownerKeyId);
    return { id: row.id, deleted: true };
  }
  if (typeof active !== 'boolean') throw httpError(400, 'Champ « active » booléen requis.');
  db.prepare('UPDATE alert_rules SET active = ?, updated_at = ? WHERE id = ?').run(active ? 1 : 0, now.toISOString(), row.id);
  return ruleView(db.prepare('SELECT * FROM alert_rules WHERE id = ?').get(row.id));
}

export function listAlertEvents(db, ownerKeyId, { unreadOnly = false, limit = 50, offset = 0 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) throw httpError(400, 'Pagination invalide.');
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
    throw httpError(400, 'Liste « ids » (1 à 200) ou « all: true » requise.');
  }
  const stmt = db.prepare('UPDATE alert_events SET read_at = ? WHERE id = ? AND owner_key_id = ? AND read_at IS NULL');
  let updated = 0;
  for (const id of new Set(ids)) updated += stmt.run(ts, id, ownerKeyId).changes;
  return { updated };
}

/**
 * Évalue toutes les règles actives (ou celles d'un propriétaire) à la date `asOf`.
 * Retourne un rapport ; les déclenchements déjà enregistrés ne sont jamais dupliqués.
 */
export function evaluateAlerts(db, { asOf, now = new Date(), ownerKeyId = null, allowDemoOwner = false } = {}) {
  if (!isValidCivilDate(asOf)) throw httpError(400, 'Date de référence invalide.');
  registerSourcePolicy(db);
  // Clé révoquée ou inconnue : ses règles ne sont plus évaluées (rien ne s'accumule sans lecteur possible).
  const rules = db.prepare(`SELECT r.* FROM alert_rules r WHERE r.active = 1
    AND (EXISTS (SELECT 1 FROM api_keys k WHERE k.id = r.owner_key_id AND k.active = 1) OR (r.owner_key_id = 'local-demo' AND ? = 1))
    ${ownerKeyId ? 'AND r.owner_key_id = ?' : ''} ORDER BY r.id`)
    .all(allowDemoOwner ? 1 : 0, ...(ownerKeyId ? [ownerKeyId] : []));
  const watchlist = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((r) => r.ticker);
  const quotesStmt = db.prepare(`SELECT ticker, date, close, volume, source, close_verified_at, close_verification FROM quotes_daily
    WHERE ticker = ? AND date <= ? AND meridien_source_eligible(source) = 1 AND close > 0 ORDER BY date DESC LIMIT ?`);
  const insert = db.prepare(`INSERT OR IGNORE INTO alert_events
    (id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const report = { as_of: asOf, rules: rules.length, checked: 0, triggered: 0, duplicates_ignored: 0, skipped: { insufficient_data: 0, stale_observation: 0, session_not_closed: 0 } };
  const cache = new Map();
  const history = (ticker, n) => {
    const key = `${ticker}:${n}`;
    if (!cache.has(key)) cache.set(key, quotesStmt.all(ticker, asOf, n).filter((q) => isEligibleIntelligenceSource(q.source)));
    return cache.get(key);
  };
  const triggeredAt = now.toISOString();
  const insiderStmt = db.prepare(`SELECT accession_number, reporting_owner_cik, reporting_owner_name, officer_title, is_director, is_officer,
      is_ten_percent_owner, transaction_code, transaction_date, filing_date, form_type, filing_url, source
    FROM insider_transactions WHERE ticker = ? AND filing_date > ? AND filing_date <= ? AND meridien_source_eligible(source) = 1
    ORDER BY filing_date, accession_number`);
  const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  for (const rule of rules) {
    const params = JSON.parse(rule.params_json);
    const tickers = rule.ticker ? [rule.ticker] : watchlist;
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
            note: 'Déclaration publique (SEC Form 4) : ni achat ni vente n’est qualifié de positif, négatif ou suspect.',
          };
        };
        const insertEvent = (obsDate, measuredValue, thresholdValue, list) => {
          const res = insert.run(`ale_${crypto.randomBytes(8).toString('hex')}`, rule.id, rule.owner_key_id, ticker, obsDate, triggeredAt, measuredValue, thresholdValue, JSON.stringify(summarize(list)));
          if (res.changes) report.triggered += 1; else report.duplicates_ignored += 1;
        };
        if (rule.kind === 'insider_filing') {
          // Un déclenchement par date de dépôt : plusieurs déclarations le même jour sont regroupées.
          const byDate = new Map();
          for (const r of rows) byDate.set(r.filing_date, [...(byDate.get(r.filing_date) || []), r]);
          for (const [filingDate, list] of byDate) insertEvent(filingDate, new Set(list.map((r) => r.accession_number)).size, 1, list);
        } else {
          const owners = new Set(rows.map((r) => r.reporting_owner_cik));
          // Nouvelle observation seulement quand un dépôt plus récent prolonge le regroupement.
          if (owners.size >= params.min_owners) insertEvent(rows.at(-1).filing_date, owners.size, params.min_owners, rows);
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
      const changePct = (current.close / previous.close - 1) * 100;
      if (rule.kind === 'price_change_pct') {
        measured = changePct;
        threshold = params.threshold_pct;
        hit = params.direction === 'up' ? changePct >= threshold - EPS
          : params.direction === 'down' ? changePct <= -threshold + EPS : Math.abs(changePct) >= threshold - EPS;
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
        note: 'Observation de marché, pas une explication : aucune cause n’est attribuée.',
      };
      const res = insert.run(`ale_${crypto.randomBytes(8).toString('hex')}`, rule.id, rule.owner_key_id, ticker, current.date, triggeredAt, measured, threshold, JSON.stringify(details));
      if (res.changes) report.triggered += 1; else report.duplicates_ignored += 1;
    }
  }
  return report;
}
