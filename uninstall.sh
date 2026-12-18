#!/usr/bin/env bash
# Removes everything AVR Lab installed.
#   ./uninstall.sh                 interactive (asks before every destructive step)
#   ./uninstall.sh --dry-run       only print what would be done
#   ./uninstall.sh --yes           no questions: removes generated files and what setup.sh recorded;
#                                  keeps ~/.avrlab (your saved boards) and the app folder itself
#   ./uninstall.sh --clean-workspace DIR   also delete circuit.json / p.map that AVR Lab wrote into DIR's projects
set -uo pipefail
cd "$(dirname "$0")"
[ -f server/server.js ] && [ -f simhost/simhost.c ] || { echo "Run this from inside the avr-lab folder."; exit 1; }

YES=0; DRY=0; WS=""
while [ $# -gt 0 ]; do case "$1" in
  --yes) YES=1;; --dry-run) DRY=1;; --clean-workspace) WS="${2:-}"; shift;;
  -h|--help) sed -n 2,9p "$0"; exit 0;; *) echo "unknown option $1"; exit 1;; esac; shift; done

say()  { printf '\033[1m==> %s\033[0m\n' "$*"; }
run()  { if [ $DRY = 1 ]; then echo "   [dry-run] $*"; else eval "$@"; fi; }
ask()  { [ $DRY = 1 ] && return 0; [ $YES = 1 ] && return 0; read -r -p "$1 [y/N] " a; [[ "$a" =~ ^[Yy]$ ]]; }
askno(){ [ $DRY = 1 ] && return 0; [ $YES = 1 ] && return 1; read -r -p "$1 [y/N] " a; [[ "$a" =~ ^[Yy]$ ]]; }   # --yes never says yes to these

say "1/5  Stop the simulator server"
pids=$(pgrep -f "node server/server.js" 2>/dev/null || true)
[ -n "$pids" ] && { echo "   stopping: $pids"; run "kill $pids 2>/dev/null; pkill -f simhost/simhost 2>/dev/null; true"; } || echo "   not running"

say "2/5  Generated files inside this folder"
for item in node_modules vendor simhost/simhost web/dist examples/*/p.elf examples/*/p.map .setup-manifest.bak; do
  for f in $item; do [ -e "$f" ] && { [ $DRY = 1 ] || echo "   rm $f"; run "rm -rf '$f'"; }; done
done

say "3/5  Your data (boards you saved, settings) - your course repo itself is never touched"
if [ -d "$HOME/.avrlab" ]; then
  askno "   Delete ~/.avrlab ? THIS REMOVES YOUR SAVED BOARDS" && run "rm -rf \"$HOME/.avrlab\"" || echo "   kept ~/.avrlab"
else echo "   none"; fi
if [ -d projects ]; then askno "   Delete the old projects/ folder of version 1 ?" && run "rm -rf projects" || echo "   kept projects/"; fi
if [ -n "$WS" ]; then
  if [ -d "$WS" ]; then
    echo "   cleaning AVR Lab files in $WS"
    for f in "$WS"/*/circuit.json "$WS"/*/p.map; do [ -e "$f" ] && { echo "   rm $f"; run "rm -f '$f'"; }; done
  else echo "   workspace $WS not found"; fi
fi

say "4/5  System packages installed by setup.sh"
if [ -s .setup-manifest ]; then
  echo "   recorded by setup.sh:"; sed 's/^/     /' .setup-manifest
  # reverse order (packages first, tap last); general-purpose tools are never removed without an explicit "y"
  while read -r kind what <&3; do   # fd 3 keeps stdin free for the questions
    case "$what" in node|nodejs|npm|git|build-essential|base-devel|make|gcc|python|python3) q=askno;; *) q=ask;; esac
    case "$kind" in
      brew)     $q "   brew uninstall $what ?" && run "brew uninstall --ignore-dependencies $what" ;;
      brew-tap) $q "   brew untap $what ?"     && run "brew untap $what" ;;
      apt)      $q "   sudo apt-get remove $what ?" && run "sudo apt-get remove -y $what" ;;
      dnf)      $q "   sudo dnf remove $what ?" && run "sudo dnf remove -y $what" ;;
      pacman)   $q "   sudo pacman -Rns $what ?" && run "sudo pacman -Rns --noconfirm $what" ;;
    esac
  done 3< <(awk '{a[NR]=$0} END{for(i=NR;i>0;i--)print a[i]}' .setup-manifest)
  [ $DRY = 0 ] && : > .setup-manifest
else
  echo "   nothing recorded - setup.sh did not install any system package (they were already there), so none are removed."
  if [ $YES = 0 ] && [ $DRY = 0 ] && command -v brew >/dev/null 2>&1; then
    echo "   (If an older setup.sh installed avr-gcc for you and you want it gone, run manually:"
    echo "      brew uninstall avr-gcc avr-libc avr-binutils libelf && brew untap osx-cross/avr )"
  fi
fi

say "5/5  This folder"
if askno "   Delete the AVR Lab folder itself ($PWD) ?"; then
  [ $DRY = 1 ] && echo "   [dry-run] rm -rf $PWD" || { d="$PWD"; cd ..; rm -rf "$d"; echo "   deleted"; }
else echo "   kept (delete it manually when you like)"; fi
echo
echo "Done. Browser data (last project, tab) lives in localStorage for http://localhost:5173 - clear it via the browser's site settings if you care."
