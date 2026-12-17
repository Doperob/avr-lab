// Tests for the circuit model (netlist + DC solver) against the script's boards (presets/*.json).
import fs from 'node:fs';
import { evaluate, placementProblem, rcTau, reservedHoles } from '../web/src/model/netlist.js';
import { partPinHoles } from '../web/src/model/parts.js';
import { holeKey } from '../web/src/model/board.js';
import { pinIndex as idx } from '../web/src/model/mcu.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const load = (n) => JSON.parse(fs.readFileSync(new URL(`../presets/${n}.json`, import.meta.url)));
const idle = () => Array.from({ length: 32 }, () => ({ mode: 'in', level: 0, pullup: false, duty: null }));
const out = (p, name, level, duty) => { p[idx(name)] = { mode: 'out', level, duty: duty ?? null }; return p; };
const errs = (e) => e.warnings.filter((w) => w.sev === 'error').map((w) => w.msg);

console.log('every preset: no hole used twice, all parts placeable, no electrical errors');
for (const name of ['00-leer', '01-grundaufbau', '02-taster', '03-drehgeber', '04-servo', '05-lcd', '06-motor']) {
  const c = load(name), occ = new Map(); let dup = 0;
  for (const p of c.parts) for (const h of partPinHoles(p)) { const k = holeKey(h.c, h.g); if (occ.has(k)) { dup++; console.log('     dup', k, p.id, occ.get(k)); } occ.set(k, p.id); }
  for (const w of c.wires) for (const e of [w.a, w.b]) { const k = holeKey(e.c, e.g); if (occ.has(k)) { dup++; console.log('     clash', k, w.id, occ.get(k)); } occ.set(k, w.id); }
  const bad = c.parts.filter((p) => placementProblem({ parts: c.parts.filter((q) => q !== p), wires: [] }, p, p.id));
  const e = evaluate(c, { pins: idle() });
  const real = errs(e).filter((m) => !/nothing/.test(m));
  ok(dup === 0 && bad.length === 0 && (name === '00-leer' || real.length === 0), `${name}: ${c.parts.length} parts, ${c.wires.length} wires` + (dup ? ` dup=${dup}` : '') + (bad.length ? ` unplaceable=${bad.map((p) => p.id + ':' + placementProblem({ parts: c.parts.filter((q) => q !== p), wires: [] }, p, p.id))}` : '') + (real.length ? ' ' + real.join('|') : ''));
}

console.log('base setup (script page 10)');
{
  const c = load('01-grundaufbau'), e = evaluate(c, { pins: idle() });
  ok(e.powered && e.mcuPowered, 'chip powered from the adapter via the jumpers: VCC/AVCC on columns 24/25');
  ok(!e.warnings.some((w) => w.k === 'xtal' || w.k === 'xtalcap'), 'crystal + both 33 pF caps recognised');
  const led = c.parts.find((p) => p.type === 'led').id;
  let ev = evaluate(c, { pins: out(idle(), 'PD0', 1) }); ok(ev.leds[led].mA > 6 && ev.leds[led].mA < 10, `PD0=1 -> LED on, ${ev.leds[led].mA.toFixed(1)} mA (active high: PD0-330R-LED-GND)`);
  ev = evaluate(c, { pins: out(idle(), 'PD0', 0) }); ok(ev.leds[led].mA < 0.1, 'PD0=0 -> LED off');
  const pw = evaluate(c, { pins: out(idle(), 'PD0', 1, 0.3) }); ok(pw.leds[led].mA > 1 && pw.leds[led].mA < 6, `PWM 30 % -> average ${pw.leds[led].mA.toFixed(2)} mA`);
  const rm = JSON.parse(JSON.stringify(c)); rm.wires = rm.wires.filter((w) => !(w.a.c === 24 && w.b.c === 24 && w.b.g === 25));
  ok(evaluate(rm, { pins: idle() }).warnings.some((w) => /VCC|GND|AVCC/.test(w.msg)), 'removing a supply jumper is detected');
}
console.log('button (page 39) and encoder (page 52)');
{
  const c = load('03-drehgeber'), btn = c.parts.find((p) => p.type === 'btn'), enc = c.parts.find((p) => p.type === 'enc');
  const get = (ui, n) => evaluate(c, { pins: idle(), ui }).mcuIn[idx(n)];
  ok(get({}, 'PD3') === 1 && get({}, 'PD1') === 1 && get({}, 'PD2') === 1, 'rest: PD1 = PD2 = PD3 = 1 (pull-ups)');
  ok(get({ buttons: { [btn.id]: true } }, 'PD3') === 0, 'button pressed -> PD3 = 0');
  ok(get({ buttons: { [enc.id]: true } }, 'PD3') === 0, 'encoder push switch also pulls PD3 low (wired in parallel)');
  ok(get({ enc: { [enc.id]: 1 } }, 'PD2') === 0 && get({ enc: { [enc.id]: 1 } }, 'PD1') === 1, 'phase 1: A (PD2) low, B high');
  ok(get({ enc: { [enc.id]: 2 } }, 'PD2') === 0 && get({ enc: { [enc.id]: 2 } }, 'PD1') === 0, 'phase 2: both low');
  const t1 = rcTau(c, {}, idx('PD3'), idle()) * 1e3, t2 = rcTau(c, { buttons: { [btn.id]: true } }, idx('PD3'), idle()) * 1e3;
  ok(Math.abs(t1 - 2) < 0.1 && Math.abs(t2 - 1) < 0.1, `PD3 RC: ${t1.toFixed(2)} ms released, ${t2.toFixed(2)} ms pressed (R2, R1, 100 nF)`);
  const t3 = rcTau(c, {}, idx('PD2'), idle()) * 1e6; ok(Math.abs(t3 - 200) < 15, `PD2 RC: ${t3.toFixed(0)} µs (10 kΩ + 10 kΩ, 10 nF)`);
}
console.log('servo (page 70) and LCD (page 75)');
{
  const c = load('05-lcd'), e = evaluate(c, { pins: idle() });
  ok(e.servo[0].pin === idx('PD5') && e.servo[0].powered, 'servo signal on PD5, powered');
  const m = e.lcd.map; ok(e.lcd.ready && m.RS === idx('PB0') && m.RW === idx('PB1') && m.E === idx('PB2') && m.VDC === idx('PB3') && m.D4 === idx('PB4') && m.D7 === idx('PB7'), 'LCD wired RS/RW/E/VDC/D4..D7 = PB0..PB7 ' + JSON.stringify(m));
  ok(!e.lcd.powered, 'LCD off while PB3 (VDC) is an input');
  const on = evaluate(c, { pins: out(idle(), 'PB3', 1) });
  ok(on.lcd.powered && on.lcd.backlight, 'PB3 high powers the LCD; backlight on');
  ok(on.lcd.contrast > 4.4 && on.lcd.contrast <= 5, `contrast voltage VDD-VEE = ${on.lcd.contrast.toFixed(2)} V`);
  const trim = c.parts.find((p) => p.type === 'trim'); trim.props.pos = 0.999; const lo = evaluate(c, { pins: out(idle(), 'PB3', 1) }).lcd.contrast;
  trim.props.pos = 0.001; const hi = evaluate(c, { pins: out(idle(), 'PB3', 1) }).lcd.contrast;
  ok(Math.abs(hi - lo) > 0.1, `turning the trimmer changes the contrast (${lo.toFixed(2)} V ... ${hi.toFixed(2)} V)`);
}
console.log('motor board');
{
  const c = load('06-motor'); const p = out(out(out(idle(), 'PD7', 1), 'PC0', 1), 'PC1', 0);
  let e = evaluate(c, { pins: p }); const mv = () => Object.values(e.motors)[0].v;
  ok(mv() > 2 && mv() < 4, `forward: ${mv().toFixed(2)} V across the motor`);
  p[idx('PC0')].level = 0; p[idx('PC1')].level = 1; e = evaluate(c, { pins: p }); ok(mv() < -2, `reverse: ${mv().toFixed(2)} V`);
  out(p, 'PD7', 0, 0.5); out(p, 'PC0', 1); out(p, 'PC1', 0); e = evaluate(c, { pins: p }); ok(Math.abs(mv() - 1.37) < 0.4, `50 % PWM on EN: ${mv().toFixed(2)} V average`);
  ok(e.lbar[0].pin === idx('PD6') && e.lbar[0].powered, 'light barrier output -> PD6 (ICP1)');
}
console.log('placement rules');
{
  const c = load('05-lcd');
  ok(/only one/.test(placementProblem(c, { id: 'x', type: 'lcd', c: 9, g: 40, rot: 0, props: {} }) || ''), 'a second LCD is refused');
  ok(/covered by/.test(placementProblem(c, { id: 'x', type: 'res', c: 5, g: 5, rot: 0, props: { span: 2, ohm: 100 } }) || ''), 'nothing can be placed under the adapter');
  ok(reservedHoles(c.parts.find((p) => p.type === 'psu')).length === 12 * 14, 'adapter reserves columns 2-13 of rails 1-2 and area 1');
  const sh = evaluate({ ...c, wires: [...c.wires, { id: 'z', a: { c: 40, g: 0 }, b: { c: 40, g: 1 }, color: 'red' }] }, { pins: idle() });
  ok(sh.warnings.some((w) => w.k === 'short'), '+5 V / GND short circuit detected (blue and red rail of one pair)');
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
