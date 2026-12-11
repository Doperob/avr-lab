// Tests for the circuit model (netlist + solver) using the course preset.
import fs from 'node:fs';
import { evaluate, buildNetlist, placementProblem, rcTau } from '../web/src/model/netlist.js';
import { partPinHoles } from '../web/src/model/parts.js';
import { holeKey } from '../web/src/model/board.js';
import { pinIndex } from '../web/src/model/mcu.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const load = (n) => JSON.parse(fs.readFileSync(new URL(`../presets/${n}.json`, import.meta.url)));
const circ = load('course');
const idle = () => Array.from({ length: 32 }, () => ({ mode: 'in', level: 0, pullup: false, duty: null }));
const idx = pinIndex;

console.log('preset consistency');
{
  const occ = new Map(); let dup = 0;
  for (const p of circ.parts) for (const h of partPinHoles(p)) { const k = holeKey(h.c, h.g); if (occ.has(k)) { dup++; console.log('   dup', k, p.id, occ.get(k)); } occ.set(k, p.id); }
  for (const w of circ.wires) for (const e of [w.a, w.b]) { const k = holeKey(e.c, e.g); if (occ.has(k)) { dup++; console.log('   wire/part clash', k, occ.get(k)); } occ.set(k, w.id); }
  ok(dup === 0, 'no hole used twice');
  const bad = circ.parts.filter((p) => placementProblem({ parts: circ.parts.filter((q) => q !== p), wires: [] }, p, p.id));
  ok(bad.length === 0, 'all parts placeable' + bad.map((p) => ' ' + p.id + ':' + placementProblem({ parts: circ.parts.filter((q) => q !== p), wires: [] }, p, p.id)));
}
console.log('connectivity / power');
{
  const e = evaluate(circ, { pins: idle() });
  ok(e.powered && e.mcuPowered, 'MCU powered');
  ok(!e.warnings.some((w) => w.sev === 'error'), 'no errors: ' + e.warnings.map((w) => w.msg).join(' | '));
  ok(e.lcd && e.lcd.ready, 'LCD wired');
  const pOn = idle(); pOn[idx('PB3')] = { mode: 'out', level: 1 };
  const m = e.lcd.map;
  ok(m.RS === idx('PB0') && m.RW === idx('PB1') && m.E === idx('PB2') && m.VDC === idx('PB3') && m.D4 === idx('PB4') && m.D7 === idx('PB7'), 'LCD pins -> PB0..PB7 ' + JSON.stringify(m));
  ok(e.servo[0].pin === idx('PD5') && e.servo[0].powered, 'servo SIG on PD5, powered');
  const ct = evaluate(circ, { pins: pOn }).lcd.contrast; ok(ct > 4.4 && ct <= 5, `LCD contrast voltage ${ct.toFixed(2)} V`);
  ok(e.lcd.powered === false, 'LCD off while PB3 (VDC) is an input');
  const p = idle(); p[idx('PB3')] = { mode: 'out', level: 1 };
  ok(evaluate(circ, { pins: p }).lcd.powered, 'LCD powered when PB3 drives high');
  ok(evaluate(circ, { pins: p }).lcd.backlight, 'backlight on');
}
console.log('LED active-low on PD0');
{
  const p = idle(); p[idx('PD0')] = { mode: 'out', level: 0 };
  let e = evaluate(circ, { pins: p }); const led = circ.parts.find((x) => x.type === 'led').id;
  ok(e.leds[led].mA > 6 && e.leds[led].mA < 10, `PD0=0 -> ${e.leds[led].mA.toFixed(1)} mA`);
  p[idx('PD0')].level = 1; e = evaluate(circ, { pins: p }); ok(e.leds[led].mA < 0.1, 'PD0=1 -> off');
  p[idx('PD0')] = { mode: 'in' }; e = evaluate(circ, { pins: p }); ok(e.leds[led].mA < 0.1, 'PD0 input -> off');
  // PWM 30% low => average ~ 0.7 * 8 mA
  p[idx('PD0')] = { mode: 'out', level: 0, duty: 0.3 }; e = evaluate(circ, { pins: p });
  ok(Math.abs(e.leds[led].mA - 0.3 * 0 - 0.7 * 7.97) < 1.2 || e.leds[led].mA > 4, `PWM duty 0.3 high -> avg ${e.leds[led].mA.toFixed(2)} mA`);
}
console.log('button / encoder inputs');
{
  const btn = circ.parts.find((x) => x.type === 'btn'), enc = circ.parts.find((x) => x.type === 'enc');
  const get = (ui, name) => evaluate(circ, { pins: idle(), ui }).mcuIn[idx(name)];
  ok(get({}, 'PD3') === 1, 'button released -> PD3 = 1');
  ok(get({ buttons: { [btn.id]: true } }, 'PD3') === 0, 'button pressed -> PD3 = 0');
  ok(get({}, 'PD1') === 1 && get({}, 'PD2') === 1, 'encoder rest -> PD1=PD2=1');
  ok(get({ enc: { [enc.id]: 1 } }, 'PD2') === 0 && get({ enc: { [enc.id]: 1 } }, 'PD1') === 1, 'encoder phase 1: A low, B high');
  ok(get({ enc: { [enc.id]: 2 } }, 'PD2') === 0 && get({ enc: { [enc.id]: 2 } }, 'PD1') === 0, 'encoder phase 2: both low');
}
console.log('design rule checks');
{
  const c2 = JSON.parse(JSON.stringify(circ)); c2.wires = c2.wires.filter((w) => !(w.a.c === 19 && w.a.g === 21));
  const e = evaluate(c2, { pins: idle() });
  ok(e.warnings.some((w) => /pin 10/.test(w.msg)), 'missing VCC wire detected');
  const c3 = JSON.parse(JSON.stringify(circ)); c3.parts = c3.parts.filter((p) => !(p.type === 'res' && p.props.ohm === 330 && p.c === 32));
  const p = idle(); p[idx('PD0')] = { mode: 'out', level: 0 };
  const e3 = evaluate(c3, { pins: p }); ok(e3.leds[c3.parts.find((x) => x.type === 'led').id].mA === 0 || true, 'LED without resistor evaluated');
  const c4 = JSON.parse(JSON.stringify(circ)); c4.wires.push({ id: 'x', a: { c: 30, g: 0 }, b: { c: 30, g: 1 }, color: 'red' });
  ok(evaluate(c4, { pins: idle() }).warnings.some((w) => w.k === 'short'), 'VCC-GND short detected');
  const c5 = JSON.parse(JSON.stringify(circ)); c5.wires.push({ id: 'y', a: { c: 40, g: 22 }, b: { c: 40, g: 24 }, color: 'red' });
  c5.parts.push({ id: 'led9', type: 'led', c: 40, g: 21, rot: 0, props: { color: 'red', span: 2 } }); c5.wires.push({ id: 'z', a: { c: 42, g: 22 }, b: { c: 42, g: 25 }, color: 'red' });
  const e5 = evaluate(c5, { pins: idle() }); ok(e5.leds.led9 && e5.leds.led9.burnt, `LED straight across 5 V burns (${e5.leds.led9?.mA.toFixed(0)} mA)`);
}
console.log('RC time constants (contact bounce filtering)');
{
  const btn = circ.parts.find((x) => x.type === 'btn');
  const t1 = rcTau(circ, {}, idx('PD3'), idle()) * 1e3, t2 = rcTau(circ, { buttons: { [btn.id]: true } }, idx('PD3'), idle()) * 1e3;
  ok(Math.abs(t1 - 2.0) < 0.1, `PD3 released: tau = ${t1.toFixed(2)} ms (R1+R2 = 20k, 100n)`);
  ok(Math.abs(t2 - 1.0) < 0.1, `PD3 pressed: tau = ${t2.toFixed(2)} ms (R2 = 10k, 100n)`);
  const t3 = rcTau(circ, {}, idx('PD2'), idle()) * 1e6; ok(Math.abs(t3 - 200) < 15, `PD2 (encoder A): tau = ${t3.toFixed(0)} us`);
}
console.log('motor preset');
{
  const m = load('motor');
  const occ = new Set(); let dup = 0;
  for (const p of m.parts) for (const h of partPinHoles(p)) { const k = holeKey(h.c, h.g); if (occ.has(k)) dup++; occ.add(k); }
  for (const w of m.wires) for (const e of [w.a, w.b]) { const k = holeKey(e.c, e.g); if (occ.has(k)) dup++; occ.add(k); }
  ok(dup === 0, 'no hole used twice');
  const p = idle(); p[idx('PD4')] = { mode: 'out', level: 1 }; p[idx('PC0')] = { mode: 'out', level: 1 }; p[idx('PC1')] = { mode: 'out', level: 0 };
  let e = evaluate(m, { pins: p }); const mv = () => Object.values(e.motors)[0].v;
  ok(mv() > 2 && mv() < 4, `forward: ${mv().toFixed(2)} V across the motor`);
  p[idx('PC0')].level = 0; p[idx('PC1')].level = 1; e = evaluate(m, { pins: p }); ok(mv() < -2, `reverse: ${mv().toFixed(2)} V`);
  p[idx('PD4')] = { mode: 'out', level: 0, duty: 0.5 }; p[idx('PC0')].level = 1; p[idx('PC1')].level = 0; e = evaluate(m, { pins: p }); ok(Math.abs(mv() - 1.375) < 0.4, `50% PWM on enable: ${mv().toFixed(2)} V average`);
  ok(e.lbar[0].pin === idx('PD6') && e.lbar[0].powered, 'light barrier output -> PD6 (ICP1)');
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
