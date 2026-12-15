/**
 * Rôles et matrice de permissions (cahier des charges §5.9).
 *
 * Les **scopes** restent l'unité d'autorisation appliquée côté serveur ; un **rôle** est un ensemble
 * nommé et documenté de scopes, enregistré sur la clé pour la lisibilité de l'administration.
 * Un contrôle masqué dans l'interface n'est jamais une frontière : chaque route vérifie son scope.
 *
 * Règles particulières :
 * - `admin:jobs` reste le scope d'administration et couvre tous les scopes métier (compatibilité) ;
 * - `admin:owner` n'est couvert par aucun autre scope : il seul permet d'émettre, de modifier ou de
 *   révoquer une clé portant `admin:jobs` ou `admin:owner` (pas d'auto-escalade d'un administrateur) ;
 * - la dernière clé active `admin:owner` ne peut pas être révoquée ni rétrogradée (anti-verrouillage).
 */

export const SCOPE_DESCRIPTIONS = Object.freeze({
  'read:data': 'Lire les données de marché, analyses, prévisions et signaux (API et MCP).',
  'read:vault': 'Lire le contexte du vault Obsidian.',
  'write:analyses': 'Lancer des analyses, rapports, journal et résolutions de prévisions.',
  'write:vault': 'Écrire des notes dans le vault via upsertNote().',
  'research:run': 'Consulter le laboratoire quantitatif et lancer des expériences de recherche (aucune promotion en production).',
  'read:audit': 'Consulter le journal d’audit.',
  'admin:jobs': 'Administration : jobs, vault, file SEC, clés API, fournisseurs, demandes d’accès. Couvre tous les scopes métier.',
  'admin:owner': 'Propriétaire : émettre, modifier ou révoquer des clés administrateur.',
});

export const ALL_SCOPES = Object.freeze(Object.keys(SCOPE_DESCRIPTIONS));

/** Scopes jamais accordés par une demande d'accès publique. */
export const PRIVILEGED_SCOPES = Object.freeze(['admin:jobs', 'admin:owner']);

export const ROLES = Object.freeze({
  viewer: Object.freeze({
    label: 'Lecteur',
    description: 'Consultation des données et du vault, sans écriture.',
    scopes: Object.freeze(['read:data', 'read:vault']),
  }),
  analyst: Object.freeze({
    label: 'Analyste',
    description: 'Consultation et production d’analyses, rapports et journal.',
    scopes: Object.freeze(['read:data', 'read:vault', 'write:analyses']),
  }),
  researcher: Object.freeze({
    label: 'Chercheur',
    description: 'Analyste + notes vault et laboratoire quantitatif, sans administration.',
    scopes: Object.freeze(['read:data', 'read:vault', 'write:analyses', 'write:vault', 'research:run']),
  }),
  admin: Object.freeze({
    label: 'Administrateur',
    description: 'Exploitation complète, sauf gestion des clés administrateur.',
    scopes: Object.freeze(['read:data', 'read:vault', 'write:analyses', 'write:vault', 'research:run', 'read:audit', 'admin:jobs']),
  }),
  owner: Object.freeze({
    label: 'Propriétaire',
    description: 'Administrateur + émission et révocation des clés administrateur.',
    scopes: Object.freeze(['read:data', 'read:vault', 'write:analyses', 'write:vault', 'research:run', 'read:audit', 'admin:jobs', 'admin:owner']),
  }),
});

export const ROLE_NAMES = Object.freeze(Object.keys(ROLES));

/**
 * Matrice des capacités, appliquée par les routes et vérifiée par les tests (tests/57-roles.test.js).
 * Chaque ligne indique le scope exigé ; la colonne « rôles » est déduite, jamais saisie à la main.
 */
export const PERMISSION_MATRIX = Object.freeze([
  { capability: 'Lire données, analyses, signaux', scope: 'read:data', examples: ['MCP list_insider_transactions', 'MCP get_market_movers', 'MCP list_open_forecasts'] },
  { capability: 'Lire le contexte vault', scope: 'read:vault', examples: ['MCP get_company_context'] },
  { capability: 'Lancer analyses, rapports, journal', scope: 'write:analyses', examples: ['POST /api/v1/companies/{ticker}/analyze', 'POST /api/v1/reports/generate', 'POST /api/v1/journal', 'MCP run_forecast', 'MCP propose_strategy'] },
  { capability: 'Écrire dans le vault', scope: 'write:vault', examples: ['MCP write_vault_note (pont HTTP : clé API obligatoire, jamais de session)'] },
  { capability: 'Laboratoire quantitatif', scope: 'research:run', examples: ['GET /api/v1/admin/research/experiments', 'POST /api/v1/admin/research/run'] },
  { capability: 'Consulter l’audit', scope: 'read:audit', examples: ['GET /api/v1/admin/audit'] },
  { capability: 'Exploitation (jobs, vault, SEC, fournisseurs, demandes d’accès)', scope: 'admin:jobs', examples: ['POST /api/v1/jobs/{name}/run', '/api/v1/admin/providers', '/api/v1/admin/access-requests'] },
  { capability: 'Clés API non administrateur', scope: 'admin:jobs', examples: ['POST /api/v1/admin/api-keys (rôles viewer → researcher)'] },
  { capability: 'Clés API administrateur', scope: 'admin:owner', examples: ['POST /api/v1/admin/api-keys (rôles admin, owner)', 'révocation d’une clé administrateur'] },
].map((row) => Object.freeze({ ...row, roles: ROLE_NAMES.filter((role) => scopesGrant(ROLES[role].scopes, row.scope)) })));

/** Vrai si l'ensemble de scopes accorde `required` (admin:jobs couvre tout sauf admin:owner). */
export function scopesGrant(scopes, required) {
  if (!Array.isArray(scopes)) return false;
  if (required === 'admin:owner') return scopes.includes('admin:owner');
  return scopes.includes(required) || scopes.includes('admin:jobs');
}

/** Rôle exact correspondant à un ensemble de scopes, sinon `custom`. */
export function inferRole(scopes) {
  const wanted = [...new Set(scopes || [])].sort().join(',');
  for (const name of ROLE_NAMES) {
    if ([...ROLES[name].scopes].sort().join(',') === wanted) return name;
  }
  return 'custom';
}

/** Une clé portant ces scopes est administrative (sa gestion exige admin:owner). */
export function isPrivileged(scopes) {
  return Array.isArray(scopes) && scopes.some((s) => PRIVILEGED_SCOPES.includes(s));
}
