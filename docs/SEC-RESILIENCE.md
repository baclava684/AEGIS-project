# SEC — renforcement de résilience (14 décembre 2026)

## Point de départ et recherche

Le premier connecteur limitait chaque requête mais pas l’ensemble du travail,
chargeait le corps avant de vérifier sa taille, et utilisait un contact/cache
global modifiable. La revue de
https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data
confirme le 14/12/2026 : User-Agent déclaré, plafond SEC 10 requêtes/s, nécessité
de téléchargements ciblés et existence d’index JSON. La lecture de cette page
ne constitue pas un test live du collecteur, et n’ajoute aucune source de données.

## Changements réalisés

- `secClient.js` : clients immuables par configuration, contact non divulgué dans
  les erreurs, hôtes SEC HTTPS autorisés seulement, redirections refusées.
- Espacement commun de 150 ms des départs dans le processus, attente annulable.
- Timeout par requête incluant attente du quota, fetch et lecture du corps.
- Lecture par morceaux limitée à 5 000 000 octets, en-tête Content-Length contrôlé
  en plus. Arrêt et annulation du lecteur dès dépassement/timeout.
- Annulation externe propagée aux requêtes et au lecteur, erreurs génériques.
- Catalogue CIK séparé par client, TTL 24 h, remplacement atomique après validation.
- Validation des CIK, accessions, dates et tableaux de métadonnées SEC. Réponse
  incohérente = erreur, jamais une absence d’activité supposée.
- Document XML primaire prioritaire et dix candidats maximum par index.
- Budget d’adaptateur `INSIDER_FETCH_BUDGET_MS`, défaut 120 s, plafond 150 s,
  inférieur au timeout du job de 180 s. Nettoyage du timer à la fin.
- Budget partiellement consommé : conserver les lignes terminées, déclarer tous
  les titres non traités et `reason=budget_exhausted` au scheduler.
- Échec sans résultat = source indisponible, pas succès vide ; annulation externe
  explicite = rejet de l’exécution entière.
- Rotation entre exécutions après interruption pour ne pas affamer la fin de liste.
  La priorité est désormais persistée dans SQLite par la migration 010 ;
  ce n’est pas un checkpoint de dépôts déjà collectés. Voir `docs/SEC-CHECKPOINTS.md`.

Le transport initial ne nécessitait pas de migration. La reprise persistante ajoute
la table de priorités 010, sans modifier les données financières existantes, les
permissions ou les dépendances runtime. UI et contrats REST inchangés.

## Vérifications réellement exécutées

`tests/43-sec-resilience.test.js` : dix tests couvrant contacts concurrents,
quota partagé, origines refusées, annulation préalable, corps trop gros (déclaré
ou observé), flux bloqué, timeout, transport simulé ignorant le signal, isolation
cache, catalogue invalide non mis en cache, métadonnées invalides, XML primaire,
conservation partielle sous budget, annulation externe et rotation anti-famine.

Un test utilise **fetch natif vers un serveur HTTP éphémère local** qui ouvre
une réponse sans la terminer : le timeout ferme effectivement la connexion.
Ce n’est pas un test contre les serveurs SEC. Les autres réponses sont des
fixtures synthétiques, jamais présentées comme transactions réelles.

`npm run verify:all` après modifications : **352 tests réussis, 0 échec**, syntaxe
170 fichiers JS, lint, contrats, build et smoke réussis. Aucun changement UI : le
contrôle navigateur de la tranche précédente n’est pas revendiqué comme réexécuté.

## Limites restantes

- Pas de validation réseau live SEC ni de contact réel configuré pendant cette session.
- Le quota est commun à ce processus seulement ; plusieurs instances nécessiteraient
  coordination. Les départs annulés avant envoi peuvent réserver inutilement un créneau.
- Un transport personnalisé qui ignore entièrement AbortSignal peut continuer son
  travail interne ; l’attente côté adaptateur est bornée. Le fetch natif est annulé.
- Un parseur JS synchrone ne peut pas être préempté par un timer ; le XML est borné
  en taille, mais aucune limite CPU stricte par worker n’est implémentée.
- Cinq dépôts récents par titre, pas de rattrapage historique ou consolidation 4/A.
- Pas d’heure exacte d’acceptation, d’archive XML brute, ni de checkpoint par dépôt. La priorité de parcours est, elle, persistante.
- La complétude partielle est disponible dans les résultats/jobs, pas dans un nouveau
  badge de santé historique ou une mesure de couverture financière certifiée.


## Métadonnées SEC — 2026-12-14

Complément 011 : conservation de l’acceptation SEC explicitement zonée, du type de formulaire et de la récupération locale sur les transactions. Ceci corrige la perte de ces champs mais pas l’historique complet ni la validation réseau réelle. Voir docs/SEC-METADATA.md (360 tests verts au total).
