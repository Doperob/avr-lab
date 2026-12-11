// Part catalogue. Pin offsets are (dx, dy) in grid units from the anchor hole (column, global row).
// Rotation 1 transposes (dx,dy) so two-legged parts can stand upright (e.g. from a rail into an area).
import { DIP40 } from './mcu.js';

const two = (a, b) => (p) => [{ n: a, dx: 0, dy: 0 }, { n: b, dx: p.span, dy: 0 }];
const row = (names, dy = 0) => names.map((n, i) => ({ n, dx: i, dy }));

export const PARTS = {
  psu: { label: 'USB 5 V power', group: 'Power', unique: true, props: {}, pins: () => [{ n: '+5V', dx: 0, dy: 0 }, { n: 'GND', dx: 0, dy: 1 }],
    hint: 'Plug into the + and - holes of a rail pair' },
  mcu: { label: 'ATmega1284P', group: 'Chip', unique: true, props: {},
    pins: () => DIP40.map((n, i) => { const k = i + 1; return k <= 20 ? { n, dx: k - 1, dy: 1, num: k } : { n, dx: 40 - k, dy: 0, num: k }; }),
    hint: 'DIP-40, straddles the centre gap (anchor = pin 40 on row E)' },
  led: { label: 'LED', group: 'Basic', props: { color: 'red', span: 2 }, pins: two('A', 'K'), hint: 'A = anode (long leg), K = cathode' },
  res: { label: 'Resistor', group: 'Basic', props: { ohm: 330, span: 3 }, pins: two('a', 'b') },
  cap: { label: 'Capacitor', group: 'Basic', props: { val: '10n', span: 1 }, pins: two('a', 'b') },
  xtal: { label: 'Crystal', group: 'Basic', props: { mhz: 20, span: 1 }, pins: two('a', 'b') },
  btn: { label: 'Push button', group: 'Input', props: { latch: false },
    pins: () => [{ n: 'L0', dx: 0, dy: 0 }, { n: 'R0', dx: 2, dy: 0 }, { n: 'L1', dx: 0, dy: 1 }, { n: 'R1', dx: 2, dy: 1 }],
    hint: '4-leg tactile switch; place across the centre gap. Click = press, Shift+click = latch' },
  sw: { label: 'Slide switch', group: 'Input', props: { closed: false, span: 2 }, pins: two('a', 'b') },
  enc: { label: 'Rotary encoder', group: 'Input', props: {}, pins: () => [{ n: 'B', dx: 0, dy: 0 }, { n: 'C', dx: 2, dy: 0 }, { n: 'A', dx: 4, dy: 0 }],
    hint: 'Mechanical quadrature encoder B-C-A. Rest position: both contacts open' },
  trim: { label: 'Trimmer', group: 'Input', props: { ohm: 10000, pos: 0.5 }, pins: () => row(['a', 'w', 'b']), hint: 'Potentiometer a - wiper - b' },
  lcd: { label: 'LCD 16x2 (EA W162B)', group: 'Output', unique: true, props: {},
    pins: () => row(['GND', 'VDC', 'VEE', 'RS', 'RW', 'E', 'nc7', 'nc8', 'nc9', 'nc10', 'D4', 'D5', 'D6', 'D7', 'VLED', 'GND16']),
    hint: '16 pins in one row; D0-D3 not connected (4-bit mode)' },
  servo: { label: 'Servo', group: 'Output', props: {}, pins: () => row(['GND', 'V+', 'SIG']) },
  motor: { label: 'DC motor', group: 'Output', props: { span: 2 }, pins: two('a', 'b') },
  l293d: { label: 'L293D H-bridge', group: 'Chip', props: {},
    pins: () => {
      const n = ['EN12', 'IN1', 'OUT1', 'GND4', 'GND5', 'OUT2', 'IN2', 'VCC2', 'EN34', 'IN3', 'OUT3', 'GND12', 'GND13', 'OUT4', 'IN4', 'VCC1'];
      return n.map((name, i) => { const k = i + 1; return k <= 8 ? { n: name, dx: k - 1, dy: 1, num: k } : { n: name, dx: 16 - k, dy: 0, num: k }; });
    }, hint: 'DIP-16 across the gap (anchor = pin 16 on row E)' },
  lbar: { label: 'Light barrier', group: 'Input', props: { slots: 20 }, pins: () => row(['VCC', 'GND', 'OUT']), hint: 'Reads the slotted disc on the DC motor' },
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
