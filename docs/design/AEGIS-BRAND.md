# Identité et système de design AEGIS

## Symbole

Trois verticales forment un écu. Celle du centre est un **chandelier haussier** : le marché, tenu entre deux flancs qui le protègent.
Quatre rectangles et deux coupes, aucun dégradé, lisible à 16 px. Le tracé unique est dans `src/web/brand.js` ;
`npm run build:brand` en déduit tous les fichiers, y compris ceux de l'application de bureau (`-- --png` pour les PNG et ICO).

| Usage | Fichier (`assets/brand/`) |
|---|---|
| Logo principal, fond sombre ou clair | `aegis-primary-dark.svg`, `aegis-primary-light.svg` |
| Logo secondaire avec le nom complet | `aegis-secondary-*.svg` |
| Version empilée | `aegis-stacked-*.svg` |
| Symbole seul | `aegis-symbol-*.svg` |
| Une seule couleur | `*-mono-black.svg`, `*-mono-white.svg` |
| Icône d'application, chargement | `aegis-app-icon.svg`, `aegis-loader.svg` |

Les favicons et icônes PNG sont dans `assets/icons/`. Le nom est vectorisé (IBM Plex Sans, graisse 500,
interlettrage 0,2 em, OFL). Icône Windows, installeur, barre des tâches et zone de notification : `desktop/build/`.
Zone de protection : la largeur d'un flanc. À éviter : ombre, dégradé, rotation, recoloration.

## Jetons

Source unique : `THEME_TOKENS` et `APP_CSS` dans `src/web/styles.js`.

- **Fonds** : cinq paliers du quasi-noir au graphite (`bg-void` à `bg-elev-3`), séparés par des filets, sans ombre décorative.
- **Accent neutre** (platine) pour l'action et la sélection. **Vert et rouge gardent un seul sens** : positif et négatif.
  Le vert de la marque ne sert ailleurs que pour marquer la page active.
- **Séries de graphique** : bleu, ocre, violet, turquoise, dans cet ordre fixe. Ni vert ni rouge : une série n'est pas un gain.
  Contrôlées pour le daltonisme ; légende et tableau de valeurs toujours présents.
- **Typographie** : IBM Plex Sans partout, chiffres à chasse fixe ; Mono pour les codes seulement. Titres de page à 22 px.
- **Rayons** 2 à 3 px. **Animations** de 110 à 240 ms, supprimées avec `prefers-reduced-motion`.

La page `/styleguide` montre les composants réels.

## Nature des données

Chaque panneau chiffré indique sa nature : réelle, historique, simulée, estimée ou manquante, avec un symbole et un mot,
jamais la couleur seule. Une valeur inconnue s'affiche « Donnée manquante », jamais 0.

## Règles de texte

Phrases courtes, verbes d'action, motif avant détail. Pas de promesse de performance.

## Navigation

Sept catégories, une seule ouverte à la fois, mémorisée. La source unique est `src/web/navigation.js`. Clavier : flèches, Début,
Fin, et Ctrl+K pour aller à une page ou à un titre. Sous 980 px, la barre devient un panneau.

## Mise en page

- Contenu aligné à gauche, contre la barre latérale, jusqu'à 2 200 px. Au-delà, « Pleine largeur » dans Paramètres.
- `c-desk` : le centre de commande est un seul quadrillage (4 colonnes dès 1 700 px, puis 3, 2 et 1), panneaux de même hauteur.
- `c-strip` : la rangée se divise en 6, 3 ou 2 pour ne jamais laisser une case seule. `c-bars` : libellés, barres et valeurs alignés.
- `c-filters` : filtres sur une ligne, champs compacts. `c-doc` : document lisible avec sommaire fixe (rapport hebdomadaire).
- `authGate` : une page réservée dit ce qu'il faut et propose de se connecter ; ce n'est pas une erreur.
- `emptyRow` : un tableau vide explique pourquoi. Les tâches et les sources portent un nom clair, le code technique reste au survol.

## Ce que l'interface évite

| Tic d'interface générée | Règle AEGIS |
|---|---|
| Une carte par chiffre | Un bandeau de mesures à filets ; les cartes sont réservées aux contenus autonomes |
| Dégradés, halos, verre dépoli | Aplats et filets |
| Titres surdimensionnés, vides inutiles | 22 px pour le titre, l'espace va aux données |
| Icônes décoratives | Sept icônes, une par catégorie, sur la même grille |
| Faux terminal vert sur noir | Texte blanc cassé, vert réservé au sens |
| Mouvement sans raison | Une animation explique un changement d'état, ou n'existe pas |

L'application de bureau et l'animation de lancement sont décrites dans `docs/DESKTOP.md`.
