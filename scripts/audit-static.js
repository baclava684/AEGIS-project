#!/usr/bin/env node
/**
 * Audit statique reproductible (complément à `npm run verify:all`, qui exécute déjà
 * `check:secrets` et ESLint sans dépendance externe).
 *
 * Deux outils tiers, tous deux optionnels et installés hors des devDependencies
 * du dépôt (Python, voir docs/archive/AUDIT-2026-12-21.md) :
 *   1. semgrep  — règles locales `config/semgrep-rules.yml`, exécution hors ligne.
 *   2. detect-secrets (Yelp) — second regard indépendant sur les fichiers suivis.
 *
 * Modes :
 *   node scripts/audit-static.js            strict : un outil absent = code 2 (échec explicite)
 *   node scripts/audit-static.js --optional les outils absents sont signalés SKIP (code 0)
 *
 * Sortie : code 0 = aucun constat bloquant, 1 = constats ERROR, 2 = outil manquant (mode strict).
 * Les constats WARNING sont listés mais ne bloquent pas (revue humaine consignée dans le rapport).
 * Aucune donnée n'est envoyée hors du poste : semgrep tourne avec --metrics=off.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../src/config.js';

const OPTIONAL = process.argv.includes('--optional');
const RULES = path.join(ROOT_DIR, 'config', 'semgrep-rules.yml');

function which(bin) {
  const probe = process.platform === 'win32'
    ? spawnSync('where', [bin], { encoding: 'utf8' })
    : spawnSync('sh', ['-c', `command -v -- "${bin}"`], { encoding: 'utf8' });
  return probe.status === 0;
}

function run(cmd, args) {
  return spawnSync(cmd, args, { cwd: ROOT_DIR, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

const report = { semgrep: null, detect_secrets: null };
let blocking = 0;
let missing = 0;

// ── 1. semgrep ────────────────────────────────────────────────────────────────
if (!which('semgrep')) {
  missing += 1;
  report.semgrep = { status: 'SKIP', reason: 'semgrep not on PATH' };
  console.log('[SKIP] semgrep: not found. Install: pipx install semgrep (or a Python venv).');
} else if (!fs.existsSync(RULES)) {
  missing += 1;
  report.semgrep = { status: 'SKIP', reason: 'config/semgrep-rules.yml missing' };
  console.error('[SKIP] config/semgrep-rules.yml missing.');
} else {
  const res = run('semgrep', ['--quiet', '--metrics=off', '--json', '--config', RULES, 'src', 'scripts', 'tests']);
  if (res.status !== 0 && !res.stdout) {
    console.error('[FAIL] semgrep: execution error.', (res.stderr || '').slice(0, 2000));
    blocking += 1;
    report.semgrep = { status: 'ERROR', reason: 'execution error' };
  } else {
    let findings = [];
    try { findings = JSON.parse(res.stdout).results || []; } catch { findings = []; }
    const errors = findings.filter((f) => f.extra?.severity === 'ERROR');
    const warnings = findings.filter((f) => f.extra?.severity !== 'ERROR');
    report.semgrep = {
      status: errors.length ? 'ERROR' : warnings.length ? 'WARN' : 'OK',
      errors: errors.length,
      warnings: warnings.length,
      findings: findings.map((f) => ({ rule: f.check_id.split('.').pop(), path: f.path, line: f.start.line })),
    };
    blocking += errors.length;
    for (const f of findings) {
      const sev = f.extra?.severity === 'ERROR' ? 'ERROR' : 'WARN ';
      console.log(`[${sev}] semgrep ${f.check_id.split('.').pop()} ${f.path}:${f.start.line}`);
    }
    console.log(`[semgrep] ${errors.length} ERROR, ${warnings.length} WARNING out of ${findings.length} finding(s).`);
  }
}

// ── 2. detect-secrets (complément au gitleaks CI ; baseline revue = faux positifs connus) ──
const BASELINE_PATH = path.join(ROOT_DIR, 'config', 'detect-secrets-baseline.json');
if (!which('detect-secrets')) {
  missing += 1;
  report.detect_secrets = { status: 'SKIP', reason: 'detect-secrets not on PATH' };
  console.log('[SKIP] detect-secrets: not found. Install: pipx install detect-secrets (or a Python venv).');
} else {
  let tracked = [];
  try {
    tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT_DIR, encoding: 'utf8' })
      .split('\0').filter(Boolean)
      .filter((f) => !f.startsWith('third_party/')
        && f !== 'package-lock.json'
        && f !== 'config/detect-secrets-baseline.json'
        // Métadonnées git publiques générées (`npm run oss:registry`) : empreintes de
        // commit qui changent à chaque rafraîchissement. gitleaks (CI) continue de
        // couvrir ce fichier ; l'exclusion est limitée à detect-secrets.
        && f !== 'docs/oss/registry.json');
  } catch { tracked = []; }
  const res = run('detect-secrets', ['scan', ...tracked]);
  let findings = [];
  if (res.status === 0 && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout);
      for (const [file, secrets] of Object.entries(parsed.results || {})) {
        for (const s of secrets) findings.push({ file, line: s.line_number, type: s.type, hashed: s.hashed_secret });
      }
    } catch { /* sortie illisible : traité ci-dessous */ }
  }
  if (res.status !== 0 && !res.stdout) {
    console.error('[FAIL] detect-secrets: execution error.', (res.stderr || '').slice(0, 2000));
    blocking += 1;
    report.detect_secrets = { status: 'ERROR', reason: 'execution error' };
  } else {
    // Soustraction de la baseline revue : seuls les NOUVEAUX constats bloquent.
    const reviewed = new Set();
    if (fs.existsSync(BASELINE_PATH)) {
      try {
        const base = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
        for (const [file, secrets] of Object.entries(base.results || {})) {
          for (const s of secrets) {
            // Garde-fou de la baseline (allowlist gitleaks sur ce fichier) : seules des
            // empreintes SHA-1 hexadécimales de 40 caractères y sont acceptées. Toute
            // autre forme (un secret réel collé ici) fait échouer l'audit.
            const fp = s.hashed ?? s.hashed_secret;
            if (typeof fp !== 'string' || !/^[0-9a-f]{40}$/.test(fp)
              || typeof s.type !== 'string' || !s.type
              || typeof file !== 'string' || !file) {
              console.error(`[ERROR] invalid baseline (non-conforming entry): ${file} ${JSON.stringify(s).slice(0, 120)}`);
              blocking += 1;
              continue;
            }
            // La baseline stocke `hashed` (clé renommée pour ne pas déclencher gitleaks
            // generic-api-key) ; la sortie detect-secrets utilise `hashed_secret`.
            reviewed.add(`${file} ${s.type} ${fp}`);
          }
        }
      } catch (err) {
        console.error('[FAIL] unreadable baseline:', err.message);
        blocking += 1;
      }
    } else {
      console.error('[FAIL] config/detect-secrets-baseline.json missing (a reviewed baseline is mandatory).');
      blocking += 1;
    }
    const fresh = findings.filter((f) => !reviewed.has(`${f.file} ${f.type} ${f.hashed}`));
    for (const f of fresh) console.log(`[ERROR] detect-secrets NOUVEAU ${f.type} ${f.file}:${f.line}`);
    report.detect_secrets = {
      status: fresh.length ? 'ERROR' : 'OK',
      total: findings.length,
      reviewed_fp: findings.length - fresh.length,
      new_findings: fresh.length,
      fresh,
    };
    blocking += fresh.length;
    console.log(`[detect-secrets] ${findings.length} finding(s) in total, ${findings.length - fresh.length} in the reviewed baseline, ${fresh.length} new.`);
  }
}

// ── Synthèse ──────────────────────────────────────────────────────────────────
console.log('\nSTATIC AUDIT — summary:');
console.log(JSON.stringify(report, null, 2));

if (blocking > 0) {
  console.error(`\nSTATIC AUDIT FAILED: ${blocking} blocking finding(s).`);
  process.exit(1);
}
if (missing > 0 && !OPTIONAL) {
  console.error(`\nSTATIC AUDIT INCOMPLETE: ${missing} tool(s) missing. Rerun with --optional for an explicit SKIP, or install the tools.`);
  process.exit(2);
}
if (missing > 0) {
  console.log(`\nSTATIC AUDIT PARTIAL: ${missing} tool(s) missing (explicit SKIP). No blocking finding from the available tools.`);
  process.exit(0);
}
console.log('\nSTATIC AUDIT OK: no blocking finding.');
process.exit(0);
