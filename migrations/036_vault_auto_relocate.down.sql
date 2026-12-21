-- Retour à 035 : la relocalisation automatique revient à la seule configuration serveur (VAULT_AUTO_RELOCATE).
ALTER TABLE vault_settings DROP COLUMN auto_relocate;
