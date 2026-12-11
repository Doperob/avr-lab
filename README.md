# AVR Lab – ATmega1284P simulator

Compile and run the C code of the microcontroller course **without the kit**: a cycle-accurate ATmega1284P (20 MHz)
in your browser, a virtual breadboard that is wired like the course board, an HD44780 LCD, rotary encoder, button,
LED, servo, L293D + DC motor + light barrier, a register inspector, a logic analyzer and a debugger.

Everything runs **locally** (server binds to 127.0.0.1 only).

## Install (macOS or Linux, once)

```bash
./setup.sh      # avr-gcc (Homebrew osx-cross/avr), simavr, simulation host, web UI
./start.sh      # opens http://localhost:5173
```

Needs: Homebrew (macOS) or apt (Linux), Node.js ≥ 18, git. Windows: use WSL2.

### Use your own course code

```bash
./start.sh --workspace ~/path/to/Code_avr      # every sub-folder with a p.c / makefile is a project
```

Your `makefile` (including `../avr_makefile`) is used as-is when present (`make` is run in the project folder and
`p.elf` is simulated). Without a makefile the course flags are used:
`avr-gcc -mmcu=atmega1284p -DF_CPU=20000000UL -gdwarf-2 -Os -funsigned-char -funsigned-bitfields -fshort-enums -Wall -Wstrict-prototypes -std=gnu11`
(all `*.c` files in the folder, plus any `lib*.a` such as `liblcdprintf.a`). Circuits are saved per project in `circuit.json`.

Without `--workspace` the folder `projects/` is used and seeded with small demo programs (not exercise solutions).

## Uninstall

```bash
./uninstall.sh --dry-run     # show what would be removed
./uninstall.sh               # interactive
```

Removes node_modules, the simavr build (`vendor/`), the simulation host binary and the UI bundle. `setup.sh` records every
system package *it* installed in `.setup-manifest`; only those are removed (Homebrew/apt), in reverse order, and tools you
already had are never touched. Node.js/git are only removed if you answer yes explicitly. Your `projects/` folder (edited code,
circuits) is kept unless you say otherwise. With `--clean-workspace DIR` the `circuit.json`/`p.map` files AVR Lab wrote into your
course repo are deleted too. `./uninstall.sh --yes` runs without questions but still keeps `projects/` and the app folder.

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
npm test          # host (compile + run every example, check timing/LCD/servo/interrupts) + circuit model
npm run test:ui   # whole UI bundle in jsdom against the live server and simulator
```

## Limits (be aware)

* Analog behaviour is a DC approximation (pull-ups, dividers, LED current, contrast). Contact bounce is modelled as a first-order RC from the actual circuit; there is no general transient simulation.
* The simulator trusts the 20 MHz clock; fuses, JTAG, bootloader and the programmer are not simulated.
* PWM modes follow simavr (normal, CTC, fast PWM verified here; check phase-correct modes against real hardware before relying on them).
* Cycle timestamps of pin edges are accurate to the start of the instruction that causes them (±1–2 cycles = 50–100 ns).
* The motor chapter of the script was not part of the PDF used to build this; the motor preset uses my own pin choice (PD4 enable, PC0/PC1 direction, PD6 tachometer) – change the wires to match your lab sheet.
* The UI was developed and tested without a real browser (jsdom smoke test + manual-style API tests). If something looks wrong in your browser, the console object `window.avrlab` exposes the state.
