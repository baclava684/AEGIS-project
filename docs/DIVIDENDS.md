# Onglet Dividendes

Date : 15 décembre 2026 · cahier des charges §5.4 · aucune migration.

## Avant / après

**Avant** : les dividendes n'apparaissaient que dans `/calendrier`, mélangés aux résultats et à la
macro, via `GET /api/v1/calendar` qui renvoyait toutes les lignes, données de démonstration comprises,
avec un `yield_pct` stocké dont l'origine et la date de cours n'étaient pas exposées.

**Après** :

- `src/engine/dividends.js` : calendrier filtrable et rendement glissant **recalculé** :
  - événements éligibles uniquement (démonstration/non vérifié exclus et comptés) ;
  - `timing` relatif à la date de référence ; un événement sans ex-date reste « non daté » ;
  - date d'enregistrement (record date) non stockée → toujours `null` / « Donnée manquante » ;
  - rendement 12 mois = Σ versements dont l'ex-date ∈ ]as_of − 365 j ; as_of] ÷ dernier cours
    éligible ≤ as_of (au plus 10 jours d'ancienneté), avec le calcul complet dans la réponse ;
  - même ex-date chez deux sources : montant identique ⇒ fusion (signalée) ; montants ou devises
    différents ⇒ divergence affichée avec les deux valeurs, rendement `null` ;
  - devise du versement ≠ devise de cotation ⇒ `null` (aucune conversion silencieuse) ;
  - rendement ≥ 8 % signalé « à vérifier » (cours en baisse, exceptionnel, non soutenable) ;
  - fréquence **observée** sur 24 mois (mensuelle/trimestrielle/semestrielle/annuelle/irrégulière) ;
  - soutenabilité (taux de distribution, couvertures) : non calculée, explicitement `null`.
- API publique en lecture : `GET /api/v1/dividends`, `GET /api/v1/dividends/yields` (paramètres stricts,
  inconnus/répétés refusés, date future refusée) — voir `openapi.yaml`.
- Page `/dividendes` (groupe « Signaux ») : filtres, onglets accessibles Calendrier / Rendements
  (flèches, Début/Fin), avertissement permanent « un rendement élevé n'est pas un meilleur investissement ».
- Correctif d'accessibilité transversal découvert ici : l'accent du thème clair (`#87682B`) n'atteignait
  que 4,45:1 sur ses propres puces (3,84:1 sur `bg-elev-2`) ; passé à `#735720` (≥ 4,88:1) dans le
  terminal et `meridien.html`, paires composites ajoutées à `check:contracts` (15 paires).
- Règle CSS globale `[hidden]{display:none !important}` : un style en ligne ne peut plus réafficher un
  élément masqué (cause d'un bug réel trouvé au lot Rôles).

## Revue quantitative indépendante

Le calcul nominal (une ex-date, un versement, statuts propres) a été jugé correct. Défauts vérifiés
puis corrigés et couverts par des tests (suite 58, 5 tests) :

1. Ordinaire + exceptionnel le même jour chez une même source : marqué à tort « divergent » (montants
   différents) ou fusionné à tort (montants égaux, rendement divisé par deux) → somme par source,
   puis comparaison des totaux entre sources.
2. Lignes annulées ou estimées additionnées → exclues, listées dans `excluded_status_rows`.
3. Payeur annuel dont l'ex-date avance d'un jour : deux dividendes dans la fenêtre (rendement doublé)
   → drapeau `window_may_double_count_check_dates` (écart ≥ 330 j ou dépassement de la fréquence).
4. Calendrier à une date passée montrant des annonces postérieures → un événement futur ou non daté
   n'est listé que s'il était connu (annonce, sinon stockage) à la date de référence ; `known_at` exposé.
5. Fréquence affirmée sur moins de 24 mois d'historique → `insufficient_history` ; versements
   hebdomadaires plus étiquetés « mensuels ».
6. Drapeau de doublon calculé sur 24 mois → limité à la fenêtre de 12 mois.
7. Troncature non signalée → nombre affiché/total visible dans les deux onglets.
8. Libellés : « détachés » au lieu de « versés » ; puce « estimation » réservée au statut estimé ;
   pas de puce « à venir » sur un événement annulé ; rendement non mis en gras.
9. Filtre devise de sens différent selon l'onglet → devise de cotation partout.
10. Risque signalé côté ingestion : Yahoo `GBp`/`GBX`/`ZAc`/`ILA` mis en majuscules devenaient
    `GBP`/`ZAR`/`ILS` (montants 100× trop grands) → versements ignorés, test ajouté (suite 09).
11. Cours de référence non attesté signalé (`reference_price_not_attested`).

Non corrigé (documenté) : fuseau UTC des ex-dates Yahoo (décalage possible d'un jour sur certaines
places), absence de détection des divisions d'actions dans la fenêtre, classement par rendement
conservé (demandé par le cahier des charges) mais sans mise en valeur et sous avertissement.

## Vérification

- `node --test tests/58-dividends.test.js` : consolidation, fréquence, calendrier (exclusion seed, non
  daté, record date, filtres, pagination, 9 entrées invalides), rendement (5 % exact, cours futur
  ignoré, doublon fusionné, divergence conservée, devise, cours ancien, rendement élevé, rendement
  stocké jamais réutilisé), API (validation stricte, seed exclu), page servie.
- `tests/12-spa-pages.test.js` : rendu `/dividendes` sur base de démonstration (aucun dividende fictif
  présenté comme réel, onglets présents).
- `tests/browser/dividends.cjs` sur instance isolée peuplée de fixtures `fixture:browser-check`
  (non réelles) : lien de navigation `aria-current`, calendrier, record date manquante, onglets au
  clavier, divergence, devise, rendement élevé ; axe WCAG 2.2 AA sur les deux onglets, 1440/390 px,
  thèmes clair/sombre — `docs/verification/dividends-browser.json`.

## Limites

- Aucune donnée réelle : la qualité dépend des sources configurées (flux sous licence, Yahoo, FMP).
  Les montants Yahoo sont ceux du fournisseur (éventuellement ajustés des divisions) et son
  `fiscal_year` est l'année de l'ex-date, pas un exercice comptable.
- Pas de rendement prévisionnel (forward) ni indiqué : seulement historique (trailing). **Décision
  (REJETÉ en l'état, 15/12/2026)** : un rendement indiqué = prochain dividende annoncé × fréquence. Il
  exige (1) un versement futur connu à la date de référence — Yahoo ne publie que l'historique, et les
  événements futurs du jeu de démonstration sont exclus par la politique de sources ; (2) de savoir si ce
  versement est ordinaire ou exceptionnel — le schéma n'a qu'un libellé libre (`label`), sans marqueur
  fiable. L'annualiser par devinette du libellé reviendrait à fabriquer un chiffre. Condition de reprise :
  une source qui publie les annonces futures avec un type de distribution structuré (ordinaire /
  exceptionnel), puis une colonne dédiée via migration.
- Soutenabilité partielle : taux de distribution = dividendes détachés sur 12 mois ÷ BPA des 4 derniers trimestres
  consécutifs publiés au plus tard à la date de référence (sources éligibles). BPA négatif ou nul → aucun ratio ;
  distribution supérieure au bénéfice signalée. La devise du BPA n'est pas stockée : supposée égale à la devise de
  cotation (hypothèse affichée). Couverture par flux de trésorerie libre et endettement : non calculés (nombre
  d'actions indisponible).
- Vue mensuelle livrée (onglet « Mois », 15/12/2026) : grille lundi–dimanche sur grand écran, agenda des seuls jours
  avec événements en dessous de 980 px, navigation mois précédent/suivant (focus conservé), filtres partagés ;
  une société par jour, sources listées, « N sources concordantes » ou « Sources divergentes ». Seules les ex-dates
  stockées sont placées (aucune extrapolation de fréquence). Contrôle : `tests/browser/dividends-month.cjs` 4/4.
- Filtre « Watchlist seulement » (`watchlist=1` sur `/api/v1/dividends` et `/yields`, onglets Calendrier, Mois et
  Rendements) ; il réutilise la watchlist des sociétés, pas une liste propre aux dividendes. Outils MCP en lecture : `list_dividend_events`,
  `get_dividend_yields` (voir `MCP.md`).
- Le cours est supposé coté dans la devise de la société (`companies.currency`), faute de colonne
  devise sur `quotes_daily`.
