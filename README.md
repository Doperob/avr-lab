# AVR Lab – ATmega1284P simulator (THIS IS VIBE CODED IF THERE ARE ISSUES PLEASE MAKE AN ISSUE SO THAT IT CAN BE FIXED)

Compile and run the C code of the microcontroller course **without the kit**: a cycle-accurate ATmega1284P (20 MHz)
in your browser, a virtual breadboard that is wired like the course board, an HD44780 LCD, rotary encoder, button,
LED, servo, L293D + DC motor + light barrier, a register inspector, a logic analyzer and a debugger.

Everything runs **locally** (server binds to 127.0.0.1 only).

## Install

| System | How |
|---|---|
| **macOS** | `./setup.sh` (uses Homebrew: `osx-cross/avr` tap, libelf, Node, Python) then `./start.sh` |
| **Linux** (Debian/Ubuntu, Fedora, Arch) | `./setup.sh` (uses apt / dnf / pacman; asks for sudo) then `./start.sh` |
| **Windows 10/11** | double-click **`setup-windows.bat`**, then **`start-windows.bat`** (details below) |

Needs Node.js ≥ 18, Python 3, git; `setup.sh` installs what is missing and records it in `.setup-manifest` for the uninstaller.

### Windows (via WSL2)

AVR Lab is a Linux program (simavr, avr-gcc, a real terminal). On Windows it runs inside **WSL2** – a real Linux that ships with Windows – and you use it from your normal Windows browser.

1. Once: open PowerShell **as Administrator** and run `wsl --install -d Ubuntu`, restart, and finish the Ubuntu user setup. (`setup-windows.bat` tells you this if WSL is missing.)
2. Double-click `setup-windows.bat`. It copies AVR Lab to `~/avr-lab` inside Ubuntu and installs everything there.
3. Double-click `start-windows.bat` and keep the window open. The browser opens `http://localhost:5173`.
4. In the app press 📂 and pick your course folder: type the Windows path (`C:\Users\you\2026-27-avr`) or use the drive buttons.

Tips: the repository works from `C:\...` but is faster inside Linux (`git clone` it into `~/` in the Ubuntu terminal). If you cloned it on Windows, `makefile`/`avr_makefile` often have CRLF line endings that Linux `make` rejects; AVR Lab detects this and builds from a converted temporary copy (and tells you how to fix it permanently with `git config core.autocrlf input`).
A native Windows build without WSL is not provided (simavr, the pty terminal and the makefiles are POSIX).

### Use your course repo

Start the app and choose your repository folder with the 📂 button (or `./start.sh --workspace ~/path/to/2026-27-avr`).
Nothing is copied or written into the repo: the file tree works directly on your files; boards and settings live in `~/.avrlab`.

* Click a folder → its code opens; the folder becomes the project and the board of the script that belongs to it is loaded (01–03 basic setup, 04–06 + button, 07–10 + encoder, 11 + servo, 12–14 + LCD, 15 + motor).
* **▶ Run** runs `make` with your own makefile (`avr_makefile` included) and simulates `p.elf`. The selector next to it can run the lecturer's `s.elf` or any other `.elf` directly.
* The **terminal** is a real shell in the project folder (`make`, `make show`, `make clean`).
* Without a makefile the course flags are used: `avr-gcc -mmcu=atmega1284p -DF_CPU=20000000UL -gdwarf-2 -Os -funsigned-char -funsigned-bitfields -fshort-enums -Wall -Wstrict-prototypes -std=gnu11` (all `*.c` + `lib*.a`).

## Using it

1. Pause with the big **⏸ Pause** button or `Space`; step with `F10`.
2. **Breadboard**: Interact mode (click the button, drag/scroll the encoder, drag the trimmer, hover holes for nets and voltages) and Edit mode (parts, freely routed wires, `Esc` = done). Boards of the script + **Save board…** for your own.
3. **Live**, or **Board + Live** to see both at once: LCD, servo, motor (disc turns), pin states.
4. **Registers**, **Logic analyzer**, **Disassembly**, **Memory**, **breakpoints** (click the gutter).
5. Bottom: **Terminal**, **Build** log, **Simulator** messages (LCD timing violations, ...), **Circuit checks** (supply, crystal, LED without resistor, shorts ...).

## Uninstall

```bash
./uninstall.sh --dry-run     # show what would be removed
./uninstall.sh               # interactive
```

Removes node_modules, the simavr build (`vendor/`), the simulation host binary and the UI bundle. `setup.sh` records every
system package *it* installed in `.setup-manifest`; only those are removed (Homebrew/apt), in reverse order, and tools you
already had are never touched. Node.js/git are only removed if you answer yes explicitly. Your saved boards in `~/.avrlab` are kept unless you say otherwise; your course repo is never touched. With `--clean-workspace DIR` the `circuit.json`/`p.map` files AVR Lab wrote into your
course repo are deleted too. `./uninstall.sh --yes` runs without questions but still keeps `~/.avrlab` and the app folder.

## Using it

1. Pick a project, press **Build & Run** (Ctrl/Cmd+Enter). Compiler warnings/errors appear in the editor and the Build tab.
2. **Breadboard** tab → click the button, click the left/right half of the encoder (or mouse wheel), Shift+click latches the button. Hover any hole to see its net and voltage.
3. **Edit** mode lets you build any circuit: parts, resistor values, wires, rotate, undo. Presets: *Course board* (full schematic of script chapter 4.1), *Empty*, *Course board + motor driver*.
4. **Live**: LCD, servo angle from the measured pulse width, motor, state of all 32 port pins (PWM duty shown).
5. **Registers**: all I/O registers with bit names, decoded timer prescaler/mode, SREG, R0–R31, flashes on change.
6. **Logic analyzer**: cycle-exact edges of any pins, click twice to measure Δt / frequency.
7. **Debugger**: breakpoints (gutter or disassembly), single-step, current line highlighted, disassembly (`make show`), SRAM viewer.
8. **Circuit checks** (bottom): missing supply on the chip, crystal/caps, LED without resistor (burn-out), short circuits, 40 mA pin limit, floating inputs.
   **Simulator** messages (bottom): LCD timing violations – E pulse < 450 ns, RS/RW setup < 140 ns, cycle < 1 µs, command while busy, access before the 15 ms power-up.

## Architecture (what is a library, what is mine)

| Part | Technology |
|---|---|
| AVR core + peripherals | **simavr** (pinned commit, built by setup.sh) |
| Compiler | **avr-gcc / avr-libc** with the course flags |
| `simhost/simhost.c` | thin C wrapper on libsimavr: pins, edge log, scheduled inputs, HD44780 model (needs synchronous reads), breakpoints, real-time throttling |
| Server | Node.js + `ws` |
| Editor | **CodeMirror 6** |
| LCD / servo graphics | **@wokwi/elements** (real HD44780 font) |
| Register names | generated from avr-libc's `iom1284p.h` (`tools/gen-regs.mjs`) |
| Breadboard, netlist, DC solver | own code (`web/src/model`) – no library covers the course board |

## Tests

```bash
npm test          # host (timing/LCD/servo/interrupts on test programs) + circuit model (all boards of the script)
npm run test:ui   # whole UI bundle in jsdom against the live server and simulator
AVR_REPO=~/2026-27-avr node test/repo.run.mjs   # runs every lecturer s.elf of your repo through the whole app
```

## Limits (be aware)

* Analog behaviour is a DC approximation (pull-ups, dividers, LED current, contrast). Contact bounce is modelled as a first-order RC from the actual circuit; there is no general transient simulation.
* The simulator trusts the 20 MHz clock; fuses, JTAG, bootloader and the programmer are not simulated.
* PWM modes follow simavr (normal, CTC, fast PWM verified here; check phase-correct modes against real hardware before relying on them).
* Cycle timestamps of pin edges are accurate to the start of the instruction that causes them (±1–2 cycles = 50–100 ns).
* The motor chapter of the script was not part of the PDF used to build this; the motor preset uses my own pin choice (PD4 enable, PC0/PC1 direction, PD6 tachometer) – change the wires to match your lab sheet.
* The UI was developed and tested without a real browser (jsdom smoke test + manual-style API tests). If something looks wrong in your browser, the console object `window.avrlab` exposes the state.
