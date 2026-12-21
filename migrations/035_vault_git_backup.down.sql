-- Retour à 034 : le choix Git revient à la seule configuration serveur (.env).
ALTER TABLE vault_settings DROP COLUMN git_backup;
