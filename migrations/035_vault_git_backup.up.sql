-- Migration 035 : choix de l'utilisateur pour l'historique Git du vault (Paramètres → Obsidian).
-- NULL = non surchargé (VAULT_GIT_BACKUP, puis 'ask'). 'ask' : aucun dépôt n'est créé sans accord ;
-- 'on' : création autorisée et versions enregistrées ; 'off' : aucun commit.
ALTER TABLE vault_settings ADD COLUMN git_backup TEXT CHECK (git_backup IS NULL OR git_backup IN ('ask', 'on', 'off'));
