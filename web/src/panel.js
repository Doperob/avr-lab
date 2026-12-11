// "Live" tab: LCD, servo, motor, pin states and quick controls.
import '@wokwi/elements/dist/esm/lcd1602-element.js';
import '@wokwi/elements/dist/esm/servo-element.js';
import { h, clamp } from './util.js';
import { FUNCS, pinName } from './model/mcu.js';

export class LivePanel {
  constructor(root, app) {
    this.root = root; this.app = app; this.fontBase = null; this.lastLcd = null;
    this.lcdEl = document.createElement('wokwi-lcd1602'); this.lcdEl.pins = 'none';
    this.lcdCap = h('div', { class: 'cap' });
    this.lcdWrap = h('div', { class: 'lcdwrap' }, this.lcdEl);
    this.servoEl = document.createElement('wokwi-servo'); this.servoEl.style.width = '220px'; this.servoEl.hornColor = '#e8e8e8';
    this.servoCap = h('div', { class: 'cap', text: 'no servo signal yet' });
    this.motorSvg = this.buildMotor(); this.motorCap = h('div', { class: 'cap', text: 'no motor on the board' });
    this.pinTable = this.buildPins();
    this.ctrl = this.buildControls();
    root.append(h('div', { class: 'cards' },
      h('div', { class: 'card' }, h('h3', { text: 'Display (HD44780, 16×2)' }), this.lcdWrap, this.lcdCap),
      h('div', { class: 'card' }, h('h3', { text: 'Controls' }), this.ctrl),
      h('div', { class: 'card' }, h('h3', { text: 'Port pins' }), this.pinTable.el, h('div', { class: 'legend' },
        h('i', { style: 'background:#3fb950' }), 'output 1', h('i', { style: 'background:#1c3d24' }), 'output 0', h('i', { style: 'background:#3d8bfd' }), 'input 1', h('i', { style: 'background:#1c2c48' }), 'input 0')),
      h('div', { class: 'card' }, h('h3', { text: 'Servo' }), this.servoEl, this.servoCap),
      h('div', { class: 'card' }, h('h3', { text: 'DC motor' }), this.motorSvg, this.motorCap)));
    app.sim.on('lcd', (m) => { this.lastLcd = m; this.drawLcd(); });
    app.sim.on('eval', () => this.drawLcd());
    setInterval(() => this.updatePins(), 120);
  }
  buildMotor() {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120'); svg.setAttribute('width', '120');
    svg.innerHTML = `<circle cx="60" cy="60" r="52" fill="#2b2f37" stroke="#555"/><g id="disc"><circle cx="60" cy="60" r="44" fill="#9aa0a8" stroke="#333"/>${Array.from({ length: 20 }, (_, i) => `<rect x="57" y="18" width="6" height="12" fill="#111" transform="rotate(${i * 18} 60 60)"/>`).join('')}<circle cx="60" cy="60" r="6" fill="#333"/></g>`;
    this.disc = svg.querySelector('#disc'); return svg;
  }
  buildPins() {
    const t = document.createElement('table'); t.className = 'pins'; const cells = [];
    const head = h('tr', {}, h('th'), ...[7, 6, 5, 4, 3, 2, 1, 0].map((b) => h('th', { text: b })));
    t.append(head);
    for (let p = 0; p < 4; p++) {
      const tr = h('tr', {}, h('th', { text: 'P' + 'ABCD'[p] }));
      for (let b = 7; b >= 0; b--) { const i = p * 8 + b, d = h('span', { class: 'pn', title: pinName(i) + (FUNCS[pinName(i)] ? ' · ' + FUNCS[pinName(i)] : ''), text: b }); cells[i] = d; tr.append(h('td', {}, d)); }
      t.append(tr);
    }
    return { el: t, cells };
  }
  buildControls() {
    const sim = this.app.sim, first = (type) => this.app.circuit.parts.find((p) => p.type === type)?.id;
    const holdBtn = h('button', { text: 'Button (hold)' });
    holdBtn.onmousedown = () => { const id = first('btn'); if (id) sim.press(id, true); };
    window.addEventListener('mouseup', () => { const id = first('btn'); if (id && sim.ui.buttons[id] && !this.app.circuit.parts.find((p) => p.id === id)?.props.pressedLatched) sim.press(id, false); });
    const wrap = h('div', { class: 'ctrls' },
      h('button', { text: '⟲ Encoder left', onclick: () => { const id = first('enc'); if (id) sim.stepEncoder(id, -1); } }),
      h('button', { text: 'Encoder right ⟳', onclick: () => { const id = first('enc'); if (id) sim.stepEncoder(id, 1); } }), holdBtn);
    const trim = h('input', { type: 'range', min: 0, max: 100, value: 50, oninput: (e) => { const p = this.app.circuit.parts.find((x) => x.type === 'trim'); if (p) { p.props.pos = e.target.value / 100; sim.runEval(); this.app.circuitChanged(true); } } });
    this.trim = trim;
    return h('div', {}, wrap, h('div', { class: 'cap' }, 'Contrast trimmer: ', trim), h('div', { class: 'cap', text: 'Tip: the buttons act on the first encoder / button on the breadboard. Use "contact bounce" on the Breadboard tab to see why debouncing matters.' }));
  }
  drawLcd() {
    const res = this.app.sim.res, m = this.lastLcd, el = this.lcdEl, lc = res?.lcd;
    if (!this.fontBase) this.fontBase = new Uint8Array(el.font || []);
    const blank = new Uint8Array(32).fill(0x20);
    if (!lc) { el.characters = blank; el.backlight = false; this.lcdWrap.style.opacity = 0.35; this.lcdCap.textContent = 'No LCD on the breadboard (Edit → Output → LCD).'; return; }
    el.backlight = !!lc.backlight;
    let note = '', chars = blank;
    if (!lc.ready) note = 'LCD pins RS, E, D4–D7 are not each connected to one ATmega pin.';
    else if (!lc.powered) note = 'LCD not powered (VDC low).';
    else if (!m || !m.on) note = 'Waiting for the program…';
    else if (!m.pw) note = 'Controller starting up (needs ~15 ms after VDC)…';
    else if (!m.disp) note = 'Display is switched off (display control command).';
    if (!note && m) {
      chars = new Uint8Array(32); for (let c = 0; c < 16; c++) { chars[c] = m.rows[0][c]; chars[16 + c] = m.rows[1][c]; }
      const f = new Uint8Array(this.fontBase); for (let i = 0; i < 8; i++) for (let r = 0; r < 8; r++) { f[i * 8 + r] = m.cg[i * 8 + r]; f[(i + 8) * 8 + r] = m.cg[i * 8 + r]; }
      el.font = f;
      el.cursor = !!m.cur && m.addr >= 0; el.blink = !!m.blink && m.addr >= 0;
      if (m.addr >= 0) { el.cursorX = m.addr >= 0x40 ? m.addr - 0x40 : m.addr; el.cursorY = m.addr >= 0x40 ? 1 : 0; }
      const c = lc.contrast;
      if (c > 4.95) { chars = new Uint8Array(32).fill(0xff); note = `Contrast too strong (V_LCD ${c.toFixed(2)} V) – turn the trimmer.`; }
    }
    el.characters = chars;
    const c = lc.contrast; const op = lc.powered ? clamp((c - 3.8) / 0.8, 0.05, 1) : 0.5;
    this.lcdWrap.style.opacity = op.toFixed(2);
    this.lcdCap.textContent = note || `V_LCD (VDD−VEE) = ${c.toFixed(2)} V · backlight ${lc.backlight ? 'on' : 'off'}`;
  }
  updatePins() {
    const sim = this.app.sim;
    for (let i = 0; i < 32; i++) {
      const p = sim.pins[i], c = this.pinTable.cells[i]; if (!c) continue;
      const pwm = p.mode === 'out' && p.duty > 0.04 && p.duty < 0.96;
      const cls = 'pn ' + (pwm ? 'pwm' : p.mode === 'out' ? (p.level ? 'o1' : 'o0') : (sim.sentExt[i] === 1 || (sim.sentExt[i] < 0 && p.pullup) ? 'i1' : 'i0'));
      if (c.className !== cls) c.className = cls;
      if (pwm) c.style.setProperty('--d', (p.duty * 100).toFixed(0) + '%');
    }
  }
  animate() {
    const sim = this.app.sim;
    if (sim.servo.ok && this.servoEl.angle !== Math.round(sim.servo.angle)) { this.servoEl.angle = Math.round(sim.servo.angle); }
    this.servoCap.textContent = sim.servo.ok ? `pulse ${sim.servo.us.toFixed(0)} µs → ${sim.servo.angle.toFixed(0)}°` : (sim.res?.servo?.length ? 'no pulses on the signal pin yet' : 'no servo on the board');
    const ids = Object.keys(sim.motor);
    if (ids.length) { const m = sim.motor[ids[0]]; this.disc.setAttribute('transform', `rotate(${m.angle} 60 60)`); this.motorCap.textContent = `${m.rpm.toFixed(0)} rpm` + (sim.res?.lbar?.length ? ' · light barrier output ' + (sim.pulse.size ? [...sim.pulse.values()][0].toFixed(0) + ' Hz' : '0 Hz') : ''); }
  }
}
