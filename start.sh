#!/usr/bin/env bash
# Usage: ./start.sh [--workspace DIR] [--port N] [--no-browser]
#   --workspace  folder whose sub-folders are your projects (your course repo); can also be chosen in the app
cd "$(dirname "$0")"
[ -x simhost/simhost ] && [ -d node_modules ] || { echo "Run ./setup.sh first."; exit 1; }
PORT=5173; OPEN=1; args=(); prev=""
for a in "$@"; do
  case "$a" in --no-browser) OPEN=0; prev="$a"; continue;; esac
  [ "$prev" = "--port" ] && PORT="$a"; args+=("$a"); prev="$a"
done
open_url() {
  if grep -qi microsoft /proc/version 2>/dev/null; then cmd.exe /c start "" "$1" >/dev/null 2>&1 || true      # WSL: Windows browser
  elif command -v open >/dev/null 2>&1; then open "$1"                                                         # macOS
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1"; fi                                            # Linux
}
[ "$OPEN" = 1 ] && ( sleep 1; open_url "http://localhost:$PORT" ) >/dev/null 2>&1 &
exec node server/server.js "${args[@]}"
