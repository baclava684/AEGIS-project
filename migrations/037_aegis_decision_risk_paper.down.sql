-- Retour à 036 : supprime décisions, politique de risque, portefeuille simulé et registre de modèles (données dérivées ou simulées).
DROP TABLE IF EXISTS model_registry;
DROP TABLE IF EXISTS risk_events;
DROP TABLE IF EXISTS paper_equity;
DROP TABLE IF EXISTS paper_dividends;
DROP TABLE IF EXISTS paper_positions;
DROP TABLE IF EXISTS paper_fills;
DROP TRIGGER IF EXISTS paper_order_events_no_delete;
DROP TRIGGER IF EXISTS paper_order_events_no_update;
DROP TABLE IF EXISTS paper_order_events;
DROP TABLE IF EXISTS paper_orders;
DROP TABLE IF EXISTS paper_portfolios;
DROP TABLE IF EXISTS risk_policies;
DROP TABLE IF EXISTS decision_records;
DROP TABLE IF EXISTS market_regimes;
