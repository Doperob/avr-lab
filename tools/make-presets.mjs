// Generates presets/*.json = the breadboards of the script, stage by stage (positions read off the figures on
// script pages 10, 39, 52, 70, 75). Rows: area(0..2, 'A'..'J'), rail(pair 0..3, '-'|'+'); columns 1..60.
import fs from 'node:fs';
import { railRow as R, areaRow as S } from '../web/src/model/board.js';

function builder(name, description) {
  const C = { version: 1, name, description, parts: [], wires: [] }; const n = {};
  const part = (type, c, g, o = {}) => { n[type] = (n[type] || 0) + 1; C.parts.push({ id: `${type}${n[type]}`, type, c, g, rot: o.rot || 0, props: o.props || {} }); };
  const wire = (c1, g1, c2, g2, color) => C.wires.push({ id: `w${C.wires.length + 1}`, a: { c: c1, g: g1 }, b: { c: c2, g: g2 }, color });
  return { C, part, wire };
}

// 0 - adapter + the four jumpers that carry the supply to rail pairs 3 and 4 (script page 10, parts 1 and 3)
function leer(b) {
  const { part, wire } = b;
  part('psu', 8, 0);
  wire(3, R(1, '-'), 3, R(2, '-'), 'green'); wire(4, R(1, '+'), 4, R(2, '+'), 'yellow');
  wire(3, R(2, '+'), 3, R(3, '+'), 'yellow'); wire(5, R(2, '-'), 5, R(3, '-'), 'green');
}
// 1 - Grundaufbau (page 10): chip, supply wires, JTAG header, crystal, 2x33p, LED with 330R (PD0 -> 330R -> LED -> GND)
function grundaufbau(b) {
  const { part, wire } = b; leer(b);
  part('mcu', 15, S(0, 'J'));
  part('hdr', 24, S(0, 'G'));
  wire(24, R(0, '-'), 24, S(0, 'A'), 'yellow'); wire(24, S(0, 'E'), 24, S(0, 'F'), 'orange'); wire(25, R(0, '+'), 25, S(0, 'F'), 'brown');   // AVCC / GND (upper row)
  wire(24, S(1, 'E'), 24, S(1, 'F'), 'orange'); wire(24, S(1, 'J'), 24, R(2, '+'), 'yellow'); wire(25, S(1, 'E'), 25, R(2, '-'), 'brown');   // VCC / GND (lower row)
  part('xtal', 26, S(1, 'C'), { props: { span: 1 } });
  part('cap', 26, S(1, 'E'), { rot: 1, props: { val: '33p', span: 1 } }); part('cap', 27, S(1, 'E'), { rot: 1, props: { val: '33p', span: 1 } });
  wire(26, S(1, 'G'), 27, S(1, 'G'), 'gray'); wire(27, S(1, 'J'), 27, R(2, '-'), 'orange');
  part('res', 28, S(1, 'E'), { rot: 1, props: { ohm: 330, span: 2 } });
  part('led', 28, S(1, 'H'), { props: { color: 'green', span: -1 } });
}
// 2 - + debounced button on PD3 (page 39)
function taster(b) {
  const { part, wire } = b; grundaufbau(b);
  part('btn', 35, S(1, 'F'));
  wire(35, S(1, 'J'), 35, R(2, '-'), 'orange');
  part('res', 37, S(1, 'J'), { rot: 1, props: { ohm: 10000, span: 2 } });              // R1 pull-up 10k to +5V
  wire(37, S(1, 'I'), 38, S(1, 'I'), 'gray');
  part('res', 38, S(1, 'H'), { props: { ohm: 10000, span: 4 } });                      // R2 10k
  wire(40, S(1, 'G'), 42, S(1, 'G'), 'red');
  part('cap', 41, S(1, 'I'), { props: { val: '100n', span: 1 } }); wire(41, S(1, 'J'), 41, R(2, '-'), 'orange');
  wire(31, S(1, 'D'), 40, S(1, 'D'), 'white'); wire(40, S(1, 'E'), 40, S(1, 'F'), 'orange');   // PD3 -> node
}
// 3 - + rotary encoder on PD1 (B) / PD2 (A) with push switch in parallel to the button (page 52)
function drehgeber(b) {
  const { part, wire } = b; taster(b);
  part('enc', 53, S(1, 'E'));
  part('res', 53, R(1, '+'), { rot: 1, props: { ohm: 10000, span: 2 } }); part('res', 55, R(1, '+'), { rot: 1, props: { ohm: 10000, span: 2 } });
  wire(54, R(1, '-'), 54, S(1, 'A'), 'yellow');
  wire(29, S(1, 'B'), 49, S(1, 'B'), 'red'); wire(30, S(1, 'C'), 50, S(1, 'C'), 'red'); wire(50, S(1, 'A'), 51, S(1, 'A'), 'gray');
  part('res', 49, S(1, 'D'), { props: { ohm: 10000, span: 4 } }); part('res', 51, S(1, 'C'), { props: { ohm: 10000, span: 4 } });
  wire(49, S(1, 'E'), 49, S(1, 'F'), 'orange'); wire(51, S(1, 'E'), 51, S(1, 'F'), 'orange');
  part('cap', 48, S(1, 'H'), { props: { val: '10n', span: 1 } }); part('cap', 50, S(1, 'H'), { props: { val: '10n', span: 1 } });
  wire(48, S(1, 'I'), 50, S(1, 'I'), 'red'); wire(48, S(1, 'J'), 48, R(2, '-'), 'orange'); wire(55, S(1, 'J'), 55, R(2, '-'), 'orange');
  wire(38, S(1, 'J'), 47, S(1, 'J'), 'white'); wire(47, S(1, 'I'), 53, S(1, 'J'), 'blue');
}
// 4 - + servo on PD5 / OC1A (page 70)
function servo(b) {
  const { part, wire } = b; drehgeber(b);
  part('servo', 30, S(0, 'C'));
  wire(30, R(0, '-'), 30, S(0, 'A'), 'yellow'); wire(31, R(0, '+'), 31, S(0, 'A'), 'orange');
  wire(32, S(0, 'D'), 36, S(0, 'D'), 'yellow'); wire(36, S(0, 'E'), 36, S(0, 'G'), 'yellow'); wire(36, S(0, 'J'), 36, S(1, 'A'), 'purple'); wire(33, S(1, 'D'), 36, S(1, 'D'), 'orange');
}
// 5 - + LCD on PB0..PB7 with contrast divider and backlight (page 75)
function lcd(b) {
  const { part, wire } = b; servo(b);
  part('lcd', 9, S(2, 'C'));
  part('trim', 10, S(1, 'E'), { props: { ohm: 10000, pos: 0.5 } });
  wire(6, S(1, 'D'), 10, S(1, 'D'), 'yellow'); wire(6, S(1, 'E'), 6, S(1, 'F'), 'orange'); wire(6, S(1, 'J'), 6, R(2, '-'), 'orange');
  part('res', 7, S(1, 'H'), { props: { ohm: 100000, span: 4 } }); wire(7, S(1, 'J'), 7, R(2, '+'), 'yellow');
  wire(15, S(1, 'E'), 12, S(1, 'F'), 'yellow'); wire(16, S(1, 'E'), 13, S(1, 'F'), 'yellow'); wire(17, S(1, 'E'), 14, S(1, 'F'), 'yellow');
  for (const c of [18, 19, 20, 21, 22]) wire(c, S(1, 'E'), c, S(1, 'F'), 'orange');
  wire(10, S(1, 'I'), 18, S(1, 'I'), 'gray');
  for (const c of [10, 11, 12, 13, 14, 19, 20, 21, 22]) wire(c, S(1, 'J'), c, S(2, 'A'), 'purple');
  wire(9, R(2, '-'), 9, S(2, 'A'), 'yellow'); wire(23, R(2, '-'), 24, S(2, 'A'), 'yellow');
  part('res', 23, S(2, 'B'), { props: { ohm: 330, span: 4 } }); wire(27, R(2, '+'), 27, S(2, 'A'), 'orange');
}
// 6 - + motor driver (own layout: the motor hardware pages are not part of the script PDF). Pins as in 15_Motor/p.c:
//     PD7 (OC2A, Timer2 PWM) -> EN, PC0/PC1 -> IN1/IN2 (direction), light barrier -> PD6 (ICP1)
function motor(b) {
  const { part, wire } = b; lcd(b);
  part('l293d', 40, S(0, 'E'));
  wire(40, S(0, 'D'), 40, R(0, '+'), 'red'); wire(43, S(0, 'D'), 43, R(0, '-'), 'blue'); wire(44, S(0, 'D'), 44, R(0, '-'), 'blue');
  wire(47, S(0, 'J'), 47, R(1, '+'), 'red'); wire(43, S(0, 'J'), 43, R(1, '-'), 'blue'); wire(44, S(0, 'J'), 44, R(1, '-'), 'blue');
  wire(34, S(0, 'H'), 40, S(0, 'H'), 'orange');      // PD7 (OC2A) -> EN12
  wire(33, S(0, 'I'), 41, S(0, 'I'), 'purple');      // PC0 -> IN1
  wire(32, S(0, 'G'), 46, S(0, 'G'), 'purple');      // PC1 -> IN2
  part('motor', 42, S(0, 'H'), { props: { span: 3 } });
  part('lbar', 52, S(0, 'C'));
  wire(52, S(0, 'A'), 52, R(0, '+'), 'red'); wire(53, S(0, 'A'), 53, R(0, '-'), 'blue');
  wire(54, S(0, 'D'), 34, S(1, 'B'), 'yellow');      // light barrier output -> PD6 (ICP1)
}
export const STAGES = [
  ['00-leer', 'Empty board with adapter', 'Only the power/programming adapter and the four jumper wires that supply all rail pairs (script page 10).', leer],
  ['01-grundaufbau', 'Basic setup (script 1.5)', 'Chip, JTAG header, crystal with 2×33 pF, LED on PD0 (330 Ω).', grundaufbau],
  ['02-taster', '+ Debounced button (script 2.8)', 'Button on PD3 with pull-up 10 kΩ, series 10 kΩ and 100 nF.', taster],
  ['03-drehgeber', '+ Rotary encoder (script 3)', 'Encoder A→PD2 (INT0), B→PD1, push switch in parallel to the button.', drehgeber],
  ['04-servo', '+ Servo (script 3.x)', 'Servo connector with signal on PD5 (OC1A).', servo],
  ['05-lcd', '+ LCD (script 4.1)', 'Display on PB0..PB7 (RS, RW, E, VDC, D4..D7), contrast trimmer and backlight.', lcd],
  ['06-motor', '+ Motor driver (own layout)', 'L293D, DC motor with slotted disc and light barrier: PD7=EN (Timer2 PWM), PC0/PC1=direction, PD6=ICP1.', motor],
];
if (process.argv[1] && process.argv[1].endsWith('make-presets.mjs')) {
  fs.mkdirSync(new URL('../presets', import.meta.url), { recursive: true });
  for (const [id, name, desc, fn] of STAGES) { const b = builder(name, desc); fn(b); fs.writeFileSync(new URL(`../presets/${id}.json`, import.meta.url), JSON.stringify(b.C, null, 1)); }
  console.log('wrote', STAGES.length, 'presets');
}
