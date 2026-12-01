# AGENTS.md — Contrat de contribution pour IA autorisées

Ce document permet à toute IA autorisée de comprendre, modifier et tester Méridien **sans le reconstruire**.

## 1. Conventions de code

- **Runtime** : Node.js ≥ 22, ES Modules (`"type": "module"`). Zéro framework front, zéro dépendance runtime externe non justifiée dans `DEPENDENCIES.md`.
- **Langue** : Interface utilisateur, documentation, notes Obsidian et rapports en **français (FR-FR)** ; identifiants de code et SQL en anglais snake_case/camelCase cohérent.
- **Données manquantes** : ne jamais afficher `0` pour une valeur inconnue ; retourner `null` en API/DB et afficher le badge `Donnée manquante` dans l'UI.
- **URLs navigateur** : toujours relatives (`/api/v1/...`, `/health`), jamais `localhost` ni `127.0.0.1`.

## 2. Où écrire quoi

| Besoin | Emplacement |
|---|---|
| Nouvelle table / colonne | `migrations/00X_*.up.sql` + `migrations/00X_*.down.sql` |
| Nouveau connecteur externe | `src/ingestion/connectors.js` (avec son `CircuitBreaker` dédié) |
| Nouvelle règle de scoring / couche | `src/engine/pipeline.js` + `src/engine/validator.js` |
| Nouvelle note Obsidian | `src/vault/vaultClient.js` via `upsertNote()` uniquement |
| Nouveau job périodique | `src/scheduler/scheduler.js` (`JOB_SPECS` + handler idempotent) |
| Nouvel outil IA / MCP | `src/mcp/tools.js` + mise à jour de `MCP.md` et `openapi.yaml` |

## 3. Invariants qu'il est INTERDIT de casser

1. **Blocs `HUMAN` du vault** : aucune fonction ne doit jamais modifier l'intérieur de `<!-- HUMAN:START --> ... <!-- HUMAN:END -->`.
2. **Idempotence du vault** : toute écriture passe par `upsertNote()` indexé par `id` ; double exécution = zéro doublon.
3. **Lecture préalable du vault** : l'étape 2 (`vault.getCompanyContext(ticker)`) est obligatoire avant toute prévision.
4. **Seuil Discord** : aucun contributeur avec `n_resolved < 20` ne peut être classé `reliable` ni recevoir un `layer_weight > 0`.
5. **Validateur rapport hebdo** : ne jamais assouplir le plancher de 1200 mots, les 9 sections obligatoires ou la liste des platitudes interdites.
6. **Garde-fous d'accessibilité & budgets** : contrastes ≥ WCAG 2.2 AA, `prefers-reduced-motion`, zéro CDN dans `meridien.html`, zéro terme interdit (« garantie », « sans risque », « imbattable »).
7. **Secrets** : jamais de clé réelle, token Discord ou mot de passe commité dans le dépôt.

## 4. Protocole obligatoire avant tout commit

```bash
npm run verify:all
# Exécute dans l'ordre :
# 1. npm run lint            (syntaxe JS, JSON-LD, zéro CDN, zéro localhost navigateur)
# 2. npm run typecheck       (contrastes WCAG AA, budgets, docs obligatoires)
# 3. npm test                (suite complète unitaires + intégration + résilience)
# 4. npm run build           (artefacts dist/ + manifeste SHA-256)
# 5. npm run smoke           (parcours HTTP E2E de bout en bout)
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
