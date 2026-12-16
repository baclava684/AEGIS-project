import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEnvExample, scanText } from '../scripts/check-secrets.js';

// Valeurs factices assemblées à l'exécution : aucun littéral au format de jeton dans ce fichier (gitleaks reste vert).
const fake = (...parts) => parts.join('');

test('Secrets : .env.example — valeurs réelles refusées, vides et marqueurs d’exemple acceptés', () => {
  // Reproduit la forme de l'incident du 2026-12-02 (valeur fictive de même longueur, jamais la vraie clé).
  assert.equal(checkEnvExample(fake('FMP_API_KEY=', '0a1b2c3d', '4e5f6a7b', '8c9d0e1')).length, 1);
  assert.equal(checkEnvExample(fake('DISCORD_BOT_TOKEN="', 'abcdef', '123456"')).length, 1);
  assert.deepEqual(checkEnvExample([
    'FMP_API_KEY=', 'SESSION_SECRET=change-me-in-production-min-32-chars', 'DEFAULT_ADMIN_API_KEY=mrd_dev_admin_key_replace_in_prod',
    'PROVIDER_SECRETS_KEY_VERSION=1', 'SESSION_TTL_MS=28800000', '# GROQ_API_KEY=commentaire', 'OBSIDIAN_REST_KEY=<votre-clé>',
  ].join('\n')), []);
});

test('Secrets : formats à forte confiance détectés dans les fichiers suivis', () => {
  const cases = [
    ['private-key', '-----BEGIN RSA PRIVATE KEY-----'],
    ['aws-access-key', fake('aws=', 'AK', 'IA', 'ABCDEFGHIJKLMNOP')],
    ['github-token', fake('t = "', 'gh', 'p_', 'a'.repeat(36), '"')],
    ['google-api-key', fake('AI', 'za', 'B'.repeat(35))],
    ['meridien-api-key', fake('Authorization: Bearer ', 'mrd', '_', 'k'.repeat(40))],
  ];
  for (const [rule, line] of cases) assert.deepEqual(scanText('f.js', line).map((f) => f.rule), [rule], rule);
  assert.deepEqual(scanText('f.js', 'const key = "mrd_dev_admin_key_replace_in_prod"; const CONSENT_KEY = "meridien_consent_v1";'), []); // gitleaks:allow — marqueurs d’exemple, pas des secrets
});
