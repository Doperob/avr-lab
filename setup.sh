#!/usr/bin/env bash
# One-time setup: AVR toolchain, simavr (pinned), the simulation host and the web UI.
set -euo pipefail
cd "$(dirname "$0")"
SIMAVR_REV=13d4ed32433ad7a37bb757b7e0f7dbb5373396c0
say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }
# everything this script installs system-wide is recorded here, so uninstall.sh removes only that
MANIFEST=.setup-manifest
touch "$MANIFEST"
record() { grep -qxF "$1" "$MANIFEST" || echo "$1" >> "$MANIFEST"; }

say "1/4  Toolchain (avr-gcc, avr-libc, libelf, Node.js, git)"
case "$(uname)" in
  Darwin)
    have brew || { echo "Homebrew is required: https://brew.sh"; exit 1; }
    if ! have avr-gcc; then
      brew tap | grep -qx osx-cross/avr || { brew tap osx-cross/avr; record "brew-tap osx-cross/avr"; }
      for f in avr-binutils avr-libc avr-gcc; do brew list "$f" >/dev/null 2>&1 || { brew install "$f" || { [ "$f" = avr-gcc ] && f=avr-gcc@9 && brew install "$f"; }; record "brew $f"; }; done
    fi
    brew list libelf >/dev/null 2>&1 || { brew install libelf; record "brew libelf"; }
    have node || { brew install node; record "brew node"; }
    have git  || { brew install git; record "brew git"; }
    ;;
  Linux)
    need=""
    have avr-gcc || need="$need gcc-avr avr-libc binutils-avr"
    have node    || need="$need nodejs npm"
    have git     || need="$need git"
    have make    || need="$need build-essential"
    dpkg -s libelf-dev >/dev/null 2>&1 || need="$need libelf-dev"
    if [ -n "$need" ]; then
      if have apt-get; then sudo apt-get update && sudo apt-get install -y $need && for pk in $need; do record "apt $pk"; done
      else echo "Please install: $need (and libelf development files)"; exit 1; fi
    fi
    ;;
  *) echo "Unsupported OS. On Windows use WSL2 (Ubuntu) and run this script there."; exit 1;;
esac
have avr-gcc || { echo "avr-gcc still not on PATH"; exit 1; }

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
