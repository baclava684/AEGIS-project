# Rôles et permissions

Date : 15 décembre 2026 · migration `016_api_key_roles` · cahier des charges §5.9.

## Avant / après

**Avant** : cinq scopes (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`),
choisis case par case à la création d'une clé. `admin:jobs` donnait tout, y compris l'émission
d'autres clés `admin:jobs`. Le laboratoire quantitatif et l'audit étaient réservés à `admin:jobs`.
Aucun nom de rôle, aucune date de dernière utilisation, révocation sans confirmation.

**Après** :

- `src/security/roles.js` : 8 scopes décrits, 5 rôles (`viewer`, `analyst`, `researcher`, `admin`,
  `owner`) strictement croissants, matrice des capacités dont la colonne « rôles » est **dérivée**
  des scopes (jamais saisie à la main, vérifié par test).
- Nouveaux scopes : `research:run` (laboratoire quantitatif, sans administration) et `read:audit`.
  `admin:owner` réserve la gestion des clés administrateur au propriétaire.
- `src/security/auth.js` : création par rôle ou par scopes (exclusifs), anti-escalade, changement de
  rôle, anti-verrouillage du dernier propriétaire, `last_used_at` (au plus une écriture par minute).
- API : `POST /api/v1/admin/api-keys` (champ `role`), `POST /api/v1/admin/api-keys/{id}/role`,
  `GET /api/v1/admin/permissions` ; laboratoire sous `research:run`, audit sous `read:audit`.
- `/admin` : rôle et dernière utilisation par clé, création par rôle (scopes libres via
  « Personnalisé »), changement de rôle et révocation confirmés, tableau de la matrice.

## Matrice

| Capacité | Scope | Lecteur | Analyste | Chercheur | Admin | Propriétaire |
|---|---|:-:|:-:|:-:|:-:|:-:|
| Lire données, analyses, signaux | `read:data` | ✓ | ✓ | ✓ | ✓ | ✓ |
| Lire le contexte vault | `read:vault` | ✓ | ✓ | ✓ | ✓ | ✓ |
| Lancer analyses, rapports, journal | `write:analyses` | — | ✓ | ✓ | ✓ | ✓ |
| Écrire dans le vault | `write:vault` | — | — | ✓ | ✓ | ✓ |
| Laboratoire quantitatif | `research:run` | — | — | ✓ | ✓ | ✓ |
| Consulter l'audit | `read:audit` | — | — | — | ✓ | ✓ |
| Exploitation (jobs, vault, SEC, fournisseurs, accès) | `admin:jobs` | — | — | — | ✓ | ✓ |
| Clés API non administrateur | `admin:jobs` | — | — | — | ✓ | ✓ |
| Clés API administrateur | `admin:owner` | — | — | — | — | ✓ |

Source de vérité : `GET /api/v1/admin/permissions` (le tableau ci-dessus en est une copie lisible).

## Règles appliquées côté serveur

1. Chaque route vérifie son scope ; un bouton masqué n'est jamais une frontière.
2. `admin:jobs` couvre tous les scopes métier ; `admin:owner` n'est couvert par aucun autre scope.
3. Anti-escalade : on n'accorde que des scopes détenus ; créer, modifier ou révoquer une clé portant
   `admin:jobs` ou `admin:owner` exige `admin:owner`. Les refus de création sont audités.
4. Une clé ne peut pas changer son propre rôle ni se révoquer.
5. La dernière clé propriétaire active ne peut être ni révoquée ni rétrogradée par l'API. Un appel
   d'exploitation local (sans acteur HTTP) reste possible pour répondre à un incident.
6. Une demande d'accès publique n'obtient jamais `admin:jobs` ni `admin:owner`.
7. Pont MCP HTTP : clé API obligatoire (pas de session cookie) et scope propre à chaque outil.

## Compatibilité

La migration 016 ajoute `admin:owner` (rôle `owner`) aux clés `admin:jobs` existantes : elles gardent
exactement leur pouvoir antérieur. Les autres clés conservent leurs scopes ; leur rôle est déduit à
la lecture (`custom` si aucune correspondance exacte). Le rollback retire `admin:owner`,
`research:run` et `read:audit`, puis supprime les colonnes ; une clé qui n'avait que ces scopes
n'accorde alors plus rien (choix sûr).

## Vérification

- `node --test tests/57-roles.test.js` : définitions, matrice dérivée, migration up/down/up avec ligne
  JSON invalide laissée intacte, 401/403/200 par rôle sur 7 routes, écriture métier, pont MCP,
  anti-escalade (création, rôle, révocation), anti-verrouillage, demande d'accès, `last_used_at`.
- `tests/browser/roles-admin.cjs` (optionnel, instance isolée) : création par rôle, accès laboratoire
  200 / audit 403 pour le chercheur, confirmations refusées sans écriture, changement de rôle effectif,
  révocation ; axe WCAG 2.2 AA sur toute la page admin, 1440/390 px, thèmes clair et sombre.

## Revue sécurité indépendante

Aucune escalade de privilège ni XSS trouvée. Constats corrigés et testés :

1. Un lecteur/analyste/chercheur connecté restait bloqué sur `/admin` (appels admin en 403) et ne
   pouvait donc pas atteindre le laboratoire → page « Ma session » sans appel admin, lien vers le
   laboratoire si `research:run` ; message du laboratoire corrigé (contrôle navigateur réel).
2. Migration 016 sur une ligne de scopes JSON non-tableau : étiquette `owner` sans scope (montée) et
   conversion en tableau valide (rollback) → mises à jour restreintes aux tableaux JSON.
3. Le compteur anti-verrouillage comptait une clé `['admin:owner']` seule → exige aussi `admin:jobs` ;
   `admin:owner` sans `admin:jobs` est refusé à la création (400).
4. Une clé personnalisée apparaissait comme « Lecteur » dans le sélecteur → option « Personnalisé »
   désactivée et sélectionnée, application refusée sans choix explicite.
5. Refus de changement de rôle non audités → `api_key_role_change_denied`.

Notes non corrigées : l'anti-verrouillage n'est pas atteignable via l'API aujourd'hui (une clé ne peut
agir sur elle-même) et reste une défense en profondeur ; plusieurs processus partageant la base
pourraient se révoquer mutuellement (déploiement mono-instance recommandé) ; l'écriture
`last_used_at` peut attendre jusqu'au `busy_timeout` si un autre écrivain tient le verrou.
**Après migration, ré-attribuer le rôle `admin` aux clés d'automatisation devenues `owner`.**

## Limites

- Les principaux restent des **clés API** : pas de comptes nominatifs avec mot de passe, MFA ou
  profils. La « dernière connexion » est la dernière utilisation de la clé (résolution d'une minute).
- Les clés fournisseurs (`docs/PROVIDER-REGISTRY.md`) sont des secrets d'instance gérés par
  `admin:jobs`, pas par utilisateur.
- Pas de permission par ressource (par stratégie, par portefeuille) : granularité au niveau des routes.
