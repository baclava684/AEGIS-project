import { isEligibleIntelligenceSource, registerSourcePolicy } from './sourcePolicy.js';
import { isValidCivilDate, hasVerifiedClose } from './marketQuotes.js';

// Seule l'attestation AUTOMATIQUE (quoteHistory.attestClose) est apposée à l'instant même de la collecte :
// elle donne l'heure de collecte. Une attestation importée ou manuelle n'en dit rien (null).
const collectedAt = (r) => (typeof r.close_verification === 'string' && r.close_verification.startsWith('Barre journalière relevée auprès de') ? r.close_verified_at : null);

/** Classement descriptif local : même date, pas de seed/legacy ni données futures. */
export function computeMovers(db, { date = new Date().toISOString().slice(0, 10), limit = 20, country = null } = {}) {
  if (!isValidCivilDate(date) || !Number.isInteger(limit) || limit < 1 || limit > 100 || (country !== null && (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)))) throw new Error('Date, limite ou pays invalide.');
  registerSourcePolicy(db);
  const dates = db.prepare(`SELECT DISTINCT q.date FROM quotes_daily q JOIN companies c ON c.ticker=q.ticker WHERE q.date <= ?
    AND meridien_source_eligible(q.source)=1 ${country ? 'AND c.country=?' : ''} ORDER BY q.date DESC LIMIT 1`).get(...(country ? [date,country] : [date]));
  const asOf = dates?.date || null;
  const rows = asOf ? db.prepare(`
    SELECT q.*, c.name, c.currency, c.country,
      p.close AS previous_close, p.date AS previous_date, p.source AS previous_source,
      p.close_verified_at AS previous_verified_at, p.close_verification AS previous_verification
    FROM quotes_daily q JOIN companies c ON c.ticker=q.ticker
    LEFT JOIN quotes_daily p ON p.ticker=q.ticker AND p.date=(
      SELECT MAX(p2.date) FROM quotes_daily p2 WHERE p2.ticker=q.ticker AND p2.date<q.date
    )
    WHERE q.date=? AND meridien_source_eligible(q.source)=1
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
      source:r.source,previous_source:r.previous_source,
      retrieved_at:collectedAt(r),stored_at:r.created,updated_at:r.updated,retrieval_basis:collectedAt(r)?'automatic_close_attestation':'unknown',
      close_attested:currentAttested,previous_close_attested:previousAttested,
      comparison_attested:currentAttested&&previousAttested,
      comparison:'previous_available_observation_not_necessarily_previous_session',
    });
  }
  const rank = (values, fn) => [...values].sort((a, b) => fn(a, b) || a.ticker.localeCompare(b.ticker)).slice(0, limit);
  return {
    as_of: asOf, requested_date: date, universe: 'local_companies_non_demo',
    coverage: { observations: rows.length, comparable: data.length, excluded: rows.length - data.length, excluded_by_reason: excludedByReason, whole_market: false, source_policy:'exclude_marked_demo_unverified_or_blank_v1' },
    gainers: rank(data.filter((r) => r.change_pct > 0), (a,b) => b.change_pct-a.change_pct),
    losers: rank(data.filter((r) => r.change_pct < 0), (a,b) => a.change_pct-b.change_pct),
    active: rank(data.filter((r) => r.volume !== null), (a,b) => b.volume-a.volume),
    warnings: ['Classement local, pas un palmarès exhaustif du marché.', 'Une source sans marqueur de démonstration ou de rejet n’est pas pour autant certifiée ou validée indépendamment.', 'Variation brute non corrigée des splits/dividendes ; comparer les dates et sources.', 'Les dates de stockage/mise à jour ne prouvent pas une récupération externe ; retrieved_at reste null si inconnu.', 'Une attestation de la clôture courante ne vaut pas attestation de la comparaison ; vérifier les deux observations.', 'Volumes en titres, non en valeur ; pas de comparaison de liquidité économique entre titres.'],
  };
}
