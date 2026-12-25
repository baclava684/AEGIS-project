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

/**
 * Records a split. `false` when it is already known. A split measured on the prices replaces the same one taken for an earlier one (`earlier:`): a provider can announce it
 * on its day, and restate its prices only the day after.
 */
export function recordSplit(db, { ticker, date, ratio, source, at }) {
  return db.prepare(`INSERT INTO stock_splits (ticker, ex_date, ratio, source, detected_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(ticker, ex_date) DO UPDATE SET ratio = excluded.ratio, source = excluded.source, detected_at = excluded.detected_at
    WHERE stock_splits.source LIKE 'earlier:%' AND excluded.source NOT LIKE 'earlier:%'`).run(ticker, date, ratio, source, at).changes === 1;
}

/**
 * A price of today in the shares of an earlier day, for a price that someone read on the market that day (a message).
 * @param {string} since day on which the price was read
 */
export function priceInSharesOf(db, ticker, since, price) {
  const rows = db.prepare('SELECT ratio FROM stock_splits WHERE ticker = ? AND ex_date > ?').all(ticker, String(since).slice(0, 10));
  return rows.length ? Number(rows.reduce((value, row) => value * row.ratio, price).toFixed(6)) : price;
}

const productOf = (rows) => rows.reduce((product, row) => product * row.ratio, 1);

/**
 * How many shares of today one share of a published forecast is worth.
 * - Made after a split was recorded: nothing to convert, since the record rewrote every stored price at once.
 *   The same for a split older than the first price that AEGIS stored (`earlier:`).
 * - Made before the day on which the split takes effect: in the old shares.
 * - Made between the two, on the very day most often: a live price was already in the new shares, a stored one still in the old ones. The dates cannot tell, the reference price
 *   of the forecast does: it is near the price of that day in one of the two units.
 * @param {{ ticker: string, issued_at: string, reference_price?: number | null }} forecast
 */
export function sharesSince(db, { ticker, issued_at: issuedAt, reference_price: reference }) {
  const rows = db.prepare("SELECT ex_date, ratio FROM stock_splits WHERE ticker = ? AND julianday(detected_at) > julianday(?) AND source NOT LIKE 'earlier:%'").all(ticker, issuedAt);
  const day = String(issuedAt).slice(0, 10);
  const before = productOf(rows.filter((row) => row.ex_date > day));
  const unsure = productOf(rows.filter((row) => row.ex_date <= day));
  if (unsure === 1) return before;
  const close = db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1').get(ticker, day)?.close;
  if (!close || !(Number(reference) > 0)) return before * unsure;
  const seen = Math.log(Number(reference) / (close * before));
  return Math.abs(seen) < Math.abs(seen - Math.log(unsure)) ? before : before * unsure;
}

/** A price of today in the shares of a published forecast, which is never rewritten. */
export function priceInSharesOfForecast(db, forecast, price) {
  const shares = sharesSince(db, forecast);
  return shares === 1 ? price : Number((price * shares).toFixed(6));
}

/** An amount per share published on a day (`from`), in the shares of a later day (`to`), or of today: after a split of 10 for 1, 12 per share is 1.2.
 * A line that moves a history of prices from pence to pounds is no split: the accounts were never in pence. */
export function inSharesOf(db, ticker, { value, from, to = '9999-12-31' }) {
  return db.prepare("SELECT ratio FROM stock_splits WHERE ticker = ? AND ex_date > ? AND ex_date <= ? AND source NOT LIKE 'unit:%'").all(ticker, String(from).slice(0, 10), String(to).slice(0, 10))
    .reduce((amount, row) => amount / row.ratio, value);
}
