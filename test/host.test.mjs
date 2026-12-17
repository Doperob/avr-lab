// Headless tests for simhost + toolchain. Run: node test/host.test.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, lineTable } from '../server/toolchain.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = path.join(root, 'simhost', 'simhost');
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

class Host {
  constructor(elf, paused = false) {
    this.p = spawn(HOST, paused ? [elf, '--paused'] : [elf]);
    this.edges = []; this.warns = []; this.lcd = null; this.batch = null; this.regs = null; this.end = null; this.buf = '';
    this.p.stdout.on('data', (d) => {
      this.buf += d; let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.t === 'b') { this.batch = m; this.edges.push(...m.ed); }
        else if (m.t === 'warn') this.warns.push(m);
        else if (m.t === 'lcd') this.lcd = m;
        else if (m.t === 'regs') this.regs = m;
        else if (m.t === 'end') this.end = m;
      }
    });
    this.p.stderr.on('data', (d) => process.stderr.write(d));
  }
  send(s) { this.p.stdin.write(s + '\n'); }
  async until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; }
  stop() { this.send('quit'); this.p.kill(); }
  pin(name) { const idx = (name.charCodeAt(0) - 65) * 8 + +name[1]; return this.edges.filter((e) => e[1] === idx); }
}

async function prog(name) {
  const r = await build(path.join(root, 'test', 'fixtures', name));
  if (!r.ok) { console.log(r.log); throw new Error('build failed: ' + name); }
  return r.elf;
}

console.log('led_blink: PD0 toggles every 500 ms of simulated time');
{
  const h = new Host(await prog('led_blink')); h.send('speed 0');
  await h.until(() => h.pin('D0').length > 6);
  const e = h.pin('D0').slice(2, 6); const d = e.slice(1).map((x, i) => x[0] - e[i][0]);
  ok(d.every((x) => Math.abs(x - 10_000_000) < 2000), `intervals ${d.join(',')} cycles (expect 10,000,000)`);
  h.stop();
}
console.log('button_poll: external level drives PIND');
{
  const h = new Host(await prog('button_poll')); h.send('ext D 3 1');
  await h.until(() => h.batch && h.batch.ports[9] !== undefined && (h.batch.ports[10] & 8));
  ok(h.batch.ports[11 - 1] !== undefined, 'running');
  await new Promise((r) => setTimeout(r, 100));
  const led = () => (h.batch.ports[10] & 1);   // PORTD bit0 (ports: D = idx 9,10,11 = ddr,port,pin)
  ok(led() === 1, 'released -> LED pin high (LED off)');
  h.send('ext D 3 0'); await new Promise((r) => setTimeout(r, 150));
  ok(led() === 0, 'pressed -> LED pin low (LED on)');
  h.stop();
}
console.log('int1_toggle: falling edge on PD3 fires INT1 ISR');
{
  const h = new Host(await prog('int1_toggle')); h.send('ext D 3 1'); await new Promise((r) => setTimeout(r, 200));
  const n0 = h.pin('D0').length;
  h.send('ext D 3 0'); await new Promise((r) => setTimeout(r, 150)); h.send('ext D 3 1'); await new Promise((r) => setTimeout(r, 100));
  h.send('ext D 3 0'); await new Promise((r) => setTimeout(r, 150));
  ok(h.pin('D0').length - n0 === 2, `2 presses -> 2 LED toggles (got ${h.pin('D0').length - n0})`);
  // bounce sequence in simulated time: 5 bounces within 2 ms => 5 interrupts
  h.send('ext D 3 1'); await new Promise((r) => setTimeout(r, 100));
  const n1 = h.pin('D0').length;
  h.send('seq 0 D3 0 200 D3 1 400 D3 0 700 D3 1 900 D3 0 1500 D3 1 1700 D3 0 ');
  await new Promise((r) => setTimeout(r, 200));
  ok(h.pin('D0').length - n1 === 4, `bouncing contact -> 4 falling edges counted (got ${h.pin('D0').length - n1})`);
  h.stop();
}
console.log('timer1_1hz: LED toggles every second');
{
  const h = new Host(await prog('timer1_1hz')); h.send('speed 0');
  await h.until(() => h.pin('D0').length > 4);
  const e = h.pin('D0').slice(1, 4); const d = e.slice(1).map((x, i) => x[0] - e[i][0]);
  ok(d.every((x) => Math.abs(x - 19531 * 1024) < 3000), `intervals ${d.join(',')} (expect ${19531 * 1024})`);
  await h.until(() => h.regs);
  ok(!!h.regs && h.regs.io.length === 0x1e0 * 2, 'register dump present');
  h.stop();
}
console.log('servo_pwm: 50 Hz, 1.5 ms pulse on OC1A');
{
  const h = new Host(await prog('servo_pwm')); h.send('speed 0');
  await h.until(() => h.pin('D5').length > 12);
  const e = h.pin('D5').slice(4, 10);
  let rise = e.find((x) => x[2] === 1), fall = e.find((x) => x[2] === 0 && x[0] > rise[0]);
  const next = e.filter((x) => x[2] === 1)[1];
  ok(Math.abs((fall[0] - rise[0]) - 30000) < 200, `pulse ${(fall[0] - rise[0]) / 20000} ms (expect 1.5)`);
  ok(Math.abs((next[0] - rise[0]) - 400000) < 200, `period ${(next[0] - rise[0]) / 20000} ms (expect 20)`);
  h.stop();
}
for (const name of ['lcd_hello', 'lcd_printf']) {
  console.log(name + ': HD44780 model');
  const h = new Host(await prog(name)); h.send('lcd B0 B1 B2 B3 B4 B5 B6 B7'); h.send('speed 0');
  const want = name === 'lcd_hello' ? 'Hello world!' : 'count=';
  const txt = (r) => String.fromCharCode(...r);
  await h.until(() => h.lcd && h.lcd.on && txt(h.lcd.rows[0]).startsWith(want), 15000);
  ok(h.lcd && txt(h.lcd.rows[0]).startsWith(want), `row0 = "${h.lcd && txt(h.lcd.rows[0])}"`);
  if (name === 'lcd_hello') ok(h.lcd && txt(h.lcd.rows[1]) === '0123456789ABCDEF', `row1 = "${h.lcd && txt(h.lcd.rows[1])}"`);
  ok(h.lcd.pw === 1 && h.lcd.disp === 1, 'powered, display on');
  const bad = h.warns.filter((w) => w.k.startsWith('lcd'));
  ok(bad.length === 0, 'no LCD timing warnings' + (bad.length ? ': ' + bad.map((w) => w.msg).join(' | ') : ''));
  h.stop();
}
console.log('lcd timing checker flags a too-fast driver');
{
  // same as lcd_hello but without the nops -> must warn
  const fs = await import('node:fs'); const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fast-'));
  let src = fs.readFileSync(path.join(root, 'test/fixtures/lcd_hello/p.c'), 'utf8').replace(/#define NOP3\(\).*\n/, '#define NOP3()\n').replace(/#define NOP10\(\).*\n/, '#define NOP10()\n');
  fs.writeFileSync(path.join(dir, 'p.c'), src);
  const r = await build(dir); const h = new Host(r.elf); h.send('lcd B0 B1 B2 B3 B4 B5 B6 B7'); h.send('speed 0');
  await h.until(() => h.warns.some((w) => w.k === 'lcd-pw' || w.k === 'lcd-tas'), 6000);
  ok(h.warns.some((w) => w.k === 'lcd-pw' || w.k === 'lcd-tas' || w.k === 'lcd-tcyc'), 'timing violations reported: ' + [...new Set(h.warns.map((w) => w.k))].join(','));
  h.stop();
}
console.log('debugger: line table, breakpoint, step');
{
  const elf = await prog('led_blink'); const lt = await lineTable(elf);
  ok(lt.length > 3, `line table rows: ${lt.length}`);
  const row = lt.find((r) => r.file.endsWith('p.c') && r.line === 9);
  const h = new Host(elf, true);          // start paused: deterministic
  if (row) { h.send('bp ' + row.addr.toString(16)); h.send('run'); }
  await h.until(() => h.batch && h.batch.st === 'paused', 4000);
  ok(row && h.batch && h.batch.st === 'paused' && h.batch.pc === row.addr, `stopped at breakpoint pc=0x${h.batch && h.batch.pc.toString(16)} (line 9 @0x${row && row.addr.toString(16)})`);
  const pc0 = h.batch.pc; h.send('step 1'); await new Promise((r) => setTimeout(r, 200));
  ok(h.batch.pc !== pc0, 'single step advanced PC');
  h.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
