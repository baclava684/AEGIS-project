import { isValidCivilDate } from '../engine/marketQuotes.js';
import { createSecClient } from './secClient.js';
import { getCikForTicker } from './insider.js';
import { readHttpCacheEntry, touchHttpCacheEntry, writeHttpCacheEntry } from './httpCache.js';
import { recordProviderCall } from './providerMetrics.js';

/**
 * Extracteur SEC EDGAR XBRL CompanyFacts (100 % gratuit, officiel, sans clé API).
 * Endpoint : https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json
 * Exige SEC_CONTACT_EMAIL (fair access SEC : ≤ 10 req/s, User-Agent déclaré).
 *
 * Extrait uniquement des faits normalisés `us-gaap` / `ifrs-full` / `dei` :
 * aucune valeur n'est extrapolée ni annualisée à partir d'un trimestre isolé.
 */
const REVENUE_TAGS = [
  ['us-gaap', 'RevenueFromContractWithCustomerExcludingAssessedTax'],
  ['us-gaap', 'Revenues'],
  ['us-gaap', 'SalesRevenueNet'],
  ['us-gaap', 'RevenueFromContractWithCustomerIncludingAssessedTax'],
  ['ifrs-full', 'Revenue'],
];

const EPS_TAGS = [
  ['us-gaap', 'EarningsPerShareDiluted'],
  ['us-gaap', 'EarningsPerShareBasic'],
  ['ifrs-full', 'DilutedEarningsLossPerShare'],
  ['ifrs-full', 'BasicEarningsLossPerShare'],
];

const OCF_TAGS = [
  ['us-gaap', 'NetCashProvidedByUsedInOperatingActivities'],
  ['ifrs-full', 'CashFlowsFromUsedInOperatingActivities'],
];

const CAPEX_TAGS = [
  ['us-gaap', 'PaymentsToAcquirePropertyPlantAndEquipment'],
  ['ifrs-full', 'PurchaseOfPropertyPlantAndEquipment'],
];

const EBIT_TAGS = [
  ['us-gaap', 'OperatingIncomeLoss'],
  ['ifrs-full', 'ProfitLossFromOperatingActivities'],
];

const DEBT_LT_TAGS = [['us-gaap', 'LongTermDebtNoncurrent'], ['us-gaap', 'LongTermDebt']];
const DEBT_ST_TAGS = [['us-gaap', 'ShortTermBorrowings'], ['us-gaap', 'LongTermDebtCurrent']];
const CASH_TAGS = [
  ['us-gaap', 'CashAndCashEquivalentsAtCarryingValue'],
  ['us-gaap', 'CashCashEquivalentsAndShortTermInvestments'],
  ['ifrs-full', 'CashAndCashEquivalents'],
];

function validPeriodKey(item) {
  const fy = Number(item?.fy);
  const fp = String(item?.fp || '').toUpperCase();
  if (!Number.isInteger(fy) || fy < 1990 || fy > 2100) return null;
  if (!['Q1', 'Q2', 'Q3', 'Q4', 'FY'].includes(fp)) return null;
  return `${fy}-${fp}`;
}

function durationDays(item) {
  if (!isValidCivilDate(item?.start) || !isValidCivilDate(item?.end)) return null;
  return Math.round((Date.parse(`${item.end}T00:00:00Z`) - Date.parse(`${item.start}T00:00:00Z`)) / 86_400_000);
}

/**
 * Sélectionne les faits par période (`YYYY-Q1..Q3` ou `YYYY-FY`) en filtrant :
 * - les formulaires officiels (10-Q, 10-K, 20-F, 40-F, 6-K)
 * - l'unité explicite (`USD`, `EUR`, `USD/shares`, etc.)
 * - la cohérence de durée pour les flux (trimestre ≈ 60–120 j, annuel ≈ 330–400 j) afin
 *   d'éviter de mélanger un cumul 9 mois avec un trimestre isolé.
 */
function pickFactsByPeriod(factsRoot, tagList, { unitMatches, instant = false, allowedForms = ['10-K', '10-Q', '20-F', '40-F', '6-K'] } = {}) {
  const out = new Map();
  for (const [taxonomy, tag] of tagList) {
    const units = factsRoot?.[taxonomy]?.[tag]?.units;
    if (!units || typeof units !== 'object') continue;
    for (const [unitName, entries] of Object.entries(units)) {
      if (!unitMatches(unitName) || !Array.isArray(entries)) continue;
      for (const item of entries) {
        if (!item || typeof item.val !== 'number' || !Number.isFinite(item.val)) continue;
        if (!allowedForms.includes(String(item.form || '').toUpperCase())) continue;
        const filed = String(item.filed || '');
        if (!isValidCivilDate(filed)) continue;
        const period = validPeriodKey(item);
        if (!period) continue;
        if (!instant) {
          const days = durationDays(item);
          if (days === null) continue;
          const isFy = period.endsWith('-FY');
          if (isFy ? (days < 330 || days > 400) : (days < 60 || days > 120)) continue;
        }
        const key = `${period}|${unitName}`;
        const prev = out.get(period);
        // Priorité au premier tag canonique, puis au dépôt le plus récent (rectificatif / restatement).
        if (prev && prev.tagRank < tagList.findIndex(([tx, tg]) => tx === taxonomy && tg === tag)) continue;
        if (prev && prev.key === key && prev.filed >= filed) continue;
        out.set(period, {
          value: item.val,
          unit: unitName,
          filed,
          form: item.form,
          end: item.end || null,
          key,
          tag: `${taxonomy}:${tag}`,
          tagRank: tagList.findIndex(([tx, tg]) => tx === taxonomy && tg === tag),
        });
      }
    }
  }
  return out;
}

/**
 * Transforme une réponse `companyfacts` JSON en lignes compatibles avec la table `earnings`.
 * Limite aux `maxPeriods` périodes les plus récentes.
 */
export function parseSecCompanyFacts(payload, ticker, { maxPeriods = 16 } = {}) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error(`Réponse SEC companyfacts illisible pour ${ticker}.`); }
  }
  const facts = data?.facts;
  if (!facts || typeof facts !== 'object') {
    throw new Error(`Structure SEC companyfacts invalide pour ${ticker}.`);
  }
  const cleanTicker = String(ticker || '').toUpperCase();
  const isMonetary = (u) => /^[A-Z]{3}$/.test(u);
  const isPerShare = (u) => /^[A-Z]{3}\/shares$/i.test(u);

  const revenues = pickFactsByPeriod(facts, REVENUE_TAGS, { unitMatches: isMonetary });
  const eps = pickFactsByPeriod(facts, EPS_TAGS, { unitMatches: isPerShare });
  const ocf = pickFactsByPeriod(facts, OCF_TAGS, { unitMatches: isMonetary });
  const capex = pickFactsByPeriod(facts, CAPEX_TAGS, { unitMatches: isMonetary });
  const ebit = pickFactsByPeriod(facts, EBIT_TAGS, { unitMatches: isMonetary });
  const debtLt = pickFactsByPeriod(facts, DEBT_LT_TAGS, { unitMatches: isMonetary, instant: true });
  const debtSt = pickFactsByPeriod(facts, DEBT_ST_TAGS, { unitMatches: isMonetary, instant: true });
  const cash = pickFactsByPeriod(facts, CASH_TAGS, { unitMatches: isMonetary, instant: true });

  const periods = [...new Set([...revenues.keys(), ...eps.keys()])].sort((a, b) => b.localeCompare(a)).slice(0, maxPeriods);
  const rows = [];

  for (const period of periods) {
    const r = revenues.get(period) || null;
    const e = eps.get(period) || null;
    const o = ocf.get(period) || null;
    const c = capex.get(period) || null;
    const eb = ebit.get(period) || null;
    const currency = r?.unit || (e ? e.unit.split('/')[0].toUpperCase() : null);

    // Marge opérationnelle EBIT = résultat opérationnel / CA uniquement si même devise et CA > 0.
    let ebitMarginPct = null;
    if (eb && r && eb.unit === r.unit && r.value > 0) {
      const m = (eb.value / r.value) * 100;
      if (Number.isFinite(m) && Math.abs(m) <= 500) ebitMarginPct = Number(m.toFixed(2));
    }

    // FCF = flux opérationnel - capex uniquement si même devise et même période exacte.
    let fcf = null;
    if (o && c && o.unit === c.unit) {
      fcf = o.value - Math.abs(c.value);
    }

    // Dette nette uniquement si la trésorerie et au moins une composante dette sont présentes dans la même devise.
    let netDebt = null;
    const dLt = debtLt.get(period);
    const dSt = debtSt.get(period);
    const ca = cash.get(period);
    if (ca && (dLt || dSt)) {
      const sameUnit = (!dLt || dLt.unit === ca.unit) && (!dSt || dSt.unit === ca.unit);
      if (sameUnit) {
        netDebt = (dLt?.value || 0) + (dSt?.value || 0) - ca.value;
      }
    }

    const pubDate = r?.filed || e?.filed;
    if (!isValidCivilDate(pubDate)) continue;
    rows.push({
      id: `earn_sec_${cleanTicker}_${period}`,
      ticker: cleanTicker,
      period,
      date_publication: pubDate,
      revenue: r ? r.value : null,
      revenue_est: null,
      eps: e ? e.value : null,
      eps_est: null,
      guidance: currency ? `XBRL ${r?.form || e?.form || ''} (${currency})`.trim() : null,
      fcf: fcf !== null && Number.isFinite(fcf) ? fcf : null,
      net_debt: netDebt !== null && Number.isFinite(netDebt) ? netDebt : null,
      per: null,
      ebit_margin_pct: ebitMarginPct,
      source: 'sec_edgar:companyfacts',
    });
  }
  return rows;
}

/** Collecte les fondamentaux XBRL SEC pour un ticker US (cache ETag/304 + quota fair-access). */
export async function fetchSecCompanyFacts(ticker, { config, db = null, fetchImpl = fetch, maxPeriods = 16, ttlMs = 12 * 3_600_000, now = () => new Date() } = {}) {
  const client = createSecClient({
    contact: config.secContactEmail,
    fetchImpl,
    quotaDb: db,
    timeoutMs: Math.max(12_000, config.liveFetchTimeoutMs || 8_000),
    maxResponseBytes: 25_000_000, // companyfacts peut atteindre 10–15 Mo pour les grandes capitalisations.
  });
  const cik = await getCikForTicker(ticker, { client });
  if (!cik) throw new Error(`CIK SEC introuvable pour ${ticker}.`);
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
  const nowDate = now();
  const cached = db ? readHttpCacheEntry(db, 'sec_edgar', url, { now: nowDate }) : null;
  if (cached?.fresh) {
    touchHttpCacheEntry(db, cached.key, { ttlMs: 0, now: nowDate });
    return parseSecCompanyFacts(cached.body_text, ticker, { maxPeriods });
  }
  const reqHeaders = {};
  if (cached?.etag) reqHeaders['If-None-Match'] = cached.etag;
  if (cached?.last_modified) reqHeaders['If-Modified-Since'] = cached.last_modified;
  const startedAt = Date.now();
  try {
    const res = await client.fetchWithMeta(url, { headers: reqHeaders });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (res.status === 304 && cached) {
      touchHttpCacheEntry(db, cached.key, { ttlMs, now: nowDate });
      recordProviderCall(db, 'sec_edgar', { ok: true, status: 304, latencyMs, notModified: true, now: nowDate });
      return parseSecCompanyFacts(cached.body_text, ticker, { maxPeriods });
    }
    if (db && res.text != null) {
      writeHttpCacheEntry(db, 'sec_edgar', url, {
        etag: res.etag,
        lastModified: res.lastModified,
        status: res.status,
        contentType: res.contentType,
        bodyText: res.text,
        ttlMs,
        now: nowDate,
      });
    }
    recordProviderCall(db, 'sec_edgar', { ok: true, status: res.status, latencyMs, notModified: false, now: nowDate });
    return parseSecCompanyFacts(res.text, ticker, { maxPeriods });
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    recordProviderCall(db, 'sec_edgar', { ok: false, latencyMs, errorCode: err?.code || 'SEC_ERROR', now: nowDate });
    throw err;
  }
}
