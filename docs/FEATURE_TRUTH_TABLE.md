# Table de vérité des fonctionnalités

Relevé du 2026-12-16. Une ligne n'est « réelle » que si la donnée affichée provient d'une source
externe effectivement jointe, ou d'une saisie / d'un import explicite de l'utilisateur. Sources :
code (`src/`), tests (`npm run verify:all`, 521 tests verts au commit 76610c6) et appels réels décrits dans
`docs/DATA_PROVIDER_MATRIX.md`.

## Garde-fous transverses (vérifiés par les tests)

- **Démo jamais silencieuse** : le jeu de démonstration (`source LIKE 'seed:%'`) n'est chargé qu'hors
  production ; en production, l'application **refuse de démarrer** si une ligne de démonstration ou la clé
  administrateur de développement subsiste (`src/app.js`). Hors production, un bandeau
  « Données de démonstration présentes » est affiché.
- **Valeur inconnue = `null`**, badge « Donnée manquante » dans l'interface, jamais `0`.
- **Source en échec = flux dégradé**, sans écriture de valeur de remplacement (BCE, AMF, cours, SEC).
- Données réelles en production : entreprises et cours par `scripts/import-market.js` (import explicite et
  validé), puis ingestion live.

## Fonctionnalités

| Fonctionnalité | Données en dev (sans live) | Données en live | État réel constaté |
|---|---|---|---|
| Taux de change / couche macro | Démo (`seed:`) | **BCE réelle**, repli Frankfurter | Réel vérifié (BCE) |
| Publications réglementées AMF (fiche société) | Vide (aucune fiction) | **AMF/DILA réelle** | Réel vérifié |
| Cours de clôture, graphique société | Démo | Stooq → Yahoo → FMP | Non vérifié d'ici (hôtes bloqués, sources non officielles) |
| Dividendes | Démo | Flux déclaré, Yahoo | Non vérifié d'ici |
| Résultats / fondamentaux | Démo | Flux déclaré, FMP (clé) | Bloqué : clé absente |
| Transactions d'initiés (SEC Form 4) | Vide | SEC EDGAR | Bloqué : contact User-Agent manquant |
| Déclarations d'élus (HATVP / US) | Vide ou import | HATVP (opt-in), import JSON | Désactivé par défaut |
| Actualités | Démo | 3 flux RSS configurables | Non configuré (aucune URL par défaut) |
| Discord (signaux de contributeurs) | Démo | Bot officiel ou export autorisé | Non configuré |
| Prévisions, recommandations, rapport hebdo | Calculés sur la démo | Calculés sur données importées/live | Calcul réel ; qualité dépendante des cours (non vérifiés d'ici) |
| Backtests, moteur de découverte | Données importées par l'utilisateur | — | Calcul réel ; garde-fous statistiques testés (PBO, Reality Check, FDR) |
| Alertes (règles, notifications in-app) | Sur données présentes | Idem | Réel (logique), dépend des sources |
| Comptes, sessions révocables, multi-PC | — | — | Réel : scénario navigateur 7/7 (`tests/browser/multi-pc.cjs`) |
| Vault Obsidian | Dossier local | Dossier local ou REST | Réel en local ; vault de l'utilisateur (PC Windows) non joignable depuis le cloud |
| Analyse LLM | Désactivée | Opt-in, clé requise | Désactivé par défaut |
| Ordres de bourse / exécution | — | — | **Absent par conception** (aucune exécution, aucun conseil personnalisé) |
