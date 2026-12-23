#!/usr/bin/env node
/**
 * Writes src/db/demoStudy.json: the measured results of the validation study, shown as they are in the demo.
 * The demo prices are fictitious; these results are not. They must therefore come from a database of real prices
 * on which `npm run research:validate` has been run.
 *
 * Usage: node scripts/build-demo-study.js --db path/to/real.db
 */
import fs from 'node:fs';
import { closeDatabase, openDatabase } from '../src/db/database.js';
import { countDemoRows } from '../src/db/demoData.js';
import { listModels } from '../src/engine/modelRegistry.js';

const at = process.argv.indexOf('--db');
const file = at > 0 ? process.argv[at + 1] : null;
if (!file || !fs.existsSync(file)) { console.error('Usage: node scripts/build-demo-study.js --db path/to/real.db'); process.exit(2); }

const round = (v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v);
const compact = (v) => (Array.isArray(v) ? v.map(compact) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, compact(x)])) : round(v));
/** One point a month is enough for the chart. */
const monthly = (curve) => curve?.filter((_, i) => i % 4 === 0 || i === curve.length - 1).map(([d, v]) => [d, Number(v.toFixed(1))]);

const db = openDatabase(file);
try {
  if (countDemoRows(db)) throw new Error('This database holds demo rows: the study must come from real prices.');
  const models = listModels(db, { full: true }).filter((m) => m.status !== 'retired');
  const strategies = models.filter((m) => m.kind === 'strategy');
  if (!strategies.length) throw new Error('No study in this database: run npm run research:validate first.');
  const first = strategies[0].validation;
  const shared = compact({ benchmark_metrics: first.benchmark_metrics, benchmark_curve: monthly(first.benchmark_curve) });
  const { details_json: _details, ...run } = db.prepare('SELECT * FROM model_validation_runs ORDER BY created DESC LIMIT 1').get();
  const out = {
    note: 'Measured on real prices by scripts/research-validate.js. Not demo data. Rebuilt by scripts/build-demo-study.js.',
    report: 'docs/research/AEGIS-VALIDATION-2026-12.md',
    validation_run: run,
    shared,
    models: models.map(({ id, name, version, kind, status, training_start, training_end, data_sources, parameters, validation, gate, limitations, updated }) => {
      const { benchmark_metrics: _m, benchmark_curve: _c, curve, ...rest } = validation;
      return { id, name, version, kind, status, training_start, training_end, data_sources, parameters, validation: compact({ ...rest, ...(curve ? { curve: monthly(curve) } : {}) }), gate, limitations, updated };
    }),
  };
  fs.writeFileSync(new URL('../src/db/demoStudy.json', import.meta.url), `${JSON.stringify(out)}\n`);
  console.log(`src/db/demoStudy.json: ${models.length} models, ${strategies.length} strategies.`);
} finally { closeDatabase(db); }
