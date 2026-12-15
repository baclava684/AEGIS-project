/** Tente un départ maintenant, sans réserver de créneaux futurs qui pourraient
 * se regrouper au réveil de plusieurs processus. Date future => attente conservatrice.
 * Le timeout/AbortSignal du client borne cette attente, y compris après recul d’horloge.
 */
export function trySecPermit(db,now=Date.now()) {
  if(!Number.isSafeInteger(now)||now<0)throw new Error('Horloge SEC invalide.');
  if(db.isTransaction)throw new Error('Quota SEC nécessite sa propre transaction.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row=db.prepare('SELECT next_allowed_ms FROM sec_request_quota WHERE id=1').get();
    const delay=row?Math.max(0,row.next_allowed_ms-now):0;
    if(!delay)db.prepare(`INSERT INTO sec_request_quota (id,next_allowed_ms) VALUES (1,?)
      ON CONFLICT(id) DO UPDATE SET next_allowed_ms=excluded.next_allowed_ms`).run(now+150);
    db.exec('COMMIT');
    return delay;
  }catch(err){db.exec('ROLLBACK');throw err;}
}
