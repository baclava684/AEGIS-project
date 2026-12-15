import { randomUUID } from 'node:crypto';

const error=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
const reasons=['source_recovered','parser_updated','manual_review_completed'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const integer=(value,fallback,max)=>{
  if(value===undefined)return fallback;
  if(!/^[0-9]+$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)>max)throw error(400,'Pagination SEC invalide.');
  return Number(value);
};

export function listSecQueue(db,options={}) {
  if(Object.keys(options).some((key)=>!['state','ticker','limit','offset','before_id'].includes(key)))throw error(400,'Filtre de file SEC inconnu.');
  const limit=integer(options.limit,25,100),offset=integer(options.offset,0,1000),beforeId=integer(options.before_id,null,Number.MAX_SAFE_INTEGER);
  if(limit<1 || beforeId===0)throw error(400,'Pagination SEC invalide.');
  if(options.ticker!==undefined && (typeof options.ticker!=='string'||!/^[A-Za-z0-9.^_-]{1,24}$/.test(options.ticker)))throw error(400,'Symbole SEC invalide.');
  if(options.state!==undefined&&!['pending','needs_review'].includes(options.state))throw error(400,'État de file SEC invalide.');
  const ticker=options.ticker?.toUpperCase();
  const candidates=db.prepare(`SELECT q.rowid AS queue_id,q.cik,q.accession_number,q.ticker,q.state,q.queued_at,
    q.attempt_count,q.failure_count,q.last_attempt_id,q.last_attempt_at,q.last_error_code,
    EXISTS(SELECT 1 FROM companies c WHERE c.ticker=q.ticker AND c.watchlist=1) AS in_watchlist
    FROM sec_filing_queue q ${beforeId===null?'':'WHERE q.rowid < ?'} ORDER BY q.rowid DESC LIMIT 1001`)
    .all(...(beforeId===null?[]:[beforeId]));
  const window=candidates.slice(0,1000);
  const rows=window.filter((row)=>(ticker===undefined||row.ticker.toUpperCase()===ticker)&&(options.state===undefined||row.state===options.state));
  return {data:rows.slice(offset,offset+limit),pagination:{limit,offset,total_in_window:rows.length,has_more_in_window:offset+limit<rows.length},
    coverage:{scope:'bounded_queue_window',scanned:window.length,history_truncated:candidates.length>1000,next_before_id:candidates.length>1000?window.at(-1).queue_id:null},
    warnings:['File locale de travail, pas une mesure de couverture SEC.','Les filtres et compteurs portent sur la fenêtre de 1000 entrées, pas sur toute la file.','Une remise en attente ne déclenche pas de téléchargement immédiat ni de correction financière.']};
}

/** Modification et audit STRICT dans la même transaction ; aucun réseau ni suppression. */
export function retrySecQueueEntry(db,body,actor) {
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some((key)=>!['cik','accession_number','expected_last_attempt_id','expected_failure_count','reason','confirm'].includes(key))
    || typeof body.cik!=='string'||!/^\d{1,10}$/.test(body.cik)||!/^\d{10}-\d{2}-\d{6}$/.test(body.accession_number)
    || typeof body.expected_last_attempt_id!=='string'||!uuid.test(body.expected_last_attempt_id)
    || !Number.isSafeInteger(body.expected_failure_count)||body.expected_failure_count<3
    || body.confirm!==true||!reasons.includes(body.reason))throw error(400,'Revue SEC invalide : confirmation et version du dépôt requises.');
  if(typeof actor!=='string'||!actor.trim()||actor.length>256)throw error(400,'Acteur de revue SEC requis.');
  const cik=body.cik.padStart(10,'0');
  db.exec('SAVEPOINT sec_queue_review');
  try {
    const row=db.prepare('SELECT * FROM sec_filing_queue WHERE cik=? AND accession_number=?').get(cik,body.accession_number);
    if(!row)throw error(404,'Dépôt absent de la file SEC.');
    if(row.state!=='needs_review'||row.last_attempt_id!==body.expected_last_attempt_id||row.failure_count!==body.expected_failure_count)throw error(409,'État SEC modifié : actualisez la file avant une nouvelle revue.');
    if(!db.prepare('SELECT 1 FROM companies WHERE ticker=? AND watchlist=1').get(row.ticker))throw error(409,'Titre hors watchlist : aucune remise en attente autorisée.');
    const updated=db.prepare(`UPDATE sec_filing_queue SET state='pending',failure_count=0,last_attempt_id=NULL,last_attempt_at=NULL,last_error_code=NULL
      WHERE cik=? AND accession_number=? AND state='needs_review' AND last_attempt_id=? AND failure_count=?`)
      .run(cik,body.accession_number,body.expected_last_attempt_id,body.expected_failure_count);
    if(updated.changes!==1)throw error(409,'État SEC modifié : actualisez la file.');
    const reviewId=randomUUID();
    // Ne pas utiliser l’audit best-effort : son échec doit annuler la remise en attente.
    db.prepare(`INSERT INTO audit_log (id,ts,actor,action,resource,correlation_id,details_json) VALUES (?,?,?,'sec_queue_retry',?,NULL,?)`)
      .run(reviewId,new Date().toISOString(),actor,`${cik}:${body.accession_number}`,JSON.stringify({reason:body.reason,previous_failure_count:row.failure_count,previous_attempt_id:row.last_attempt_id,previous_attempt_at:row.last_attempt_at,previous_error_code:row.last_error_code,attempt_count:row.attempt_count,ticker:row.ticker}));
    db.exec('RELEASE sec_queue_review');
    return {cik,accession_number:body.accession_number,state:'pending',review_id:reviewId,download_started:false};
  } catch(err) {db.exec('ROLLBACK TO sec_queue_review; RELEASE sec_queue_review');throw err;}
}
