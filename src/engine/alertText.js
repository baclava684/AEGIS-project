/** What an alert measured, in a few words. A message sent outside has no page beside it: without its figures, it only says that something happened. */
/** Two decimals from 100 on, four below: a price of 1.2349 that has not reached 1.235 must not read as if it had. */
const number = (value) => (Number.isFinite(value) ? String(Number(value.toFixed(Math.abs(value) >= 100 ? 2 : 4))) : 'not known');
const signed = (value) => (Number.isFinite(value) ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)} %` : 'not known');
/** The first three, and how many there are after them: `total`, since the event itself keeps twenty at most. */
const some = (list, tell, total = list?.length ?? 0, most = 3) => `${(list || []).slice(0, most).map(tell).join('; ')}${total > most ? `; and ${total - most} more` : ''}`;
const money = (amount, currency) => `${number(amount)}${currency ? ` ${currency}` : ''}`;
/** A stock falls by its dividend on the ex-dividend day: said, so that nobody looks for bad news. */
const dividend = ({ dividend: d }) => (d ? ` It went ex-dividend (${money(d.amount, d.currency)}): ${signed(d.change_excluding_pct)} without it.` : '');
const period = ({ from, to } = {}) => (from === to ? from : `${from} to ${to}`);
const range = ({ min, max, currency } = {}) => (min == null && max == null ? 'amount not given' : `${min == null ? '?' : number(min)} to ${max == null ? '?' : number(max)}${currency ? ` ${currency}` : ''}`);

const FACTS = {
  price_change_pct: (p, e) => `${signed(p.change_pct)}: ${number(p.close)} on ${e.date}, after ${number(p.previous_close)} on ${p.previous_date}.${dividend(p)} Threshold: ${number(p.threshold)} %.`,
  price_cross: (p, e) => `${number(p.close)} on ${e.date}, after ${number(p.previous_close)} on ${p.previous_date}.${dividend(p)} Level: ${number(p.threshold)}.`,
  volume_ratio: (p, e) => `Volume of ${e.date}: ${number(p.measured)} times the recent average, at a price of ${number(p.close)}. Threshold: ${number(p.threshold)}.`,
  forecast_band_exit: (p, e) => `${number(p.measured)} on ${e.date}, ${p.forecast.side} the interval of the ${p.forecast.horizon} forecast (${number(p.forecast.p10)} to ${number(p.forecast.p90)}).${dividend(p)} ${p.note}`,
  insider_filing: (p) => `${some(p.owners, (o) => `${o.name}${o.title ? ` (${o.title})` : ''}`, p.owner_count)}. Filed on ${period(p.filing_dates)}, for transactions of ${period(p.transaction_dates)}, codes ${p.codes.join(', ')}. ${p.note}`,
  political_transaction: (p, e) => `${some(p.disclosures, (d) => `${d.person}: ${d.transaction_type ?? 'transaction'} on ${d.transaction_date ?? 'a date not given'}, ${range(d.amount_range)}`, p.count)}. Published on ${e.date}. ${p.note}`,
  regulatory_publication: (p, e) => `${some(p.publications, (x) => x.title, p.count)}. Published on ${e.date}. ${p.note}`,
  dividend_event: (p) => `${p.amount === null ? some(p.sources, (s) => `${s.source}: ${money(s.amount, s.currency)}`) : money(p.amount, p.currency)}, ex-dividend on ${p.ex_date} (in ${p.days_until_ex} days). ${p.note}`,
  disclosure_delay: (p, e) => `${some(p.late, (l) => `${l.who}: ${l.delay_days} days`, p.count)}. Filed on ${e.date}. ${p.note}`,
};
FACTS.insider_cluster = FACTS.insider_filing;
const ON_PRICES = new Set(['price_change_pct', 'price_cross', 'volume_ratio', 'forecast_band_exit']);

/** @param {{ kind?: string, date?: string, summary?: string, payload?: any }} event */
export function alertFacts(event) {
  const complete = !ON_PRICES.has(event.kind) || Number.isFinite(event.payload?.close);
  try { if (FACTS[event.kind] && complete) return FACTS[event.kind](event.payload, event); } catch { /* an event recorded by an earlier version, without these details */ }
  if (event.summary && !event.summary.startsWith(`${event.kind} (`)) return String(event.summary);
  const { measured, threshold } = event.payload ?? {};
  return Number.isFinite(measured) ? `Measured ${number(measured)}, threshold ${number(threshold)}.` : 'Event detected.';
}
