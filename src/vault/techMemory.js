/**
 * Mémoire technique du vault (dossier `16_Technique`, carte « Décisions, ADR & technique »).
 *
 * Publie, uniquement via `upsertNote()` (idempotent par `id`, blocs HUMAN préservés) :
 * - une note `adr` par décision d'architecture versionnée dans `docs/adr/*.md` ;
 * - les documents d'état (préparation, sondage des sources, audit de sécurité) ;
 * - une note `api_provider` par fournisseur du catalogue (`PROVIDER_CATALOG`), avec l'état
 *   de connexion observé localement. AUCUNE valeur secrète ni empreinte de clé n'est écrite :
 *   seulement « présente / absente » et son origine (variable d'environnement ou coffre).
 *
 * Le contenu ne dépend que des sources (fichiers ADR, catalogue, état enregistré) : une
 * synchronisation sans changement ne réécrit aucune note (`skipUnchanged`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDER_CATALOG } from '../ingestion/providerRegistry.js';

export const TECH_FOLDER = '16_Technique';

const CONNECTION_LABELS = Object.freeze({
  verified: 'verified (last test passed)',
  test_failed: 'last test failed',
  untested: 'key present, never tested',
  keyless: 'no key (no test recorded)',
  missing_credential: 'key missing: must be provided manually',
  credential_unreadable: 'stored key unreadable (master key changed?)',
  not_integrated: 'referenced, not integrated',
  disabled: 'disabled by the administrator',
});

function parseAdr(fileName, markdown) {
  const number = (/^(\d{3})/.exec(fileName) || [])[1] || null;
  const title = (/^#\s+(.+)$/m.exec(markdown) || [])[1]?.trim() || fileName.replace(/\.md$/, '');
  const status = (/\*\*Stat(?:us|ut)\*\*\s*:\s*(.+)$/im.exec(markdown) || [])[1]?.trim().toLowerCase() || 'unknown';
  const date = (/\*\*Date\*\*\s*:\s*(\d{4}-\d{2}-\d{2})/i.exec(markdown) || [])[1] || null;
  return { number, title, status, date };
}

/** Neutralise tout marqueur de bloc géré présent dans un document source (jamais de bloc HUMAN/AUTO imbriqué). */
function neutralizeMarkers(text) {
  return String(text).replace(/<!--\s*(HUMAN|AUTO):(START|END)[^>]*-->/g, '<!-- marker removed -->');
}

export function buildAdrNotes(rootDir) {
  const dir = path.join(rootDir, 'docs', 'adr');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => /^\d{3}-[a-z0-9-]+\.md$/i.test(name))
    .sort()
    .map((name) => {
      const markdown = fs.readFileSync(path.join(dir, name), 'utf8');
      const adr = parseAdr(name, markdown);
      return {
        id: `adr_${adr.number || name.replace(/\.md$/, '')}`,
        type: 'adr',
        folder: TECH_FOLDER,
        filename: `ADR--${name}`,
        sectionName: 'adr',
        status: adr.status.startsWith('accept') ? 'accepted' : /^(rempla|replaced|supers)/.test(adr.status) ? 'superseded' : 'proposed',
        links: [],
        tags: ['adr', 'architecture'],
        source: { name: `docs/adr/${name}`, url: null, retrieved_at: adr.date },
        autoBody: `> Copy generated from \`docs/adr/${name}\` (versioned source of truth in the repository). Status: ${adr.status}.\n\n${neutralizeMarkers(markdown).trim()}`,
      };
    });
}

/** Documents d'état versionnés publiés tels quels (source de vérité : le dépôt). */
export const TECH_DOCUMENTS = Object.freeze([
  { file: 'docs/READINESS.md', id: 'tech_readiness', type: 'project', filename: 'PROJET--Etat-de-preparation.md', tags: ['projet', 'preparation'] },
  { file: 'docs/verification/LIVE-PROBE-2026-12-21.md', id: 'tech_live_probe_2026_12_21', type: 'project', filename: 'PROJET--Sondage-sources-2026-12-21.md', tags: ['projet', 'sources', 'verification'] },
  { file: 'docs/DATA_PROVIDER_MATRIX.md', id: 'tech_provider_matrix', type: 'project', filename: 'PROJET--Matrice-fournisseurs.md', tags: ['projet', 'sources'] },
  { file: 'SECURITY_AUDIT.md', id: 'tech_security_audit', type: 'security_incident', filename: 'SECURITE--Audit.md', tags: ['securite', 'audit'] },
  { file: 'docs/ALPHA158.md', id: 'tech_module_alpha158', type: 'project', filename: 'MODULE--Alpha158.md', tags: ['module', 'recherche', 'qlib'] },
  { file: 'docs/PORTFOLIO-STATISTICS.md', id: 'tech_module_portfolio_stats', type: 'project', filename: 'MODULE--Statistiques-portefeuille.md', tags: ['module', 'quant', 'lean'] },
  { file: 'docs/HISTORY-QUALITY.md', id: 'tech_module_history_quality', type: 'project', filename: 'MODULE--Qualite-historiques.md', tags: ['module', 'donnees', 'yfinance'] },
  { file: 'docs/AEGIS-AUDIT-ET-FEUILLE-DE-ROUTE.md', id: 'tech_aegis_overview', type: 'project', filename: 'AEGIS--Architecture-et-feuille-de-route.md', tags: ['aegis', 'architecture'] },
  { file: 'docs/design/AEGIS-BRAND.md', id: 'tech_aegis_brand', type: 'project', filename: 'AEGIS--Identite-et-design.md', tags: ['aegis', 'design'] },
  { file: 'docs/DESKTOP.md', id: 'tech_aegis_desktop', type: 'project', filename: 'AEGIS--Application-de-bureau.md', tags: ['aegis', 'bureau', 'performance'] },
  { file: 'docs/research/AEGIS-VALIDATION-2026-12.md', id: 'tech_aegis_validation', type: 'project', filename: 'AEGIS--Etude-de-validation.md', tags: ['aegis', 'recherche', 'validation'] },
  { file: 'docs/oss/COMPARATIF-AEGIS-2026-12-22.md', id: 'tech_aegis_oss', type: 'project', filename: 'AEGIS--Comparatif-open-source.md', tags: ['aegis', 'open-source'] },
  { file: 'IMPLEMENTATION_STATUS.md', id: 'tech_aegis_status', type: 'project', filename: 'AEGIS--Etat-et-limites.md', tags: ['aegis', 'etat'] },
  { file: 'RUNBOOK.md', id: 'tech_aegis_runbook', type: 'project', filename: 'AEGIS--Exploitation.md', tags: ['aegis', 'installation', 'configuration'] },
  { file: 'DEPENDENCIES.md', id: 'tech_aegis_dependencies', type: 'project', filename: 'AEGIS--Dependances.md', tags: ['aegis', 'dependances'] },
  { file: 'TESTS.md', id: 'tech_aegis_tests', type: 'project', filename: 'AEGIS--Tests.md', tags: ['aegis', 'tests'] },
  { file: 'docs/LLM-ROUTER.md', id: 'tech_module_llm_router', type: 'project', filename: 'MODULE--Routeur-LLM.md', tags: ['module', 'ia', 'litellm'] },
]);

const DECISION_LABELS = Object.freeze({ integre: 'integrated', porte: 'ported (code adapted with attribution)', idees: 'ideas reimplemented', ecarte: 'rejected' });
export const REPOSITORY_EVALUATION_FILE = 'docs/oss/evaluation-2026-12-21.json';

/** Une note `repository` par dépôt évalué (source : docs/oss/evaluation-*.json). */
export function buildRepositoryNotes(rootDir) {
  const abs = path.join(rootDir, REPOSITORY_EVALUATION_FILE);
  if (!fs.existsSync(abs)) return [];
  const data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  return (data.repositories || []).map((r) => {
    const slug = String(r.repo).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return {
      id: `repository_${slug.replace(/-/g, '_')}`,
      type: 'repository',
      folder: TECH_FOLDER,
      filename: `DEPOT--${slug}.md`,
      sectionName: 'repository',
      status: r.decision,
      links: [],
      tags: ['depot', r.domain, r.decision],
      source: { name: REPOSITORY_EVALUATION_FILE, url: r.repo.includes('/') ? `https://github.com/${r.repo}` : null, retrieved_at: data.evaluated_at },
      autoBody: `# ${r.repo}

- Decision: **${DECISION_LABELS[r.decision] || r.decision}** · Domain: ${r.domain} · Licence: ${r.licence}
- Code read: ${r.read ? `yes, commit \`${r.commit}\`` : 'no (decision based on documentation and project constraints)'} · Evaluated on ${data.evaluated_at}

## Contribution
${r.what}

## Location in AEGIS
${(r.where || []).map((w) => `- \`${w}\``).join('\n') || '- None (not adopted).'}

## Limits and reasons
${r.limits || 'No particular limit noted.'}`,
    };
  });
}

export function buildDocumentNotes(rootDir) {
  return TECH_DOCUMENTS.flatMap((doc) => {
    const abs = path.join(rootDir, doc.file);
    if (!fs.existsSync(abs)) return [];
    const markdown = fs.readFileSync(abs, 'utf8');
    return [{
      id: doc.id,
      type: doc.type,
      folder: TECH_FOLDER,
      filename: doc.filename,
      sectionName: 'document',
      status: 'active',
      links: [],
      tags: doc.tags,
      source: { name: doc.file, url: null, retrieved_at: null },
      autoBody: `> Copy generated from \`${doc.file}\` (versioned source of truth in the repository).\n\n${neutralizeMarkers(markdown).trim()}`,
    }];
  });
}

function providerBody(entry, view) {
  const credential = view?.credential || { present: false, origin: 'none' };
  const state = view?.connection_state || null;
  const lastTest = credential.last_test || null;
  const missing = 'Missing data';
  const credentialLine = entry.auth_type === 'api_key'
    ? `${credential.present ? `present (origin: ${credential.origin === 'env' ? 'environment variable' : 'encrypted store'})` : 'absent'} · variable: \`${entry.env_credential || missing}\``
    : 'no key required';
  return `# ${entry.name}

## Identity
- Identifier: \`${entry.id}\` · Category: ${entry.category} · Country: ${entry.country || missing} · Priority: ${entry.priority ?? missing}
- Documentation: ${entry.docs_url || missing}
- Base URL: ${entry.base_url || missing}
- Sign-up: ${entry.signup_url || 'no sign-up'}

## Access
- Authentication: ${entry.auth_type} — ${entry.auth_note || missing}
- Key: ${credentialLine}
- Pricing: ${entry.pricing || missing}

## Terms
- Quotas: ${entry.quota_note || missing}
- Licence: ${entry.license_note || missing}
- Publication delay: ${entry.delay || missing}

## Data covered
- ${entry.coverage || missing}
- Internal sources fed: ${(entry.sources || []).map((s) => `\`${s}\``).join(', ') || 'none'}

## State observed on this instance
- Integration: ${entry.integration_status}
- Connection: ${state ? (CONNECTION_LABELS[state] || state) : missing}
- Last test: ${lastTest ? `${lastTest.status}${lastTest.http_status ? ` (HTTP ${lastTest.http_status})` : ''} on ${lastTest.at}` : 'no test recorded'}

> Never paste a key or a token into this note: enter it in Admin › Providers (AES-256-GCM store) or \`.env\`.`;
}

export function buildProviderNotes(providerViews = []) {
  const views = new Map(providerViews.map((v) => [v.id, v]));
  return PROVIDER_CATALOG.map((entry) => ({
    id: `api_provider_${entry.id}`,
    type: 'api_provider',
    folder: TECH_FOLDER,
    filename: `API--${entry.id}.md`,
    sectionName: 'api_provider',
    status: views.get(entry.id)?.connection_state || entry.integration_status,
    links: [],
    tags: ['fournisseur-api', entry.category, entry.auth_type === 'api_key' ? 'cle-requise' : 'sans-cle'],
    source: { name: 'PROVIDER_CATALOG (src/ingestion/providerRegistry.js)', url: entry.docs_url || null, retrieved_at: null },
    autoBody: providerBody(entry, views.get(entry.id)),
  }));
}

/**
 * Synchronise ADR et fournisseurs dans le vault. Ne lève pas : une note en échec est comptée
 * et la synchronisation continue (le vault reste une mémoire, pas une dépendance critique).
 */
export async function syncTechnicalMemory(vault, { rootDir, providers = null } = {}) {
  let views = [];
  try { views = providers?.list ? providers.list() : []; } catch { views = []; }
  const notes = [...buildAdrNotes(rootDir), ...buildDocumentNotes(rootDir), ...buildRepositoryNotes(rootDir), ...buildProviderNotes(views)];
  const result = { written: 0, unchanged: 0, failed: 0 };
  await vault.batch(async () => { for (const note of notes) {
    try {
      const res = await vault.upsertNote(note, { skipUnchanged: true });
      if (res?.unchanged) result.unchanged += 1; else result.written += 1;
    } catch (err) {
      if (err?.code === 'VAULT_SYNC_ABORTED') throw err; // arrêt demandé : ne pas parcourir le reste
      result.failed += 1;
    }
  } });
  return result;
}
