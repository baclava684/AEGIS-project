<p align="right"><a href="README.md">English</a> · <strong>Français</strong></p>

<p align="center"><img src="assets/icons/icon-192.png" width="88" height="88" alt="Logo AEGIS"></p>

<h1 align="center">AEGIS</h1>

<p align="center"><strong>Le terminal de recherche boursière qui montre ses preuves, ses doutes et ses échecs.</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/statut-en_cours_de_développement-orange" alt="Statut : en cours de développement">
  <img src="https://img.shields.io/badge/version-1.1.0-2FAE78" alt="Version 1.1.0">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-2FAE78" alt="Licence MIT"></a>
  <a href="https://github.com/baclava684/AEGIS-project/actions/workflows/delivery.yml"><img src="https://github.com/baclava684/AEGIS-project/actions/workflows/delivery.yml/badge.svg?branch=main" alt="État de la CI"></a>
  <img src="https://img.shields.io/badge/plateformes-Windows_%7C_Linux_%7C_macOS-2FAE78" alt="Fonctionne depuis les sources sous Windows, Linux et macOS">
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-22.16%2B-2FAE78" alt="Node.js 22.16 ou plus récent"></a>
</p>

<!-- VIDÉO : une fois la vidéo hébergée sur GitHub, coller son adresse https://github.com/user-attachments/assets/… seule sur la ligne suivante. -->

<p align="center">
  <a href="https://github.com/baclava684/AEGIS-project/raw/main/assets/promo.mp4"><img src="assets/promo.webp" width="860" alt="La vidéo AEGIS complète, sans le son : animation de lancement, pages du terminal, prévision de P10 à P90 et ordre simulé refusé par le moteur de risque"></a>
</p>

<p align="center"><sub><a href="https://github.com/baclava684/AEGIS-project/raw/main/assets/promo.mp4"><strong>▶ Télécharger la vidéo avec le son</strong></a> (44 s, 8 Mo, en anglais). Vrais écrans en mode démo : tous les prix et toutes les prévisions sont fictifs.</sub></p>

<p align="center">
  <a href="https://github.com/baclava684/AEGIS-project/releases/download/v1.1.0/AEGIS-Setup-1.1.0.exe"><img src="https://img.shields.io/badge/⬇_Télécharger_pour_Windows-0F7A50?style=for-the-badge" height="42" alt="Télécharger AEGIS pour Windows"></a>
  <a href="https://github.com/baclava684/AEGIS-project/releases/download/v1.1.0/AEGIS-1.1.0.AppImage"><img src="https://img.shields.io/badge/⬇_Télécharger_pour_Linux-0F7A50?style=for-the-badge" height="42" alt="Télécharger AEGIS pour Linux"></a>
</p>

<p align="center"><sub>Windows 10 et 11 · Linux AppImage, ou <a href="https://github.com/baclava684/AEGIS-project/releases/download/v1.1.0/aegis-desktop_1.1.0_amd64.deb">.deb</a> pour Debian et Ubuntu · <a href="https://github.com/baclava684/AEGIS-project/releases/latest">tous les fichiers et sommes de contrôle</a><br>
Pas encore signé : Windows affiche « Éditeur inconnu » (<a href="docs/DESKTOP.md">guide de l'application</a>). macOS : passe par le <a href="#démarrage-rapide">démarrage rapide</a>.<br>
Ensuite, l'application <a href="docs/DESKTOP.md#automatic-updates">se met à jour toute seule</a>, avec <a href="https://git-scm.com/downloads">Git</a>.</sub></p>

> [!IMPORTANT]
> **En cours de développement.** AEGIS est un outil de recherche, pas un conseil en investissement. Il n'est relié à aucun courtier et ne peut pas passer d'ordre réel. Un bot de trading intégré est prévu ; il n'est pas disponible.

## Pourquoi AEGIS ?

- **Tu vois le doute, pas seulement l'objectif.** Chaque prévision est une fourchette P10–P50–P90, avec les conditions qui lui donneraient tort.
- **Tu sais ce que tu lis.** Chaque argument est étiqueté fait, estimation ou hypothèse. Une donnée manquante est signalée ; elle n'est jamais affichée comme un zéro.
- **Le risque a le dernier mot.** Le moteur de risque ne voit jamais le score d'un modèle, et aucun modèle ne peut dépasser ses limites.
- **Ta recherche reste à toi.** AEGIS tourne sur ta machine et garde ses données dans ta base et ton coffre Obsidian.
- **Les échecs sont publiés.** Nous avons testé 10 stratégies et rejeté les 10. [Voir les résultats](#ce-que-nous-avons-testé).

## Démarrage rapide

Il te faut [Git](https://git-scm.com/downloads) et [Node.js 22.16 ou plus récent](https://nodejs.org/en/download). Rien d'autre à installer, aucun compte.

**Linux et macOS**

```bash
git clone https://github.com/baclava684/AEGIS-project.git
cd AEGIS-project
SEED_DEMO_DATA=true ENABLE_LIVE_FETCH=false DB_PATH=./data/demo.db OBSIDIAN_VAULT_PATH=./Demo-Vault npm start
```

**Windows PowerShell**

```powershell
git clone https://github.com/baclava684/AEGIS-project.git
cd AEGIS-project
$env:SEED_DEMO_DATA="true"; $env:ENABLE_LIVE_FETCH="false"; $env:DB_PATH="./data/demo.db"; $env:OBSIDIAN_VAULT_PATH="./Demo-Vault"; npm start
```

Ouvre <http://localhost:3000>. Tu es dans la démo : décisions, contrôles de risque et portefeuille simulé sur huit entreprises. Les entreprises sont réelles, leurs chiffres sont fictifs. Seule l'étude des stratégies, dans **Models and validation**, vient de cours réels. L'interface est en anglais par défaut ; choisis le français dans **Settings**. Appuie sur `Ctrl+C` pour arrêter.

Le terminal affiche une clé d'administration, une seule fois. Elle ne sert qu'à modifier quelque chose : saisis-la dans **Système > Administration**.

Pour les données réelles, Docker ou un serveur, suis le guide [Getting started](docs/GETTING-STARTED.md) (en anglais, comme toute la documentation).

## Fonctionnalités

- **Prévisions :** fourchettes, sources et conditions d'invalidation pour chaque entreprise.
- **Trading simulé :** ordres fictifs avec frais, taxes d'achat, glissement et plafond de volume.
- **Centre de risque :** limites, tests de résistance et arrêt d'urgence.
- **Historique :** prévisions passées comparées à des cours de clôture vérifiés.
- **Notes Obsidian :** du Markdown qu'AEGIS met à jour sans toucher à ce que tu as écrit.
- **Suivi du marché :** comptes publiés, communiqués officiels, dividendes, transactions de dirigeants, déclarations politiques et alertes.
- **Rapport de la semaine :** cours, communiqués, prévisions, risques et ce qu'AEGIS ne sait pas.
- **Laboratoire :** cherche un signal dans les cours et publie aussi ce qui échoue.
- **Interfaces ouvertes :** [serveur MCP](MCP.md) pour les assistants IA, [API REST](openapi.yaml) et [ligne de commande](docs/CLI.md).
- **Mises à jour automatiques :** l'application reçoit chaque changement dont tous les contrôles sont verts, l'essaie avant de l'utiliser et revient en arrière s'il ne démarre pas.
- **Interface en français et en anglais.**

[Quoi de neuf](docs/WHATS-NEW.fr.md) · [Fonctionnement](docs/HOW-IT-WORKS.md) · [Architecture](ARCHITECTURE.md) · [Algorithme](docs/ALGORITHM.md) · [État actuel et limites](docs/STATUS.md) · [Prochaines actions](docs/ROADMAP.md) · [Toute la documentation](docs/)

## Ce que nous avons testé

| Question | Réponse |
| --- | --- |
| Une stratégie testée bat-elle une référence simple ? | **Non.** 10 testées, 10 rejetées. |
| Le sens de la prévision fait-il mieux que le hasard ? | **Non.** 50,3 % à 30 jours. AEGIS ne dit ni d'acheter ni de vendre. |
| Les fourchettes P10–P90 tiennent-elles ? | **À peu près.** La bande à 80 % a couvert de 79,7 % à 83,7 % des résultats. |

Ces tests ont eux aussi leurs limites. [Lis les résultats complets, la méthode et les réserves](docs/HOW-IT-WORKS.md#what-we-tested-and-what-failed).

## Contribuer

Essaie la démo et signale-nous un libellé ou un graphique que tu n'as pas compris : c'est déjà une vraie contribution.
Le [guide de contribution](CONTRIBUTING.md) explique le reste, de la faute de frappe à la pull request.

Tu as trouvé une faille ? Suis la [politique de sécurité](SECURITY.md), pas une issue publique.

## Licence

AEGIS est publié sous [licence MIT](LICENSE). Les composants tiers gardent [leurs propres licences](THIRD_PARTY_NOTICES.md).

Musique de la vidéo : [« Beauty Flow »](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900008) de Kevin MacLeod (incompetech.com), sous licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Extrait avec fondus et volume ajusté.

Merci à [toutes les personnes qui contribuent](https://github.com/baclava684/AEGIS-project/graphs/contributors), par du code, une question ou une expérience ratée.
