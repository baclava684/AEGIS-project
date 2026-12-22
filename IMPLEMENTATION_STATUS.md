# État d’implémentation

## AEGIS — 2026-12-22

| Domaine | État | Vérification |
|---|---|---|
| Identité, système de design, terminal, présentation | Fait | Chromium : 36 pages, 4 combinaisons, axe WCAG 2.2 AA |
| Application de bureau, écran de lancement, installeurs | Fait sous Linux et Windows ; macOS jamais construit | Seize parcours sur l’application installée |
| Navigation à sept catégories, thème sombre institutionnel | Fait | Chromium : 36 pages, 4 combinaisons |
| Douze modules et moteur de décision | Fait | Tests 122 et 126 |
| Moteur de risque indépendant, tests de résistance | Fait | Test 123 |
| Portefeuille simulé, reprise, rapprochement | Fait | Test 124 |
| Étude, barrières, registre, dérive | Fait | Test 125, étude réelle du 2026-12-22 |
| Module fondamental | Partiel : pas de données pour les titres suivis dans la base de contrôle | — |
| Module sentiment | Partiel : échantillon d’articles insuffisant | — |
| Mesure des décisions | Non validée : 0 décision résolue sur 100 requises | — |
| MCP et CLI pour les nouveaux domaines | Non fait | — |
| Marché réel | Volontairement absent | Test 124 |

## Historique V8

Date : 2026-12-14 · branche `arena/788c7e0e-meridian-project`.

## État exact, pas une déclaration de complétude totale

Le socle et les nouveaux parcours ci-dessous sont intégrés et testés. Le périmètre
ambitieux V7/V8 n’est **pas entièrement couvert**, principalement pour les sources
live, la couverture internationale et la validation indépendante des signaux.
Aucune fonctionnalité n’est dite opérationnelle live sur la seule base de sa page.

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Tableau de bord, sociétés, prévisions, recommandations | Socle conservé, liens vers intelligence ajoutés | Suite complète + smoke | Seed fictif, limitations de calibration maintenues |
| Stratégies, assistant/propositions | Socle existant conservé | Régressions couvertes | Pas de moteur de conseil autonome certifié, résultats rétrospectifs limités |
| Discord | Intégration autorisée existante conservée | Régressions seuils et permissions | Configuration/revue humaine nécessaire, pas de nouveau bot connecté |
| Dividendes, calendrier, rapports, journal | Socle conservé | Régressions + smoke | Fraîcheur/couverture dépendent des sources configurées |
| Navigation supérieure | Groupes et états actifs, clavier, fermeture focus/clic/Échap | DOM + Chromium | Pas d’audit humain lecteur d’écran |
| Initiés corporate/dirigeants US | SEC Form 4, migration 008, ingestion/job, API, page paginée, MCP | Fixtures, HTTP, persistance, Chromium | Accès SEC réel non testé, historique/amendements incomplets |
| Initiés FR/UE | Non implémenté | Non vérifié | AMF/autres sources à intégrer |
| Politique FR | Catalogue documentaire HATVP opt-in, migration 009, job et page | Schéma officiel consulté, CSV simulé et HTTP testés | Pas de contenu patrimoine XML ou de transactions inférées |
| Politique US | Import manuel revu et sourcé, admin/CSRF/audit, fourchettes | Tests unitaires, HTTP, permissions | Pas de scraper PDF/OCR House/Senate ou de collecte autonome |
| Mouvements de marché | Classement hausses/baisses/volume sur SQLite non seed | Calculs, exclusions, API et navigateur | Univers local seulement, pas de screener exhaustif |
| Info Trading | Chronologie insider/politique/news, liens fiches et MCP | Tests dates/symboles/seed/API + navigateur | Co-occurrences, pas de preuve d’indépendance ni de signal prédictif |
| Laboratoire quantitatif | Interface des API recherche administrateur, hypothèses et registre | DOM authentifié + navigateur | Expérimental, aucune promotion automatique en production |
| MCP | 10 outils scoppés/audités | Tests stdio + HTTP/scopes | Pas de collecteur réseau déclenché par les nouveaux outils de lecture |
| SQLite/infrastructure | Migrations up/down 001–021, 18 jobs | Rollback/replay, régressions et smoke | Instance locale, SQLite expérimental Node signalé |
| Obsidian | Socle et préservation HUMAN conservés | Tests vault et lecture avant prévision | Pas de nouvelles notes politiques nominatives automatiques |
| Sécurité | Import admin, validation atomique, opt-in HATVP, liens et rendu échappés | Tests auth/CSRF/scopes, analyse statique | Pas de pentest externe ni validation juridique |

## Résultats exécutés

État courant consolidé : `docs/READINESS.md`. Les annexes datées ci-dessous
conservent leur valeur historique et leurs propres périmètres.

- `npm run verify:all` : **416 tests, 0 échec**, syntaxe/ESLint/contrats/build/smoke réussis.
- `npm run check:browser` : 20 combinaisons de nouvelles pages, thèmes et largeurs,
  zéro erreur JS, zéro débordement global et zéro violation axe détectée.
- Validation OpenAPI 3.1 avec Swagger Parser temporaire : **50 chemins validés**.
- `git diff --check` propre.

Ces contrôles ne constituent pas un audit financier, WCAG exhaustif ou une
certification de production. Détails : `docs/V8-DELIVERY.md`, `docs/V8-VERIFICATION.md`.

## Expérimental conservé

`forecastTracker`, `evidence`, simulateur événementiel et moteur de découverte
restent des modules de recherche avec leurs limites documentées. Les nouveaux
croisements ne changent ni les poids de prévision ni les garde-fous statistiques.


## Continuation SEC — 2026-12-14

Le transport SEC a été renforcé (clients/cache isolés, corps borné, budget global, annulation et rotation) ; suite 43 et chaîne complète à 356 tests verts. Aucun nouveau résultat live ou changement UI revendiqué.


## Reprise persistante SEC — 2026-12-14

Reprise SEC persistante intégrée : migration 010, table interne par source, tests 44 et chaîne complète 356/0. Les compteurs de jobs/outils MCP ne changent pas. Le contrôle navigateur antérieur reste distinct : aucune nouvelle UI dans cette tranche.


## Métadonnées SEC — 2026-12-14

Migration 011 livrée : form_type, accepted_at et retrieved_at nullable sur les transactions, enrichissement sans réécriture financière. Suite complète : 360 tests / 0 échec. Métadonnées accessibles par lectures existantes, pas de nouvelle UI. Registre par dépôt et validation live toujours incomplets.


## Registre SEC — 2026-12-14

012 et suite 46 livrées : registre des observations indépendant des transactions, transmission via le job et écriture atomique. Vérification finale : 367 tests, 23 suites, 0 échec ; syntaxe 176 JS/lint/contrats/build/smoke réussis. Le registre conserve les nouvelles observations après passage du job ; pas de journal avant requête ni couverture historique complète.


## Diagnostic SEC — 2026-12-14

Diagnostic SEC disponible par API admin (pas de panneau UI) : /api/v1/admin/insider/observations. Lecture limitée à 5000 observations + une ligne de détection, filtres et compteurs dans cette fenêtre uniquement. Suite complète 371/0, syntaxe 178 JS, lint/contrats/build/smoke ; OpenAPI 51 chemins validés. Aucun live ou contrôle navigateur nouveau.


## Provenance des croisements — 2026-12-14

Croisements corrigés : retrieved_at SEC réel ou null, stored_at distinct, form_type/accepted_at transmis. Exclusion seed/unverified avant LIMIT. Dernière chaîne : 374 tests verts et contrôle navigateur ciblé 4/4 ; pas de validation live ni point-in-time.


## Fiabilité movers — 2026-12-14

Movers renforcés sans migration : stockage distinct de récupération, motifs exclusifs d’exclusion et attestations séparées. 377 tests verts, navigateur ciblé 4/4. Classement toujours local/brut et non validé live.


## Interface diagnostic SEC — 2026-12-14

Le diagnostic SEC est maintenant graphique dans /admin, pas seulement API. Lecture seule protégée, compteurs locaux, fenêtres anciennes même après filtre vide, reprise après erreur. Dernier verify:all 377/0 ; contrôle navigateur ciblé quatre combinaisons et workflows détaillés réussis. Aucun appel réseau SEC ou modification financière.


## Politique commune de provenance — 2026-12-14

Politique commune source livrée : helpers renforcés, fonction SQLite directe/déterministe, sélection avant LIMIT, connexions read-only compatibles. Dernière chaîne 382/0 ; syntaxe180. Pas de migration après 012. Consulter docs/READINESS.md pour les conditions de clôture encore non satisfaites.


## File SEC durable — 2026-12-14

Migration013 et file durable livrées : reprise sur travail connu sans catalogue/submissions, acquittement atomique après finance/observations, erreurs locales remontées, états needs_review conservés/dégradés. verify:all389/0,syntaxe182. Ne résout pas multi-processus/exhaustivité ; panneau actuel n’affiche pas encore la file.


## Revue administrative de file SEC — 2026-12-14

Revue de file SEC livrée, API+UI sans migration. Audit strict et reprise CAS/watchlist ; refus de versions périmées. Final395tests/0échec,syntaxe184 ; navigateur4/4 et OpenAPI53. Le statut global n’est pas terminé : rétention/live/historique/international restent ouverts.


## Diagnostic de rétention — 2026-12-14

CLI db:retention-report livré sans migration ni purge : pages/freelist/tailles et âge borné des observations/file. Hash principal et schéma conservés en tests. Dernière chaîne400/0,syntaxe187. Politique effective de rétention et restitution disque non revendiquées.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Preuve multiprocessus ciblée livrée, pas certification : tests54 trois scénarios entre workersOS, SIGKILLréel, expiration simulée.409tests/0échec,syntaxe190. Mono-instance reste recommandé ; exactly-once universel non revendiqué.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Registre fournisseurs et coffre de clés — 2026-12-15

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Registre fournisseurs (§5.6) | 10 fournisseurs, activation à chaud, état de connexion fondé sur un test réel | Suite 56, navigateur 4/4 | Quotas/tarifs non vérifiés en ligne (`last_verified_at: null`) |
| Clés fournisseurs | Coffre AES-256-GCM écriture seule, remplacement/révocation, audit sans secret | Suite 56 + revue sécurité | Secrets d'instance, pas par utilisateur ; ressaisie après rotation de clé maîtresse |
| Tests de connexion | FMP, Alpha Vantage, Finnhub, Twelve Data, Frankfurter | Réponses simulées | **Non vérifié contre les API réelles** |

Alpha Vantage, Finnhub et Twelve Data : registre seul (aucun adaptateur d'ingestion). Dernier verify:all 431/0.


## Rôles et permissions — 2026-12-15

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Rôles (§5.9) | viewer/analyst/researcher/admin/owner sur clés API, matrice servie et affichée | Suite 57, navigateur 4/4, revue sécurité | Pas de comptes nominatifs (mot de passe, MFA) ; principal = clé API |
| Laboratoire | Accessible avec `research:run` sans administration | Navigateur (session chercheur réelle) | Toujours expérimental, aucune promotion en production |
| Audit | `read:audit` ; refus de création/rôle audités | Suite 57 | Pas d'export ni de rétention définie |

Dernier verify:all 436/0.


## Dividendes — 2026-12-15

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Dividendes (§5.4) | Calendrier, rendement 12 mois expliqué, divergences, fréquence observée, avertissements | Suite 58, navigateur 4/4 (fixtures), revue quant | Pas de forward yield, pas de soutenabilité, données réelles dépendantes des sources configurées |

Base de démonstration : aucun dividende fictif affiché (exclusion vérifiée par test).


## Alertes de marché — 2026-12-15

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Alertes (§5.5) | Règles par clé, évaluation planifiée/manuelle idempotente, historique lu/non lu | Suite 61, navigateur 4/4 | Univers local, pas de notification hors application ni d'alerte initiés/dividendes |


## Assistant et alertes étendues — 2026-12-15

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Assistant (§5.7) | Idée → données mesurées → configuration → actions confirmées (stratégie, expérience réelle) | Suite 64, navigateur 4/4 | Mots-clés, pas de LLM ni de dialogue multi-tours |
| Alertes (§5.2/5.4/5.5) | Cours, initiés, élus, délais, dividendes, badge non-lus | Suite 61, navigateur 4/4 | Univers local, pas de notification hors application |


## Fin de session — 2026-12-15 (branche `claude/busy-feynman-s2s2c5`)

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Statistiques research/ (P4-12) | Une donnée manquante n'est plus comptée comme 0 (`finiteValues`) | Test 65 (échoue sur l'ancien code) | Walk-forward des deux moteurs toujours séparé |
| Obsidian (§5.11) | `00_Home/MOC--Tableaux-de-bord.md` : 9 tableaux natifs Bases via `upsertNote()` | Test 63, YAML PyYAML 9/9 | Rendu dans Obsidian non vérifié (application absente) |
| Alertes dividendes | Consolidation par ex-date (une ligne perdue auparavant), concordance/divergence des sources, filtre `sources` | Test 61, navigateur 4/4 | « Distinctes » ≠ « indépendantes » |
| Import Discord (§5.8) | Message collé → conversation de l'assistant, origine conservée (migration 021), extraction, contradictions, statut non validé | Test 69, navigateur 4/4, OpenAPI 74 chemins | Extraction par motifs ; pas d'import en lot |
| Rendement indiqué/forward | Écarté (aucune annonce future ni type de distribution structuré) | Décision documentée (docs/DIVIDENDS.md) | Reprise si une source structurée existe |
| P4-10 après correction du PBO | 23/1000 identiques, PBO identique sur les 1 000 graines | docs/experiments/d-null-strict-pbofix-1000.json | Générateur synthétique seulement |


## Audit global et démarrage réel — 2026-12-21

| Domaine | Réalisation | Vérification | Limite majeure |
|---|---|---|---|
| Audit statique | `npm run audit:static` : semgrep (règles locales hors ligne, `config/semgrep-rules.yml`) + detect-secrets avec baseline revue (`config/detect-secrets-baseline.json`) | Échec code 1 injecté sur faux token ; 0 finding semgrep sur 186 fichiers | Outils hors npm (Python) ; non inclus dans `verify:all` |
| Secrets | 70 constats detect-secrets revus un à un (0 réel) ; 304 empreintes de commit de `registry.json` exclues du scan (machine, couvert gitleaks) ; CI gitleaks : `config/gitleaks.toml` ajouté (allowance limitée à la baseline, garde-fou token vérifié) | Historique FMP (`388d84b`) toujours à révoquer |
| CI/CD | Actions épinglées SHA (checkout v7.0.1 / setup-node v7.2.0), dependabot npm+github-actions hebdo, config gitleaks (`config/gitleaks.toml` + portée `HEAD`), job `workflow-security` (actionlint, zizmor, shellcheck, OSV-Scanner) | Sommets vérifiés via API GitHub ; YAML validé ; job `secrets` **exécuté et vert** sur la PR #46 après correction d'un échec réel (353 faux positifs baseline) ; PRs #46/#47/#49 fusionnées | Fusion PR #45 en cours (conflits résolus) |
| XSS/injection | Triage complet des 52 `innerHTML` de l'SPA + child_process/eval/SQL | semgrep 0 finding + revue manuelle consignée | `link()` sans contrôle de protocole (TD-A1, URL interne) |
| Catalogue API | Exploration intégrale public-apis (2 892 entrées) → `docs/API-CATALOGUE.md` | Croisement avec les 31 fournisseurs réels | Aucun nouvel intégrateur sans test live |
| Démarrage réel | `.env` neuf, serveur up, 11 routes 200, arrêt/relance stable, vault 19 dossiers/38 notes | `/health` : `degraded` honnête hors egress, 0 crash | Live non certifié (egress restreinte) |
