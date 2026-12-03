#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Méridien — lanceur bureau
# Démarre le serveur local si nécessaire, puis ouvre le terminal en plein
# écran dans un navigateur compatible. Aucune dépendance externe, idempotent.
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3000}"
URL="http://localhost:${PORT}/"
LOG="${TMPDIR:-/tmp}/meridien-server.log"

cd "$ROOT_DIR"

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
  MSG="Méridien n'a pas pu démarrer. Journal : ${LOG}"
  command -v notify-send >/dev/null 2>&1 && notify-send "Méridien" "$MSG"
  echo "$MSG" >&2
  exit 1
fi

# --start-fullscreen reproduit F11, contrairement à --kiosk qui le désactive.
# MERIDIEN_BROWSER permet d'indiquer un exécutable Chromium non présent dans PATH.
launch_fullscreen_browser() {
  local browser
  for browser in \
    "${MERIDIEN_BROWSER:-}" \
    google-chrome google-chrome-stable chromium chromium-browser \
    microsoft-edge microsoft-edge-stable brave-browser vivaldi-stable; do
    if [ -n "$browser" ] && command -v "$browser" >/dev/null 2>&1; then
      "$browser" --start-fullscreen --new-window "$URL" >/dev/null 2>&1 &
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
      open -a "$app" "$URL" --args --start-fullscreen --new-window >/dev/null 2>&1 &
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
