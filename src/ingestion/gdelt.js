/**
 * GDELT DOC 2.0 (gratuit, sans clé, 1 requête / 5 s) -> lignes `news`.
 * `artlist` ne fournit pas de ton : sentiment 0 (neutre, documenté), impact 'faible',
 * résumé = titre (aucun résumé inventé), régulation 0.
 */
import crypto from 'node:crypto';

export const GDELT_URL = 'https://api.gdeltproject.org/api/v2/doc/doc';
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function quoteTerm(term) {
  const t = String(term || '').replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return /\s/.test(t) ? `"${t}"` : t;
}

/** Requête GDELT : (nom OR alias OR ticker) sourcelang:french OR english. `null` si aucun terme. */
export function buildGdeltQuery(company = {}) {
  const raw = [company.name, ...(Array.isArray(company.aliases) ? company.aliases : [])];
  const terms = [...new Set(raw.map(quoteTerm).filter((t) => t && t.replace(/"/g, '').length >= 3))];
  if (!terms.length) return null;
  const names = terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0];
  return `${names} (sourcelang:french OR sourcelang:english)`;
}

/** `20261216T101500Z` -> `2026-12-16` ; `null` si invalide ou future. */
export function parseSeenDate(value, now = new Date()) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(value || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z' !== value) return null;
  if (d > now) return null;
  return d.toISOString().slice(0, 10);
}

export function parseGdeltArticles(payload, { ticker, now = new Date() } = {}) {
  const articles = Array.isArray(payload?.articles) ? payload.articles : [];
  const seen = new Set();
  const items = [];
  for (const a of articles) {
    const url = typeof a?.url === 'string' && /^https?:\/\//i.test(a.url) ? a.url : null;
    const title = String(a?.title || '').replace(/\s+/g, ' ').trim();
    const date = parseSeenDate(a?.seendate, now);
    if (!url || !title || !date || seen.has(url)) continue; // jamais antidaté ni daté du jour
    seen.add(url);
    const domain = String(a.domain || '').toLowerCase().replace(/[^a-z0-9.-]/g, '') || 'unknown';
    items.push({
      id: `news_${crypto.createHash('sha1').update(url).digest('hex').slice(0, 16)}`,
      date,
      title: title.slice(0, 280),
      source: `live:gdelt:${domain}`,
      url,
      summary: title.slice(0, 600),
      sentiment: 0,
      tickers: ticker ? [ticker] : [],
      sectors: [],
      impact: 'faible',
      regulation: 0,
    });
  }
  return items;
}

/** A source that fails for this many stocks in a row does not want to answer: asking for the others would only take time. */
export const FAILURES_IN_A_ROW = 3;

/**
 * One company after another, `minIntervalMs` apart. The pass ends by itself before the job is cut off: `next_ticker` says where the next one has to start.
 * It throws if GDELT answered for no company at all.
 * @returns {Promise<{ items: object[], failed_tickers: string[], next_ticker: string|null, postponed: number }>}
 */
export async function fetchGdeltNews({
  companies = [], fetchText, fetchImpl = fetch, timeoutMs = 15_000, minIntervalMs = 5_500, budgetMs = 9 * 60_000,
  sleep = defaultSleep, clock = () => performance.now(), maxRecords = 25, timespan = '3d', now = new Date(),
} = {}) {
  if (typeof fetchText !== 'function') throw new Error('fetchText required.');
  const byUrl = new Map();
  const failed = [];
  const started = clock();
  let asked = 0;
  let answered = 0;
  let inARow = 0;
  let firstOfRow = 0;
  let next = companies.length;
  for (const [index, company] of companies.entries()) {
    if (inARow >= FAILURES_IN_A_ROW) { next = firstOfRow; break; } // these ones first, next time
    if (clock() - started >= budgetMs) { next = index; break; }
    const query = buildGdeltQuery(company);
    if (!query) { failed.push(company?.ticker ?? ''); continue; }
    if (asked) await sleep(minIntervalMs);
    asked += 1;
    const url = `${GDELT_URL}?query=${encodeURIComponent(query)}&mode=artlist&maxrecords=${maxRecords}&format=json&sort=datedesc&timespan=${timespan}`;
    try {
      const text = await fetchText(url, { fetchImpl, timeoutMs, headers: { Accept: 'application/json' } });
      let payload;
      try { payload = JSON.parse(text); } catch { throw new Error('Unreadable GDELT response.'); }
      for (const item of parseGdeltArticles(payload, { ticker: company.ticker, now })) {
        const prev = byUrl.get(item.url);
        if (!prev) byUrl.set(item.url, item);
        else if (!prev.tickers.includes(company.ticker)) prev.tickers.push(company.ticker);
      }
      answered += 1;
      inARow = 0;
    } catch {
      failed.push(company.ticker);
      if (!inARow) firstOfRow = index;
      inARow += 1;
    }
  }
  if (asked && !answered) throw new Error('GDELT answered for no company.');
  return { items: [...byUrl.values()], failed_tickers: failed, next_ticker: companies[next]?.ticker ?? null, postponed: companies.length - next };
}
