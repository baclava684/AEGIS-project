-- Séries macroéconomiques officielles (BCE, Eurostat, OCDE) stockées comme OBSERVATIONS brutes.
-- Volontairement séparées de `macro_signals` : la couche macro du score agrège tous les signaux ;
-- y verser taux, inflation ou indicateurs avancés changerait le score sans validation (même logique
-- qu'ADR-013). Ces séries servent l'API, les backtests et une future couche validée.
CREATE TABLE IF NOT EXISTS macro_observations (
  id TEXT PRIMARY KEY,
  series_id TEXT NOT NULL CHECK (length(series_id) BETWEEN 1 AND 64),
  provider TEXT NOT NULL CHECK (provider IN ('ecb', 'eurostat', 'oecd')),
  label TEXT NOT NULL,
  unit TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('D', 'B', 'M', 'Q', 'A')),
  period TEXT NOT NULL,
  period_date TEXT NOT NULL CHECK (period_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  value REAL NOT NULL,
  source_url TEXT NOT NULL,
  licence TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE (series_id, period)
);
CREATE INDEX IF NOT EXISTS idx_macro_observations_series_date ON macro_observations (series_id, period_date DESC);
