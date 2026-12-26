/**
 * Publisher behind the code of a source: `quotes_history:yahoo-chart` is Yahoo Finance. The code stays in the data and in the tooltip; a person reads a name.
 * The first line that applies wins: the most precise come first. A code that is not known keeps its own text.
 */
export const PUBLISHERS = Object.freeze([
  ['Tiingo', 'tiingo'], ['FMP', '(?:^|[_:])fmp'], ['Twelve Data', 'twelve[_-]data'], ['EODHD', 'eodhd'], ['Polygon', 'polygon'], ['Finnhub', 'finnhub'], ['Alpha Vantage', 'alpha[_-]vantage'],
  ['Yahoo Finance', 'yahoo|chart-json|^quotes_fallback'], ['Stooq', 'stooq'], ['Frankfurter', 'frankfurter'], ['ECB', '(?:^|[_:])ecb'], ['US Treasury', 'treasury'], ['FRED', '(?:^|[_:])fred'],
  ['Eurostat', 'eurostat'], ['EIA', '(?:^|[_:])eia'], ['OECD', 'oecd'], ['World Bank', 'world-bank'], ['IMF', '(?:^|:)imf'], ['BIS', '(?:^|:)bis'], ['BLS', '(?:^|:)bls'], ['INSEE', 'insee'], ['New York Fed', 'ny-fed'],
  ['CoinGecko', 'coingecko'], ['GDELT', 'gdelt'], ['info-financiere.gouv.fr', 'esef:[A-Z]{3}:DILA-'], ['filings.xbrl.org', 'esef'], ['SEC EDGAR', 'edgar'], ['SEC', '(?:^|[_:])sec(?:[_:-]|$)'], ['AMF BDIF', 'bdif'], ['AMF', '(?:^|[_:])amf'], ['HATVP', 'hatvp'], ['US House Clerk', 'house_clerk'],
]);
const PATTERNS = PUBLISHERS.map(([name, pattern]) => [name, new RegExp(pattern)]);

/** `null`: not the code of a known publisher. A code may join two of them with `+`. @param {unknown} code */
export function publisherOf(code) {
  const text = String(code ?? ''); if (!/^[a-z][\w.:+/-]*$/.test(text) || text.includes('//')) return null; // a name already
  const names = text.split('+').map((part) => PATTERNS.find(([, pattern]) => pattern.test(part))?.[0] ?? null);
  return names.every(Boolean) ? [...new Set(names)].join(' + ') : null;
}
