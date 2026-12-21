-- Migration 036 : relocalisation automatique du vault (Paramètres → Obsidian).
-- NULL = non surchargé (VAULT_AUTO_RELOCATE, puis activé). 1 : si le vault configuré est périmé (dossier
-- OneDrive/Dropbox/iCloud, absent, sans .obsidian) et qu'Obsidian déclare un seul vault correspondant
-- (marque Méridien ou même nom de dossier), Méridien s'y rattache seul ; 0 : jamais de changement automatique.
ALTER TABLE vault_settings ADD COLUMN auto_relocate INTEGER CHECK (auto_relocate IS NULL OR auto_relocate IN (0, 1));
