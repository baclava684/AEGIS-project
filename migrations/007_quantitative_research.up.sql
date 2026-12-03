-- Registre de recherche durable : résultats négatifs et positifs restent consultables.
-- La promotion dans les modèles de production est volontairement hors de ce schéma.
CREATE TABLE research_experiments (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  dataset_version TEXT,
  data_cutoff TEXT,
  feature_configuration_json TEXT NOT NULL DEFAULT '{}',
  feature_definitions_json TEXT NOT NULL DEFAULT '{}',
  model_configuration_json TEXT NOT NULL DEFAULT '{}',
  hyperparameters_json TEXT NOT NULL DEFAULT '{}',
  training_methodology_json TEXT NOT NULL DEFAULT '{}',
  validation_methodology_json TEXT NOT NULL DEFAULT '{}',
  benchmark_results_json TEXT NOT NULL DEFAULT '{}',
  statistical_results_json TEXT NOT NULL DEFAULT '{}',
  compute_cost_ms REAL,
  final_decision TEXT NOT NULL DEFAULT 'pending',
  reproducibility_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  requested_by TEXT NOT NULL DEFAULT 'system',
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_research_experiments_ticker_created ON research_experiments(ticker, created_at DESC);
CREATE INDEX idx_research_experiments_status_created ON research_experiments(status, created_at DESC);
CREATE INDEX idx_research_experiments_dataset ON research_experiments(dataset_version, data_cutoff);

CREATE TABLE research_feature_catalog (
  feature_id TEXT PRIMARY KEY,
  definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE research_candidate_results (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL REFERENCES research_experiments(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL,
  feature_id TEXT NOT NULL REFERENCES research_feature_catalog(feature_id) ON DELETE RESTRICT,
  candidate_json TEXT NOT NULL,
  stages_json TEXT NOT NULL DEFAULT '[]',
  development_json TEXT NOT NULL DEFAULT '{}',
  out_of_sample_json TEXT NOT NULL DEFAULT '{}',
  statistical_json TEXT NOT NULL DEFAULT '{}',
  decision TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(experiment_id, candidate_id)
);
CREATE INDEX idx_research_candidates_experiment_decision ON research_candidate_results(experiment_id, decision, candidate_id);
CREATE INDEX idx_research_candidates_feature ON research_candidate_results(feature_id, created_at DESC);

CREATE TABLE research_feature_evaluations (
  experiment_id TEXT NOT NULL REFERENCES research_experiments(id) ON DELETE CASCADE,
  feature_id TEXT NOT NULL REFERENCES research_feature_catalog(feature_id) ON DELETE RESTRICT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  decision TEXT NOT NULL,
  evaluated_at TEXT NOT NULL,
  PRIMARY KEY(experiment_id, feature_id)
);
CREATE INDEX idx_research_feature_evaluations_feature ON research_feature_evaluations(feature_id, evaluated_at DESC);
