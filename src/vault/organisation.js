/**
 * Organisation du vault Obsidian (spec §5.11) — couche de navigation PUREMENT ADDITIVE.
 *
 * - Les 16 dossiers historiques et les chemins de notes existants ne sont jamais renommés ni déplacés.
 * - Les cartes de contenu (MOC) vivent dans `00_Home/` et sont écrites via `upsertNote()` uniquement.
 * - Les liens générés pointent exclusivement vers des fichiers présents lors du listage du vault.
 * - Les modèles de `13_Templates/` sont créés s'ils sont absents et ne sont jamais réécrits.
 *
 * Ce module ne contient que des fonctions pures (aucune E/S) : l'orchestration et les écritures
 * restent dans `ObsidianVaultClient.buildNavigation()`.
 */

export const NAV_FOLDER = '00_Home';
export const TEMPLATES_FOLDER = '13_Templates';
export const NAV_SECTION = 'navigation';

/** Clés de frontmatter attendues sur toute note générée par l'application. */
export const STANDARD_FRONTMATTER_KEYS = ['id', 'type', 'created', 'updated', 'source', 'tags'];

export const HOME_NOTE = Object.freeze({ id: 'moc_accueil', filename: 'MOC--Accueil.md', title: 'AEGIS home' });
export const DASHBOARD_NOTE = Object.freeze({ id: 'moc_tableaux_de_bord', filename: 'MOC--Tableaux-de-bord.md', title: 'Dashboards' });

/**
 * Tableaux de bord natifs Obsidian (Bases, plugin cœur, Obsidian ≥ 1.9) embarqués dans des blocs ```base.
 * Ils filtrent sur les propriétés standard écrites par `upsertNote()` (`type`, `status`, `ticker`, `updated`)
 * et excluent toujours les modèles de `13_Templates/` (qui portent eux aussi un `type`).
 * Syntaxe : https://help.obsidian.md/bases/syntax (filters and/or/not, views table, groupBy, order, limit).
 */
export const DASHBOARD_SPECS = Object.freeze([
  { key: 'projets', title: 'Projects and development status', types: ['project'], groupBy: 'status', columns: ['status', 'updated'] },
  { key: 'recherche', title: 'Recherche quantitative', types: ['research', 'model', 'feature', 'lesson', 'calibration'], groupBy: 'type', columns: ['type', 'status', 'updated'] },
  { key: 'experiences', title: 'Experiments', types: ['experiment'], groupBy: 'status', columns: ['status', 'confidence', 'updated'] },
  { key: 'previsions', title: 'Forecasts and recommendations', types: ['forecast', 'recommendation'], groupBy: 'type', columns: ['ticker', 'status', 'confidence', 'updated'] },
  { key: 'intelligence', title: 'Market intelligence', types: ['news', 'macro', 'dividend', 'market_event', 'earnings'], groupBy: 'type', columns: ['ticker', 'status', 'updated'] },
  { key: 'strategies', title: 'Strategies and Discord', types: ['strategy', 'discord_source', 'discord_contributor', 'discord_forecast'], groupBy: 'type', columns: ['status', 'updated'] },
  { key: 'securite', title: 'Security', types: ['security_incident'], groupBy: 'status', columns: ['status', 'updated'] },
  { key: 'decisions', title: 'Decisions', types: ['architecture_decision', 'adr', 'decision'], groupBy: 'status', columns: ['type', 'status', 'updated'] },
  { key: 'integrations', title: 'API integrations', types: ['api_provider'], groupBy: 'status', columns: ['status', 'updated'] },
]);
const DASHBOARD_ROW_LIMIT = 200;

const MAX_LINKS_PER_SECTION = 300;

/**
 * Cartes de contenu par domaine. Une note est classée par son `type` (frontmatter indexé),
 * puis, à défaut, par son dossier d'origine (`folders`). Chaque dossier n'apparaît qu'une fois.
 */
export const HUB_SPECS = Object.freeze([
  {
    key: 'entreprises',
    id: 'moc_entreprises',
    filename: 'MOC--Entreprises.md',
    title: 'Companies & sectors',
    description: 'Company briefs, sectors, published results and history.',
    sections: [
      { label: 'Tracked companies', types: ['company'], folders: ['01_Entreprises'] },
      { label: 'Sectors', types: ['sector'], folders: [] },
      { label: 'Published results', types: ['earnings'], folders: ['03_Resultats'], recentFirst: true },
      { label: 'History', types: ['history'], folders: ['02_Historique'] },
    ],
  },
  {
    key: 'previsions',
    id: 'moc_previsions',
    filename: 'MOC--Previsions-Recommandations.md',
    title: 'Forecasts & recommendations',
    description: 'Probabilistic forecasts (P10/P50/P90) and associated recommendations.',
    sections: [
      { label: 'Forecasts', types: ['forecast'], folders: ['05_Previsions'], recentFirst: true },
      { label: 'Recommendations', types: ['recommendation'], folders: ['06_Recommandations'], recentFirst: true },
    ],
  },
  {
    key: 'strategies',
    id: 'moc_strategies',
    filename: 'MOC--Strategies-Discord.md',
    title: 'Strategies & Discord',
    description: 'Portfolio strategies and authorized Discord sources (servers, contributors, signals).',
    sections: [
      { label: 'Strategies', types: ['strategy'], folders: ['07_Strategies'] },
      { label: 'Serveurs Discord', types: ['discord_source'], folders: ['10_Discord'] },
      { label: 'Discord contributors', types: ['discord_contributor'], folders: [] },
      { label: 'Discord signals', types: ['discord_forecast'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'recherche',
    id: 'moc_recherche',
    filename: 'MOC--Recherche-Experiences.md',
    title: 'Research & experiments',
    description: 'Learning, calibration, research, models, features and experiments.',
    sections: [
      { label: 'Apprentissage & calibration', types: ['lesson', 'calibration'], folders: ['11_Apprentissage'], recentFirst: true },
      { label: 'Recherches', types: ['research'], folders: [] },
      { label: 'Models', types: ['model'], folders: [] },
      { label: 'Features', types: ['feature'], folders: [] },
      { label: 'Experiments', types: ['experiment'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'intelligence',
    id: 'moc_intelligence',
    filename: 'MOC--Intelligence-Marche.md',
    title: 'Market intelligence',
    description: 'News, macro, dividends, market events, insiders, political disclosures and alerts.',
    sections: [
      { label: 'News', types: ['news'], folders: ['09_Actualites'], recentFirst: true },
      { label: 'Macro', types: ['macro'], folders: ['08_Macro_Secteurs'] },
      { label: 'Dividends', types: ['dividend'], folders: ['04_Dividendes'], recentFirst: true },
      { label: 'Market events', types: ['market_event'], folders: [], recentFirst: true },
      { label: 'Insiders, political disclosures & alerts', types: ['insider', 'political', 'alert'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'rapports',
    id: 'moc_rapports',
    filename: 'MOC--Rapports-Journal.md',
    title: 'Reports & journal',
    description: 'Validated weekly reports and journal entries.',
    sections: [
      { label: 'Weekly reports', types: ['weekly_report'], folders: ['12_Rapports_Hebdo'], recentFirst: true },
      { label: 'Journal', types: ['journal'], folders: ['15_Journal'], recentFirst: true },
    ],
  },
  {
    key: 'decisions',
    id: 'moc_decisions',
    filename: 'MOC--Decisions-ADR.md',
    title: 'Decisions, ADR & technical',
    description: 'Architecture decisions, projects, repositories, API providers and security incidents.',
    sections: [
      { label: 'Architecture decisions (ADR)', types: ['architecture_decision', 'adr', 'decision'], folders: [], recentFirst: true },
      { label: 'Projets', types: ['project'], folders: [] },
      { label: 'Repositories', types: ['repository'], folders: [] },
      { label: 'API providers', types: ['api_provider'], folders: [] },
      { label: 'Security incidents', types: ['security_incident'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'modeles',
    id: 'moc_modeles',
    filename: 'MOC--Modeles.md',
    title: 'Note templates',
    description: 'Templates available in 13_Templates (Obsidian “Templates” plugin).',
    templates: true,
    sections: [
      { label: 'AEGIS templates', types: [], folders: [] },
      { label: 'Other templates', types: [], folders: [] },
    ],
  },
]);

const frontmatterHeader = (spec) => [
  '---',
  'id: "{{title}}"',
  `type: ${spec.type}`,
  'ticker: null',
  'created: "{{date:YYYY-MM-DD}}"',
  'updated: "{{date:YYYY-MM-DD}}"',
  'source: { name: "manual entry", url: null, retrieved_at: null }',
  `status: ${spec.status}`,
  'links: []',
  `tags: ${JSON.stringify(spec.tags)}`,
  'schema_version: 1',
  `template_id: ${spec.id}`,
  '---',
].join('\n');

/** Modèles créés une seule fois dans `13_Templates/` ; jamais réécrits ensuite. */
export const TEMPLATE_SPECS = Object.freeze([
  {
    id: 'template_projet', filename: 'TEMPLATE--projet.md', label: 'Projet', type: 'project', status: 'brouillon', tags: ['projet'],
    purpose: 'frame a project (objective, scope, milestones).',
    sections: [
      ['Objective', ['Problem addressed:', 'Expected result (measurable):']],
      ['Scope', ['Included:', 'Excluded:']],
      ['Livrables & jalons', ['- [ ] Milestone 1 — target date:']],
      ['Risks & dependencies', ['Risque :', 'Mitigation :']],
      ['Links', ['Repositories: ', 'Decisions (ADR): ']],
    ],
  },
  {
    id: 'template_depot', filename: 'TEMPLATE--depot.md', label: 'Repository', type: 'repository', status: 'actif', tags: ['depot'],
    purpose: 'document a code repository and its role.',
    sections: [
      ['Identity', ['Repository URL:', 'Default branch:', 'Licence :']],
      ['Stack', ['Language & runtime:', 'Notable dependencies:']],
      ['Role in AEGIS', ['Function:', 'Modules consommateurs :']],
      ['Verification', ['Test command:', 'Last verification:']],
      ['Points d’attention', ['Known debt:']],
    ],
  },
  {
    id: 'template_recherche', filename: 'TEMPLATE--recherche.md', label: 'Recherche', type: 'research', status: 'en_cours', tags: ['recherche'],
    purpose: 'formalize a research question and its results.',
    sections: [
      ['Question de recherche', ['Question :', 'Hypothesis:']],
      ['Data & sources', ['Sources (provenance, licence) :', 'Point-in-time availability:']],
      ['Method', ['Protocol:', 'Anticipated biases (look-ahead, survivorship):']],
      ['Results', ['Result: Missing data']],
      ['Limits & next steps', ['Limits:', 'Next step:']],
    ],
  },
  {
    id: 'template_modele', filename: 'TEMPLATE--modele.md', label: 'Model', type: 'model', status: 'brouillon', tags: ['modele'],
    purpose: 'describe a quantitative model and its validation.',
    sections: [
      ['Forecasting objective', ['Target:', 'Horizon :']],
      ['Inputs', ['Features used:', 'Frequency & availability:']],
      ['Method', ['Algorithm:', 'Hyperparameters:']],
      ['Validation', ['Scheme (walk-forward, purge, embargo):', 'Out-of-sample metrics:', 'Calibration (Brier, P10–P90 coverage):']],
      ['Status & limits', ['Deployment status:', 'Known limits:']],
    ],
  },
  {
    id: 'template_feature', filename: 'TEMPLATE--feature.md', label: 'Feature', type: 'feature', status: 'brouillon', tags: ['feature'],
    purpose: 'specify an explanatory variable without temporal leakage.',
    sections: [
      ['Definition', ['Technical name:', 'Formule :']],
      ['Source & availability', ['Source:', 'Availability date (point-in-time):', 'Calculation window:']],
      ['Checks', ['Test anti look-ahead :', 'Missing values (null, never 0):']],
      ['Usage', ['Consumer models:']],
    ],
  },
  {
    id: 'template_experience', filename: 'TEMPLATE--experience.md', label: 'Experiment', type: 'experiment', status: 'planifiee', tags: ['experience'],
    purpose: 'record a reproducible experiment.',
    sections: [
      ['Hypothesis', ['Hypothesis tested:', 'Success criterion defined before execution:']],
      ['Protocol', ['Dataset & period:', 'Command executed:', 'Commit :']],
      ['Results', ['Metrics: Missing data', 'Confidence interval:']],
      ['Conclusion', ['Hypothesis retained / rejected:', 'Decision taken:']],
    ],
  },
  {
    id: 'template_strategie', filename: 'TEMPLATE--strategie.md', label: 'Strategy', type: 'strategy', status: 'proposée', tags: ['strategie'],
    purpose: 'document a strategy, its constraints and its invalidation.',
    sections: [
      ['Thesis', ['Thesis:', 'Horizon :']],
      ['Universe & rules', ['Universe:', 'Entry rules:', 'Exit rules:']],
      ['Risk constraints', ['Target volatility:', 'Maximum weight per holding:', 'Tolerated drawdown:']],
      ['Allocation', ['- [[TICKER]]: weight — rationale']],
      ['Invalidation & monitoring', ['Condition d’invalidation :', 'Review date:']],
    ],
  },
  {
    id: 'template_evenement_marche', filename: 'TEMPLATE--evenement-marche.md', label: 'Market event', type: 'market_event', status: 'ouvert', tags: ['evenement-marche'],
    purpose: 'record a market event and its effects.',
    sections: [
      ['Event', ['Date :', 'Description :', 'Source (URL, collection date):']],
      ['Exposure', ['Tickers concerned:', 'Sectors concerned:']],
      ['Expected impact', ['Direction :', 'Estimated duration:', 'Forecasts to review:']],
      ['Monitoring', ['After-the-fact finding:']],
    ],
  },
  {
    id: 'template_fournisseur_api', filename: 'TEMPLATE--fournisseur-api.md', label: 'API provider', type: 'api_provider', status: 'evaluation', tags: ['fournisseur-api'],
    purpose: 'assess an external data source. Never paste a key or a token into this note.',
    sections: [
      ['Identity', ['Name:', 'Documentation :', 'Configuration variable (.env, no value):']],
      ['Conditions', ['Licence & terms of use:', 'Rate limits:', 'Cost:']],
      ['Data covered', ['Scope:', 'Frequency:', 'Point-in-time availability:']],
      ['Reliability', ['Observed incidents:', 'Circuit breaker (CircuitBreaker):']],
    ],
  },
  {
    id: 'template_incident_securite', filename: 'TEMPLATE--incident-securite.md', label: 'Security incident', type: 'security_incident', status: 'ouvert', tags: ['incident-securite'],
    purpose: 'track a security incident. Never paste a secret, a token or a password.',
    sections: [
      ['Detection', ['Detection date:', 'Severity (low / medium / high / critical):', 'Detected by:']],
      ['Description & scope', ['Description :', 'Systems and data concerned:']],
      ['Actions', ['Immediate actions (revocation, rotation):', 'Root cause:', 'Actions correctives :']],
      ['Closure', ['Closure date:', 'Lessons learned:']],
    ],
  },
  {
    id: 'template_decision_architecture', filename: 'TEMPLATE--decision-architecture.md', label: 'Architecture decision', type: 'architecture_decision', status: 'proposée', tags: ['adr', 'decision'],
    purpose: 'record an architecture decision (ADR format).',
    sections: [
      ['Context', ['Problem:', 'Constraints:']],
      ['Decision', ['Chosen decision:']],
      ['Alternatives considered', ['Option A :', 'Option B :']],
      ['Consequences', ['Positives :', 'Negative & accepted debt:']],
      ['Status', ['Status (proposed / accepted / superseded):', 'Supersedes / superseded by:']],
    ],
  },
]);

/** Document complet d'un modèle (placeholders `{{title}}`/`{{date}}` du plugin « Modèles » d'Obsidian). */
export function templateDocument(spec) {
  const body = spec.sections.map(([heading, lines]) => `## ${heading}\n${lines.map((l) => (l.startsWith('- ') ? l : `- ${l}`)).join('\n')}`).join('\n\n');
  return `${frontmatterHeader(spec)}
# {{title}}

> AEGIS template “${spec.label}”: ${spec.purpose}
> Unknown value: write “Missing data”, never 0.

${body}

## Personal notes
<!-- HUMAN:START -->

<!-- HUMAN:END -->
`;
}

const UNLINKABLE = /[[\]|#^]/;

export function noteBasename(rel) {
  const name = String(rel).split('/').pop();
  return name.endsWith('.md') ? name.slice(0, -3) : name;
}

/** Lien explicite par chemin (sans ambiguïté si deux notes partagent un nom). */
export function wikilink(rel, label = null) {
  const target = String(rel).replace(/\.md$/i, '');
  const display = String(label ?? noteBasename(rel)).replace(/[[\]|]/g, ' ').trim() || noteBasename(rel);
  if (UNLINKABLE.test(target)) return `\`${rel}\``; // nom incompatible avec un wikilink : texte brut, jamais un lien cassé
  return `[[${target}|${display}]]`;
}

function displayLabel(rel) {
  const base = noteBasename(rel);
  return base === '_Index' ? 'Company index' : base;
}

/**
 * Classe les fichiers Markdown listés en domaines de navigation.
 * @param {string[]} files chemins relatifs listés (seuls ces fichiers peuvent être liés)
 * @param {object[]} entries entrées de `vault_index.json` (id, path, type)
 */
export function classifyVaultNotes(files, entries = []) {
  const byPath = new Map();
  for (const entry of entries) if (entry && typeof entry.path === 'string') byPath.set(entry.path, entry);
  const hubs = Object.fromEntries(HUB_SPECS.map((hub) => [hub.key, hub.sections.map(() => [])]));
  const typeRoute = new Map();
  const folderRoute = new Map();
  for (const hub of HUB_SPECS) {
    if (hub.templates) continue;
    hub.sections.forEach((section, i) => {
      for (const type of section.types) typeRoute.set(type, [hub.key, i]);
      for (const folder of section.folders) folderRoute.set(folder, [hub.key, i]);
    });
  }
  const templateNames = new Set([...TEMPLATE_SPECS.map((t) => t.filename), 'TEMPLATE--note-aegis.md']);
  const inbox = [];
  const unclassified = [];
  let conflicts = 0;
  const typeCounts = {};
  const keyNotes = { index: null, calibration: null, latestReport: null };

  for (const rel of [...new Set(files)].filter((f) => f.endsWith('.md')).sort()) {
    const top = rel.split('/')[0];
    if (rel.startsWith('00_Inbox/conflicts/')) { conflicts += 1; continue; }
    if (top === '99_Archive' || top === '14_Attachments' || rel.split('/').some((part) => part.startsWith('.'))) continue;
    if (top === TEMPLATES_FOLDER) {
      hubs.modeles[templateNames.has(rel.slice(TEMPLATES_FOLDER.length + 1)) ? 0 : 1].push(rel);
      continue;
    }
    const entry = byPath.get(rel);
    if (entry?.type === 'moc') continue;
    if (entry?.type) typeCounts[entry.type] = (typeCounts[entry.type] || 0) + 1;
    if (entry?.id === 'index_entreprises') keyNotes.index = rel;
    if (entry?.id === 'calibration_scorecard') keyNotes.calibration = rel;
    if (entry?.type === 'weekly_report' && (!keyNotes.latestReport || noteBasename(rel) > noteBasename(keyNotes.latestReport))) keyNotes.latestReport = rel;
    const route = (entry?.type && typeRoute.get(entry.type)) || (top !== rel ? folderRoute.get(top) : null);
    if (route) hubs[route[0]][route[1]].push(rel);
    else if (top === '00_Inbox' && top !== rel) inbox.push(rel);
    else unclassified.push(rel);
  }
  return { hubs, inbox, unclassified, conflicts, keyNotes, typeCounts };
}

function renderList(rels, { recentFirst = false, emptyText = '_No note yet._' } = {}) {
  if (!rels.length) return `- ${emptyText}`;
  const sorted = [...rels].sort((a, b) => {
    const cmp = noteBasename(a).localeCompare(noteBasename(b), 'fr') || a.localeCompare(b);
    return recentFirst ? -cmp : cmp;
  });
  const shown = sorted.slice(0, MAX_LINKS_PER_SECTION).map((rel) => `- ${wikilink(rel, displayLabel(rel))}`);
  if (sorted.length > MAX_LINKS_PER_SECTION) shown.push(`- … and ${sorted.length - MAX_LINKS_PER_SECTION} more notes (browse the source folder).`);
  return shown.join('\n');
}

export function hubNoteCount(hubKey, plan) {
  return (plan.hubs[hubKey] || []).reduce((sum, list) => sum + list.length, 0);
}

/** Corps AUTO d'une carte de domaine : déterministe (aucune date), donc stable entre deux exécutions. */
export function renderHubBody(hub, plan, { templateLink = null } = {}) {
  const lists = plan.hubs[hub.key];
  const parts = [`# ${hub.title}`, '', `> Map of content generated by AEGIS: ${hub.description} Only existing notes are linked; add your own links under “Personal notes”.`];
  hub.sections.forEach((section, i) => {
    parts.push('', `## ${section.label} (${lists[i].length})`, renderList(lists[i], { recentFirst: section.recentFirst }));
  });
  if (hub.key === 'decisions' && templateLink && hubNoteCount('decisions', plan) === 0) {
    parts.push('', `To record a first decision: ${templateLink}.`);
  }
  return parts.join('\n');
}

/** Corps AUTO de l'accueil. `hubLinks` ne contient que les cartes effectivement présentes. */
export function renderHomeBody(plan, hubLinks, { dashboardRel = null } = {}) {
  const parts = [
    `# ${HOME_NOTE.title}`,
    '',
    '> Vault entry point. The numbered folders stay unchanged; this page and the maps of content in `00_Home/` are regenerated by AEGIS at each synchronization.',
    '',
    '## Maps of content',
  ];
  if (!hubLinks.length) parts.push('- _No map available._');
  for (const { hub, rel } of hubLinks) {
    parts.push(`- ${wikilink(rel, hub.title)} — ${hubNoteCount(hub.key, plan)} note(s) · ${hub.description}`);
  }
  if (dashboardRel) parts.push(`- ${wikilink(dashboardRel, DASHBOARD_NOTE.title)} — native Obsidian views (Bases) by type and status.`);
  const keys = [
    [plan.keyNotes.index, 'Company index'],
    [plan.keyNotes.calibration, 'Scorecard de calibration'],
    [plan.keyNotes.latestReport, `Latest weekly report (${plan.keyNotes.latestReport ? noteBasename(plan.keyNotes.latestReport) : ''})`],
  ].filter(([rel]) => rel);
  parts.push('', '## Key notes', keys.length ? keys.map(([rel, label]) => `- ${wikilink(rel, label)}`).join('\n') : '- _No key note yet._');
  parts.push('', `## Inbox (${plan.inbox.length})`, renderList(plan.inbox, { emptyText: 'Nothing to sort.' }));
  parts.push(`- AUTO conflicts awaiting review in \`00_Inbox/conflicts/\`: ${plan.conflicts}`);
  parts.push('', `## Unclassified notes (${plan.unclassified.length})`, renderList(plan.unclassified, { emptyText: 'None.' }));
  parts.push('', '## Vault rules',
    '- Content between `HUMAN:START` and `HUMAN:END` is never modified by the engine.',
    '- `AUTO` blocks are regenerated; a manual change made there is saved as a conflict in `00_Inbox/conflicts/`.',
    '- Read-only audit: `npm run vault:audit`.');
  return parts.join('\n');
}

/** Bloc ```base d'un tableau de bord (YAML conforme à la syntaxe Bases ; chaînes JSON = YAML valide). */
export function renderBaseBlock(spec) {
  const q = (value) => JSON.stringify(value);
  const lines = [
    '```base',
    'filters:',
    '  and:',
    '    - file.ext == "md"',
    '    - not:',
    `        - file.inFolder(${q(TEMPLATES_FOLDER)})`,
    `        - file.inFolder(${q(NAV_FOLDER)})`,
    '    - or:',
    ...spec.types.map((type) => `        - ${q(`type == ${q(type)}`)}`),
    'views:',
    '  - type: table',
    `    name: ${q(spec.title)}`,
    `    limit: ${DASHBOARD_ROW_LIMIT}`,
    '    groupBy:',
    `      property: note.${spec.groupBy}`,
    '      direction: ASC',
    '    order:',
    '      - file.name',
    ...spec.columns.map((column) => `      - note.${column}`),
    '```',
  ];
  return lines.join('\n');
}

/** Corps AUTO des tableaux de bord : déterministe (comptes issus de l'index, aucune date). */
export function renderDashboardsBody(plan) {
  const counts = plan.typeCounts || {};
  const parts = [
    `# ${DASHBOARD_NOTE.title}`,
    '',
    '> Native Obsidian views (**Bases** core plugin, Obsidian ≥ 1.9). Without this plugin, each block is displayed as code:',
    '> the maps of content in `00_Home/` remain the reference navigation. The counts shown are those of the',
    '> `vault_index.json` index at the last synchronization; the tables themselves are recalculated live in Obsidian.',
  ];
  for (const spec of DASHBOARD_SPECS) {
    const total = spec.types.reduce((sum, type) => sum + (counts[type] || 0), 0);
    const detail = spec.types.map((type) => `\`${type}\` ${counts[type] || 0}`).join(' · ');
    parts.push('', `## ${spec.title} (${total})`, `Types : ${detail}.`, '', renderBaseBlock(spec));
  }
  return parts.join('\n');
}
