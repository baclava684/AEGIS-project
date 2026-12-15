import { isValidCivilDate } from '../engine/marketQuotes.js';

const WINDOW_SIZE = 5000;
const STATUSES = ['discovered','fetch_failed','parse_failed','no_usable_rows','parsed'];
const invalid = () => { throw Object.assign(new Error('Filtres de diagnostic SEC invalides.'),{statusCode:400}); };

/** Une seule lecture bornée, indexée par rowid : jamais de COUNT global de l’historique. */
export function getSecDiagnostics(db, options = {}) {
  const allowed=['limit','offset','before_id','ticker','status','accession_number','from_date','to_date'];
  if (Object.keys(options).some((key)=>!allowed.includes(key))) invalid();
  const integer=(value, fallback, min, max)=>{
    if(value===undefined)return fallback;
    if(!/^[0-9]+$/.test(String(value)))invalid();
    const n=Number(value);
    if(!Number.isSafeInteger(n)||n<min||n>max)invalid();
    return n;
  };
  const limit=integer(options.limit,50,1,200);
  const offset=integer(options.offset,0,0,WINDOW_SIZE);
  const beforeId=integer(options.before_id,null,1,Number.MAX_SAFE_INTEGER);
  const {status,accession_number:accession,from_date:fromDate,to_date:toDate}=options;
  if(options.ticker!==undefined && typeof options.ticker!=='string')invalid();
  const ticker=options.ticker?.toUpperCase();
  if ((ticker!==undefined && !/^[A-Z0-9.^_-]{1,24}$/.test(ticker))
    || (status!==undefined && !STATUSES.includes(status))
    || (accession!==undefined && !/^\d{10}-\d{2}-\d{6}$/.test(accession))
    || (fromDate!==undefined && !isValidCivilDate(fromDate))
    || (toDate!==undefined && !isValidCivilDate(toDate))
    || (fromDate && toDate && fromDate>toDate)) invalid();
  const candidates=db.prepare(`SELECT rowid AS observation_id,* FROM sec_filing_observations
    ${beforeId===null?'':'WHERE rowid < ?'} ORDER BY rowid DESC LIMIT ?`)
    .all(...(beforeId===null?[WINDOW_SIZE+1]:[beforeId,WINDOW_SIZE+1]));
  const window=candidates.slice(0,WINDOW_SIZE);
  // Filtres appliqués dans la fenêtre bornée, pas sur un historique prétendument complet.
  const matches=window.filter((r)=>(ticker===undefined || r.ticker.toUpperCase()===ticker)
    && (status===undefined || r.status===status) && (accession===undefined || r.accession_number===accession)
    && (!fromDate || r.observed_at.slice(0,10)>=fromDate) && (!toDate || r.observed_at.slice(0,10)<=toDate));
  const counts=Object.fromEntries(STATUSES.map((key)=>[key,0]));
  for(const row of matches)counts[row.status]++;
  const truncated=candidates.length>WINDOW_SIZE;
  return {
    data:matches.slice(offset,offset+limit),
    pagination:{limit,offset,total_in_window:matches.length,has_more_in_window:offset+limit<matches.length},
    coverage:{scope:'bounded_storage_window',order:'storage_id_desc',window_limit:WINDOW_SIZE,scanned:window.length,
      history_truncated:truncated,next_before_id:truncated?window.at(-1).observation_id:null,
      complete_market_coverage:false},
    summary:{observations:matches.length,distinct_filings:new Set(matches.map((r)=>`${r.cik}:${r.accession_number}`)).size,
      attempts:new Set(matches.map((r)=>r.attempt_id)).size,counts_by_status:counts},
    filters:{ticker:ticker??null,status:status??null,accession_number:accession??null,from_date:fromDate??null,to_date:toDate??null,before_id:beforeId},
    warnings:['Diagnostic local de passages, pas une mesure de couverture SEC exhaustive.',
      'Les filtres et compteurs portent uniquement sur la fenêtre de stockage parcourue ; poursuivre avec next_before_id si elle est tronquée.',
      'no_usable_rows ne prouve pas une absence de transaction ; parsed compte une extraction, pas de nouvelles lignes financières.',
      'from_date et to_date filtrent la découverte locale observed_at (UTC), pas le dépôt ou la transaction.'],
  };
}
