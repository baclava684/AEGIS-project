import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { normalizeSecTimestamp } from '../ingestion/secMetadata.js';

const DAY=86400000;
const fail=()=>{throw new Error('Paramètres de diagnostic de rétention invalides.');};
function ageSummary(rows,field,cutoff,end) {
  const result={examined:rows.length,older_than_threshold:cutoff===null?null:0,within_threshold:cutoff===null?null:0,future:0,unknown_timestamp:0};
  for(const row of rows) {
    let time;
    try {const timestamp=normalizeSecTimestamp(row[field]);time=timestamp===null?NaN:Date.parse(timestamp);}catch{time=NaN;}
    if(!Number.isFinite(time)){result.unknown_timestamp++;continue;}
    if(time>=end){result.future++;continue;}
    if(cutoff!==null)result[time<cutoff?'older_than_threshold':'within_threshold']++;
  }
  return result;
}

/** Aucun DELETE/VACUUM/checkpoint/migration : métriques SQLite et échantillons bornés. */
export function inspectRetention(db,{asOf=new Date().toISOString().slice(0,10),olderThanDays=null,sampleLimit=1000}={}) {
  if(!isValidCivilDate(asOf)||!Number.isInteger(sampleLimit)||sampleLimit<1||sampleLimit>5000
    || (olderThanDays!==null&&(!Number.isInteger(olderThanDays)||olderThanDays<1||olderThanDays>3650)))fail();
  const start=Date.parse(`${asOf}T00:00:00Z`),end=start+DAY;
  const cutoff=olderThanDays===null?null:start-olderThanDays*DAY;
  if(cutoff!==null&&!Number.isFinite(cutoff))fail();
  if(db.isTransaction)throw new Error('Le diagnostic nécessite sa propre transaction de lecture.');
  db.exec('BEGIN');
  try {
    const pageSize=db.prepare('PRAGMA page_size').get().page_size;
    const pageCount=db.prepare('PRAGMA page_count').get().page_count;
    const freePages=db.prepare('PRAGMA freelist_count').get().freelist_count;
    const hasTable=(name)=>Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
    const queueAvailable=hasTable('sec_filing_queue'),observationsAvailable=hasTable('sec_filing_observations');
    const queued=queueAvailable?db.prepare(`SELECT rowid,queued_at,state,
      EXISTS(SELECT 1 FROM companies c WHERE c.ticker=q.ticker AND c.watchlist=1) AS in_watchlist
      FROM sec_filing_queue q ORDER BY rowid ASC LIMIT ?`).all(sampleLimit+1):[];
    const observations=observationsAvailable?db.prepare(`SELECT o.rowid,o.observed_at,o.status,
      ${queueAvailable?`EXISTS(SELECT 1 FROM sec_filing_queue q WHERE o.cik<>'' AND length(o.cik)<=10 AND o.cik NOT GLOB '*[^0-9]*'
        AND q.cik=printf('%010d',CAST(o.cik AS INTEGER)) AND q.accession_number=o.accession_number)`:'0'} AS linked_to_queue
      FROM sec_filing_observations o ORDER BY o.rowid ASC LIMIT ?`).all(sampleLimit+1):[];
    const sampleQueue=queued.slice(0,sampleLimit),sampleObservations=observations.slice(0,sampleLimit);
    const byState={pending:0,needs_review:0,unknown:0};
    for(const row of sampleQueue)byState[Object.hasOwn(byState,row.state)?row.state:'unknown']++;
    const result={report_version:1,dry_run:true,rows_deleted:0,writes_performed:false,
      policy:{as_of_date_utc:asOf,as_of_end_exclusive:new Date(end).toISOString(),older_than_days:olderThanDays,threshold_at:cutoff===null?null:new Date(cutoff).toISOString(),approved_for_deletion:false},
      storage:{page_size_bytes:pageSize,page_count:pageCount,freelist_pages:freePages,allocated_bytes:pageSize*pageCount,
        reusable_bytes:pageSize*freePages,estimated_deletion_savings_bytes:null},
      sampling:{limit:sampleLimit,order:'oldest_storage_rows_not_oldest_dates',global_row_counts_computed:false},
      queue:{available:queueAvailable,examined:queueAvailable?sampleQueue.length:null,truncated:queueAvailable?queued.length>sampleLimit:null,by_state:queueAvailable?byState:null,
        in_watchlist:queueAvailable?sampleQueue.filter((row)=>row.in_watchlist).length:null,outside_watchlist:queueAvailable?sampleQueue.filter((row)=>!row.in_watchlist).length:null,
        age:queueAvailable?ageSummary(sampleQueue,'queued_at',cutoff,end):null,protected_from_deletion:true},
      observations:{available:observationsAvailable,examined:observationsAvailable?sampleObservations.length:null,truncated:observationsAvailable?observations.length>sampleLimit:null,
        age:observationsAvailable?ageSummary(sampleObservations,'observed_at',cutoff,end):null,linked_to_unfinished_queue:observationsAvailable&&queueAvailable?sampleObservations.filter((row)=>row.linked_to_queue).length:null,
        approved_for_deletion:0},
      warnings:['Simulation en lecture seule : aucun âge ne constitue une autorisation de suppression.',
        'La file pending/needs_review et ses traces liées sont nécessaires à la reprise ; un titre hors watchlist n’autorise pas leur effacement.',
        'Échantillons bornés par ordre de stockage, pas inventaire complet des plus anciennes dates ; aucune extrapolation de volume global.',
        'Les pages libres sont réutilisables par SQLite, pas une promesse d’espace disque récupéré ; aucun VACUUM ou checkpoint exécuté.',
        'Aucun contenu financier, identité de déclarant, contact ou détail d’audit n’est inclus.'],
    };
    db.exec('ROLLBACK');
    return result;
  }catch(err){db.exec('ROLLBACK');throw err;}
}

function size(filename) {
  try {return {present:true,bytes:fs.statSync(filename).size};}
  catch(err){return {present:err.code==='ENOENT'?false:null,bytes:err.code==='ENOENT'?0:null};}
}

/** Ouverture explicite readOnly ; ne charge pas .env et ne crée pas de base manquante. */
export function reportRetentionFile(dbPath,options={}) {
  if(typeof dbPath!=='string'||!dbPath||!fs.statSync(dbPath).isFile())throw new Error('Base existante requise.');
  const resolved=path.resolve(dbPath),db=new DatabaseSync(resolved,{readOnly:true});
  try {
    const report=inspectRetention(db,options);
    report.files={main:size(resolved),wal:size(`${resolved}-wal`),shared_memory:size(`${resolved}-shm`),snapshot_consistent_with_database:false};
    // La photographie filesystem peut évoluer indépendamment du snapshot SQL.
    return report;
  }finally{db.close();}
}
