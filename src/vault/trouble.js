/** Panne du vault ou de son dossier (codes `VAULT_*`, `EACCES`, `ENOSPC`…), hors arrêt demandé et hors erreur SQLite (`ERR_…`). */
export function isVaultTrouble(err) {
  return err?.code !== 'VAULT_SYNC_ABORTED' && /^(VAULT_[A-Z_]+|E[A-Z]+)$/.test(String(err?.code || ''));
}
