#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# AEGIS — desktop shortcut installer
#
# Installs, for the current user:
#   1. the icon in ~/.local/share/icons/hicolor/512x512/apps/aegis.png
#   2. the menu entry in ~/.local/share/applications/aegis.desktop
#   3. the shortcut on the Desktop (detects FR "Bureau" / EN "Desktop")
#
# Usage:   bash scripts/install-desktop-shortcut.sh
#          bash scripts/install-desktop-shortcut.sh --uninstall
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ICON_SRC="${ROOT_DIR}/assets/icons/icon-512.png"
LAUNCHER="${ROOT_DIR}/scripts/aegis-desktop.sh"
ICON_DST="${HOME}/.local/share/icons/hicolor/512x512/apps/aegis.png"
APP_DST="${HOME}/.local/share/applications/aegis.desktop"

# User's desktop: xdg-user-dir if present, otherwise the usual folders (FR then EN)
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
  rm -f "${APP_DST}" "${DESKTOP_DIR}/AEGIS.desktop" "${ICON_DST}"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
  echo "AEGIS shortcut removed."
  exit 0
fi

command -v node >/dev/null 2>&1 || { echo "Node.js is required (node not found in PATH)." >&2; exit 1; }
[ -f "$ICON_SRC" ] || { echo "Missing icon: $ICON_SRC" >&2; exit 1; }

mkdir -p "$(dirname "$ICON_DST")" "$(dirname "$APP_DST")" "$DESKTOP_DIR"
chmod +x "$LAUNCHER"
cp "$ICON_SRC" "$ICON_DST"

render_entry() {
  sed -e "s|__EXEC__|${LAUNCHER}|g" -e "s|__ICON__|${ICON_DST}|g" "${ROOT_DIR}/assets/desktop/AEGIS.desktop"
}

render_entry > "$APP_DST"
chmod +x "$APP_DST"
render_entry > "${DESKTOP_DIR}/AEGIS.desktop"
chmod +x "${DESKTOP_DIR}/AEGIS.desktop"

# GNOME/Nautilus requires explicit trust to launch a .desktop from the Desktop
if command -v gio >/dev/null 2>&1; then
  gio set "${DESKTOP_DIR}/AEGIS.desktop" metadata::trusted true >/dev/null 2>&1 || true
fi
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "${HOME}/.local/share/icons/hicolor" >/dev/null 2>&1 || true

echo "Shortcut installed:"
echo "  • Desktop       : ${DESKTOP_DIR}/AEGIS.desktop"
echo "  • App menu      : ${APP_DST}"
echo "  • Icon          : ${ICON_DST}"
echo
echo "Double-click \"AEGIS\": the server starts and the terminal opens at http://localhost:3000/"
