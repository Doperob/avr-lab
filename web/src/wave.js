// Logic analyzer: draws pin edges (cycle-accurate timestamps from the simulator).
import { h } from './util.js';
import { pinName, FUNCS } from './model/mcu.js';

const WINDOWS = [['10 µs', 10e-6], ['100 µs', 100e-6], ['1 ms', 1e-3], ['10 ms', 10e-3], ['100 ms', 0.1], ['1 s', 1], ['10 s', 10]];
const COLORS = ['#58d68d', '#5dade2', '#f5b041', '#ec7063', '#bb8fce', '#48c9b0', '#f7dc6f', '#aab7b8'];

export class Wave {
  constructor(root, app) {
    this.root = root; this.app = app; this.edges = Array.from({ length: 32 }, () => []); this.sel = new Set([24, 26, 25, 27, 29, 8, 10].filter((i) => i < 32));
    this.win = 0.01; this.cur = [null, null];
    this.winSel = h('select', { onchange: () => (this.win = +this.winSel.value) }, WINDOWS.map(([l, v]) => h('option', { value: v, selected: v === this.win }, l + ' / window')));
    this.readout = h('span', { class: 'note', text: 'click twice on the plot to measure' });
    this.chips = h('div', { class: 'chips' });
    this.canvas = h('canvas', { height: 260 });
    this.canvas.addEventListener('click', (e) => this.onClick(e));
    root.append(h('div', { class: 'rtool' }, this.winSel, h('button', { onclick: () => { this.edges.forEach((a) => (a.length = 0)); this.cur = [null, null]; } }, 'Clear'), this.readout), this.chips, this.canvas);
    this.buildChips();
    app.sim.on('edges', (ed) => this.push(ed));
    app.sim.on('hello', () => this.edges.forEach((a) => (a.length = 0)));
  }
  buildChips() {
    this.chips.innerHTML = '';
    for (let i = 0; i < 32; i++) {
      const n = pinName(i), c = h('span', { class: 'chip' + (this.sel.has(i) ? ' on' : ''), title: FUNCS[n] || '', text: n.slice(1) });
      c.onclick = () => { this.sel.has(i) ? this.sel.delete(i) : this.sel.add(i); c.classList.toggle('on'); };
      this.chips.append(c); if (i % 8 === 7) this.chips.append(h('span', { style: 'flex-basis:100%;height:0' }));
    }
  }
  push(ed) {
    for (const [c, p, l] of ed) { const a = this.edges[p]; a.push([c, l]); if (a.length > 6000) a.splice(0, 2000); }
  }
  onClick(e) {
    const r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, W = r.width, L = 70;
    const f = this.app.sim.freq, now = this.app.sim.status.cyc, t0 = now - this.win * f;
    const c = t0 + ((x - L) / (W - L - 6)) * this.win * f;
    if (this.cur[0] === null || this.cur[1] !== null) this.cur = [c, null]; else this.cur[1] = c;
    if (this.cur[1] !== null) { const dt = Math.abs(this.cur[1] - this.cur[0]) / f; this.readout.textContent = `Δt = ${dt >= 1e-3 ? (dt * 1e3).toFixed(3) + ' ms' : (dt * 1e6).toFixed(2) + ' µs'}  →  ${dt > 0 ? (1 / dt >= 1e3 ? (1 / dt / 1e3).toFixed(3) + ' kHz' : (1 / dt).toFixed(2) + ' Hz') : '-'}`; }
  }
  draw() {
    const cv = this.canvas, dpr = window.devicePixelRatio || 1, W = cv.clientWidth, pins = [...this.sel].sort((a, b) => a - b), rowH = 30, H = Math.max(80, pins.length * rowH + 28);
    cv.style.height = H + 'px'; if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const f = this.app.sim.freq, now = this.app.sim.status.cyc, span = this.win * f, t0 = now - span, L = 70, R = W - 6, X = (c) => L + ((c - t0) / span) * (R - L);
    g.font = '11px ui-monospace,Menlo,monospace'; g.fillStyle = '#8a93a3'; g.strokeStyle = '#222a33';
    for (let k = 0; k <= 5; k++) { const x = L + ((R - L) * k) / 5; g.beginPath(); g.moveTo(x, 16); g.lineTo(x, H); g.stroke(); const t = -this.win * (5 - k) / 5; g.fillText(t === 0 ? 'now' : (Math.abs(t) >= 1 ? t.toFixed(1) + ' s' : Math.abs(t) >= 1e-3 ? (t * 1e3).toFixed(2) + ' ms' : (t * 1e6).toFixed(1) + ' µs'), x - 16, 11); }
    pins.forEach((p, idx) => {
      const y0 = 22 + idx * rowH, yh = y0 + 4, yl = y0 + rowH - 8, col = COLORS[idx % COLORS.length], ev = this.edges[p];
      g.fillStyle = '#c0c8d4'; g.fillText(pinName(p), 6, y0 + 18);
      let lvl = 0, i = 0; while (i < ev.length && ev[i][0] < t0) { lvl = ev[i][1]; i++; }
      g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); let x = L, y = lvl ? yh : yl; g.moveTo(x, y);
      for (; i < ev.length; i++) { const xe = Math.min(R, Math.max(L, X(ev[i][0]))); g.lineTo(xe, y); y = ev[i][1] ? yh : yl; g.lineTo(xe, y); }
      g.lineTo(R, y); g.stroke();
    });
    g.lineWidth = 1; g.strokeStyle = '#ffd166';
    for (const c of this.cur) if (c !== null) { const x = X(c); g.beginPath(); g.moveTo(x, 14); g.lineTo(x, H); g.stroke(); }
  }
}
