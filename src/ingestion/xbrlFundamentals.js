/**
 * Fondamentaux annuels/trimestriels issus de dépôts XBRL officiels et gratuits (ADR-005).
 *
 * Deux sources, toutes deux publiques et sans clé :
 * 1. ESEF (émetteurs européens) via l'index de XBRL International `filings.xbrl.org`
 *    (API JSON:API + fichiers xBRL-JSON OIM) ;
 * 2. SEC `companyfacts` (émetteurs américains, taxonomie us-gaap) — exige un en-tête
 *    `User-Agent` contenant un contact réel fourni par l'exploitant (jamais inventé).
 *
 * Sortie : lignes au format de la table `earnings` (cf. `normalizeEarnings` dans `live.js`).
 *
 * Règles de conformité et d'honnêteté des données :
 * - valeurs reprises telles que déposées, dans la devise du dépôt, sans conversion ni
 *   remise à l'échelle (les valeurs XBRL sont déjà absolues ; `decimals` ne sert qu'à juger
 *   la cohérence de doublons, jamais à multiplier) ;
 * - concept absent, ambigu ou incohérent => `null` (jamais `0`, jamais d'estimation) ;
 * - seuls les totaux consolidés « de face » sont retenus : un fait portant une dimension
 *   (axe de segment, composante de capitaux propres…) est ignoré ; seuls les concepts de la
 *   taxonomie normalisée (`ifrs-full`, `us-gaap`) sont lus, jamais les extensions émetteur ;
 * - la date `date_publication` est la date point-in-time à laquelle la donnée est devenue
 *   publique (dépôt), jamais la date de clôture de l'exercice.
 *
 * La table `earnings` n'a pas de colonne devise : la devise ISO 4217 du dépôt est portée par
 * `source`, au format `live:<esef|sec>:<DEVISE>:<identifiant du dépôt>`
 * (ex. `live:esef:USD:529900S21EQ1BO4ESM68-2025-12-31-ESEF-FR-0`). Un consommateur qui
 * compare des montants entre sociétés doit lire cette devise ; aucune conversion n'est faite ici.
 *
 * Les parseurs sont purs et testés sur fixtures ; les récupérateurs reçoivent `fetchText`
 * par injection (même contrat que `fetchText` de `live.js`).
 */
import { isValidCivilDate } from '../engine/marketQuotes.js';

export const ESEF_BASE_URL = 'https://filings.xbrl.org';
export const SEC_COMPANYFACTS_BASE_URL = 'https://data.sec.gov/api/xbrl/companyfacts';
/** Les fichiers xBRL-JSON ESEF dépassent couramment 20 Mo (TotalEnergies FY2025 : ~21,6 Mo). */
export const DEFAULT_MAX_BYTES = 60 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_DELAY_MS = 1_000;
const APP_USER_AGENT = 'AEGIS/1.0';

/** Dimensions « techniques » d'un fait xBRL-JSON ; toute autre clé est une dimension métier. */
const CORE_DIMENSIONS = new Set(['concept', 'entity', 'period', 'unit', 'language']);

/**
 * Correspondance IFRS (ESEF). Pour chaque grandeur, le premier concept présent l'emporte.
 * Les dépenses d'investissement sont déposées en valeur positive (sortie de trésorerie).
 */
export const ESEF_CONCEPTS = Object.freeze({
  revenue: ['ifrs-full:Revenue', 'ifrs-full:RevenueFromContractsWithCustomers'],
  eps: ['ifrs-full:BasicEarningsLossPerShare'],
  operatingProfit: ['ifrs-full:ProfitLossFromOperatingActivities'],
  operatingCashFlow: ['ifrs-full:CashFlowsFromUsedInOperatingActivities'],
  capexPpe: ['ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
  capexIntangibles: ['ifrs-full:PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities'],
  capexCombined: ['ifrs-full:PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets'],
  borrowingsTotal: ['ifrs-full:Borrowings'],
  borrowingsCurrent: ['ifrs-full:CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings'],
  borrowingsNoncurrent: ['ifrs-full:NoncurrentPortionOfNoncurrentBorrowings'],
  cash: ['ifrs-full:CashAndCashEquivalents'],
});

/** Read only to check the earnings per share that a company declares. */
export const REPORT_CHECKS = Object.freeze({
  ownersProfit: ['ifrs-full:ProfitLossAttributableToOwnersOfParent'],
  averageShares: ['ifrs-full:WeightedAverageShares'],
});

/** Correspondance us-gaap (SEC companyfacts). */
export const SEC_CONCEPTS = Object.freeze({
  revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax'],
  eps: ['EarningsPerShareBasic'],
  operatingProfit: ['OperatingIncomeLoss'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment'],
});

// ---------------------------------------------------------------------------
// Outils communs
// ---------------------------------------------------------------------------

function finiteNumber(v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function datePart(value) {
  const s = String(value ?? '').trim().slice(0, 10);
  return isValidCivilDate(s) ? s : null;
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetweenInclusive(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Exercice annuel : 52/53 semaines ou année civile (364 à 371 jours), avec marge. */
function isAnnualSpan(days) {
  return days >= 350 && days <= 380;
}

/** Trimestre isolé (≈ 13 semaines) ; exclut les cumuls semestriels/9 mois. */
function isQuarterSpan(days) {
  return days >= 80 && days <= 100;
}

function round(value, digits) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function parseJsonPayload(payload, label) {
  if (typeof payload !== 'string') return payload;
  try {
    return JSON.parse(payload);
  } catch {
    throw new Error(`${label}: invalid JSON`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Récupération HTTP par défaut, avec plafond de taille lu en flux (le fichier n'est jamais
 * chargé au-delà de `maxBytes`). Même contrat d'erreurs que `fetchText` de `live.js` :
 * messages génériques, sans URL ni contenu fournisseur.
 */
export async function fetchTextCapped(url, options = {}) {
  return (await fetchBytesCapped(url, options)).toString('utf8');
}

/** The same, for a file that is not text. @returns {Promise<Buffer>} */
export async function fetchBytesCapped(url, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': APP_USER_AGENT, Accept: '*/*', ...headers },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from the source`);
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`Response too large (> ${maxBytes} bytes)`);
    if (!res.body || typeof res.body.getReader !== 'function') {
      const whole = typeof res.arrayBuffer === 'function' ? Buffer.from(await res.arrayBuffer()) : Buffer.from(await res.text(), 'utf8');
      if (whole.length > maxBytes) throw new Error(`Response too large (> ${maxBytes} bytes)`);
      return whole;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        throw new Error(`Response too large (> ${maxBytes} bytes)`);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`Source timeout after ${timeoutMs} ms`);
    if (/^HTTP \d{3} from the source$/.test(err?.message || '') || /^Response too large/.test(err?.message || '')) throw err;
    throw new Error('Source connection or response unavailable.');
  } finally {
    clearTimeout(timer);
  }
}

/** Appelle le `fetchText` injecté puis revérifie la taille (cas d'un `fetchText` sans plafond). */
async function guardedFetch(fetchText, url, { fetchImpl, timeoutMs, headers, maxBytes }) {
  const text = await fetchText(url, { fetchImpl, timeoutMs, headers, maxBytes });
  if (typeof text !== 'string') throw new Error('Unreadable source response');
  if (text.length > maxBytes) throw new Error(`Response too large (> ${maxBytes} bytes)`);
  return text;
}

// ---------------------------------------------------------------------------
// ESEF — index filings.xbrl.org
// ---------------------------------------------------------------------------

/**
 * Index JSON:API de filings.xbrl.org -> dépôts normalisés.
 * Les entrées sans date de clôture valide ou sans chemin xBRL-JSON relatif sont écartées.
 */
export function parseEsefIndex(payload) {
  const doc = parseJsonPayload(payload, 'ESEF index');
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.data)) throw new Error('ESEF index: JSON:API `data` array expected');
  const out = [];
  for (const item of doc.data) {
    const a = item?.attributes;
    if (!a || typeof a !== 'object') continue;
    const periodEnd = datePart(a.period_end);
    const jsonUrl = typeof a.json_url === 'string' ? a.json_url : '';
    // Chemin relatif au site uniquement : jamais d'URL absolue ni de remontée de répertoire.
    if (!periodEnd || !/^\/(?!\/)[^?#\s]*\.json$/.test(jsonUrl) || jsonUrl.includes('..')) continue;
    out.push({
      id: item.id != null ? String(item.id) : null,
      fxoId: a.fxo_id ? String(a.fxo_id) : null,
      periodEnd,
      country: a.country ? String(a.country) : null,
      dateAdded: a.date_added ? String(a.date_added) : null,
      published: a.published ? String(a.published) : null,
      jsonUrl,
      errorCount: finiteNumber(a.error_count),
      warningCount: finiteNumber(a.warning_count),
    });
  }
  return out;
}

/** Date publique d'un dépôt : `published` (date de diffusion OAM) sinon `date_added` (indexation, toujours postérieure). */
export function esefPublicDate(filing) {
  return datePart(filing?.published) || datePart(filing?.dateAdded);
}

/**
 * Un dépôt par date de clôture, de façon déterministe.
 *
 * Plusieurs dépôts existent souvent pour un même exercice (versions linguistiques FR/GB,
 * redépôts). Choix documenté :
 * - **dépôt lu** : `error_count === 0` en priorité (puis erreurs inconnues, puis erreurs > 0),
 *   puis `date_added` la plus récente (dernière version corrigée), puis `fxo_id` pour départager ;
 * - **date de publication** : la PLUS ANCIENNE date publique parmi les doublons. Les versions
 *   linguistiques portent les mêmes états financiers ; l'information était donc publique dès
 *   le premier dépôt. Prendre la date du dépôt lu (souvent une indexation tardive, ex.
 *   TotalEnergies FY2025 : version GB indexée le 2026-04-07 alors que la version FR était
 *   diffusée le 2026-03-27) retarderait artificiellement la donnée.
 *   Limite assumée : si un redépôt corrige des montants, ces montants corrigés sont datés au
 *   premier dépôt (léger biais d'anticipation). Les résultats annuels étant publiés par
 *   communiqué plusieurs semaines avant le rapport ESEF, la date ESEF reste conservatrice.
 *
 * Retour trié par clôture décroissante : `{ ...dépôt lu, publishedDate, duplicates }`.
 */
export function selectEsefFilings(filings) {
  if (!Array.isArray(filings)) return [];
  const groups = new Map();
  for (const f of filings) {
    if (!f?.periodEnd) continue;
    if (!groups.has(f.periodEnd)) groups.set(f.periodEnd, []);
    groups.get(f.periodEnd).push(f);
  }
  const errRank = (f) => (f.errorCount === 0 ? 0 : f.errorCount == null ? 1 : 2);
  const out = [];
  for (const [periodEnd, group] of groups) {
    const sorted = [...group].sort((a, b) => errRank(a) - errRank(b)
      || String(b.dateAdded || '').localeCompare(String(a.dateAdded || ''))
      || String(a.fxoId || '').localeCompare(String(b.fxoId || '')));
    const dates = group.map(esefPublicDate).filter(Boolean).sort();
    if (!dates.length) continue; // aucune date publique : la ligne serait non datable
    out.push({ ...sorted[0], periodEnd, publishedDate: dates[0], duplicates: group.length });
  }
  return out.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
}

// ---------------------------------------------------------------------------
// ESEF — faits xBRL-JSON
// ---------------------------------------------------------------------------

/**
 * Période xBRL-JSON -> bornes calendaires inclusives.
 * Forme canonique : `2025-01-01T00:00:00/2026-01-01T00:00:00` (fin exclusive à minuit), soit
 * l'exercice du 2025-01-01 au 2025-12-31 ; instant `2026-01-01T00:00:00` = clôture du 2025-12-31.
 * Une date sans heure suit la sémantique XBRL 2.1 (fin de journée, donc inclusive).
 */
export function parseXbrlJsonPeriod(period) {
  const parts = String(period || '').split('/');
  if (parts.length > 2) return null;
  const endOf = (s) => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?$/.exec(s.trim());
    if (!m || !isValidCivilDate(m[1])) return null;
    // Minuit pile = fin exclusive => jour précédent ; date seule ou `T24:00:00` = fin de ce jour.
    if (m[2] === '00' && m[3] === '00' && m[4] === '00') return addDays(m[1], -1);
    return m[1];
  };
  const startOf = (s) => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2})?$/.exec(s.trim());
    return m && isValidCivilDate(m[1]) ? m[1] : null;
  };
  if (parts.length === 1) {
    const end = endOf(parts[0]);
    return end ? { type: 'instant', end } : null;
  }
  const start = startOf(parts[0]);
  const end = endOf(parts[1]);
  if (!start || !end || end < start) return null;
  return { type: 'duration', start, end, days: daysBetweenInclusive(start, end) };
}

function decimalsRank(d) {
  if (d === 'INF') return Infinity;
  const n = finiteNumber(d);
  return n === null ? -Infinity : n;
}

/** Deux valeurs sont cohérentes si elles coïncident à la précision la plus faible déclarée. */
function consistent(a, b) {
  if (a.value === b.value) return true;
  const d = Math.min(decimalsRank(a.decimals), decimalsRank(b.decimals));
  if (!Number.isFinite(d)) return false;
  const tol = 0.5 * 10 ** (-d);
  return Math.abs(a.value - b.value) <= tol + 1e-9 * Math.max(1, Math.abs(a.value));
}

/** Doublons d'un même fait : on garde le plus précis s'ils sont cohérents, sinon `null` (incohérence). */
function reconcile(candidates) {
  if (!candidates.length) return null;
  const sorted = [...candidates].sort((a, b) => decimalsRank(b.decimals) - decimalsRank(a.decimals));
  const best = sorted[0];
  return sorted.every((c) => consistent(best, c)) ? best.value : null;
}

function entityId(entity) {
  const s = String(entity || '');
  const i = s.lastIndexOf(':');
  return i >= 0 ? s.slice(i + 1) : s;
}

/** A share does not earn twice its price in a year; a company in trouble can lose many times what is left of it. */
const MOST_EARNED = 2; const MOST_LOST = 20;

/**
 * The earnings per share that a report declares, or null when they cannot be right. Some companies tag them a hundred to a thousand times too large: 1,72 with a scale of 3 gives
 * 1,720 euros, 0,818 read as an English number gives 818. Three questions: is it given "to the nearest thousand"; does it agree with the profit of the owners over the average
 * number of shares, when the report gives both; is it possible beside the price of the share. The price is asked in every case: a number of shares can have the same fault.
 */
function plausibleEps(declared, eps, { profit, shares, closeBefore }) {
  if (eps === null || declared.some(({ decimals }) => decimalsRank(decimals) < 0 && Number.isFinite(decimalsRank(decimals)))) return null;
  if (profit !== null && shares > 0 && Math.abs(eps - profit / shares) > Math.max(0.02, Math.abs(profit / shares) * 0.25)) return null;
  return closeBefore > 0 && Math.abs(eps) > (eps > 0 ? MOST_EARNED : MOST_LOST) * closeBefore ? null : eps;
}

/**
 * Faits xBRL-JSON (ESEF) -> ligne `earnings` pour l'exercice clos à `periodEnd`, ou `null`.
 *
 * - Durée : exercice annuel se terminant exactement à `periodEnd` ; instant : `periodEnd`.
 * - Devise : celle qui porte le plus de faits retenus (chiffre d'affaires, BPA, flux…) ;
 *   les faits dans une autre devise (ex. dividende par action en EUR chez TotalEnergies qui
 *   publie en USD) sont ignorés, jamais convertis.
 * - FCF = flux de trésorerie opérationnel − acquisitions d'immobilisations corporelles
 *   − incorporelles (ou concept combiné IFRS si les deux sont absents). `null` si le flux
 *   opérationnel manque, si AUCUN concept d'investissement IFRS n'est présent (un FCF égal au
 *   flux opérationnel serait trompeur) ou si une dépense d'investissement est négative
 *   (signe ambigu).
 * - Dette nette = dette financière brute − trésorerie et équivalents, à la clôture, avec
 *   dette brute = `Borrowings` si taggé, sinon `CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings`
 *   + `NoncurrentPortionOfNoncurrentBorrowings` (disjoints par définition). `LongtermBorrowings`
 *   n'est PAS utilisé : selon les émetteurs il inclut ou non la part à moins d'un an, d'où un
 *   risque de double comptage. Cette dette nette « taxonomique » exclut les dettes locatives,
 *   dérivés et placements non inclus dans ces lignes et peut différer de la dette nette
 *   publiée par l'émetteur ; `null` dès qu'un terme manque.
 * - Marge opérationnelle (%) = résultat opérationnel / chiffre d'affaires × 100 (2 décimales),
 *   seulement si les deux sont présents et le chiffre d'affaires > 0.
 */
export function extractEsefFundamentals(xbrlJson, { ticker, periodEnd, publishedDate, lei = null, filingId = null, closeBefore = null } = {}) {
  const doc = parseJsonPayload(xbrlJson, 'ESEF xBRL-JSON');
  if (!doc || typeof doc !== 'object' || !doc.facts || typeof doc.facts !== 'object') throw new Error('ESEF xBRL-JSON: `facts` object expected');
  const tick = String(ticker || '').trim().toUpperCase();
  const end = datePart(periodEnd);
  const pubDate = datePart(publishedDate);
  if (!tick || !end || !pubDate) return null;
  if (pubDate < end) return null; // une publication antérieure à la clôture est incohérente

  const wanted = new Set([...Object.values(ESEF_CONCEPTS), ...Object.values(REPORT_CHECKS)].flat());
  const byConcept = new Map(); // concept -> [{ value, decimals, currency, kind }]
  for (const fact of Object.values(doc.facts)) {
    const dims = fact?.dimensions;
    if (!dims || !wanted.has(dims.concept)) continue;
    if (Object.keys(dims).some((k) => !CORE_DIMENSIONS.has(k))) continue; // fait dimensionnel : pas un total consolidé
    if (lei && entityId(dims.entity) !== lei) continue;
    const value = finiteNumber(fact.value);
    if (value === null) continue;
    const unit = String(dims.unit || '');
    let currency = null;
    let kind = null;
    let m;
    if ((m = /^iso4217:([A-Z]{3})$/.exec(unit))) { currency = m[1]; kind = 'monetary'; }
    else if ((m = /^iso4217:([A-Z]{3})\/xbrli:shares$/.exec(unit))) { currency = m[1]; kind = 'perShare'; }
    else if (unit === 'xbrli:shares') kind = 'shares';
    else continue;
    const p = parseXbrlJsonPeriod(dims.period);
    if (!p || p.end !== end) continue;
    if (p.type === 'duration' && !isAnnualSpan(p.days)) continue;
    const isInstantConcept = [...ESEF_CONCEPTS.borrowingsTotal, ...ESEF_CONCEPTS.borrowingsCurrent,
      ...ESEF_CONCEPTS.borrowingsNoncurrent, ...ESEF_CONCEPTS.cash].includes(dims.concept);
    if ((p.type === 'instant') !== isInstantConcept) continue;
    if (!byConcept.has(dims.concept)) byConcept.set(dims.concept, []);
    byConcept.get(dims.concept).push({ value, decimals: fact.decimals ?? null, currency, kind });
  }

  // Devise de présentation : la plus représentée parmi les faits retenus (départage alphabétique).
  const counts = new Map();
  for (const list of byConcept.values()) for (const f of list) if (f.currency) counts.set(f.currency, (counts.get(f.currency) || 0) + 1);
  if (!counts.size) return null;
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];

  const pick = (concepts, kind = 'monetary') => {
    for (const c of concepts) {
      const list = (byConcept.get(c) || []).filter((f) => (f.currency === currency || f.kind === 'shares') && f.kind === kind);
      if (list.length) return reconcile(list); // premier concept présent : un doublon incohérent donne null, sans repli
    }
    return null;
  };

  const revenue = pick(ESEF_CONCEPTS.revenue);
  const eps = plausibleEps((byConcept.get(ESEF_CONCEPTS.eps[0]) || []).filter((f) => f.currency === currency), pick(ESEF_CONCEPTS.eps, 'perShare') ?? pick(ESEF_CONCEPTS.eps), { profit: pick(REPORT_CHECKS.ownersProfit), shares: pick(REPORT_CHECKS.averageShares, 'shares'), closeBefore });
  const opProfit = pick(ESEF_CONCEPTS.operatingProfit);
  const ocf = pick(ESEF_CONCEPTS.operatingCashFlow);
  const capexPpe = pick(ESEF_CONCEPTS.capexPpe);
  const capexIntangibles = pick(ESEF_CONCEPTS.capexIntangibles);
  const capexCombined = pick(ESEF_CONCEPTS.capexCombined);

  let fcf = null;
  const capexParts = capexPpe !== null || capexIntangibles !== null
    ? [capexPpe, capexIntangibles].filter((v) => v !== null)
    : capexCombined !== null ? [capexCombined] : [];
  if (ocf !== null && capexParts.length && capexParts.every((v) => v >= 0)) {
    fcf = capexParts.reduce((acc, v) => acc - v, ocf);
  }

  let netDebt = null;
  const cash = pick(ESEF_CONCEPTS.cash);
  const total = pick(ESEF_CONCEPTS.borrowingsTotal);
  const current = pick(ESEF_CONCEPTS.borrowingsCurrent);
  const noncurrent = pick(ESEF_CONCEPTS.borrowingsNoncurrent);
  const gross = total !== null ? total : current !== null && noncurrent !== null ? current + noncurrent : null;
  if (gross !== null && cash !== null) netDebt = gross - cash;

  const ebitMargin = revenue !== null && revenue > 0 && opProfit !== null ? round((opProfit / revenue) * 100, 2) : null;

  if ([revenue, eps, fcf, netDebt, ebitMargin].every((v) => v === null)) return null;
  const period = `FY${end.slice(0, 4)}`;
  return {
    id: `earn_${tick}_${period}`,
    ticker: tick,
    period,
    date_publication: pubDate,
    revenue,
    revenue_est: null,
    eps,
    eps_est: null,
    guidance: null,
    fcf,
    net_debt: netDebt,
    per: null,
    ebit_margin_pct: ebitMargin,
    source: `live:esef:${currency}${filingId ? `:${filingId}` : ''}`,
  };
}

/**
 * Récupère les `maxFilings` derniers exercices ESEF d'un émetteur (LEI) et renvoie les lignes
 * `earnings`. Requêtes séquentielles espacées de `delayMs` ; chaque fichier est plafonné à
 * `maxBytes`. Un dépôt illisible est journalisé et ignoré ; si aucun ne l'est, l'erreur remonte.
 */
export async function fetchEsefFundamentals({
  lei, ticker, fetchText = fetchTextCapped, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS,
  maxFilings = 5, baseUrl = ESEF_BASE_URL, maxBytes = DEFAULT_MAX_BYTES, delayMs = DEFAULT_DELAY_MS,
  logger = null, wait = sleep,
} = {}) {
  const id = String(lei || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{18}[0-9]{2}$/.test(id)) throw new Error('Invalid LEI for the ESEF source');
  if (!String(ticker || '').trim()) throw new Error('Ticker missing for the ESEF source');
  const base = new URL(baseUrl);
  const filter = JSON.stringify([{ name: 'entity.identifier', op: 'eq', val: id }]);
  const indexUrl = `${base.origin}/api/filings?filter=${encodeURIComponent(filter)}&page%5Bsize%5D=20&sort=-period_end`;
  const opts = { fetchImpl, timeoutMs, maxBytes };
  const index = parseEsefIndex(await guardedFetch(fetchText, indexUrl, { ...opts, headers: { Accept: 'application/vnd.api+json, application/json' } }));
  const selected = selectEsefFilings(index).slice(0, Math.max(0, maxFilings));
  const rows = [];
  let failures = 0;
  for (const filing of selected) {
    await wait(delayMs);
    const url = new URL(filing.jsonUrl, base);
    if (url.origin !== base.origin) { failures += 1; continue; }
    try {
      const text = await guardedFetch(fetchText, url.toString(), { ...opts, headers: { Accept: 'application/json' } });
      const row = extractEsefFundamentals(text, {
        ticker, periodEnd: filing.periodEnd, publishedDate: filing.publishedDate, lei: id, filingId: filing.fxoId,
      });
      if (row) rows.push(row);
    } catch (err) {
      failures += 1;
      logger?.warn?.('ESEF filing ignored', { job: 'ingest_earnings', context: { lei: id, periodEnd: filing.periodEnd, error: err?.message || String(err) } });
    }
  }
  if (selected.length && failures === selected.length) throw new Error('No readable ESEF filing for this issuer');
  return rows;
}

// ---------------------------------------------------------------------------
// SEC companyfacts (us-gaap)
// ---------------------------------------------------------------------------

const SEC_ANNUAL_FORMS = new Set(['10-K', '10-K/A']);
const SEC_QUARTER_FORMS = new Set(['10-Q', '10-Q/A']);

/**
 * `companyfacts` SEC -> lignes `earnings` (10-K => `FY<fy>`, 10-Q => `Q<n>-<fy>`).
 *
 * - Les champs `fy`/`fp` d'une entrée décrivent le DÉPÔT, pas la période du fait (les
 *   comparatifs N-1 d'un 10-K portent le `fy` du dépôt). On ne retient donc que les faits dont
 *   la fin coïncide avec la clôture du dépôt (fin la plus tardive parmi ses faits), et la durée
 *   doit être annuelle (10-K) ou un trimestre isolé d'environ 90 jours (10-Q) : les cumuls
 *   semestriels / 9 mois sont ignorés, de même que tout T4 « déduit » (FY − 9M), jamais calculé.
 * - Point-in-time : `date_publication` = date `filed`. Pour un même concept et une même
 *   période, la valeur retenue est la plus récente (amendement 10-K/A, 10-Q/A) ; sa date est
 *   le PREMIER dépôt où cette valeur exacte est apparue. Un amendement qui ne change pas la
 *   valeur ne retarde donc rien ; un amendement qui la corrige date la ligne à l'amendement.
 *   La ligne prend la date la plus tardive parmi ses champs (elle n'est complète qu'alors).
 * - Devise : celle du chiffre d'affaires si présent (USD le plus souvent), sinon la plus
 *   représentée ; jamais de conversion. `net_debt` reste `null` (pas de définition us-gaap
 *   unique et sûre).
 */
export function extractSecFundamentals(companyfacts, { ticker } = {}) {
  const doc = parseJsonPayload(companyfacts, 'SEC companyfacts');
  const gaap = doc?.facts?.['us-gaap'];
  if (!gaap || typeof gaap !== 'object') throw new Error('SEC companyfacts: `facts.us-gaap` section expected');
  const tick = String(ticker || '').trim().toUpperCase();
  if (!tick) return [];

  // 1) Entrées normalisées par concept.
  const entries = [];
  const conceptList = Object.values(SEC_CONCEPTS).flat();
  for (const concept of conceptList) {
    const units = gaap[concept]?.units;
    if (!units || typeof units !== 'object') continue;
    for (const [unit, list] of Object.entries(units)) {
      let m;
      let currency;
      let kind;
      if ((m = /^([A-Z]{3})$/.exec(unit))) { currency = m[1]; kind = 'monetary'; }
      else if ((m = /^([A-Z]{3})\/shares$/.exec(unit))) { currency = m[1]; kind = 'perShare'; }
      else continue;
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        const val = finiteNumber(e?.val);
        const endDate = datePart(e?.end);
        const startDate = e?.start ? datePart(e.start) : null;
        const filed = datePart(e?.filed);
        const form = String(e?.form || '');
        const fy = finiteNumber(e?.fy);
        if (val === null || !endDate || !startDate || !filed || !e?.accn || fy === null) continue;
        if (!SEC_ANNUAL_FORMS.has(form) && !SEC_QUARTER_FORMS.has(form)) continue;
        if (filed < endDate) continue;
        entries.push({ concept, currency, kind, val, start: startDate, end: endDate, filed, accn: String(e.accn), form, fy, fp: String(e?.fp || '') });
      }
    }
  }

  // 2) Clôture de chaque dépôt = fin la plus tardive parmi ses faits.
  const filingEnd = new Map();
  for (const e of entries) if (!filingEnd.has(e.accn) || e.end > filingEnd.get(e.accn)) filingEnd.set(e.accn, e.end);

  // 3) Faits de la période courante du dépôt, durée cohérente avec le formulaire.
  const current = [];
  for (const e of entries) {
    if (e.end !== filingEnd.get(e.accn)) continue;
    const days = daysBetweenInclusive(e.start, e.end);
    let period = null;
    if (SEC_ANNUAL_FORMS.has(e.form) && e.fp === 'FY' && isAnnualSpan(days)) period = `FY${e.fy}`;
    else if (SEC_QUARTER_FORMS.has(e.form) && /^Q[1-3]$/.test(e.fp) && isQuarterSpan(days)) period = `${e.fp}-${e.fy}`;
    if (!period) continue;
    current.push({ ...e, period });
  }

  // 4) Par période : devise, puis valeur finale et date de première apparition par concept.
  const byPeriod = new Map();
  for (const e of current) {
    if (!byPeriod.has(e.period)) byPeriod.set(e.period, []);
    byPeriod.get(e.period).push(e);
  }
  const rows = [];
  for (const [period, list] of byPeriod) {
    const revCurrencies = list.filter((e) => SEC_CONCEPTS.revenue.includes(e.concept)).map((e) => e.currency);
    const tally = new Map();
    for (const c of revCurrencies.length ? revCurrencies : list.map((e) => e.currency)) tally.set(c, (tally.get(c) || 0) + 1);
    const currency = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];

    const resolve = (concept, kind) => {
      const facts = list.filter((e) => e.concept === concept && e.currency === currency && e.kind === kind)
        .sort((a, b) => a.filed.localeCompare(b.filed) || a.accn.localeCompare(b.accn));
      if (!facts.length) return null;
      const last = facts[facts.length - 1];
      const firstWithValue = facts.find((e) => e.val === last.val);
      return { value: last.val, date: firstWithValue.filed, accn: firstWithValue.accn };
    };
    const first = (concepts, kind = 'monetary') => {
      for (const c of concepts) {
        const r = resolve(c, kind);
        if (r) return r;
      }
      return null;
    };

    const revenue = first(SEC_CONCEPTS.revenue);
    const eps = first(SEC_CONCEPTS.eps, 'perShare');
    const op = first(SEC_CONCEPTS.operatingProfit);
    const ocf = first(SEC_CONCEPTS.operatingCashFlow);
    const capex = first(SEC_CONCEPTS.capex);
    const fcf = ocf && capex && capex.value >= 0 ? { value: ocf.value - capex.value, date: [ocf.date, capex.date].sort().pop(), accn: ocf.accn } : null;
    const margin = revenue && op && revenue.value > 0
      ? { value: round((op.value / revenue.value) * 100, 2), date: [revenue.date, op.date].sort().pop(), accn: revenue.accn }
      : null;
    const used = [revenue, eps, fcf, margin].filter(Boolean);
    if (!used.length) continue;
    const datePublication = used.map((u) => u.date).sort().pop();
    const accn = (revenue || eps || fcf || margin).accn;
    rows.push({
      id: `earn_${tick}_${period}`,
      ticker: tick,
      period,
      date_publication: datePublication,
      revenue: revenue ? revenue.value : null,
      revenue_est: null,
      eps: eps ? eps.value : null,
      eps_est: null,
      guidance: null,
      fcf: fcf ? fcf.value : null,
      net_debt: null,
      per: null,
      ebit_margin_pct: margin ? margin.value : null,
      source: `live:sec:${currency}:${accn}`,
    });
  }
  return rows.sort((a, b) => b.date_publication.localeCompare(a.date_publication) || a.period.localeCompare(b.period));
}

/** Contact SEC : adresse électronique fournie par l'exploitant (politique d'accès SEC). */
function validSecContact(contact) {
  const c = String(contact ?? '').trim();
  if (!c) throw new Error('missing SEC contact');
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(c) && !/<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>/.test(c)) {
    throw new Error('invalid SEC contact (email address expected)');
  }
  return c;
}

/** Récupère `companyfacts` pour un CIK (≤ 10 chiffres) et renvoie les lignes `earnings`. */
export async function fetchSecFundamentals({
  cik, ticker, contact, fetchText = fetchTextCapped, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS,
  baseUrl = SEC_COMPANYFACTS_BASE_URL, maxBytes = DEFAULT_MAX_BYTES,
} = {}) {
  const who = validSecContact(contact);
  const digits = String(cik ?? '').trim().replace(/^CIK/i, '');
  if (!/^\d{1,10}$/.test(digits)) throw new Error('Invalid SEC CIK');
  if (!String(ticker || '').trim()) throw new Error('Ticker missing for the SEC source');
  const url = `${String(baseUrl).replace(/\/+$/, '')}/CIK${digits.padStart(10, '0')}.json`;
  const text = await guardedFetch(fetchText, url, {
    fetchImpl, timeoutMs, maxBytes, headers: { 'User-Agent': `${APP_USER_AGENT} ${who}`, Accept: 'application/json' },
  });
  return extractSecFundamentals(text, { ticker });
}
