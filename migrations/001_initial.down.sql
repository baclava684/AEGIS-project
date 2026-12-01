-- Migration 001 DOWN : Suppression propre de toutes les tables
PRAGMA foreign_keys = OFF;

DROP TABLE IF EXISTS journal_posts;
DROP TABLE IF EXISTS vault_queue;
DROP TABLE IF EXISTS access_requests;
DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS api_keys;
DROP TABLE IF EXISTS errors;
DROP TABLE IF EXISTS job_locks;
DROP TABLE IF EXISTS job_runs;
DROP TABLE IF EXISTS layer_weights;
DROP TABLE IF EXISTS lessons;
DROP TABLE IF EXISTS weekly_reports;
DROP TABLE IF EXISTS discord_forecasts;
DROP TABLE IF EXISTS contributors;
DROP TABLE IF EXISTS discord_sources;
DROP TABLE IF EXISTS macro_signals;
DROP TABLE IF EXISTS news;
DROP TABLE IF EXISTS strategy_runs;
DROP TABLE IF EXISTS strategies;
DROP TABLE IF EXISTS recommendations;
DROP TABLE IF EXISTS forecasts;
DROP TABLE IF EXISTS dividends;
DROP TABLE IF EXISTS earnings;
DROP TABLE IF EXISTS quotes_daily;
DROP TABLE IF EXISTS companies;
DROP TABLE IF EXISTS schema_migrations;

PRAGMA foreign_keys = ON;
