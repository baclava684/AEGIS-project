# AEGIS — audit initial, architecture et feuille de route

## 1. État au départ (2026-12-21, 792 tests verts)

| Constat | Détail |
|---|---|
| Fonctionne | Collecte réelle, prévisions P10–P90, calibration, recherche, vault Obsidian, rôles, sauvegardes, MCP |
| Partiel | Rejeu historique sans portefeuille durable ; régime descriptif ; simulation d'événements hors interface |
| Absent | Centre de commande, décision neutre, politique de risque, ordres simulés, registre de modèles, tests de résistance |
| Mal placé | Calculs dans le fil HTTP ; styles mêlés au gabarit HTML ; `/health` recalculait la provenance à chaque appel |
| Dette | Deux identités visuelles (terminal et présentation), présentation avec des cours fictifs |
| Réutilisé | Moteur d'exécution simulée, validation purgée, statistiques par blocs, HRP, calendrier des bourses |
| Limite d'échelle | Un écrivain SQLite, un planificateur. Suffisant pour une instance privée |

## 2. Architecture

```
Sources → ingestion → SQLite ─┬→ 12 modules → décision (6 conclusions) → affichage
                              │                     ↑ contrôle en lecture
                              ├→ risque ────────────┘
                              │     ↓ obligatoire
                              └→ ordre simulé → exécution à J+1 → comptabilité → rapprochement
Étude walk-forward → registre de modèles → barrières (jamais d'activation automatique)
```

Une décision ne crée pas d'ordre. Tout ordre passe par `src/risk/engine.js`. Voir ADR-020.

## 3. Feuille de route

| Priorité | Travail | Condition |
|---|---|---|
| 1 | Composition historique et titres radiés | Source sous licence, à choisir par le propriétaire |
| 2 | Seconde source de cours et mode consensus | Clé d'un fournisseur |
| 3 | Mesure des décisions résolues (100 requises) | Temps : le journal se remplit chaque soir de séance |
| 4 | Fondamentaux sur les titres suivis | Le module est indisponible sur 8 titres sur 8 dans la base de contrôle |
| 5 | Dividendes dans la référence de l'étude | Historique de dividendes complet |
| 6 | Autres familles de signaux (fondamentaux, publications) | Données point-in-time ; dix stratégies de prix déjà rejetées |

## 4. Revue de sécurité du nouveau périmètre

| Sujet | Contrôle | Preuve |
|---|---|---|
| Écritures | Clé à portée ou session avec anti-CSRF ; 401 et 403 testés sur les 10 routes | `tests/126` |
| Séparation des droits | Analyste : ordres et arrêt. Administrateur : reprise, politique, modèles | `tests/126` |
| Limites | Bornes dans le code, politique versionnée avec auteur et motif | `tests/123` |
| Entrées | Schéma strict, quantités entières, identifiants à format fixe, SQL paramétré | `tests/123`, `tests/126` |
| Concurrence | Transition conditionnée à l'état lu, `BEGIN IMMEDIATE`, unicité par ordre et séance | `tests/124` |
| Liens externes | Seuls http et https sont rendus | `tests/127` |
| Fichiers servis | Liste fermée de polices et d'images | `tests/127` |
| Marché réel | Aucun connecteur de courtage ; une contrainte SQL refuse tout mode autre que la simulation | `tests/124` |

Restent : base non chiffrée sur le disque, un seul nœud, pas de test d'intrusion externe.
