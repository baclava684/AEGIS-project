# État courant de livraison et conditions de clôture

21 décembre 2026 (OPERATION OVERDRIVE — audit global). Ce document résume le
**dernier état**, sans remplacer l’historique des rapports de chaque tranche.
Ne pas lire un ancien compteur comme résultat actuel.

## Vérifié localement

- **2026-12-21** : `npm run verify:all` : **625 tests, 23 suites, 0 échec** ;
  syntaxe 292 JS, lint, contrats, build et smoke HTTP. `npm audit` : 0
  vulnérabilité. Audit statique `npm run audit:static` (semgrep règles locales +
  detect-secrets baseline revue) : **0 constat bloquant**. Démarrage réel
  vérifié (11 routes 200, redémarrage stable, `/health` honnête en `degraded`
  sans egress). Détails : `docs/AUDIT-2026-12-21.md`. CI : actions épinglées
  SHA, dependabot activé. Catalogue API exploré : `docs/API-CATALOGUE.md`.
- **Aucune API live certifiée depuis cet environnement** (egress restreinte à
  GitHub/npm/PyPI) : la première collecte réelle doit être observée sur un
  poste autorisé (RUNBOOK).
- État antérieur (14 décembre) : 420 tests, OpenAPI 53 chemins, contrôle
  navigateur admin `docs/verification/sec-queue-review-browser.json`.

## Livré dans les dernières tranches

Transport SEC borné/annulable, budget global, priorité persistante (010), métadonnées
transaction/dépôt/acceptation/récupération distinctes (011), historique indépendant
d’observations (012), API et panneau de diagnostic admin, provenance temporelle
corrigée dans les croisements/movers, exclusions numériques et politique de sources
commune. File pré-récupération durable et reprise après crash ajoutées par 013.

Le démarrage respecte désormais les baux de jobs encore valides ; cela ne certifie
pas le déploiement multi-worker. Fencing SQLite des handlers, renouvellement couvrant les retries,
SIGSTOP/SIGCONT avec expiration réelle et quota SEC partagé (014) sont livrés.
Cinq tests OS et dix répétitions ciblées passent. Les effets externes/vault et la
coordination interbases restent hors garantie. Voir
`docs/SCHEDULER-FENCING-AND-QUOTA.md`.

## Conditions de clôture encore non satisfaites

| Domaine | Manque réel | Nature de l’étape suivante |
|---|---|---|
| SEC opérationnel | Validation réseau/contact/couverture | Contact réel autorisé et essais contrôlés, pas de contact inventé |
| Reprise après crash | File durable avant archives/XML livrée (013), SIGKILL vérifié | Revue admin auditée livrée ; rétention et coordination multi-processus restent ouvertes |
| Historique SEC | Collecte limitée aux dépôts récents, pas d’archive XML | Pagination historique, conservation autorisée et gestion des corrections |
| Amendements | 4/A identifié mais non consolidé | Règles métier validées, jamais de rattachement supposé |
| FR/UE initiés | Collecteur officiel absent | Recherche AMF/autres sources et contrat vérifiable |
| HATVP | Catalogue opt-in testé sur fixtures, contenu patrimonial non extrait | Décision d’activation/rétention et contrôle réel des données personnelles |
| Politique US | Import humain, pas de collecte PDF/OCR autonome | Conditions de réutilisation/accessibilité avant collecte ; pas d’accord eFD accepté pour l’utilisateur |
| Marchés | Classement local brut seulement | Source/univers autorisés, corporate actions, fraîcheur et performance |
| Point-in-time | Pas d’état historique de la connaissance | Registre bitemporel, indépendance et validation avant backtest/scoring croisé |
| Exploitation | Diagnostic read-only de capacité/ancienneté livré | Durées à valider, aucune purge adoptée ; historique de croissance non livré |
| Audits | Pas de revue externe exhaustive | Humain lecteur d’écran, autres navigateurs, charge, sécurité et juridique |

« Tout terminé » ne serait donc pas une description honnête du projet. Les étapes
externes nécessitent des accès/décisions réels ; les travaux de conception manquants
restent des travaux, pas des tests déjà passés.

## Repères

- Dernier rapport : `docs/SCHEDULER-FENCING-AND-QUOTA.md`.
- Diagnostic : `docs/SEC-DIAGNOSTICS-UI.md` et `docs/SEC-OBSERVATIONS.md`.
- Limites des calculs : `docs/CROSSREF-PROVENANCE.md`, `docs/MOVERS-RELIABILITY.md`.
- Suivi : `NEXT_ACTIONS.md`, `TASK_BACKLOG.md`, `IMPLEMENTATION_STATUS.md`.

Les aperçus temporaires peuvent servir des versions antérieures du backend tant
qu’ils ne sont pas redémarrés. Le port actif ne constitue pas une preuve de fraîcheur
ou d’activation live. Ne pas employer leurs fixtures comme données de marché réelles.
