# Earlier shortcuts

The desktop application is described in [docs/DESKTOP.md](../../docs/DESKTOP.md): it creates its installer, icon and shortcut.

The files of this folder remain for shortcuts that are already installed. They open the application if it is present, with the data
of this project. Otherwise they start the server and open a browser as described below (`AEGIS_BROWSER_MODE=1` forces it).

The logo and icon are in `assets/icons/` (`logo.svg` master, `icon-512.png`, `favicon.ico`).
The shortcut points to the local server: it starts `src/server.js`, then opens a new full-screen browser window when a compatible browser is detected (Chrome, Chromium, Edge, Brave or Vivaldi).

The launcher uses the browser's standard full screen, **not kiosk mode**: **F11** therefore always lets you leave full screen and return to it. If no compatible browser is detected, the default browser is opened normally and F11 remains available manually.

A dedicated, persistent Chromium profile prevents an already open browser instance from ignoring the launch options. AEGIS preferences and session are kept between launches, separately from your usual browsing:

- Linux: `${XDG_DATA_HOME:-~/.local/share}/aegis/chromium-profile`;
- macOS: `~/Library/Application Support/AEGIS/ChromiumProfile`;
- Windows: `%LOCALAPPDATA%\AEGIS\ChromiumProfile`.

## Linux (recommended)

```bash
bash scripts/install-desktop-shortcut.sh          # installs Desktop + application menu
bash scripts/install-desktop-shortcut.sh --uninstall
```

The installer detects the Desktop (`~/Bureau`, `~/Desktop` or `xdg-user-dir DESKTOP`),
copies the icon to `~/.local/share/icons/hicolor/512x512/apps/aegis.png`
and installs the `aegis.desktop` entry (marked as "trusted" for GNOME).

If the browser executable is not in the `PATH`, it can be given explicitly:

```bash
AEGIS_BROWSER=/chemin/vers/chromium npm run desktop:browser:browser
```

On Linux and macOS, `AEGIS_BROWSER_PROFILE` also lets you replace the path of the dedicated profile.

## Windows

1. Copy `assets/icons/favicon.ico` to `%LOCALAPPDATA%\AEGIS\aegis.ico`.
2. Right-click `assets/desktop/AEGIS.bat` → *Send to* → *Desktop (create shortcut)*.
3. Shortcut properties → *Change Icon* → select `aegis.ico`.

`AEGIS.url` is an alternative: an Internet shortcut with a custom icon.

On Windows, `scripts/aegis-windows-fullscreen.ps1` first looks for the default Chromium browser (including Brave), then in the usual installation locations. After its dedicated window opens, it sends it the native **F11** key instead of relying on `--start-fullscreen`. Kiosk mode is never enabled, so F11 remains usable. The script uses only PowerShell and the Windows libraries already present; it downloads nothing.

## macOS

```bash
chmod +x scripts/aegis-desktop.sh
./scripts/aegis-desktop.sh            # manual test
```

For a real shortcut: Automator → *Application* → *Run Shell Script* →
`/chemin/vers/AEGIS/scripts/aegis-desktop.sh`, then replace the application
icon with `assets/icons/icon-512.png` (Copy/Paste in *Get Info*).
