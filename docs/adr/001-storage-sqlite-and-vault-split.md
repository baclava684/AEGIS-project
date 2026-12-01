# ADR-001 : Stockage dual SQLite transactionnel + Vault Obsidian

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
Le cahier des charges exige à la fois la robustesse transactionnelle pour les séries de cours, les verrous de jobs et les files de reprise, et l'usage d'Obsidian comme mémoire centrale autonome et graphe de connaissances.

## Décision
SQLite (`node:sqlite`, mode WAL, clés étrangères actives) est la **source de vérité transactionnelle** pour les données numériques, les verrous et les journaux. Le vault Obsidian (`OBSIDIAN_VAULT_PATH`) est la **mémoire durable et le graphe de connaissances**, synchronisé en continu en sens unique DB→vault pour les données de marché, et bidirectionnel contrôlé pour les notes humaines (`HUMAN`).

## Conséquences
- Zéro risque de corruption des prix ou de perte d'écriture en cas de crash.
- Zéro dépendance à un serveur Postgres externe pour l'instance privée, tout en conservant du SQL standard facilement migrable.
