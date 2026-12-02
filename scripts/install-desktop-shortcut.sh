#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Méridien — installateur de raccourci bureau
#
# Installe, pour l'utilisateur courant :
#   1. l'icône dans ~/.local/share/icons/hicolor/512x512/apps/meridien.png
#   2. l'entrée de menu dans ~/.local/share/applications/meridien.desktop
#   3. le raccourci sur le Bureau (détection FR « Bureau » / EN « Desktop »)
#
# Usage :  bash scripts/install-desktop-shortcut.sh
#          bash scripts/install-desktop-shortcut.sh --uninstall
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ICON_SRC="${ROOT_DIR}/assets/icons/icon-512.png"
LAUNCHER="${ROOT_DIR}/scripts/meridien-desktop.sh"
ICON_DST="${HOME}/.local/share/icons/hicolor/512x512/apps/meridien.png"
APP_DST="${HOME}/.local/share/applications/meridien.desktop"

# Bureau de l'utilisateur : xdg-user-dir si présent, sinon dossiers usuels (FR puis EN)
desktop_dir() {
  if command -v xdg-user-dir >/dev/null 2>&1; then
    local dir
    dir="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
    if [ -n "$dir" ] && [ "$dir" != "$HOME" ]; then printf '%s\n' "$dir"; return; fi
  fi
  for candidate in "${HOME}/Bureau" "${HOME}/Desktop" "${HOME}/Bureau/"; do
    if [ -d "$candidate" ]; then printf '%s\n' "${candidate%/}"; return; fi
  done
  printf '%s\n' "${HOME}/Desktop"
}

DESKTOP_DIR="$(desktop_dir)"

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "${APP_DST}" "${DESKTOP_DIR}/Meridien.desktop" "${ICON_DST}"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
  echo "Raccourci Méridien supprimé."
  exit 0
fi

command -v node >/dev/null 2>&1 || { echo "Node.js est requis (node introuvable dans le PATH)." >&2; exit 1; }
[ -f "$ICON_SRC" ] || { echo "Icône manquante : $ICON_SRC" >&2; exit 1; }

mkdir -p "$(dirname "$ICON_DST")" "$(dirname "$APP_DST")" "$DESKTOP_DIR"
chmod +x "$LAUNCHER"
cp "$ICON_SRC" "$ICON_DST"

render_entry() {
  sed -e "s|__EXEC__|${LAUNCHER}|g" -e "s|__ICON__|${ICON_DST}|g" "${ROOT_DIR}/assets/desktop/Meridien.desktop"
}

render_entry > "$APP_DST"
chmod +x "$APP_DST"
render_entry > "${DESKTOP_DIR}/Meridien.desktop"
chmod +x "${DESKTOP_DIR}/Meridien.desktop"

# GNOME/Nautilus exige la confiance explicite pour lancer un .desktop depuis le Bureau
if command -v gio >/dev/null 2>&1; then
  gio set "${DESKTOP_DIR}/Meridien.desktop" metadata::trusted true >/dev/null 2>&1 || true
fi
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "${HOME}/.local/share/icons/hicolor" >/dev/null 2>&1 || true

echo "Raccourci installé :"
echo "  • Bureau        : ${DESKTOP_DIR}/Meridien.desktop"
echo "  • Menu d'applis : ${APP_DST}"
echo "  • Icône         : ${ICON_DST}"
echo
echo "Double-cliquez sur « Méridien » : le serveur démarre et le terminal s'ouvre sur http://localhost:3000/"
