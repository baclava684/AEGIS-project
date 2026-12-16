-- Formulaire 4 : champs du schéma SEC ownership X0508 jusque-là ignorés (comparaison avec edgartools, MIT,
-- edgar/ownership/table_containers.py). Colonnes additives : les lignes existantes restent NULL (inconnu), jamais 0 ;
-- une réingestion du même dépôt les complète sans écraser une valeur connue.
ALTER TABLE insider_transactions ADD COLUMN security_title TEXT;
ALTER TABLE insider_transactions ADD COLUMN acquired_disposed TEXT CHECK (acquired_disposed IS NULL OR acquired_disposed IN ('A', 'D'));
ALTER TABLE insider_transactions ADD COLUMN transaction_timeliness TEXT CHECK (transaction_timeliness IS NULL OR transaction_timeliness IN ('E', 'L'));
ALTER TABLE insider_transactions ADD COLUMN deemed_execution_date TEXT;
ALTER TABLE insider_transactions ADD COLUMN equity_swap_involved INTEGER CHECK (equity_swap_involved IS NULL OR equity_swap_involved IN (0, 1));
ALTER TABLE insider_transactions ADD COLUMN nature_of_ownership TEXT;
ALTER TABLE insider_transactions ADD COLUMN conversion_or_exercise_price REAL;
ALTER TABLE insider_transactions ADD COLUMN exercise_date TEXT;
ALTER TABLE insider_transactions ADD COLUMN expiration_date TEXT;
ALTER TABLE insider_transactions ADD COLUMN underlying_security_title TEXT;
ALTER TABLE insider_transactions ADD COLUMN underlying_shares REAL;
ALTER TABLE insider_transactions ADD COLUMN footnotes_json TEXT;
