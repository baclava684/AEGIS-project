/**
 * Base de connaissances persistante des recherches (SQLite, node:sqlite).
 *
 * Hypothèses, configurations, statuts, échecs, métriques, artefacts et accès
 * au holdout sont conservés. Les transitions sont journalisées : un candidat
 * généré n'est jamais confondu avec une expérience terminée ou validée.
 *
 * La base est indépendante de la base applicative AEGIS. Elle peut donc
 * vivre dans `data/research.db` sans modifier le schéma de production.
 *
 * @module engine/discovery/store
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalize, stableId } from './canonical.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS research_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  name TEXT,
  rows INTEGER NOT NULL,
  symbols INTEGER NOT NULL,
  start_date TEXT,
  end_date TEXT,
  quality_json TEXT NOT NULL,
  schema_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS features (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  family TEXT NOT NULL,
  version TEXT NOT NULL,
  formula TEXT NOT NULL,
  complexity REAL NOT NULL,
  definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_research_features_family ON features(family);
CREATE TABLE IF NOT EXISTS hypotheses (
  id TEXT PRIMARY KEY,
  statement TEXT NOT NULL,
  rationale TEXT,
  search_space_version TEXT,
  feature_ids_json TEXT NOT NULL,
  config_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  hypothesis_id TEXT,
  dataset_id TEXT NOT NULL,
  candidate_hash TEXT NOT NULL,
  config_json TEXT NOT NULL,
  seed INTEGER NOT NULL,
  stage TEXT NOT NULL,
  status TEXT NOT NULL,
  resource REAL,
  parent_id TEXT,
  code_commit TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  duration_ms REAL,
  metrics_json TEXT,
  objectives_json TEXT,
  validation_json TEXT,
  error TEXT,
  UNIQUE(dataset_id, candidate_hash, stage)
);
CREATE INDEX IF NOT EXISTS idx_experiments_status ON experiments(status, stage);
CREATE INDEX IF NOT EXISTS idx_experiments_dataset ON experiments(dataset_id, status);
CREATE TABLE IF NOT EXISTS experiment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id TEXT NOT NULL,
  status TEXT NOT NULL,
  at TEXT NOT NULL,
  details_json TEXT NOT NULL,
  FOREIGN KEY(experiment_id) REFERENCES experiments(id)
);
CREATE INDEX IF NOT EXISTS idx_experiment_events ON experiment_events(experiment_id, id);
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  experiment_id TEXT,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS holdout_access (
  dataset_id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL,
  accessed_at TEXT NOT NULL,
  status TEXT NOT NULL,
  result_json TEXT,
  error TEXT
);
CREATE TABLE IF NOT EXISTS research_notes (
  id TEXT PRIMARY KEY,
  experiment_id TEXT,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL,
  config_json TEXT NOT NULL,
  code_commit TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  summary_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_dataset ON runs(dataset_id, created_at);
CREATE TABLE IF NOT EXISTS checkpoints (
  run_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(run_id, key),
  FOREIGN KEY(run_id) REFERENCES runs(id)
);
`;

function parseJson(text, fallback = null) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

export class ResearchStore {
  constructor(filePath, { clock = null } = {}) {
    this.filePath = filePath;
    this.clock = clock || (() => new Date().toISOString());
    if (filePath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec('PRAGMA busy_timeout = 5000;'); // first: the next line needs a lock, and must wait for it
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    this.setMeta('schema_version', '1');
    this.setMeta('engine', 'aegis-discovery');
  }

  now() { return this.clock(); }
  close() { if (this.db?.isOpen) this.db.close(); }

  setMeta(key, value) {
    this.db.prepare('INSERT INTO research_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  }

  getMeta(key) {
    return this.db.prepare('SELECT value FROM research_meta WHERE key=?').get(key)?.value ?? null;
  }

  saveDataset({ id, hash, name = null, rows, symbols, startDate = null, endDate = null, quality = {}, schema = {} }) {
    const existing = this.db.prepare('SELECT id FROM datasets WHERE id=?').get(id);
    this.db.prepare(`INSERT INTO datasets(id,hash,name,rows,symbols,start_date,end_date,quality_json,schema_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET quality_json=excluded.quality_json, schema_json=excluded.schema_json`)
      .run(id, hash, name, rows, symbols, startDate, endDate, canonicalize(quality), canonicalize(schema), this.now());
    return { id, created: !existing };
  }

  getDataset(id) {
    const row = this.db.prepare('SELECT * FROM datasets WHERE id=?').get(id);
    if (!row) return null;
    return { ...row, quality: parseJson(row.quality_json, {}), schema: parseJson(row.schema_json, {}) };
  }

  saveFeature(definition) {
    const id = definition.id;
    const result = this.db.prepare(`INSERT OR IGNORE INTO features(id,name,family,version,formula,complexity,definition_json,created_at)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, definition.name, definition.family, definition.version, definition.formula, definition.complexity || 1, canonicalize({
        id: definition.id,
        name: definition.name,
        family: definition.family,
        version: definition.version,
        formula: definition.formula,
        inputs: definition.inputs,
        lookback: definition.lookback,
        params: definition.params,
        complexity: definition.complexity,
      }), this.now());
    return { id, created: result.changes > 0 };
  }

  saveFeatures(definitions) {
    let created = 0;
    this.db.exec('BEGIN');
    try {
      for (const definition of definitions) if (this.saveFeature(definition).created) created += 1;
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return { total: definitions.length, created };
  }

  createHypothesis({ id = null, statement, rationale = null, searchSpaceVersion = null, featureIds = [], config = {}, status = 'proposed' }) {
    const hypothesisId = id || stableId('hyp', { statement, featureIds, config });
    const existing = this.db.prepare('SELECT id FROM hypotheses WHERE id=?').get(hypothesisId);
    this.db.prepare(`INSERT INTO hypotheses(id,statement,rationale,search_space_version,feature_ids_json,config_json,status,created_at)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status`)
      .run(hypothesisId, statement, rationale, searchSpaceVersion, canonicalize(featureIds), canonicalize(config), status, this.now());
    return { id: hypothesisId, created: !existing };
  }

  createExperiment({
    hypothesisId = null,
    datasetId,
    candidateHash,
    config,
    seed,
    stage = 'validation',
    resource = null,
    parentId = null,
    codeCommit = null,
  }) {
    const id = stableId('exp', { datasetId, candidateHash, stage, seed });
    const existing = this.db.prepare('SELECT * FROM experiments WHERE id=?').get(id);
    if (existing) return { id, created: false, experiment: this.getExperiment(id) };
    const now = this.now();
    this.db.prepare(`INSERT INTO experiments(id,hypothesis_id,dataset_id,candidate_hash,config_json,seed,stage,status,resource,parent_id,code_commit,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, hypothesisId, datasetId, candidateHash, canonicalize(config), seed, stage, 'generated', resource, parentId, codeCommit, now);
    this.recordEvent(id, 'generated', { stage, resource });
    return { id, created: true, experiment: this.getExperiment(id) };
  }

  recordEvent(experimentId, status, details = {}) {
    this.db.prepare('INSERT INTO experiment_events(experiment_id,status,at,details_json) VALUES (?,?,?,?)')
      .run(experimentId, status, this.now(), canonicalize(details));
  }

  markLaunched(experimentId, { resource = null, codeCommit = null } = {}) {
    const now = this.now();
    const result = this.db.prepare(`UPDATE experiments SET status='launched', started_at=COALESCE(started_at,?), resource=COALESCE(?,resource), code_commit=COALESCE(?,code_commit) WHERE id=? AND status IN ('generated','launched')`)
      .run(now, resource, codeCommit, experimentId);
    if (result.changes) this.recordEvent(experimentId, 'launched', { resource });
    return result.changes > 0;
  }

  markCompleted(experimentId, { metrics = {}, objectives = {}, validation = {}, resource = null } = {}) {
    const now = this.now();
    const row = this.db.prepare('SELECT started_at FROM experiments WHERE id=?').get(experimentId);
    const duration = row?.started_at ? Math.max(0, Date.parse(now) - Date.parse(row.started_at)) : null;
    const result = this.db.prepare(`UPDATE experiments SET status='completed', ended_at=?, duration_ms=?, metrics_json=?, objectives_json=?, validation_json=?, resource=COALESCE(?,resource), error=NULL WHERE id=?`)
      .run(now, duration, canonicalize(metrics), canonicalize(objectives), canonicalize(validation), resource, experimentId);
    if (result.changes) this.recordEvent(experimentId, 'completed', { duration_ms: duration, resource });
    return result.changes > 0;
  }

  markFailed(experimentId, error) {
    const now = this.now();
    const result = this.db.prepare(`UPDATE experiments SET status='failed', ended_at=?, error=? WHERE id=?`)
      .run(now, String(error?.message || error), experimentId);
    if (result.changes) this.recordEvent(experimentId, 'failed', { error: String(error?.message || error) });
    return result.changes > 0;
  }

  markPruned(experimentId, { resource = null, reason = 'successive_halving' } = {}) {
    const now = this.now();
    const result = this.db.prepare(`UPDATE experiments SET status='pruned', ended_at=?, resource=COALESCE(?,resource), error=? WHERE id=?`)
      .run(now, resource, reason, experimentId);
    if (result.changes) this.recordEvent(experimentId, 'pruned', { resource, reason });
    return result.changes > 0;
  }

  setStatus(experimentId, status, details = {}) {
    if (!['validated', 'rejected', 'archived'].includes(status)) throw new RangeError(`Unknown research status: ${status}`);
    const result = this.db.prepare('UPDATE experiments SET status=? WHERE id=?').run(status, experimentId);
    if (result.changes) this.recordEvent(experimentId, status, details);
    return result.changes > 0;
  }

  createRun({ id, datasetId, config, codeCommit = null, status = 'running' }) {
    const now = this.now();
    const existing = this.db.prepare('SELECT id FROM runs WHERE id=?').get(id);
    this.db.prepare(`INSERT INTO runs(id,dataset_id,config_json,code_commit,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at`)
      .run(id, datasetId, canonicalize(config), codeCommit, status, now, now);
    return { id, created: !existing };
  }

  updateRun(id, { status = null, summary = null } = {}) {
    const current = this.db.prepare('SELECT status, summary_json FROM runs WHERE id=?').get(id);
    if (!current) return false;
    const result = this.db.prepare('UPDATE runs SET status=?, summary_json=?, updated_at=? WHERE id=?')
      .run(status || current.status, summary === null ? current.summary_json : canonicalize(summary), this.now(), id);
    return result.changes > 0;
  }

  getRun(id) {
    const row = this.db.prepare('SELECT * FROM runs WHERE id=?').get(id);
    if (!row) return null;
    return { ...row, config: parseJson(row.config_json, {}), summary: parseJson(row.summary_json, null) };
  }

  listRuns(datasetId = null) {
    const rows = datasetId
      ? this.db.prepare('SELECT id FROM runs WHERE dataset_id=? ORDER BY created_at, id').all(datasetId)
      : this.db.prepare('SELECT id FROM runs ORDER BY created_at, id').all();
    return rows.map((row) => this.getRun(row.id));
  }

  saveCheckpoint(runId, key, value) {
    this.db.prepare(`INSERT INTO checkpoints(run_id,key,value_json,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(run_id,key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`)
      .run(runId, key, canonicalize(value), this.now());
  }

  getCheckpoint(runId, key) {
    const row = this.db.prepare('SELECT value_json FROM checkpoints WHERE run_id=? AND key=?').get(runId, key);
    return row ? parseJson(row.value_json, null) : null;
  }

  listCheckpoints(runId) {
    return Object.fromEntries(this.db.prepare('SELECT key,value_json FROM checkpoints WHERE run_id=? ORDER BY key').all(runId)
      .map((row) => [row.key, parseJson(row.value_json, null)]));
  }

  getExperiment(id) {
    const row = this.db.prepare('SELECT * FROM experiments WHERE id=?').get(id);
    if (!row) return null;
    return {
      ...row,
      config: parseJson(row.config_json, {}),
      metrics: parseJson(row.metrics_json, null),
      objectives: parseJson(row.objectives_json, null),
      validation: parseJson(row.validation_json, null),
    };
  }

  findByCandidateHash(datasetId, candidateHash, stage = 'validation') {
    const row = this.db.prepare('SELECT id FROM experiments WHERE dataset_id=? AND candidate_hash=? AND stage=?').get(datasetId, candidateHash, stage);
    return row ? this.getExperiment(row.id) : null;
  }

  countSearchTrials(datasetId) {
    return this.db.prepare("SELECT COUNT(DISTINCT candidate_hash) AS n FROM experiments WHERE dataset_id=? AND stage LIKE 'search:%'").get(datasetId).n;
  }

  countExperiments({ datasetId = null } = {}) {
    if (datasetId) return this.db.prepare('SELECT COUNT(*) AS n FROM experiments WHERE dataset_id=?').get(datasetId).n;
    return this.db.prepare('SELECT COUNT(*) AS n FROM experiments').get().n;
  }

  listCandidates(datasetId) {
    return this.db.prepare(`SELECT candidate_hash, COUNT(*) AS stages,
      SUM(CASE WHEN status IN ('completed','validated','rejected') THEN 1 ELSE 0 END) AS completed,
      MAX(CASE WHEN status='validated' THEN 1 ELSE 0 END) AS validated
      FROM experiments WHERE dataset_id=? GROUP BY candidate_hash ORDER BY candidate_hash`).all(datasetId);
  }

  listExperiments({ status = null, stage = null, limit = 1000, offset = 0 } = {}) {
    const clauses = [];
    const params = [];
    if (status) { clauses.push('status=?'); params.push(status); }
    if (stage) { clauses.push('stage=?'); params.push(stage); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit, offset);
    // Ordre d'insertion (rowid) : created_at est une horloge murale à la milliseconde ; deux écritures dans la même
    // milliseconde étaient retriées par identifiant haché, ce qui rendait l'ordre (DSR, départage des ex æquo)
    // dépendant du temps d'exécution. Les expériences ne sont jamais réinsérées (INSERT simple), le rowid est stable.
    return this.db.prepare(`SELECT id FROM experiments ${where} ORDER BY rowid ASC LIMIT ? OFFSET ?`).all(...params)
      .map((row) => this.getExperiment(row.id));
  }

  countByStatus(datasetId = null) {
    const rows = datasetId
      ? this.db.prepare('SELECT status, COUNT(*) AS n FROM experiments WHERE dataset_id=? GROUP BY status').all(datasetId)
      : this.db.prepare('SELECT status, COUNT(*) AS n FROM experiments GROUP BY status').all();
    return Object.fromEntries(rows.map((row) => [row.status, row.n]));
  }

  countEvents() {
    return Object.fromEntries(this.db.prepare('SELECT status, COUNT(*) AS n FROM experiment_events GROUP BY status').all().map((row) => [row.status, row.n]));
  }

  reserveHoldoutAccess(datasetId, candidateId) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT * FROM holdout_access WHERE dataset_id=?').get(datasetId);
      if (existing) throw new Error(`Holdout already reserved for ${datasetId}.`);
      this.db.prepare('INSERT INTO holdout_access(dataset_id,candidate_id,accessed_at,status) VALUES (?,?,?,?)')
        .run(datasetId, candidateId, this.now(), 'reserved');
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  getHoldoutAccess(datasetId) {
    const row = this.db.prepare('SELECT * FROM holdout_access WHERE dataset_id=?').get(datasetId);
    if (!row) return null;
    return { ...row, result: parseJson(row.result_json, null) };
  }

  completeHoldoutAccess(datasetId, { status, result = null, error = null }) {
    const row = this.db.prepare('SELECT result_json FROM holdout_access WHERE dataset_id=?').get(datasetId);
    if (!row) throw new Error('No reserved holdout access.');
    this.db.prepare('UPDATE holdout_access SET status=?, result_json=?, error=? WHERE dataset_id=?')
      .run(status, result === null ? row.result_json : canonicalize(result), error, datasetId);
  }

  saveArtifact({ experimentId = null, kind, path: artifactPath, sha256, bytes }) {
    const id = stableId('art', { experimentId, kind, path: artifactPath, sha256 });
    const result = this.db.prepare('INSERT OR IGNORE INTO artifacts(id,experiment_id,kind,path,sha256,bytes,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, experimentId, kind, artifactPath, sha256, bytes, this.now());
    return { id, created: result.changes > 0 };
  }

  addNote({ experimentId = null, author = 'engine', body }) {
    const id = stableId('note', { experimentId, author, body, at: this.now() });
    this.db.prepare('INSERT INTO research_notes(id,experiment_id,author,body,created_at) VALUES (?,?,?,?,?)')
      .run(id, experimentId, author, body, this.now());
    return { id };
  }

  listNotes(experimentId = null) {
    const rows = experimentId
      ? this.db.prepare('SELECT * FROM research_notes WHERE experiment_id=? ORDER BY created_at').all(experimentId)
      : this.db.prepare('SELECT * FROM research_notes ORDER BY created_at').all();
    return rows;
  }
}
