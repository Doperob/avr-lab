// Runs the real UI bundle in jsdom against a live server + simulator, using a workspace laid out like the course repo.
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import WebSocket from 'ws';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const PORT = 5191, BASE = `http://localhost:${PORT}`;
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (f()) return true; } catch {} await sleep(40); } return false; };

// IIFE bundle; the terminal library needs a real browser, so it is stubbed here
const stub = path.join(os.tmpdir(), 'xterm-stub.js');
fs.writeFileSync(stub, 'export class Terminal { constructor(){this.cols=100;this.rows=14;} loadAddon(){} open(){} onData(){} write(){} reset(){} focus(){} }\nexport class FitAddon { fit(){} }\n');
await build({ entryPoints: [path.join(root, 'web/src/main.js')], bundle: true, outfile: '/tmp/ui-bundle.js', format: 'iife', plugins: [{ name: 'xterm-stub', setup(b) { b.onResolve({ filter: /^@xterm\/(xterm|addon-fit)$/ }, () => ({ path: stub })); } }], loader: { '.json': 'json' }, logLevel: 'error' });

// workspace with course-like folder names
const ws = process.env.AVR_REPO || '/tmp/wsrepo', home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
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


const dirs = fs.readdirSync(ws).filter((d) => fs.existsSync(path.join(ws, d, 's.elf')) && (!process.env.ONLY || d.startsWith(process.env.ONLY))).sort();
console.log(`reference solutions found: ${dirs.length}`);
await until(() => A() && A().workspace === ws, 8000);
const txt = (r) => String.fromCharCode(...r);
for (const d of dirs) {
  await A().openDir(d); await sleep(200);
  const board = A().circuit.parts.filter((p) => ['lcd', 'servo', 'motor', 'enc'].includes(p.type)).map((p) => p.type).join('+') || 'basic';
  A().sim.stop(); await A().runElf(d, 's.elf');
  await until(() => A().sim.status.st === 'run' || A().sim.status.st === 'done', 6000);
  const enc = A().circuit.parts.find((p) => p.type === 'enc'); if (enc) for (let i = 0; i < 3; i++) { A().sim.stepEncoder(enc.id, 1); await sleep(150); }
  await sleep(2500);
  const s = A().sim, led = A().circuit.parts.find((p) => p.type === 'led'), L = led && s.res?.leds?.[led.id];
  const bits = [`state=${s.status.st}`, `t=${(s.status.cyc / 20e6).toFixed(2)}s`, `board=${board}`];
  if (L) bits.push(`LED=${L.b > 0.3 ? 'on' : 'off'}`);
  if (s.lcd?.rows && s.res?.lcd?.powered) bits.push(`LCD=${JSON.stringify(txt(s.lcd.rows[0]).trimEnd())}/${JSON.stringify(txt(s.lcd.rows[1]).trimEnd())}`);
  if (s.servo.ok) bits.push(`servo=${s.servo.angle.toFixed(0)}deg(${s.servo.us.toFixed(0)}us)`);
  const mot = Object.values(s.motor)[0]; if (mot) bits.push(`motor=${mot.rpm.toFixed(0)}rpm`);
  if (process.env.DEBUG && mot) { const P = s.pins; bits.push(`PD7 ${P[31].mode} duty=${P[31].duty?.toFixed(2)} PC0=${P[16].level} PC1=${P[17].level} ddrC=${P[16].mode}/${P[17].mode} resMotorV=${Object.values(s.res.motors)[0]?.v.toFixed(2)} warn=${s.res.warnings.map((x) => x.msg.slice(0, 60)).join('|')}`); }
  const w2 = [...document_msgs()].filter((m) => /lcd|Bus|simavr/.test(m)); if (w2.length) bits.push('WARN:' + w2.slice(0, 2).join(' | '));
  console.log(`  ${d.padEnd(30)} ${bits.join('  ')}`);
}
function document_msgs() { return $$('#log-msgs .row').map((r) => r.textContent.replace(/^\[[^\]]*\]\s*/, '').slice(0, 90)); }
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
srv.kill(); w.close(); process.exit(0);
