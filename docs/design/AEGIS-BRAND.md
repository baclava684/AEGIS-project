# Identité et système de design AEGIS

## Symbole

Une clef de voûte sous un A : deux montants, un sommet et une base taillée en bouclier. Trois formes pleines, aucun
dégradé, lisible à 16 px. Le tracé unique est dans `src/web/brand.js` ; `npm run build:brand` en déduit tous les fichiers
et `npm run check:brand` vérifie qu'ils correspondent.

| Usage | Fichier (`assets/brand/`) |
|---|---|
| Logo principal, fond sombre ou clair | `aegis-primary-dark.svg`, `aegis-primary-light.svg` |
| Logo secondaire avec le nom complet | `aegis-secondary-*.svg` |
| Version empilée | `aegis-stacked-*.svg` |
| Symbole seul | `aegis-symbol-*.svg` |
| Une seule couleur | `*-mono-black.svg`, `*-mono-white.svg` |
| Icône d'application, chargement | `aegis-app-icon.svg`, `aegis-loader.svg` |

Les favicons et icônes PNG sont dans `assets/icons/`. Le nom est vectorisé (IBM Plex Sans Condensed, OFL).
Zone de protection : la largeur d'un montant. À éviter : ombre, dégradé, rotation, recoloration.

## Jetons

Source unique : `THEME_TOKENS` et `APP_CSS` dans `src/web/styles.js`.

- **Fonds** : quatre niveaux (`bg-void`, `bg-base`, `bg-elev-1`, `bg-elev-2`), séparés par des filets, sans ombre décorative.
- **Accent** : bleu acier, réservé à l'action et à la sélection. Hausse, baisse et alerte ont leurs couleurs propres.
- **Séries de graphique** : `--cat-1` à `--cat-4`, dans cet ordre fixe, contrôlées pour le daltonisme et le contraste.
- **Typographie** : IBM Plex Sans (texte), Condensed (titres), Mono (codes et chiffres alignés). Fichiers locaux.
- **Rayons** 2 à 4 px. **Animations** courtes, supprimées avec `prefers-reduced-motion`.

La page `/styleguide` montre les composants réels.

## Nature des données

Chaque panneau chiffré indique sa nature : réelle, historique, simulée, estimée ou manquante, avec un symbole et un mot,
jamais la couleur seule. Une valeur inconnue s'affiche « Donnée manquante », jamais 0.

## Règles de texte

Phrases courtes, verbes d'action, motif avant détail. Pas de promesse de performance.
