-- Migration 026 : Data Fabric ultime (télémétrie fiabilité, cache HTTP conditionnel,
-- observations multi-sources, consensus de cours, quotas horaires).
-- Zéro donnée fabriquée ; aucune URL avec jeton de requête n'est stockée dans http_cache.

CREATE TABLE IF NOT EXISTS provider_metrics (
  provider_id TEXT PRIMARY KEY,
  requests_total INTEGER NOT NULL DEFAULT 0 CHECK (requests_total >= 0),
  requests_ok INTEGER NOT NULL DEFAULT 0 CHECK (requests_ok >= 0),
  requests_error INTEGER NOT NULL DEFAULT 0 CHECK (requests_error >= 0),
  requests_304 INTEGER NOT NULL DEFAULT 0 CHECK (requests_304 >= 0),
  requests_quota_blocked INTEGER NOT NULL DEFAULT 0 CHECK (requests_quota_blocked >= 0),
  ewma_latency_ms REAL CHECK (ewma_latency_ms IS NULL OR ewma_latency_ms >= 0),
  last_ok_at TEXT,
  last_error_at TEXT,
  last_error_code TEXT,
  last_http_status INTEGER,
  updated_at TEXT NOT NULL
);

-- Cache HTTP conditionnel (ETag / Last-Modified) pour économiser les quotas gratuits.
-- Clé = identifiant haché SHA-256 (jamais d'URL brute pouvant porter un secret).
CREATE TABLE IF NOT EXISTS http_cache (
  cache_key TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  status_code INTEGER NOT NULL CHECK (status_code BETWEEN 200 AND 299),
  content_type TEXT,
  body_text TEXT NOT NULL,
  cached_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_http_cache_provider ON http_cache(provider_id, expires_at);

-- Compteurs horaires additionnels (ex. Tiingo Starter : 50 req/heure).
-- Table dédiée pour conserver la migration 025 et son rollback intacts.
CREATE TABLE IF NOT EXISTS provider_hourly_usage (
  provider_id TEXT NOT NULL,
  hour_key TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  quota_limit INTEGER CHECK (quota_limit IS NULL OR quota_limit >= 0),
  last_request_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, hour_key)
);

-- Observations brutes multi-sources horodatées (provenance point-in-time & détection d'anomalies).
CREATE TABLE IF NOT EXISTS quote_observations (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL,
  quote_date TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  close REAL NOT NULL CHECK (close > 0),
  open REAL,
  high REAL,
  low REAL,
  volume INTEGER,
  currency TEXT,
  latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0),
  anomaly_flag TEXT CHECK (anomaly_flag IS NULL OR anomaly_flag IN ('outlier', 'stale', 'invalid', 'currency_mismatch')),
  deviation_bps REAL,
  retrieved_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quote_obs_ticker_date ON quote_observations(ticker, quote_date DESC);
CREATE INDEX IF NOT EXISTS idx_quote_obs_provider ON quote_observations(provider_id, retrieved_at DESC);

-- Synthèse de consensus multi-sources par titre et séance.
CREATE TABLE IF NOT EXISTS quote_consensus (
  ticker TEXT NOT NULL,
  quote_date TEXT NOT NULL,
  consensus_close REAL NOT NULL CHECK (consensus_close > 0),
  spread_bps REAL NOT NULL CHECK (spread_bps >= 0),
  providers_count INTEGER NOT NULL CHECK (providers_count >= 1),
  valid_count INTEGER NOT NULL CHECK (valid_count >= 0),
  outliers_count INTEGER NOT NULL CHECK (outliers_count >= 0),
  confidence REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  contributing_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('consensus', 'single_source', 'disputed')),
  computed_at TEXT NOT NULL,
  PRIMARY KEY (ticker, quote_date)
);

CREATE INDEX IF NOT EXISTS idx_quote_consensus_date ON quote_consensus(quote_date DESC);
