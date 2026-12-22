# Application de bureau AEGIS

## Installer

| Système | Fichier | Où le trouver |
|---|---|---|
| Windows 10 et 11 | `AEGIS Setup 1.0.0.exe` | GitHub > Actions > « Application de bureau » > dernier passage > `aegis-Windows` |
| Linux | `.deb` ou `.AppImage` | même page, `aegis-Linux` |
| macOS | à construire sur un Mac : `npm run desktop:setup && npm run desktop:build` | — |

Au premier lancement, AEGIS demande où sont vos données. **Si vous utilisiez déjà AEGIS, choisissez le dossier du projet** (celui
qui contient `data/` et `.env`) : base, vault et clés sont repris tels quels. Sinon, un dossier `AEGIS` est créé dans votre dossier
personnel, avec une clé d'administration propre au poste.

L'installeur n'est pas signé : Windows affiche « Éditeur inconnu ». Un certificat de signature lèverait cet avertissement.

En développement : `npm run desktop:setup` une fois, puis `npm run desktop`.

## Démarrage

```
icône → fenêtre noire → écran de lancement (fichier local, son propre processus)
              └→ service local (processus séparé) → étapes réelles → interface chargée dessous
                                                         interface prête → le symbole rejoint l'en-tête
```

| Fichier | Rôle |
|---|---|
| `desktop/main.js` | Fenêtre, service, erreurs, arrière-plan. Aucun travail lent. |
| `desktop/server-process.js` | Lance `src/server.js`, ou réutilise une instance déjà active |
| `desktop/launch/` | Animation et messages. Aucune ressource distante. |
| `desktop/settings.js` | Réglages du poste, dossier de données |
| `desktop/strings.js` | Textes natifs en français et en anglais ; ils suivent la langue de l'interface |

- Un clic ou une touche abrège l'animation dès que l'interface est prête. Réglage : complète, courte ou aucune.
- Avec « réduire les animations » activé dans le système, l'écran est fixe.
- Une panne interrompt l'animation et affiche la cause, le détail et les actions possibles.

| Situation | Ce que fait AEGIS |
|---|---|
| Base illisible, disque plein, dossier interdit en écriture | Cause en clair, « Réessayer », « Changer de dossier » |
| Dossier de données introuvable ou vidé (disque débranché, dossier déplacé) | Pose la question ; ne recrée jamais une base vide en silence |
| Page chargée mais jamais prête | Retire l'animation au bout de 12 s et montre la page telle qu'elle est |
| Page qui ne se charge pas | Message après 45 s |
| Service arrêté en cours de route | Message et relance ; l'ancien service est toujours arrêté avant le nouveau |
| Port occupé par un autre programme | Autre port, choisi seul |
| Icône recliquée pendant l'arrêt | Redémarre dès que l'arrêt est terminé |
| Fermeture pendant une longue collecte | S'arrête en 4 s environ ; la tâche interrompue reprend au lancement suivant |
| Vault verrouillé ou note abîmée | L'application s'ouvre quand même et le signale (voir `RUNBOOK.md`, §3) |

Pendant les premières secondes, une demande qui modifie des données attend la fin de l'initialisation, puis part seule.

## Commandes

La barre de menus est masquée. Tout est accessible autrement : **Paramètres > Application de bureau** (dossier, journal, quitter),
`F11` plein écran, `Ctrl+R` recharger, `Ctrl+Q` quitter, clic droit sur l'icône de la zone de notification.

## Mesures

Machine de contrôle Linux, 4 cœurs, rendu logiciel, base de 630 Mo. Temps depuis la création du processus.

| Étape | Avant | Après |
|---|---:|---:|
| Première réponse du service | 1 580 à 2 370 ms | 354 à 403 ms |
| Pire blocage pendant les 4 premières secondes | 1 400 à 1 630 ms | 150 à 170 ms |
| Premier élément visible | aucun avant le navigateur | environ 1,0 s |
| Service prêt | — | environ 1,15 s |
| Interface prête sous l'animation | — | environ 1,4 s |

Application **installée sous Windows 11** : machine virtuelle GitHub Actions sans carte graphique, base vide. Dernier contrôle, et entre
parenthèses l'étendue des 5 derniers.

| Étape | Premier lancement après installation | Lancement suivant |
|---|---:|---:|
| Écran noir AEGIS visible, filmé depuis le clic sur le raccourci | 0,9 s (0,6 à 1,9 s) | non filmé |
| Première image de l'animation, depuis la création du processus | 1,0 s (0,7 à 1,8 s) | 0,9 s (0,5 à 0,9 s) |
| Service prêt | 1,5 s (1,1 à 2,0 s) | 2,5 s (0,9 à 2,5 s) |
| Interface prête sous l'animation | 2,2 s (1,5 à 2,8 s) | 3,2 s (1,3 à 3,2 s) |
| Animation complète | 64 images/s, pire image 16 ms | 62 images/s, pire image 47 ms |
| Images blanches ou grises | 0 | non filmé |

Avant, l'ancien lanceur attendait 3 s quoi qu'il arrive et n'affichait rien jusqu'à l'ouverture du navigateur. Afficher la fenêtre encore
plus tôt a été essayé : Windows y montrait 0,2 à 0,4 s de son gris par défaut. Écarté.

Machine Linux de contrôle : 60 images par seconde jusqu'en 2560 × 1440, pire image 17 à 67 ms. Quitter pendant une collecte réelle : 4,3 s,
contre 30 s avant. Réponse la plus lente du service pendant cette collecte : 4 ms. `AEGIS_METRICS=fichier.json` écrit ces mesures.

**D'où venait la lenteur**

1. La synchronisation du vault revérifiait 21 dossiers avant chaque note, sans rendre la main. Elle est regroupée et respire.
2. `/health` relisait toute la table des cours. Deux index partiels, vides sur une base réelle, l'évitent (migration 038).
3. Le lanceur Windows attendait 3 s quoi qu'il arrive. Il attend maintenant la réponse réelle du service.
4. Remplir un vault neuf relisait toutes les notes à chaque création : 99 s pour 2 329 notes, contre 1 s maintenant, contenu identique.
5. `localhost` essayait d'abord une adresse IPv6 où rien n'écoute. L'application utilise `127.0.0.1`.

## Choix de la technologie d'animation

Poids et temps d'évaluation mesurés dans Chromium (médiane de 9), code minifié.

| Technologie | Poids | Évaluation | Avis pour cet écran |
|---|---:|---:|---|
| **Canvas 2D, code propre** | 17 Ko | < 1 ms | **Retenu** : aucun chargement, contrôle total, 60 images/s même sans carte graphique |
| Anime.js 5.1 (MIT) | 36 Ko | 3 ms | Bon pour le DOM, inutile sur un canvas |
| Motion 15.0 (MIT) | 79 Ko | 6,5 ms | Excellent dans une interface React, pas ici |
| GSAP 3.15 (licence propre) | 69 Ko | 8 ms | La meilleure ligne de temps du lot. Idée reprise : `lagSmoothing` |
| Theatre.js 0.7 (Apache-2.0) | 105 Ko | 14 ms | Éditeur visuel utile, mais dernier commit d'avril 2024 |
| Lottie 5.13 (MIT) | 302 Ko | 21 ms | Suppose un fichier After Effects |
| React Three Fiber avec Three.js (MIT) | 921 Ko | 30 ms | 3D complète, disproportionnée ; dépend de la carte graphique |
| Rive 2.61 (MIT) | 367 Ko + 2,4 Mo | 43 ms | Très bon outil, mais WebAssembly à charger et fichier à dessiner dans son éditeur |

## Références d'interface étudiées

| Projet | Commit | Principe retenu |
|---|---|---|
| Radix Primitives (MIT) | `72b4895` | Accordéon : flèches, Début, Fin, `aria-expanded`, un groupe replié hors tabulation |
| shadcn/ui (MIT) | `b37b8de` | État de la barre latérale conservé ; panneau glissant sur petite fenêtre |
| Tailwind CSS (MIT) | `4a74dde` | Une échelle unique de valeurs plutôt que des nombres libres |
| cmdk (MIT) | `dd2250e` | Accès direct : liste filtrée, `aria-activedescendant`, clavier seul |
| Carbon (Apache-2.0) | `759b4a5` | Densité des tableaux, surfaces par paliers, police Plex |

Aucun code copié, aucune dépendance ajoutée à l'interface.

## Sécurité

- Pages isolées : `sandbox`, `contextIsolation`, sans accès à Node. Le pont n'expose que quatre fonctions.
- Chaque message vérifie son émetteur. Les actions sont une liste fermée.
- La fenêtre ne quitte jamais le service local ; un lien externe s'ouvre dans le navigateur.
- Aucune requête de Chromium vers l'extérieur (composants, dictionnaires et télémétrie coupés, vérifié par journal réseau).
- `.env` créé en lecture privée, avec trois secrets aléatoires.

## Vérifier

```bash
xvfb-run -a node tests/browser/desktop-app.cjs dev captures
```

Seize parcours sur l'application installée : lancement, navigation, tailles, réglages, calculs et sauvegarde, langue, arrière-plan,
panne, bouton Quitter, fermeture pendant l'animation, relance pendant l'arrêt, base illisible, dossier absent, interface muette,
port occupé, premier lancement.
Le contrôle GitHub « Application de bureau » les rejoue sur l'application **installée**, sous Windows et Linux.

## Limites

- macOS : configuration écrite, jamais construite ni testée.
- Paquets non signés, pas de mise à jour automatique.
- L'application contient sa propre copie du programme : après une modification du code, il faut reconstruire et réinstaller.
- Écran 4K sans carte graphique : 22 à 31 images par seconde au lieu de 60. Baisser la définition a été essayé et ralentit encore.
- Les préférences d'affichage dépendent du port ; un port occupé en permanence les fait repartir des valeurs d'origine.
- Plusieurs écrans : le retour sur un écran débranché est testé par calcul, pas sur du matériel.
