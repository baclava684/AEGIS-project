// @ts-check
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

/**
 * @typedef {keyof typeof SCOPE_DESCRIPTIONS} Scope
 * @typedef {'viewer' | 'analyst' | 'researcher' | 'admin' | 'owner'} Role
 */

export const SCOPE_DESCRIPTIONS = Object.freeze({
  'read:data': 'Read market data, analyses, forecasts and signals (API and MCP).',
  'read:vault': 'Read Obsidian vault context.',
  'write:analyses': 'Run analyses, reports, journal and forecast resolutions.',
  'write:vault': 'Write notes to the vault via upsertNote().',
  'research:run': 'Consult the quantitative lab and launch research experiments (no promotion to production).',
  'read:audit': 'Consult the audit log.',
  'admin:jobs': 'Administration: jobs, vault, SEC queue, API keys, providers, access requests. Covers all business scopes.',
  'admin:owner': 'Owner: issue, change or revoke administrator keys.',
});

export const ALL_SCOPES = Object.freeze(/** @type {Scope[]} */ (Object.keys(SCOPE_DESCRIPTIONS)));

/** Scopes jamais accordés par une demande d'accès publique. */
export const PRIVILEGED_SCOPES = Object.freeze(/** @type {Scope[]} */ (['admin:jobs', 'admin:owner']));

/** Liste figée de scopes ; un nom inconnu est refusé par `npm run check:types`. @param {...Scope} scopes */
const grants = (...scopes) => Object.freeze(scopes);

/** @type {Readonly<Record<Role, Readonly<{ label: string, description: string, scopes: readonly Scope[] }>>>} */
export const ROLES = Object.freeze({
  viewer: Object.freeze({
    label: 'Reader',
    description: 'Consultation of data and vault, without writing.',
    scopes: grants('read:data', 'read:vault'),
  }),
  analyst: Object.freeze({
    label: 'Analyst',
    description: 'Consultation and production of analyses, reports and journal.',
    scopes: grants('read:data', 'read:vault', 'write:analyses'),
  }),
  researcher: Object.freeze({
    label: 'Researcher',
    description: 'Analyst + vault notes and quantitative lab, without administration.',
    scopes: grants('read:data', 'read:vault', 'write:analyses', 'write:vault', 'research:run'),
  }),
  admin: Object.freeze({
    label: 'Administrator',
    description: 'Full operation, except management of administrator keys.',
    scopes: grants('read:data', 'read:vault', 'write:analyses', 'write:vault', 'research:run', 'read:audit', 'admin:jobs'),
  }),
  owner: Object.freeze({
    label: 'Owner',
    description: 'Administrator + issuing and revoking administrator keys.',
    scopes: grants('read:data', 'read:vault', 'write:analyses', 'write:vault', 'research:run', 'read:audit', 'admin:jobs', 'admin:owner'),
  }),
});

export const ROLE_NAMES = Object.freeze(/** @type {Role[]} */ (Object.keys(ROLES)));

/**
 * Vrai si la valeur est dans la liste ; une valeur reçue d'une requête n'a aucun type connu avant ce contrôle.
 * @template {string} T
 * @param {readonly T[]} list
 * @param {unknown} value
 * @returns {value is T}
 */
export const isOneOf = (list, value) => list.some((item) => item === value);

/**
 * Matrice des capacités, appliquée par les routes et vérifiée par les tests (tests/57-roles.test.js).
 * Chaque ligne indique le scope exigé ; la colonne « rôles » est déduite, jamais saisie à la main.
 */
export const PERMISSION_MATRIX = Object.freeze([
  { capability: 'Read data, analyses, signals', scope: 'read:data', examples: ['MCP list_insider_transactions', 'MCP get_market_movers', 'MCP list_open_forecasts'] },
  { capability: 'Read vault context', scope: 'read:vault', examples: ['MCP get_company_context'] },
  { capability: 'Run analyses, reports, journal', scope: 'write:analyses', examples: ['POST /api/v1/companies/{ticker}/analyze', 'POST /api/v1/reports/generate', 'POST /api/v1/journal', 'MCP run_forecast', 'MCP propose_strategy'] },
  { capability: 'Write to the vault', scope: 'write:vault', examples: ['MCP write_vault_note (HTTP bridge: API key required, never a session)'] },
  { capability: 'Quantitative laboratory', scope: 'research:run', examples: ['GET /api/v1/admin/research/experiments', 'POST /api/v1/admin/research/run'] },
  { capability: 'View the audit', scope: 'read:audit', examples: ['GET /api/v1/admin/audit'] },
  { capability: 'Operations (jobs, vault, SEC, providers, access requests)', scope: 'admin:jobs', examples: ['POST /api/v1/jobs/{name}/run', '/api/v1/admin/providers', '/api/v1/admin/access-requests'] },
  { capability: 'Non-administrator API keys', scope: 'admin:jobs', examples: ['POST /api/v1/admin/api-keys (roles viewer → researcher)'] },
  { capability: 'Administrator API keys', scope: 'admin:owner', examples: ['POST /api/v1/admin/api-keys (roles admin, owner)', 'revocation of an administrator key'] },
].map((row) => Object.freeze({ ...row, roles: ROLE_NAMES.filter((role) => scopesGrant(ROLES[role].scopes, row.scope)) })));

/**
 * Vrai si l'ensemble de scopes accorde `required` (admin:jobs couvre tout sauf admin:owner).
 * @param {unknown} scopes
 * @param {string} required
 */
export function scopesGrant(scopes, required) {
  if (!Array.isArray(scopes)) return false;
  if (required === 'admin:owner') return scopes.includes('admin:owner');
  return scopes.includes(required) || scopes.includes('admin:jobs');
}

/**
 * Rôle exact correspondant à un ensemble de scopes, sinon `custom`.
 * @param {readonly string[] | null | undefined} scopes
 * @returns {Role | 'custom'}
 */
export function inferRole(scopes) {
  const wanted = [...new Set(scopes || [])].sort().join(',');
  for (const name of ROLE_NAMES) {
    if ([...ROLES[name].scopes].sort().join(',') === wanted) return name;
  }
  return 'custom';
}

/**
 * Une clé portant ces scopes est administrative (sa gestion exige admin:owner).
 * @param {unknown} scopes
 */
export function isPrivileged(scopes) {
  return Array.isArray(scopes) && scopes.some((s) => isOneOf(PRIVILEGED_SCOPES, s));
}
