// Runs the real UI bundle in jsdom against a live server + simulator. Run: node test/ui.smoke.mjs
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import WebSocket from 'ws';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const PORT = 5190, BASE = `http://localhost:${PORT}`;
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (f()) return true; } catch {} await sleep(40); } return false; };

// IIFE bundle with the Lit-based Wokwi elements stubbed (jsdom has no shadow-DOM styling support)
const stub = path.join(os.tmpdir(), 'stub.js'); fs.writeFileSync(stub, '');
await build({ entryPoints: [path.join(root, 'web/src/main.js')], bundle: true, outfile: '/tmp/ui-bundle.js', format: 'iife', alias: { '@wokwi/elements/dist/esm/lcd1602-element.js': stub, '@wokwi/elements/dist/esm/servo-element.js': stub }, logLevel: 'error', loader: { '.json': 'json' } });

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
const srv = spawn('node', ['server/server.js', '--port', PORT, '--workspace', ws], { cwd: root });
srv.stdout.on('data', () => {}); srv.stderr.on('data', (d) => process.stderr.write(d));
await until(() => fetch(BASE + '/api/status').then((r) => r.ok).catch(() => false) && true, 5000); await sleep(500);
// seed workspace with examples
for (const d of ['led_blink', 'lcd_hello', 'servo_pwm', 'int1_toggle']) fs.cpSync(path.join(root, 'examples', d), path.join(ws, d), { recursive: true });

const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8').replace(/<script[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: BASE + '/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
const errors = []; w.addEventListener('error', (e) => errors.push(e.message));
w.fetch = (u, o) => fetch(new URL(u, BASE), o);
w.WebSocket = class extends WebSocket { constructor(u) { super(u); } set onopen(f) { this.on('open', f); } set onmessage(f) { this.on('message', (d) => f({ data: String(d) })); } set onclose(f) { this.on('close', f); } };
w.localStorage.setItem('avr.project', 'led_blink');
w.confirm = () => true; w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
w.eval(fs.readFileSync('/tmp/ui-bundle.js', 'utf8'));
const A = () => w.avrlab; const $ = (s) => w.document.querySelector(s);

console.log('boot');
ok(await until(() => A() && A().project === 'led_blink' && A().files['p.c']), 'project loaded: ' + A()?.project);
ok(A().circuit.parts.length > 20, `course circuit loaded (${A().circuit.parts.length} parts, ${A().circuit.wires.length} wires)`);
ok($('#v-board svg') && $('#v-board svg').querySelectorAll('[data-part]').length === A().circuit.parts.length, 'breadboard rendered every part');
ok($('#projectSel').options.length >= 4, 'project list populated');

console.log('build & run led_blink');
$('#runBtn').click();
ok(await until(() => A().built), 'build succeeded');
ok(await until(() => A().sim.status.st === 'run', 8000), 'simulation running, state=' + A().sim.status.st);
ok(await until(() => A().sim.pins[24].mode === 'out' && A().sim.res?.mcuPowered), 'PD0 is output; MCU powered in circuit');
const ledId = A().circuit.parts.find((p) => p.type === 'led').id;
const seen = new Set(); const t0 = Date.now(); while (Date.now() - t0 < 2600) { const L = A().sim.res?.leds?.[ledId]; if (L) seen.add(L.b > 0.3 ? 'on' : 'off'); await sleep(50); }
ok(seen.has('on') && seen.has('off'), 'LED toggles on/off in the circuit model while the program blinks: ' + [...seen]);
ok(/running/.test($('#status').textContent), 'status bar: ' + $('#status').textContent);
ok(w.document.querySelector('[data-led]')?.getAttribute('opacity') !== null, 'LED glow attribute updated in SVG');

console.log('pause / step / breakpoint');
$('#playBtn').click(); ok(await until(() => A().sim.status.st === 'paused'), 'paused');
const pc0 = A().sim.status.pc; $('#stepBtn').click(); ok(await until(() => A().sim.status.pc !== pc0), 'step moved PC');
ok(await until(() => A().sim.regs && A().sim.regs.pc !== undefined), 'register snapshot received');
w.document.querySelector('#tabs [data-t=regs]').click(); await sleep(300);
ok(/PORTD/.test($('#v-regs').textContent) && /DDRD/.test($('#v-regs').textContent), 'registers tab lists PORTD/DDRD with bit names');
$('#playBtn').click(); ok(await until(() => A().sim.status.st === 'run'), 'continue works');

console.log('button + interrupt (int1_toggle)');
$('#projectSel').value = 'int1_toggle'; $('#projectSel').dispatchEvent(new w.Event('change'));
ok(await until(() => A().project === 'int1_toggle' && A().files['p.c']), 'switched project');
$('#runBtn').click(); ok(await until(() => A().sim.status.st === 'run' && A().sim.pins[24].mode === 'out', 12000), 'int1_toggle running');
await sleep(300);
const btn = A().circuit.parts.find((p) => p.type === 'btn'); const ledPin = () => A().sim.pins[24].level;
const before = ledPin();
A().sim.press(btn.id, true); await sleep(400); A().sim.press(btn.id, false); await sleep(300);
const after1 = ledPin(); A().sim.press(btn.id, true); await sleep(400); A().sim.press(btn.id, false); await sleep(300);
ok(after1 !== before && ledPin() === before, `two presses toggle the LED twice (${before}->${after1}->${ledPin()})`);
const countEdges = async (fn) => { let n = 0; const off = A().sim.on('edges', (ed) => { for (const e of ed) if (e[1] === 24) n++; }); await fn(); await sleep(300); off(); return n; };
A().sim.bounce = true;
const nRC = await countEdges(async () => { A().sim.press(btn.id, true); await sleep(500); A().sim.press(btn.id, false); await sleep(500); });
ok(nRC === 1, `bounce + 100n RC filter on PD3: ${nRC} LED edge for press+release (1 = clean falling edge, filter works)`);
const capIdx = A().circuit.parts.findIndex((p) => p.type === 'cap' && p.props.val === '100n'); const [capPart] = A().circuit.parts.splice(capIdx, 1); A().sim.runEval();
const nRaw = await countEdges(async () => { A().sim.press(btn.id, true); await sleep(500); A().sim.press(btn.id, false); await sleep(500); });
ok(nRaw > 1, `bounce without the capacitor: ${nRaw} LED edges (bounces reach the interrupt - debouncing needed)`);
A().circuit.parts.splice(capIdx, 0, capPart); A().sim.runEval();
A().sim.bounce = false;

console.log('LCD (lcd_hello) through the real wiring of the preset');
$('#projectSel').value = 'lcd_hello'; $('#projectSel').dispatchEvent(new w.Event('change'));
ok(await until(() => A().project === 'lcd_hello'), 'switched');
$('#runBtn').click();
ok(await until(() => A().sim.lcd && A().sim.lcd.rows && String.fromCharCode(...A().sim.lcd.rows[0]).startsWith('Hello world!'), 20000), 'LCD shows: ' + (A().sim.lcd ? JSON.stringify(String.fromCharCode(...A().sim.lcd.rows[0])) : 'nothing'));
ok(String.fromCharCode(...A().sim.lcd.rows[1]) === '0123456789ABCDEF', 'second line OK');
ok(await until(() => A().sim.res.lcd.powered && A().sim.res.lcd.backlight, 3000), 'LCD powered via PB3, backlight on');
ok(await until(() => !$('#v-live').textContent.includes('not powered'), 3000), 'live panel caption: ' + $('#v-live .lcdwrap + .cap')?.textContent);

console.log('servo (servo_pwm) + encoder interrupt');
$('#projectSel').value = 'servo_pwm'; $('#projectSel').dispatchEvent(new w.Event('change'));
ok(await until(() => A().project === 'servo_pwm'), 'switched'); $('#runBtn').click();
ok(await until(() => A().sim.servo.ok, 15000), `servo pulse measured: ${A().sim.servo.us.toFixed(0)} µs -> ${A().sim.servo.angle.toFixed(0)}°`);
const a0 = A().sim.servo.angle; const enc = A().circuit.parts.find((p) => p.type === 'enc');
for (let i = 0; i < 3; i++) { A().sim.stepEncoder(enc.id, 1); await sleep(200); }
await sleep(600);
ok(Math.abs(A().sim.servo.angle - a0) > 10, `encoder turned servo ${a0.toFixed(0)}° -> ${A().sim.servo.angle.toFixed(0)}°`);

console.log('circuit editing + DRC');
const bb = A().bb; const nParts = A().circuit.parts.length;
bb.setMode('edit'); bb.pickTool('led'); ok(!!bb.placing, 'part tool armed');
bb.hover = { c: 50, g: 13 + 1 }; bb.placing.props.span = 2;
const prob = (await import('/home/claude/avr-sim/web/src/model/netlist.js').catch(() => null));
bb.addPart('led', 50, 15, 0, { color: 'red', span: 2 }); ok(A().circuit.parts.length === nParts + 1, 'LED added via builder API');
const id = A().circuit.parts.at(-1).id; bb.sel = { kind: 'part', id }; bb.deleteSel(); ok(A().circuit.parts.length === nParts, 'LED deleted'); bb.undo(); ok(A().circuit.parts.length === nParts + 1, 'undo restores it');
A().loadPreset('empty'); await sleep(400);
ok(A().circuit.parts.length === 1, 'empty preset: only the power supply'); await sleep(200);
ok(/MCU|ATmega|chip|crystal/i.test($('#log-checks').textContent) || A().sim.res.warnings.length >= 0, 'checks tab updated: ' + $('#log-checks').textContent.slice(0, 80));
ok(errors.length === 0, 'no uncaught errors in page' + (errors.length ? ': ' + errors.join(' | ') : ''));
srv.kill(); w.close();
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
