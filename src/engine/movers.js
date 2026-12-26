import { isEligibleIntelligenceSource, registerSourcePolicy } from './sourcePolicy.js';
import { isValidCivilDate, hasVerifiedClose } from './marketQuotes.js';
import { withoutDividend } from './dividends.js';

// Seule l'attestation AUTOMATIQUE (quoteHistory.attestClose) est apposée à l'instant même de la collecte :
// elle donne l'heure de collecte. Une attestation importée ou manuelle n'en dit rien (null).
const collectedAt = (r) => (typeof r.close_verification === 'string' && /^(?:Daily bar retrieved from|Barre journalière relevée auprès de) /.test(r.close_verification) ? r.close_verified_at : null);

/** Money exchanged during the session. By the number of shares, a stock at two cents came before the largest companies. */
const tradedValue = ({ volume, close }) => (volume !== null && volume >= 0 && Number.isFinite(volume * close) ? Math.round(volume * close) : null);
/** The currency of most of the stocks: the money exchanged in two currencies does not compare. */
function mainCurrency(rows) {
  const counted = Map.groupBy(rows, (r) => r.currency); return [...counted.keys()].sort((a, b) => counted.get(b).length - counted.get(a).length)[0] ?? null;
}

/** Classement descriptif local : même date, pas de seed/legacy ni données futures. */
export function computeMovers(db, { date = new Date().toISOString().slice(0, 10), limit = 20, country = null } = {}) {
  if (!isValidCivilDate(date) || !Number.isInteger(limit) || limit < 1 || limit > 100 || (country !== null && (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)))) throw new Error('Invalid date, limit or country.');
  registerSourcePolicy(db);
  // One look-up per company in the index (ticker, date). A search by date alone would read every bar of every stock: no index starts with the date.
  const lastDates = db.prepare(`SELECT (SELECT q.date FROM quotes_daily q WHERE q.ticker=c.ticker AND q.date<=?
    AND aegis_source_eligible(q.source)=1 ORDER BY q.date DESC LIMIT 1) AS last FROM companies c ${country ? 'WHERE c.country=?' : ''}`)
    .all(...(country ? [date, country] : [date])).map((r) => r.last).filter(Boolean).sort().reverse();
  // The latest date that at least half of the stocks have reached. The very latest one would leave the followed stocks alone all day long, as only they get the price of the day.
  const asOf = lastDates[Math.ceil(lastDates.length / 2) - 1] ?? null;
  const rows = asOf ? db.prepare(`
    SELECT q.*, c.name, c.currency, c.country,
      p.close AS previous_close, p.date AS previous_date, p.source AS previous_source,
      p.close_verified_at AS previous_verified_at, p.close_verification AS previous_verification
    FROM companies c CROSS JOIN quotes_daily q ON q.ticker=c.ticker
    LEFT JOIN quotes_daily p ON p.ticker=q.ticker AND p.date=(
      SELECT MAX(p2.date) FROM quotes_daily p2 WHERE p2.ticker=q.ticker AND p2.date<q.date
    )
    WHERE q.date=? AND aegis_source_eligible(q.source)=1
    ${country ? 'AND c.country=?' : ''}
    ORDER BY q.ticker
  `).all(...(country ? [asOf, country] : [asOf])) : [];
  const excludedByReason={invalid_current_close:0,invalid_previous_close:0,inadmissible_previous_source:0,non_finite_change:0};
  const data=[];
  for(const r of rows) {
    let reason=null;
    if(!Number.isFinite(r.close) || r.close<=0)reason='invalid_current_close';
    else if(!Number.isFinite(r.previous_close) || r.previous_close<=0)reason='invalid_previous_close';
    else if(!isEligibleIntelligenceSource(r.previous_source))reason='inadmissible_previous_source';
    const changePct=reason===null ? (r.close/r.previous_close-1)*100 : null;
    if(reason===null && !Number.isFinite(changePct))reason='non_finite_change';
    if(reason!==null){excludedByReason[reason]++;continue;}
    const currentAttested=hasVerifiedClose(r);
    const previousAttested=hasVerifiedClose({ticker:r.ticker,date:r.previous_date,close:r.previous_close,source:r.previous_source,close_verified_at:r.previous_verified_at,close_verification:r.previous_verification});
    data.push({
      ticker:r.ticker,name:r.name,country:r.country,currency:r.currency,
      date:r.date,previous_date:r.previous_date,close:r.close,previous_close:r.previous_close,
      change_pct:changePct,volume:Number.isFinite(r.volume)&&r.volume>=0?r.volume:null,
      traded_value:tradedValue(r),
      source:r.source,previous_source:r.previous_source,
      retrieved_at:collectedAt(r),stored_at:r.created,updated_at:r.updated,retrieval_basis:collectedAt(r)?'automatic_close_attestation':'unknown',
      close_attested:currentAttested,previous_close_attested:previousAttested,
      comparison_attested:currentAttested&&previousAttested,
      comparison:'previous_available_observation_not_necessarily_previous_session',
    });
  }
  const rank = (values, fn) => [...values].sort((a, b) => fn(a, b) || a.ticker.localeCompare(b.ticker)).slice(0, limit)
    .map((r) => ({ ...r, dividend: withoutDividend(db, r.ticker, r.previous_date, r.date, r) }));
  const main = mainCurrency(data);
  return {
    as_of: asOf, more_recent: lastDates.filter((last) => last > asOf).length, requested_date: date, universe: 'local_companies_non_demo',
    coverage: { observations: rows.length, comparable: data.length, excluded: rows.length - data.length, excluded_by_reason: excludedByReason, whole_market: false, source_policy:'exclude_marked_demo_unverified_or_blank_v1' },
    gainers: rank(data.filter((r) => r.change_pct > 0), (a,b) => b.change_pct-a.change_pct),
    losers: rank(data.filter((r) => r.change_pct < 0), (a,b) => a.change_pct-b.change_pct),
    active: rank(data.filter((r) => r.traded_value !== null && r.currency === main), (a,b) => b.traded_value-a.traded_value), active_currency: main,
    warnings: ['Local ranking, not an exhaustive market league table.', 'A source without a demo or rejection marker is not thereby certified or independently validated.', 'Raw change not corrected for splits/dividends; compare the dates and sources.', 'Storage and update dates do not prove when a price was collected: the collection time is missing when it is unknown.', 'Attestation of the current close does not amount to attestation of the comparison; check both observations.', 'Volumes in shares, not in value; no comparison of economic liquidity across securities.'],
  };
}
