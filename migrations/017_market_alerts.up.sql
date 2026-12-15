-- Alertes de marché (cahier des charges §5.5) : règles par clé API et déclenchements sans doublon.
-- Les déclenchements décrivent une observation ; ils n'affirment jamais une cause.
CREATE TABLE alert_rules (
  id TEXT PRIMARY KEY,
  owner_key_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('price_change_pct', 'volume_ratio', 'price_cross')),
  -- NULL = toutes les sociétés de la watchlist au moment de l'évaluation.
  ticker TEXT,
  params_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_alert_rules_owner ON alert_rules(owner_key_id, active);

CREATE TABLE alert_events (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  owner_key_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  -- Date de l'observation qui déclenche (cours), distincte de l'instant d'évaluation.
  observation_date TEXT NOT NULL,
  triggered_at TEXT NOT NULL,
  measured_value REAL NOT NULL,
  threshold REAL NOT NULL,
  details_json TEXT NOT NULL,
  read_at TEXT,
  -- Anti-doublon : une règle ne déclenche qu'une fois par titre et par observation.
  UNIQUE (rule_id, ticker, observation_date)
);
CREATE INDEX idx_alert_events_owner ON alert_events(owner_key_id, read_at, triggered_at);
