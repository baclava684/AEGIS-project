-- Migration 032 : moniteurs de sortie de bande P10–P90, publications réglementaires (AMF) et santé des jobs.
-- Même reconstruction ordonnée que 018/019 : déclenchements sauvegardés, table enfant retirée avant la parente,
-- aucune suppression en cascade.
CREATE TABLE alert_events_032_backup AS SELECT * FROM alert_events;
DROP INDEX IF EXISTS idx_alert_events_owner;
DROP TABLE alert_events;

CREATE TABLE alert_rules_032 (
  id TEXT PRIMARY KEY,
  owner_key_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('price_change_pct', 'volume_ratio', 'price_cross', 'insider_filing', 'insider_cluster', 'political_transaction', 'disclosure_delay', 'dividend_event', 'forecast_band_exit', 'regulatory_publication', 'job_health')),
  ticker TEXT,
  params_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO alert_rules_032 SELECT id, owner_key_id, name, kind, ticker, params_json, active, created_at, updated_at FROM alert_rules;
DROP INDEX IF EXISTS idx_alert_rules_owner;
DROP TABLE alert_rules;
ALTER TABLE alert_rules_032 RENAME TO alert_rules;
CREATE INDEX idx_alert_rules_owner ON alert_rules(owner_key_id, active);

CREATE TABLE alert_events (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  owner_key_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  observation_date TEXT NOT NULL,
  triggered_at TEXT NOT NULL,
  measured_value REAL NOT NULL,
  threshold REAL NOT NULL,
  details_json TEXT NOT NULL,
  read_at TEXT,
  UNIQUE (rule_id, ticker, observation_date)
);
INSERT INTO alert_events SELECT id, rule_id, owner_key_id, ticker, observation_date, triggered_at, measured_value, threshold, details_json, read_at FROM alert_events_032_backup;
DROP TABLE alert_events_032_backup;
CREATE INDEX idx_alert_events_owner ON alert_events(owner_key_id, read_at, triggered_at);
