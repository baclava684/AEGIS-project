import { isEligibleIntelligenceSource, registerSourcePolicy } from './sourcePolicy.js';
import { filingCurrency, isUntrustedSource, isValidCivilDate, hasVerifiedClose } from './marketQuotes.js';
import { inSharesOf } from './stockSplits.js';
import { provider } from './yearBefore.js';

/**
 * Dividendes (cahier des charges §5.4) : calendrier et rendement glissant **descriptifs**.
 *
 * Principes appliqués :
 * - aucune date future fabriquée : un événement sans ex-date reste « non daté » ;
 * - aucun rendement stocké n'est réutilisé : le rendement est recalculé ici, avec son calcul exposé
 *   (somme des versements, cours de référence et sa date, fenêtre, devise) ;
 * - devises jamais mélangées : une devise de versement différente de celle de la cotation ⇒ null ;
 * - une même source peut publier plusieurs versements pour une ex-date (ordinaire + exceptionnel) : ils
 *   sont additionnés ; deux sources pour la même ex-date : totaux identiques ⇒ comptés une fois,
 *   totaux différents ⇒ divergence affichée et rendement null (pas de choix silencieux) ;
 * - versements annulés ou seulement estimés : jamais comptés dans un rendement historique ;
 * - calendrier : un événement futur n'est montré à une date passée que s'il était déjà connu ;
 * - données de démonstration ou marquées non vérifiées exclues avant calcul (politique commune) ;
 * - un rendement élevé n'est jamais présenté comme « meilleur » : seulement signalé à vérifier.
 */

const DAY_MS = 86_400_000;
export const TRAILING_WINDOW_DAYS = 365;
export const PRICE_MAX_AGE_DAYS = 10;
export const HIGH_YIELD_THRESHOLD_PCT = 8;
const FREQUENCY_WINDOW_DAYS = 730;
/** Statuts admis dans un rendement historique (annulé et estimé exclus). */
export const COUNTED_STATUSES = Object.freeze(['paid', 'announced', 'unknown']);
const EXPECTED_PER_YEAR = Object.freeze({ annual: 1, semiannual: 2, quarterly: 4, monthly: 12 });

function invalid(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function shiftDate(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Yahoo divides the past dividends by the ratio of each split, as it does for the prices (NVIDIA, March 2024: 0.04 paid, 0.004 shown since the split of June). */
export const RESTATED_SOURCE = /^live:yahoo/;

/**
 * What a stock paid between two sessions, for one share and in its own currency: the part of a fall that is not one. Bolloré, 23 June 2026: 26.6 % lower, of which 28.6 % of dividend.
 * `null`: nothing, or the sources do not say the same thing. After a later split, only a source that divides its past dividends goes with the prices.
 * @returns {{ amount: number, currency: string, ex_date: string } | null}
 */
export function detachedDividend(db, ticker, after, upTo) {
  const later = db.prepare('SELECT 1 FROM stock_splits WHERE ticker = ? AND ex_date > ?').get(ticker, upTo);
  const rows = db.prepare(`SELECT id, label, ex_date, amount, currency, source FROM dividends WHERE ex_date > ? AND ex_date <= ? AND ticker = ? AND amount > 0
    AND status IN (${COUNTED_STATUSES.map(() => '?').join(', ')})`).all(after, upTo, ticker, ...COUNTED_STATUSES).filter((row) => !isUntrustedSource(row.source) && (!later || RESTATED_SOURCE.test(row.source)));
  if (!rows.length) return null;
  const payments = consolidatePayments(rows); const currency = db.prepare('SELECT currency FROM companies WHERE ticker = ?').get(ticker)?.currency;
  if (payments.some((p) => p.divergent || p.currency !== currency)) return null;
  // Two days given by two sources: the same payment, dated differently, rather than two payments.
  if (payments.length > 1 && !payments[0].sources.some(({ source }) => payments.every((p) => p.sources.some((s) => s.source === source)))) return null;
  return { amount: payments.reduce((sum, p) => sum + p.amount, 0), currency, ex_date: payments.at(-1).ex_date };
}

/** The same with the change that it leaves, for a line that shows a change. @param {{ close: number, previous_close: number }} prices */
export function withoutDividend(db, ticker, after, upTo, { close, previous_close: before }) {
  const paid = detachedDividend(db, ticker, after, upTo);
  return paid && { ...paid, change_excluding_pct: ((close + paid.amount) / before - 1) * 100 };
}

function amountKey(amount) {
  // Comparaison au millionième : évite qu'un artefact flottant crée une fausse divergence.
  return Math.round(amount * 1e6);
}

/**
 * Regroupe par ex-date. Dans une même source, plusieurs lignes d'une ex-date sont des versements
 * distincts (ex. ordinaire + exceptionnel) et s'additionnent. Entre sources, les totaux par source sont
 * comparés : identiques ⇒ un seul montant ; différents (ou devises différentes) ⇒ divergence.
 */
export function consolidatePayments(rows) {
  const byDate = new Map();
  for (const row of rows) {
    if (!row.ex_date) continue;
    const list = byDate.get(row.ex_date) || [];
    list.push(row);
    byDate.set(row.ex_date, list);
  }
  const payments = [];
  for (const [exDate, list] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const perSource = new Map();
    for (const r of list) {
      const entry = perSource.get(r.source) || { source: r.source, total: 0, currencies: new Set(), rows: [] };
      entry.total += r.amount;
      entry.currencies.add(r.currency);
      entry.rows.push({ id: r.id, amount: r.amount, currency: r.currency, label: r.label });
      perSource.set(r.source, entry);
    }
    const totals = [...perSource.values()];
    const mixedCurrencyInSource = totals.some((e) => e.currencies.size > 1);
    const keys = new Set(totals.map((e) => `${[...e.currencies][0]}:${amountKey(e.total)}`));
    const divergent = mixedCurrencyInSource || keys.size > 1;
    payments.push({
      ex_date: exDate,
      amount: divergent ? null : totals[0].total,
      currency: divergent ? null : [...totals[0].currencies][0],
      sources: totals.map((e) => ({ source: e.source, amount: e.total, currency: e.currencies.size === 1 ? [...e.currencies][0] : null, rows: e.rows })),
      source_count: totals.length,
      divergent,
    });
  }
  return payments;
}

/** Beyond this, the first payment of a year is the one that the last has replaced: a yearly dividend paid a few days earlier than the year before. */
const SAME_PAYMENT_A_YEAR_BEFORE_DAYS = 340;
/** From this number of payments, a company pays every month: twelve of them are a year. */
const MONTHLY_PAYMENTS = 10;

/** Payments of one year. On 290 stocks of Paris since 2018, all those beyond the limit were the same yearly dividend, even when its amount had changed a lot. */
function withoutSecondYear(payments) {
  if (payments.length >= MONTHLY_PAYMENTS) return payments.slice(-12);
  return payments.filter((payment) => daysBetween(payment.ex_date, payments.at(-1).ex_date) <= SAME_PAYMENT_A_YEAR_BEFORE_DAYS);
}

/** They give the ex-dividend day of a payment, not the financial year it belongs to: AEGIS files it under the year of that day. */
const DATED_ONLY = new Set(['live:yahoo-dividends', 'twelve_data:dividends']);
/**
 * The financial year of a dividend, when its source says it. The one that Airbus paid in April 2026 is for 2025: the year of the day must not be shown as the financial one.
 * @param {{ source?: string | null, fiscal_year: number }} row
 */
export const declaredFiscalYear = (row) => (DATED_ONLY.has(row.source ?? '') ? null : row.fiscal_year);

/** Dividends known at `nowIso`, the last one first. Demonstration or unverified rows only for a stock that has no other: the forecast says then that it rests on them. */
function knownDividends(db, ticker, { today, nowIso }) {
  const rows = db.prepare(`SELECT * FROM dividends WHERE ticker = ? AND (announce_date IS NULL OR announce_date <= ?) AND julianday(created) <= julianday(?)
    ORDER BY fiscal_year DESC, ex_date DESC`).all(ticker, today, nowIso);
  const real = rows.filter((row) => !isUntrustedSource(row.source));
  return real.length ? real : rows;
}

/**
 * What a share has brought in twelve months, for a forecast: the rules of the Dividends page, and never two payments of the same yearly dividend. That page shows them both, with a
 * warning; a calculation cannot read a warning. Over the last year, 110 of 290 stocks of Paris had their yield counted twice for a few days.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} ticker
 * @param {{ today: string, nowIso: string, currency: string }} at only what was known at `nowIso`
 * @returns {{ total: number, payments: number } | null} null without a payment, when the sources disagree, or with another currency
 */
export function paidOverTwelveMonths(db, ticker, { today, nowIso, currency }) {
  const from = shiftDate(today, -TRAILING_WINDOW_DAYS);
  const paid = knownDividends(db, ticker, { today, nowIso }).filter((row) => row.ex_date && row.ex_date > from && row.ex_date <= today && row.amount > 0 && COUNTED_STATUSES.includes(row.status || 'unknown'));
  const payments = withoutSecondYear(consolidatePayments(paid));
  if (!payments.length || payments.some((payment) => payment.divergent || payment.currency !== currency)) return null;
  return { total: payments.reduce((sum, payment) => sum + payment.amount, 0), payments: payments.length };
}

/**
 * The last dividend known at `nowIso`, neither cancelled nor estimated: of the latest financial year, and of the latest date within it. The yield that its provider publishes is
 * left out when the dividend is more than a year old: it says nothing of today.
 */
export function latestDividend(db, ticker, { today, nowIso }) {
  const row = knownDividends(db, ticker, { today, nowIso }).find(({ status }) => !['cancelled', 'estimated'].includes(status));
  if (!row) return null;
  const old = (row.ex_date ?? row.announce_date ?? today) <= shiftDate(today, -TRAILING_WINDOW_DAYS);
  return { ...row, yield_pct: old || !Number.isFinite(row.yield_pct) ? null : row.yield_pct };
}

/**
 * Fréquence observée sur 24 mois (estimation descriptive, jamais une promesse de versement).
 * Sans 24 mois d'historique éligible (`firstKnownExDate`), la fréquence n'est pas affirmée.
 */
export function observedFrequency(exDates, asOf, firstKnownExDate = null) {
  const from = shiftDate(asOf, -FREQUENCY_WINDOW_DAYS);
  const count = new Set(exDates.filter((d) => d > from && d <= asOf)).size;
  if (count === 0) return { label: 'unknown', payments_24m: 0 };
  if (!firstKnownExDate || firstKnownExDate > from) return { label: 'insufficient_history', payments_24m: count };
  const perYear = count / 2;
  if (perYear > 14) return { label: 'irregular', payments_24m: count };
  if (perYear >= 10) return { label: 'monthly', payments_24m: count };
  if (perYear >= 3.5 && perYear <= 4.5) return { label: 'quarterly', payments_24m: count };
  if (perYear >= 1.75 && perYear <= 2.25) return { label: 'semiannual', payments_24m: count };
  if (perYear >= 0.75 && perYear <= 1.25) return { label: 'annual', payments_24m: count };
  return { label: 'irregular', payments_24m: count };
}

/** Trimestre « AAAA-Qn » → index continu (AAAA × 4 + n − 1), sinon null. */
function quarterIndex(period) {
  const m = /^(\d{4})-Q([1-4])$/.exec(String(period || ''));
  return m ? Number(m[1]) * 4 + Number(m[2]) - 1 : null;
}

/**
 * BPA glissant point-in-time : les 4 derniers trimestres publiés au plus tard à `asOf`, consécutifs, sources
 * éligibles, BPA fini. Sinon null avec raison (jamais de complétion ni d'annualisation d'un trimestre isolé).
 */
export function trailingEps(rows, asOf) {
  const published = rows
    .filter((r) => r.date_publication <= asOf && isEligibleIntelligenceSource(r.source) && quarterIndex(r.period) !== null)
    .sort((a, b) => quarterIndex(b.period) - quarterIndex(a.period));
  const last4 = published.slice(0, 4);
  if (last4.length < 4) return { value: null, reason: 'fewer_than_4_published_quarters', periods: last4.map((r) => r.period) };
  for (let i = 1; i < 4; i += 1) {
    if (quarterIndex(last4[i - 1].period) - quarterIndex(last4[i].period) !== 1) return { value: null, reason: 'non_consecutive_quarters', periods: last4.map((r) => r.period) };
  }
  if (last4.some((r) => !Number.isFinite(r.eps))) return { value: null, reason: 'missing_eps', periods: last4.map((r) => r.period) };
  return { value: last4.reduce((sum, r) => sum + r.eps, 0), reason: null, periods: last4.map((r) => r.period), published_through: last4[0].date_publication };
}

const FINANCIAL_YEAR = /^(?:FY(\d{4})|(\d{4})-FY)$/;
const financialYear = (period) => { const found = FINANCIAL_YEAR.exec(String(period || '')); return found ? Number(found[1] ?? found[2]) : null; };
/** Between two annual reports, plus the months a late one takes; and the same between two quarterly ones. */
const FINANCIAL_YEAR_MAX_AGE_DAYS = 460;
const QUARTERS_MAX_AGE_DAYS = 200;

/**
 * EPS of twelve months: the last four quarters when one provider gives all of them, else the last financial year. A European company often publishes one year at a time, and
 * an American one gives its fourth quarter only inside the annual report: without the second rule, almost no company would have a payout ratio.
 */
export function yearlyEps(rows, asOf) {
  const quarters = trailingEps(rows, asOf);
  const sources = new Set(rows.filter((r) => quarters.periods.includes(r.period)).map(provider));
  if (quarters.value !== null && sources.size === 1 && daysBetween(quarters.published_through, asOf) <= QUARTERS_MAX_AGE_DAYS) return { ...quarters, basis: 'last_4_quarters' };
  // The latest year, not the latest publication: an old year can be published again.
  const year = rows.filter((r) => r.date_publication <= asOf && isEligibleIntelligenceSource(r.source) && financialYear(r.period) && daysBetween(r.date_publication, asOf) <= FINANCIAL_YEAR_MAX_AGE_DAYS)
    .sort((a, b) => financialYear(b.period) - financialYear(a.period) || b.date_publication.localeCompare(a.date_publication))[0];
  if (!year) return { value: null, reason: quarters.reason ?? 'quarters_not_usable', periods: quarters.periods, basis: null };
  const found = Number.isFinite(year.eps);
  return { value: found ? year.eps : null, reason: found ? null : 'missing_eps', periods: [year.period], published_through: year.date_publication, basis: 'last_financial_year' };
}

/** Form 20-F: a foreign company listed in New York gives its earnings for one ordinary share, while the American price and dividends are often those of a certificate worth several. */
const PER_ORDINARY_SHARE = /^XBRL (?:20-F|6-K)\b/;

/**
 * `yearlyEps` of a company, in the shares of today.
 * `declared`: the currencies that its filings give, `null` for a source that gives none. `ordinary`: earnings for a share that may not be the one that is quoted.
 * @param {{ only?: string | null }} [options] `only`: one provider
 */
export function epsOfTwelveMonths(db, ticker, asOf, { only = null } = {}) {
  const rows = db.prepare('SELECT period, date_publication, eps, guidance, source FROM earnings WHERE ticker = ?').all(ticker).filter((r) => only === null || provider(r) === only)
    .map((r) => (Number.isFinite(r.eps) ? { ...r, eps: inSharesOf(db, ticker, { value: r.eps, from: r.date_publication }) } : r));
  const eps = yearlyEps(rows, asOf);
  const used = rows.filter((r) => eps.periods.includes(r.period));
  return { ...eps, declared: [...new Set(used.map((r) => filingCurrency(r.source)))], ordinary: used.some((r) => PER_ORDINARY_SHARE.test(r.guidance || '')) };
}

/**
 * Price of a share over its earnings of twelve months, both in the shares of today; or why there is none. A loss has no ratio, and earnings in another currency are not converted.
 * @returns {{ value: number | null, reason: string | null, eps: number | null, periods: string[] }}
 */
export function priceToEarnings(db, { ticker, currency }, { asOf, price }) {
  const eps = epsOfTwelveMonths(db, ticker, asOf); const found = { value: null, eps: eps.value, periods: eps.periods };
  if (eps.value === null) return { ...found, reason: 'no_earnings' };
  if (eps.ordinary || eps.declared.some((declared) => declared !== null && declared !== currency)) return { ...found, reason: 'other_share_or_currency' };
  if (!(eps.value > 0)) return { ...found, reason: 'loss' };
  return price > 0 ? { ...found, value: price / eps.value, reason: null } : { ...found, reason: 'no_price' };
}

function validateCommon({ asOf, country, currency, ticker, limit, offset }) {
  if (!isValidCivilDate(asOf)) throw invalid('Invalid reference date (YYYY-MM-DD).');
  if (country !== null && (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country))) throw invalid('Invalid country (two-letter ISO code).');
  if (currency !== null && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) throw invalid('Invalid currency (three-letter ISO code).');
  if (ticker !== null && (typeof ticker !== 'string' || !/^[A-Z0-9.^_-]{1,24}$/.test(ticker))) throw invalid('Invalid symbol.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw invalid('Invalid limit (1 to 500).');
  if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) throw invalid('Invalid offset.');
}

/**
 * Calendrier : événements éligibles, filtrables, classés par date d'ex-dividende.
 * `timing` est calculé par rapport à `asOf` ; un événement sans ex-date reste `undated`.
 */
export function listDividendEvents(db, {
  asOf = new Date().toISOString().slice(0, 10), from = null, to = null, ticker = null, country = null,
  currency = null, timing = null, watchlistOnly = false, limit = 100, offset = 0,
} = {}) {
  validateCommon({ asOf, country, currency, ticker, limit, offset });
  for (const [name, value] of [['from', from], ['to', to]]) if (value !== null && !isValidCivilDate(value)) throw invalid(`Invalid ${name} date.`);
  if (from && to && from > to) throw invalid('Inverted date range.');
  if (timing !== null && !['upcoming', 'past', 'undated'].includes(timing)) throw invalid('Invalid timing filter (upcoming, past, undated).');
  registerSourcePolicy(db);
  const where = [];
  const params = [];
  if (ticker) { where.push('d.ticker = ?'); params.push(ticker); }
  if (country) { where.push('c.country = ?'); params.push(country); }
  // Même sens que l'onglet Rendements : devise de cotation de la société.
  if (currency) { where.push('c.currency = ?'); params.push(currency); }
  if (watchlistOnly) where.push('c.watchlist = 1');
  // Connaissance à la date de référence : un événement futur ou non daté n'apparaît que s'il était
  // connu (annonce, sinon date de stockage) au plus tard à as_of. Les événements passés restent un historique.
  where.push(`(d.ex_date IS NOT NULL AND d.ex_date <= ?) OR COALESCE(d.announce_date, substr(d.created, 1, 10)) <= ?`);
  params.push(asOf, asOf);
  if (from) { where.push('d.ex_date >= ?'); params.push(from); }
  if (to) { where.push('d.ex_date <= ?'); params.push(to); }
  if (timing === 'upcoming') { where.push('d.ex_date > ?'); params.push(asOf); }
  if (timing === 'past') { where.push('d.ex_date <= ?'); params.push(asOf); }
  if (timing === 'undated') where.push('d.ex_date IS NULL');
  const filter = where.length ? `AND ${where.map((w) => `(${w})`).join(' AND ')}` : '';
  const excluded = db.prepare(`SELECT COUNT(*) AS n FROM dividends d JOIN companies c ON c.ticker = d.ticker
    WHERE aegis_source_eligible(d.source) = 0 ${filter}`).get(...params).n;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM dividends d JOIN companies c ON c.ticker = d.ticker
    WHERE aegis_source_eligible(d.source) = 1 ${filter}`).get(...params).n;
  const rows = db.prepare(`
    SELECT d.*, c.name, c.country, c.currency AS listing_currency
    FROM dividends d JOIN companies c ON c.ticker = d.ticker
    WHERE aegis_source_eligible(d.source) = 1 ${filter}
    ORDER BY d.ex_date IS NULL, d.ex_date ${timing === 'upcoming' ? 'ASC' : 'DESC'}, d.ticker ASC, d.id ASC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  return {
    as_of: asOf,
    data: rows.map((r) => ({
      id: r.id,
      ticker: r.ticker,
      name: r.name,
      country: r.country,
      amount: Number.isFinite(r.amount) && r.amount > 0 ? r.amount : null,
      currency: r.currency || null,
      listing_currency: r.listing_currency || null,
      currency_differs_from_listing: Boolean(r.currency && r.listing_currency && r.currency !== r.listing_currency),
      label: r.label,
      announce_date: r.announce_date ?? null,
      ex_date: r.ex_date ?? null,
      // Le schéma ne stocke pas la date d'enregistrement (record date) : jamais devinée.
      record_date: null,
      pay_date: r.pay_date ?? null,
      status: r.status || 'unknown',
      timing: r.ex_date ? (r.ex_date > asOf ? 'upcoming' : 'past') : 'undated',
      known_at: r.announce_date ?? (r.created ? String(r.created).slice(0, 10) : null),
      known_at_basis: r.announce_date ? 'announce_date' : 'stored_at',
      source: r.source,
      stored_at: r.created,
      updated_at: r.updated,
    })),
    pagination: { limit, offset, total, has_more: offset + rows.length < total },
    coverage: { excluded_ineligible_sources: excluded, source_policy: 'exclude_marked_demo_unverified_or_blank_v1', record_date_available: false },
    warnings: [
      'Calendar limited to local companies and sources; not exhaustive market coverage.',
      'A past or estimated event guarantees no future payment.',
      'The record date is not stored: shown as missing data.',
      'At a past reference date, a future event is listed only if it was already announced (or stored) by then; amounts are those known today.',
    ],
  };
}

/**
 * Taux de distribution glissant = dividendes détachés sur 12 mois ÷ BPA de 12 mois (`yearlyEps`), en actions d'aujourd'hui.
 * Calculé seulement si le rendement l'est (mêmes versements, même devise de versement que la cotation) et si le BPA est dans cette devise :
 * TotalEnergies publie en dollars et verse des euros, les diviser l'un par l'autre ne voudrait rien dire.
 */
function sustainabilityFor(trailingSum, eps, yieldReason, currency) {
  const { declared } = eps;
  const other = declared.find((code) => code !== null && code !== currency);
  const base = {
    trailing_eps: eps.value, eps_basis: eps.basis, eps_periods: eps.periods, eps_published_through: eps.published_through ?? null, eps_currency: other ?? currency,
    earnings_cover: null, payout_ratio: null,
    // Le flux de trésorerie libre stocké est un total d'entreprise : sans nombre d'actions, aucune couverture par action.
    free_cash_flow_cover: null,
    currency_assumption: declared.includes(null) ? 'EPS assumed to be expressed in the quote currency (its source declares none).' : null,
  };
  if (yieldReason !== null || trailingSum === null) return { ...base, reason: 'The yield is not computed, so the payout is not either.' };
  if (eps.value === null) return { ...base, reason: eps.reason === 'missing_eps' ? 'The last published accounts give no earnings per share.' : 'No earnings per share published for the last twelve months.' };
  if (other) return { ...base, reason: `Earnings per share published in ${other}, dividends paid in ${currency}: not compared.` };
  if (eps.ordinary) return { ...base, reason: 'Earnings published for one ordinary share, price of an American certificate: not compared.' };
  if (!(eps.value > 0)) return { ...base, reason: 'Earnings per share negative or zero: a payout ratio would mean nothing.', flags: ['non_positive_earnings'] };
  const payout = trailingSum / eps.value;
  return { ...base, payout_ratio: payout, earnings_cover: 1 / payout, reason: null, flags: payout > 1 ? ['payout_above_earnings'] : [] };
}

/**
 * Rendement glissant 12 mois par société : Σ versements (ex-date dans ]asOf−365 j ; asOf]) ÷ dernier
 * cours éligible ≤ asOf (au plus 10 jours d'ancienneté), même devise. Chaque ligne explique son calcul
 * ou la raison de son absence (`yield_pct: null`).
 */
export function computeDividendYields(db, { asOf = new Date().toISOString().slice(0, 10), country = null, currency = null, ticker = null, watchlistOnly = false, limit = 100, offset = 0 } = {}) {
  validateCommon({ asOf, country, currency, ticker, limit, offset });
  registerSourcePolicy(db);
  const windowStart = shiftDate(asOf, -TRAILING_WINDOW_DAYS);
  const freqStart = shiftDate(asOf, -FREQUENCY_WINDOW_DAYS);
  const where = [];
  const params = [];
  if (country) { where.push('c.country = ?'); params.push(country); }
  if (ticker) { where.push('c.ticker = ?'); params.push(ticker); }
  if (watchlistOnly) where.push('c.watchlist = 1');
  const companies = db.prepare(`SELECT ticker, name, country, currency FROM companies c ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ticker`).all(...params);
  const dividendsStmt = db.prepare(`SELECT id, ticker, amount, currency, ex_date, label, source, status FROM dividends
    WHERE ticker = ? AND ex_date IS NOT NULL AND ex_date > ? AND ex_date <= ? AND aegis_source_eligible(source) = 1 AND amount > 0`);
  const firstStmt = db.prepare(`SELECT MIN(ex_date) AS first FROM dividends
    WHERE ticker = ? AND ex_date IS NOT NULL AND ex_date <= ? AND aegis_source_eligible(source) = 1 AND amount > 0`);
  const ineligibleStmt = db.prepare(`SELECT COUNT(*) AS n FROM dividends WHERE ticker = ? AND ex_date > ? AND ex_date <= ? AND aegis_source_eligible(source) = 0`);
  const quoteStmt = db.prepare(`SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily
    WHERE ticker = ? AND date <= ? AND aegis_source_eligible(source) = 1 AND close > 0 ORDER BY date DESC LIMIT 1`);
  let excludedIneligible = 0;
  const rows = [];
  for (const company of companies) {
    if (currency && company.currency !== currency) continue;
    excludedIneligible += ineligibleStmt.get(company.ticker, windowStart, asOf).n;
    const rawHistory = dividendsStmt.all(company.ticker, freqStart, asOf).filter((r) => isEligibleIntelligenceSource(r.source));
    // Annulés et estimés : affichés comme exclus, jamais additionnés à un rendement historique.
    const excludedStatusRows = rawHistory.filter((r) => !COUNTED_STATUSES.includes(r.status || 'unknown') && r.ex_date > windowStart)
      .map((r) => ({ id: r.id, ex_date: r.ex_date, amount: r.amount, currency: r.currency, status: r.status, source: r.source }));
    const history = rawHistory.filter((r) => COUNTED_STATUSES.includes(r.status || 'unknown'));
    if (history.length === 0 && excludedStatusRows.length === 0) continue; // Aucune distribution éligible : hors périmètre.
    const payments = consolidatePayments(history);
    const windowPayments = payments.filter((p) => p.ex_date > windowStart);
    const quote = quoteStmt.get(company.ticker, asOf) || null;
    const flags = [];
    let reason = null;
    if (windowPayments.length === 0) reason = 'no_payment_in_trailing_window';
    else if (windowPayments.some((p) => p.divergent)) reason = 'divergent_sources';
    else if (windowPayments.some((p) => p.currency !== company.currency)) reason = 'currency_mismatch';
    else if (!quote) reason = 'no_eligible_price';
    else if (daysBetween(quote.date, asOf) > PRICE_MAX_AGE_DAYS) reason = 'stale_price';
    const trailingSum = reason === null ? windowPayments.reduce((sum, p) => sum + p.amount, 0) : null;
    const yieldPct = reason === null ? (trailingSum / quote.close) * 100 : null;
    if (yieldPct !== null && !Number.isFinite(yieldPct)) reason = 'non_finite_yield';
    const frequency = observedFrequency(payments.map((p) => p.ex_date), asOf, firstStmt.get(company.ticker, asOf).first);
    if (windowPayments.length === 1) flags.push('single_payment_in_window');
    if (windowPayments.some((p) => p.source_count > 1 && !p.divergent)) flags.push('duplicate_sources_merged');
    if (excludedStatusRows.length) flags.push('cancelled_or_estimated_excluded');
    // Deux versements à ≥ 330 jours d'écart dans la fenêtre : probablement le même dividende annuel
    // compté deux fois parce que l'ex-date a avancé ; idem si la fenêtre dépasse la fréquence observée.
    const dates = windowPayments.map((p) => p.ex_date);
    const overlap = dates.length >= 2 && daysBetween(dates[0], dates.at(-1)) >= 330;
    const expected = EXPECTED_PER_YEAR[frequency.label];
    if (overlap || (expected && windowPayments.length > expected)) flags.push('window_may_double_count_check_dates');
    if (yieldPct !== null && yieldPct >= HIGH_YIELD_THRESHOLD_PCT) flags.push('high_yield_check_price_and_special_dividends');
    const priceAttested = quote ? hasVerifiedClose(quote) : false;
    if (quote && !priceAttested) flags.push('reference_price_not_attested');
    rows.push({
      ticker: company.ticker,
      name: company.name,
      country: company.country,
      listing_currency: company.currency,
      yield_pct: reason === null ? yieldPct : null,
      unavailable_reason: reason,
      calculation: {
        kind: 'trailing_12m_ex_date',
        window: { from_exclusive: windowStart, to_inclusive: asOf },
        trailing_sum: trailingSum,
        payments_in_window: windowPayments.map((p) => ({ ex_date: p.ex_date, amount: p.amount, currency: p.currency, divergent: p.divergent, sources: p.sources })),
        excluded_status_rows: excludedStatusRows,
        reference_price: quote ? { date: quote.date, close: quote.close, source: quote.source, age_days: daysBetween(quote.date, asOf), close_attested: priceAttested } : null,
        currency_assumption: 'Price assumed quoted in the company currency (companies.currency); no conversion applied.',
      },
      observed_frequency: frequency,
      flags,
      sustainability: sustainabilityFor(trailingSum, epsOfTwelveMonths(db, company.ticker, asOf), reason, company.currency),
    });
  }
  const ranked = rows.filter((r) => r.yield_pct !== null).sort((a, b) => b.yield_pct - a.yield_pct || a.ticker.localeCompare(b.ticker));
  const unranked = rows.filter((r) => r.yield_pct === null).sort((a, b) => a.ticker.localeCompare(b.ticker));
  const ordered = [...ranked, ...unranked];
  return {
    as_of: asOf,
    method: {
      definition: 'Trailing 12-month yield = sum of dividends whose ex-date falls in ]as_of − 365 d; as_of], divided by the last eligible price at as_of at the latest.',
      price_max_age_days: PRICE_MAX_AGE_DAYS,
      high_yield_threshold_pct: HIGH_YIELD_THRESHOLD_PCT,
      kind: 'trailing',
    },
    data: ordered.slice(offset, offset + limit),
    pagination: { limit, offset, total: ordered.length, has_more: offset + limit < ordered.length },
    coverage: { companies_with_dividends: rows.length, ranked: ranked.length, unavailable: unranked.length, excluded_ineligible_sources_in_window: excludedIneligible, source_policy: 'exclude_marked_demo_unverified_or_blank_v1', whole_market: false },
    warnings: [
      'A high yield is not a better investment: it may reflect a falling price, a special dividend or an unsustainable distribution.',
      'Historical (trailing) yield, not a forecast: future payments may be reduced or cancelled.',
      'Amounts as published by the source (possibly adjusted for stock splits depending on the provider); no currency conversion.',
      'Payout ratio computed only with 4 consecutive published quarters (EPS assumed in quote currency); free cash flow coverage not computed (share count unavailable).',
      'Window by ex-date: a dividend that has gone ex may not yet be paid. Cancelled or estimated payments are excluded from the calculation.',
      'Amounts as known today (possible corrections and provider adjustments); no point-in-time reconstruction.',
    ],
  };
}
