# Obsidian vault organisation (spec §5.11)

This document describes the **purely additive** reorganisation of the AEGIS vault: a navigation layer
(home + maps of content), note templates, standardised frontmatter and a read-only audit.
No existing folder or note path is renamed or moved.

## 1. Before / after

| | Before | After |
|---|---|---|
| Folders | 16 numbered folders `00_Inbox` … `15_Journal` (+ `00_Inbox/conflicts`, `99_Archive`) | Identical, **plus** `00_Home/` (added to `VAULT_FOLDERS`, created by `ensureStructure()`) |
| Entry point | None; navigation by folders and `01_Entreprises/_Index.md` | `00_Home/MOC--Accueil.md` then one map of content (MOC) per domain |
| Templates | `13_Templates/TEMPLATE--note-aegis.md` | The same, **plus** 11 topic templates |
| Frontmatter | `id`, `type`, `ticker`, `created`, `updated`, `source`, `status`, `confidence`, `links`, `aliases`, `tags`, `auto_tags`, `schema_version`, `generated_by`, `auto_hash`, `hash` | Unchanged, with two additions: `tags` is never empty any more (a tag derived from `type` by default); conflict notes also carry `source`, `tags` and `generated_by` |
| Checks | `integrityCheck()` (lock, index) | Unchanged, plus `npm run vault:audit` (read-only, no lock and no index) |

Why `00_Home` rather than `00_Inbox`: `00_Inbox` is a sorting area (conflicts, notes to file);
putting the hubs there would mix stable navigation and transient items. `00_Home` sorts before
`00_Inbox` in the Obsidian explorer, which makes it the first visible folder.

## 2. Navigation structure

```
00_Home/
  MOC--Accueil.md                       home: links to each map, key notes, inbox, unclassified
  MOC--Entreprises.md                   company, sector, earnings, history
  MOC--Previsions-Recommandations.md    forecast, recommendation
  MOC--Strategies-Discord.md            strategy, discord_source, discord_contributor, discord_forecast
  MOC--Recherche-Experiences.md         lesson, calibration, research, model, feature, experiment
  MOC--Intelligence-Marche.md           news, macro, dividend, market_event, insider, political, alert
  MOC--Rapports-Journal.md              weekly_report, journal
  MOC--Decisions-ADR.md                 architecture_decision/adr/decision, project, repository, api_provider, security_incident
  MOC--Modeles.md                       files of 13_Templates
  MOC--Tableaux-de-bord.md              9 native Obsidian dashboards (Bases): projects, research, experiments,
                                        forecasts, market intelligence, strategies, security, decisions, API
```

**Native dashboards (added 15/12/2026).** `MOC--Tableaux-de-bord.md` is written by `upsertNote()` like
the maps. Each section contains a ` ```base ` block (**Bases** core plugin, Obsidian ≥ 1.9; syntax checked against
the official documentation `help.obsidian.md/bases/syntax`): filter on the `type` property, exclusion of
`13_Templates/` (templates carry a `type`) and of `00_Home/`, table view grouped by `status` or `type`,
`ticker`/`status`/`confidence`/`updated` columns depending on the domain, 200 rows at most. The counts shown above
each block come from `vault_index.json`; the body contains no date, so a synchronisation with no
change rewrites nothing. Bases chosen over Dataview: core plugin, no community extension to
install. Verified: structure (test 63), YAML loaded by PyYAML `safe_load` on all 9 blocks. **Not verified**:
rendering in the Obsidian application (not available in the working environment).

Classification rules (`src/vault/organisation.js`, pure function `classifyVaultNotes`):

1. by the note's `type` in `vault_index.json`;
2. failing that, by its source folder (e.g. a note without frontmatter in `07_Strategies` goes into "Strategies");
3. otherwise: `00_Inbox/*` → "Inbox" section of the home page, everything else → "Unclassified notes".

Exclusions: the maps themselves (`type: moc`), `99_Archive/`, `14_Attachments/`; conflicts in
`00_Inbox/conflicts/` are only counted (they are excluded from the index by design).

Links are written by path (`[[01_Entreprises/AIR.PA|AIR.PA]]`): they stay unambiguous even if two notes
share a name. Only files listed at generation time are linked; a name incompatible with a
wikilink (`[`, `]`, `|`, `#`, `^`) is shown as plain text. Beyond 300 notes per section, the list is
truncated with a pointer to the source folder. The maps do not link to each other and do not link back to
the home page: only the home page links the maps that are actually present (no artificial link).

The templates (`13_Templates/TEMPLATE--*.md`): project, repository, research, model, feature, experiment, strategy,
market event, API provider, security incident, architecture decision. They use the
placeholders of Obsidian's "Templates" plugin (`{{title}}`, `{{date:YYYY-MM-DD}}`) and the standard frontmatter;
they end with a `HUMAN` block. The "API provider" and "security incident" templates remind you never to
paste a key, token or password.

## 3. Standard frontmatter

Keys expected on every note generated by the application (`STANDARD_FRONTMATTER_KEYS`):
`id`, `type`, `created`, `updated`, `source`, `tags`; `ticker` is filled in when relevant (otherwise `null`).
The rest of the historical schema (`status`, `confidence`, `links`, `aliases`, `schema_version`, `generated_by`,
`auto_hash`, `hash`) is kept as is: no field has been renamed or removed. Notes created by hand
are not rewritten; the audit only flags them if they have no frontmatter (`missing_frontmatter`).

**Your own properties stay.** AEGIS writes the sixteen properties of `MANAGED_PROPERTIES` (`src/vault/managedNote.js`) and gives back all the others line for line, whatever their form.
Tags and aliases that you add are kept beside those of AEGIS; `auto_tags` says which tags are its own, so that `open` goes when a forecast is resolved. A change to another managed property
(`status`, `links`…) is replaced at the next update. The lists that Obsidian writes on several lines are read like the others.

## 4. Preserved invariants

- **HUMAN blocks**: the maps go exclusively through `upsertNote()`, which preserves the `HUMAN`
  block and the regions outside blocks byte for byte. A map whose `HUMAN` block is absent or ambiguous is not written:
  the error is reported in `navigation.errors` and logged, synchronisation continues, and the home page does not
  link that map.
- **Templates**: created only if absent, **never rewritten** (a user change, `HUMAN` block
  included, is final). Like the historical template, they are outside the index (their `id`s are
  placeholders); `integrityCheck()` now accepts them as link targets without indexing them.
- **Idempotence**: the maps are indexed by `id` (`moc_accueil`, `moc_entreprises`, …); their body is
  deterministic (no date). The `upsertNote(..., { skipUnchanged: true })` option avoids any rewrite when
  the AUTO block and the managed metadata are identical: two successive runs leave the files of
  `00_Home/` and `13_Templates/` identical and create no duplicate. The other producers do not use
  this option (behaviour unchanged).
- **Conflicts**: a manual change to a map's `AUTO` block follows the common rule (copy into
  `00_Inbox/conflicts/`, then regeneration). Each change has its own file, also the second one of the same day.
- **Prior vault reading**, Discord threshold, confined paths, REST mode: not modified. The maps add
  no frontmatter link to company notes, which leaves `getCompanyContext()` unchanged.

## 5. Triggering

- `syncAllFromDb()` (`vault_sync` job, `npm run vault:sync`, startup) calls `buildNavigation()` at the end of
  synchronisation and returns a `navigation` field (`templates.created`, `hubs[].status` =
  `written | unchanged | queued`, `errors`).
- At startup, `buildNavigation()` is called again after the initial forecasts and report so that the
  maps include them.
- A direct call is possible: `await vault.buildNavigation()`.

## 6. Read-only audit

```bash
npm run vault:audit                      # configured vault (OBSIDIAN_VAULT_PATH or REST mode)
node scripts/vault-audit.js --vault ./AEGIS-Vault
```

JSON output on standard output, exit code **0** (report only). The script does not open the database,
takes no lock and creates no folder: only the storage's `list()` and `read()` are called.

| Field | Content |
|---|---|
| `broken_links` | wikilinks and frontmatter `links` with no target (path, file name or alias) |
| `orphan_notes` | notes with no incoming link (excluding home, templates, archives and conflicts) |
| `missing_frontmatter` | notes with no frontmatter or no `id` |
| `incomplete_frontmatter` | generated notes (`generated_by`) missing a standard key |
| `duplicate_ids` / `duplicate_titles` | same `id`, or same file name (case-insensitive) in two folders |
| `empty_notes` | notes with no content once frontmatter, HTML comments and headings are removed |

Lists are capped at 200 items; `counts` gives the exact totals. A missing vault produces
`{ ok: false, error: "Vault not found." }`.

## 7. Limitations

- The maps reflect the vault at the time of the last synchronisation: a note created between two
  `vault_sync` runs only appears at the next one (the audit then reports it as orphaned if nothing links to it).
- A note deleted by hand leaves a broken link in its map until the next synchronisation.
- Templates are never updated automatically: a change to the shipped templates does not reach a
  vault where the file already exists (delete the file to get the new version).
- Classification relies on the indexed `type`: a user note with an unknown `type`, outside the
  numbered folders, appears under "Unclassified notes".
- In REST mode, map generation reads the tree through the plugin (one request per folder) and
  the existence of each template (one request per template).
- Insider, political disclosure and alert notes have no producer in the vault yet: their
  sections stay empty as long as no such notes exist.
- Bases dashboards only exist in Obsidian ≥ 1.9 with the core plugin enabled; elsewhere, the block is shown
  as code and the maps of content remain the reference navigation.

## Technical memory `16_Technique` (added 21/12/2026)

Additive folder (added to `VAULT_FOLDERS`), fed at each startup and by `npm run vault:sync`
via `syncTechnicalMemory()` (`src/vault/techMemory.js`), only through `upsertNote()`:

| Notes | Type | Source of truth |
|---|---|---|
| `ADR--NNN-*.md` | `adr` | `docs/adr/*.md` |
| `PROJET--Etat-de-preparation.md`, `PROJET--Sondage-sources-*.md`, `PROJET--Matrice-fournisseurs.md` | `project` | `docs/ROADMAP.md`, `docs/verification/LIVE-PROBE-*.md`, `docs/DATA_PROVIDER_MATRIX.md` |
| `SECURITE--Audit.md` | `security_incident` | `docs/archive/SECURITY_AUDIT.md` |
| `API--<fournisseur>.md` | `api_provider` | `PROVIDER_CATALOG` + local connection state |

These notes appear in `MOC--Decisions-ADR.md`. They are copies: edit the repository
document, not the AUTO block. The HUMAN block of each note stays free for the operator. No key,
secret value or key fingerprint is written (only "present / absent" and the origin).
A resynchronisation with no change rewrites no note (ADR-014).
