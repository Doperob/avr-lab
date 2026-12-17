// Netlist extraction + a small DC solver for the breadboard circuit.
import { UnionFind, nodeOf, validHole, holeKey, ROWS } from './board.js';
import { PARTS, partPinHoles, LED_COLORS } from './parts.js';
import { pinIndex, isIO, pinName } from './mcu.js';

export const VCC = 5;
export const TH_HI = 3.0, TH_LO = 1.5;

export function reservedHoles(part) {
  const r = PARTS[part.type]?.reserved; if (!r) return [];
  const out = []; for (let c = part.c + r.c0; c <= part.c + r.c1; c++) for (let g = part.g + r.g0; g <= part.g + r.g1; g++) out.push([c, g]);
  return out;
}
export function placementProblem(circuit, part, ignoreId) {
  const def = PARTS[part.type];
  if (def.unique && circuit.parts.some((p) => p.type === part.type && p.id !== ignoreId)) return `only one ${def.label} is supported`;
  const holes = partPinHoles(part);
  for (const h of holes) if (!validHole(h.c, h.g)) return 'outside the board';
  const occ = new Map(), blocked = new Map();
  for (const p of circuit.parts) if (p.id !== ignoreId) {
    for (const h of partPinHoles(p)) occ.set(holeKey(h.c, h.g), p);
    for (const [c, g] of reservedHoles(p)) blocked.set(holeKey(c, g), p);
  }
  for (const h of holes) {
    const k = holeKey(h.c, h.g);
    if (occ.has(k)) return 'hole already occupied by ' + occ.get(k).type;
    if (blocked.has(k) && part.type !== 'psu') return 'covered by the ' + PARTS[blocked.get(k).type].label;
  }
  if (part.type !== 'psu') { /* nothing else can sit under the adapter */ }
  for (const [c, g] of reservedHoles(part)) { const o = occ.get(holeKey(c, g)); if (o) return `would cover ${o.type}`; }
  if (['led', 'res', 'cap', 'xtal', 'motor'].includes(part.type)) {
    const n = new Set(); for (const h of holes) { const k = nodeOf(h.c, h.g); if (n.has(k)) return 'both legs in the same strip (short)'; n.add(k); }
  }
  return null;
}

// ui = { buttons:{id:bool}, enc:{id:phase 0..3} }
export function buildNetlist(circuit, ui = {}) {
  const uf = new UnionFind();
  const pin = new Map();                       // `${id}.${name}` -> node key
  for (const w of circuit.wires) uf.union(nodeOf(w.a.c, w.a.g), nodeOf(w.b.c, w.b.g));
  const byType = {};
  for (const p of circuit.parts) {
    (byType[p.type] ||= []).push(p);
    for (const h of partPinHoles(p)) pin.set(`${p.id}.${h.n}`, nodeOf(h.c, h.g));
  }
  const P = (p, n) => pin.get(`${p.id}.${n}`);
  for (const b of byType.btn || []) {
    uf.union(P(b, 'L0'), P(b, 'L1')); uf.union(P(b, 'R0'), P(b, 'R1'));
    if (ui.buttons?.[b.id] || b.props?.pressedLatched) uf.union(P(b, 'L0'), P(b, 'R0'));
  }
  for (const a of byType.psu || []) { uf.union(P(a, '+5V'), P(a, 'V1+')); uf.union(P(a, 'GND'), P(a, 'V1-')); }   // adapter feeds rail pairs 1 and 2
  for (const s of byType.sw || []) if (s.props?.closed) uf.union(P(s, 'a'), P(s, 'b'));
  for (const e of byType.enc || []) {
    const ph = ui.enc?.[e.id] || 0;
    if (ui.buttons?.[e.id] || e.props?.pressedLatched) uf.union(P(e, 'SW1'), P(e, 'SW2'));   // push switch
    if (ph === 1 || ph === 2) uf.union(P(e, 'A'), P(e, 'C'));
    if (ph === 2 || ph === 3) uf.union(P(e, 'B'), P(e, 'C'));
  }
  const root = (p, n) => { const k = P(p, n); return k === undefined ? null : uf.find(k); };
  return { uf, root, byType, P };
}

// ---- dense Gaussian elimination
function gauss(A, b, n) {
  for (let i = 0; i < n; i++) {
    let m = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r * n + i]) > Math.abs(A[m * n + i])) m = r;
    if (m !== i) { for (let c = 0; c < n; c++) { const t = A[i * n + c]; A[i * n + c] = A[m * n + c]; A[m * n + c] = t; } const t = b[i]; b[i] = b[m]; b[m] = t; }
    const d = A[i * n + i]; if (Math.abs(d) < 1e-18) continue;
    for (let r = i + 1; r < n; r++) {
      const f = A[r * n + i] / d; if (!f) continue;
      for (let c = i; c < n; c++) A[r * n + c] -= f * A[i * n + c];
      b[r] -= f * b[i];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i * n + c] * x[c]; x[i] = Math.abs(A[i * n + i]) < 1e-18 ? 0 : s / A[i * n + i]; }
  return x;
}

const R_PIN = 25, R_PSU = 0.05, R_LED = 15, R_MOTOR = 30, R_L293 = 3;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// pins: array(32) of {mode:'out'|'in', level:0|1}; pwm: optional Map idx->level override
function solveOnce(circuit, nl, ctx, pinLevels) {
  const { root, byType } = nl;
  const psu = byType.psu?.[0];
  const res = { warnings: [], volt: () => 0, floating: () => true };
  const vccR = psu ? root(psu, '+5V') : null, gndR = psu ? root(psu, 'GND') : null;
  if (!psu) return { ...res, powered: false };
  if (vccR === gndR) return { ...res, powered: false, short: true };
  const idx = new Map(); const nid = (r) => { if (r === null || r === undefined) return -1; if (!idx.has(r)) idx.set(r, idx.size); return idx.get(r); };
  const els = [];                      // {t:'R',a,b,r} | {t:'S',n,v,r} | {t:'LED',a,k,vf,part}
  const reach = new Set();
  const S = (r, v, rs, tag) => { const n = nid(r); if (n >= 0) els.push({ t: 'S', n, v, r: rs, tag }); };
  const Rr = (ra, rb, ohm) => { const a = nid(ra), b = nid(rb); if (a >= 0 && b >= 0 && a !== b) els.push({ t: 'R', a, b, r: Math.max(ohm, 0.001) }); };
  S(vccR, VCC, R_PSU); S(gndR, 0, R_PSU);
  const mcu = byType.mcu?.[0];
  const mcuOK = mcu && root(mcu, 'VCC') === vccR && root(mcu, 'GND') === gndR;
  if (mcu && mcuOK) {
    for (let i = 0; i < 32; i++) {
      const st = pinLevels[i]; if (!st || st.mode !== 'out') continue;
      S(root(mcu, pinName(i)), st.level ? VCC : 0, R_PIN, i);
    }
  }
  for (const r of byType.res || []) Rr(root(r, 'a'), root(r, 'b'), r.props.ohm ?? 330);
  for (const t of byType.trim || []) {
    const R = t.props.ohm ?? 10000, pos = clamp(t.props.pos ?? 0.5, 0.001, 0.999);
    Rr(root(t, 'a'), root(t, 'w'), R * pos); Rr(root(t, 'w'), root(t, 'b'), R * (1 - pos));
  }
  for (const m of byType.motor || []) Rr(root(m, 'a'), root(m, 'b'), R_MOTOR);
  const leds = (byType.led || []).map((l) => ({ t: 'LED', a: nid(root(l, 'A')), k: nid(root(l, 'K')), vf: LED_COLORS[l.props.color || 'red'].vf, part: l, on: false }));
  const extra = ctx.extraSources || [];
  for (const e of extra) S(e.r, e.v, e.rs);
  const N = idx.size;
  const solve = () => {
    const n = N, A = new Float64Array(n * n), b = new Float64Array(n);
    for (let i = 0; i < n; i++) A[i * n + i] += 1e-9;
    for (const e of els) {
      if (e.t === 'S') { const g = 1 / e.r; A[e.n * n + e.n] += g; b[e.n] += g * e.v; }
      else { const g = 1 / e.r; A[e.a * n + e.a] += g; A[e.b * n + e.b] += g; A[e.a * n + e.b] -= g; A[e.b * n + e.a] -= g; }
    }
    for (const l of leds) if (l.on && l.a >= 0 && l.k >= 0 && l.a !== l.k) {
      const g = 1 / R_LED; A[l.a * n + l.a] += g; A[l.k * n + l.k] += g; A[l.a * n + l.k] -= g; A[l.k * n + l.a] -= g;
      b[l.a] += g * l.vf; b[l.k] -= g * l.vf;
    }
    return gauss(A, b, n);
  };
  let x = solve();
  for (let it = 0; it < 6; it++) {
    let changed = false;
    for (const l of leds) {
      if (l.a < 0 || l.k < 0) continue;
      const vd = x[l.a] - x[l.k], want = l.on ? vd - 0.02 * 0 > l.vf - 0.35 : vd > l.vf;
      if (want !== l.on) { l.on = want; changed = true; }
    }
    if (!changed) break; x = solve();
  }
  // reachability (nodes with a DC path to some source)
  const adj = Array.from({ length: N }, () => []);
  for (const e of els) if (e.t === 'R') { adj[e.a].push(e.b); adj[e.b].push(e.a); }
  for (const l of leds) if (l.on) { adj[l.a].push(l.k); adj[l.k].push(l.a); }
  const q = []; for (const e of els) if (e.t === 'S') { if (!reach.has(e.n)) { reach.add(e.n); q.push(e.n); } }
  while (q.length) { const u = q.pop(); for (const v of adj[u]) if (!reach.has(v)) { reach.add(v); q.push(v); } }
  const volt = (r) => { const n = idx.get(r); return n === undefined ? 0 : x[n]; };
  const floating = (r) => { const n = idx.get(r); return n === undefined || !reach.has(n); };
  const ledI = leds.map((l) => ({ part: l.part, on: l.on, mA: l.on ? Math.max(0, (x[l.a] - x[l.k] - l.vf) / R_LED * 1000) : 0 }));
  const pinI = {}; for (const e of els) if (e.t === 'S' && typeof e.tag === 'number') pinI[e.tag] = (e.v - x[e.n]) / e.r * 1000;
  return { powered: true, vccR, gndR, volt, floating, ledI, pinI, mcuOK };
}

// Full evaluation: solves the circuit, drives digital parts (L293D), averages over PWM pins.
export function evaluate(circuit, ctx) {
  const ui = ctx.ui || {};
  const nl = buildNetlist(circuit, ui);
  const { root, byType } = nl;
  const pinsIn = ctx.pins;
  const warnings = [];
  const out = { warnings, leds: {}, lcd: null, servo: [], motors: {}, lbar: [], mcuIn: new Array(32).fill(null), powered: false, vcc: 0 };
  const mcu = byType.mcu?.[0], psu = byType.psu?.[0];
  if (!psu) warnings.push({ k: 'nopsu', sev: 'error', msg: 'No power source: place the "USB 5 V power" part on a rail pair.' });

  const pwmPins = [];
  // Pins on the LCD / servo / header nets cannot influence LEDs or the motor: never treat them as PWM (an LCD that is being written
  // makes its pins look PWM-like and would otherwise disable the PWM averaging of the pins that matter).
  const skipNets = new Set();
  for (const l of byType.lcd || []) for (const n of ['RS', 'RW', 'E', 'VDC', 'D4', 'D5', 'D6', 'D7']) skipNets.add(root(l, n));
  for (const sv of byType.servo || []) skipNets.add(root(sv, 'SIG'));
  for (let i = 0; i < 32 && pwmPins.length < 4; i++) {
    const p = pinsIn[i]; if (!p || p.mode !== 'out' || p.duty == null || !(p.duty > 0.03 && p.duty < 0.97)) continue;
    if (mcu && skipNets.has(root(mcu, pinName(i)))) continue;
    pwmPins.push(i);
  }
  const combos = 1 << pwmPins.length;
  let base = null;
  const accLed = new Map(), accMotor = new Map();
  const runState = (levels) => {
    // pass 1 (no digital outputs) -> logic inputs of L293D -> pass 2
    let s = solveOnce(circuit, nl, {}, levels);
    if (!s.powered) return s;
    const extra = [];
    for (const d of byType.l293d || []) {
      const vs = s.volt(root(d, 'VCC2')), v1 = s.volt(root(d, 'VCC1'));
      if (v1 < 4 || s.volt(root(d, 'GND4')) > 0.5) continue;
      for (const [en, ins, outs] of [['EN12', ['IN1', 'IN2'], ['OUT1', 'OUT2']], ['EN34', ['IN3', 'IN4'], ['OUT3', 'OUT4']]]) {
        const e = s.volt(root(d, en)) > 2.3;
        if (!e) continue;
        for (let k = 0; k < 2; k++) { const hi = s.volt(root(d, ins[k])) > 2.3; extra.push({ r: root(d, outs[k]), v: hi ? Math.max(0, vs - 1.4) : 0.3, rs: R_L293 }); }
      }
    }
    if (extra.length) s = solveOnce(circuit, nl, { extraSources: extra }, levels);
    return s;
  };
  const nominal = pinsIn.map((p) => (p ? { ...p } : null));
  for (const i of pwmPins) nominal[i].level = pinsIn[i].duty >= 0.5 ? 1 : 0;
  base = runState(nominal);
  const accumulate = (s, w) => {
    for (const li of s.ledI) accLed.set(li.part.id, (accLed.get(li.part.id) || 0) + li.mA * w);
    for (const m of byType.motor || []) accMotor.set(m.id, (accMotor.get(m.id) || 0) + (s.volt(root(m, 'a')) - s.volt(root(m, 'b'))) * w);
  };
  if (base.powered) {
    if (combos > 1) {
      for (let c = 0; c < combos; c++) {
        const levels = pinsIn.map((p) => (p ? { ...p } : null)); let w = 1;
        pwmPins.forEach((i, j) => { const hi = (c >> j) & 1, d = pinsIn[i].duty; levels[i].level = hi; w *= hi ? d : 1 - d; });
        if (w > 1e-4) accumulate(runState(levels), w);
      }
    } else accumulate(base, 1);
  }
  if (base.short) warnings.push({ k: 'short', sev: 'error', msg: 'Short circuit: +5 V and GND are connected - the fuse blows, everything is off.' });
  out.powered = !!base.powered; out.vcc = base.powered ? VCC : 0;
  if (!base.powered) return out;
  out.base = base;

  // MCU supply checks
  if (mcu) {
    const chk = [['VCC', base.vccR, '+5 V'], ['AVCC', base.vccR, '+5 V'], ['GND', base.gndR, 'GND'], ['GND2', base.gndR, 'GND']];
    for (const [n, r, nm] of chk) if (root(mcu, n) !== r) warnings.push({ k: 'mcu-' + n, sev: 'error', msg: `ATmega pin ${n === 'GND2' ? '31 (GND)' : n === 'GND' ? '11 (GND)' : n === 'VCC' ? '10 (VCC)' : '30 (AVCC)'} is not connected to ${nm} - the chip would not run.` });
    out.mcuPowered = base.mcuOK && root(mcu, 'AVCC') === base.vccR && root(mcu, 'GND2') === base.gndR;
    const xt = (byType.xtal || []).some((x) => { const a = root(x, 'a'), b = root(x, 'b'), p1 = root(mcu, 'XTAL1'), p2 = root(mcu, 'XTAL2'); return (a === p1 && b === p2) || (a === p2 && b === p1); });
    if (!xt) warnings.push({ k: 'xtal', sev: 'warn', msg: 'No 20 MHz crystal between XTAL1 and XTAL2 (pins 13/12). The simulator still runs at 20 MHz, real hardware would not.' });
    else {
      const caps = (n) => (byType.cap || []).some((c) => (root(c, 'a') === root(mcu, n) && root(c, 'b') === base.gndR) || (root(c, 'b') === root(mcu, n) && root(c, 'a') === base.gndR));
      if (!caps('XTAL1') || !caps('XTAL2')) warnings.push({ k: 'xtalcap', sev: 'warn', msg: 'Crystal load capacitors (33 pF from XTAL1/XTAL2 to GND) missing.' });
    }
    // external levels for input pins + contention / floating warnings
    const members = new Map();
    for (const p of circuit.parts) if (['btn', 'enc', 'sw', 'trim', 'lbar'].includes(p.type)) for (const h of partPinHoles(p)) { const r = nl.uf.find(nodeOf(h.c, h.g)); members.set(r, (members.get(r) || 0) + 1); }
    for (let i = 0; i < 32; i++) {
      const st = pinsIn[i]; if (!st) continue;
      const r = root(mcu, pinName(i)); if (r === null) continue;
      if (st.mode === 'out') {
        const I = base.pinI?.[i]; if (I !== undefined && Math.abs(I) > 40 && out.mcuPowered) warnings.push({ k: 'iout' + i, sev: 'error', msg: `${pinName(i)} sources/sinks ${Math.abs(I).toFixed(0)} mA (absolute max 40 mA) - short or missing series resistor.` });
        continue;
      }
      if (!out.mcuPowered) { out.mcuIn[i] = -1; continue; }
      if (base.floating(r)) {
        out.mcuIn[i] = -1;
        if ((members.get(r) || 0) > 0 && !st.pullup && !(byType.lbar || []).some((l) => root(l, 'OUT') === r)) warnings.push({ k: 'float' + i, sev: 'info', msg: `${pinName(i)} is an input with nothing driving it (floating) - add a pull-up resistor or enable the internal pull-up.` });
      } else {
        const v = base.volt(r), prev = ctx.prev?.[i] ?? 0;
        out.mcuIn[i] = v >= TH_HI ? 1 : v <= TH_LO ? 0 : prev;
      }
    }
  }
  const mcuPinsOn = (r) => { const l = []; if (mcu) for (let i = 0; i < 32; i++) if (root(mcu, pinName(i)) === r) l.push(i); return l; };
  // LEDs
  for (const l of circuit.parts.filter((p) => p.type === 'led')) {
    const mA = accLed.get(l.id) ?? 0, burnt = mA > 35;
    if (burnt) warnings.push({ k: 'led' + l.id, sev: 'error', msg: `LED ${l.id}: ${mA.toFixed(0)} mA - burnt out. Use a series resistor (330 ohm).` });
    out.leds[l.id] = { mA, b: burnt ? 0 : Math.pow(clamp(mA / 10, 0, 1), 0.6), burnt };
  }
  // LCD
  const lcd = byType.lcd?.[0];
  if (lcd) {
    const V = (n) => base.volt(root(lcd, n)), gnd = base.volt(root(lcd, 'GND'));
    const names = ['RS', 'RW', 'E', 'VDC', 'D4', 'D5', 'D6', 'D7'], map = {};
    for (const n of names) {
      const r = root(lcd, n); const pins = mcuPinsOn(r);
      map[n] = pins.length === 1 ? pins[0] : (n === 'VDC' && r === base.vccR ? 'vcc' : n === 'RW' && r === base.gndR ? 'gnd' : null);
    }
    const gndOk = root(lcd, 'GND') === base.gndR || Math.abs(gnd) < 0.3;
    const vdd = n => V(n);
    const vdc = map.VDC === 'vcc' ? VCC : (map.VDC != null ? (pinsIn[map.VDC]?.mode === 'out' ? (pinsIn[map.VDC].level ? VCC : 0) : V('VDC')) : V('VDC'));
    const contrast = vdc - V('VEE');
    out.lcd = { map, powered: gndOk && vdc > 3.0, contrast, backlight: V('VLED') - gnd > 2.2 && gndOk, ready: names.every((n) => map[n] != null || n === 'RW') };
    out.lcd.vdcPin = typeof map.VDC === 'number' ? map.VDC : null;
    if (out.lcd.powered && !out.lcd.ready) warnings.push({ k: 'lcdwire', sev: 'warn', msg: 'LCD: RS/E/D4-D7 must each connect to exactly one ATmega pin (RW may go to GND).' });
  }
  // servo
  for (const s of byType.servo || []) {
    const r = root(s, 'SIG'), pw = base.volt(root(s, 'V+')) > 4 && base.volt(root(s, 'GND')) < 0.5;
    const pins = mcuPinsOn(r); out.servo.push({ id: s.id, pin: pins.length === 1 ? pins[0] : null, powered: pw });
  }
  for (const m of byType.motor || []) out.motors[m.id] = { v: accMotor.get(m.id) ?? 0 };
  for (const lb of byType.lbar || []) {
    const r = root(lb, 'OUT'); out.lbar.push({ id: lb.id, pin: mcuPinsOn(r)[0] ?? null, slots: lb.props.slots || 20, powered: base.volt(root(lb, 'VCC')) > 4 && base.volt(root(lb, 'GND')) < 0.5 });
  }
  return out;
}

// ---- Thevenin equivalent seen by an MCU pin + capacitance on that node -> RC time constant [s]
const capVal = (s) => { const m = /^([\d.]+)\s*([pnuµm]?)/i.exec(String(s)); if (!m) return 0; return +m[1] * ({ p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3 }[m[2].toLowerCase()] ?? 1e-9); };
export function rcTau(circuit, ui, pinIdx, pinsIn) {
  const nl = buildNetlist(circuit, ui); const { root, byType } = nl;
  const mcu = byType.mcu?.[0], psu = byType.psu?.[0]; if (!mcu || !psu) return 0;
  const r = root(mcu, pinName(pinIdx)); const gnd = root(psu, 'GND'); if (r === null) return 0;
  let C = 0; for (const c of byType.cap || []) { const a = root(c, 'a'), b = root(c, 'b'); if ((a === r && b === gnd) || (b === r && a === gnd)) C += capVal(c.props.val); }
  if (!C) return 0;
  const lv = pinsIn.map((p) => ({ ...p, mode: 'in' }));
  const v1 = solveOnce(circuit, nl, { extraSources: [{ r, v: 0, rs: 1000 }] }, lv).volt(r);
  const v2 = solveOnce(circuit, nl, { extraSources: [{ r, v: VCC, rs: 1000 }] }, lv).volt(r);
  // V = (Voc*Rt + Vs*Rth)/(Rth+Rt)  =>  (V2-V1)/Vcc = Rth/(Rth+Rt)
  const a = (v2 - v1) / VCC; if (a > 0.9995 || a < 0) return 0;
  return Math.min(1000 * a / (1 - a), 1e7) * C;
}
