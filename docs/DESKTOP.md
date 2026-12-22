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

- Un clic ou une touche abrège l'animation dès que l'interface est prête. Réglage : complète, courte ou aucune.
- Avec « réduire les animations » activé dans le système, l'écran est fixe.
- Une panne interrompt l'animation et affiche la cause, le détail et les actions possibles.

## Mesures

Machine de contrôle Linux, 4 cœurs, rendu logiciel, base de 630 Mo. Temps depuis la création du processus.

| Étape | Avant | Après |
|---|---:|---:|
| Première réponse du service | 1 580 à 2 370 ms | 354 à 403 ms |
| Pire blocage pendant les 4 premières secondes | 1 400 à 1 630 ms | 150 à 170 ms |
| Premier élément visible | aucun avant le navigateur | environ 1,0 s |
| Service prêt | — | environ 1,15 s |
| Interface prête sous l'animation | — | environ 1,4 s |

Application **installée sous Windows 11** (machine GitHub Actions, base vide, 3 passages) :

| Étape, depuis le clic sur le raccourci ou la création du processus | Temps |
|---|---:|
| Fenêtre AEGIS visible à l'écran, filmée depuis le clic | 0,55 s à chaud, 2,1 à 2,3 s juste après l'installation |
| Fenêtre créée | 0,4 à 0,55 s à chaud |
| Service prêt | 0,9 à 1,2 s |
| Interface prête sous l'animation | 1,3 à 1,7 s |
| Images blanches | 0 |

Animation : 60 images par seconde, pire image 16,8 ms. Mesure faite sur la machine Linux de contrôle. Sur Windows, l'ancien lanceur ajoutait en plus 3 s d'attente fixe.
Le premier lancement après installation est plus lent (environ 1,8 s). `AEGIS_METRICS=fichier.json` écrit ces mesures.

**D'où venait la lenteur**

1. La synchronisation du vault revérifiait 21 dossiers avant chaque note, sans rendre la main. Elle est regroupée et respire.
2. `/health` relisait toute la table des cours. Deux index partiels, vides sur une base réelle, l'évitent (migration 038).
3. Le lanceur Windows attendait 3 s quoi qu'il arrive. Il attend maintenant la réponse réelle du service.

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

Dix parcours : lancement, navigation, tailles, réglages, arrière-plan, panne, arrêt, base illisible, port occupé, premier lancement.
Le contrôle GitHub « Application de bureau » les rejoue sur l'application **installée**, sous Windows et Linux.

## Limites

- macOS : configuration écrite, jamais construite ni testée.
- Paquets non signés, pas de mise à jour automatique.
- Plusieurs écrans : le retour sur un écran débranché est testé par calcul, pas sur du matériel.
