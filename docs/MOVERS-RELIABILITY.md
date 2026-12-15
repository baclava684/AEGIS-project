# Mouvements locaux — provenance et robustesse

14 décembre 2026.

## Changements effectifs

`src/engine/movers.js` distingue désormais `retrieved_at` (null tant qu’inconnu),
`stored_at` (création SQLite) et `updated_at` (mise à jour locale). Aucun de ces deux
derniers champs ne prouve une récupération externe. Le tableau affiche donc le
badge de donnée manquante à la place d’une fausse date de collecte.

Les sources vides sont écartées de la sélection de date et des observations
courantes, comme les sources seed/unverified déjà exclues. Un prédécesseur de
provenance non admissible exclut la comparaison ; on ne saute pas silencieusement
ce prédécesseur pour produire une variation contre une autre date.

Les variations non finies (débordement arithmétique) sont exclues avant classement
et sérialisation JSON. Le compteur `coverage.excluded_by_reason` distingue :
clôture courante invalide, clôture précédente invalide, source précédente non
admissible et variation non finie. Les motifs sont exclusifs ; leur somme égale
`coverage.excluded`. Les observations déjà écartées en SQL pour leur source ne
sont pas dans ce compteur : ce n’est pas une mesure globale de qualité de la base.

Les réponses ajoutent `previous_close_attested` et `comparison_attested` : seule
une paire dont les deux clôtures passent le validateur existant est déclarée
attestée. `close_attested` conserve sa signification de clôture courante seulement.
Une attestation reste déclarative, pas une preuve cryptographique ou indépendante.

La fonction interne exige une limite entière 1–100 et un pays à deux lettres
majuscules (ou null). HTTP conserve son plafond existant de limit et refuse les
formats pays invalides ; un code à deux lettres n’est pas une vérification complète
du registre ISO. Le formulaire omet un pays vide et normalise les saisies en majuscules.

## Interface

`src/web/appClient.js` permet toujours l’actualisation sans pays. Le champ est limité
à deux lettres et son motif accepte la saisie en minuscules avant normalisation.
`src/web/appHtml.js` donne aux liens de tableau une couleur de texte contrastée
et un soulignement explicite. Cette correction vient d’un échec axe réellement
observé sur les liens d’un tableau movers rempli, en thème sombre.

OpenAPI documente le pays, les champs temporels, les attestations séparées et les
motifs d’exclusion. Aucune migration, nouvelle route, clé ou dépendance runtime.

## Tests réellement exécutés

- Suite 40 : trois tests supplémentaires, récupération inconnue vs stockage,
  attestation courante seule puis paire attestée, bornes et pays, débordement
  numérique, source vide et prédécesseur non contourné.
- Suite 42 : HTTP 400 sur pays invalide ou vide explicitement transmis.
- `npm run verify:all` final : **377 tests / 23 suites / 0 échec**, syntaxe 178 JS,
  lint/contrats/build/smoke réussis.
- Chromium 158/axe : quatre combinaisons 1440/390 px × clair/sombre, avec un
  classement rempli de cours synthétiques, affichage du badge manquant, concordance
  du JSON et actualisation du formulaire sans pays (HTTP 200). Aucun problème
  axe détecté, débordement horizontal ou erreur JavaScript.
  Preuve : `docs/verification/movers-provenance-browser.json`.
- Contrats, whitespace et OpenAPI contrôlés après rédaction.

Un premier contrôle clair avait été lancé avant stabilisation de la couleur du
texte : l’attente du thème a été rendue explicite. Le défaut réel de contraste des
liens sombres a ensuite été reproduit puis corrigé, sans ignorer de règle axe.

## Limites inchangées

Univers SQLite local, pas palmarès exhaustif ou temps réel. La sélection charge
encore les observations de l’univers local pour les classer ; le nombre de lignes
retournées ne borne pas le coût SQL sur une base de très grande taille. Pas de
benchmark de production revendiqué.

Les variations restent brutes, non corrigées des splits/dividendes, contre la
précédente observation disponible et non nécessairement la séance précédente.
Pas de calendrier de bourse exhaustif ou filtre de fraîcheur automatique ajouté.
Les volumes sont des nombres de titres, pas des montants comparables entre devises.
Pas de validation réseau réelle, backtest ou conseil financier dans cette tranche.

Recherche préalable : revue du schéma quotes_daily, du validateur hasVerifiedClose,
des requêtes de prédécesseur, des tests 40 et des routes/formulaire existants.
Les prix et attestations de test sont uniquement des fixtures synthétiques.
