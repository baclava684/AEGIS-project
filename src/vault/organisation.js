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

export const HOME_NOTE = Object.freeze({ id: 'moc_accueil', filename: 'MOC--Accueil.md', title: 'Accueil Méridien' });
export const DASHBOARD_NOTE = Object.freeze({ id: 'moc_tableaux_de_bord', filename: 'MOC--Tableaux-de-bord.md', title: 'Tableaux de bord' });

/**
 * Tableaux de bord natifs Obsidian (Bases, plugin cœur, Obsidian ≥ 1.9) embarqués dans des blocs ```base.
 * Ils filtrent sur les propriétés standard écrites par `upsertNote()` (`type`, `status`, `ticker`, `updated`)
 * et excluent toujours les modèles de `13_Templates/` (qui portent eux aussi un `type`).
 * Syntaxe : https://help.obsidian.md/bases/syntax (filters and/or/not, views table, groupBy, order, limit).
 */
export const DASHBOARD_SPECS = Object.freeze([
  { key: 'projets', title: 'Projets et statut de développement', types: ['project'], groupBy: 'status', columns: ['status', 'updated'] },
  { key: 'recherche', title: 'Recherche quantitative', types: ['research', 'model', 'feature', 'lesson', 'calibration'], groupBy: 'type', columns: ['type', 'status', 'updated'] },
  { key: 'experiences', title: 'Expériences', types: ['experiment'], groupBy: 'status', columns: ['status', 'confidence', 'updated'] },
  { key: 'previsions', title: 'Prévisions et recommandations', types: ['forecast', 'recommendation'], groupBy: 'type', columns: ['ticker', 'status', 'confidence', 'updated'] },
  { key: 'intelligence', title: 'Intelligence de marché', types: ['news', 'macro', 'dividend', 'market_event', 'earnings'], groupBy: 'type', columns: ['ticker', 'status', 'updated'] },
  { key: 'strategies', title: 'Stratégies et Discord', types: ['strategy', 'discord_source', 'discord_contributor', 'discord_forecast'], groupBy: 'type', columns: ['status', 'updated'] },
  { key: 'securite', title: 'Sécurité', types: ['security_incident'], groupBy: 'status', columns: ['status', 'updated'] },
  { key: 'decisions', title: 'Décisions', types: ['architecture_decision', 'adr', 'decision'], groupBy: 'status', columns: ['type', 'status', 'updated'] },
  { key: 'integrations', title: 'Intégrations API', types: ['api_provider'], groupBy: 'status', columns: ['status', 'updated'] },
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
    title: 'Entreprises & secteurs',
    description: 'Fiches sociétés, secteurs, résultats publiés et historique.',
    sections: [
      { label: 'Entreprises suivies', types: ['company'], folders: ['01_Entreprises'] },
      { label: 'Secteurs', types: ['sector'], folders: [] },
      { label: 'Résultats publiés', types: ['earnings'], folders: ['03_Resultats'], recentFirst: true },
      { label: 'Historique', types: ['history'], folders: ['02_Historique'] },
    ],
  },
  {
    key: 'previsions',
    id: 'moc_previsions',
    filename: 'MOC--Previsions-Recommandations.md',
    title: 'Prévisions & recommandations',
    description: 'Prévisions probabilistes (P10/P50/P90) et recommandations associées.',
    sections: [
      { label: 'Prévisions', types: ['forecast'], folders: ['05_Previsions'], recentFirst: true },
      { label: 'Recommandations', types: ['recommendation'], folders: ['06_Recommandations'], recentFirst: true },
    ],
  },
  {
    key: 'strategies',
    id: 'moc_strategies',
    filename: 'MOC--Strategies-Discord.md',
    title: 'Stratégies & Discord',
    description: 'Stratégies de portefeuille et sources Discord autorisées (serveurs, contributeurs, signaux).',
    sections: [
      { label: 'Stratégies', types: ['strategy'], folders: ['07_Strategies'] },
      { label: 'Serveurs Discord', types: ['discord_source'], folders: ['10_Discord'] },
      { label: 'Contributeurs Discord', types: ['discord_contributor'], folders: [] },
      { label: 'Signaux Discord', types: ['discord_forecast'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'recherche',
    id: 'moc_recherche',
    filename: 'MOC--Recherche-Experiences.md',
    title: 'Recherche & expériences',
    description: 'Apprentissage, calibration, recherches, modèles, features et expériences.',
    sections: [
      { label: 'Apprentissage & calibration', types: ['lesson', 'calibration'], folders: ['11_Apprentissage'], recentFirst: true },
      { label: 'Recherches', types: ['research'], folders: [] },
      { label: 'Modèles', types: ['model'], folders: [] },
      { label: 'Features', types: ['feature'], folders: [] },
      { label: 'Expériences', types: ['experiment'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'intelligence',
    id: 'moc_intelligence',
    filename: 'MOC--Intelligence-Marche.md',
    title: 'Intelligence de marché',
    description: 'Actualités, macro, dividendes, événements de marché, initiés, déclarations politiques et alertes.',
    sections: [
      { label: 'Actualités', types: ['news'], folders: ['09_Actualites'], recentFirst: true },
      { label: 'Macro', types: ['macro'], folders: ['08_Macro_Secteurs'] },
      { label: 'Dividendes', types: ['dividend'], folders: ['04_Dividendes'], recentFirst: true },
      { label: 'Événements de marché', types: ['market_event'], folders: [], recentFirst: true },
      { label: 'Initiés, déclarations politiques & alertes', types: ['insider', 'political', 'alert'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'rapports',
    id: 'moc_rapports',
    filename: 'MOC--Rapports-Journal.md',
    title: 'Rapports & journal',
    description: 'Rapports hebdomadaires validés et billets du journal.',
    sections: [
      { label: 'Rapports hebdomadaires', types: ['weekly_report'], folders: ['12_Rapports_Hebdo'], recentFirst: true },
      { label: 'Journal', types: ['journal'], folders: ['15_Journal'], recentFirst: true },
    ],
  },
  {
    key: 'decisions',
    id: 'moc_decisions',
    filename: 'MOC--Decisions-ADR.md',
    title: 'Décisions, ADR & technique',
    description: "Décisions d'architecture, projets, dépôts, fournisseurs d'API et incidents de sécurité.",
    sections: [
      { label: "Décisions d'architecture (ADR)", types: ['architecture_decision', 'adr', 'decision'], folders: [], recentFirst: true },
      { label: 'Projets', types: ['project'], folders: [] },
      { label: 'Dépôts', types: ['repository'], folders: [] },
      { label: "Fournisseurs d'API", types: ['api_provider'], folders: [] },
      { label: 'Incidents de sécurité', types: ['security_incident'], folders: [], recentFirst: true },
    ],
  },
  {
    key: 'modeles',
    id: 'moc_modeles',
    filename: 'MOC--Modeles.md',
    title: 'Modèles de notes',
    description: 'Modèles disponibles dans 13_Templates (plugin « Modèles » d’Obsidian).',
    templates: true,
    sections: [
      { label: 'Modèles Méridien', types: [], folders: [] },
      { label: 'Autres modèles', types: [], folders: [] },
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
  'source: { name: "saisie manuelle", url: null, retrieved_at: null }',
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
    purpose: 'cadrer un projet (objectif, périmètre, jalons).',
    sections: [
      ['Objectif', ['Problème traité :', 'Résultat attendu (mesurable) :']],
      ['Périmètre', ['Inclus :', 'Exclus :']],
      ['Livrables & jalons', ['- [ ] Jalon 1 — date cible :']],
      ['Risques & dépendances', ['Risque :', 'Mitigation :']],
      ['Liens', ['Dépôts : ', 'Décisions (ADR) : ']],
    ],
  },
  {
    id: 'template_depot', filename: 'TEMPLATE--depot.md', label: 'Dépôt', type: 'repository', status: 'actif', tags: ['depot'],
    purpose: 'documenter un dépôt de code et son rôle.',
    sections: [
      ['Identité', ['URL du dépôt :', 'Branche par défaut :', 'Licence :']],
      ['Stack', ['Langage & runtime :', 'Dépendances notables :']],
      ['Rôle dans Méridien', ['Fonction :', 'Modules consommateurs :']],
      ['Vérification', ['Commande de test :', 'Dernière vérification :']],
      ['Points d’attention', ['Dette connue :']],
    ],
  },
  {
    id: 'template_recherche', filename: 'TEMPLATE--recherche.md', label: 'Recherche', type: 'research', status: 'en_cours', tags: ['recherche'],
    purpose: 'formaliser une question de recherche et ses résultats.',
    sections: [
      ['Question de recherche', ['Question :', 'Hypothèse :']],
      ['Données & sources', ['Sources (provenance, licence) :', 'Disponibilité point-in-time :']],
      ['Méthode', ['Protocole :', 'Biais anticipés (look-ahead, survivant) :']],
      ['Résultats', ['Résultat : Donnée manquante']],
      ['Limites & suites', ['Limites :', 'Prochaine étape :']],
    ],
  },
  {
    id: 'template_modele', filename: 'TEMPLATE--modele.md', label: 'Modèle', type: 'model', status: 'brouillon', tags: ['modele'],
    purpose: 'décrire un modèle quantitatif et sa validation.',
    sections: [
      ['Objectif de prévision', ['Cible :', 'Horizon :']],
      ['Entrées', ['Features utilisées :', 'Fréquence & disponibilité :']],
      ['Méthode', ['Algorithme :', 'Hyperparamètres :']],
      ['Validation', ['Schéma (walk-forward, purge, embargo) :', 'Métriques hors échantillon :', 'Calibration (Brier, couverture P10–P90) :']],
      ['Statut & limites', ['Statut de déploiement :', 'Limites connues :']],
    ],
  },
  {
    id: 'template_feature', filename: 'TEMPLATE--feature.md', label: 'Feature', type: 'feature', status: 'brouillon', tags: ['feature'],
    purpose: 'spécifier une variable explicative sans fuite temporelle.',
    sections: [
      ['Définition', ['Nom technique :', 'Formule :']],
      ['Source & disponibilité', ['Source :', 'Date de disponibilité (point-in-time) :', 'Fenêtre de calcul :']],
      ['Contrôles', ['Test anti look-ahead :', 'Valeurs manquantes (null, jamais 0) :']],
      ['Utilisation', ['Modèles consommateurs :']],
    ],
  },
  {
    id: 'template_experience', filename: 'TEMPLATE--experience.md', label: 'Expérience', type: 'experiment', status: 'planifiee', tags: ['experience'],
    purpose: 'tracer une expérience reproductible.',
    sections: [
      ['Hypothèse', ['Hypothèse testée :', 'Critère de réussite défini avant exécution :']],
      ['Protocole', ['Jeu de données & période :', 'Commande exécutée :', 'Commit :']],
      ['Résultats', ['Métriques : Donnée manquante', 'Intervalle de confiance :']],
      ['Conclusion', ['Hypothèse retenue / rejetée :', 'Décision prise :']],
    ],
  },
  {
    id: 'template_strategie', filename: 'TEMPLATE--strategie.md', label: 'Stratégie', type: 'strategy', status: 'proposée', tags: ['strategie'],
    purpose: 'documenter une stratégie, ses contraintes et son invalidation.',
    sections: [
      ['Thèse', ['Thèse :', 'Horizon :']],
      ['Univers & règles', ['Univers :', 'Règles d’entrée :', 'Règles de sortie :']],
      ['Contraintes de risque', ['Volatilité cible :', 'Poids maximal par ligne :', 'Drawdown toléré :']],
      ['Allocation', ['- [[TICKER]] : poids — justification']],
      ['Invalidation & suivi', ['Condition d’invalidation :', 'Date de revue :']],
    ],
  },
  {
    id: 'template_evenement_marche', filename: 'TEMPLATE--evenement-marche.md', label: 'Événement de marché', type: 'market_event', status: 'ouvert', tags: ['evenement-marche'],
    purpose: 'consigner un événement de marché et ses effets.',
    sections: [
      ['Événement', ['Date :', 'Description :', 'Source (URL, date de collecte) :']],
      ['Exposition', ['Tickers concernés :', 'Secteurs concernés :']],
      ['Impact attendu', ['Direction :', 'Durée estimée :', 'Prévisions à revoir :']],
      ['Suivi', ['Constat a posteriori :']],
    ],
  },
  {
    id: 'template_fournisseur_api', filename: 'TEMPLATE--fournisseur-api.md', label: 'Fournisseur API', type: 'api_provider', status: 'evaluation', tags: ['fournisseur-api'],
    purpose: 'évaluer une source de données externe. Ne jamais coller de clé ni de jeton dans cette note.',
    sections: [
      ['Identité', ['Nom :', 'Documentation :', 'Variable de configuration (.env, sans valeur) :']],
      ['Conditions', ['Licence & conditions d’usage :', 'Limites de débit :', 'Coût :']],
      ['Données couvertes', ['Périmètre :', 'Fréquence :', 'Disponibilité point-in-time :']],
      ['Fiabilité', ['Incidents observés :', 'Disjoncteur (CircuitBreaker) :']],
    ],
  },
  {
    id: 'template_incident_securite', filename: 'TEMPLATE--incident-securite.md', label: 'Incident sécurité', type: 'security_incident', status: 'ouvert', tags: ['incident-securite'],
    purpose: 'suivre un incident de sécurité. Ne jamais coller de secret, de jeton ou de mot de passe.',
    sections: [
      ['Détection', ['Date de détection :', 'Gravité (faible / moyenne / élevée / critique) :', 'Détecté par :']],
      ['Description & périmètre', ['Description :', 'Systèmes et données concernés :']],
      ['Actions', ['Actions immédiates (révocation, rotation) :', 'Cause racine :', 'Actions correctives :']],
      ['Clôture', ['Date de clôture :', 'Leçons retenues :']],
    ],
  },
  {
    id: 'template_decision_architecture', filename: 'TEMPLATE--decision-architecture.md', label: "Décision d'architecture", type: 'architecture_decision', status: 'proposée', tags: ['adr', 'decision'],
    purpose: 'consigner une décision d’architecture (format ADR).',
    sections: [
      ['Contexte', ['Problème :', 'Contraintes :']],
      ['Décision', ['Décision retenue :']],
      ['Alternatives considérées', ['Option A :', 'Option B :']],
      ['Conséquences', ['Positives :', 'Négatives & dette assumée :']],
      ['Statut', ['Statut (proposée / acceptée / remplacée) :', 'Remplace / remplacée par :']],
    ],
  },
]);

/** Document complet d'un modèle (placeholders `{{title}}`/`{{date}}` du plugin « Modèles » d'Obsidian). */
export function templateDocument(spec) {
  const body = spec.sections.map(([heading, lines]) => `## ${heading}\n${lines.map((l) => (l.startsWith('- ') ? l : `- ${l}`)).join('\n')}`).join('\n\n');
  return `${frontmatterHeader(spec)}
# {{title}}

> Modèle Méridien « ${spec.label} » : ${spec.purpose}
> Valeur inconnue : écrire « Donnée manquante », jamais 0.

${body}

## Notes personnelles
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
  return base === '_Index' ? 'Index des entreprises' : base;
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
  const templateNames = new Set([...TEMPLATE_SPECS.map((t) => t.filename), 'TEMPLATE--note-meridien.md']);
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

function renderList(rels, { recentFirst = false, emptyText = '_Aucune note pour l’instant._' } = {}) {
  if (!rels.length) return `- ${emptyText}`;
  const sorted = [...rels].sort((a, b) => {
    const cmp = noteBasename(a).localeCompare(noteBasename(b), 'fr') || a.localeCompare(b);
    return recentFirst ? -cmp : cmp;
  });
  const shown = sorted.slice(0, MAX_LINKS_PER_SECTION).map((rel) => `- ${wikilink(rel, displayLabel(rel))}`);
  if (sorted.length > MAX_LINKS_PER_SECTION) shown.push(`- … et ${sorted.length - MAX_LINKS_PER_SECTION} autres notes (parcourir le dossier d’origine).`);
  return shown.join('\n');
}

export function hubNoteCount(hubKey, plan) {
  return (plan.hubs[hubKey] || []).reduce((sum, list) => sum + list.length, 0);
}

/** Corps AUTO d'une carte de domaine : déterministe (aucune date), donc stable entre deux exécutions. */
export function renderHubBody(hub, plan, { templateLink = null } = {}) {
  const lists = plan.hubs[hub.key];
  const parts = [`# ${hub.title}`, '', `> Carte de contenu générée par Méridien : ${hub.description} Seules les notes existantes sont liées ; ajoutez vos propres liens dans « Notes personnelles ».`];
  hub.sections.forEach((section, i) => {
    parts.push('', `## ${section.label} (${lists[i].length})`, renderList(lists[i], { recentFirst: section.recentFirst }));
  });
  if (hub.key === 'decisions' && templateLink && hubNoteCount('decisions', plan) === 0) {
    parts.push('', `Pour consigner une première décision : ${templateLink}.`);
  }
  return parts.join('\n');
}

/** Corps AUTO de l'accueil. `hubLinks` ne contient que les cartes effectivement présentes. */
export function renderHomeBody(plan, hubLinks, { dashboardRel = null } = {}) {
  const parts = [
    `# ${HOME_NOTE.title}`,
    '',
    '> Point d’entrée du vault. Les dossiers numérotés restent inchangés ; cette page et les cartes de contenu de `00_Home/` sont régénérées par Méridien à chaque synchronisation.',
    '',
    '## Cartes de contenu',
  ];
  if (!hubLinks.length) parts.push('- _Aucune carte disponible._');
  for (const { hub, rel } of hubLinks) {
    parts.push(`- ${wikilink(rel, hub.title)} — ${hubNoteCount(hub.key, plan)} note(s) · ${hub.description}`);
  }
  if (dashboardRel) parts.push(`- ${wikilink(dashboardRel, DASHBOARD_NOTE.title)} — vues natives Obsidian (Bases) par type et statut.`);
  const keys = [
    [plan.keyNotes.index, 'Index des entreprises'],
    [plan.keyNotes.calibration, 'Scorecard de calibration'],
    [plan.keyNotes.latestReport, `Dernier rapport hebdomadaire (${plan.keyNotes.latestReport ? noteBasename(plan.keyNotes.latestReport) : ''})`],
  ].filter(([rel]) => rel);
  parts.push('', '## Notes clés', keys.length ? keys.map(([rel, label]) => `- ${wikilink(rel, label)}`).join('\n') : '- _Aucune note clé pour l’instant._');
  parts.push('', `## Boîte de réception (${plan.inbox.length})`, renderList(plan.inbox, { emptyText: 'Rien à trier.' }));
  parts.push(`- Conflits AUTO en attente d’examen dans \`00_Inbox/conflicts/\` : ${plan.conflicts}`);
  parts.push('', `## Notes non classées (${plan.unclassified.length})`, renderList(plan.unclassified, { emptyText: 'Aucune.' }));
  parts.push('', '## Règles du vault',
    '- Le contenu entre `HUMAN:START` et `HUMAN:END` n’est jamais modifié par le moteur.',
    '- Les blocs `AUTO` sont régénérés ; une modification manuelle y est sauvegardée en conflit dans `00_Inbox/conflicts/`.',
    '- Audit en lecture seule : `npm run vault:audit`.');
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
    '> Vues natives Obsidian (plugin cœur **Bases**, Obsidian ≥ 1.9). Sans ce plugin, chaque bloc s’affiche comme du code :',
    '> les cartes de contenu de `00_Home/` restent la navigation de référence. Les comptes indiqués sont ceux de l’index',
    '> `vault_index.json` à la dernière synchronisation ; les tableaux, eux, se recalculent en direct dans Obsidian.',
  ];
  for (const spec of DASHBOARD_SPECS) {
    const total = spec.types.reduce((sum, type) => sum + (counts[type] || 0), 0);
    const detail = spec.types.map((type) => `\`${type}\` ${counts[type] || 0}`).join(' · ');
    parts.push('', `## ${spec.title} (${total})`, `Types : ${detail}.`, '', renderBaseBlock(spec));
  }
  return parts.join('\n');
}
