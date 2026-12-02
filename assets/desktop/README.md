# Raccourci bureau — Méridien

Le logo et l'icône sont dans `assets/icons/` (`logo.svg` maître, `icon-512.png`, `favicon.ico`).
Le raccourci pointe sur le serveur local : il démarre `src/server.js` puis ouvre le navigateur.

## Linux (recommandé)

```bash
bash scripts/install-desktop-shortcut.sh          # installe Bureau + menu d'applications
bash scripts/install-desktop-shortcut.sh --uninstall
```

L'installateur détecte le Bureau (`~/Bureau`, `~/Desktop` ou `xdg-user-dir DESKTOP`),
copie l'icône dans `~/.local/share/icons/hicolor/512x512/apps/meridien.png`
et installe l'entrée `meridien.desktop` (marquée « de confiance » pour GNOME).

## Windows

1. Copier `assets/icons/favicon.ico` vers `%LOCALAPPDATA%\Meridien\meridien.ico`.
2. Clic droit sur `assets/desktop/Meridien.bat` → *Envoyer vers* → *Bureau (créer un raccourci)*.
3. Propriétés du raccourci → *Changer d'icône* → sélectionner `meridien.ico`.

`Meridien.url` est une alternative : raccourci Internet avec icône personnalisée.

## macOS

```bash
chmod +x scripts/meridien-desktop.sh
./scripts/meridien-desktop.sh            # test manuel
```

Pour un vrai raccourci : Automator → *Application* → *Exécuter un script shell* →
`/chemin/vers/Projet-Vantex/scripts/meridien-desktop.sh`, puis remplacer l'icône de
l'application par `assets/icons/icon-512.png` (Copier/Coller dans *Lire les informations*).
