# ADR-002 : Synchronisation Obsidian, sections verrouillées et conflits

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
Le moteur doit enrichir automatiquement les fiches existantes sans jamais créer de doublon ni écraser les annotations personnelles de l'investisseur.

## Décision
1. Chaque entité possède un `id` global stable indexé dans `vault_index.json` (chemin → id → hash SHA-256). `upsertNote()` réutilise toujours le chemin existant pour cet `id`.
2. Chaque note sépare strictement `<!-- AUTO:START:* --> ... <!-- AUTO:END:* -->` et `<!-- HUMAN:START --> ... <!-- HUMAN:END -->`. Le moteur ne réécrit jamais hors bloc `AUTO`.
3. En cas de modification manuelle détectée dans un bloc `AUTO` (divergence de `auto_hash`), le contenu humain est sauvegardé dans `00_Inbox/conflicts/CONFLICT--*.md` sans aucune perte.
4. Si le vault est verrouillé ou indisponible, les écritures sont persistées dans `vault_queue` et rejouées au démarrage ou au cycle suivant.
