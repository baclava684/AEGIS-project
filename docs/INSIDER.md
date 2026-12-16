# Déclarations d’initiés — tranche V8 / 5.1

## Périmètre livré

- Migration `008_insider_transactions` automatiquement appliquée au démarrage.
- Collecte gratuite SEC EDGAR pour les titres suivis reconnus dans `company_tickers.json`.
- Extraction des lignes Form 4 et 4/A récentes : quantités, prix déclarés,
  propriétaire, rôle, instrument, nature directe/indirecte, lien vers le dépôt.
- Page `/insider`, navigation supérieure regroupée en panneaux de divulgation
  (boutons natifs, Tab/Entrée/Espace, Échap, fermeture à la sortie du focus).
- API publique en lecture et outil MCP `list_insider_transactions` sous `read:data`.
- Aucun jeu financier fictif ajouté pour cette page.

## Configuration et automatisation

Activer la collecte live selon `.env.example` (`ENABLE_LIVE_FETCH=true`) et
renseigner `SEC_CONTACT_EMAIL` avec une adresse de contact réelle. Aucun abonnement
ni clé payante. Sans cette adresse, les requêtes EDGAR sont refusées localement ;
l’échec est remonté par le circuit breaker. Le mode local relit uniquement SQLite.

Le job `ingest_insider` se déclenche à 06:30 dans le fuseau configuré du scheduler
(par défaut Europe/Paris), avec les mécanismes existants de verrouillage et reprise.
Le connecteur espace les départs des requêtes EDGAR de 150 ms dans ce processus.
Cela ne coordonne pas plusieurs instances ; le produit cible une instance locale.
Le réseau SEC n’est pas accessible depuis l’environnement d’exécution de cette
session : tests sur réponses simulées et transport natif vers serveur local,
pas de certification live SEC.

## Contrat des données

- `transaction_date` = date déclarée de l’opération ; `filing_date` = date du dépôt ;
  `created_at` = première insertion locale UTC. Ne pas confondre ces événements.
- Aucun prix inconnu remplacé par zéro. `total_value` est un calcul quantité × prix
  déclaré, pas une estimation de prix de marché. La devise n’est pas attestée par le connecteur et l’interface n’attribue aucune
  devise aux montants. Aucune conversion automatique.
- Identité : accession + CIK du déclarant + type/index de ligne XML. Deux lignes
  identiques dans un même dépôt restent distinctes ; une valeur NULL n’altère pas
  l’idempotence. Un dépôt avec plusieurs déclarants produit une ligne par déclarant.
  Ces lignes ne doivent pas être additionnées comme des opérations indépendantes.
- `is_10b5_plan` est nullable : `aff10b5One` absent = inconnu. Le filtre
  `exclude_10b5=true` garde seulement les lignes explicitement marquées `0`.
- Les dérivés sont distingués des non-dérivés. Aucun agrégat achat/vente ni score
  prédictif n’est calculé ; mélanger options, actions et co-déclarants serait trompeur.

## API

`GET /api/v1/insider` → `{data, meta:{total,limit,offset}}`.
Filtres : `ticker` (normalisé en majuscules), `owner_cik`, `transaction_code`,
`from_date`, `to_date`, `min_value`, `exclude_10b5`, `limit` (1–200), `offset` (≥0).
Dates civiles et pagination invalides : 400. Le total compte les lignes déclarées,
pas un nombre d’opérations économiques distinctes.

`GET /api/v1/insider/ticker/:ticker` → `{data,ticker}` et
`GET /api/v1/insider/owner/:cik` → `{data,owner_cik}` ; `limit` maximal 200.
L’interface pagine par 50 lignes et l’API expose également offset/limit.
La route `/insider/:ticker` ouvre directement la vue filtrée.

## Limites explicites

- Cinq dépôts récents maximum par titre et par passage ; pas de rattrapage historique.
- 4/A stockés séparément : pas encore de rapprochement annulation/remplacement.
- Extraction XML volontairement limitée aux balises SEC usuelles sans namespace ;
  rejet des DTD et entités externes, pas un parseur XML généraliste.
- Pas d’interprétation des footnotes, prix en fourchette ou devises atypiques.
- Pas de conservation du XML brut ni de preuve cryptographique du dépôt.
- `filing_date` n’est pas l’heure précise de publication/acceptation EDGAR ; cette
  heure n’est pas encore conservée. `created_at` n’est pas rafraîchi à chaque relecture.
- Un budget global annulable borne maintenant chaque collecte (120 s par défaut,
  plafond 150 s sous le timeout scheduler de 180 s). Les lignes déjà acquises restent
  disponibles ; les titres non traités sont signalés. La rotation évite
  de toujours abandonner les mêmes derniers titres ; sa priorité est désormais
  persistée dans SQLite (migration 010). Ce n’est pas une preuve de complétude.
- Les erreurs partielles sont remontées dans `sourcesIncomplete` ; une absence
  de résultats ne signifie jamais absence d’activité d’initiés sur le marché entier.
- Pas de couverture AMF/FR/UE ou d’alertes insider. Politique et croisements
  descriptifs ajoutés dans les modules documentés séparément.
- Tests DOM simulés, audit Chromium/axe exécuté pour les nouvelles pages (voir
  `docs/V8-VERIFICATION.md`), sans test humain lecteur d’écran.


## Renforcement du transport SEC — 2026-12-14

`src/ingestion/secClient.js` isole contact et cache de chaque client, tout en
partageant le quota de départs réseau entre clients du même processus. Le cache
CIK expire après 24 h ; un catalogue malformé ou vide n’est jamais mémorisé.
Les réponses sont lues par morceaux, avec arrêt à 5 000 000 octets et annulation
du lecteur ; le timeout inclut l’attente du quota, la connexion et le corps.
Le client refuse les origines autres que HTTPS www.sec.gov/data.sec.gov.

`INSIDER_FETCH_BUDGET_MS=120000` contrôle la durée totale d’une collecte (maximum
150000). Une expiration partielle retourne les lignes déjà acquises et indique
`reason=budget_exhausted` dans `sourcesIncomplete` transmis au job. Sans résultat,
la collecte échoue au lieu de prétendre à une absence d’activité. Une annulation
externe explicite rejette tout le résultat de cette exécution.

L’index XML est limité à dix candidats et le document primaire est prioritaire.
Un schéma de soumissions incohérent est une erreur visible, pas une liste vide.
Détails et tests : `docs/SEC-RESILIENCE.md` et `tests/43-sec-resilience.test.js`.

Reprise après redémarrage : `docs/SEC-CHECKPOINTS.md`, migration additive 010 et tests 44.


## Métadonnées SEC — 2026-12-14

Les lignes disposent maintenant de form_type, accepted_at et retrieved_at (011), null si inconnus. Enrichissement des seuls champs null, sans écraser les montants. accepted_at provient des submissions SEC ; retrieved_at de l’horloge du collecteur après récupération XML. Ni preuve de publication instantanée ni consolidation 4/A. Détails : docs/SEC-METADATA.md.


## Registre SEC — 2026-12-14

Le registre 012 conserve désormais les observations de dépôt indépendamment des lignes de transaction, y compris no_usable_rows et échecs. Le handler du job les persiste atomiquement avec les transactions. Un état no_usable_rows n’est jamais une preuve d’absence d’activité. Aucun dépôt déjà vu n’est sauté. Voir docs/SEC-OBSERVATIONS.md pour sémantique et limites.


## Diagnostic SEC — 2026-12-14

Consultation du registre via GET /api/v1/admin/insider/observations, admin:jobs requis. Les compteurs et filtres portent sur une fenêtre de 5000 observations ; consulter coverage.history_truncated et next_before_id. Ce n’est pas une mesure d’exhaustivité. Documentation : docs/SEC-DIAGNOSTICS.md. Aucun panneau UI ajouté.

## Champs complémentaires du Formulaire 4 (migration 023, 2026-12-16)

Comparaison au niveau du code avec **edgartools** (MIT, commit `76533a3`, `edgar/ownership/table_containers.py` :
`NonDerivativeTable.extract_transactions`, `DerivativeTable.extract_transactions` ; `edgar/ownership/core.py` :
`get_footnotes`). Aucun code copié : les champs du schéma SEC ownership X0508 ont été ajoutés au parseur existant.

| Champ | Élément XML | Pourquoi |
| --- | --- | --- |
| `acquired_disposed` (A/D) | `transactionAcquiredDisposedCode` | Le sens déclaré ; le code de transaction seul ne le donne pas pour les codes M, A, F, G, J… |
| `security_title` | `securityTitle` | Distingue les catégories d'actions (classe A, B…) et les instruments dérivés |
| `transaction_timeliness` (E/L) | `transactionTimeliness` | Déclaration hors délai indiquée par le déclarant lui-même |
| `deemed_execution_date` | `deemedExecutionDate` | Date d'exécution réputée, distincte de la date d'opération |
| `equity_swap_involved` | `equitySwapInvolved` | Opération réalisée via un swap |
| `nature_of_ownership` | `natureOfOwnership` | Pour une détention indirecte : fiducie, conjoint, société… |
| `conversion_or_exercise_price`, `exercise_date`, `expiration_date`, `underlying_security_title`, `underlying_shares` | éléments du tableau des dérivés | Caractéristiques de l'option ou du droit |
| `footnotes_json` | `footnoteId` + `<footnotes>` | Texte des notes et **champs auxquels elles s'appliquent** (ex. prix moyen pondéré d'une fourchette). edgartools rattache les notes à la transaction ; ici chaque note garde aussi la liste des champs qui y renvoient |

Règles : valeur absente ou date non civile → `NULL` (jamais inventée ; une date d'exercice qui n'est qu'une note reste
`NULL` avec sa note). Les notes sont conservées telles que déposées, jamais interprétées : une note qui mentionne un
plan 10b5-1 ne remplit pas `is_10b5_plan`, qui reste la case `aff10b5One` du document. Les lignes déjà stockées restent
`NULL` ; une réingestion du même dépôt complète les champs inconnus sans écraser une valeur connue (un amendement
est un formulaire 4/A distinct). Interface : sens (A/D), titre, détention indirecte, « déclarée hors délai (L) » et
notes dépliables. Tests : `tests/38-insider.test.js` (fixture synthétique conforme au schéma, structure vérifiée sur un
dépôt réel).
