#!/usr/bin/env node
/**
 * Contrôle de secrets sans dépendance (AGENTS.md invariant 7), exécuté par `npm run verify:all`.
 *
 * 1. `.env.example` : toute variable dont le nom évoque un secret (KEY, TOKEN, SECRET, PASSWORD) doit être vide
 *    ou contenir un marqueur explicite d'exemple (change-me, replace, example, placeholder…). Un vrai jeton y a été
 *    commité le 2026-12-02 (clé FMP, commit 388d84b, retirée le jour même mais restée dans l'historique).
 * 2. Fichiers suivis par Git : formats à forte confiance (clés privées PEM, jetons AWS/GitHub/Slack/Stripe/OpenAI/
 *    Google, clés AEGIS `mrd_` réelles, en-têtes Authorization avec jeton littéral).
 * Complément, pas substitut : gitleaks (règles et historique complet) tourne dans la CI (`.github/workflows/ci.yml`).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../src/cli/isMain.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLACEHOLDER = /change[-_]?me|replace|example|placeholder|your[-_]|dummy|fake|xxx|<[^>]+>|^\$\{/i;
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS)(_|$)/;
const NOT_SECRET = /_(VERSION|TTL|TTL_MS|ID|URL|HOST|PORT|PATH|DIR|HEADER|NAME|TIMEOUT_MS)$/;

export function checkEnvExample(text) {
  const findings = [];
  text.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) return;
    const [, name, rawValue] = m;
    const value = rawValue.replace(/^["']|["']$/g, '');
    if (!SECRET_NAME.test(name) || NOT_SECRET.test(name) || value === '') return;
    if (PLACEHOLDER.test(value)) return;
    findings.push({ file: '.env.example', line: i + 1, rule: 'env-example-secret-value', detail: `${name} a une valeur non vide qui n'est pas un marqueur d'exemple` });
  });
  return findings;
}

const PATTERNS = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['stripe-live-key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['meridien-api-key', /\bmrd_(?!dev_|test_|example|live_example)[A-Za-z0-9_-]{30,}\b/],
];
const SKIP = /(^|\/)(package-lock\.json|dist\/|node_modules\/)|\.(png|jpe?g|gif|ico|woff2?|sqlite|zip|gz)$/;

export function scanText(file, text) {
  const findings = [];
  text.split('\n').forEach((line, i) => {
    for (const [rule, re] of PATTERNS) {
      if (re.test(line) && !/check-secrets|secret-scan-fixture/.test(line)) findings.push({ file, line: i + 1, rule });
    }
  });
  return findings;
}

if (isMain(import.meta.url)) {
  const findings = [];
  const envPath = path.join(ROOT, '.env.example');
  if (fs.existsSync(envPath)) findings.push(...checkEnvExample(fs.readFileSync(envPath, 'utf8')));
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT }).toString().split('\0').filter(Boolean);
  for (const f of files) {
    if (SKIP.test(f) || f === 'scripts/check-secrets.js' || f === 'tests/80-check-secrets.test.js') continue;
    const full = path.join(ROOT, f);
    if (!fs.existsSync(full) || fs.statSync(full).size > 2_000_000) continue;
    findings.push(...scanText(f, fs.readFileSync(full, 'utf8')));
  }
  if (findings.length) {
    // Jamais la valeur elle-même : seulement fichier, ligne et règle.
    for (const f of findings) console.error(`SECRET POSSIBLE ${f.file}:${f.line} [${f.rule}]${f.detail ? ` ${f.detail}` : ''}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ secrets: 'OK', tracked_files_scanned: files.length }));
}
