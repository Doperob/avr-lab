// "Live" tab: LCD, servo, motor, pin states and quick controls. Everything is drawn by us (no custom elements).
import { h, clamp } from './util.js';
import { FUNCS, pinName } from './model/mcu.js';
import { s } from './parts-draw.js';

export class LivePanel {
  constructor(root, app, lcdScreen) {
    this.root = root; this.app = app; this.lcdScreen = lcdScreen;
    this.lcdCap = h('div', { class: 'cap' }); this.lcdBox = h('div', { class: 'lcdbox' }, lcdScreen.canvas);
    this.servo = this.buildServo(); this.motor = this.buildMotor(); this.pinTable = this.buildPins(); this.ctrl = this.buildControls();
    this.servoCap = h('div', { class: 'cap', text: 'no servo signal yet' }); this.motorCap = h('div', { class: 'cap', text: 'no motor on the board' });
    root.append(h('div', { class: 'cards' },
      h('div', { class: 'card wide' }, h('h3', { text: 'Display (HD44780, 16×2)' }), this.lcdBox, this.lcdCap),
      h('div', { class: 'card' }, h('h3', { text: 'Servo' }), this.servo.svg, this.servoCap),
      h('div', { class: 'card' }, h('h3', { text: 'DC motor + slotted disc' }), this.motor.svg, this.motorCap),
      h('div', { class: 'card' }, h('h3', { text: 'Port pins' }), this.pinTable.el, h('div', { class: 'legend' }, h('i', { style: 'background:#3fb950' }), 'output 1', h('i', { style: 'background:#1c3d24' }), 'output 0', h('i', { style: 'background:#3d8bfd' }), 'input 1', h('i', { style: 'background:#1c2c48' }), 'input 0')),
      h('div', { class: 'card' }, h('h3', { text: 'Controls' }), this.ctrl)));
    setInterval(() => this.updatePins(), 120);
  }
  buildServo() {
    const svg = s('svg', { viewBox: '0 0 220 120', width: '100%', style: 'max-width:300px' });
    svg.append(s('rect', { x: 20, y: 40, width: 150, height: 56, rx: 5, fill: '#1a3fa8', stroke: '#0a1e60', 'stroke-width': 2 }), s('rect', { x: 6, y: 62, width: 182, height: 14, rx: 3, fill: '#1a3fa8', stroke: '#0a1e60' }),
      s('circle', { cx: 14, cy: 69, r: 3, fill: '#111' }), s('circle', { cx: 180, cy: 69, r: 3, fill: '#111' }), s('circle', { cx: 150, cy: 68, r: 24, fill: '#2a56d6', stroke: '#0a1e60', 'stroke-width': 2 }));
    this.horn = s('g', { transform: 'rotate(90 150 68)' }, s('rect', { x: 150, y: 63, width: 62, height: 10, rx: 5, fill: '#f2f2f2', stroke: '#777' }), s('circle', { cx: 150, cy: 68, r: 11, fill: '#f2f2f2', stroke: '#777' }), s('circle', { cx: 206, cy: 68, r: 2.4, fill: '#999' }));
    svg.append(this.horn, s('text', { x: 52, y: 74, 'font-size': 13, fill: '#cfe0ff', 'font-weight': 'bold' }, 'SERVO'));
    for (const a of [0, 90, 180]) { const r = ((180 - a) * Math.PI) / 180; svg.append(s('line', { x1: 150 + 56 * Math.cos(r), y1: 68 - 56 * Math.sin(r), x2: 150 + 62 * Math.cos(r), y2: 68 - 62 * Math.sin(r), stroke: '#8a93a3' }), s('text', { x: 150 + 74 * Math.cos(r), y: 71 - 70 * Math.sin(r), 'font-size': 8, fill: '#8a93a3', 'text-anchor': 'middle' }, a + '°')); }
    return { svg };
  }
  buildMotor() {
    const svg = s('svg', { viewBox: '0 0 240 130', width: '100%', style: 'max-width:300px' });
    svg.append(s('rect', { x: 14, y: 40, width: 80, height: 56, rx: 8, fill: '#aeb3ba', stroke: '#555', 'stroke-width': 2 }), s('text', { x: 54, y: 78, 'font-size': 28, 'font-weight': 'bold', fill: '#222', 'text-anchor': 'middle' }, 'M'), s('rect', { x: 94, y: 66, width: 36, height: 5, fill: '#888' }));
    this.disc = s('g', { transform: 'rotate(0 170 68)' }, s('circle', { cx: 170, cy: 68, r: 46, fill: '#2b2e33', stroke: '#111', 'stroke-width': 2 }), ...Array.from({ length: 20 }, (_, i) => s('rect', { x: 168.2, y: 26, width: 3.6, height: 11, fill: '#f0f0f0', transform: `rotate(${i * 18} 170 68)` })), s('circle', { cx: 170, cy: 68, r: 5, fill: '#999' }));
    this.dir = s('text', { x: 54, y: 118, 'font-size': 11, fill: '#8a93a3', 'text-anchor': 'middle' }, '');
    svg.append(this.disc, this.dir); return { svg };
  }
  buildPins() {
    const t = document.createElement('table'); t.className = 'pins'; const cells = [];
    t.append(h('tr', {}, h('th'), ...[7, 6, 5, 4, 3, 2, 1, 0].map((b) => h('th', { text: b }))));
    for (let p = 0; p < 4; p++) { const tr = h('tr', {}, h('th', { text: 'P' + 'ABCD'[p] })); for (let b = 7; b >= 0; b--) { const i = p * 8 + b, d = h('span', { class: 'pn', title: pinName(i) + (FUNCS[pinName(i)] ? ' · ' + FUNCS[pinName(i)] : ''), text: b }); cells[i] = d; tr.append(h('td', {}, d)); } t.append(tr); }
    return { el: t, cells };
  }
  buildControls() {
    const sim = this.app.sim, first = (type) => this.app.circuit.parts.find((p) => p.type === type)?.id;
    const holdBtn = h('button', { text: 'Button (hold)' }); holdBtn.onmousedown = () => { const id = first('btn'); if (id) sim.press(id, true); };
    window.addEventListener('mouseup', () => { const id = first('btn'); if (id && sim.ui.buttons[id] && !this.app.circuit.parts.find((p) => p.id === id)?.props.pressedLatched && this.holding !== false) sim.press(id, false); });
    const encPush = h('button', { text: 'Encoder push' }); encPush.onmousedown = () => { const id = first('enc'); if (id) sim.press(id, true); }; encPush.onmouseup = () => { const id = first('enc'); if (id) sim.press(id, false); };
    const wrap = h('div', { class: 'ctrls' }, h('button', { text: '⟲ Encoder', onclick: () => { const id = first('enc'); if (id) sim.stepEncoder(id, -1); } }), h('button', { text: 'Encoder ⟳', onclick: () => { const id = first('enc'); if (id) sim.stepEncoder(id, 1); } }), encPush, holdBtn);
    this.trim = h('input', { type: 'range', min: 0, max: 100, value: 50, oninput: (e) => { const p = this.app.circuit.parts.find((x) => x.type === 'trim'); if (p) { p.props.pos = e.target.value / 100; sim.runEval(); this.app.circuitChanged(); } } });
    return h('div', {}, wrap, h('div', { class: 'cap' }, 'LCD contrast trimmer: ', this.trim), h('div', { class: 'cap', text: 'These act on the first encoder/button of the board. You can also click the parts directly on the breadboard.' }));
  }
  update() {
    const res = this.app.sim.res, m = this.app.sim.lcd, lc = res?.lcd;
    const blink = Math.floor(performance.now() / 500) % 2 === 0; this.lcdScreen.draw(lc, m, blink);
    let note = ''; if (!lc) note = 'No LCD on the breadboard (Edit → Output → LCD).'; else if (!lc.ready) note = 'LCD pins RS, E, D4–D7 must each be wired to one ATmega pin.'; else if (!lc.powered) note = 'LCD not powered (VDC low) – the program switches the display on with PB3.';
    else if (!m || !m.on) note = 'Waiting for the program to talk to the display…'; else if (!m.pw) note = 'Controller is in its power-up reset (about 15 ms after VDC).'; else if (!m.disp) note = 'Display is switched off (display control command).';
    else if (lc.contrast > 4.95) note = `Contrast too strong (VDD−VEE = ${lc.contrast.toFixed(2)} V) - turn the trimmer.`; else note = `VDD−VEE = ${lc.contrast.toFixed(2)} V · backlight ${lc.backlight ? 'on' : 'off'} · ${m.two ? '2-line' : '1-line'} mode`;
    if (this.lcdCap.textContent !== note) this.lcdCap.textContent = note;
  }
  updatePins() {
    const sim = this.app.sim;
    for (let i = 0; i < 32; i++) {
      const p = sim.pins[i], c = this.pinTable.cells[i]; if (!c) continue;
      const pwm = p.mode === 'out' && p.duty > 0.04 && p.duty < 0.96;
      const cls = 'pn ' + (pwm ? 'pwm' : p.mode === 'out' ? (p.level ? 'o1' : 'o0') : (sim.sentExt[i] === 1 || (sim.sentExt[i] < 0 && p.pullup) ? 'i1' : 'i0'));
      if (c.className !== cls) c.className = cls; if (pwm) c.style.setProperty('--d', (p.duty * 100).toFixed(0) + '%');
    }
  }
  animate() {
    const sim = this.app.sim;
    if (sim.servo.ok) this.horn.setAttribute('transform', `rotate(${(180 - sim.servo.angle).toFixed(1)} 150 68)`);
    const cap = sim.servo.ok ? `pulse ${sim.servo.us.toFixed(0)} µs → ${sim.servo.angle.toFixed(0)}°` : (sim.res?.servo?.length ? 'servo connected - no pulses on its signal pin yet' : 'no servo on the board');
    if (this.servoCap.textContent !== cap) this.servoCap.textContent = cap;
    const st = Object.values(sim.motor)[0];
    if (st) {
      this.disc.setAttribute('transform', `rotate(${st.angle.toFixed(1)} 170 68)`);
      const hz = [...sim.pulse.values()][0], t = `${st.rpm.toFixed(0)} rpm` + (st.rpm > 1 ? ' ⟳' : st.rpm < -1 ? ' ⟲' : '') + (sim.res?.lbar?.length ? ` · light barrier ${(hz || 0).toFixed(0)} Hz` : '');
      if (this.motorCap.textContent !== t) this.motorCap.textContent = t;
    } else if (this.motorCap.textContent !== 'no motor on the board') this.motorCap.textContent = 'no motor on the board';
  }
}
