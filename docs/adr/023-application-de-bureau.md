# ADR-023 — Une vraie application de bureau

- **Date** : 2026-12-22
- **Statut** : accepté
- **Remplace** : l'identité visuelle de l'ADR-021 (les identifiants techniques conservés ne changent pas)

## Contexte

L'icône du Bureau lançait un fichier `.bat` : console, Node, **3 s d'attente fixe**, PowerShell, navigateur, puis une touche F11
simulée. Rien ne s'affichait avant la fin. Le serveur répondait en 1,6 à 2,4 s, puis bloquait l'interface 1,5 s de plus.

## Décision

1. **Electron**, dans `desktop/`, avec son propre `package.json`. Le serveur garde zéro dépendance. Electron embarque Node et
   `node:sqlite` : rien d'autre à installer sur le poste.
2. **Une fenêtre, un écran de lancement par-dessus.** La fenêtre naît noire, l'écran de lancement est un fichier local dans son
   propre processus de rendu. Le serveur tourne dans un processus séparé. L'interface se charge sous l'écran, qui se retire.
3. **Canvas 2D, sans bibliothèque**, pour l'animation (comparatif dans `docs/DESKTOP.md`).
4. **Étapes réelles seulement.** Chaque ligne affichée correspond à un message émis après le travail. Aucun pourcentage.
5. **Sept catégories repliées** dans la barre latérale, une seule ouverte à la fois, et un accès direct par Ctrl+K.
6. **Accent d'interaction neutre.** Le vert et le rouge ne servent qu'au sens financier et à la marque.

## Alternatives écartées

- **Tauri** : paquet plus petit, mais il faudrait livrer Node à côté et gérer deux moteurs web selon le système.
- **Garder le navigateur** : impossible d'afficher quoi que ce soit avant lui, ni de porter une icône propre.

## Conséquences

- Environ 100 à 125 Mo par paquet, et des mises à jour d'Electron à suivre pour la sécurité (Dependabot).
- L'ancien raccourci ouvre l'application si elle est présente, sinon le navigateur comme avant.
- Fermer la fenêtre laisse la collecte active, comme avant. Le réglage est dans Paramètres.
- Paquets non signés : Windows et macOS affichent un avertissement au premier lancement.
- Le vault est une projection de la base : son indisponibilité dégrade l'état mais n'empêche jamais d'ouvrir ni d'utiliser
  l'application. C'est ce qu'a montré l'essai de l'application installée, tuée puis relancée aussitôt.
- Sous Windows, la fenêtre s'affiche avec sa première image noire, ou au plus tard après 0,5 s.
