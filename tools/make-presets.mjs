// Builds presets/*.json programmatically (and so keeps them consistent with the part catalogue).
import fs from 'node:fs';
export function builder() {
  const C = { version: 1, parts: [], wires: [] }; const n = {};
  const part = (type, c, g, opt = {}) => { n[type] = (n[type] || 0) + 1; const p = { id: `${type}${n[type]}`, type, c, g, rot: opt.rot || 0, props: opt.props || {} }; C.parts.push(p); return p; };
  const wire = (c1, g1, c2, g2, color = 'green') => C.wires.push({ id: `w${C.wires.length + 1}`, a: { c: c1, g: g1 }, b: { c: c2, g: g2 }, color });
  return { C, part, wire };
}
// rows: R0=0,1  S0=2..11  R1=12,13  S1=14..23 (E=18,F=19)  R2=24,25  S2=26..35  R3=36,37
export function course() {
  const { C, part, wire } = builder();
  part('psu', 1, 0);
  wire(2, 0, 2, 12, 'red'); wire(3, 1, 3, 13, 'blue'); wire(4, 12, 4, 24, 'red'); wire(5, 13, 5, 25, 'blue');
  part('mcu', 10, 18);
  wire(19, 21, 19, 24, 'red'); wire(20, 21, 20, 25, 'blue'); wire(20, 16, 20, 12, 'red'); wire(19, 16, 19, 13, 'blue');
  part('xtal', 21, 20, { props: { span: 1 } });
  part('cap', 21, 22, { rot: 1, props: { val: '33p', span: 3 } }); part('cap', 22, 22, { rot: 1, props: { val: '33p', span: 3 } });
  // LED (active low: Vcc - 330R - LED - PD0)
  wire(23, 23, 34, 20, 'yellow');
  part('led', 32, 21, { props: { color: 'green', span: 2 } });
  part('res', 32, 22, { rot: 1, props: { ohm: 330, span: 2 } });
  // button on PD3 (pull-up 10k, series 10k, 100n)
  part('btn', 36, 30);
  part('res', 36, 24, { rot: 1, props: { ohm: 10000, span: 4 } });
  part('res', 36, 27, { props: { ohm: 10000, span: 3 } });
  part('cap', 39, 25, { rot: 1, props: { val: '100n', span: 3 } });
  wire(38, 29, 38, 25, 'blue'); wire(39, 29, 26, 22, 'orange');
  // rotary encoder: B -> PD1, A -> PD2 (10k pull-up, 10k series, 10n each)
  part('enc', 44, 30); wire(46, 29, 46, 25, 'blue');
  part('res', 44, 24, { rot: 1, props: { ohm: 10000, span: 4 } }); part('res', 41, 27, { props: { ohm: 10000, span: 3 } });
  part('cap', 41, 25, { rot: 1, props: { val: '10n', span: 3 } }); wire(41, 29, 24, 22, 'orange');
  part('res', 48, 24, { rot: 1, props: { ohm: 10000, span: 4 } }); part('res', 48, 27, { props: { ohm: 10000, span: 3 } });
  part('cap', 51, 25, { rot: 1, props: { val: '10n', span: 3 } }); wire(51, 29, 25, 22, 'orange');
  // LCD on PB0..PB7
  part('lcd', 10, 26);
  [[10, 13], [11, 14], [12, 15], [13, 11], [14, 20], [15, 21], [16, 22], [17, 23]].forEach(([mc, lc]) => wire(mc, 22, lc, 27, 'purple'));
  wire(10, 27, 10, 25, 'blue'); wire(25, 27, 25, 25, 'blue');
  part('res', 12, 24, { rot: 1, props: { ohm: 100000, span: 3 } });
  part('trim', 28, 28); wire(28, 29, 12, 29, 'gray'); wire(29, 29, 28, 30, 'gray'); wire(30, 29, 30, 25, 'blue');
  part('res', 24, 24, { rot: 1, props: { ohm: 330, span: 3 } });
  // servo on PD5 / OC1A
  part('servo', 40, 10); wire(40, 11, 40, 13, 'blue'); wire(41, 11, 41, 12, 'red'); wire(42, 11, 28, 21, 'orange');
  return C;
}
export function empty() { const { C, part, wire } = builder(); part('psu', 1, 0); wire(2, 0, 2, 12, 'red'); wire(3, 1, 3, 13, 'blue'); wire(4, 12, 4, 24, 'red'); wire(5, 13, 5, 25, 'blue'); return C; }
// Course board + L293D H-bridge, DC motor and light barrier on area 1 (S0).
// PD4/OC1B = enable (PWM), PC0 = IN1, PC1 = IN2, PD6/ICP1 = light barrier output. All editable in the builder.
export function motor() {
  const C = course();
  const part = (type, c, g, opt = {}) => { const n = C.parts.filter((p) => p.type === type).length + 1; C.parts.push({ id: `${type}${n}`, type, c, g, rot: opt.rot || 0, props: opt.props || {} }); };
  const wire = (c1, g1, c2, g2, color = 'green') => C.wires.push({ id: `m${C.wires.length + 1}`, a: { c: c1, g: g1 }, b: { c: c2, g: g2 }, color });
  part('l293d', 20, 6);
  wire(20, 4, 20, 0, 'red'); wire(24, 4, 24, 1, 'blue');          // VCC1 (pin 16), GND (pin 12/13 share a strip each)
  wire(27, 9, 27, 12, 'red'); wire(23, 9, 23, 13, 'blue'); wire(24, 9, 24, 13, 'blue'); // VCC2 (pin 8), GND pins 4,5
  wire(23, 4, 23, 1, 'blue');                                       // GND pin 13
  wire(20, 9, 27, 22, 'orange');                                    // EN1,2 <- PD4 (OC1B)
  wire(21, 10, 28, 16, 'purple');                                   // IN1  <- PC0
  wire(26, 10, 27, 16, 'purple');                                   // IN2  <- PC1
  part('motor', 22, 10, { props: { span: 3 } });                    // OUT1 (col 22) .. OUT2 (col 25)
  part('lbar', 46, 10);
  wire(46, 11, 46, 12, 'red'); wire(47, 11, 47, 13, 'blue'); wire(48, 11, 29, 21, 'yellow');   // OUT -> PD6 (ICP1)
  return C;
}
if (process.argv[1] && process.argv[1].endsWith('make-presets.mjs')) {
  fs.mkdirSync(new URL('../presets', import.meta.url), { recursive: true });
  for (const [name, f] of Object.entries({ course, empty, motor })) fs.writeFileSync(new URL(`../presets/${name}.json`, import.meta.url), JSON.stringify(f(), null, 1));
  console.log('presets written');
}
