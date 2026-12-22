#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# AEGIS — lanceur bureau
# Ouvre l'application AEGIS si elle est présente (installée ou construite dans desktop/).
# Sinon : démarre le serveur local et ouvre le terminal dans un navigateur, en plein écran.
# MERIDIEN_BROWSER ou AEGIS_BROWSER_MODE=1 force le navigateur.
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3000}"
URL="http://localhost:${PORT}/"
LOG="${TMPDIR:-/tmp}/meridien-server.log"
if [[ "${OSTYPE:-}" == darwin* ]]; then
  DEFAULT_BROWSER_PROFILE="$HOME/Library/Application Support/Meridien/ChromiumProfile"
else
  DEFAULT_BROWSER_PROFILE="${XDG_DATA_HOME:-$HOME/.local/share}/meridien/chromium-profile"
fi
BROWSER_PROFILE="${MERIDIEN_BROWSER_PROFILE:-$DEFAULT_BROWSER_PROFILE}"

cd "$ROOT_DIR"

if [ -z "${MERIDIEN_BROWSER:-}" ] && [ "${AEGIS_BROWSER_MODE:-0}" != "1" ]; then
  # Le dossier du projet reste le dossier de données : les raccourcis existants retrouvent leur base et leur vault.
  export AEGIS_HOME="${AEGIS_HOME:-$ROOT_DIR}"
  for app in /opt/AEGIS/aegis /Applications/AEGIS.app/Contents/MacOS/AEGIS; do
    [ -x "$app" ] && exec "$app"
  done
  if [ -x "$ROOT_DIR/desktop/node_modules/electron/dist/electron" ]; then
    exec "$ROOT_DIR/desktop/node_modules/electron/dist/electron" "$ROOT_DIR/desktop"
  fi
fi

is_up() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1
  else
    node -e "const r=require('http').get('http://127.0.0.1:${PORT}/health',s=>process.exit(s.statusCode===200?0:1));r.on('error',()=>process.exit(1));r.setTimeout(2000,()=>process.exit(1));" >/dev/null 2>&1
  fi
}

if ! is_up; then
  # Serveur persistant : détaché du terminal, journalisé, tué proprement à la fermeture de session.
  nohup node src/server.js >>"$LOG" 2>&1 &
  for _ in $(seq 1 40); do
    is_up && break
    sleep 0.25
  done
fi

if ! is_up; then
  MSG="AEGIS n'a pas pu démarrer. Journal : ${LOG}"
  command -v notify-send >/dev/null 2>&1 && notify-send "AEGIS" "$MSG"
  echo "$MSG" >&2
  exit 1
fi

# --start-fullscreen reproduit F11, contrairement à --kiosk qui le désactive.
# Un profil dédié empêche une instance déjà ouverte du navigateur d'ignorer
# les options de démarrage. Il conserve les réglages d’AEGIS entre les lancements.
# MERIDIEN_BROWSER permet d'indiquer un exécutable Chromium non présent dans PATH.
mkdir -p "$BROWSER_PROFILE"
launch_fullscreen_browser() {
  local browser
  for browser in \
    "${MERIDIEN_BROWSER:-}" \
    google-chrome google-chrome-stable chromium chromium-browser \
    microsoft-edge microsoft-edge-stable brave-browser brave vivaldi-stable vivaldi; do
    if [ -n "$browser" ] && command -v "$browser" >/dev/null 2>&1; then
      "$browser" \
        --user-data-dir="$BROWSER_PROFILE" \
        --no-first-run --no-default-browser-check \
        --start-maximized --start-fullscreen --new-window "$URL" >/dev/null 2>&1 &
      return 0
    fi
  done
  return 1
}

launch_macos_fullscreen_browser() {
  command -v open >/dev/null 2>&1 || return 1
  local app
  for app in "Google Chrome" "Chromium" "Microsoft Edge" "Brave Browser" "Vivaldi"; do
    if open -Ra "$app" >/dev/null 2>&1; then
      open -n -a "$app" "$URL" --args \
        --user-data-dir="$BROWSER_PROFILE" \
        --no-first-run --no-default-browser-check \
        --start-maximized --start-fullscreen --new-window >/dev/null 2>&1 &
      return 0
    fi
  done
  return 1
}

# Ouverture plein écran sous Linux / macOS, avec repli sur le navigateur par défaut.
# F11 reste géré nativement par le navigateur pour quitter/réactiver le plein écran.
if ! launch_fullscreen_browser && ! launch_macos_fullscreen_browser; then
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 &
  elif command -v wslview >/dev/null 2>&1; then
    wslview "$URL" >/dev/null 2>&1 &
  else
    echo "Ouvrez votre navigateur sur : $URL"
  fi
fi
