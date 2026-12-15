# Registre des fournisseurs de données et coffre de clés

Date : 15 décembre 2026 · migration `015_provider_registry` · cahier des charges §5.6.

## Avant / après

**Avant** : chaque source était configurée uniquement par variables d'environnement (`FMP_API_KEY`,
URL de cours, etc.). Aucune vue d'ensemble des fournisseurs, aucun moyen d'ajouter, tester,
remplacer ou révoquer une clé depuis l'application, aucune désactivation d'une source sans
redémarrage.

**Après** :

- `src/ingestion/providerRegistry.js` : catalogue déclaratif de 10 fournisseurs (SEC EDGAR, HATVP,
  AMF/Info-financière, Frankfurter, Stooq, Yahoo chart, FMP, Alpha Vantage, Finnhub, Twelve Data) et
  état local (activation, identifiant chiffré, dernier test).
- `src/security/secretBox.js` : AES-256-GCM, HKDF-SHA256, AAD fournisseur + ligne, empreinte HMAC.
- `src/app.js` : les sources d'ingestion lisent l'activation à chaque passage (getters) ; la clé FMP
  est relue à chaque appel (coffre, puis `FMP_API_KEY`). Un changement dans l'admin s'applique sans
  redémarrage.
- API admin : `GET /api/v1/admin/providers`, `POST …/{id}/credential`, `…/credential/revoke`,
  `…/enabled`, `…/test` (voir `openapi.yaml`).
- UI : section « Fournisseurs de données et clés » de `/admin`, fiches responsives.

## Règles d'honnêteté

- `last_verified_at` vaut `null` pour toutes les entrées : quotas, tarifs, couverture et délais n'ont
  pas été vérifiés en ligne dans cette tranche. Les libellés disent « à vérifier », jamais
  « gratuit garanti ».
- `connection_state = verified` uniquement après un test API réussi enregistré. Un test non exécuté
  (`live_disabled`) apparaît comme « Test non concluant ».
- Alpha Vantage, Finnhub et Twelve Data sont `registry_only` : la clé peut être stockée et testée,
  mais aucun adaptateur d'ingestion ne les consomme encore. AMF/Info-financière n'a pas de collecteur.
- SEC EDGAR, HATVP, Stooq et Yahoo n'ont pas de test automatique ici (`not_supported`) : SEC exige
  un contact réel et dispose de son propre quota/diagnostic.

## Statuts de test

| Statut | Signification |
|---|---|
| `ok` | Réponse HTTP 2xx au format attendu |
| `auth_failed` | 401/403 ou message d'erreur de clé du fournisseur |
| `quota_exceeded` | 429 ou message de limite du fournisseur |
| `unreachable` | Erreur réseau, délai ou refus de connexion |
| `unexpected_response` | Statut ou format non reconnu |
| `live_disabled` | `ENABLE_LIVE_FETCH=false` : aucun appel émis |
| `not_supported` | Pas de test défini |

Les formats de réponse attendus (Alpha Vantage `Global Quote`, Finnhub `c`, Twelve Data `symbol`,
FMP tableau) sont issus de la documentation publique connue et testés sur réponses simulées
uniquement ; ils restent **non vérifiés contre les API réelles** dans cet environnement (réseau
sortant limité).

## Vérification

- `node --test tests/56-provider-registry.test.js` : chiffrement, falsification, substitution,
  mauvaise clé, validation, classification, 401/403/404/503, secret absent des réponses, de la base
  et de l'audit, remplacement transactionnel, révocation et repli `.env`, désactivation effective,
  test hors réseau sans requête, tests simulés, limite de débit, adaptateur FMP dynamique, contrôle
  production.
- `tests/browser/providers-admin.cjs` (optionnel, instance isolée) : saisie, champ vidé, secret absent
  du DOM, test hors réseau, confirmation refusée sans écriture, désactivation/réactivation,
  révocation, audit ; axe WCAG 2.2 AA, débordement, 1440/390 px, thèmes clair/sombre.

## Revue sécurité indépendante (relecteur en lecture seule)

Résultat : aucune fuite du secret (réponses, erreurs, journaux, audit, front), chiffrement correct,
toutes les routes sous `admin:jobs`. Constats corrigés et couverts par des tests (suite 56) :

1. Désactiver Frankfurter ne coupait pas `fetchMacro()` → contrôle ajouté ; un test désactive chaque
   fournisseur du catalogue et vérifie toutes ses sources, sans requête réseau.
2. `/health` (public) pouvait écrire une ligne d'erreur à chaque lecture si une clé stockée devenait
   illisible → avertissement unique par identifiant, métadonnées sous `context`.
3. `ROLLBACK` possible après `COMMIT` → description calculée hors transaction.
4. Corps JSON `null`/tableau → 400 au lieu de 500.
5. Une clé `.env` ou un fournisseur sans clé ne pouvait jamais être « vérifié » → résultat du test
   conservé sur `provider_settings` avec son origine (jamais hérité par une clé stockée ensuite).

Ajouts : refus des clés maîtresses à octet répété ; tentatives d'enregistrement refusées auditées
sans donnée soumise ; test Frankfurter aligné sur le parseur de production.

Constat non corrigé (non vérifié) : l'adaptateur FMP historique envoie la clé à la fois en en-tête et
en paramètre d'URL ; les journaux d'un proxy sortant peuvent donc la contenir. Le retrait du paramètre
dépend du support de l'en-tête par FMP, non vérifiable ici.

## Limites

- Secrets d'instance, pas par utilisateur : le modèle de rôles (owner/admin/researcher/analyst/viewer)
  n'est pas encore livré.
- Pas de rotation assistée de `PROVIDER_SECRETS_KEY` (ressaisie requise).
- Pas de suivi de consommation de quota par fournisseur au-delà du quota SEC existant.
