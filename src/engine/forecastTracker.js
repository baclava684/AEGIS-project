/**
 * Suivi contrôlé et auditable des prévisions.
 *
 * Le registre est en ajout seul : chaque prévision et chaque résolution
 * référence l'empreinte de l'entrée précédente. Une prévision doit déclarer
 * horizon, hypothèses, incertitude et limites. Les preuves externes y sont
 * citées par empreinte, jamais exécutées. Le module n'écrit dans aucun modèle
 * de production et ne déclenche aucun ordre.
 *
 * @module engine/forecastTracker
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { canonicalize, sha256 } from './evidence.js';
import { scoreForecast, summarizeRecords } from './validation/metrics.js';

const GENESIS = '0'.repeat(64);
const SCHEMA = 'meridien-forecast-ledger/v1';
const round = (value, digits = 4) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

function isCivilDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isTimestamp(value) {
  return typeof value === 'string' && value.length >= 10 && Number.isFinite(Date.parse(value));
}

function requireText(value, field, { min = 1, max = 2000 } = {}) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) {
    throw new RangeError(`${field} doit être un texte de ${min} à ${max} caractères.`);
  }
  return value.trim();
}

function requireTextArray(value, field, { minItems = 1, maxItems = 50 } = {}) {
  if (!Array.isArray(value) || value.length < minItems || value.length > maxItems) {
    throw new RangeError(`${field} doit contenir ${minItems} à ${maxItems} éléments.`);
  }
  return value.map((item, index) => requireText(item, `${field}[${index}]`, { min: 1, max: 1000 }));
}

function normalizeCitations(citations) {
  if (!Array.isArray(citations)) throw new TypeError('citations doit être un tableau.');
  if (citations.length > 100) throw new RangeError('Trop de citations.');
  return citations.map((citation, index) => {
    if (!citation || typeof citation !== 'object') throw new TypeError(`Citation ${index} invalide.`);
    const normalized = {
      evidence_id: requireText(citation.evidence_id, `citations[${index}].evidence_id`, { max: 100 }),
      source_type: requireText(citation.source_type, `citations[${index}].source_type`, { max: 40 }),
      content_sha256: requireText(citation.content_sha256, `citations[${index}].content_sha256`, { max: 64 }),
      uri: citation.uri ?? null,
      retrieved_at: citation.retrieved_at ?? null,
      trust: 'untrusted',
    };
    if (!/^[a-f0-9]{64}$/.test(normalized.content_sha256)) throw new RangeError(`Empreinte de citation ${index} invalide.`);
    if (normalized.uri !== null && (typeof normalized.uri !== 'string' || normalized.uri.length > 2000)) {
      throw new RangeError(`URI de citation ${index} invalide.`);
    }
    if (normalized.retrieved_at !== null && !isTimestamp(normalized.retrieved_at)) {
      throw new RangeError(`Date de récupération de citation ${index} invalide.`);
    }
    return normalized;
  });
}

function entryHash(entry) {
  const { entry_hash: ignored, ...body } = entry;
  return sha256(body);
}

function appendEntry(ledger, collection, body) {
  const sequence = ledger.forecasts.length + ledger.resolutions.length + 1;
  const entry = {
    ...body,
    ledger_sequence: sequence,
    previous_hash: ledger.head,
  };
  const hash = entryHash(entry);
  return {
    ...ledger,
    [collection]: [...ledger[collection], { ...entry, entry_hash: hash }],
    head: hash,
    updated_at: body.recorded_at || ledger.updated_at,
  };
}

/** Crée un registre vide. */
export function createLedger({ name = 'prévisions', now = new Date().toISOString() } = {}) {
  return {
    schema: SCHEMA,
    version: '1.0.0',
    name: requireText(name, 'name', { max: 200 }),
    created_at: now,
    updated_at: now,
    forecasts: [],
    resolutions: [],
    head: GENESIS,
    mode: 'research_only',
    real_orders_enabled: false,
  };
}

/**
 * Ajoute une prévision immuable. `p10 ≤ p50 ≤ p90` sont des prix à l'horizon.
 * Les hypothèses, l'incertitude et les limites sont obligatoires.
 */
export function appendForecast(ledger, {
  ticker,
  issuedAt,
  targetDate,
  horizonDays,
  referencePrice,
  p10,
  p50,
  p90,
  assumptions,
  uncertainty,
  limitations,
  model,
  citations = [],
  tags = [],
  recordedAt = new Date().toISOString(),
} = {}) {
  if (!ledger || ledger.schema !== SCHEMA) throw new TypeError('Registre invalide.');
  if (!isTimestamp(recordedAt)) throw new RangeError('recordedAt invalide.');
  const symbol = requireText(ticker, 'ticker', { max: 40 }).toUpperCase();
  if (!isTimestamp(issuedAt)) throw new RangeError('issuedAt invalide.');
  if (!isCivilDate(targetDate)) throw new RangeError('targetDate doit être une date civile YYYY-MM-DD valide.');
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 3650) {
    throw new RangeError('horizonDays doit être un entier dans [1, 3650].');
  }
  if (Date.parse(`${targetDate}T00:00:00Z`) <= Date.parse(issuedAt)) {
    throw new RangeError('targetDate doit être postérieure à issuedAt.');
  }
  if (!(referencePrice > 0) || !(p10 > 0) || !(p50 > 0) || !(p90 > 0)) {
    throw new RangeError('Les prix de référence et de prévision doivent être strictement positifs.');
  }
  if (!(p10 <= p50 && p50 <= p90)) throw new RangeError('Intervalle invalide : p10 ≤ p50 ≤ p90 requis.');
  if (!model || typeof model !== 'object') throw new TypeError('model est requis.');
  const normalizedModel = {
    name: requireText(model.name, 'model.name', { max: 120 }),
    version: requireText(model.version, 'model.version', { max: 80 }),
    parameters_sha256: model.parameters_sha256 ?? null,
  };
  if (normalizedModel.parameters_sha256 !== null && !/^[a-f0-9]{64}$/.test(normalizedModel.parameters_sha256)) {
    throw new RangeError('model.parameters_sha256 invalide.');
  }
  const body = {
    type: 'forecast',
    ticker: symbol,
    issued_at: issuedAt,
    target_date: targetDate,
    horizon_days: horizonDays,
    reference_price: referencePrice,
    interval: { p10, p50, p90 },
    assumptions: requireTextArray(assumptions, 'assumptions'),
    uncertainty: requireText(uncertainty, 'uncertainty', { max: 2000 }),
    limitations: requireTextArray(limitations, 'limitations'),
    model: normalizedModel,
    citations: normalizeCitations(citations),
    tags: requireTextArray(tags, 'tags', { minItems: 0, maxItems: 20 }).map((tag) => tag.toLowerCase()),
    recorded_at: recordedAt,
  };
  const id = `fc_${sha256({ ...body, previous_hash: ledger.head }).slice(0, 24)}`;
  return appendEntry(ledger, 'forecasts', { id, ...body });
}

/**
 * Ajoute la résolution d'une prévision. La résolution est une nouvelle entrée :
 * la prévision initiale n'est jamais réécrite.
 */
export function appendResolution(ledger, {
  forecastId,
  resolvedAt,
  outcomePrice,
  source,
  note = null,
  citations = [],
  recordedAt = new Date().toISOString(),
} = {}) {
  if (!ledger || ledger.schema !== SCHEMA) throw new TypeError('Registre invalide.');
  if (!isTimestamp(recordedAt)) throw new RangeError('recordedAt invalide.');
  const forecast = ledger.forecasts.find((item) => item.id === forecastId);
  if (!forecast) throw new RangeError(`Prévision inconnue : ${forecastId}.`);
  if (ledger.resolutions.some((item) => item.forecast_id === forecastId)) {
    throw new RangeError(`Prévision déjà résolue : ${forecastId}.`);
  }
  if (!isTimestamp(resolvedAt)) throw new RangeError('resolvedAt invalide.');
  if (Date.parse(resolvedAt) < Date.parse(`${forecast.target_date}T00:00:00Z`)) {
    throw new RangeError('Résolution antérieure à la date cible : look-ahead interdit.');
  }
  if (!(outcomePrice > 0)) throw new RangeError('outcomePrice doit être strictement positif.');
  const body = {
    type: 'resolution',
    forecast_id: forecastId,
    ticker: forecast.ticker,
    target_date: forecast.target_date,
    resolved_at: resolvedAt,
    outcome_price: outcomePrice,
    source: requireText(source, 'source', { max: 500 }),
    note: note === null ? null : requireText(note, 'note', { max: 2000 }),
    citations: normalizeCitations(citations),
    recorded_at: recordedAt,
  };
  const id = `res_${sha256({ ...body, previous_hash: ledger.head }).slice(0, 24)}`;
  return appendEntry(ledger, 'resolutions', { id, ...body });
}

/** Vérifie la chaîne d'empreintes, les références et l'unicité des résolutions. */
export function verifyLedger(ledger) {
  const errors = [];
  if (!ledger || ledger.schema !== SCHEMA) return { valid: false, errors: ['schéma de registre invalide'] };
  const entries = [
    ...ledger.forecasts.map((entry) => ({ collection: 'forecasts', entry })),
    ...ledger.resolutions.map((entry) => ({ collection: 'resolutions', entry })),
  ].sort((left, right) => left.entry.ledger_sequence - right.entry.ledger_sequence);
  let previous = GENESIS;
  const forecastIds = new Set();
  const resolvedIds = new Set();
  entries.forEach(({ collection, entry }, index) => {
    if (entry.ledger_sequence !== index + 1) errors.push(`séquence invalide à l'entrée ${index + 1}`);
    if (entry.previous_hash !== previous) errors.push(`chaîne rompue à l'entrée ${index + 1}`);
    if (entryHash(entry) !== entry.entry_hash) errors.push(`empreinte invalide à l'entrée ${index + 1}`);
    if (collection === 'forecasts') {
      if (forecastIds.has(entry.id)) errors.push(`prévision dupliquée : ${entry.id}`);
      forecastIds.add(entry.id);
    } else {
      if (!forecastIds.has(entry.forecast_id)) errors.push(`résolution orpheline : ${entry.forecast_id}`);
      if (resolvedIds.has(entry.forecast_id)) errors.push(`résolution dupliquée : ${entry.forecast_id}`);
      resolvedIds.add(entry.forecast_id);
    }
    previous = entry.entry_hash;
  });
  if (entries.length && previous !== ledger.head) errors.push('tête de registre incohérente');
  if (!entries.length && ledger.head !== GENESIS) errors.push('registre vide avec tête non initiale');
  return {
    valid: errors.length === 0,
    errors,
    forecasts: ledger.forecasts.length,
    resolutions: ledger.resolutions.length,
    head: ledger.head,
  };
}

/**
 * Évalue les prévisions résolues, en respectant les filtres fournis. Les
 * métriques sont descriptives : couverture, pinball, erreur et direction.
 */
export function evaluateLedger(ledger, { asOf = null, model = null, ticker = null, horizonDays = null } = {}) {
  if (asOf !== null && !isTimestamp(asOf)) throw new RangeError('asOf invalide.');
  const verification = verifyLedger(ledger);
  if (!verification.valid) throw new RangeError(`Registre altéré : ${verification.errors.join(', ')}.`);
  const resolutionByForecast = new Map(ledger.resolutions.map((resolution) => [resolution.forecast_id, resolution]));
  const records = [];
  let pending = 0;
  for (const forecast of ledger.forecasts) {
    if (model && forecast.model.name !== model) continue;
    if (ticker && forecast.ticker !== ticker.toUpperCase()) continue;
    if (horizonDays !== null && forecast.horizon_days !== horizonDays) continue;
    const resolution = resolutionByForecast.get(forecast.id);
    if (!resolution) { pending += 1; continue; }
    if (asOf && Date.parse(resolution.resolved_at) > Date.parse(asOf)) { pending += 1; continue; }
    const score = scoreForecast(
      forecast.interval,
      resolution.outcome_price,
      forecast.reference_price,
    );
    records.push({
      forecast_id: forecast.id,
      date: forecast.issued_at.slice(0, 10),
      resolved_date: resolution.resolved_at.slice(0, 10),
      ticker: forecast.ticker,
      model: forecast.model.name,
      model_version: forecast.model.version,
      horizon_days: forecast.horizon_days,
      ...score,
    });
  }
  const group = (keyOf) => {
    const groups = new Map();
    for (const record of records) {
      const key = keyOf(record);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(record);
    }
    return Object.fromEntries([...groups.entries()].sort(([left], [right]) => String(left).localeCompare(String(right)))
      .map(([key, rows]) => [key, summarizeRecords(rows)]));
  };
  return {
    evaluated_as_of: asOf,
    forecasts: records.length + pending,
    resolved: records.length,
    pending,
    metrics: summarizeRecords(records),
    by_model: group((record) => `${record.model}@${record.model_version}`),
    by_horizon: group((record) => String(record.horizon_days)),
    records,
  };
}

/** Sérialisation déterministe après vérification d'intégrité. */
export function serializeLedger(ledger) {
  const verification = verifyLedger(ledger);
  if (!verification.valid) throw new RangeError(`Registre altéré : ${verification.errors.join(', ')}.`);
  return `${JSON.stringify(canonicalize(ledger), null, 2)}\n`;
}

/** Parse et vérifie un registre. */
export function parseLedger(text) {
  const ledger = JSON.parse(text);
  const verification = verifyLedger(ledger);
  if (!verification.valid) throw new RangeError(`Registre altéré : ${verification.errors.join(', ')}.`);
  return ledger;
}

/** Écriture atomique (fichier temporaire + rename), permissions 0600. */
export async function saveLedger(filePath, ledger) {
  const payload = serializeLedger(ledger);
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, payload, { encoding: 'utf8', mode: 0o600 });
  await rename(temporary, filePath);
  return { path: filePath, bytes: Buffer.byteLength(payload), head: ledger.head };
}

/** Lecture et vérification d'un registre. */
export async function loadLedger(filePath) {
  return parseLedger(await readFile(filePath, 'utf8'));
}

/** Résumé d'intégrité sans exposer le contenu des prévisions. */
export function ledgerStatus(ledger) {
  const verification = verifyLedger(ledger);
  return {
    ...verification,
    name: ledger?.name || null,
    mode: 'research_only',
    real_orders_enabled: false,
  };
}

/** Petit utilitaire de rapport pour les journaux d'expérimentation. */
export function formatEvaluationSummary(evaluation) {
  const metrics = evaluation.metrics;
  return {
    forecasts: evaluation.forecasts,
    resolved: evaluation.resolved,
    pending: evaluation.pending,
    coverage_pct: metrics.coverage_pct,
    mae_pct: metrics.mae_pct,
    pinball_pct: metrics.pinball_pct,
    hit_rate_pct: metrics.hit_rate_pct,
    note: 'Indicateurs historiques sur prévisions échues ; aucune garantie de performance future.',
    coverage_gap_pct: metrics.coverage_pct === null ? null : round(metrics.coverage_pct - 80, 2),
  };
}