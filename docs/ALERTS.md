# Alertes de marché

Date : 15 décembre 2026 · migration `017_market_alerts` · cahier des charges §5.5.

## Avant / après

**Avant** : `/movers` classait les variations locales, sans règle personnelle, sans notification ni
historique d'alertes.

**Après** :

- `src/engine/alerts.js` : trois types de règles —
  - `price_change_pct` : variation ≥ seuil (hausse, baisse ou les deux) entre les deux dernières
    observations éligibles ;
  - `volume_ratio` : volume ≥ k × moyenne des `lookback` observations précédentes (5 à 60) ;
  - `price_cross` : clôture qui franchit un niveau (au-dessus/en dessous), symbole obligatoire.
- Périmètre : un symbole ou la watchlist au moment de l'évaluation.
- Données : cours locaux éligibles uniquement (démonstration et non vérifiés exclus) ; observation de plus
  de 4 jours ignorée (données retardées) ; historique insuffisant compté, jamais complété.
- Anti-doublon : (règle, titre, date d'observation) unique ; réévaluer est idempotent.
- Chaque déclenchement conserve les deux observations comparées, leur source, l'attestation de clôture,
  l'écart en jours, les paramètres et la mention explicite qu'aucune cause n'est attribuée.
- Isolation : règles et déclenchements appartiennent à la clé API qui les crée ; une autre clé obtient 404.
- Job `evaluate_alerts` (toutes les 5 min, 09:05–18:00 en semaine) et évaluation manuelle limitée à 6/min.
- API `/api/v1/alerts/*` (7 routes, `openapi.yaml`), page `/alertes` (groupe « Signaux »), FR/EN.

## Vérification

- `node --test tests/61-alerts.test.js` : validation stricte (12 entrées invalides), déclenchements exacts
  (+10 %, −6 %, volume × 5, franchissement), démonstration exclue, anti-doublon, données anciennes,
  historique insuffisant, isolation lecture/écriture/lecture marquée, cascade de suppression, limite de 50
  règles ; API 401/403/404, propriété par clé, CSRF de session, audit, page servie.
- Tests 11 et 13 : 18 jobs, fenêtre du nouveau job (samedi → lundi 09:05).
- `tests/browser/alerts.cjs` sur instance isolée (cours `fixture:browser-check`, non réels) : invitation à se
  connecter sans session, champs selon le type, création, évaluation (AIR.PA +6 % et MC.PA −6 %
  déclenchent, ASML.AS +1 % non), réévaluation sans doublon, lecture, suppression non confirmée sans
  écriture ; axe WCAG 2.2 AA, 1440/390 px, thèmes clair et sombre — `docs/verification/alerts-browser.json`.

## Limites

- Univers local seulement : aucune alerte sur des titres non suivis ou sans cours éligibles.
- Pas de notification hors application (courriel, push) ; badge de navigation non livré.
- Pas d'alertes sur dépôts d'initiés, politiques ou dividendes : extension prévue sur le même modèle.
- Pas de rapprochement automatique avec des actualités (corrélation ≠ causalité).
