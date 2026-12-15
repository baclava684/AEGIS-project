# Administration — diagnostic SEC utilisable

14 décembre 2026.

## Livraison

La page `/admin` contient maintenant un panneau **Diagnostic des dépôts SEC**.
Il utilise exclusivement l’API protégée existante, sans collecte ni écriture métier.
Une session avec `admin:jobs` reste nécessaire ; aucune clé n’est ajoutée au code client.

`src/web/appClient.js` ajoute :

- filtres de symbole, état, accession et dates de découverte UTC ;
- 25 observations par page et compteurs explicitement limités à la fenêtre ;
- navigation entre pages, puis fenêtres plus anciennes/récentes ;
- poursuite vers une fenêtre ancienne même si les filtres donnent zéro résultat ;
- réinitialisation des filtres et retour à la première fenêtre ;
- états de chargement, erreur et reprise sans conserver de tableau périmé ;
- annonce des résultats et déplacement du focus vers leur résumé après action ;
- valeurs inconnues indiquées par le badge existant, zéro conservé lorsqu’il est connu.

Les accès API se font en URL relative et par session existante. Les réponses reçues
après disparition du panneau ne sont pas appliquées au nouveau contenu de page.
Les champs sont désactivés pendant la requête et restaurés après erreur.

Les champs de réponse sont échappés avant insertion HTML. Les URL de pièces ne
sont pas transformées en liens actifs dans ce panneau. Aucune interprétation ou
consolidation automatique d’un amendement n’est ajoutée.

## Sémantique visible

Les avertissements précisent que :

- le registre local n’est pas une mesure de couverture de la SEC ;
- les filtres et compteurs portent sur au plus 5000 observations par fenêtre ;
- « sans ligne exploitable » n’est pas « aucune transaction » ;
- « lignes extraites » ne compte pas les nouvelles insertions financières ;
- les dates de filtre sont celles de découverte locale UTC, pas de transaction ;
- les heures d’acceptation/récupération sont affichées dans le fuseau du navigateur ;
- une première fenêtre peut évoluer entre lectures : pas de snapshot historique.

L’observation UTC est affichée telle quelle, avec sa zone. Les autres horodatages
utilisent le format d’affichage existant et son avertissement explicite de fuseau.

## Responsive et accessibilité

`src/web/appHtml.js` borne les contenus de cartes et les conteneurs de tableaux ;
les grilles mobiles utilisent une colonne `minmax(0,1fr)`. Le contenu long du titre
de session peut se couper sans élargir la page. Les tableaux conservent leur défilement
horizontal local et leur région clavier, plutôt que déborder le document.

Le panneau utilise un titre, des labels, un tableau avec caption/en-têtes, une zone
status et une alerte d’erreur. Le select d’état dispose d’un label explicite. Les
boutons de navigation indisponibles sont réellement désactivés. La pagination
replace le focus sur le résumé, au lieu de perdre le focus sur un bouton retiré.

## Vérifications exécutées

`tests/browser/sec-diagnostics.cjs` conserve le contrôle navigateur optionnel :

- instance isolée avec 5001 observations synthétiques et clé de test lue depuis
  un fichier local, jamais inscrite dans le rapport ;
- authentification requise, 25 lignes affichées, filtres et compteur de fenêtre ;
- page suivante/précédente et focus de retour ;
- fenêtre filtrée vide mais historique ancien disponible ; navigation ancienne/récente ;
- réinitialisation, erreur HTTP simulée sans données périmées, puis reprise ;
- contenu HTML hostile simulé dans une réponse, affiché comme texte et sans image ;
- quatre combinaisons 1440/390 px × clair/sombre : zéro erreur JavaScript,
  violation axe détectée ou débordement horizontal du document.

Preuve : `docs/verification/sec-diagnostics-ui-browser.json`.
Les workflows détaillés ont été exercés sur bureau clair ; les quatre combinaisons
vérifient le rendu rempli, la provenance des compteurs et l’accessibilité automatisée.

Le harnais DOM de `tests/12-spa-pages.test.js` a été étendu pour représenter
`FormData(form)` : l’implémentation native Node n’accepte pas un formulaire DOM.
Les assertions vérifient aussi le diagnostic vide et sa requête filtrée, tout en
conservant les parcours de connexion, approbation et révocation existants.

Dernier `npm run verify:all` : **377 tests, 23 suites, 0 échec**, syntaxe 178 JS,
lint, contrats, build et smoke HTTP réussis. Ce chiffre ne compte pas les quatre
combinaisons navigateur comme de nouveaux tests unitaires.

Exécution optionnelle du contrôle, outils externes et instance de fixtures préparés :

```sh
BROWSER_TOOLS_DIR="$TOOLS_DIR" \
SEC_UI_BASE_URL="$ISOLATED_BASE_URL" \
SEC_UI_KEY_FILE="$LOCAL_TEST_KEY_FILE" \
node tests/browser/sec-diagnostics.cjs
```

Le script attend 5001 observations de test découvertes, pas des données financières
réelles ; ne pas le lancer sur une instance utilisateur/production. Les dépendances
Playwright/Chromium/axe ne sont pas ajoutées au runtime. Les bibliothèques système
nécessaires restent propres à l’environnement de test.

## Échecs observés et corrigés

Le select a d’abord révélé une association de label ambiguë dans le contrôle réel ;
son label est maintenant explicite. Le contrôle mobile a révélé des minima de grille
qui élargissaient le document ; ils ont été corrigés, sans masquer le débordement.
Les transitions de réactivation des boutons doivent finir avant la mesure de contraste.
Un lancement Chromium a aussi échoué par SIGSEGV ; la relance a réussi sans changement
des règles de test. Le premier verify:all a échoué sur FormData du harnais ; la version
finale passe entièrement après correction de ce double de DOM.

## Limites

Ce panneau ne résout ni la persistance avant requête, ni la rétention/capacité,
l’historique complet, la consolidation 4/A ou la validation réseau SEC réelle.
Il ne réalise pas d’action de réparation. Une erreur de diagnostic ne signifie
jamais une absence d’activité. Les audits humains lecteur d’écran et Firefox/Safari
restent ouverts ; axe/Chromium ne certifient pas une conformité WCAG complète.


## Mise à jour — file durable 013

Le travail connu est désormais sauvegardé avant récupération archives/XML et repris après crash (SIGKILL testé). Les observations restent publiées avec les transactions au stockage du lot. Le panneau présente toujours les observations, pas la file pending/needs_review. Voir `docs/SEC-DURABLE-QUEUE.md` pour la garantie exacte et les limites.


## Mise à jour — revue de la file

La file durable dispose désormais de son propre panneau admin et d’une commande de remise en attente après confirmation, contrôle de version/watchlist et audit strict. Aucun téléchargement immédiat. Voir `docs/SEC-QUEUE-REVIEW.md` ; les limites de rétention et de multi-processus restent ouvertes.
