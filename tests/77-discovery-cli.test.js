import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));

test('CLI : étude reproductible, rapport écrit, compteurs cohérents', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cli-'));
  const runDir = path.join(out, 'run');
  const stdout = execFileSync(process.execPath, [
    'scripts/discover.js',
    '--symbols', 'SYN01,SYN02,SYN03,SYN04,SYN05',
    '--days', '300',
    '--budget', '3',
    '--max-resource', '2',
    '--reduction-factor', '2',
    '--validation-folds', '2',
    '--max-validation-candidates', '1',
    '--seed', '99',
    '--out', runDir,
    '--quiet',
  ], { cwd: root, encoding: 'utf8', timeout: 300000 });
  assert.match(stdout, /Study completed/);
  const summary = JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
  assert.ok(summary.dataset_id.startsWith('ds_'));
  assert.equal(summary.counters.experiments, summary.counters.completed + summary.counters.pruned + summary.counters.rejected + summary.counters.failed);
  assert.ok(summary.counters.generated >= 1);
  assert.equal(summary.execution_lag, 1);
  assert.ok(summary.search_window.end_date < summary.validation_window.start_date);
  assert.equal(summary.holdout_requested, false);
  assert.equal(summary.holdout, null);
  const report = fs.readFileSync(path.join(runDir, 'REPORT.md'), 'utf8');
  assert.match(report, /historical research only/);
  assert.match(report, /Counters \(distinct\)/);
  const experiments = execFileSync(process.execPath, ['-e', `
    import('node:sqlite').then(({ DatabaseSync }) => {
      const db = new DatabaseSync(${JSON.stringify(path.join(runDir, 'research.db'))}, { readOnly: true });
      const rows = db.prepare('SELECT status, COUNT(*) AS n FROM experiments GROUP BY status').all();
      console.log(JSON.stringify(rows));
      db.close();
    });
  `], { encoding: 'utf8', cwd: root });
  const counts = Object.fromEntries(JSON.parse(experiments.trim()).map((row) => [row.status, row.n]));
  assert.equal(counts.failed ?? 0, summary.counters.failed);
  assert.equal((counts.completed ?? 0) + (counts.pruned ?? 0) + (counts.rejected ?? 0) + (counts.validated ?? 0), summary.counters.experiments);
  fs.rmSync(out, { recursive: true, force: true });
});

test('CLI : l’essai à blanc n’écrit aucun artefact et réserve le holdout', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cli-dry-'));
  const runDir = path.join(out, 'dry');
  const stdout = execFileSync(process.execPath, [
    'scripts/discover.js', '--dry-run',
    '--symbols', 'SYN01,SYN02,SYN03,SYN04',
    '--days', '240', '--out', runDir, '--json', '--quiet',
  ], { cwd: root, encoding: 'utf8', timeout: 120000 });
  const payload = JSON.parse(stdout.slice(stdout.indexOf('{')));
  assert.equal(payload.dry_run, true);
  assert.ok(payload.rows > 0);
  assert.ok(payload.holdout.rows > 0);
  assert.ok(payload.candidates_would_generate >= 1);
  assert.equal(fs.existsSync(path.join(runDir, 'REPORT.md')), false);
  fs.rmSync(out, { recursive: true, force: true });
});
