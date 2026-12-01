# TESTS.md — Stratégie de test & seuils de qualité

## Commandes

```bash
npm test              # Suite complète node:test (tests/*.test.js)
npm run lint          # Syntaxe JS, JSON-LD, zéro CDN dans meridien.html, zéro localhost navigateur
npm run typecheck     # Contrats WCAG 2.2 AA, budgets poids, docs obligatoires
npm run build         # Artefacts dist/ + manifeste SHA-256 + vérification budgets
npm run smoke         # Parcours HTTP E2E complet (accueil → fiche → analyse → prévisions → rapport → /health)
npm run verify:all    # Enchaîne lint + typecheck + test + build + smoke
```

## Périmètre couvert

| Fichier de test | Ce qui est prouvé |
|---|---|
| `tests/01-migrations.test.js` | Migration `up → down → up` rejouée à blanc sans perte ni erreur FK. |
| `tests/02-vault.test.js` | Double exécution de `syncAllFromDb` → **zéro doublon** ; édition dans `<!-- HUMAN:START -->` préservée **octet pour octet sur 3 cycles de sync** ; conflit sur bloc `AUTO` détecté et journalisé dans `00_Inbox/conflicts/` ; backup Git + contrôle d'intégrité SHA-256 ; file persistante `vault_queue` rejouée après déverrouillage. |
| `tests/03-pipeline-engine.test.js` | Lecture obligatoire du vault **avant** prévision (prouvée par log + `artifacts.stages.context.vault_read === true`) ; validation P10 < P50 < P90, invalidation, étiquettes `[FAIT]/[ESTIMATION]/[HYPOTHÈSE]` ; rejet des recommandations invalides. |
| `tests/04-discord.test.js` | Contributeur `n = 5` → `reliability_tier = 'insufficient_sample'`, `is_reliable = false`, `layer_weight = 0` ; contributeur `n = 25` → score bayésien calculé ; rejet des messages sans prix de référence ; garde-fou Discord > 35 % sans corroboration couche dure → rétrogradation en `surveiller`. |
| `tests/05-learning-and-report.test.js` | Résolution d'un forecast → `error_pct`, `brier`, création automatique d'une `lesson` en DB et dans `11_Apprentissage/` ; recalibration bloquée si `n < 30`, active et bornée si `n >= 30` ; scorecard de calibration ; génération d'un rapport hebdo valide (≥ 1200 mots, 9 sections) ET rejet d'un rapport volontairement banal. |
| `tests/06-resilience-and-api.test.js` | Coupure source externe → ouverture circuit breaker + `/health` en mode `degraded` listant la source HS ; simulation d'un job tué en cours (`status = 'running'`) → reprise automatique au redémarrage sans doublon ; contrôle des scopes API (`401`/`403`/`200`), honeypot et rate-limit `/api/v1/access-requests` ; génération de stratégie contrainte ; outils MCP. |
| `tests/07-security-regressions.test.js` | **Régressions de sécurité & intégrité** : `filename`/`folder`/entrée d'index sortant du vault → `VAULT_PATH_ESCAPE`, rien écrit ni mis en file ; double résolution (forecast et Discord) → `already_resolved`, compteurs du contributeur et leçons non doublés ; `outcome_price` NaN/négatif/nul → 400 ; ingestion Discord sans auteur/texte ou source inconnue → refusée sans écriture ; ré-analyse à J+0 d'une prévision **résolue** → nouvel identifiant horodaté, ligne résolue intangible, upsert idempotent sur prévision ouverte ; `scheduler.start()` planifie les 13 jobs, `timeoutMs` appliqué et verrou libéré, `job_runs` borné ; circuit breaker `HALF_OPEN` = une seule sonde ; `X-Forwarded-For` ignoré par défaut (429 sur la 6e requête), seaux périmés évacués, job en échec → HTTP 500 ; `.env` chargé sans écraser l'environnement ; serveur MCP stdio : démarrage refusé sans clé, notifications ignorées, `initialize`/`tools/list`/`tools/call` répondus. |

## Seuils bloquants

- 100 % des tests passants (0 échec, 0 skip silencieux).
- Contrastes WCAG 2.2 AA ≥ 4,5:1 vérifiés mathématiquement.
- `meridien.html` < 700 Ko brut, CSS gzip < 25 Ko, JS gzip < 60 Ko.
