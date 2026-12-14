# Guide de maintenance et d'évolution

- **Date** : 2026-12-02 (Phase 9 du plan en dix phases)
- **Public** : mainteneur humain ou agent agissant sur ce dépôt.
- **Périmètre** : faire évoluer le code sans casser les invariants ;
  l'exploitation quotidienne est dans `RUNBOOK.md`.

## 1. Protocole non négociable (rappel AGENTS.md)

1. Lire `AGENTS.md` (conventions, invariants, format de rapport).
2. `npm ci` pour installer les outils de développement verrouillés, puis `npm run verify:all` **vert** avant tout commit :
   syntaxe → ESLint → contrats → tests → build → smoke.
3. Rapport final en **7 sections** (changements / tests / incomplet /
   autonomie / accès / décisions par défaut / risques).
4. Documentation et UI en **français (FR-FR)** ; `null` (jamais 0) pour une
   donnée manquante ; URLs relatives côté navigateur.

## 2. Où modifier quoi

| Objectif | Fichier(s) | Piège connu |
|---|---|---|
| Nouvelle statistique | `src/engine/statistics.js` | Fonctions pures, `null` si échantillon insuffisant, test dans `tests/20` |
| Comportement prévisionnel | `src/engine/forecasting.js` | Aucune donnée postérieure à `now` ; EWMA partagé via `ewmaVariance` (ne pas re-coder en inline) |
| Calibration | `src/engine/calibration.js` | Rétrospectif strict ; `targetCoverage` borné [0,5 ; 0,98] |
| Score des couches | `src/engine/pipeline.js` (`addLayer`, `DEFAULT_LAYERS` dans `seed.js`) | Couche secteur neutralisée selon ADR-013 ; ne jamais faire entrer un diagnostic dans le composite (ADR-010) |
| Diagnostics descriptifs | `src/engine/diagnostics.js` | **Jamais** importer pipeline/forecasting ; toujours exposer `applicable` |
| Métriques de mesure | `scripts/benchmark-algorithm.js` | Seed figé ; ajouter une métrique = contrôle neutre requis (§4) |
| Coûts / exécution | `src/engine/backtest.js`, `strategies.js`, `portfolio.js` | Fees/slippage toujours modélisés ; aucun ordre réel |
| Simulateur événementiel | `src/engine/simulation/*` | Décision à `t`, exécution à `t+1` ; aucun ordre réel ; tests 35 |
| Validation de stratégies | `src/engine/simulation/validation.js` | Splits chronologiques, embargo, OOS, coûts, ablation ; tests 36 |
| Registre de prévisions | `src/engine/forecastTracker.js` | Append-only, hypothèses/incertitude/limites obligatoires, résolution non anticipée ; tests 37 |
| Preuves externes | `src/engine/evidence.js` | Contenu non fiable, jamais d'instruction exécutée ; secrets masqués au mieux |
| Harnais de prévision | `src/engine/validation/harness.js` | Alignement par date effective ; contexte borné sans `rows`/`start` ; tests 32 et 36 |
| Scorecard | `src/engine/learning.js` | Modifier une métrique consommée par tests/05, 16, 20 exige une validation séparée |
| Schéma SQL | `migrations/NNN_*.up.sql` + `.down.sql` | Jamais de migration sans `.down` ; relire `DEPENDENCIES.md` |
| Contrats API | `openapi.yaml` | Les ajouts de champs réponse sont additives ; les changements de code d'erreur ne le sont pas |

## 3. Ajouter une fonctionnalité type

1. **Spécifier** dans le bon document (ALGORITHM.md pour le mathématique,
   ADR pour une décision structurante, ce guide pour l'opérationnel).
2. **Implémenter** avec `null`-safe et type JSDoc sur les fonctions exportées.
3. **Tester** : unitaire déterministe (fixtures explicites, pas de réseau) +
   intégration si le pipeline est touché.
4. **Mesurer** : si la fonction touche au banc, exécuter le contrôle neutre (§4)
   et mettre à jour `docs/BENCHMARKS.md` + `ALGORITHM.md` §9.
5. **Documenter** : TESTS.md (ligne du nouveau fichier de test), et un des
   livrables de mission si c'est un défaut d'audit.
6. `npm run verify:all` puis commit (branche courante uniquement).

### Ajouter un diagnostic descriptif

1. Fonction pure dans `diagnostics.js` avec entrées explicites et seuil
   documenté en constante.
2. Toujours renvoyer `applicable` (+ `reason` si `false`).
3. L'ajouter à `runDiagnostics()` (les 6 clés sont assertées dans tests/03 et
   tests/21 — mettre à jour les deux).
4. Drapeau ASCII éventuel dans `diagnosticFlags()` + assertion dans tests/21.
5. **Aucun** lien vers le score — un test statique le vérifie.

## 4. Contrôle neutre du benchmark (obligatoire)

Toute modification de `scripts/benchmark-algorithm.js` qui prétend être
**ajout de métrique** (et non changement de DGP) doit prouver sa neutralité :

```bash
# 1. Sauvegarder l'état de référence
npm run benchmark:algorithm -- --json > /tmp/bench-ref.json
# 2. Après modification
npm run benchmark:algorithm -- --json > /tmp/bench-new.json
# 3. Comparer : seuls les NOUVEAUX champs et generated_at peuvent différer
```

Si une métrique **existante** change, c'est un changement de DGP ou un
régression — le documenter explicitement dans `BENCHMARKS.md` (comme la
correction du `volatilityPath`), ne jamais le présenter comme neutre.

## 5. Faire évoluer les diagnostics sans fausser les scores

Règle absolue (ADR-010) : un diagnostic qui influencerait `composite_score`
doit d'abord être validé expérimentalement (OOS, scorecard, ablation) dans un
ADR distinct. Procedure :

1. Expérience sur données séparées (banc ou historique attesté).
2. Mesure : couverture, Brier, pinball, MAE/RMSE avant/après.
3. ADR avec les chiffres ; seulement ensuite branchement éventuel.
4. Jamais de branchement silencieux dans une mise à jour de maintenance.

## 6. Dépendances et sécurité

- **Zéro dépendance runtime** : toute PR ajoutant une entrée `dependencies`
  doit justifier dans `DEPENDENCIES.md` (licence vérifiée en premier —
  `docs/LICENSE-ANALYSIS.md`).
- Secrets uniquement en variables d'environnement (`.env.example` donne les
  noms, jamais de vraies valeurs).
- Aucun script d'installation externe, aucun élévation de privilège.

## 7. Surveillance de la santé du code

| Signal | Seuil d'action |
|---|---|
| `npm run verify:all` | Doit être vert ; 1 échec = pas de commit |
| Temps `npm test` | Dernière mesure locale : ~61 s ; comparer à environnement équivalent et investiguer une hausse > 50 % |
| Nombre de tests | 330 au 2026-12-14 ; ne jamais en supprimer sans justification écrite |
| Couverture de documents contractuels | `check-contracts.js` (15 docs, WCAG, budgets HTML) |
| Benchmark `--json` | Comparer à `docs/BENCHMARKS.md` §3 à chaque release |
| Dernier commit des dépendances étudiées | Réétudier un dépôt dormant depuis > 2 ans seulement si un besoin concret apparaît |

## 8. Reprise après interruption

L'état de la mission est entier dans le dépôt : `docs/` (livrables), `TESTS.md`
(lignes de tests), `ALGORITHM.md` (maths), ce guide (procédure). Pour
reprendre : `git status` → `npm run verify:all` → lire `docs/LIMITATIONS-ROADMAP.md`
pour la suite priorisée.
