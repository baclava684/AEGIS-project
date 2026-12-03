# ADR-012 — Registre de prévisions chaîné et preuves non fiables

- **Date** : 2026-12-03
- **Statut** : accepté, expérimental
- **Portée** : `src/engine/forecastTracker.js`, `src/engine/evidence.js`

## Contexte

La boucle d'apprentissage existante mesure les prévisions de production, mais
les expériences ont besoin d'un support autonome, falsifiable et vérifiable.
Les notes Obsidian et les messages Discord peuvent contenir des erreurs ou des
instructions malveillantes. TradingAgents inspire la mémoire décision/résultat,
sans reprise de code.

## Décision

1. Registre JSON en ajout seul : chaque entrée porte `ledger_sequence`,
   `previous_hash` et `entry_hash` (SHA-256 canonique).
2. Une prévision exige horizon, cible, intervalle P10/P50/P90, hypothèses,
   incertitude, limites, modèle et citations.
3. Une résolution est une nouvelle entrée ; elle ne peut précéder la cible et
   ne peut être dupliquée.
4. Les preuves sont `untrusted`, normalisées, bornées, expurgées au mieux des
   secrets usuels et citées par empreinte. Leur contenu n'est jamais exécuté.
5. Persistance atomique (`temp + rename`, mode 0600) et vérification à la
   lecture.
6. Aucun branchement automatique au modèle de production.

## Conséquences

- Une altération d'une prévision ou d'un résultat est détectable.
- L'évaluation distingue prévisions résolues et en attente, et n'invente pas
  de métrique sans résultat.
- Le registre ne prouve ni la qualité d'une source, ni la profitabilité d'une
  prévision. Son alimentation par des prévisions réelles reste une étape
  ultérieure, soumise à validation.