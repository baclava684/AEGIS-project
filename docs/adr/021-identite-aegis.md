# ADR-021 — Le projet s'appelle AEGIS

- **Date** : 2026-12-22
- **Statut** : accepté ; identité visuelle remplacée par l'ADR-023, identifiants conservés toujours valables

## Décision

Le nom affiché devient **AEGIS** (Autonomous Financial Intelligence & Risk Management System). Le logo, les couleurs, la
typographie et la navigation sont refaits (`docs/design/AEGIS-BRAND.md`).

Les **identifiants techniques ne changent pas**, car les renommer casserait des installations existantes :

| Identifiant conservé | Raison |
|---|---|
| Variables `MERIDIEN_*`, fichier `data/meridien.db` | Configurations et données en place |
| Dossier `Méridien-Vault` et ses marqueurs | Le rattachement automatique du vault les reconnaît |
| Commande `meridien` (alias `aegis` ajouté) | Scripts existants |
| `X-Requested-With: meridien-spa`, `X-Meridien-Signature` | Contrats d'API et de webhooks |
| Versions de modèles `meridien-*`, User-Agents, clés `localStorage` | Traçabilité, fournisseurs, préférences |
| `/meridien.html`, `assets/desktop/Meridien.*` | Liens et raccourcis déjà installés |

Un `BRAND_NAME` valant encore « Méridien » est lu comme AEGIS ; tout autre nom personnalisé est respecté.
Les documents datés (audits, journaux) gardent le nom qu'ils portaient : ce sont des archives.
