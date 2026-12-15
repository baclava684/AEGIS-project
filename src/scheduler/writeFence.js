import { AsyncLocalStorage } from 'node:async_hooks';

const scope=new AsyncLocalStorage();
const installed=new WeakSet();
const quote=(name)=>`"${name.replaceAll('"','""')}"`;

/** Barrière SQLite locale : la vérification et la mutation partagent la transaction.
 * Hors handler scheduler, les contrôles d’authentification habituels restent responsables.
 * TEMP triggers : aucune modification du schéma persistant ou connexion externe protégée implicitement.
 */
export function installJobWriteFence(db) {
  if(installed.has(db))return;
  db.function('meridien_job_lease',()=>{
    const lease=scope.getStore();
    return lease?.db===db?JSON.stringify({job:lease.job,owner:lease.owner,acquired_at:lease.acquiredAt,valid:lease.isValid?lease.isValid():true}):null;
  });
  db.function('meridien_job_clock',()=>Date.now());
  const tables=db.prepare("SELECT name FROM main.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'job_locks'").all();
  let index=0;
  for(const {name} of tables)for(const operation of ['INSERT','UPDATE','DELETE']) {
    db.exec(`CREATE TEMP TRIGGER ${quote(`meridien_fence_${index++}`)} BEFORE ${operation} ON main.${quote(name)}
      WHEN meridien_job_lease() IS NOT NULL
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM job_locks
          WHERE json_extract(meridien_job_lease(),'$.valid')=1
            AND job=json_extract(meridien_job_lease(),'$.job')
            AND owner=json_extract(meridien_job_lease(),'$.owner')
            AND acquired_at=json_extract(meridien_job_lease(),'$.acquired_at')
            AND julianday(expires_at)*86400000.0-210866760000000.0 > meridien_job_clock()
        ) THEN RAISE(ABORT,'JOB_LEASE_LOST') END;
      END;`);
  }
  installed.add(db);
}

export function runWithJobLease(lease,handler) {return scope.run(lease,handler);}

/** Contrôle préalable pour les opérations non SQLite ; pas d’atomicité distante promise. */
export function assertCurrentJobLease() {
  const lease=scope.getStore();
  if(!lease)return;
  const row=lease.db.prepare('SELECT owner,acquired_at,expires_at FROM job_locks WHERE job=?').get(lease.job);
  if(!row||row.owner!==lease.owner||row.acquired_at!==lease.acquiredAt
    || !(Date.parse(row.expires_at)>Date.now()) || (lease.isValid&&!lease.isValid()))
    throw Object.assign(new Error('Bail du job perdu.'),{code:'JOB_LEASE_LOST'});
}
