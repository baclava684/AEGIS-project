-- Migration 038 : /health compte les cours de démonstration ou de provenance incertaine. Sans index, chaque calcul
-- relisait tout `quotes_daily` (≈ 0,2 s par comptage sur 700 000 lignes). Ces index partiels sont vides sur une base réelle.
CREATE INDEX IF NOT EXISTS idx_quotes_demo_source ON quotes_daily(source) WHERE source LIKE 'seed:%';
CREATE INDEX IF NOT EXISTS idx_quotes_legacy_source ON quotes_daily(source) WHERE source LIKE 'unverified:legacy%';
