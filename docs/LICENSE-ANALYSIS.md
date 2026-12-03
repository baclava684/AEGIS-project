# Analyse des licences

- **Date** : 2026-12-02 (Phase 3 du plan en dix phases)
- **Règle** : aucune intégration de code externe sans vérification de licence ;
  le projet Méridien maintient **zéro dépendance runtime** (`DEPENDENCIES.md`),
  donc aucun code des dépôts étudiés n'est copié ni lié.

## 1. Licences des six dépôts étudiés

| Dépôt | Licence (vérifiée dans le dépôt) | Statut du code | Décision |
|---|---|---|---|
| Backtrader | **GPL-3.0** | Copyleft fort : toute dérivé doit être GPL | **Exclu** — aucune copie, aucun code dérivé. Étude conceptuelle uniquement |
| StockSharp | **EULA propriétaire** (stocksharp.com/en/products/eula/) — *pas* une licence open source | Usage selon conditions propriétaires | **Exclu** — aucune réutilisation, même partielle. Étude documentaire seule |
| Zipline | Apache-2.0 | Permissive, attribution requise | Réutilisable si besoin — **non nécessaire** (zéro dépendance) |
| QuantConnect LEAN | Apache-2.0 | Permissive, attribution requise | Idem — référence architecturale sans copie |
| TradingAgents | Apache-2.0 (+ OFL pour les assets) | Permissive | Idem — patterns conceptuels documentés dans `RESEARCH-SIX-REPOS.md` |
| Vibe-Trading | **MIT** (+ NOTICE) | Permissive, très souple | Idem — méthodes de validation décrites, pas de code importé |

## 2. Compatibilité avec Méridien

- **Aucun code importé.** Les six dépôts sont des sources d'étude ; les
  adaptations (diagnostics descriptifs, structure épistémique, métriques de
  stabilité) sont des *implémentations originales* écrites pour ce dépôt, pas
  des extraits. Les similarités de concept (walk-forward, hypothèses
  contradictoires) sont des standards de la discipline, pas des emprunts.
- **Zéro dépendance runtime** : rien à vérifier dans `package.json`
  (aucune entrée `dependencies`). Le critère « licences avant intégration » est
  donc satisfait à la source : il n'y a rien à intégrer.
- **GPL/propriétaire tenus à distance** : Backtrader et StockSharp ne sont
  même pas clonés dans le dépôt (clones d'étude en `/tmp/studies/`, hors
  arbre Git) — aucun risque de contamination par copie accidentelle.

## 3. Licence du projet

Le dépôt racine ne contient pas (encore) de fichier `LICENSE` : c'est un
choix de l'auteur du dépôt (droit d'auteur par défaut, tous droits réservés).
Rien dans cette mission ne le modifie — en ajouter un serait une décision
juridique de l'utilisateur, non de l'agent. La présente analyse documente
l'état : si une licence permissive (MIT/Apache-2.0) est choisie plus tard,
elle sera compatible avec l'ensemble du code actuel puisqu'aucun code GPL ou
propriétaire n'y est incorporé.

## 4. Attribution

**Deux méthodes statistiques adaptées de Vibe-Trading (MIT)** sont codées
dans `scripts/benchmark-algorithm.js` depuis le 2026-12-02 : le test de
permutation apparié (adapté de `agent/backtest/validation.py`,
`monte_carlo_test`) et l'IC bootstrap percentile (`bootstrap_sharpe_ci`).
L'adaptation est mentionnée dans les commentaires d'en-tête des fonctions et
dans `docs/RESEARCH-SIX-REPOS.md` §8 ; la licence MIT intégrale du dépôt
amont reste consultable dans le clone d'étude. Aucun autre code des six
dépôts n'est intégré. Si une méthode supplémentaire était un jour codée
telle quelle, la NOTICE/licence correspondante serait ajoutée au dépôt à ce
moment.
