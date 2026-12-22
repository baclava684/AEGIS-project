# AGENTS.md — Contrat de contribution pour IA autorisées

Ce document permet à toute IA autorisée de comprendre, modifier et tester AEGIS **sans le reconstruire**.

Le projet s'appelait Méridien : les identifiants techniques `meridien-*`, `MERIDIEN_*` et `Méridien-Vault` sont conservés volontairement (ADR-021).

## 1. Conventions de code

- **Runtime** : Node.js ≥ 22, ES Modules (`"type": "module"`). Zéro framework front, zéro dépendance runtime externe non justifiée dans `DEPENDENCIES.md`.
- **Langue** : Interface utilisateur en **français (FR-FR) par défaut**, internationalisée en anglais via `src/web/i18n.js` et le sélecteur « Paramètres » ; documentation, notes Obsidian et rapports restent en français. Identifiants de code et SQL en anglais snake_case/camelCase cohérent.
- **Données manquantes** : ne jamais afficher `0` pour une valeur inconnue ; retourner `null` en API/DB et afficher le badge `Donnée manquante` dans l'UI.
- **URLs navigateur** : toujours relatives (`/api/v1/...`, `/health`), jamais `localhost` ni `127.0.0.1`.
- **URLs absolues** : uniquement en configuration (`.env`, valeurs par défaut des sources live) et dans la documentation d'exploitation (`RUNBOOK.md`) ; les tests peuvent joindre un serveur éphémère sur `127.0.0.1` avec un port alloué par l'OS.

## 2. Où écrire quoi

| Besoin | Emplacement |
|---|---|
| Nouvelle table / colonne | `migrations/00X_*.up.sql` + `migrations/00X_*.down.sql` |
| Nouveau connecteur externe | `src/ingestion/connectors.js` (adaptateur + `CircuitBreaker` dédié) ; adaptateur réseau dans `src/ingestion/live.js` + variables dans `.env.example` |
| Nouvelle source Discord | `src/engine/discordSync.js` (uniquement `bot_official` ou `authorized_export`) |
| Nouvelle page / route du terminal | fragment `src/web/client/NN-*.js` (rendu) puis `npm run build:client` (assemble `src/web/appClient.js`, ne jamais l'éditer directement) + `SPA_ROUTES` dans `src/routes/spa.js` + `openapi.yaml` si API |
| Nouvelle règle de scoring / couche | `src/engine/pipeline.js` + `src/engine/validator.js` ; statistiques dans `src/engine/statistics.js`, prévision dans `forecasting.js`, calibration dans `calibration.js` |
| Nouvelle note Obsidian | `src/vault/vaultClient.js` via `upsertNote()` uniquement |
| Nouveau job périodique | `src/scheduler/scheduler.js` (`JOB_SPECS` + handler idempotent) |
| Nouvel outil IA / MCP | `src/mcp/tools.js` + mise à jour de `MCP.md` et `openapi.yaml` |
| Nouvelle route API | module de domaine `src/routes/<domaine>.js` (`handle(c)` renvoie `true` si la requête est traitée) ; l'ordre d'évaluation est `API_ROUTES` dans `src/server.js` (motifs qui se recouvrent : ne pas réordonner sans vérifier) ; helpers de réponse dans `src/http/responses.js` |
| Nouveau module d'analyse AEGIS | `src/engine/intelligence/modules.js` (contrat `contract.js`) puis enregistrement dans `createDefaultRegistry()` |
| Limite de risque | `src/risk/policy.js` (bornes) + `src/risk/engine.js` ; aucun import depuis `src/engine/intelligence/` ou un modèle |
| Ordre simulé | `src/paper/` ; transitions dans `orders.js` |
| Page du menu | `src/web/navigation.js` (une seule fois), en plus de la route |
| Application de bureau | `desktop/` ; étape de lancement = un `onPhase()` réel dans `src/app.js` + une ligne de `launch.js` ; texte natif = `desktop/strings.js` (français et anglais) |
| Marque et couleurs | `src/web/brand.js`, `THEME_TOKENS` de `src/web/styles.js`, puis `npm run build:brand` |
| Nouvelle commande CLI (lecture seule) | `src/cli/meridien.js` (`COMMANDS`) + `docs/CLI.md` + `tests/115-cli.test.js` |

## 3. Invariants qu'il est INTERDIT de casser

1. **Blocs `HUMAN` du vault** : aucune fonction ne doit jamais modifier l'intérieur de `<!-- HUMAN:START --> ... <!-- HUMAN:END -->`.
2. **Idempotence du vault** : toute écriture passe par `upsertNote()` indexé par `id` ; double exécution = zéro doublon.
3. **Lecture préalable du vault** : l'étape 2 (`vault.getCompanyContext(ticker)`) est obligatoire avant toute prévision.
4. **Seuil Discord** : aucun contributeur avec `n_resolved < 20` ne peut être classé `reliable` ni recevoir un `layer_weight > 0`.
5. **Validateur rapport hebdo** : ne jamais assouplir le plancher de 1200 mots, les 9 sections obligatoires ou la liste des platitudes interdites.
6. **Garde-fous d'accessibilité & budgets** : contrastes ≥ WCAG 2.2 AA, `prefers-reduced-motion`, zéro CDN dans `meridien.html`, zéro terme interdit (« garantie », « sans risque », « imbattable »).
7. **Secrets** : jamais de clé réelle, token Discord ou mot de passe commité dans le dépôt.
8. **Écritures authentifiées** : toute écriture API exige une clé scoppée ou une session (anti-CSRF inclus). Le mode démonstration (`REQUIRE_AUTH_FOR_WRITES=false`) est une option explicite et ne doit jamais devenir le défaut ; l'administration et le pont MCP restent toujours protégés.
9. **Vitrine autonome** : `meridien.html` doit rester fonctionnel hors ligne ; tout appel API y est conditionné à `location.protocol` http(s) et possède un repli local.
10. **Signal sectoriel** : le momentum propre à un titre ne peut pas être étiqueté ou utilisé comme signal sectoriel. La couche `secteur` reste indisponible dans le score tant qu'un signal relatif point-in-time n'est pas validé conformément à ADR-013.

11. **Simulation uniquement** : aucun connecteur de courtage, aucun mode réel. Le moteur de risque reste indépendant des modèles, une décision ne crée jamais d'ordre et un modèle rejeté ne peut pas être activé (ADR-020).

## 4. Protocole obligatoire avant tout commit

```bash
npm ci
npm run verify:all
# Exécute dans l'ordre :
# 1. npm run check:syntax    (syntaxe JS, JSON-LD, zéro CDN, zéro localhost navigateur)
# 1a. npm run check:client   (src/web/appClient.js identique à l'assemblage de src/web/client/*.js)
# 1b. npm run check:secrets  (secrets : valeurs dans .env.example, formats de jetons dans les fichiers suivis)
# 2. npm run check:lint      (ESLint : variables inutilisées et erreurs statiques sélectionnées)
# 3. npm run check:contracts (contrastes WCAG AA, budgets, docs obligatoires ; pas une vérification de types)
# 3b. npm run check:bias     (aucune anticipation dans les indicateurs et Alpha158 ; ADR-018)
# 4. npm run test:coverage   (suite complète unitaires + intégration + résilience, seuils de couverture)
# 5. npm run build           (artefacts dist/ + manifeste SHA-256)
# 6. npm run smoke           (parcours HTTP E2E de bout en bout)
npm run audit:static   # Complément optionnel mais recommandé avant une livraison sécurité :
                       # semgrep (config/semgrep-rules.yml) + detect-secrets (baseline revue).
                       # Exige les outils Python dans le PATH (pipx install semgrep detect-secrets) ;
                       # code 2 = outil manquant (ou --optional pour un SKIP explicite).
```

## 5. Format de compte rendu imposé

Tout compte rendu final doit suivre strictement les 7 sections du §22 :
1. Changements effectivement réalisés (chemins réels)
2. Tests et vérifications exécutés (commandes + extraits réels)
3. Fonctionnalités incomplètes ou non vérifiées
4. Autonomie : ce qui tourne seul / ce qui exige un humain ou une IA
5. Accès, services, configurations nécessaires
6. Décisions prises par défaut
7. Risques connus et dette assumée
