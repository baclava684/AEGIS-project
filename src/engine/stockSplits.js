/**
 * Stock splits (ADR-041): when the provider announces one AND the stored prices confirm its ratio, it is recorded, and what was written in the old shares follows.
 */

/** Closes are rounded: the ratio read from the prices and the announced one never match exactly. */
const TOLERANCE = 0.01;

/**
 * The announced splits that explain a change of the past prices: the most recent ones, whose product is the measured ratio. `null`: another cause, and nothing
 * but the prices may change.
 * @param {number} factor new price ÷ stored price, measured on days before the split
 * @param {Array<{ date: string, ratio: number }>} announced
 * @param {string} measuredOn last of the days on which the factor was measured
 */
export function splitsBehind(factor, announced, measuredOn) {
  const found = [];
  let product = 1;
  for (const split of [...(announced || [])].filter((s) => s.date > measuredOn && s.ratio > 0 && s.ratio !== 1).sort((a, b) => b.date.localeCompare(a.date))) {
    found.unshift(split);
    product *= split.ratio;
    if (Math.abs(factor * product - 1) <= TOLERANCE) return found;
  }
  return null;
}

/** Records a split. `false` when it is already known. */
export function recordSplit(db, { ticker, date, ratio, source, at }) {
  return db.prepare('INSERT OR IGNORE INTO stock_splits (ticker, ex_date, ratio, source, detected_at) VALUES (?, ?, ?, ?, ?)').run(ticker, date, ratio, source, at).changes === 1;
}

/**
 * A price of today in the shares of an earlier day, for a price that someone read on the market that day (a message).
 * @param {string} since day on which the price was read
 */
export function priceInSharesOf(db, ticker, since, price) {
  const rows = db.prepare('SELECT ratio FROM stock_splits WHERE ticker = ? AND ex_date > ?').all(ticker, String(since).slice(0, 10));
  return rows.length ? Number(rows.reduce((value, row) => value * row.ratio, price).toFixed(6)) : price;
}

/**
 * How many shares of today one share was, when AEGIS computed something from its stored prices (a forecast). Recording a split rewrites all of these prices at once: what counts
 * is the moment of the record, not the day on which the split takes effect, which may be later than the last price or earlier than a forecast made before the provider said so.
 * @param {string} computedAt moment of the computation
 */
export function sharesSince(db, ticker, computedAt) {
  return db.prepare('SELECT ratio FROM stock_splits WHERE ticker = ? AND julianday(detected_at) > julianday(?)').all(ticker, computedAt).reduce((product, row) => product * row.ratio, 1);
}

/** A price of today in the shares of a published forecast, which is never rewritten. */
export function priceInSharesOfForecast(db, forecast, price) {
  const shares = sharesSince(db, forecast.ticker, forecast.issued_at);
  return shares === 1 ? price : Number((price * shares).toFixed(6));
}

/** An amount per share published on a day (`from`), in the shares of a later day (`to`), or of today: after a split of 10 for 1, 12 per share is 1.2. */
export function inSharesOf(db, ticker, { value, from, to = '9999-12-31' }) {
  return db.prepare('SELECT ratio FROM stock_splits WHERE ticker = ? AND ex_date > ? AND ex_date <= ?').all(ticker, String(from).slice(0, 10), String(to).slice(0, 10))
    .reduce((amount, row) => amount / row.ratio, value);
}
