export const HELP = `
<h2>Quick start</h2>
<ol>
<li>Pick a project (a folder with <code>p.c</code> or a <code>makefile</code>). Your own course code works unchanged - set <code>--workspace ~/path/to/your/repo</code> when starting the server.</li>
<li>Press <kbd>Ctrl/Cmd</kbd>+<kbd>Enter</kbd> (<b>Build &amp; Run</b>). The code is compiled with <code>avr-gcc -mmcu=atmega1284p</code> using the course flags and runs on a cycle-accurate AVR core at 20&nbsp;MHz.</li>
<li>Interact with the <b>Breadboard</b>: click the button, click the left/right half of the encoder (or use the mouse wheel). <kbd>Shift</kbd>+click latches the button.</li>
<li>The <b>Live</b> tab shows the LCD, servo, motor and the state of every port pin.</li>
</ol>
<h2>Building your own circuit</h2>
<p>Switch the breadboard to <b>Edit</b>. Choose a part, hover the board and click to place it (<kbd>R</kbd> rotates). Choose <b>Wire</b> and click two holes. Select a part to change its value; <kbd>Del</kbd> removes it, <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes. Hover any hole in either mode to see the net, the connected pins and the voltage.</p>
<p>The board follows the course kit: 60 columns; rows A-E and F-J are connected per column; every rail row is connected over the full length; the DIP chip straddles the centre gap. The <b>Course board</b> preset is the full schematic from the script (chapter 4.1) incl. 10k/10n RC filters, the 20&nbsp;MHz crystal, the LCD contrast divider and the servo.</p>
<h2>What is simulated</h2>
<table>
<tr><th>Feature</th><th>Detail</th></tr>
<tr><td>CPU + peripherals</td><td>simavr: ATmega1284P core, GPIO, INT0-2, pin change, Timer0-3 (normal, CTC, fast PWM), UART, SPI, TWI, ADC, EEPROM, watchdog, sleep</td></tr>
<tr><td>Timing</td><td>cycle accurate (50 ns per cycle), <code>_delay_ms()</code>, <code>nop</code> timing, real-time throttling (1×) or faster</td></tr>
<tr><td>HD44780 LCD</td><td>4-bit interface, busy flag, CGRAM, cursor, shift; checks <b>tAS ≥ 140 ns, PWeh ≥ 450 ns, Tcycle ≥ 1 µs</b>, 15 ms power-up after VDC, "written while busy"</td></tr>
<tr><td>Electronics</td><td>DC solver: pull-ups/downs, resistor dividers, LED currents (burn-out &gt; 35 mA), LED brightness from PWM duty, LCD contrast from the VEE divider, 40 mA pin limit, short circuit detection</td></tr>
<tr><td>Contact bounce</td><td>optional; modelled with the <i>RC filter on the board</i> (R·C from the circuit) so you can see when debouncing in hardware works</td></tr>
<tr><td>Servo</td><td>pulse width measured on the signal pin (1 ms = 0°, 2 ms = 180°)</td></tr>
<tr><td>Motor</td><td>L293D H-bridge + DC motor + light barrier (tachometer pulses)</td></tr>
</table>
<h2>Debugging</h2>
<ul>
<li><b>Breakpoints</b>: click the gutter next to a line (or a line in Disassembly). <b>Step</b> executes one instruction; the current source line is highlighted.</li>
<li><b>Registers</b>: all I/O registers with bit names; changed registers flash. Decoded hints for TCCRnB (prescaler, WGM mode), EICRA (edge selection).</li>
<li><b>Logic analyzer</b>: cycle-exact pin edges, click twice to measure time and frequency.</li>
<li><b>Memory</b>: SRAM hex view. <b>Disassembly</b>: same as <code>make show</code>.</li>
</ul>
<h2>Pins used in the course</h2>
<table>
<tr><th>Pin</th><th>Function</th></tr>
<tr><td>PD0</td><td>LED (active low: Vcc - 330 Ω - LED - PD0)</td></tr>
<tr><td>PD1 / PD2 (INT0) / PD3 (INT1)</td><td>rotary encoder B / A, push button (10 kΩ pull-up, 10 kΩ series, 10 nF / 100 nF to GND)</td></tr>
<tr><td>PB0-PB2</td><td>LCD RS, RW, E</td></tr>
<tr><td>PB3</td><td>LCD VDC (supply of the display - switched by the program)</td></tr>
<tr><td>PB4-PB7</td><td>LCD D4-D7</td></tr>
<tr><td>PD5 (OC1A)</td><td>servo signal / PWM</td></tr>
</table>
<h2>Limits</h2>
<p>Analog behaviour is a DC approximation (no transient simulation except the bounce/RC model). Timer phase-correct PWM modes depend on simavr's implementation. Fuses, bootloader, JTAG and the programmer are not simulated. If your program stops with "CPU stopped", it entered sleep or an endless loop with interrupts disabled.</p>
`;
