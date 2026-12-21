# ADR-014 — Index du vault en cache validé par empreinte et resynchronisation silencieuse

- **Date** : 2026-12-21
- **Statut** : accepté
- **Périmètre** : `src/vault/vaultClient.js`, `src/vault/storage.js`

## Contexte

Sur la base réelle (528 sociétés, 2 186 notes), chaque démarrage prenait environ 22 s :
`syncAllFromDb()` réécrivait toutes les notes (champ `updated` modifié) et, pour chacune,
relisait, analysait puis réécrivait `vault_index.json` (1,1 Mo), soit un coût quadratique.
Profil CPU : `#saveIndex` 6,5 s, `#loadIndex` 4,6 s, renommages 3 s.

## Décision

1. La resynchronisation complète utilise `upsertNote(..., { skipUnchanged: true })` pour toutes
   les notes, y compris les actualités (option propagée par `#upsertWithDistinctName`). Une note
   dont le bloc AUTO et les métadonnées gérées sont inchangés n'est pas réécrite.
2. L'index est conservé en mémoire et validé à chaque lecture par l'empreinte du fichier
   (périphérique, inode, taille, mtime en ns — `FsVaultStorage.signature`). Toute écriture
   passe par un renommage atomique : un nouvel inode invalide le cache, y compris pour une
   écriture d'un autre processus (serveur MCP, édition manuelle). Le Mode 2 (REST) n'a pas
   d'empreinte et relit toujours l'index. Le cache est vidé sur toute erreur d'`upsertNote`.

## Conséquences

- Démarrage réel mesuré : 22 s → 1,9 s ; `syncAllFromDb` 18,2 s → 0,7 s ; zéro écriture de
  note lors d'une resynchronisation identique.
- Invariants inchangés : idempotence par `id`, blocs HUMAN intacts, verrou inter-processus.
- Test : `tests/02-vault.test.js` (resynchronisation sans écriture, cache invalidé par une
  réécriture externe ; le test échoue si la validation par empreinte est retirée).
