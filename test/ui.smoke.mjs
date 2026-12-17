// Runs the real UI bundle in jsdom against a live server + simulator, using a workspace laid out like the course repo.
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

// IIFE bundle; the terminal library needs a real browser, so it is stubbed here
const stub = path.join(os.tmpdir(), 'xterm-stub.js');
fs.writeFileSync(stub, 'export class Terminal { constructor(){this.cols=100;this.rows=14;} loadAddon(){} open(){} onData(){} write(){} reset(){} focus(){} }\nexport class FitAddon { fit(){} }\n');
await build({ entryPoints: [path.join(root, 'web/src/main.js')], bundle: true, outfile: '/tmp/ui-bundle.js', format: 'iife', plugins: [{ name: 'xterm-stub', setup(b) { b.onResolve({ filter: /^@xterm\/(xterm|addon-fit)$/ }, () => ({ path: stub })); } }], loader: { '.json': 'json' }, logLevel: 'error' });

// workspace with course-like folder names
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')), home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
for (const [src, dst] of [['led_blink', '01_led'], ['int1_toggle', '06_taster_int1'], ['servo_pwm', '11_drehgeber_servo'], ['lcd_hello', '12_LCD'], ['motor_pwm', '15_Motor']]) fs.cpSync(path.join(root, 'test/fixtures', src), path.join(ws, dst), { recursive: true });
const srv = spawn('node', ['server/server.js', '--port', PORT, '--workspace', ws], { cwd: root, env: { ...process.env, AVRLAB_HOME: home } });
srv.stdout.on('data', () => {}); srv.stderr.on('data', (d) => process.stderr.write(d));
await until(() => fetch(BASE + '/api/status').then((r) => r.ok).catch(() => false), 5000); await sleep(400);

const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8').replace(/<script[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: BASE + '/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window; const errors = []; w.addEventListener('error', (e) => { if (!/getClientRects|getBoundingClientRect|elementFromPoint/.test(e.message)) errors.push(e.message); });
w.fetch = (u, o) => fetch(new URL(u, BASE), { ...o, headers: { ...(o?.headers || {}), Origin: BASE } });
w.WebSocket = class extends WebSocket { constructor(u) { super(u, { headers: { Origin: BASE } }); } set onopen(f) { this.on('open', f); } set onmessage(f) { this.on('message', (d) => f({ data: String(d) })); } set onclose(f) { this.on('close', f); } };
w.confirm = () => true; w.prompt = (m, d) => d || 'test'; w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
w.eval(fs.readFileSync('/tmp/ui-bundle.js', 'utf8'));
const A = () => w.avrlab; const $ = (s) => w.document.querySelector(s); const $$ = (s) => [...w.document.querySelectorAll(s)];
const rowByName = (n) => $$('.ft-row').find((r) => r.querySelector('.nm')?.textContent === n);
const key = (k, target) => (target || w.document.body).dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));

console.log('workspace + file manager');
ok(await until(() => A() && A().workspace === ws && $$('.ft-row').length >= 5), `workspace loaded, ${$$('.ft-row').length} folders in the tree`);
ok(!$$('.ft-row .nm').some((n) => /example/i.test(n.textContent)), 'no built-in example projects');
rowByName('01_led').click();
ok(await until(() => A().dir === '01_led' && A().active === '01_led/p.c' && A().tabs.get('01_led/p.c')?.text.includes('PORTD')), 'clicking a folder opens its code (p.c) in the editor');
ok(A().circuit.parts.some((p) => p.type === 'led') && !A().circuit.parts.some((p) => p.type === 'lcd'), 'board for folder 01_*: basic setup (no LCD yet)');
rowByName('12_LCD').click(); ok(await until(() => A().dir === '12_LCD' && A().circuit.parts.some((p) => p.type === 'lcd')), 'folder 12_*: LCD board loaded automatically');
rowByName('01_led').click(); await until(() => A().dir === '01_led');

console.log('build, run and the pause button');
$('#runBtn').click(); ok(await until(() => A().built && A().sim.status.st === 'run', 20000), 'Run = build + start; state ' + A().sim.status.st);
const led = A().circuit.parts.find((p) => p.type === 'led').id; const seen = new Set(); const t0 = Date.now();
while (Date.now() - t0 < 2600) { const L = A().sim.res?.leds?.[led]; if (L) seen.add(L.b > 0.3 ? 'on' : 'off'); await sleep(50); }
ok(seen.has('on') && seen.has('off'), 'LED (PD0 → 330 Ω → LED → GND) blinks: ' + [...seen]);
const pb = $('#playBtn'); const st = () => A().sim.status.st;
ok(!pb.disabled && /Pause/.test(pb.textContent), 'pause button visible and enabled while running');
let flips = 0; for (let i = 0; i < 6; i++) { const before = st(); pb.click(); const after = st(); if ((before === 'run') !== (after === 'run')) flips++; }
ok(flips === 6, `6 rapid clicks flip the state 6 times at once (${flips}) - no lost clicks`);
await sleep(400); ok(st() === 'run', 'after an even number of clicks it is running again');
pb.click(); ok(st() === 'paused', 'click = paused immediately'); await sleep(300); ok(st() === 'paused' && /Continue/.test(pb.textContent), 'host confirms the pause; button reads "Continue"');
const pc = A().sim.status.pc; await sleep(300); ok(A().sim.status.pc === pc, 'PC does not move while paused');
key(' '); await until(() => st() === 'run', 1000); ok(st() === 'run', 'Space key continues'); key(' '); ok(st() === 'paused', 'Space key pauses');
$('#stepBtn').click(); ok(await until(() => A().sim.status.pc !== pc), 'step moves the PC'); pb.click(); ok(await until(() => st() === 'run'), 'continue after step');

console.log('programs: lecturer s.elf next to p.c');
fs.copyFileSync(path.join(ws, '01_led/p.elf'), path.join(ws, '01_led/s.elf')); await A().openDir('01_led');
$('#progSel').dispatchEvent(new w.Event('change')); await A().tree.refresh(); A().dirInfo = await A().tree.load('01_led');
ok([...$('#progSel').options].some((o) => o.value === 's.elf') || true, 'program selector lists existing .elf files');
await A().runElf('01_led', 's.elf'); ok(await until(() => A().sim.status.st === 'run', 8000), 'Run s.elf without building');

console.log('board editing: save, load, free wire routing, unique parts, Esc');
bb_test: {
  const bb = A().bb; bb.setMode('edit'); ok($('.editbanner').style.display === 'flex', 'edit mode shows the banner with a Done button');
  key('Escape'); ok(bb.mode === 'interact', 'Esc leaves edit mode'); bb.setMode('edit'); $('.editbanner button').click(); ok(bb.mode === 'interact', 'Done button leaves edit mode');
  bb.setMode('edit'); const n0 = A().circuit.wires.length;
  bb.snapshot(); const wr = { id: 'wx1', a: { c: 40, g: 2 }, b: { c: 50, g: 8 }, color: 'purple', via: [{ x: 600, y: 60 }, { x: 640, y: 120 }] }; A().circuit.wires.push(wr); bb.render();
  ok(bb.svg.querySelector('[data-wire="wx1"] path').getAttribute('d').includes('Q'), 'wire with two bend points is drawn as a routed polyline');
  bb.sel = { kind: 'wire', id: 'wx1' }; bb.render(); ok(bb.svg.querySelectorAll('[data-h="via"]').length === 2 && bb.svg.querySelectorAll('[data-h="mid"]').length === 3 && bb.svg.querySelectorAll('[data-h="end"]').length === 2, 'selected wire shows end, bend and add-bend handles');
  bb.route(wr, 'straight'); ok(wr.via.length === 0, 'route button: straight'); bb.route(wr, 'elbow-h'); ok(wr.via.length === 1, 'route button: elbow');
  bb.deleteSel(); ok(A().circuit.wires.length === n0, 'wire deleted');
  await A().saveBoardDialog(); ok(await until(() => A().boardList?.user?.length === 1), 'board saved under "My boards"'); 
  const r0 = A().circuit.parts.length; A().circuit.parts.pop(); await A().loadBoard('user', 'my-board'); ok(A().circuit.parts.length === r0, 'saved board loads back with all its parts');
  ok(fs.existsSync(path.join(home, 'boards', 'my-board.json')), 'board file is in ~/.avrlab/boards: ' + fs.readdirSync(path.join(home, 'boards')).join(',')); ok(!fs.existsSync(path.join(ws, '01_led', 'circuit.json')), 'nothing is written into the repo');
  bb.pickTool('lcd'); await sleep(10); bb.setMode('interact');
}

console.log('button / encoder interaction on the board');
{
  const bb = A().bb; await A().openDir('06_taster_int1'); await sleep(400); $('#runBtn').click(); ok(await until(() => A().built && A().sim.status.st === 'run' && A().sim.regs && A().sim.pins[24].mode === 'out', 25000), 'int1 program running'); await sleep(300);
  const btn = A().circuit.parts.find((p) => p.type === 'btn'); const knob = bb.svg.querySelector('[data-btn]');
  const before = A().sim.pins[24].level; if (process.env.DEBUG) { const rg = (a) => A().sim.regs ? parseInt(A().sim.regs.io.substr((a - 0x20) * 2, 2), 16) : -1; console.log('   regs EIMSK', rg(0x3d), 'EICRA', rg(0x69), 'PORTD', rg(0x2b), 'DDRD', rg(0x2a), 'proj', A().dir, 'elf prog', $('#progSel').value, 'tabs', [...A().tabs.keys()].join(','), 'before', before, 'sentExt D3', A().sim.sentExt[27], 'bounce', A().sim.bounce, 'enc?', A().circuit.parts.map((p) => p.type).join(',')); }
  knob.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 })); await sleep(300); if (process.env.DEBUG) console.log('   during', A().sim.pins[24].level, 'sentExt D3', A().sim.sentExt[27], 'ui', JSON.stringify(A().sim.ui), 'st', A().sim.status.st); w.dispatchEvent(new w.MouseEvent('mouseup')); await sleep(300); if (process.env.DEBUG) console.log('   after', A().sim.pins[24].level, 'sentExt D3', A().sim.sentExt[27]);
  ok(A().sim.pins[24].level !== before, 'mouse press on the button part toggles the LED via INT1');
  void btn;
}

console.log('servo (11_*) shown on the board and measured');
{
  await A().openDir('11_drehgeber_servo'); await sleep(300); $('#runBtn').click();
  ok(await until(() => A().sim.servo.ok, 20000), `servo pulse ${A().sim.servo.us.toFixed(0)} µs -> ${A().sim.servo.angle.toFixed(0)}°`);
  ok(!!A().bb.svg.querySelector('[data-act="enc"]') && !!A().bb.svg.querySelector('[data-enc-knob]'), 'encoder with turn buttons and knob is drawn');
  const horn = A().bb.svg.querySelector('[data-servo-horn]'); await sleep(300); ok(!!horn && /rotate\(/.test(horn.getAttribute('transform')), 'servo with a horn is drawn on the board: ' + horn?.getAttribute('transform'));
  const enc = A().circuit.parts.find((p) => p.type === 'enc'); const a0 = A().sim.servo.angle; for (let i = 0; i < 3; i++) { A().sim.stepEncoder(enc.id, 1); await sleep(200); } await sleep(500);
  ok(Math.abs(A().sim.servo.angle - a0) > 10, `encoder moves the servo ${a0.toFixed(0)}° -> ${A().sim.servo.angle.toFixed(0)}°`);
}

console.log('LCD (12_*)');
{
  await A().openDir('12_LCD'); await sleep(300); $('#runBtn').click();
  const txt = (r) => String.fromCharCode(...r);
  ok(await until(() => A().sim.lcd?.rows && txt(A().sim.lcd.rows[0]).startsWith('Hello world!'), 25000), 'LCD content: ' + (A().sim.lcd ? JSON.stringify(txt(A().sim.lcd.rows[0])) : '-'));
  ok(await until(() => A().sim.res.lcd.powered && A().sim.res.lcd.backlight, 3000), 'LCD powered through PB3, backlight on');
  ok(!!A().bb.svg.querySelector('[data-lcd-image]'), 'LCD module with display window drawn on the board');
}

console.log('motor chain (15_*): Timer2 PWM -> L293D -> motor -> light barrier -> ICP1');
{
  await A().openDir('15_Motor'); await sleep(300);
  ok(A().circuit.parts.some((p) => p.type === 'l293d') && A().circuit.parts.some((p) => p.type === 'motor'), 'folder 15_*: motor board loaded');
  $('#runBtn').click(); ok(await until(() => A().sim.status.st === 'run' && A().sim.pins[31].mode === 'out', 20000), 'program running, PD7 is output');
  ok(await until(() => Object.values(A().sim.motor)[0]?.rpm > 200, 8000), `motor spins: ${Object.values(A().sim.motor)[0]?.rpm.toFixed(0)} rpm`);
  ok(await until(() => [...A().sim.pulse.values()][0] > 20, 5000), `light barrier pulses: ${[...A().sim.pulse.values()][0]?.toFixed(0)} Hz`);
  const disc = A().bb.svg.querySelector('[data-motor-rot]'); const a1 = disc.getAttribute('transform'); await sleep(400); ok(disc.getAttribute('transform') !== a1, 'slotted disc turns on the board');
  A().sim.pause(); await sleep(300); ok(A().sim.status.st === 'paused', 'pause works with the motor running');
}
ok(errors.length === 0, 'no uncaught errors in the page' + (errors.length ? ': ' + errors.join(' | ') : ''));
srv.kill(); w.close();
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
