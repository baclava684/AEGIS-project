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
- Données : cours locaux éligibles uniquement (démonstration et non vérifiés exclus) ; séances clôturées
  seulement ; observation de plus de 4 jours ignorée (données retardées) ; historique insuffisant compté,
  jamais complété ; règles des clés révoquées ignorées.
- Anti-doublon : (règle, titre, date d'observation) unique ; réévaluer est idempotent.
- Chaque déclenchement conserve les deux observations comparées, leur source, l'attestation de clôture,
  l'écart en jours, les paramètres et la mention explicite qu'aucune cause n'est attribuée.
- Isolation : règles et déclenchements appartiennent à la clé API qui les crée ; une autre clé obtient 404.
- Job `evaluate_alerts` (toutes les 5 min, 09:05–18:00 en semaine) et évaluation manuelle limitée à 6/min.
- API `/api/v1/alerts/*` (7 routes, `openapi.yaml`), page `/alertes` (groupe « Signaux »), FR/EN.

## Extension : déclarations d'initiés (migration 018)

- `insider_filing` : nouvelle déclaration SEC Form 4 déposée dans les `window_days` derniers jours (1–30),
  filtrable par codes (P achat, S vente, A attribution, M exercice, F retenue fiscale, G don) ; un
  déclenchement par date de dépôt, regroupant les déclarations du jour (dédupliquées par accession).
- `insider_cluster` : au moins `min_owners` déclarants distincts (2–20) dans `window_days` (1–90) ; nouveau
  déclenchement seulement quand un dépôt plus récent prolonge le regroupement.
- Chaque déclenchement expose déclarants et fonctions, codes, dates d'opération et de dépôt (distinctes),
  dépôt amendé 4/A, liens Form 4 (hôte `www.sec.gov` uniquement), et la mention qu'aucune opération n'est
  qualifiée de positive, négative ou suspecte. Sources de démonstration exclues.
- Migration 018 : reconstruction ordonnée (sauvegarde des déclenchements, table enfant retirée avant la
  parente) pour élargir le `CHECK` sans suppression en cascade ; rollback retirant seulement les règles
  d'initiés. Testé (suite 61, test 7).

## Extension : élus, délais de déclaration, dividendes (migration 019)

- `political_transaction` : transactions d'élus publiées dans la fenêtre (version courante seulement) ;
  fourchette déclarée affichée telle quelle (jamais de montant exact), dates d'opération, de dépôt et de
  publication distinctes, délai de déclaration, statut de vérification, lien vers le document officiel.
- `disclosure_delay` : délai opération → dépôt supérieur à un seuil (initiés, élus ou les deux), dédoublonné
  par dépôt ; « un délai long n'est pas, en soi, une irrégularité ».
- `dividend_event` : ex-date connue dans l'horizon choisi ; annulés et événements non encore connus à la
  date d'évaluation exclus.
- Badge de navigation : « Alertes (N) » avec libellé accessible, rafraîchi à chaque rendu de la page.
- Migration 019 : même reconstruction ordonnée que 018 ; le test 018 ne dépend plus des migrations suivantes.

## Dividendes : consolidation par ex-date et concordance des sources (15/12/2026)

**Défaut corrigé.** La clé d'unicité des événements est (règle, ticker, date). Quand deux lignes partageaient
une ex-date — deux sources, ou un versement ordinaire et un exceptionnel d'une même source — seule la première
déclenchait ; les suivantes étaient comptées comme doublons et disparaissaient. Désormais, les lignes d'une
ex-date sont consolidées avec la règle de l'onglet Dividendes (`consolidatePayments`) : versements d'une même
source additionnés, sources comparées entre elles.

- `details.concordance` : `single_source`, `concordant` (≥ 2 sources distinctes, même montant au millionième et
  même devise) ou `divergent`. En cas de divergence, `details.amount` est `null` et `details.sources` liste le
  montant de chaque source : aucun montant n'est choisi à la place de l'utilisateur.
- Paramètre `sources` : `any` (défaut, comportement des règles existantes), `concordant`, `divergent`.
- `measured_value` vaut désormais le nombre de jours avant l'ex-date (comparé à `threshold` = horizon). Le
  montant est dans `details.amount`. Les événements enregistrés avant ce changement gardent leur ancienne
  valeur (le montant) ; l'interface lit le montant dans les détails pour les deux.
- « Distinctes » ne veut pas dire « indépendantes » : deux fournisseurs peuvent reprendre la même origine.
  L'interface le précise.
- Test : `tests/61-alerts.test.js` (« une ex-date à plusieurs lignes ») — trois ex-dates (concordante,
  divergente, deux versements d'une source), zéro faux doublon, filtres `concordant`/`divergent`.

## Revue indépendante

Aucune fuite entre propriétaires ni injection. Défauts vérifiés, corrigés et testés (suite 61, test 5) :

1. **Déclenchement figé sur un cours intrajournalier** : la ligne du jour est réécrite pendant la séance,
   et l'anti-doublon empêchait toute correction → seule une séance clôturée est évaluée (ligne du jour
   ignorée tant que sa clôture n'est pas attestée, compteur `session_not_closed`).
2. **Règles de clés révoquées évaluées sans fin** → seules les règles de clés actives sont évaluées ;
   « local-demo » seulement en démonstration explicite (`REQUIRE_AUTH_FOR_WRITES=false`).
3. **Arrondi flottant** : 100 → 101,1 n'atteignait pas un seuil de 1,1 % → tolérance de 1e-9.
4. **Franchissement asymétrique au niveau exact** → changement d'état : au-dessus = de < niveau à ≥ niveau ;
   en dessous = de ≥ niveau à < niveau.
5. **Audit et quota** : marquage lu et évaluation manuelle désormais audités ; l'évaluation a son propre quota
   (6/min) au lieu de partager celui des autres écritures.
6. Interface : seuil de volume affiché « × k », troncature de l'historique signalée.

Non corrigé (documenté) : en démonstration, tous les visiteurs anonymes partagent le propriétaire
« local-demo » ; un volume historique stocké à 0 au lieu de null abaisse la moyenne ; une correction
ultérieure d'un cours antérieur ne réécrit pas un déclenchement déjà enregistré.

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
- Pas de notification hors application (courriel, push). Le badge de navigation est livré (migration 019).
- Concordance limitée aux dividendes : les dépôts d'initiés et d'élus n'ont qu'une source officielle chacun
  dans le dépôt (SEC, House Clerk/Sénat), il n'y a donc rien à rapprocher automatiquement.
- Pas de rapprochement automatique avec des actualités (corrélation ≠ causalité).

## Moniteurs : sortie de bande, publications AMF, santé des jobs (migration 032, 21/12/2026)

- `forecast_band_exit` : la clôture **sort** de la bande P10–P90 de la dernière prévision ouverte et non échue du
  titre (filtres `side` et `horizon`). Changement d'état comme `price_cross` : un déclenchement par sortie, pas un
  par séance hors bande. Si la prévision a été émise après la séance précédente, celle-ci compte comme « dans la
  bande » (la bande est construite autour du cours de référence). `threshold` = borne franchie, `details.forecast`
  = identifiant, horizon, émission, échéance, P10/P50/P90. Rappel affiché : une prévision est jugée à l'échéance ;
  une sortie temporaire ne l'invalide pas.
- `regulatory_publication` : publications réglementaires AMF (`regulatory_publications`, Licence Ouverte) du titre
  dans la fenêtre, regroupées par date de publication, filtrables par code de catégorie AMF ; lien vers le document
  officiel. Sa présence ne dit rien de son contenu.
- `job_health` (scope `admin:jobs`, sans ticker) : le planificateur appelle `recordJobHealthEvents` à chaque
  exécution en échec (ou dégradée si `include_degraded`) ; un déclenchement par (règle, job, jour) ; message
  d'erreur déjà masqué par le planificateur puis assaini (URL et jetons). Ignoré par l'évaluation de marché.
- **Défaut corrigé** : les alertes de cours (`price_change_pct`, `volume_ratio`, `price_cross`) et d'initiés
  étaient enregistrées sans rejoindre `new_events` ; elles n'atteignaient donc jamais les webhooks. Toutes les
  insertions passent désormais par la même fonction.
- Migration 032 : reconstruction ordonnée identique à 018/019 ; rollback retirant seulement les trois nouveaux types
  (suite 109).
