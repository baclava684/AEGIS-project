# SEC — API de diagnostic bornée du registre

Livraison du 14 décembre 2026, après le registre d’observations 012.

## Usage et périmètre

`GET /api/v1/admin/insider/observations` expose une lecture locale du registre.
Authentification obligatoire par clé API ou session, scope **admin:jobs**. Le mode
démonstration ne contourne pas cette protection. Les réponses ont `Cache-Control:
no-store` et sont soumises à la limite administrative partagée existante.

Pas de collecte réseau, écriture financière, nouvelle permission ou
migration supplémentaire. Le diagnostic dispose désormais aussi d’un panneau
dans `/admin` ; voir `docs/SEC-DIAGNOSTICS-UI.md`.

## Paramètres stricts

| Paramètre | Règle |
|---|---|
| `limit` | Entier 1–200, défaut 50 ; dépassement refusé, pas tronqué silencieusement |
| `offset` | Entier 0–5000, défaut 0 ; pagination à l’intérieur de la fenêtre |
| `before_id` | Identifiant de stockage positif, exclusif ; navigation vers une fenêtre plus ancienne |
| `ticker` | Symbole 1–24 caractères, normalisé en majuscules |
| `accession_number` | Format SEC à tirets `0000000000-00-000000` |
| `status` | discovered, fetch_failed, parse_failed, no_usable_rows ou parsed |
| `from_date`, `to_date` | Dates civiles ISO inclusives de **découverte locale UTC**, pas de dépôt |

Paramètres inconnus ou répétés refusés (400), de même que dates impossibles,
intervalle inversé, décimales, notation exponentielle ou pagination excessive.
L’authentification précède la validation : sans accès, même une requête invalide
retourne 401. Un simple lecteur `read:data` reçoit 403.

Exemple relatif, sans identifiant secret :

```text
/api/v1/admin/insider/observations?status=fetch_failed&limit=50
```

## Lecture bornée : contrat essentiel

`src/ingestion/secDiagnostics.js` exécute **une seule lecture** : les 5000 dernières
observations stockées avant `before_id`, plus une ligne de détection. L’ordre est
`rowid DESC`, pas la date de dépôt ou l’heure de découverte. Le curseur utilise
la clé entière SQLite existante : pas de tri temporaire ni de COUNT historique.

Les filtres sont ensuite appliqués à cette fenêtre. Cela borne le nombre de lignes
chargées à 5001, même si l’historique croît ou qu’un filtre ne trouve aucune ligne.
Ce n’est pas une mesure de charge de production, et la taille des valeurs d’une
base modifiée manuellement n’est pas certifiée par cette borne de lignes.

La réponse contient :

- `data` : au plus 200 observations et leur `observation_id` de stockage local ;
- `pagination.total_in_window` et `has_more_in_window` : résultats filtrés **dans
  cette fenêtre**, pas dans tout l’historique ;
- `coverage.scanned` : nombre d’observations examinées avant filtres, au plus 5000 ;
- `coverage.history_truncated` : une partie plus ancienne reste à explorer ;
- `coverage.next_before_id` : curseur pour continuer, même si aucun résultat ne
  correspond aux filtres de la fenêtre courante ;
- `summary` : observations, tentatives et dépôts distincts (couple CIK/accession),
  avec compteurs par état, uniquement sur les résultats filtrés de la fenêtre ;
- `filters` : filtres normalisés ; `warnings` : limites d’interprétation explicites.

`complete_market_coverage` reste **false**, y compris pour une base vide ou une
fenêtre non tronquée. La fin de l’historique local ne signifie pas que la SEC a
été collectée exhaustivement. Un dépôt observé trois fois compte trois observations,
mais un seul dépôt distinct ; `parsed` ne compte pas les nouvelles lignes insérées.

## Parcours de l’historique

1. Lire la première fenêtre et paginer ses résultats avec `offset` si nécessaire.
2. Si `history_truncated` est vrai, reprendre avec `before_id=next_before_id`, les
   mêmes filtres et `offset=0` pour examiner la fenêtre précédente.
3. Continuer jusqu’à `history_truncated=false`.

Une réponse sans résultats filtrés peut encore fournir `next_before_id` : continuer
si l’objectif est d’explorer des observations plus anciennes. Les insertions plus
récentes ne déplacent pas les fenêtres anciennes parcourues par ce curseur exclusif.
En revanche, plusieurs requêtes offset sans borne initiale ne constituent pas une
photographie atomique : une nouvelle insertion peut déplacer la première fenêtre.
Pour un parcours stable face aux insertions, fixer une borne `before_id` dès le
début (identifiant le plus récent reçu + 1, dans la limite des entiers sûrs).

Le curseur est un identifiant interne de navigation, pas un identifiant SEC durable.
Après restauration ou migration destructive, reprendre la lecture depuis le début.
Aucun engagement de snapshot multi-requêtes ou de conservation après suppression
manuelle n’est ajouté.

## Vérifications exécutées

`tests/47-sec-diagnostics.test.js` ajoute quatre tests :

1. base vide, filtres, dates de découverte, pagination et distinction
   observations/tentatives/dépôts distincts ;
2. 5001 observations synthétiques, fenêtre tronquée, navigation exclusive après
   insertion, plan SQLite utilisant la clé entière sans tri temporaire ;
3. refus des paramètres invalides et absence d’effets de bord ;
4. vrai serveur HTTP : 401, 403, accès admin, session, no-store, validation et
   absence de modification du registre ou des transactions, même en démonstration.

Le smoke HTTP vérifie aussi 401 puis 200 avec registre vide. Dernière exécution
`npm run verify:all` : **371 tests, 23 suites, 0 échec**, syntaxe 178 fichiers JS,
lint, contrats, build et smoke réussis. OpenAPI 3.1 validé avec Swagger Parser :
**51 chemins**. `git diff --check` et contrats documentaires contrôlés après rédaction.

Le premier essai HTTP du test a détecté l’absence de clé initiale sur une base
créée avec skipSeed ; la fixture crée désormais explicitement sa clé admin.
Aucune protection du code de production n’a été assouplie pour faire passer ce test.

## Limites et suites

Le diagnostic ne corrige pas les limites de collecte documentées dans
`docs/SEC-OBSERVATIONS.md` : pas de journal avant requête, d’historique SEC complet,
de consolidation des amendements ou de validation live. Aucun contrôle navigateur
supplémentaire n’est revendiqué, car aucune interface n’a changé.

La rétention et la capacité disque doivent encore être définies. La lecture bornée
évite les agrégations historiques complètes dans ce endpoint ; elle ne remplace pas
une politique de sauvegarde et n’efface rien automatiquement. Une future UI devra
reprendre ces avertissements et ne pas transformer les compteurs locaux en taux
de réussite ou de couverture du marché.

Recherche préalable : revue des routes admin, contrôles de scope et pagination,
contraintes du registre 012 et plan de requête SQLite. Le choix d’une fenêtre de
stockage bornée évite une migration d’index et les requêtes COUNT non bornées.
