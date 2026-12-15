# SEC — métadonnées temporelles des transactions

14 décembre 2026 · tranche livrée après la reprise persistante de priorité.

## Changements effectifs

Migration additive `011_insider_filing_metadata` : trois colonnes nullable sur
`insider_transactions`, sans backfill depuis les anciennes dates :

| Champ | Signification | Origine |
|---|---|---|
| `transaction_date` (existant) | Jour déclaré de la transaction | XML ownership |
| `filing_date` (existant) | Jour de dépôt déclaré | submissions JSON |
| `form_type` | `4` ou `4/A`, sinon null | submissions JSON |
| `accepted_at` | Acceptation fournie, normalisée UTC | `acceptanceDateTime` de submissions |
| `retrieved_at` | Heure locale de récupération du XML, en UTC | Horloge du collecteur |
| `created_at` (existant) | Insertion SQLite | Base locale |

`accepted_at` n’est **pas** une preuve de disponibilité publique instantanée. Ces
champs ne rendent pas un backtest point-in-time valide. `retrieved_at` est l’heure
de fin de récupération retenue par l’adaptateur avant extraction, pas la date de
publication SEC et pas une horloge indépendante certifiée.

`src/ingestion/secMetadata.js` valide les dates civiles et exige un fuseau explicite
pour tout horodatage présent. Aucun fuseau implicite de la machine n’est appliqué.
Une colonne optionnelle absente donne null ; si présente, sa longueur doit être
alignée avec les autres colonnes SEC. Une valeur malformée fait échouer la lecture
des métadonnées du titre, sans être transformée en absence d’activité.

`insider.js` transmet les métadonnées à chaque ligne extraite. `connectors.js`
les conserve avec des requêtes liées. Une ligne déjà stockée peut être enrichie
uniquement dans ses champs de métadonnées encore null : jamais ses montants,
son code de transaction ou ses métadonnées déjà connues. Un enrichissement compte
comme une ligne modifiée dans le compteur existant ; une répétition identique
compte zéro. La première récupération connue est donc préservée.

Les réponses API existantes, ainsi que les lectures MCP des lignes complètes,
peuvent exposer ces nouveaux champs. OpenAPI décrit les champs et leur caractère
nullable ; aucune route, permission, tâche scheduler ou interface supplémentaire.

## Vérification réellement exécutée

- `tests/45-sec-metadata.test.js` : quatre tests couvrant les fuseaux et dates
  invalides, l’alignement des colonnes, les champs absents, la propagation via
  l’adaptateur réel avec réseau simulé, et la migration up/down sans perte de lignes.
- Suite 38 enrichie : insertion/enrichissement/relecture idempotents, conservation
  des montants et de la première acceptation, assertions sur les champs HTTP.
- Scénarios de rollback des suites 01, 21 et 44 adaptés à la nouvelle migration,
  en conservant leurs cibles historiques.
- `npm run verify:all` : **360 tests réussis / 0 échec**, syntaxe 174 fichiers JS,
  lint, contrats, build et smoke HTTP réussis. Fixtures synthétiques uniquement.
- Aucun test live SEC ni nouveau contrôle navigateur revendiqué.

## Exploitation et limites

La migration sera exécutée au prochain démarrage du nouveau code sur la base
ciblée. Sauvegarder avant mise à jour selon le runbook. Pas de nouvelle clé ou
permission ; aucune migration n’a été exécutée ici sur une base utilisateur active.

Les anciennes lignes restent null jusqu’à une nouvelle récupération qui les
rencontre. La collecte reste limitée aux cinq dépôts récents du parcours existant.
Aucune reconstitution automatique d’historique, archive XML, journal de corrections
ou relation entre `4/A` et dépôt initial n’est ajoutée. Si une métadonnée déjà
connue change à la source, elle n’est pas écrasée : une politique de réconciliation
et un journal de versions restent nécessaires.

**Pas de registre indépendant des dépôts dans cette tranche.** Un formulaire sans
ligne de transaction exploitable n’obtient pas de ligne dans cette table. Il faut
encore une table par accession avec états de récupération et de parsing, conservation
des erreurs, et gestion des corrections avant de revendiquer une couverture complète.
Le curseur 010 reste seulement une priorité de parcours.

## Recherche préalable

Documentation officielle consultée avant implémentation :
https://www.sec.gov/search-filings/edgar-application-programming-interfaces

Elle décrit le JSON submissions compact et sa fenêtre de dépôts récents. Cette
consultation documentaire ne valide ni un contact SEC opérationnel, ni la collecte
live de l’application. Les cas de dates de tests sont des fixtures, pas des dépôts réels.


## Registre SEC — 2026-12-14

Le registre indépendant laissé ouvert dans cette tranche a depuis été ajouté par 012 : voir docs/SEC-OBSERVATIONS.md. Il conserve des observations par passage et non une garantie de couverture ni un journal durable avant requête. Les métadonnées des transactions de 011 restent inchangées. Dernière vérification globale : 367 tests verts.
