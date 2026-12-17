// Simulation controller: connects the breadboard model to the simhost process.
//  - turns host pin states into circuit evaluations (LED brightness, LCD power, servo ...)
//  - sends resolved input levels (buttons, encoder, pull-ups) back to the host
//  - models contact bounce + RC filtering in simulated time
import { Emitter, clamp } from './util.js';
import { evaluate, rcTau, VCC, TH_HI, TH_LO } from './model/netlist.js';
import { hostName, pinName } from './model/mcu.js';

const allIn = () => Array.from({ length: 32 }, () => ({ mode: 'in', level: 0, pullup: false, duty: null }));

export class Sim extends Emitter {
  constructor(bus, app) {
    super(); this.bus = bus; this.app = app;
    this.pins = allIn(); this.ui = { buttons: {}, enc: {} };
    this.prevIn = new Int8Array(32); this.sentExt = new Int8Array(32).fill(-9);
    this.status = { st: 'stopped', cyc: 0, pc: 0 }; this.freq = 20e6; this.bounce = false; this.speed = 1;
    this.lcdSent = ''; this.res = null; this.regs = null; this.lcd = null;
    this.motor = {}; this.pulse = new Map(); this.servo = { angle: 90, us: 1500, ok: false, rise: null };
    this.pendingRun = false; this.timer = null; this.dirty = false; this.holdUntil = 0;
    bus.on('msg', (m) => this.onMsg(m));
    bus.on('close', () => { this.status = { ...this.status, st: 'stopped' }; this.emit('status', this.status); });
  }
  send(line) { this.bus.cmd(line); }

  // ------------------------------------------------------------ host messages
  onMsg(m) {
    switch (m.t) {
      case 'hello':
        this.freq = m.f; this.sentExt.fill(-9); this.lcdSent = ''; this.pins = allIn(); this.pulse.clear(); this.servo.rise = null;
        this.regs = null; this.lcd = null; this.motor = {}; this.servo.ok = false; this.holdUntil = 0;
        this.send('bpclear'); for (const a of this.app.breakpointAddrs?.() || []) this.send('bp ' + a.toString(16));
        this.send(`speed ${this.speed}`); this.runEval(true);
        this.emit('hello', m);
        if (this.pendingRun) { this.pendingRun = false; if (this.canRun()) this.run(); else this.emit('blocked'); }
        break;
      case 'b': this.onBatch(m); break;
      case 'regs': this.regs = m; this.emit('regs', m); break;
      case 'lcd': this.lcd = m; this.emit('lcd', m); break;
      case 'mem': this.emit('mem', m); break;
      case 'warn': this.emit('warn', m); break;
      case 'end': this.emit('end', m); break;
      case 'exit': this.status = { ...this.status, st: 'stopped' }; this.emit('status', this.status); break;
      case 'fatal': this.emit('fatal', m); break;
    }
  }
  onBatch(m) {
    // after a pause/run click keep the optimistic state for a moment: batches already in flight still carry the old state
    const st = (performance.now() < this.holdUntil && this.status.st !== 'stopped' && m.st !== 'done' && m.st !== 'crashed') ? this.status.st : m.st;
    this.status = { st, cyc: m.cyc, pc: m.pc };
    let changed = false;
    for (let p = 0; p < 4; p++) {
      const ddr = m.ports[p * 3], port = m.ports[p * 3 + 1];
      for (let b = 0; b < 8; b++) {
        const i = p * 8 + b, out = (ddr >> b) & 1, lv = (port >> b) & 1, pu = !out && lv ? 1 : 0, d = m.duty[i] / 255;
        const P = this.pins[i];
        const mode = out ? 'out' : 'in';
        if (P.mode !== mode || P.level !== lv || P.pullup !== !!pu || (P.duty == null ? true : Math.abs(P.duty - d) > 0.02)) changed = true;
        P.mode = mode; P.level = lv; P.pullup = !!pu; P.duty = d;
      }
    }
    if (m.ed.length) { this.trackServo(m.ed); this.emit('edges', m.ed, m); }
    this.emit('status', this.status);
    if (changed) this.scheduleEval();
  }
  trackServo(ed) {
    const pin = this.res?.servo?.[0]?.pin; if (pin == null) return;
    const us = this.freq / 1e6;
    for (const [c, p, l] of ed) {
      if (p !== pin) continue;
      if (l) this.servo.rise = c;
      else if (this.servo.rise != null) {
        const w = (c - this.servo.rise) / us; this.servo.rise = null;
        if (w > 300 && w < 3000) { this.servo.us = w; this.servo.angle = clamp((w - 1000) / 1000 * 180, 0, 180); this.servo.ok = true; }
      }
    }
  }

  // ------------------------------------------------------------ evaluation
  scheduleEval() { if (this.timer) return; this.timer = setTimeout(() => { this.timer = null; this.runEval(); }, 25); }
  extWith(ui) {
    const r = evaluate(this.app.circuit, { pins: allIn(), ui, prev: this.prevIn });
    return Array.from(r.mcuIn, (v) => (v === null ? -1 : v));
  }
  runEval(force) {
    const circuit = this.app.circuit;
    const res = evaluate(circuit, { pins: this.pins, ui: this.ui, prev: this.prevIn });
    this.res = res;
    const idle = this.pins.some((p) => p.mode === 'out') ? this.extWith(this.ui) : null;
    for (let i = 0; i < 32; i++) {
      if (this.pulse.has(i)) continue;
      let v = this.pins[i].mode === 'in' ? res.mcuIn[i] : idle ? idle[i] : null;
      if (v === null || v === undefined) v = -1;
      if (v >= 0) this.prevIn[i] = v;
      if (force || v !== this.sentExt[i]) { this.send(`ext ${hostName(i)[0]} ${hostName(i)[1]} ${v < 0 ? 'z' : v}`); this.sentExt[i] = v; }
    }
    // LCD wiring -> host
    if (res.lcd && res.lcd.ready) {
      const mp = res.lcd.map, nm = (v) => (typeof v === 'number' ? hostName(v) : '-');
      const cfg = `lcd ${['RS', 'RW', 'E', 'VDC', 'D4', 'D5', 'D6', 'D7'].map((k) => nm(mp[k])).join(' ')}`;
      if (cfg !== this.lcdSent) { this.send(cfg); this.lcdSent = cfg; }
    } else if (this.lcdSent !== 'off') { this.send('lcdoff'); this.lcdSent = 'off'; }
    this.emit('eval', res);
  }
  // pins an input device change affects: returns ext arrays for given UI state
  async setUi(patch) { this.ui = { buttons: { ...this.ui.buttons, ...(patch.buttons || {}) }, enc: { ...this.ui.enc, ...(patch.enc || {}) } }; this.runEval(); }

  // ------------------------------------------------------------ user input devices
  press(id, pressed) {
    const before = { ...this.ui, buttons: { ...this.ui.buttons }, enc: { ...this.ui.enc } };
    const after = { ...before, buttons: { ...before.buttons, [id]: pressed } };
    if (!this.bounce || !this.status || this.status.st === 'stopped') { this.ui = after; this.runEval(); return; }
    const A = this.extWith(before), B = this.extWith(after);
    const pinsAff = []; for (let i = 0; i < 32; i++) if (A[i] >= 0 && B[i] >= 0 && A[i] !== B[i]) pinsAff.push(i);
    // contact timeline (microseconds): new, old, new, old, new
    const tl = [0, 140 + Math.random() * 60, 300 + Math.random() * 80, 520 + Math.random() * 120, 780 + Math.random() * 200];
    const tauA = {}, tauB = {};
    for (const i of pinsAff) { tauA[i] = rcTau(this.app.circuit, before, i, this.pins) * 1e6; tauB[i] = rcTau(this.app.circuit, after, i, this.pins) * 1e6; }
    const parts = [];
    for (const i of pinsAff) {
      let lvl = A[i], v = A[i] * VCC; const evs = [];
      const T = tl[tl.length - 1] + 8 * Math.max(tauA[i], tauB[i], 20);
      for (let t = 0; t <= T; t += 5) {
        let k = 0; while (k + 1 < tl.length && t >= tl[k + 1]) k++;
        const toNew = k % 2 === 0, tgt = (toNew ? B[i] : A[i]) * VCC, tau = toNew ? tauB[i] : tauA[i];
        v = tau > 0 ? v + (tgt - v) * (1 - Math.exp(-5 / tau)) : tgt;
        if (lvl === 0 && v >= TH_HI) { lvl = 1; evs.push([Math.max(t, 1), 1]); }
        else if (lvl === 1 && v <= TH_LO) { lvl = 0; evs.push([Math.max(t, 1), 0]); }
      }
      for (const [t, l] of evs) parts.push(`${t.toFixed(1)} ${pinName(i).slice(1)} ${l}`);
      this.sentExt[i] = B[i];
    }
    if (parts.length) this.send('seq ' + parts.join(' '));
    this.ui = after; this.runEval();
  }
  stepEncoder(id, dir) {
    const seqPh = dir > 0 ? [1, 2, 3, 0] : [3, 2, 1, 0];
    let prev = this.extWith({ ...this.ui, enc: { ...this.ui.enc, [id]: 0 } }), t = 0; const parts = [];
    for (const ph of seqPh) {
      t += 2500; const E = this.extWith({ ...this.ui, enc: { ...this.ui.enc, [id]: ph } });
      for (let i = 0; i < 32; i++) if (E[i] >= 0 && prev[i] >= 0 && E[i] !== prev[i]) parts.push(`${t} ${pinName(i).slice(1)} ${E[i]}`);
      prev = E;
    }
    this.emit('encoder', id, dir);
    if (this.status.st === 'stopped') return;
    if (parts.length) this.send('seq ' + parts.join(' '));
    for (let i = 0; i < 32; i++) if (prev[i] >= 0) this.sentExt[i] = prev[i];
  }

  // ------------------------------------------------------------ motor / light barrier (called each animation frame)
  tick(dt) {
    const res = this.res; if (!res) return;
    for (const [id, m] of Object.entries(res.motors || {})) {
      const st = (this.motor[id] ||= { rpm: 0, angle: 0 });
      const target = clamp(m.v, -5, 5) * 1200;
      st.rpm += (target - st.rpm) * (1 - Math.exp(-dt / 0.45));
      if (Math.abs(st.rpm) < 1) st.rpm = 0;
      st.angle = (st.angle + clamp(st.rpm / 60, -4, 4) * 360 * dt) % 360;
    }
    const mot = Object.values(this.motor)[0];
    for (const lb of res.lbar || []) {
      if (lb.pin == null) continue;
      const hz = lb.powered && mot ? Math.abs(mot.rpm) / 60 * lb.slots : 0;
      const last = this.pulse.get(lb.pin) ?? -1;
      if (Math.abs(hz - last) > 0.03 * Math.max(last, 1) + 0.5 && this.status.st !== 'stopped') {
        this.pulse.set(lb.pin, hz); this.send(`pulse ${hostName(lb.pin)} ${hz.toFixed(2)}`);
      }
    }
  }

  // ------------------------------------------------------------ run control
  canRun() { return !!this.res?.mcuPowered; }
  localState(st) { this.status = { ...this.status, st }; this.holdUntil = performance.now() + 450; this.emit('status', this.status); }
  isRunning() { return this.status.st === 'run' || this.status.st === 'sleep'; }
  run() { this.localState('run'); this.send('run'); }
  pause() { this.localState('paused'); this.send('pause'); }
  toggle() { if (this.status.st === 'stopped' || this.status.st === 'done' || this.status.st === 'crashed') return; this.isRunning() ? this.pause() : this.run(); }
  step(n = 1) { this.localState('paused'); this.send(`step ${n}`); }
  reset() { this.sentExt.fill(-9); this.servo.rise = null; this.send('reset'); this.runEval(true); }
  setSpeed(x) { this.speed = x; this.send(`speed ${x}`); }
  start() { this.pendingRun = true; this.bus.load(); }
  stop() {                                              // stop the simulation process and forget everything about the old run
    this.pendingRun = false; this.bus.stop(); this.pins = allIn(); this.regs = null; this.lcd = null; this.motor = {}; this.servo.ok = false; this.pulse.clear();
    this.status = { st: 'stopped', cyc: 0, pc: 0 }; this.emit('status', this.status); this.emit('lcd', null);
  }
}
