#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# AEGIS — desktop launcher
# Opens the AEGIS application if it is present (installed, or built in desktop/).
# Otherwise: starts the local server and opens the terminal in a browser, in full screen.
# AEGIS_BROWSER or AEGIS_BROWSER_MODE=1 forces the browser.
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3000}"
URL="http://localhost:${PORT}/"
LOG="${TMPDIR:-/tmp}/aegis-server.log"
if [[ "${OSTYPE:-}" == darwin* ]]; then
  DEFAULT_BROWSER_PROFILE="$HOME/Library/Application Support/AEGIS/ChromiumProfile"
else
  DEFAULT_BROWSER_PROFILE="${XDG_DATA_HOME:-$HOME/.local/share}/aegis/chromium-profile"
fi
BROWSER_PROFILE="${AEGIS_BROWSER_PROFILE:-$DEFAULT_BROWSER_PROFILE}"

cd "$ROOT_DIR"

if [ -z "${AEGIS_BROWSER:-}" ] && [ "${AEGIS_BROWSER_MODE:-0}" != "1" ]; then
  # The project folder stays the data folder: existing shortcuts find their database and vault again.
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
  # Persistent server: detached from the terminal, logged, cleanly killed when the session closes.
  nohup node src/server.js >>"$LOG" 2>&1 &
  for _ in $(seq 1 40); do
    is_up && break
    sleep 0.25
  done
fi

if ! is_up; then
  MSG="AEGIS could not start. Log: ${LOG}"
  command -v notify-send >/dev/null 2>&1 && notify-send "AEGIS" "$MSG"
  echo "$MSG" >&2
  exit 1
fi

# --start-fullscreen reproduces F11, unlike --kiosk which disables it.
# A dedicated profile prevents an already open browser instance from ignoring
# the startup options. It keeps the AEGIS settings between launches.
# AEGIS_BROWSER lets you point to a Chromium executable that is not in PATH.
mkdir -p "$BROWSER_PROFILE"
launch_fullscreen_browser() {
  local browser
  for browser in \
    "${AEGIS_BROWSER:-}" \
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

# Full-screen opening on Linux / macOS, falling back to the default browser.
# F11 is still handled natively by the browser to leave/re-enter full screen.
if ! launch_fullscreen_browser && ! launch_macos_fullscreen_browser; then
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 &
  elif command -v wslview >/dev/null 2>&1; then
    wslview "$URL" >/dev/null 2>&1 &
  else
    echo "Open your browser at: $URL"
  fi
fi
