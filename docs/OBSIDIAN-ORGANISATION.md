# Organisation du vault Obsidian (spec §5.11)

Ce document décrit la réorganisation **purement additive** du vault Méridien : une couche de navigation
(accueil + cartes de contenu), des modèles de notes, un frontmatter standardisé et un audit en lecture seule.
Aucun dossier ni chemin de note existant n'est renommé ou déplacé.

## 1. Avant / après

| | Avant | Après |
|---|---|---|
| Dossiers | 16 dossiers numérotés `00_Inbox` … `15_Journal` (+ `00_Inbox/conflicts`, `99_Archive`) | Identiques, **plus** `00_Home/` (ajouté à `VAULT_FOLDERS`, créé par `ensureStructure()`) |
| Point d'entrée | Aucun ; navigation par dossiers et `01_Entreprises/_Index.md` | `00_Home/MOC--Accueil.md` puis une carte de contenu (MOC) par domaine |
| Modèles | `13_Templates/TEMPLATE--note-meridien.md` | Le même, **plus** 11 modèles thématiques |
| Frontmatter | `id`, `type`, `ticker`, `created`, `updated`, `source`, `status`, `confidence`, `links`, `aliases`, `tags`, `schema_version`, `generated_by`, `auto_hash`, `hash` | Inchangé, avec deux compléments : `tags` n'est plus jamais vide (étiquette dérivée du `type` à défaut) ; les notes de conflit portent aussi `source`, `tags` et `generated_by` |
| Contrôle | `integrityCheck()` (verrou, index) | Inchangé, plus `npm run vault:audit` (lecture seule, sans verrou ni index) |

Pourquoi `00_Home` plutôt que `00_Inbox` : `00_Inbox` est une zone de tri (conflits, notes à classer) ;
y placer les hubs mélangerait navigation stable et éléments transitoires. `00_Home` est trié avant
`00_Inbox` dans l'explorateur d'Obsidian, ce qui en fait le premier dossier visible.

## 2. Structure de navigation

```
00_Home/
  MOC--Accueil.md                       accueil : liens vers chaque carte, notes clés, inbox, non classées
  MOC--Entreprises.md                   company, sector, earnings, history
  MOC--Previsions-Recommandations.md    forecast, recommendation
  MOC--Strategies-Discord.md            strategy, discord_source, discord_contributor, discord_forecast
  MOC--Recherche-Experiences.md         lesson, calibration, research, model, feature, experiment
  MOC--Intelligence-Marche.md           news, macro, dividend, market_event, insider, political, alert
  MOC--Rapports-Journal.md              weekly_report, journal
  MOC--Decisions-ADR.md                 architecture_decision/adr/decision, project, repository, api_provider, security_incident
  MOC--Modeles.md                       fichiers de 13_Templates
  MOC--Tableaux-de-bord.md              9 tableaux natifs Obsidian (Bases) : projets, recherche, expériences,
                                        prévisions, intelligence de marché, stratégies, sécurité, décisions, API
```

**Tableaux de bord natifs (ajout du 15/12/2026).** `MOC--Tableaux-de-bord.md` est écrit par `upsertNote()` comme
les cartes. Chaque section contient un bloc ` ```base ` (plugin cœur **Bases**, Obsidian ≥ 1.9 ; syntaxe vérifiée sur
la documentation officielle `help.obsidian.md/bases/syntax`) : filtre sur la propriété `type`, exclusion de
`13_Templates/` (les modèles portent un `type`) et de `00_Home/`, vue tableau groupée par `status` ou `type`,
colonnes `ticker`/`status`/`confidence`/`updated` selon le domaine, 200 lignes au plus. Les comptes affichés au-dessus
de chaque bloc viennent de `vault_index.json` ; le corps ne contient aucune date, donc une synchronisation sans
changement ne réécrit rien. Choix de Bases plutôt que Dataview : plugin cœur, sans extension communautaire à
installer. Vérifié : structure (test 63), YAML chargé par PyYAML `safe_load` sur les 9 blocs. **Non vérifié** :
rendu dans l'application Obsidian (non disponible dans l'environnement de travail).

Règles de classement (`src/vault/organisation.js`, fonction pure `classifyVaultNotes`) :

1. par le `type` de la note dans `vault_index.json` ;
2. à défaut, par le dossier d'origine (ex. une note sans frontmatter dans `07_Strategies` va dans « Stratégies ») ;
3. sinon : `00_Inbox/*` → section « Boîte de réception » de l'accueil, le reste → « Notes non classées ».

Exclusions : les cartes elles-mêmes (`type: moc`), `99_Archive/`, `14_Attachments/` ; les conflits
`00_Inbox/conflicts/` sont seulement comptés (ils sont exclus de l'index par conception).

Les liens sont écrits par chemin (`[[01_Entreprises/AIR.PA|AIR.PA]]`) : ils restent non ambigus même si deux notes
partagent un nom. Seuls des fichiers listés au moment de la génération sont liés ; un nom incompatible avec un
wikilink (`[`, `]`, `|`, `#`, `^`) est affiché en texte brut. Au-delà de 300 notes par section, la liste est
tronquée avec un renvoi au dossier d'origine. Les cartes ne se lient pas entre elles et ne renvoient pas vers
l'accueil : seul l'accueil lie les cartes effectivement présentes (pas de lien artificiel).

Les modèles (`13_Templates/TEMPLATE--*.md`) : projet, dépôt, recherche, modèle, feature, expérience, stratégie,
événement de marché, fournisseur API, incident sécurité, décision d'architecture. Ils utilisent les
placeholders du plugin « Modèles » d'Obsidian (`{{title}}`, `{{date:YYYY-MM-DD}}`) et le frontmatter standard ;
ils se terminent par un bloc `HUMAN`. Les modèles « fournisseur API » et « incident sécurité » rappellent de ne
jamais coller de clé, jeton ou mot de passe.

## 3. Frontmatter standard

Clés attendues sur toute note générée par l'application (`STANDARD_FRONTMATTER_KEYS`) :
`id`, `type`, `created`, `updated`, `source`, `tags` ; `ticker` est renseigné lorsqu'il est pertinent (sinon `null`).
Le reste du schéma historique (`status`, `confidence`, `links`, `aliases`, `schema_version`, `generated_by`,
`auto_hash`, `hash`) est conservé tel quel : aucun champ n'a été renommé ni retiré. Les notes créées à la main
ne sont pas réécrites ; l'audit les signale seulement si elles n'ont pas de frontmatter (`missing_frontmatter`).

## 4. Invariants préservés

- **Blocs HUMAN** : les cartes passent exclusivement par `upsertNote()`, qui conserve octet pour octet le bloc
  `HUMAN` et les régions hors blocs. Une carte dont le bloc `HUMAN` est absent ou ambigu n'est pas écrite :
  l'erreur est remontée dans `navigation.errors` et journalisée, la synchronisation continue, et l'accueil ne
  lie pas cette carte.
- **Modèles** : créés uniquement s'ils sont absents, **jamais réécrits** (une modification utilisateur, bloc
  `HUMAN` compris, est définitive). Comme le modèle historique, ils sont hors index (leurs `id` sont des
  placeholders) ; `integrityCheck()` les accepte désormais comme cibles de lien sans les indexer.
- **Idempotence** : les cartes sont indexées par `id` (`moc_accueil`, `moc_entreprises`, …) ; leur corps est
  déterministe (aucune date). L'option `upsertNote(..., { skipUnchanged: true })` évite toute réécriture quand
  le bloc AUTO et les métadonnées gérées sont identiques : deux exécutions successives laissent les fichiers de
  `00_Home/` et `13_Templates/` identiques et ne créent aucun doublon. Les autres producteurs n'utilisent pas
  cette option (comportement inchangé).
- **Conflits** : une modification manuelle du bloc `AUTO` d'une carte suit la règle commune (copie dans
  `00_Inbox/conflicts/`, puis régénération).
- **Lecture préalable du vault**, seuil Discord, chemins confinés, mode REST : non modifiés. Les cartes n'ajoutent
  aucun lien de frontmatter vers les notes de société, ce qui laisse `getCompanyContext()` inchangé.

## 5. Déclenchement

- `syncAllFromDb()` (job `vault_sync`, `npm run vault:sync`, démarrage) appelle `buildNavigation()` en fin de
  synchronisation et renvoie un champ `navigation` (`templates.created`, `hubs[].status` =
  `written | unchanged | queued`, `errors`).
- Au démarrage, `buildNavigation()` est rappelée après les prévisions et le rapport initiaux pour que les
  cartes les incluent.
- Appel direct possible : `await vault.buildNavigation()`.

## 6. Audit en lecture seule

```bash
npm run vault:audit                      # vault configuré (OBSIDIAN_VAULT_PATH ou mode REST)
node scripts/vault-audit.js --vault ./Méridien-Vault
```

Sortie JSON sur la sortie standard, code de sortie **0** (rapport uniquement). Le script n'ouvre pas la base,
ne prend aucun verrou, ne crée aucun dossier : seuls `list()` et `read()` du stockage sont appelés.

| Champ | Contenu |
|---|---|
| `broken_links` | wikilinks et `links` du frontmatter sans cible (chemin, nom de fichier ou alias) |
| `orphan_notes` | notes sans aucun lien entrant (hors accueil, modèles, archives et conflits) |
| `missing_frontmatter` | notes sans frontmatter ou sans `id` |
| `incomplete_frontmatter` | notes générées (`generated_by`) auxquelles manque une clé standard |
| `duplicate_ids` / `duplicate_titles` | même `id`, ou même nom de fichier (insensible à la casse) dans deux dossiers |
| `empty_notes` | notes sans contenu une fois retirés frontmatter, commentaires HTML et titres |

Les listes sont plafonnées à 200 éléments ; `counts` donne les totaux exacts. Un vault absent produit
`{ ok: false, error: "Vault introuvable." }`.

## 7. Limites

- Les cartes reflètent le vault au moment de la dernière synchronisation : une note créée entre deux
  `vault_sync` n'y apparaît qu'au passage suivant (l'audit la signale alors comme orpheline si rien ne la lie).
- Une note supprimée à la main laisse un lien cassé dans sa carte jusqu'à la synchronisation suivante.
- Les modèles ne sont jamais mis à jour automatiquement : une évolution des modèles livrés n'atteint pas un
  vault où le fichier existe déjà (supprimer le fichier pour obtenir la nouvelle version).
- Le classement repose sur le `type` indexé : une note utilisateur au `type` inconnu, hors des dossiers
  numérotés, apparaît dans « Notes non classées ».
- En mode REST, la génération des cartes lit l'arborescence via le plugin (une requête par dossier) et
  l'existence de chaque modèle (une requête par modèle).
- Les notes initiés, déclarations politiques et alertes n'ont pas encore de producteur dans le vault : leurs
  sections restent vides tant que de telles notes n'existent pas.
- Les tableaux Bases n'existent que dans Obsidian ≥ 1.9 avec le plugin cœur activé ; ailleurs, le bloc s'affiche
  comme du code et les cartes de contenu restent la navigation de référence.

## Mémoire technique `16_Technique` (ajout du 21/12/2026)

Dossier additif (ajouté à `VAULT_FOLDERS`), alimenté à chaque démarrage et par `npm run vault:sync`
via `syncTechnicalMemory()` (`src/vault/techMemory.js`), uniquement par `upsertNote()` :

| Notes | Type | Source de vérité |
|---|---|---|
| `ADR--NNN-*.md` | `adr` | `docs/adr/*.md` |
| `PROJET--Etat-de-preparation.md`, `PROJET--Sondage-sources-*.md`, `PROJET--Matrice-fournisseurs.md` | `project` | `docs/READINESS.md`, `docs/verification/LIVE-PROBE-*.md`, `docs/DATA_PROVIDER_MATRIX.md` |
| `SECURITE--Audit.md` | `security_incident` | `SECURITY_AUDIT.md` |
| `API--<fournisseur>.md` | `api_provider` | `PROVIDER_CATALOG` + état de connexion local |

Ces notes apparaissent dans `MOC--Decisions-ADR.md`. Elles sont des copies : modifier le document
du dépôt, pas le bloc AUTO. Le bloc HUMAN de chaque note reste libre pour l'opérateur. Aucune clé,
valeur secrète ni empreinte de clé n'est écrite (seulement « présente / absente » et l'origine).
Une resynchronisation sans changement ne réécrit aucune note (ADR-014).
