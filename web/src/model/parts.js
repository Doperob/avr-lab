// Part catalogue. Pin offsets are (dx, dy) in grid units from the anchor hole (column, global row).
// Rotation 1 transposes (dx,dy) so two-legged parts can stand upright (e.g. from a rail into an area).
import { DIP40 } from './mcu.js';

const two = (a, b) => (p) => [{ n: a, dx: 0, dy: 0 }, { n: b, dx: p.span, dy: 0 }];
const row = (names, dy = 0) => names.map((n, i) => ({ n, dx: i, dy }));

export const PARTS = {
  psu: { label: 'USB power + programmer adapter', group: 'Power', unique: true, props: {},
    // the green adapter board of the script: feeds the upper two rail pairs (R0, R1); it covers columns 2-13
    pins: () => [{ n: 'GND', dx: 0, dy: 0 }, { n: '+5V', dx: 0, dy: 1 }, { n: 'V1-', dx: 0, dy: 12 }, { n: 'V1+', dx: 0, dy: 13 }],
    reserved: { c0: -6, c1: 5, g0: 0, g1: 13 },
    hint: 'Power/programming adapter (script part 1). Feeds rail pairs 1 and 2; its 10-pin JTAG ribbon goes to the PC.' },
  mcu: { label: 'ATmega1284P', group: 'Chip', unique: true, props: {},
    // top row (pins 40..21) in row J of area 1, bottom row (pins 1..20) in row A of area 2 - the chip straddles rail pair 2 (script figure)
    pins: () => DIP40.map((n, i) => { const k = i + 1; return k <= 20 ? { n, dx: k - 1, dy: 3, num: k } : { n, dx: 40 - k, dy: 0, num: k }; }),
    hint: 'DIP-40; anchor = pin 40 (row J of area 1). The script plugs it into columns 15-34.' },
  hdr: { label: 'JTAG header + RST wire', group: 'Chip', unique: true, props: {},
    pins: () => [{ n: 'GND', dx: 0, dy: 0 }, { n: 'VCC', dx: 1, dy: 0 }, { n: 'TDI', dx: 4, dy: 0 }, { n: 'TDO', dx: 5, dy: 0 }, { n: 'TMS', dx: 6, dy: 0 }, { n: 'TCK', dx: 7, dy: 0 }, { n: 'RST', dx: -1, dy: 5 }],
    hint: 'Pin header that connects the programmer ribbon cable to the chip (not simulated electrically)' },
  led: { label: 'LED', group: 'Basic', props: { color: 'red', span: 2 }, pins: two('A', 'K'), hint: 'A = anode (+). A negative leg spacing mirrors the part.' },
  res: { label: 'Resistor', group: 'Basic', props: { ohm: 330, span: 3 }, pins: two('a', 'b') },
  cap: { label: 'Capacitor', group: 'Basic', props: { val: '10n', span: 1 }, pins: two('a', 'b') },
  xtal: { label: 'Crystal 20 MHz', group: 'Basic', props: { mhz: 20, span: 1 }, pins: two('a', 'b') },
  btn: { label: 'Push button', group: 'Input', props: { latch: false },
    pins: () => [{ n: 'L0', dx: 0, dy: 0 }, { n: 'R0', dx: 2, dy: 0 }, { n: 'L1', dx: 0, dy: 2 }, { n: 'R1', dx: 2, dy: 2 }],
    hint: 'Tactile switch; legs in rows F and H. Click = press, Shift+click = latch.' },
  sw: { label: 'Slide switch', group: 'Input', props: { closed: false, span: 2 }, pins: two('a', 'b'), hint: 'Click to toggle' },
  enc: { label: 'Rotary encoder with push switch', group: 'Input', props: {},
    pins: () => [{ n: 'B', dx: 0, dy: 0 }, { n: 'C', dx: 1, dy: 0 }, { n: 'A', dx: 2, dy: 0 }, { n: 'SW1', dx: 0, dy: 4 }, { n: 'SW2', dx: 2, dy: 4 }],
    hint: 'Turn: drag on the knob, mouse wheel or the arrow buttons. Click the knob = push switch (SW1-SW2).' },
  trim: { label: 'Trimmer (potentiometer)', group: 'Input', props: { ohm: 10000, pos: 0.5 },
    pins: () => [{ n: 'w', dx: 0, dy: 0 }, { n: 'a', dx: -1, dy: 2 }, { n: 'b', dx: 1, dy: 2 }], hint: 'Wiper on top, ends below. Drag or use the mouse wheel to turn.' },
  lcd: { label: 'LCD 16x2 (EA W162B)', group: 'Output', unique: true, props: {},
    pins: () => row(['GND', 'VDC', 'VEE', 'RS', 'RW', 'E', 'nc7', 'nc8', 'nc9', 'nc10', 'D4', 'D5', 'D6', 'D7', 'VLED', 'GND16']),
    hint: 'Module with 16 pins in one row; D0-D3 are not connected (4-bit mode). Only one LCD is supported.' },
  servo: { label: 'Servo', group: 'Output', unique: true, props: {}, pins: () => row(['GND', 'V+', 'SIG']), hint: 'Connector pins GND, V+, signal. Only one servo is supported.' },
  motor: { label: 'DC motor + slotted disc', group: 'Output', unique: true, props: { span: 3 }, pins: two('a', 'b'), hint: 'Only one motor is supported.' },
  l293d: { label: 'L293D H-bridge', group: 'Chip', unique: true, props: {},
    pins: () => {
      const n = ['EN12', 'IN1', 'OUT1', 'GND4', 'GND5', 'OUT2', 'IN2', 'VCC2', 'EN34', 'IN3', 'OUT3', 'GND12', 'GND13', 'OUT4', 'IN4', 'VCC1'];
      return n.map((name, i) => { const k = i + 1; return k <= 8 ? { n: name, dx: k - 1, dy: 1, num: k } : { n: name, dx: 16 - k, dy: 0, num: k }; });
    }, hint: 'DIP-16 across the centre gap (anchor = pin 16, upper row)' },
  lbar: { label: 'Light barrier', group: 'Input', unique: true, props: { slots: 20 }, pins: () => row(['VCC', 'GND', 'OUT']), hint: 'Reads the slotted disc on the DC motor' },
};

export const LED_COLORS = { red: { vf: 1.9, rgb: '#ff3b30' }, yellow: { vf: 2.0, rgb: '#ffd60a' }, green: { vf: 2.1, rgb: '#30d158' }, blue: { vf: 3.0, rgb: '#0a84ff' }, white: { vf: 3.1, rgb: '#f2f2f7' } };

export function fmtOhm(v) { return v >= 1e6 ? v / 1e6 + 'M' : v >= 1e3 ? v / 1e3 + 'k' : v + ''; }
export function parseOhm(s) {
  const m = /^\s*([\d.]+)\s*([kKmM]?)/.exec(String(s)); if (!m) return null;
  return +m[1] * ({ k: 1e3, K: 1e3, m: 1e6, M: 1e6 }[m[2]] || 1);
}

export function pinsOf(part) {
  const def = PARTS[part.type];
  const props = { ...def.props, ...(part.props || {}) };
  return def.pins(props).map((p) => (part.rot ? { ...p, dx: p.dy, dy: p.dx } : p));
}
export function partPinHoles(part) {
  return pinsOf(part).map((p) => ({ ...p, c: part.c + p.dx, g: part.g + p.dy }));
}
export const defaultProps = (type) => ({ ...PARTS[type].props });
