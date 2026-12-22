# Raccourcis historiques

L'application de bureau est décrite dans [docs/DESKTOP.md](../../docs/DESKTOP.md) : installeur, icône et raccourci sont créés par elle.

Les fichiers de ce dossier restent pour les raccourcis déjà installés. Ils ouvrent l'application si elle est présente, avec les données
de ce projet. Sinon, ils démarrent le serveur et ouvrent un navigateur comme décrit ci-dessous (`AEGIS_BROWSER_MODE=1` l'impose).

Le logo et l'icône sont dans `assets/icons/` (`logo.svg` maître, `icon-512.png`, `favicon.ico`).
Le raccourci pointe sur le serveur local : il démarre `src/server.js` puis ouvre une nouvelle fenêtre du navigateur en plein écran lorsqu'un navigateur compatible est détecté (Chrome, Chromium, Edge, Brave ou Vivaldi).

Le lanceur utilise le plein écran standard du navigateur, **pas le mode kiosque** : **F11** permet donc toujours de quitter le plein écran, puis d'y revenir. Si aucun navigateur compatible n'est détecté, le navigateur par défaut est ouvert normalement et F11 reste disponible manuellement.

Un profil Chromium dédié et persistant empêche une instance déjà ouverte du navigateur d'ignorer les options de démarrage. Les préférences et la session d’AEGIS sont conservées entre les lancements, séparément de votre navigation habituelle :

- Linux : `${XDG_DATA_HOME:-~/.local/share}/meridien/chromium-profile` ;
- macOS : `~/Library/Application Support/Meridien/ChromiumProfile` ;
- Windows : `%LOCALAPPDATA%\Meridien\ChromiumProfile`.

## Linux (recommandé)

```bash
bash scripts/install-desktop-shortcut.sh          # installe Bureau + menu d'applications
bash scripts/install-desktop-shortcut.sh --uninstall
```

L'installateur détecte le Bureau (`~/Bureau`, `~/Desktop` ou `xdg-user-dir DESKTOP`),
copie l'icône dans `~/.local/share/icons/hicolor/512x512/apps/meridien.png`
et installe l'entrée `meridien.desktop` (marquée « de confiance » pour GNOME).

Si l'exécutable du navigateur n'est pas dans le `PATH`, il peut être indiqué explicitement :

```bash
MERIDIEN_BROWSER=/chemin/vers/chromium npm run desktop:browser
```

Sous Linux et macOS, `MERIDIEN_BROWSER_PROFILE` permet également de remplacer le chemin du profil dédié.

## Windows

1. Copier `assets/icons/favicon.ico` vers `%LOCALAPPDATA%\Meridien\meridien.ico`.
2. Clic droit sur `assets/desktop/Meridien.bat` → *Envoyer vers* → *Bureau (créer un raccourci)*.
3. Propriétés du raccourci → *Changer d'icône* → sélectionner `meridien.ico`.

`Meridien.url` est une alternative : raccourci Internet avec icône personnalisée.

Sous Windows, `scripts/meridien-windows-fullscreen.ps1` recherche d'abord le navigateur Chromium par défaut (dont Brave), puis dans les emplacements d'installation usuels. Après l'ouverture de sa fenêtre dédiée, il lui envoie la touche **F11** native au lieu de dépendre de `--start-fullscreen`. Le mode kiosque n'est jamais activé et F11 reste donc utilisable. Le script utilise uniquement PowerShell et les bibliothèques Windows déjà présentes ; il ne télécharge rien.

## macOS

```bash
chmod +x scripts/meridien-desktop.sh
./scripts/meridien-desktop.sh            # test manuel
```

Pour un vrai raccourci : Automator → *Application* → *Exécuter un script shell* →
`/chemin/vers/Meridien/scripts/meridien-desktop.sh`, puis remplacer l'icône de
l'application par `assets/icons/icon-512.png` (Copier/Coller dans *Lire les informations*).
