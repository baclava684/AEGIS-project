# SEC — registre indépendant des observations de dépôt

Livraison du 14 décembre 2026. Complète les migrations 010 (priorité de parcours)
et 011 (métadonnées des transactions), sans en modifier la signification.

## Ce qui est effectivement livré

La migration additive `012_sec_filing_observations` ajoute un historique par passage,
accession et CIK, indépendant du nombre de transactions extraites. Le registre
conserve les métadonnées de dépôt, le type 4/4A, les dates connues, la provenance
XML si récupérée, l’état terminal du passage et un code d’erreur non sensible.

| État | Signification exacte | Nombre de lignes |
|---|---|---|
| `discovered` | Métadonnées reçues, traitement non tenté avant interruption | null |
| `fetch_failed` | Index ou XML non récupéré | null |
| `parse_failed` | XML récupéré, extraction rejetée | null |
| `no_usable_rows` | Extraction terminée sans ligne exploitable | 0 |
| `parsed` | Extraction ayant produit des lignes | nombre de lignes extraites |

`no_usable_rows` ne signifie **pas** « aucune activité financière » : il peut
s’agir d’un formulaire sans transaction, d’une identité manquante ou d’une limite
du parseur. Ce résultat reste dégradé dans le flux existant.

Le nombre de lignes représente l’extraction du passage, pas le nombre de nouvelles
transactions insérées : un dépôt relu peut produire des lignes déjà stockées.
Les co-déclarants restent comptés comme dans le parseur actuel, sans consolidation.

## Chemins et flux

- `migrations/012_sec_filing_observations.{up,down}.sql` : table, contraintes et index.
- `src/ingestion/insider.js` : identifiant UUID par passage, création des observations
  dès réception de la liste de dépôts, états de récupération/extraction explicites.
- `src/ingestion/secObservations.js` : validation, provenance SEC liée au CIK et à
  l’accession, timestamps zonés, paramètres SQL et insertion sans réécriture.
- `src/ingestion/connectors.js` : transporte les observations sur succès partiel
  **et échec total**, puis persiste transactions et observations sous SAVEPOINT.
- `src/scheduler/scheduler.js` : transmet les observations au stockage et indique
  leur nombre dans les détails du job `ingest_insider` existant.

La clé `(attempt_id, accession_number, cik)` rend la répétition d’un même résultat
idempotente. Une nouvelle collecte obtient un nouvel identifiant et ajoute des
observations : les anciennes ne sont pas mises à jour ou masquées. Les transactions
financières restent dédupliquées par leur identité existante.

L’historique est append-only dans ce chemin applicatif, pas inviolable : aucun
mécanisme cryptographique ou protection contre un administrateur SQLite n’est revendiqué.

## Cohérence et erreurs

Le SAVEPOINT protège ensemble les insertions/enrichissements financiers et les
observations. Une observation invalide ou une panne d’écriture financière annule
l’ensemble du lot. L’appel reste compatible avec une transaction SQLite englobante.
La méthode interne d’écriture des transactions est privée pour éviter un usage
accidentel qui contournerait ce chemin atomique.

Une interruption de budget transmet les observations obtenues : le dépôt interrompu
est en échec, les dépôts déjà découverts mais non tentés restent `discovered`.
Même un échec total de source peut donc laisser un historique **après persistance
par le job**, sans être présenté comme une collecte réussie.

Une annulation externe explicite rejette l’adaptateur sans publier les transactions
ou les observations accumulées. Les messages bruts de transport ne sont pas stockés :
uniquement `SEC_FETCH_FAILED`, `SEC_PARSE_FAILED` ou `SEC_BUDGET_EXHAUSTED`.
Le contact SEC et les corps de réponse ne sont pas conservés dans ce registre.

## Exploitation locale

La migration s’applique au prochain démarrage du nouveau code, comme les autres.
Sauvegarder la base auparavant. Pas de nouvelle clé, permission, dépendance, route
HTTP, outil MCP ou interface. Aucune migration sur une base utilisateur active
n’a été effectuée pour ces tests.

Pour examiner un dépôt en lecture seule sur une copie locale :

```sql
SELECT attempt_id, accession_number, cik, form_type, filing_date, accepted_at,
       observed_at, retrieved_at, status, error_code, row_count
FROM sec_filing_observations
WHERE accession_number = :accession_number
ORDER BY observed_at, attempt_id;
```

`observed_at` est l’heure locale de découverte, pas une publication SEC. L’heure
d’acceptation n’atteste toujours pas une disponibilité publique instantanée.

## Vérification exécutée

`tests/46-sec-observations.test.js` contient sept tests :

1. parcours mixte avec transaction, zéro ligne exploitable, erreur de transport et
   rejet XML ; relecture du même lot idempotente et nouvelle tentative historisée ;
2. échec total propagé à travers le véritable handler du job, avec observations
   conservées et résultat dégradé ;
3. rollback conjoint, erreur financière et transaction appelante ;
4. budget interrompu avec dépôts découverts non tentés ;
5. annulation externe sans publication ;
6. validation de provenance/états et migration down/up préservant les transactions ;
7. fermeture puis réouverture d’une base SQLite sur disque, contenu conservé.

Les suites de rollback 01, 21, 44 et 45 conservent leurs cibles historiques avec
un niveau supplémentaire. `npm run verify:all` final : **367 tests, 23 suites,
0 échec**, syntaxe 176 fichiers JS, lint, contrats, build et smoke HTTP réussis.
`git diff --check` et contrats documentaires contrôlés après rédaction.
Aucune collecte live SEC ni nouvelle vérification navigateur revendiquée.

## Limites et prochaine étape

- Les observations sont accumulées en mémoire puis persistées par le job : un arrêt
  brutal avant ce stockage peut les perdre. Ce n’est pas un journal durable écrit
  avant chaque requête réseau ni une file de reprise transactionnelle.
- Le curseur de priorité 010 est écrit séparément. Il ne promet jamais que les
  observations ou transactions correspondantes sont déjà sauvegardées.
- La collecte reste limitée aux cinq dépôts récents par titre ; aucune pagination
  historique, conservation XML brute ou garantie de couverture.
- Une erreur avant réception de la liste submissions n’identifie aucun dépôt à
  enregistrer. L’état dégradé de la source reste le diagnostic de ce cas.
- Aucun dépôt n’est sauté au motif qu’il figure dans le registre.
- Historiser les passages ne rapproche pas les amendements de leurs originaux et
  ne consolide pas les co-déclarants. Aucune correction financière automatique.
- La table croît à chaque passage. Aucun effacement automatique n’est ajouté sans
  politique de rétention validée ; prévoir capacité disque et sauvegardes.
- Un lot renvoyé par un adaptateur appelé directement n’est pas sauvegardé tant
  que son appelant ne passe pas par `persistInsider(items, { observations })`.

Recherche de conception : revue des chemins adapter → circuit breaker → service
→ scheduler et des migrations/contraintes SQLite ; documentation de référence
SEC submissions et SQLite UPSERT déjà consultée pour les tranches précédentes :
https://www.sec.gov/search-filings/edgar-application-programming-interfaces
et https://www.sqlite.org/lang_upsert.html.


## Diagnostic SEC — 2026-12-14

Le registre peut désormais être consulté par API admin sans ouvrir SQLite : GET /api/v1/admin/insider/observations. Lecture bornée par fenêtres, filtres et compteurs locaux ; détails dans docs/SEC-DIAGNOSTICS.md. Ce complément ne résout pas la perte possible avant persistance d’un lot ou la rétention. Dernière chaîne complète : 371 tests verts.


## Mise à jour — file durable 013

Le travail connu est désormais sauvegardé avant récupération archives/XML et repris après crash (SIGKILL testé). Les observations restent publiées avec les transactions au stockage du lot. Le panneau présente toujours les observations, pas la file pending/needs_review. Voir `docs/SEC-DURABLE-QUEUE.md` pour la garantie exacte et les limites.
