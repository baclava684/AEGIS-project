-- Rollback migration 026.
DROP INDEX IF EXISTS idx_quote_consensus_date;
DROP TABLE IF EXISTS quote_consensus;
DROP INDEX IF EXISTS idx_quote_obs_provider;
DROP INDEX IF EXISTS idx_quote_obs_ticker_date;
DROP TABLE IF EXISTS quote_observations;
DROP TABLE IF EXISTS provider_hourly_usage;
DROP INDEX IF EXISTS idx_http_cache_provider;
DROP TABLE IF EXISTS http_cache;
DROP TABLE IF EXISTS provider_metrics;
