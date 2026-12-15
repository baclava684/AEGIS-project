# Vérification V8 — 14 décembre 2026

## Vérification obligatoire

`npm run verify:all` : syntaxe JS, ESLint, contrats, suite complète, build et smoke
HTTP. Le compte final et le résultat sont consignés dans `TESTS.md` et
`docs/V8-DELIVERY.md` après la dernière exécution, sans assimiler cela à une
certification financière ou juridique.

Tests ajoutés : `38-insider`, `39-political`, `40-movers`, `41-crossref`,
`42-intelligence-api`. Tests existants migrations, permissions, MCP, scheduler,
SPA et smoke adaptés sans réduire les garde-fous métier.

## Contrôle navigateur réellement exécuté

Playwright Core + Chromium headless distribué dans le paquet npm
`@sparticuz/chromium` et axe-core, installés dans un répertoire temporaire,
**pas de nouvelle dépendance runtime**. Script reproductible :
`scripts/check-browser.js` (`npm run check:browser`).

Parcours : `/insider`, `/politique`, `/movers`, `/cross-ref/AIR.PA`, `/recherche`,
largeurs 1440 et 390 px, thèmes sombre et clair : 20 combinaisons. Mouvement réduit
activé. Vérification du splash caché, absence d’erreur JS, absence de débordement
global et audit axe des règles WCAG 2 A/AA, 2.1 AA et 2.2 AA.

Test supplémentaire Entrée/Échap sur Signaux, navigation depuis le menu, formulaire
de recherche politique, recherche croisée et connexion administrateur au laboratoire.
Les résultats JSON expurgés sont conservés dans `docs/verification/v8-browser.json`.

Défauts trouvés et corrigés : splash bloquant tout clic après rendu, boutons sans
couleurs explicites à contraste fiable, conteneurs de tableaux horizontaux non
accessibles au clavier. Capture mobile de la page politique inspectée après correction.

### Reproduire (instance isolée, jamais production)

Installer hors du dépôt les outils optionnels :

```
npm install --prefix /tmp/meridien-browser --no-save --no-package-lock playwright-core@1.66.0 @sparticuz/chromium@158.0.1 axe-core@4.14.1
```

Sur un Linux minimal, les bibliothèques natives incluses dans le paquet Chromium
peuvent nécessiter une extraction avec son export `inflate` et l’ajout de
`/tmp/al2023/lib` à `LD_LIBRARY_PATH`. Aucun téléchargement navigateur externe
n’a été nécessaire ici. Les versions réellement exécutées sont dans le rapport.
Définir `BROWSER_TOOLS_PATH`, `BROWSER_BASE_URL` vers un serveur de test isolé et,
facultativement, `BROWSER_ADMIN_KEY` vers une clé de ce serveur uniquement.
`BROWSER_OUTPUT_DIR` permet de choisir le répertoire des captures et du résultat.
Ne pas inscrire de clé réelle dans le dépôt ou les rapports.

## Ce que ces tests ne prouvent pas

Pas de lecteur d’écran humain, d’audit WCAG exhaustif, de test iOS/Safari/Firefox,
de pentest externe, ni de validation financière des pièces. Les audits des nouvelles
pages étaient principalement sur des états vides honnêtes ; aucune personne réelle
ou donnée financière nominative n’a été injectée pour les captures.
Aucun accès réseau live SEC ou collecte complète HATVP dans l’environnement.
Le rendu des pages n’atteste ni la validité ni la disponibilité des sources externes.


## Validation documentaire API

Swagger Parser installé temporairement hors du dépôt a validé OpenAPI 3.1 et
50 chemins. Les erreurs initiales de descriptions flow YAML non citées ont été
corrigées, y compris pour deux réponses historiques de recherche. Ce contrôle
n’est pas inclus dans `verify:all` en l’absence de cette dépendance facultative.
