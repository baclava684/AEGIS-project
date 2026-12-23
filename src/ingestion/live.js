import { fetchHatvpCatalog } from './political.js';
import { fetchEcbMacroSeries } from './macroEcb.js';
import { fetchUsTreasuryYields } from './macroUsTreasury.js';
import { fetchFredMacroSeries } from './macroFred.js';
import { fetchEurostatMacroSeries } from './macroEurostat.js';
import { fetchAmfBdifDeclarations } from './amfBdif.js';
import { fetchSecCompanyFacts } from './secFacts.js';
import { fetchHouseClerkCatalog } from './houseClerk.js';
import { createExtraProviderAdapters } from './extraAdapters.js';
import { consumeProviderQuota } from './providerQuota.js';
import { recordProviderCall } from './providerMetrics.js';
import { fetchGlobalMacroBundle } from './macroGlobal.js';
import { fetchPolygonQuote, fetchEiaEnergyMacro } from './extraMarketAdapters.js';
/**
 * Connecteurs « live » (ADR-005) — activés uniquement si `ENABLE_LIVE_FETCH=true`.
 *
 * Règles de conformité :
 * - aucune source payante, authentifiée ou protégée par captcha n'est contournée ;
 * - les flux sous licence ou nécessitant un accès légitime sont déclarés dans `.env.example`
 *   (URL + jeton) et restent désactivés tant que l'utilisateur ne les renseigne pas ;
 * - chaque donnée ramenée porte sa provenance explicite (`source`).
 *
 * Les parseurs sont purs et testés sur fixtures : aucune dépendance réseau dans les tests.
 */
import crypto from 'node:crypto';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { createInsiderAdapter } from './insider.js';
import { fetchAmfPublications } from './amf.js';
import { fetchMacroSeries } from './macroSeries.js';
import { fetchQuoteHistory } from './quoteHistory.js';
import { assessHistory, parseYahooSplits, yahooSessionDate } from './historyQuality.js';
import { buildUniverse, discoverParisIssuers, validateYahooSymbol } from './universe.js';
import { ESEF_BASE_URL, extractEsefFundamentals, fetchTextCapped, parseEsefIndex, selectEsefFilings } from './xbrlFundamentals.js';
import { lookupLeiByIsin, mapIsinsToFigi } from './identifiers.js';
import { fetchGdeltNews } from './gdelt.js';
import { parseCsvLine } from '../engine/csv.js';
import { decodeEntities } from './htmlEntities.js';
import { webAddress } from './webAddress.js';

const USER_AGENT = 'AEGIS/1.0 (+https://aegis.local)';

const STOOQ_SUFFIX = {
  PA: 'fr', AS: 'nl', DE: 'de', MI: 'it', L: 'uk', BR: 'be', LS: 'pt', MC: 'es',
  HE: 'fi', ST: 'se', OL: 'no', CO: 'dk', SW: 'ch', VI: 'at',
};

const POSITIVE_WORDS = [
  'hausse', 'croissance', 'record', 'commande', 'contrat', 'dividende', 'relevement', 'relèvement',
  'depasse', 'dépasse', 'gain', 'succes', 'succès', 'acceleration', 'accélération', 'investit',
  'expansion', 'partenariat', 'benefice', 'bénéfice', 'amelioration', 'amélioration', 'rebond',
];
const NEGATIVE_WORDS = [
  'baisse', 'chute', 'recul', 'ralentissement', 'sanction', 'amende', 'perte', 'retard', 'rappel',
  'crise', 'conflit', 'greve', 'grève', 'fermeture', 'suppression', 'enquete', 'enquête', 'inflation',
  'dette', 'deficit', 'déficit', 'effondrement', 'alerte',
];
const STRONG_IMPACT_WORDS = [
  'resultats', 'résultats', 'acquisition', 'fusion', 'offre', 'rappel', 'sanction', 'amende', 'alerte',
  'chute', 'krach', 'relevement', 'relèvement', 'abaissement', 'guidance', 'prevision', 'prévision', 'contrat',
];
const REGULATION_WORDS = [
  'reglementation', 'réglementation', 'reglement', 'règlement', 'directive', 'decret', 'décret', 'loi',
  'arrete', 'arrêté', 'sanction', 'amf', 'acpr', 'bce', 'sec', 'antitrust', 'concurrence', 'douane',
  'tarif', 'licence', 'exportation', 'conformite', 'conformité',
];

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function slug(input) {
  return String(input || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item';
}

function numOrNull(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function requireQuoteDate(value, ticker) {
  const date = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new Error(`Missing or invalid price date for ${ticker}`);
  }
  return date;
}

function countWords(text, words) {
  const lower = String(text || '').toLowerCase();
  let count = 0;
  for (const w of words) {
    if (lower.includes(w)) count += 1;
  }
  return count;
}

/** `AIR.PA` -> `air.fr` (convention Stooq pour Euronext). */
export function stooqSymbol(ticker) {
  const [code, market] = String(ticker || '').split('.');
  const suffix = market ? STOOQ_SUFFIX[market.toUpperCase()] : null;
  return suffix ? `${code.toLowerCase()}.${suffix}` : code.toLowerCase();
}

export async function fetchText(url, { fetchImpl = fetch, timeoutMs = 8_000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers },
      redirect: 'error', // ne jamais transmettre un jeton à une cible de redirection inattendue
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from the source`);
    return await res.text();
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`Source timeout after ${timeoutMs} ms`);
    if (/^HTTP \d{3} from the source$/.test(err?.message || '')) throw err;
    // Les exceptions réseau peuvent contenir une URL, un jeton ou une réponse fournisseur.
    throw new Error('Source connection or response unavailable.');
  } finally {
    clearTimeout(timer);
  }
}

/** CSV Stooq : `Date,Time,Open,High,Low,Close,Volume` (valeurs `N/D` si indisponible). */
export function parseStooqCsv(csv, ticker, sourceName = 'quotes_primary') {
  const raw = String(csv || '').trim();
  if (/exceeded the daily hits limit|api key required|captcha/i.test(raw)) {
    throw Object.assign(new Error(`Stooq quota or captcha reached for ${ticker}`), { code: 'PROVIDER_QUOTA_EXCEEDED' });
  }
  if (/^<!doctype\s+html|^<html[\s>]/i.test(raw)) {
    throw new Error(`Unexpected HTML response from Stooq for ${ticker} (probable verification/quota)`);
  }
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error(`Empty CSV response for ${ticker}`);
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const row = lines[1].split(',').map((c) => c.trim());
  const get = (name) => {
    const idx = header.indexOf(name);
    return idx >= 0 ? row[idx] : undefined;
  };
  const close = Number(get('close'));
  if (!Number.isFinite(close) || close <= 0) {
    throw new Error(`Price unavailable for ${ticker}`);
  }
  return {
    ticker,
    date: requireQuoteDate(get('date'), ticker),
    open: numOrNull(get('open')),
    high: numOrNull(get('high')),
    low: numOrNull(get('low')),
    close,
    volume: numOrNull(get('volume')),
    source: `${sourceName}:stooq-csv`,
  };
}

/** JSON `chart` Yahoo : dernière séance disposant d'une clôture. */
export function parseYahooChart(payload, ticker, sourceName = 'quotes_fallback') {
  let data = payload;
  if (typeof payload === 'string') {
    try {
      data = JSON.parse(payload);
    } catch {
      throw new Error(`Unreadable JSON response for ${ticker}`);
    }
  }
  const result = data?.chart?.result?.[0];
  if (!result) {
    throw new Error(`No price data for ${ticker}`);
  }
  const meta = result.meta || {};
  const { currency, factor } = normalizeYahooSubunit(meta.currency);
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0] || {};
  let idx = -1;
  for (let i = timestamps.length - 1; i >= 0; i--) {
    if (Number.isFinite(quote.close?.[i])) {
      idx = i;
      break;
    }
  }
  const rawClose = idx >= 0 ? Number(quote.close[idx]) : Number(meta.regularMarketPrice);
  const close = Number.isFinite(rawClose) ? Number((rawClose * factor).toFixed(6)) : NaN;
  if (!Number.isFinite(close) || close <= 0) throw new Error(`Price unavailable for ${ticker}`);
  const epoch = idx >= 0 ? Number(timestamps[idx]) : Number(meta.regularMarketTime);
  if (!Number.isFinite(epoch) || epoch <= 0 || !Number.isFinite(new Date(epoch * 1000).getTime())) throw new Error(`Missing or invalid price date for ${ticker}`);
  const scale = (v) => {
    const n = numOrNull(v);
    return n !== null ? Number((n * factor).toFixed(6)) : null;
  };
  return {
    ticker,
    date: requireQuoteDate(new Date(epoch * 1000).toISOString().slice(0, 10), ticker),
    open: idx >= 0 ? scale(quote.open?.[idx]) : null,
    high: idx >= 0 ? scale(quote.high?.[idx]) : null,
    low: idx >= 0 ? scale(quote.low?.[idx]) : null,
    close,
    volume: idx >= 0 ? numOrNull(quote.volume?.[idx]) : null,
    ...(currency ? { currency } : {}),
    source: `${sourceName}:chart-json`,
  };
}

function stripTags(html) {
  // Décoder AVANT de retirer les balises : une entrée `&lt;!-- HUMAN:END --&gt;`
  // ne doit pas redevenir un marqueur actif après le nettoyage.
  return decodeEntities(String(html || '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function tagValue(block, name) {
  const match = block.match(new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapeRe(name)}>`, 'i'));
  if (!match) return null;
  let value = match[1].trim();
  const cdata = value.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) value = cdata[1];
  return value;
}

/**
 * Links of a feed item. `page`: the article, that is the RSS link or the Atom link without `rel` or with `rel="alternate"` (RFC 4287).
 * `raw`: the first link as written, which some stored identifiers come from: it must not change.
 */
function itemLinks(block) {
  const text = tagValue(block, 'link');
  const rss = text && !text.includes('<') ? text.trim() : null;
  const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}=["']([^"']+)["']`, 'i'))?.[1] ?? null;
  const atom = [...block.matchAll(/<link\s[^>]*>/gi)].map(([tag]) => ({ href: attribute(tag, 'href'), rel: attribute(tag, 'rel') })).filter((l) => l.href);
  const page = rss || atom.find((l) => !l.rel || l.rel.toLowerCase() === 'alternate')?.href;
  return { page: page ? webAddress(decodeEntities(page)) : null, raw: rss || atom[0]?.href || null };
}

// Un parseur Date permissif peut transformer « 30 Feb » en 2 mars. Ne conserver
// que des formats usuels à date civile vérifiable, sans inventer de fuseau horaire.
function parsePublishedDate(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2})))?$/i);
  if (iso) {
    if (!isValidCivilDate(iso[1]) || (iso[2] !== undefined &&
        (+iso[2] > 23 || +iso[3] > 59 || +iso[4] > 59 || (iso[5] !== undefined && (+iso[5] > 23 || +iso[6] > 59))))) return null;
  } else {
    const rfc = text.match(/^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+)?(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(UT|UTC|GMT|[ECMP][SD]T|[+-]\d{4})$/i);
    if (!rfc) return null;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const civilDate = `${rfc[3]}-${String(months.indexOf(rfc[2].toLowerCase()) + 1).padStart(2, '0')}-${rfc[1].padStart(2, '0')}`;
    const zone = rfc[7];
    // Date.parse interprète les années RFC 0000–0099 comme 1900/2000 : les refuser.
    if (+rfc[3] < 100 || !isValidCivilDate(civilDate) || +rfc[4] > 23 || +rfc[5] > 59 || +(rfc[6] || 0) > 59 ||
        (/^[+-]/.test(zone) && (+zone.slice(1, 3) > 23 || +zone.slice(3) > 59))) return null;
  }
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function detectTickers(text, companies) {
  const found = [];
  for (const co of companies) {
    const ticker = String(co.ticker);
    const code = ticker.split('.')[0];
    const patterns = [
      new RegExp(`\\b${escapeRe(ticker)}\\b`, 'i'),
      new RegExp(`\\$${escapeRe(code)}\\b`),
    ];
    let aliases = [];
    try {
      aliases = Array.isArray(co.aliases_json) ? co.aliases_json : JSON.parse(co.aliases_json || '[]');
    } catch {
      aliases = [];
    }
    for (const alias of aliases) {
      if (String(alias).length >= 4) patterns.push(new RegExp(`\\b${escapeRe(alias)}\\b`, 'i'));
    }
    if (patterns.some((re) => re.test(text))) found.push(ticker);
  }
  return [...new Set(found)];
}

/**
 * Heuristique déterministe commune (RSS, GDELT) : tonalité lexicale, impact et caractère réglementaire
 * d'un titre et de son résumé. Même règle pour toutes les sources d'actualités.
 */
export function scoreHeadline(haystack, title = haystack, hasTicker = false) {
  const pos = countWords(haystack, POSITIVE_WORDS);
  const neg = countWords(haystack, NEGATIVE_WORDS);
  return {
    sentiment: Number(((pos - neg) / (pos + neg + 2)).toFixed(2)),
    impact: countWords(title, STRONG_IMPACT_WORDS) > 0 ? 'fort' : (hasTicker ? 'moyen' : 'faible'),
    regulation: countWords(haystack, REGULATION_WORDS) > 0 ? 1 : 0,
  };
}

/**
 * Flux RSS 2.0 ou Atom -> lignes `news` normalisées (id stable par guid/lien/titre).
 * Le sentiment, l'impact et le caractère réglementaire sont heuristiques et déterministes.
 * Les articles sans date de publication valable (ou future) sont exclus, jamais antidatés
 * ni datés du jour. Un flux partiel expose son nombre de dates rejetées à l'ingestion.
 */
export function parseRssFeed(xml, { sourceName = 'RSS feed', companies = [], now = new Date() } = {}) {
  const text = String(xml || '');
  const blocks = [
    ...text.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi),
    ...text.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi),
  ].map((m) => m[1]);
  if (blocks.length === 0) throw new Error(`Unreadable or empty RSS feed (${sourceName})`);

  const items = [];
  let rejectedDates = 0;
  for (const block of blocks) {
    const title = stripTags(tagValue(block, 'title'));
    if (!title) continue;
    const link = itemLinks(block);
    const guid = tagValue(block, 'guid') || tagValue(block, 'id') || link.raw || title;
    // Atom « updated » peut dater une modification, pas la publication initiale.
    const rawDate = tagValue(block, 'pubDate') || tagValue(block, 'published') || tagValue(block, 'dc:date');
    const parsedDate = parsePublishedDate(rawDate);
    if (!parsedDate || parsedDate > now) {
      rejectedDates += 1;
      continue;
    }
    const date = parsedDate.toISOString().slice(0, 10);
    const description = tagValue(block, 'description') || tagValue(block, 'summary') || tagValue(block, 'content:encoded') || tagValue(block, 'content') || '';
    const summary = stripTags(description).slice(0, 600) || title;
    const haystack = `${title} ${summary}`;
    const tickers = detectTickers(haystack, companies);
    const sectors = [...new Set(companies.filter((c) => tickers.includes(c.ticker)).map((c) => c.sector))];
    const { sentiment, impact, regulation } = scoreHeadline(haystack, title, tickers.length > 0);

    items.push({
      id: `news_${crypto.createHash('sha1').update(String(guid)).digest('hex').slice(0, 16)}`,
      date,
      title: title.slice(0, 280),
      source: sourceName,
      url: link.page,
      summary,
      sentiment,
      tickers,
      sectors,
      impact,
      regulation,
    });
  }
  if (!items.length && rejectedDates) throw new Error(`RSS feed without a valid publication date (${sourceName})`);
  Object.defineProperty(items, 'rejected_dates', { value: rejectedDates, enumerable: false });
  return items;
}

/** Flux JSON de dividendes (fournisseur sous licence, déclaré par l'utilisateur). */
export function normalizeDividends(rows) {
  if (!Array.isArray(rows)) throw new Error('Dividend feed: JSON array expected');
  return rows.map((r) => {
    if (!r || typeof r !== 'object') return null;
    const ticker = String(r.ticker || '').toUpperCase();
    const yearValue = r.fiscal_year ?? r.fiscalYear;
    const fiscalYear = Number(yearValue);
    const amount = Number(r.amount);
    const currency = String(r.currency || '').trim().toUpperCase();
    const dates = [r.announce_date ?? r.announceDate, r.ex_date ?? r.exDate, r.pay_date ?? r.payDate];
    if (!ticker || yearValue == null || !Number.isInteger(fiscalYear) || fiscalYear < 1900 || fiscalYear > 2200 ||
        !Number.isFinite(amount) || amount <= 0 || !/^[A-Z]{3}$/.test(currency) ||
        dates.some((date) => date != null && !isValidCivilDate(date))) return null;
    const label = String(r.label || 'Non précisé'); // stored value, see parseYahooDividends
    return {
      id: r.id || `div_${ticker}_${fiscalYear}_${slug(label)}${dates[1] ? `_${dates[1]}` : ''}`,
      ticker,
      fiscal_year: fiscalYear,
      label,
      amount,
      yield_pct: numOrNull(r.yield_pct ?? r.yieldPct),
      announce_date: r.announce_date ?? r.announceDate ?? null,
      ex_date: r.ex_date ?? r.exDate ?? null,
      pay_date: r.pay_date ?? r.payDate ?? null,
      currency,
      status: r.status || 'unknown',
      source: r.source || 'live:dividends-feed',
    };
  }).filter(Boolean);
}

/** Flux JSON de résultats trimestriels (fournisseur sous licence, déclaré par l'utilisateur). */
export function normalizeEarnings(rows) {
  if (!Array.isArray(rows)) throw new Error('Earnings feed: JSON array expected');
  return rows.map((r) => {
    if (!r || typeof r !== 'object') return null;
    const ticker = String(r.ticker || '').toUpperCase();
    const period = String(r.period || '');
    const datePublication = r.date_publication ?? r.datePublication ?? null;
    if (!ticker || !period || !isValidCivilDate(datePublication)) return null;
    return {
      id: r.id || `earn_${ticker}_${period}`,
      ticker,
      period,
      date_publication: String(datePublication),
      revenue: numOrNull(r.revenue),
      revenue_est: numOrNull(r.revenue_est ?? r.revenueEst),
      eps: numOrNull(r.eps),
      eps_est: numOrNull(r.eps_est ?? r.epsEst),
      guidance: r.guidance ?? null,
      fcf: numOrNull(r.fcf),
      net_debt: numOrNull(r.net_debt ?? r.netDebt),
      per: numOrNull(r.per),
      ebit_margin_pct: numOrNull(r.ebit_margin_pct ?? r.ebitMarginPct),
      source: r.source || 'live:earnings-feed',
    };
  }).filter(Boolean);
}

/**
 * Cours Financial Modeling Prep : `/quote` renvoie un tableau contenant
 * `price`, `date`, `open`, `high`, `low`, `volume` et `changesPercentage`.
 * Le marché de listing peut différer du code ticker d’origine ; la cotation n’est pas attestée de clôture.
 */
export function parseFmpQuote(payload, ticker, sourceName = 'quotes_primary') {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error(`Unreadable ${sourceName} response (JSON expected).`); }
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error(`No price data for ${ticker}`);
  const close = numOrNull(row.price ?? row.close ?? row.regularMarketPrice);
  const rawDate = String(row.date ?? '');
  const epochDate = row.date ? '' : (row.regularMarketTime ? new Date(Number(row.regularMarketTime) * 1000).toISOString().slice(0, 10) : '');
  const date = requireQuoteDate(rawDate || epochDate, ticker);
  if (!close || close <= 0) throw new Error(`Price unavailable for ${ticker}`);
  const rawCcy = typeof row.currency === 'string' && row.currency.trim() ? row.currency.trim().toUpperCase() : null;
  return {
    ticker,
    date,
    open: numOrNull(row.open ?? row.regularMarketOpen),
    high: numOrNull(row.high ?? row.regularMarketDayHigh),
    low: numOrNull(row.low ?? row.regularMarketDayLow),
    close,
    volume: numOrNull(row.volume),
    ...(rawCcy && /^[A-Z]{3}$/.test(rawCcy) ? { currency: rawCcy } : {}),
    source: `${sourceName}:fmp-quote-json`,
  };
}

/**
 * Historique des dividendes Yahoo via `events=div` du chart public : chaque événement
 * porte une date Unix (ex-date) et un montant. Aucune date non fournie n’est fabriquée.
 */
export function parseYahooDividends(payload, ticker) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error(`Unreadable Yahoo dividend response for ${ticker}.`); }
  }
  const result = data?.chart?.result?.[0];
  const dividends = result?.events?.dividends;
  if (!result || typeof result !== 'object') throw new Error(`Invalid Yahoo dividend response for ${ticker}.`);
  if (!dividends || typeof dividends !== 'object') return [];
  // Devises en sous-unité (pence GBp/GBX, ZAc, ILA) : les mettre en majuscules les ferait passer pour
  // GBP/ZAR/ILS avec un montant 100× trop grand. Aucune conversion supposée : versements ignorés.
  const rawCurrency = String(result.meta?.currency || '').trim();
  if (/^(GBp|GBX|ZAc|ILA)$/.test(rawCurrency)) return [];
  return Object.values(dividends).map((dividend) => {
    const timestamp = Number(dividend.date);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
    const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
    const amount = Number(dividend.amount);
    return {
      id: `div_yahoo_${ticker}_${date}`,
      ticker,
      fiscal_year: Number(date.slice(0, 4)),
      // Stored value: part of the unique identity of a dividend (idx_dividends_event). Only its display is translated.
      label: 'Dividende Yahoo',
      amount,
      yield_pct: null,
      announce_date: null,
      ex_date: date,
      pay_date: null,
      currency: String(result.meta?.currency || '').trim().toUpperCase(),
      status: 'unknown',
      source: 'live:yahoo-dividends',
    };
  }).filter((row) => row && Number.isFinite(row.amount) && row.amount > 0 && /^[A-Z]{3}$/.test(row.currency));
}

/** Conversion explicite de sous-unités monétaires pour cours/historique Yahoo uniquement. */
const SUBUNIT_CURRENCY_MAP = Object.freeze({
  GBp: { currency: 'GBP', factor: 0.01 },
  GBX: { currency: 'GBP', factor: 0.01 },
  ZAc: { currency: 'ZAR', factor: 0.01 },
  ILA: { currency: 'ILS', factor: 0.01 },
});

export function normalizeYahooSubunit(rawCurrency) {
  const code = String(rawCurrency || '').trim();
  if (SUBUNIT_CURRENCY_MAP[code]) return SUBUNIT_CURRENCY_MAP[code];
  return { currency: /^[A-Z]{3}$/.test(code) ? code : null, factor: 1 };
}

/**
 * Historique complet OHLCV + clôture ajustée Yahoo (`range=5y&interval=1d`).
 * Les sous-unités (`GBp`, `GBX`, `ZAc`, `ILA`) sont explicitement converties en unité majeure (÷100).
 */
export function parseYahooHistory(payload, ticker, { sourceName = 'yahoo:history-5y' } = {}) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error(`Unreadable Yahoo history for ${ticker}.`); }
  }
  const result = data?.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp)) {
    throw new Error(`Empty Yahoo history for ${ticker}.`);
  }
  const meta = result.meta || {};
  const { currency, factor } = normalizeYahooSubunit(meta.currency);
  const quote = result.indicators?.quote?.[0] || {};
  const adjclose = result.indicators?.adjclose?.[0]?.adjclose || [];
  const rows = [];
  const seenDates = new Set();
  // Date de séance dans le fuseau de la place (Sydney/Auckland : 10h locale = veille en UTC) ; repli UTC
  // si Yahoo ne fournit pas `exchangeTimezoneName` (comportement historique).
  const timezone = typeof meta.exchangeTimezoneName === 'string' ? meta.exchangeTimezoneName : null;
  const scale = (v) => {
    const n = numOrNull(v);
    return n !== null ? Number((n * factor).toFixed(6)) : null;
  };
  for (let i = 0; i < result.timestamp.length; i += 1) {
    const ts = Number(result.timestamp[i]);
    const close = scale(quote.close?.[i]);
    if (!Number.isFinite(ts) || ts <= 0 || close === null || close <= 0) continue;
    const date = yahooSessionDate(ts, timezone);
    if (!date || !isValidCivilDate(date)) continue;
    // Doublon de date (barre « live » + barre journalière) : on garde la première, comme yfinance
    // (`df[~df.index.duplicated(keep='first')]`).
    if (seenDates.has(date)) continue;
    seenDates.add(date);
    const vol = numOrNull(quote.volume?.[i]);
    rows.push({
      ticker,
      date,
      open: scale(quote.open?.[i]),
      high: scale(quote.high?.[i]),
      low: scale(quote.low?.[i]),
      close,
      adj_close: scale(adjclose[i]),
      volume: vol !== null && vol >= 0 ? Math.round(vol) : null,
      currency,
      source: sourceName,
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  // Qualité (détection seule, aucune valeur modifiée) : propriétés NON énumérables du tableau, pour ne
  // rien changer aux appelants (`rows.length`, `deepEqual`, sérialisation) ; lisibles via `rows.quality`.
  const splits = parseYahooSplits(result.events, timezone);
  const quality = assessHistory(rows, { ticker, splits }).summary;
  Object.defineProperty(rows, 'quality', { value: quality, enumerable: false });
  Object.defineProperty(rows, 'splits', { value: splits, enumerable: false });
  return rows;
}

/**
 * Taux de change officiels Frankfurter :
 * - format v2 réel (`/v2/providers/ecb/rates`) : tableau d'objets `{ date, base, quote, rate }`
 * - format v1 / compatibilité : objet `{ date, base, rates: { USD: 1.1 } }`
 */
export function parseFrankfurterRates(payload) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch { throw new Error('Unreadable exchange rate response (JSON expected).'); }
  }
  if (Array.isArray(data)) {
    if (!data.length) throw new Error('Incomplete exchange rate response.');
    const rates = {};
    let latestDate = '';
    let base = '';
    for (const row of data) {
      if (!row || typeof row !== 'object' || !isValidCivilDate(String(row.date || '')) || !row.base || !row.quote || !Number.isFinite(Number(row.rate)) || Number(row.rate) <= 0) {
        throw new Error('Incomplete exchange rate response.');
      }
      const rowBase = String(row.base).toUpperCase();
      if (!base) base = rowBase;
      if (rowBase !== base) continue;
      if (row.date > latestDate) latestDate = row.date;
      rates[String(row.quote).toUpperCase()] = Number(row.rate);
    }
    if (!latestDate || !Object.keys(rates).length) throw new Error('Incomplete exchange rate response.');
    return { date: latestDate, base, rates };
  }
  const date = String(data?.date || '');
  if (!isValidCivilDate(date) || !data?.base || !data?.rates || typeof data.rates !== 'object' || Array.isArray(data.rates)) {
    throw new Error('Incomplete exchange rate response.');
  }
  return { date, base: String(data.base).toUpperCase(), rates: data.rates };
}

/** Construit l'URL Frankfurter en épinglant le fournisseur BCE sur l'API v2 réelle. */
export function buildFrankfurterUrl(baseUrl, baseCurrency, quoteCurrencies) {
  const cleanBase = String(baseUrl || 'https://api.frankfurter.dev/v2').replace(/\/$/, '');
  const qs = `base=${encodeURIComponent(baseCurrency)}&quotes=${encodeURIComponent(quoteCurrencies.join(','))}`;
  return /\/v2$/i.test(cleanBase) ? `${cleanBase}/providers/ecb/rates?${qs}` : `${cleanBase}/latest?${qs}`;
}

/**
 * Taux de référence BCE (Data Portal, SDMX `format=csvdata`, série EXR.D.<devise>.EUR.SP00.A).
 * Contrat identique à parseFrankfurterRates : { date, base: 'EUR', rates }.
 * Toutes les devises retenues partagent la date la plus récente publiée : une devise
 * en retard (série non mise à jour ce jour-là) est écartée plutôt que datée à tort.
 */
export function parseEcbExrCsv(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error('Empty or unreadable ECB response (CSV expected).');
  const header = parseCsvLine(lines[0]);
  const col = (name) => header.indexOf(name);
  const [iCur, iDenom, iType, iPeriod, iValue] = ['CURRENCY', 'CURRENCY_DENOM', 'EXR_TYPE', 'TIME_PERIOD', 'OBS_VALUE'].map(col);
  if ([iCur, iDenom, iType, iPeriod, iValue].some((index) => index < 0)) throw new Error('Incomplete ECB response (EXR columns missing).');
  const byDate = new Map();
  for (const line of lines.slice(1)) {
    const row = parseCsvLine(line);
    const currency = String(row[iCur] || '').toUpperCase();
    const date = String(row[iPeriod] || '');
    const value = Number(row[iValue]);
    if (row[iDenom] !== 'EUR' || row[iType] !== 'SP00' || !/^[A-Z]{3}$/.test(currency)) continue;
    if (!isValidCivilDate(date) || row[iValue] === '' || !Number.isFinite(value) || value <= 0) continue;
    if (!byDate.has(date)) byDate.set(date, {});
    byDate.get(date)[currency] = value;
  }
  if (!byDate.size) throw new Error('ECB response has no usable observation.');
  const date = [...byDate.keys()].sort().at(-1);
  return { date, base: 'EUR', rates: byDate.get(date) };
}

/**
 * Construit les adaptateurs live. Tout flux non configuré lève une erreur explicite :
 * le circuit breaker et le mode dégradé prennent le relais sans inventer de données.
 *
 * Redondance intentionnelle :
 * - cours : Stooq puis Yahoo ; FMP s’ajoute comme source résiliente lorsque la clé est fournie.
 * - dividendes : flux déclaré, puis historique public Yahoo ; résultats : FMP puis flux déclaré.
 * - actualités : trois flux RSS indépendants.
 * - macro : BCE Data Portal (taux de référence officiels), puis Frankfurter (republication BCE), sans clé.
 */
export function createLiveAdapters({ db, config, fetchImpl = fetch, resolveSecret = null }) {
  // Détection de sociétés dans les actualités : liste de suivi seulement (les noms abrégés de l'univers
  // élargi produiraient des faux positifs).
  const companies = db.prepare('SELECT ticker, name, sector, aliases_json FROM companies WHERE watchlist = 1').all();
  const timeoutMs = config.liveFetchTimeoutMs || 8_000;
  const urlFor = (template, ticker) => String(template)
    .replaceAll('{ticker}', encodeURIComponent(ticker))
    .replaceAll('{symbol}', encodeURIComponent(stooqSymbol(ticker)));
  const notConfigured = (label, envName) => async () => {
    throw new Error(`${label} not configured: set ${envName} in .env (ENABLE_LIVE_FETCH=true).`);
  };
  const tokenHeader = (token) => (token ? { Authorization: `Bearer ${token}` } : {});
  const fmpHeader = (apiKey) => (apiKey ? { apikey: apiKey } : {});
  const safeJson = (text, label) => {
    try { return JSON.parse(text); } catch { throw new Error(`Unreadable ${label} response (JSON expected).`); }
  };

  const newsAdapter = (url, name) => {
    if (!url) return notConfigured(`News feed “${name}”`, 'NEWS_RSS_N_URL');
    return async () => parseRssFeed(
      // Flux institutionnels volumineux (AMF ~230 Ko) : délai propre (NEWS_FETCH_TIMEOUT_MS, 20 s par défaut).
      await fetchText(url, { fetchImpl, timeoutMs: config.newsFetchTimeoutMs ?? timeoutMs, headers: { Accept: 'application/rss+xml, application/xml, text/xml' } }),
      { sourceName: name, companies },
    );
  };

  // Le fallback explicite est prioritaire ; les hôtes Yahoo servent de replis.
  const yahooUrls = [...new Set([config.quotesFallbackUrl, ...(config.yahooChartUrls || [])].filter(Boolean))];
  const yahooFetch = async (ticker, { dividends = false } = {}) => {
    for (const template of yahooUrls) {
      try {
        const url = new URL(urlFor(template, ticker));
        if (dividends) { url.searchParams.set('range', '5y'); url.searchParams.set('interval', '1d'); url.searchParams.set('events', 'div'); }
        const text = await fetchText(url.toString(), {
          fetchImpl, timeoutMs, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AEGIS/1.0)', Accept: 'application/json' },
        });
        return dividends ? parseYahooDividends(text, ticker) : parseYahooChart(text, ticker, 'quotes_fallback');
      } catch { /* Essayer l'hôte suivant, sans exposer les URL et jetons. */ }
    }
    throw new Error('All Yahoo sources are unavailable.');
  };
  const yahooQuote = (ticker) => yahooFetch(ticker);

  // Clé FMP relue à chaque appel : clé chiffrée du registre fournisseurs, sinon FMP_API_KEY.
  // Transmise exclusivement par l'en-tête HTTP `apikey` (jamais dans l'URL).
  const fmpKey = () => (resolveSecret ? resolveSecret('fmp')?.value : config.fmpApiKey) || '';
  const safeAliases = (json) => { try { const a = JSON.parse(json || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
  const fmpRequest = async (endpoint, params, label) => {
    const apiKey = fmpKey();
    if (!apiKey) {
      throw new Error(`FMP source “${label}” not configured: add a key in Admin › Providers or FMP_API_KEY in .env.`);
    }
    consumeProviderQuota(db, 'fmp');
    const url = new URL(`${String(config.fmpBaseUrl).replace(/\/$/, '')}/${endpoint}`);
    for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, String(value));
    return safeJson(await fetchText(url.toString(), { fetchImpl, timeoutMs, headers: { Accept: 'application/json', ...fmpHeader(apiKey) } }), label);
  };

  const extra = createExtraProviderAdapters({ db, config, fetchImpl, resolveSecret });

  return {
    quotes_primary: async (ticker) => {
      consumeProviderQuota(db, 'stooq');
      return parseStooqCsv(
        await fetchText(urlFor(config.quotesPrimaryUrl, ticker), { fetchImpl, timeoutMs }),
        ticker,
        'quotes_primary',
      );
    },
    quotes_fallback: yahooQuote,
    quotes_fmp: async (ticker) => parseFmpQuote(
      await fmpRequest('quote', { symbol: ticker }, 'FMP quotes'),
      ticker,
      'quotes_fmp',
    ),
    quotes_alpha_vantage: extra.quotes_alpha_vantage,
    quotes_finnhub: extra.quotes_finnhub,
    quotes_twelve_data: extra.quotes_twelve_data,
    quotes_tiingo: extra.quotes_tiingo,
    quotes_eodhd: extra.quotes_eodhd,
    history_yahoo: async (ticker, range = '5y') => {
      const startedAt = Date.now();
      for (const template of yahooUrls) {
        try {
          const url = new URL(urlFor(template, ticker));
          url.searchParams.set('range', range);
          url.searchParams.set('interval', '1d');
          url.searchParams.set('events', 'div|splits');
          const text = await fetchText(url.toString(), {
            fetchImpl, timeoutMs, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AEGIS/1.0)', Accept: 'application/json' },
          });
          const rows = parseYahooHistory(text, ticker);
          recordProviderCall(db, 'yahoo_chart', { ok: true, status: 200, latencyMs: Math.max(0, Date.now() - startedAt) });
          return rows;
        } catch { /* hôte Yahoo suivant */ }
      }
      recordProviderCall(db, 'yahoo_chart', { ok: false, latencyMs: Math.max(0, Date.now() - startedAt), errorCode: 'FETCH_ERROR' });
      throw new Error(`Yahoo history unavailable for ${ticker}.`);
    },
    history_alpha_vantage: extra.history_alpha_vantage,
    history_twelve_data: extra.history_twelve_data,
    history_tiingo: extra.history_tiingo,
    history_eodhd: extra.history_eodhd,
    news_rss_1: newsAdapter(config.newsRssUrls?.[0], config.newsRssNames?.[0] || 'RSS feed 1'),
    news_rss_2: newsAdapter(config.newsRssUrls?.[1], config.newsRssNames?.[1] || 'RSS feed 2'),
    news_rss_3: newsAdapter(config.newsRssUrls?.[2], config.newsRssNames?.[2] || 'RSS feed 3'),
    news_rss_4: newsAdapter(config.newsRssUrls?.[3], config.newsRssNames?.[3] || 'RSS feed 4'),
    news_rss_5: newsAdapter(config.newsRssUrls?.[4], config.newsRssNames?.[4] || 'RSS feed 5'),
    news_finnhub: extra.news_finnhub,
    dividends_feed: config.dividendsFeedUrl
      ? async () => normalizeDividends(safeJson(await fetchText(config.dividendsFeedUrl, {
        fetchImpl, timeoutMs, headers: { Accept: 'application/json', ...tokenHeader(config.dividendsFeedToken) },
      }), 'dividendes'))
      : notConfigured('Dividend feed', 'DIVIDENDS_FEED_URL'),
    dividends_yahoo: async () => {
      // Tout l'univers (liste de suivi d'abord), par paquets de 4 requêtes parallèles.
      const tickers = db.prepare('SELECT ticker FROM companies ORDER BY watchlist DESC, ticker').all().map((row) => row.ticker);
      if (!tickers.length) throw new Error('No watchlist ticker available for Yahoo dividends.');
      const rows = [];
      const failed = [];
      for (let i = 0; i < tickers.length; i += 4) {
        const batch = tickers.slice(i, i + 4);
        const results = await Promise.allSettled(batch.map((ticker) => yahooFetch(ticker, { dividends: true })));
        results.forEach((res, k) => { if (res.status === 'fulfilled') rows.push(...res.value); else failed.push(batch[k]); });
      }
      if (failed.length === tickers.length) throw new Error('Yahoo dividends unavailable for all tickers.');
      Object.defineProperty(rows, 'failed_tickers', { value: failed, enumerable: false });
      return rows;
    },
    dividends_twelve_data: extra.dividends_twelve_data,
    earnings_feed: config.earningsFeedUrl
      ? async () => normalizeEarnings(safeJson(await fetchText(config.earningsFeedUrl, {
        fetchImpl, timeoutMs, headers: { Accept: 'application/json', ...tokenHeader(config.earningsFeedToken) },
      }), 'earnings results'))
      : async () => {
        const tickers = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((row) => row.ticker);
        if (!tickers.length) return [];
        const rows = [];
        for (const ticker of tickers) {
          rows.push(...normalizeEarnings(await fmpRequest('earnings', { symbol: ticker }, `FMP earnings results ${ticker}`)));
        }
        return rows;
      },
    earnings_alpha_vantage: extra.earnings_alpha_vantage,
    earnings_finnhub: extra.earnings_finnhub,
    sec_companyfacts: async (ticker) => fetchSecCompanyFacts(ticker, { config, db, fetchImpl }),
    macro_frankfurter: async () => {
      const url = buildFrankfurterUrl(config.frankfurterBaseUrl, config.frankfurterBaseCurrency, config.frankfurterQuoteCurrencies);
      return parseFrankfurterRates(await fetchText(url, { fetchImpl, timeoutMs, headers: { Accept: 'application/json' } }));
    },
    macro_ecb: async () => fetchEcbMacroSeries({ baseUrl: config.ecbDataApiBase, db, fetchImpl, timeoutMs }),
    macro_us_treasury: async () => fetchUsTreasuryYields({ baseUrl: config.usTreasuryCsvBase, db, fetchImpl, timeoutMs }),
    macro_fred: async () => fetchFredMacroSeries({ baseUrl: config.fredCsvBase, db, fetchImpl, timeoutMs }),
    macro_eurostat: async () => fetchEurostatMacroSeries({ baseUrl: config.eurostatApiBase, db, fetchImpl, timeoutMs }),
    macro_global: async () => fetchGlobalMacroBundle({ db, config, fetchImpl, timeoutMs }),
    macro_eia: async () => {
      const apiKey = (resolveSecret ? resolveSecret('eia_open_data')?.value : config.eiaApiKey) || '';
      return fetchEiaEnergyMacro({ db, apiKey, fetchImpl, timeoutMs });
    },
    quotes_polygon: async (ticker) => {
      const apiKey = (resolveSecret ? resolveSecret('polygon_io')?.value : config.polygonApiKey) || '';
      return fetchPolygonQuote({ db, apiKey, ticker, fetchImpl, timeoutMs });
    },
    amf_bdif: async () => fetchAmfBdifDeclarations({ companies, baseUrl: config.amfBdifApiBase, db, fetchImpl, timeoutMs }),
    // Change de référence BCE (série EXR) : source primaire du job ingest_macro (Frankfurter en repli).
    macro_ecb_fx: async () => {
      const currencies = config.fxQuoteCurrencies.filter((currency) => /^[A-Z]{3}$/.test(currency) && currency !== 'EUR');
      if (!config.ecbDataApiUrl || !currencies.length) throw new Error('ECB source not configured (ECB_DATA_API_URL / FX_QUOTE_CURRENCIES).');
      const url = `${String(config.ecbDataApiUrl).replace(/\/$/, '')}/EXR/D.${currencies.join('+')}.EUR.SP00.A?lastNObservations=1&format=csvdata`;
      // Latence BCE observée de 0,6 à plus de 8 s : délai propre plus long que le délai général.
      return parseEcbExrCsv(await fetchText(url, { fetchImpl, timeoutMs: Math.max(timeoutMs, 20_000), headers: { Accept: 'text/csv' } }));
    },
    // Fondamentaux annuels ESEF (filings.xbrl.org) des sociétés dont le LEI est connu. Seuls les dépôts
    // pas encore intégrés sont téléchargés (un rapport xBRL-JSON pèse ~20 Mo). Échec isolé par société.
    fundamentals_esef: async () => {
      const companies = db.prepare("SELECT ticker, lei FROM companies WHERE watchlist = 1 AND lei IS NOT NULL AND lei <> '' ORDER BY ticker").all();
      const known = new Set(db.prepare("SELECT source FROM earnings WHERE source LIKE 'live:esef:%'").all().map((r) => r.source.split(':').slice(3).join(':')));
      const rows = [];
      const failed = [];
      let skipped = 0;
      let downloads = 0;
      const MAX_DOWNLOADS = 6; // sobriété : ~20 Mo par rapport ; le reste au passage suivant (job quotidien)
      const pause = () => new Promise((resolve) => setTimeout(resolve, 3_000));
      const headers = { Accept: 'application/vnd.api+json, application/json', 'User-Agent': 'AEGIS/1.0 (personal research; ESEF)' };
      for (const c of companies) {
        let filings;
        try {
          const filter = JSON.stringify([{ name: 'entity.identifier', op: 'eq', val: c.lei }]);
          filings = selectEsefFilings(parseEsefIndex(await fetchTextCapped(`${ESEF_BASE_URL}/api/filings?filter=${encodeURIComponent(filter)}&page%5Bsize%5D=20&sort=-period_end`,
            { fetchImpl, timeoutMs: Math.max(timeoutMs, 30_000), headers })));
        } catch { failed.push(`${c.ticker}:index`); continue; }
        for (const filing of filings.slice(0, 3)) {
          if (known.has(filing.fxoId)) { skipped += 1; continue; }
          if (downloads >= MAX_DOWNLOADS) break;
          const url = new URL(filing.jsonUrl, ESEF_BASE_URL);
          if (url.origin !== new URL(ESEF_BASE_URL).origin) continue;
          if (downloads > 0) await pause();
          downloads += 1;
          try {
            const text = await fetchTextCapped(url.toString(), { fetchImpl, timeoutMs: 120_000, headers });
            const row = extractEsefFundamentals(text, { ticker: c.ticker, periodEnd: filing.periodEnd, publishedDate: filing.publishedDate, lei: c.lei, filingId: filing.fxoId });
            if (row) rows.push(row);
          } catch { failed.push(`${c.ticker}:${filing.periodEnd}`); }
        }
      }
      return { rows, failed, skipped, downloads };
    },
    // Univers coté à Paris : émetteurs publiant de l'information réglementée (AMF), symbole validé sur Yahoo.
    universe_paris: async () => {
      const existing = db.prepare('SELECT ticker, isin FROM companies').all();
      return buildUniverse({
        discover: () => discoverParisIssuers({ fetchText, fetchImpl, timeoutMs: Math.max(timeoutMs, 30_000) }),
        validate: ({ ticker }) => validateYahooSymbol({ ticker, fetchText, fetchImpl, timeoutMs: Math.max(timeoutMs, 10_000) }),
        existingTickers: new Set(existing.map((r) => r.ticker)),
        existingIsins: new Set(existing.map((r) => r.isin).filter(Boolean)),
        max: config.universeMax ?? 600, concurrency: 4, delayMs: 100,
      });
    },
    // Historique journalier réel (Yahoo chart, repli Stooq).
    quotes_history: (ticker, { range = '1mo' } = {}) => fetchQuoteHistory({ ticker, range, fetchText, fetchImpl, timeoutMs: Math.max(timeoutMs, 20_000) }),
    // Séries macro officielles (BCE, Eurostat, OCDE) : historique complet au premier passage.
    macro_series: () => {
      const has = db.prepare('SELECT 1 FROM macro_observations WHERE series_id = ? LIMIT 1');
      return fetchMacroSeries({ fetchText, fetchImpl, timeoutMs: Math.max(timeoutMs, 30_000), hasHistory: (id) => has.get(id) !== undefined });
    },
    // Référentiel : LEI (GLEIF) et FIGI (OpenFIGI) des sociétés dont l'ISIN est connu.
    reference_identifiers: async () => {
      const rows = db.prepare("SELECT ticker, isin, lei, figi FROM companies WHERE isin IS NOT NULL AND isin <> ''").all();
      const updates = new Map(rows.map((r) => [r.ticker, { ticker: r.ticker }]));
      const failed = [];
      for (const r of rows.filter((x) => !x.lei)) {
        try {
          const found = await lookupLeiByIsin({ isin: r.isin, fetchText, fetchImpl, timeoutMs });
          if (found.lei) updates.get(r.ticker).lei = found.lei;
        } catch { failed.push(`gleif:${r.ticker}`); }
      }
      const figiJobs = rows.filter((x) => !x.figi).map((x) => ({ isin: x.isin, exchCode: /\.PA$/i.test(x.ticker) ? 'FP' : /\.AS$/i.test(x.ticker) ? 'NA' : null }));
      if (figiJobs.length) {
        const apiKey = (resolveSecret ? resolveSecret('openfigi')?.value : config.openFigiApiKey) || null;
        const mapped = await mapIsinsToFigi({ jobs: figiJobs, fetchImpl, timeoutMs, apiKey });
        const tickerByIsin = new Map(rows.map((x) => [String(x.isin).toUpperCase(), x.ticker]));
        for (const item of mapped.items) {
          const ticker = tickerByIsin.get(item.isin);
          if (ticker && item.figi) Object.assign(updates.get(ticker), { figi: item.figi, composite_figi: item.composite_figi });
        }
        failed.push(...mapped.failed_isins.map((isin) => `openfigi:${isin}`));
      }
      return { updates: [...updates.values()], failed };
    },
    // Actualités GDELT : sans clé, 1 requête / 5 s ; tonalité lexicale du titre (comme les flux RSS).
    news_gdelt: async () => {
      if (!config.enableGdelt) throw new Error('GDELT disabled (ENABLE_GDELT=false).');
      const companies = db.prepare('SELECT ticker, name, aliases_json FROM companies WHERE watchlist = 1 ORDER BY ticker').all()
        .map((c) => ({ ticker: c.ticker, name: c.name, aliases: safeAliases(c.aliases_json) }));
      const result = await fetchGdeltNews({ companies, fetchText, fetchImpl, timeoutMs: Math.max(timeoutMs, 15_000) });
      // Tonalité, impact et caractère réglementaire : même heuristique que les flux RSS (titre seul).
      const sectorByTicker = new Map(db.prepare('SELECT ticker, sector FROM companies').all().map((c) => [c.ticker, c.sector]));
      for (const item of result.items) {
        Object.assign(item, scoreHeadline(item.title, item.title, item.tickers.length > 0));
        item.sectors = [...new Set(item.tickers.map((t) => sectorByTicker.get(t)).filter(Boolean))];
      }
      return result;
    },
    regulatory_amf: async () => {
      if (!config.amfInfoFinanciereUrl) throw new Error('Info-financière source not configured (AMF_INFO_FINANCIERE_URL).');
      // Liste de suivi seulement : l'URL du filtre ISIN doit rester courte (l'univers en compte des centaines).
      const tickerByIsin = new Map(db.prepare("SELECT isin, ticker FROM companies WHERE watchlist = 1 AND isin IS NOT NULL AND isin <> ''").all()
        .map((row) => [String(row.isin).toUpperCase(), row.ticker]));
      if (!tickerByIsin.size) return { records: [], total: 0, truncated: false, skipped: 'no_isin' };
      const days = Math.min(365, Math.max(1, Number(config.amfLookbackDays) || 30));
      const sinceDate = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
      return fetchAmfPublications({
        baseUrl: config.amfInfoFinanciereUrl, isins: [...tickerByIsin.keys()], sinceDate,
        fetchText, fetchImpl, timeoutMs: Math.max(timeoutMs, 15_000), tickerByIsin,
      });
    },
    political_hatvp: () => {
      if (!config.enablePoliticalFetch) throw new Error('HATVP collection disabled.');
      return fetchHatvpCatalog({ fetchImpl, timeoutMs: config.liveFetchTimeoutMs });
    },
    political_house_clerk: () => {
      if (!config.enablePoliticalFetch) throw new Error('House Clerk collection disabled.');
      return fetchHouseClerkCatalog({ fetchImpl, timeoutMs: Math.max(15_000, config.liveFetchTimeoutMs || 8_000) });
    },
    insider_edgar: createInsiderAdapter({ db, config, fetchImpl }),
  };
}
