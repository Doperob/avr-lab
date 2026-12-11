#!/usr/bin/env bash
# Usage: ./start.sh [--workspace DIR] [--port N]
#   --workspace  folder whose sub-folders are your projects (e.g. your course repo "Code_avr")
cd "$(dirname "$0")"
[ -x simhost/simhost ] && [ -d node_modules ] || { echo "Run ./setup.sh first."; exit 1; }
PORT=5173; prev=""; for a in "$@"; do [ "$prev" = "--port" ] && PORT="$a"; prev="$a"; done
( sleep 1; (command -v open >/dev/null && open "http://localhost:$PORT") || (command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT") || true ) >/dev/null 2>&1 &
exec node server/server.js "$@"
