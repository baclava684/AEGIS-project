-- Retour à 032 : seul l'historique des opérations est perdu (aucune donnée de marché).
DROP INDEX IF EXISTS idx_operation_runs_active;
DROP INDEX IF EXISTS idx_operation_runs_operation;
DROP TABLE IF EXISTS operation_runs;
