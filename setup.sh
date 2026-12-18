#!/usr/bin/env bash
# One-time setup: AVR toolchain, simavr (pinned), the simulation host and the web UI.
# Supported: macOS (Homebrew), Debian/Ubuntu (apt), Fedora (dnf), Arch (pacman). Windows: use setup-windows.bat (WSL2).
set -euo pipefail
cd "$(dirname "$0")"
SIMAVR_REV=13d4ed32433ad7a37bb757b7e0f7dbb5373396c0
say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }
# everything this script installs system-wide is recorded here, so uninstall.sh removes only that
MANIFEST=.setup-manifest
touch "$MANIFEST"
record() { grep -qxF "$1" "$MANIFEST" || echo "$1" >> "$MANIFEST"; }
node_ok() { have node && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ]; }

say "1/4  Toolchain (avr-gcc, avr-libc, libelf, make, Node.js >= 18, Python 3, git)"
case "$(uname -s)" in
  Darwin)
    have brew || { echo "Homebrew is required: https://brew.sh"; exit 1; }
    if ! have avr-gcc; then
      brew tap | grep -qx osx-cross/avr || { brew tap osx-cross/avr; record "brew-tap osx-cross/avr"; }
      for f in avr-binutils avr-libc avr-gcc; do brew list "$f" >/dev/null 2>&1 || { brew install "$f" || { [ "$f" = avr-gcc ] && f=avr-gcc@9 && brew install "$f"; }; record "brew $f"; }; done
    fi
    brew list libelf >/dev/null 2>&1 || { brew install libelf; record "brew libelf"; }
    node_ok || { brew install node; record "brew node"; }
    have git     || { brew install git; record "brew git"; }
    have python3 || { brew install python; record "brew python"; }
    ;;
  Linux)
    grep -qi microsoft /proc/version 2>/dev/null && say "WSL detected - open http://localhost:5173 in your Windows browser"
    missing=""
    if have apt-get; then
      for pk in gcc-avr avr-libc binutils-avr libelf-dev build-essential git nodejs npm python3; do dpkg -s "$pk" >/dev/null 2>&1 || missing="$missing $pk"; done
      node_ok && missing="${missing/ nodejs/}" && missing="${missing/ npm/}"
      if [ -n "$missing" ]; then sudo apt-get update && sudo apt-get install -y $missing && for pk in $missing; do record "apt $pk"; done; fi
    elif have dnf; then
      for pk in avr-gcc avr-libc avr-binutils elfutils-libelf-devel gcc make git nodejs npm python3; do rpm -q "$pk" >/dev/null 2>&1 || missing="$missing $pk"; done
      node_ok && missing="${missing/ nodejs/}" && missing="${missing/ npm/}"
      if [ -n "$missing" ]; then sudo dnf install -y $missing && for pk in $missing; do record "dnf $pk"; done; fi
    elif have pacman; then
      for pk in avr-gcc avr-libc avr-binutils libelf base-devel git nodejs npm python; do pacman -Qi "$pk" >/dev/null 2>&1 || missing="$missing $pk"; done
      node_ok && missing="${missing/ nodejs/}" && missing="${missing/ npm/}"
      if [ -n "$missing" ]; then sudo pacman -S --needed --noconfirm $missing && for pk in $missing; do record "pacman $pk"; done; fi
    else
      echo "Unknown package manager. Please install: avr-gcc, avr-libc, avr-binutils, libelf (+headers), make, gcc, git, Node.js >= 18, Python 3."
      have avr-gcc || exit 1
    fi
    ;;
  *) echo "Unsupported OS. On Windows use setup-windows.bat (it installs everything inside WSL2)."; exit 1;;
esac
have avr-gcc || { echo "avr-gcc still not on PATH"; exit 1; }
node_ok || { echo "Node.js >= 18 is required (found: $(node -v 2>/dev/null || echo none)). Install a current Node, e.g. with nvm: https://github.com/nvm-sh/nvm"; exit 1; }
have python3 || have python || { echo "Python 3 is required for the terminal panel."; exit 1; }

say "2/4  simavr $SIMAVR_REV (AVR core)"
mkdir -p vendor
[ -d vendor/simavr/.git ] || git clone https://github.com/buserror/simavr.git vendor/simavr
git -C vendor/simavr fetch -q origin "$SIMAVR_REV" 2>/dev/null || true
git -C vendor/simavr checkout -q "$SIMAVR_REV"
make -C vendor/simavr/simavr -j"$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)"

say "3/4  Simulation host"
make -C simhost clean >/dev/null
make -C simhost

say "4/4  Web UI (npm install builds the bundle)"
npm install --no-audit --no-fund

say "Done. Start with:  ./start.sh"
