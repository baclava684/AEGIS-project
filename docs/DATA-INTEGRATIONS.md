# Données et intégrations

Date : 15 décembre 2026 · cahier des charges §5.1 (point 7) et §5.6.

## Avant / après

**Avant** : l'état des sources était visible dans `/status` (santé globale) et les fournisseurs dans `/admin` ; aucune
vue ne montrait, par jeu de données, combien de lignes sont réellement utilisables et d'où elles viennent.

**Après** : page `/donnees` (groupe Admin) et `GET /api/v1/data/quality` (lecture publique de comptes, comme l'aperçu) :

- par jeu de données (cours, dividendes, résultats, actualités, initiés, déclarations politiques) : lignes totales,
  éligibles, exclues ventilées (démonstration, « unverified: », vide/autre), date éligible la plus récente,
  principales sources avec leur statut ;
- état des sources d'ingestion (mode local/live, dernier succès, échecs consécutifs) ;
- registre des fournisseurs et coffre de clés pour les administrateurs (même composant que `/admin`).

Aucune donnée nominative n'est exposée (comptes et noms de source uniquement). « Éligible » signifie « sans marqueur
d'exclusion », pas « certifié ».

## Vérification

- `node --test tests/66-data-quality.test.js` (ventilation exacte, date des seules lignes éligibles, API, page servie)
  et rendu SPA (suite 12).
- Contrôle navigateur transversal `tests/browser/site-pages.cjs` : 24 routes × visiteur/admin × 1440/390 px ×
  clair/sombre = 192 combinaisons, 0 erreur JS, 0 débordement, 0 violation axe, `aria-current` correct —
  `docs/verification/site-pages-browser.json`.

## Limites

- Pas de suivi de consommation de quota par fournisseur ni d'import/export de données depuis cette page.
