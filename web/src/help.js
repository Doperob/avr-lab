export const HELP = `
<h2>Quick start</h2>
<ol>
<li><b>Open your workspace</b> (📂 top left): the folder that contains your course folders (<code>01_led</code>, <code>02_datentypen</code>, …, <code>avr_makefile</code>). Nothing is copied: the files stay in your repo.</li>
<li><b>Click a folder</b> in the file tree: its code (<code>p.c</code>) opens in the editor and the folder becomes the project. The matching board of the script is chosen automatically (folder 01–03 basic setup, 04–06 + button, 07–10 + encoder, 11 + servo, 12–14 + LCD, 15 + motor).</li>
<li><b>▶ Run</b> (Ctrl/Cmd+Enter) builds with your own <code>makefile</code> (exactly like <code>make</code> in the script) and simulates <code>p.elf</code>. The selector next to it can also run <code>s.elf</code> (the lecturer's solution that <code>make programlsg</code> would flash) or any other .elf, without building.</li>
<li><b>⏸ Pause / ▶ Continue</b> is the big button in the toolbar (shortcut: <kbd>Space</kbd>). ⤓ Step runs one instruction, ⟲ resets, ■ stops.</li>
<li>The <b>Terminal</b> (bottom) is a real shell in the project folder: run <code>make</code>, <code>make show</code>, <code>make clean</code> yourself. <code>make program</code> needs the real programmer.</li>
</ol>
<h2>The breadboard</h2>
<p>Same board as in the script: 60 columns, four rail pairs (blue − row on top, red + row below) and three component areas A–E / F–J. The green <b>USB power + programmer adapter</b> at the top left stands for the big adapter board of the script: it feeds rail pairs 1 and 2, the four jumper wires carry the supply on to pairs 3 and 4, and its JTAG ribbon leads to the pin header. (Programming itself is not simulated.) The chip sits across rail pair 2, columns 15–34, like in the figures.</p>
<ul>
<li><b>Interact</b> mode: click/hold the button (Shift+click latches it); turn the encoder by dragging the knob, with the mouse wheel or the ⟲ ⟳ buttons; click the knob = push switch; turn the trimmer by dragging or with the wheel; hover any hole to see its net and voltage.</li>
<li><b>Edit board</b> mode: place parts, draw wires (click two holes), drag parts, rotate with <kbd>R</kbd>, delete with <kbd>Del</kbd>, undo with <kbd>Ctrl/Cmd</kbd>+<kbd>Z</kbd>. <kbd>Esc</kbd> or the Done button leaves edit mode.</li>
<li><b>Wires</b> can be routed freely: select a wire and drag the blue end handles to re-plug it, drag the small dots to add bends, double-click a bend to remove it, or use the Straight / Elbow buttons.</li>
<li><b>Boards menu</b>: the boards of the script (basic setup → + button → + encoder → + servo → + LCD → + motor) and <b>My boards</b>. <i>Save board…</i> stores your current board under a name (in <code>~/.avrlab/boards</code>, never in your repo). The board of each folder is remembered separately.</li>
<li>Only one LCD, servo, motor, light barrier and L293D are supported (the editor refuses a second one).</li>
</ul>
<h2>Views</h2>
<ul>
<li><b>Board + Live</b> shows the breadboard and the live outputs (LCD, servo, motor, pin states) at the same time. The LCD and the servo/motor are also drawn directly on the breadboard.</li>
<li><b>Registers</b>: all I/O registers with bit names, decoded prescaler/mode, SREG, R0–R31. <b>Logic analyzer</b>: cycle-exact pin edges, click twice to measure. <b>Disassembly</b> (like <code>make show</code>) with breakpoints. <b>Memory</b>: SRAM.</li>
<li>Breakpoints: click the gutter next to a line. The current line is highlighted when paused.</li>
</ul>
<h2>What is simulated</h2>
<table>
<tr><th>Feature</th><th>Detail</th></tr>
<tr><td>CPU + peripherals</td><td>simavr: ATmega1284P core, GPIO, INT0-2, pin change, Timer0-3 (normal, CTC, fast PWM), UART, SPI, TWI, ADC, EEPROM, sleep</td></tr>
<tr><td>Timing</td><td>cycle accurate (50 ns per cycle), real-time throttling (1×) or faster; endless loops keep the peripherals running like on the chip</td></tr>
<tr><td>HD44780 LCD</td><td>4-bit interface, busy flag (also during the power-up reset), CGRAM, cursor; checks tAS ≥ 140 ns, E pulse ≥ 450 ns, cycle ≥ 1 µs, writes while busy, access before the 15 ms power-up</td></tr>
<tr><td>Electronics</td><td>DC solver: pull-ups, dividers, LED currents (burn-out &gt; 35 mA), LED brightness from PWM duty, LCD contrast from the VEE divider, 40 mA pin limit, short circuits</td></tr>
<tr><td>Contact bounce</td><td>optional; filtered by the RC network of <i>your</i> board (R·C is computed from the circuit)</td></tr>
<tr><td>Servo / motor</td><td>servo angle from the measured pulse width (1 ms = 0°, 2 ms = 180°); L293D + DC motor + slotted disc + light barrier (tachometer pulses on ICP1)</td></tr>
</table>
<h2>Limits</h2>
<p>Analog behaviour is a DC approximation. The motor board is my own layout (the motor pages are not in the script PDF); its pins follow <code>15_Motor/p.c</code>: PD7 = Timer2 PWM enable, PC0/PC1 = direction, PD6 = ICP1. The LCD controller's 4-bit nibble handling is modelled after the behaviour that the lecturer's library relies on. A real <code>sleep</code> with interrupts disabled halts the simulation.</p>
`;
