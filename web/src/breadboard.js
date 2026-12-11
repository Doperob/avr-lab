// Breadboard view: SVG rendering, circuit editing (parts + jumper wires) and live interaction.
import { COLS, NROWS, ROWS, PITCH, WIDTH, HEIGHT, holeX, holeY, holeXY, nearestHole, nodeOf, holeLabel, validHole } from './model/board.js';
import { PARTS, LED_COLORS, partPinHoles, defaultProps, fmtOhm, parseOhm } from './model/parts.js';
import { placementProblem, buildNetlist } from './model/netlist.js';
import { h } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v != null) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};
export const WIRE_COLORS = { red: '#e5372f', blue: '#2f6fe5', green: '#2fa84f', yellow: '#e6c21a', orange: '#f08a1c', purple: '#8a4fd0', gray: '#8a8a90', black: '#2a2a2e', white: '#eeeeee' };
const BAND = ['#111', '#7b4a1e', '#d32', '#f80', '#ee2', '#2a4', '#24d', '#a3d', '#888', '#fff'];

function bands(ohm) {
  if (!(ohm >= 1)) return ['#111', '#111', '#111'];
  let e = Math.floor(Math.log10(ohm)) - 1, m = Math.round(ohm / Math.pow(10, e));
  if (m >= 100) { m = Math.round(m / 10); e++; }
  const d1 = Math.floor(m / 10), d2 = m % 10;
  return [BAND[d1] || '#111', BAND[d2] || '#111', e >= 0 && e <= 9 ? BAND[e] : e === -1 ? '#c9a227' : '#999'];
}

export class Breadboard {
  constructor(root, app) {
    this.root = root; this.app = app;
    this.mode = 'interact'; this.tool = null; this.placing = null; this.wireStart = null; this.wireColor = 'green';
    this.sel = null; this.drag = null; this.hover = null; this.history = []; this.live = {};
    this.build();
    this.render();
  }
  get circuit() { return this.app.circuit; }

  // ------------------------------------------------------------------ DOM
  build() {
    const r = this.root; r.innerHTML = '';
    this.svg = s('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, class: 'bb-svg', preserveAspectRatio: 'xMinYMin meet' });
    this.gBoard = s('g'); this.gWires = s('g'); this.gParts = s('g'); this.gOver = s('g', { 'pointer-events': 'none' });
    this.svg.append(this.gBoard, this.gParts, this.gWires, this.gOver);
    this.drawBoard();
    this.modeBtn = h('button', { class: 'seg', onclick: () => this.setMode(this.mode === 'edit' ? 'interact' : 'edit') });
    this.presetSel = h('select', { title: 'Load a ready-made circuit' }, h('option', { value: '' }, 'Presets…'));
    this.presetSel.onchange = () => { if (this.presetSel.value) { this.app.loadPreset(this.presetSel.value); this.presetSel.value = ''; } };
    this.palette = h('div', { class: 'palette' });
    this.propsBar = h('div', { class: 'propsbar' });
    this.info = h('div', { class: 'bb-info', text: 'Hover a hole to inspect the net.' });
    this.bar = h('div', { class: 'bb-bar' }, this.modeBtn, this.presetSel,
      h('button', { onclick: () => this.undo(), title: 'Undo (Ctrl+Z)' }, '↶ Undo'),
      h('button', { onclick: () => { if (confirm('Remove all parts and wires (keeps the USB power)?')) this.app.loadPreset('empty'); } }, 'Clear'),
      h('label', { class: 'chk', title: 'Contact bounce with RC filter modelling for buttons' }, this.bounceChk = h('input', { type: 'checkbox', onchange: () => (this.app.sim.bounce = this.bounceChk.checked) }), ' contact bounce'));
    r.append(this.bar, this.palette, h('div', { class: 'bb-scroll' }, this.svg), this.propsBar, this.info);
    this.buildPalette();
    this.bind();
    this.setMode('interact');
  }
  async fillPresets(names) { for (const n of names) this.presetSel.append(h('option', { value: n }, { course: 'Course board (LCD, encoder, button, LED, servo)', empty: 'Empty board (power only)', motor: 'Course board + L293D motor driver, motor, light barrier' }[n] || n)); }

  drawBoard() {
    const g = this.gBoard; g.innerHTML = '';
    g.append(s('rect', { x: 2, y: 2, width: WIDTH - 4, height: HEIGHT - 4, rx: 8, fill: '#ece8dc', stroke: '#b9b4a2' }));
    // area backgrounds + centre channels, rails
    const areaRows = (a) => ROWS.map((r, i) => [r, i]).filter(([r]) => r.kind === 'area' && r.area === a).map(([, i]) => i);
    for (let a = 0; a < 3; a++) {
      const rs = areaRows(a), y1 = holeY(rs[0]) - 8, y2 = holeY(rs[9]) + 8;
      g.append(s('rect', { x: holeX(1) - 12, y: y1, width: (COLS - 1) * PITCH + 24, height: y2 - y1, rx: 3, fill: '#f6f3ea' }));
      const cy = (holeY(rs[4]) + holeY(rs[5])) / 2;
      g.append(s('rect', { x: holeX(1) - 12, y: cy - 4, width: (COLS - 1) * PITCH + 24, height: 8, fill: '#ddd8c8' }));
      for (let c = 5; c <= COLS; c += 5) { g.append(s('text', { x: holeX(c), y: holeY(rs[0]) - 10, 'font-size': 6, fill: '#8b8672', 'text-anchor': 'middle' }, c)); }
      g.append(s('text', { x: holeX(1) - 14, y: holeY(rs[0]) - 10, 'font-size': 6, fill: '#8b8672', 'text-anchor': 'end' }, `area ${a + 1}`));
      rs.forEach((gi) => { g.append(s('text', { x: holeX(1) - 9, y: holeY(gi) + 2, 'font-size': 6, fill: '#8b8672', 'text-anchor': 'end' }, ROWS[gi].label)); g.append(s('text', { x: holeX(COLS) + 9, y: holeY(gi) + 2, 'font-size': 6, fill: '#8b8672' }, ROWS[gi].label)); });
    }
    ROWS.forEach((r, gi) => {
      if (r.kind !== 'rail') return;
      const y = holeY(gi), col = r.pol === '+' ? '#d33' : '#36c';
      g.append(s('line', { x1: holeX(1) - 8, x2: holeX(COLS) + 8, y1: y - 5.5, y2: y - 5.5, stroke: col, 'stroke-width': 0.7, opacity: 0.0 }));
      g.append(s('text', { x: holeX(1) - 16, y: y + 3, 'font-size': 9, fill: col, 'text-anchor': 'middle', 'font-weight': 'bold' }, r.pol === '+' ? '+' : '−'));
    });
    const holes = [];
    for (let gi = 0; gi < NROWS; gi++) for (let c = 1; c <= COLS; c++) {
      const { x, y } = holeXY(c, gi);
      holes.push(`M${x - 2.1} ${y - 2.1}h4.2v4.2h-4.2z`);
    }
    g.append(s('path', { d: holes.join(''), fill: '#4b4a44' }));
    this.gHoleHi = s('g'); g.append(this.gHoleHi);
  }

  buildPalette() {
    const p = this.palette; p.innerHTML = '';
    const groups = {};
    for (const [type, def] of Object.entries(PARTS)) (groups[def.group] ||= []).push(type);
    p.append(h('button', { class: 'tool', 'data-tool': 'wire', onclick: () => this.pickTool('wire') }, '〰 Wire'));
    this.wireSel = h('select', { title: 'Wire colour', onchange: () => (this.wireColor = this.wireSel.value) }, Object.keys(WIRE_COLORS).map((c) => h('option', { value: c, selected: c === this.wireColor }, c)));
    p.append(this.wireSel);
    for (const [grp, types] of Object.entries(groups)) {
      p.append(h('span', { class: 'grp', text: grp }));
      for (const t of types) p.append(h('button', { class: 'tool', 'data-tool': t, title: PARTS[t].hint || '', onclick: () => this.pickTool(t) }, PARTS[t].label));
    }
    p.append(h('span', { class: 'hint', text: 'R rotates · Esc cancels · Del removes' }));
  }
  setMode(m) {
    this.mode = m; this.tool = null; this.placing = null; this.wireStart = null;
    this.modeBtn.textContent = m === 'edit' ? '✎ Editing – click for Interact' : '☝ Interact – click for Edit';
    this.modeBtn.classList.toggle('on', m === 'edit');
    this.palette.style.display = m === 'edit' ? 'flex' : 'none';
    this.svg.classList.toggle('editing', m === 'edit');
    this.root.classList.toggle('editing', m === 'edit');
    this.sel = null; this.renderProps(); this.drawOverlay();
  }
  pickTool(t) {
    this.tool = t; this.wireStart = null; this.sel = null;
    if (t === 'wire') this.placing = null;
    else {
      if (PARTS[t].unique && this.circuit.parts.some((p) => p.type === t)) { this.app.toast(`${PARTS[t].label}: only one allowed - select it and press Delete to move it.`, 'warn'); this.tool = null; return; }
      this.placing = { type: t, rot: 0, props: defaultProps(t) };
    }
    for (const b of this.palette.querySelectorAll('.tool')) b.classList.toggle('on', b.dataset.tool === t);
    this.renderProps(); this.drawOverlay();
  }

  // ------------------------------------------------------------------ history / edits
  snapshot() { this.history.push(JSON.stringify(this.circuit)); if (this.history.length > 60) this.history.shift(); }
  undo() { const j = this.history.pop(); if (!j) return; Object.assign(this.app.circuit, JSON.parse(j)); this.sel = null; this.render(); this.app.circuitChanged(); }
  nextId(type) { let n = 1; const ids = new Set([...this.circuit.parts, ...this.circuit.wires].map((x) => x.id)); while (ids.has(`${type}${n}`)) n++; return `${type}${n}`; }
  addPart(type, c, g, rot, props) {
    this.snapshot();
    const p = { id: this.nextId(type), type, c, g, rot, props: { ...props } };
    this.circuit.parts.push(p); this.render(); this.app.circuitChanged(); return p;
  }
  deleteSel() {
    if (!this.sel) return;
    this.snapshot();
    if (this.sel.kind === 'part') this.circuit.parts = this.circuit.parts.filter((p) => p.id !== this.sel.id);
    else this.circuit.wires = this.circuit.wires.filter((w) => w.id !== this.sel.id);
    this.sel = null; this.render(); this.app.circuitChanged(); this.renderProps();
  }

  // ------------------------------------------------------------------ rendering
  render() {
    this.gParts.innerHTML = ''; this.gWires.innerHTML = ''; this.live = { led: {}, btn: {}, knob: {}, sw: {} };
    // power rail hints
    for (const part of this.circuit.parts) this.gParts.append(this.drawPart(part));
    for (const w of this.circuit.wires) this.gWires.append(this.drawWire(w));
    this.drawOverlay();
    if (this.lastRes) this.updateLive(this.lastRes);
  }
  pinPx(part) { return partPinHoles(part).map((p) => ({ ...p, ...holeXY(p.c, p.g) })); }

  drawWire(w) {
    const a = holeXY(w.a.c, w.a.g), b = holeXY(w.b.c, w.b.g);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, len = Math.hypot(b.x - a.x, b.y - a.y);
    const lift = Math.min(28, 6 + len * 0.12), nx = -(b.y - a.y) / (len || 1), ny = (b.x - a.x) / (len || 1);
    const d = `M${a.x} ${a.y} Q${mx + nx * lift} ${my + ny * lift} ${b.x} ${b.y}`;
    const col = WIRE_COLORS[w.color] || WIRE_COLORS.green, sel = this.sel?.kind === 'wire' && this.sel.id === w.id;
    return s('g', { 'data-wire': w.id, class: 'wire' },
      s('path', { d, stroke: 'transparent', 'stroke-width': 10, fill: 'none', class: 'hit' }),
      s('path', { d, stroke: sel ? '#fff' : '#00000055', 'stroke-width': sel ? 5.4 : 4.4, fill: 'none', 'stroke-linecap': 'round' }),
      s('path', { d, stroke: col, 'stroke-width': 3.2, fill: 'none', 'stroke-linecap': 'round' }),
      s('circle', { cx: a.x, cy: a.y, r: 3, fill: col, stroke: '#0006' }), s('circle', { cx: b.x, cy: b.y, r: 3, fill: col, stroke: '#0006' }));
  }

  drawPart(part, ghost = null) {
    const def = PARTS[part.type], P = this.pinPx(part), props = { ...def.props, ...part.props };
    const sel = this.sel?.kind === 'part' && this.sel.id === part.id;
    const g = s('g', { 'data-part': part.id, class: 'part' + (sel ? ' sel' : '') + (ghost ? ' ghost ' + ghost : '') });
    const legs = (...pairs) => { for (const [p, q] of pairs) g.append(s('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, stroke: '#9a9a9a', 'stroke-width': 1.6, 'stroke-linecap': 'round' })); };
    const pin = (n) => P.find((p) => p.n === n);
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const ang = (a, b) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const label = (x, y, t, o = {}) => s('text', { x, y, 'font-size': o.size || 6, fill: o.fill || '#222', 'text-anchor': 'middle', ...o.attrs }, t);
    const rotG = (a, b, ...kids) => { const m = mid(a, b); return s('g', { transform: `translate(${m.x} ${m.y}) rotate(${ang(a, b)})` }, ...kids); };
    switch (part.type) {
      case 'res': {
        const [a, b] = P, L = Math.hypot(b.x - a.x, b.y - a.y), bw = Math.min(26, Math.max(14, L - 8)), bd = bands(props.ohm);
        legs([a, b]);
        g.append(rotG(a, b, s('rect', { x: -bw / 2, y: -4, width: bw, height: 8, rx: 3, fill: '#d9bf8c', stroke: '#8a7040', 'stroke-width': 0.6 }),
          ...bd.map((c, i) => s('rect', { x: -bw / 2 + 4 + i * 4.5, y: -4, width: 2.4, height: 8, fill: c })), s('rect', { x: bw / 2 - 5, y: -4, width: 2.4, height: 8, fill: '#c9a227' })));
        g.append(label(mid(a, b).x, mid(a, b).y - 7, fmtOhm(props.ohm) + 'Ω', { size: 5.5, fill: '#444' }));
        break;
      }
      case 'cap': {
        const [a, b] = P, m = mid(a, b); legs([a, m], [m, b]);
        g.append(s('ellipse', { cx: m.x, cy: m.y - 2, rx: 5, ry: 6, fill: '#e0a43a', stroke: '#8a5a10', 'stroke-width': 0.6 }), label(m.x, m.y - 0.5, props.val, { size: 4.5 }));
        break;
      }
      case 'xtal': {
        const [a, b] = P, m = mid(a, b); legs([a, m], [m, b]);
        g.append(s('rect', { x: m.x - 9, y: m.y - 5, width: 18, height: 10, rx: 5, fill: '#c9cdd3', stroke: '#777', 'stroke-width': 0.7 }), label(m.x, m.y + 2, props.mhz + 'MHz', { size: 4.5 }));
        break;
      }
      case 'led': {
        const [a, k] = P, m = mid(a, k), col = LED_COLORS[props.color || 'red'].rgb; legs([a, m], [k, m]);
        g.append(s('circle', { class: 'glow', 'data-led': part.id, cx: m.x, cy: m.y - 3, r: 13, fill: col, opacity: 0, filter: 'url(#blur)' }),
          s('path', { d: `M${m.x - 5} ${m.y + 2} v-5 a5 5 0 0 1 10 0 v5 z`, fill: col, 'fill-opacity': 0.55, stroke: col, 'stroke-width': 0.8 }),
          s('circle', { class: 'core', 'data-core': part.id, cx: m.x, cy: m.y - 3, r: 3, fill: '#fff', opacity: 0 }),
          label(a.x, a.y - 5, '+', { size: 6, fill: '#444' }));
        this.live.led[part.id] = true;
        break;
      }
      case 'btn': {
        const x0 = Math.min(...P.map((p) => p.x)), x1 = Math.max(...P.map((p) => p.x)), y0 = Math.min(...P.map((p) => p.y)), y1 = Math.max(...P.map((p) => p.y)), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        g.append(s('rect', { x: x0 - 4, y: y0 - 4, width: x1 - x0 + 8, height: y1 - y0 + 8, rx: 3, fill: '#2b2d33', stroke: '#111' }),
          s('circle', { 'data-btn': part.id, class: 'btnface', cx, cy, r: 7, fill: '#d94a3d', stroke: '#7a1d14' }));
        for (const p of P) g.append(s('circle', { cx: p.x, cy: p.y, r: 2.4, fill: '#bbb' }));
        break;
      }
      case 'sw': {
        const [a, b] = P, m = mid(a, b); legs([a, b]);
        g.append(s('rect', { x: m.x - 9, y: m.y - 5, width: 18, height: 10, rx: 2, fill: '#444' }), s('rect', { 'data-sw': part.id, x: props.closed ? m.x : m.x - 8, y: m.y - 3.5, width: 8, height: 7, fill: '#eee' }));
        break;
      }
      case 'enc': {
        const [B, C, A] = [pin('B'), pin('C'), pin('A')], cx = C.x, cy = C.y + 12;
        g.append(s('rect', { x: B.x - 7, y: B.y - 4, width: A.x - B.x + 14, height: 26, rx: 3, fill: '#3b3f47', stroke: '#111' }),
          s('circle', { cx, cy, r: 10, fill: '#8f949c', stroke: '#222' }),
          s('g', { 'data-knob': part.id, transform: `rotate(${this.knobAngle?.[part.id] || 0} ${cx} ${cy})` }, s('line', { x1: cx, y1: cy, x2: cx, y2: cy - 9, stroke: '#111', 'stroke-width': 2, 'stroke-linecap': 'round' })));
        for (const [p, n] of [[B, 'B'], [C, 'C'], [A, 'A']]) g.append(s('circle', { cx: p.x, cy: p.y, r: 2.4, fill: '#bbb' }), label(p.x, p.y - 5, n, { size: 5, fill: '#666' }));
        this.live.knob[part.id] = { cx, cy };
        break;
      }
      case 'trim': {
        const [a, w, b] = P, cx = w.x, cy = w.y + 7;
        g.append(s('rect', { x: a.x - 4, y: a.y - 3, width: b.x - a.x + 8, height: 16, rx: 2, fill: '#3366cc', stroke: '#123' }), s('circle', { cx, cy, r: 5, fill: '#ddd', stroke: '#555' }),
          s('line', { x1: cx, y1: cy, x2: cx + 4 * Math.cos((props.pos * 270 - 225) * Math.PI / 180), y2: cy + 4 * Math.sin((props.pos * 270 - 225) * Math.PI / 180), stroke: '#333', 'stroke-width': 1.4 }));
        g.append(label(cx, cy + 12, fmtOhm(props.ohm) + ' ' + Math.round(props.pos * 100) + '%', { size: 5, fill: '#444' }));
        break;
      }
      case 'psu': {
        const [p, n] = P;
        g.append(s('rect', { x: p.x - 16, y: p.y - 7, width: 44, height: n.y - p.y + 14, rx: 3, fill: '#1f7a3a', stroke: '#0c3' }), label(p.x + 10, p.y + 4, 'USB 5 V', { size: 6, fill: '#fff' }),
          s('circle', { cx: p.x, cy: p.y, r: 2.8, fill: '#d33' }), s('circle', { cx: n.x, cy: n.y, r: 2.8, fill: '#36c' }));
        break;
      }
      case 'mcu': case 'l293d': {
        const xs = P.map((p) => p.x), top = P.filter((p) => p.dy === 0 || (part.rot && false)), x0 = Math.min(...xs) - 6, x1 = Math.max(...xs) + 6;
        const ys = [...new Set(P.map((p) => p.y))].sort((a, b) => a - b), y0 = ys[0] - 6, y1 = ys[ys.length - 1] + 6;
        if (part.rot) { // rotated: draw a simple box
          g.append(s('rect', { x: Math.min(...P.map((p) => p.x)) - 6, y: Math.min(...P.map((p) => p.y)) - 6, width: 20, height: Math.max(...P.map((p) => p.y)) - Math.min(...P.map((p) => p.y)) + 12, fill: '#222' }));
        } else {
          g.append(s('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 2, fill: '#1d1f24', stroke: '#000' }), s('path', { d: `M${x0} ${(y0 + y1) / 2 - 4} a4 4 0 0 1 0 8`, fill: '#555' }),
            label((x0 + x1) / 2, (y0 + y1) / 2 + 2, part.type === 'mcu' ? 'ATmega1284P' : 'L293D', { size: 7, fill: '#cfd3da', attrs: { 'font-weight': 'bold' } }));
          for (const p of P) {
            const upper = p.y === ys[0];
            g.append(s('rect', { x: p.x - 2.4, y: upper ? y0 - 1 : y1 - 1.5, width: 4.8, height: 2.5, fill: '#bbb' }),
              s('text', { x: p.x + 1.8, y: upper ? y0 + 3 : y1 - 3, 'font-size': 4.2, fill: '#9fb0c8', transform: `rotate(90 ${p.x + 1.8} ${upper ? y0 + 3 : y1 - 3})`, 'text-anchor': upper ? 'start' : 'end' }, p.n.replace('GND2', 'GND').replace(/^nc.*/, '')));
          }
        }
        break;
      }
      case 'lcd': {
        const x0 = P[0].x - 8, x1 = P[15].x + 8, y0 = P[0].y - 6;
        g.append(s('rect', { x: x0, y: y0, width: x1 - x0, height: 62, rx: 3, fill: '#1e6b3a', 'fill-opacity': 0.92, stroke: '#0a3' }),
          s('rect', { x: x0 + 14, y: y0 + 16, width: x1 - x0 - 28, height: 34, rx: 2, fill: '#162a4a', stroke: '#88a' }),
          label((x0 + x1) / 2, y0 + 36, 'LCD 16×2 – see Live panel', { size: 7, fill: '#9cf' }));
        P.forEach((p, i) => { if (!/^nc/.test(p.n)) g.append(s('text', { x: p.x, y: y0 + 11, 'font-size': 4.4, fill: '#cfe', 'text-anchor': 'middle', transform: `rotate(-90 ${p.x} ${y0 + 11})` }, p.n.replace('GND16', 'GND'))); });
        for (const p of P) g.append(s('circle', { cx: p.x, cy: p.y, r: 2.2, fill: '#d8c070' }));
        break;
      }
      case 'servo': {
        const [a, b, c] = P; g.append(s('rect', { x: a.x - 5, y: a.y - 7, width: c.x - a.x + 10, height: 14, rx: 2, fill: '#222' }), label(b.x, a.y - 9, 'SERVO', { size: 5, fill: '#444' }));
        [[a, '#6b3b1b'], [b, '#d33'], [c, '#f90']].forEach(([p, col]) => g.append(s('circle', { cx: p.x, cy: p.y, r: 2.6, fill: col })));
        break;
      }
      case 'motor': {
        const [a, b] = P, m = mid(a, b); legs([a, b]);
        g.append(s('circle', { cx: m.x, cy: m.y - 6, r: 9, fill: '#9aa0a8', stroke: '#444' }), label(m.x, m.y - 3.5, 'M', { size: 9, fill: '#222', attrs: { 'font-weight': 'bold' } }));
        break;
      }
      case 'lbar': {
        const [a, b, c] = P; g.append(s('path', { d: `M${a.x - 5} ${a.y + 4} v-12 h6 v6 h8 v-6 h6 v12 z`, fill: '#2a2d33', stroke: '#000' }), label(b.x, a.y - 10, 'light barrier', { size: 5, fill: '#444' }));
        [[a, '#d33'], [b, '#36c'], [c, '#f90']].forEach(([p, col]) => g.append(s('circle', { cx: p.x, cy: p.y, r: 2.4, fill: col })));
        break;
      }
      default: for (const p of P) g.append(s('circle', { cx: p.x, cy: p.y, r: 3, fill: '#c33' }));
    }
    return g;
  }

  // ------------------------------------------------------------------ live updates (called ~30 Hz)
  updateLive(res) {
    this.lastRes = res;
    for (const id of Object.keys(this.live.led || {})) {
      const L = res.leds?.[id], glow = this.svg.querySelector(`[data-led="${id}"]`), core = this.svg.querySelector(`[data-core="${id}"]`);
      if (!glow) continue;
      const b = L ? L.b : 0;
      glow.setAttribute('opacity', (0.9 * b).toFixed(2)); core.setAttribute('opacity', (0.95 * b).toFixed(2));
      glow.parentNode.classList.toggle('burnt', !!L?.burnt);
    }
    const ui = this.app.sim.ui;
    for (const id of Object.keys(this.live.btn || {}) ) void id;
    for (const f of this.svg.querySelectorAll('[data-btn]')) {
      const on = !!ui.buttons[f.getAttribute('data-btn')] || !!this.circuit.parts.find((p) => p.id === f.getAttribute('data-btn'))?.props?.pressedLatched;
      f.setAttribute('fill', on ? '#7a1d14' : '#d94a3d'); f.setAttribute('r', on ? 6 : 7);
    }
  }
  rotateKnob(id, dir) {
    this.knobAngle = this.knobAngle || {}; this.knobAngle[id] = ((this.knobAngle[id] || 0) + dir * 30) % 360;
    const k = this.live.knob?.[id], el = this.svg.querySelector(`[data-knob="${id}"]`);
    if (k && el) el.setAttribute('transform', `rotate(${this.knobAngle[id]} ${k.cx} ${k.cy})`);
  }

  // ------------------------------------------------------------------ overlay (ghost, wire in progress, selection)
  drawOverlay() {
    const g = this.gOver; g.innerHTML = '';
    if (!this.svg.querySelector('defs')) this.svg.prepend(s('defs', {}, s('filter', { id: 'blur', x: '-100%', y: '-100%', width: '300%', height: '300%' }, s('feGaussianBlur', { stdDeviation: 4 }))));
    if (this.mode !== 'edit') return;
    if (this.hover && this.placing) {
      const part = { id: '_ghost', type: this.placing.type, c: this.hover.c, g: this.hover.g, rot: this.placing.rot, props: this.placing.props };
      const bad = placementProblem(this.circuit, part); this.ghostProblem = bad;
      g.append(this.drawPart(part, bad ? 'bad' : 'ok'));
      if (bad) g.append(s('text', { x: holeX(this.hover.c) + 8, y: holeY(this.hover.g) - 8, 'font-size': 7, fill: '#c22' }, bad));
    }
    if (this.tool === 'wire') {
      if (this.wireStart) {
        const a = holeXY(this.wireStart.c, this.wireStart.g), b = this.hover ? holeXY(this.hover.c, this.hover.g) : a;
        g.append(s('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: WIRE_COLORS[this.wireColor], 'stroke-width': 3, 'stroke-dasharray': '4 3', 'stroke-linecap': 'round' }));
      }
      if (this.hover) g.append(s('circle', { cx: holeX(this.hover.c), cy: holeY(this.hover.g), r: 5, fill: 'none', stroke: WIRE_COLORS[this.wireColor], 'stroke-width': 1.5 }));
    }
    if (this.sel?.kind === 'part') {
      const part = this.circuit.parts.find((p) => p.id === this.sel.id);
      if (part) for (const p of this.pinPx(part)) g.append(s('circle', { cx: p.x, cy: p.y, r: 4.5, fill: 'none', stroke: '#2b8cff', 'stroke-width': 1.4 }));
    }
  }

  // ------------------------------------------------------------------ properties of the selected part
  renderProps() {
    const b = this.propsBar; b.innerHTML = '';
    let target = null, apply = null;
    if (this.placing) { target = this.placing; apply = (fn) => { fn(this.placing.props); this.drawOverlay(); this.renderProps(); }; }
    else if (this.sel?.kind === 'part') {
      const p = this.circuit.parts.find((x) => x.id === this.sel.id); if (!p) return;
      target = p; apply = (fn) => { this.snapshot(); const np = { ...p, props: { ...p.props } }; fn(np.props); const bad = placementProblem(this.circuit, np, p.id); if (bad) { this.app.toast(bad, 'warn'); this.renderProps(); return; } p.props = np.props; this.render(); this.app.circuitChanged(); this.renderProps(); };
    } else if (this.sel?.kind === 'wire') {
      const w = this.circuit.wires.find((x) => x.id === this.sel.id); if (!w) return;
      b.append(h('span', { text: 'Wire colour ' }), h('select', { onchange: (e) => { this.snapshot(); w.color = e.target.value; this.render(); this.app.circuitChanged(); } }, Object.keys(WIRE_COLORS).map((c) => h('option', { value: c, selected: c === w.color }, c))), h('button', { onclick: () => this.deleteSel() }, 'Delete'));
      return;
    } else return;
    const def = PARTS[target.type], props = { ...def.props, ...target.props };
    b.append(h('b', { text: def.label + (target.id ? ` (${target.id})` : '') }));
    const num = (key, label, min, max, step = 1) => b.append(h('label', {}, label + ' ', h('input', { type: 'number', min, max, step, value: props[key], onchange: (e) => apply((pp) => (pp[key] = +e.target.value)) })));
    if ('ohm' in props && target.type === 'res') b.append(h('label', {}, 'Value ', h('input', { type: 'text', value: fmtOhm(props.ohm), size: 6, onchange: (e) => { const v = parseOhm(e.target.value); if (v) apply((pp) => (pp.ohm = v)); } }), ' Ω'));
    if ('ohm' in props && target.type === 'trim') b.append(h('label', {}, 'Max ', h('input', { type: 'text', value: fmtOhm(props.ohm), size: 6, onchange: (e) => { const v = parseOhm(e.target.value); if (v) apply((pp) => (pp.ohm = v)); } }), ' Ω'));
    if ('val' in props) b.append(h('label', {}, 'Value ', h('input', { type: 'text', value: props.val, size: 5, onchange: (e) => apply((pp) => (pp.val = e.target.value)) })));
    if ('color' in props) b.append(h('select', { onchange: (e) => apply((pp) => (pp.color = e.target.value)) }, Object.keys(LED_COLORS).map((c) => h('option', { value: c, selected: c === props.color }, c))));
    if ('span' in props) num('span', 'Leg spacing', 1, 20);
    if ('slots' in props) num('slots', 'Slots', 2, 200);
    if (target.type === 'trim') b.append(h('label', {}, 'Position ', h('input', { type: 'range', min: 0, max: 100, value: Math.round(props.pos * 100), oninput: (e) => { const p = this.circuit.parts.find((x) => x.id === target.id); if (p) { p.props.pos = e.target.value / 100; this.app.sim.runEval(); } } })));
    b.append(h('button', { onclick: () => (this.placing ? ((this.placing.rot ^= 1), this.drawOverlay()) : this.rotateSel()) }, '⟳ Rotate'));
    if (!this.placing) b.append(h('button', { onclick: () => this.deleteSel() }, 'Delete'));
  }
  rotateSel() {
    const p = this.circuit.parts.find((x) => x.id === this.sel?.id); if (!p) return;
    const np = { ...p, rot: p.rot ^ 1 }, bad = placementProblem(this.circuit, np, p.id);
    if (bad) return this.app.toast('Cannot rotate: ' + bad, 'warn');
    this.snapshot(); p.rot = np.rot; this.render(); this.app.circuitChanged();
  }

  // ------------------------------------------------------------------ pointer handling
  pt(e) {
    const r = this.svg.getBoundingClientRect(), k = r.width / WIDTH || 1;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }
  holeAt(e, loose = false) { const p = this.pt(e); return nearestHole(p.x, p.y, loose ? PITCH * 1.4 : PITCH * 0.75); }
  bind() {
    const svg = this.svg;
    svg.addEventListener('mousemove', (e) => this.onMove(e));
    svg.addEventListener('mouseleave', () => { this.hover = null; this.drawOverlay(); });
    svg.addEventListener('mousedown', (e) => this.onDown(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));
    svg.addEventListener('contextmenu', (e) => { e.preventDefault(); if (this.mode === 'edit') { this.tool = null; this.placing = null; this.wireStart = null; for (const b of this.palette.querySelectorAll('.tool')) b.classList.remove('on'); this.renderProps(); this.drawOverlay(); } });
    svg.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => {
      if (!this.root.offsetParent || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || document.activeElement?.closest?.('.cm-editor')) return;
      if (this.mode === 'edit') {
        if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSel(); e.preventDefault(); }
        else if (e.key === 'Escape') { this.tool = null; this.placing = null; this.wireStart = null; this.sel = null; for (const b of this.palette.querySelectorAll('.tool')) b.classList.remove('on'); this.renderProps(); this.render(); }
        else if (e.key === 'r' || e.key === 'R') { if (this.placing) { this.placing.rot ^= 1; this.drawOverlay(); } else this.rotateSel(); }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { this.undo(); e.preventDefault(); }
    });
  }
  partIdAt(e) { const el = e.target.closest?.('[data-part]'); return el ? el.getAttribute('data-part') : null; }
  wireIdAt(e) { const el = e.target.closest?.('[data-wire]'); return el ? el.getAttribute('data-wire') : null; }

  onMove(e) {
    const hole = this.holeAt(e, this.mode === 'edit' && !!this.placing);
    if (this.drag) {
      const part = this.circuit.parts.find((p) => p.id === this.drag.id), p0 = this.pt(e);
      const dc = Math.round((p0.x - this.drag.x0) / PITCH), dg = this.hover ? 0 : 0;
      const hh = nearestHole(p0.x - this.drag.offx, p0.y - this.drag.offy, PITCH * 2);
      if (hh && part) { const np = { ...part, c: hh.c, g: hh.g }; this.drag.cand = hh; this.drag.problem = placementProblem(this.circuit, np, part.id); this.drag.ghost = np; }
      void dc; void dg;
      this.hover = hole; this.drawOverlayDrag(); return;
    }
    this.hover = hole;
    if (this.mode === 'edit') this.drawOverlay();
    if (hole) this.showInfo(hole); else this.info.textContent = 'Hover a hole to inspect the net.';
  }
  drawOverlayDrag() {
    this.drawOverlay();
    if (this.drag?.ghost) this.gOver.append(this.drawPart(this.drag.ghost, this.drag.problem ? 'bad' : 'ok'));
  }
  showInfo(hole) {
    try {
      const sim = this.app.sim, nl = buildNetlist(this.circuit, sim.ui), r = nl.uf.find(nodeOf(hole.c, hole.g));
      const members = [];
      for (const p of this.circuit.parts) for (const ph of partPinHoles(p)) if (nl.uf.find(nodeOf(ph.c, ph.g)) === r) members.push(p.type === 'mcu' ? ph.n : `${p.id}.${ph.n}`);
      const v = sim.res?.base?.volt ? sim.res.base.volt(r) : null;
      const fl = sim.res?.base?.floating ? sim.res.base.floating(r) : false;
      this.info.textContent = `${holeLabel(hole.c, hole.g)}  ·  net: ${members.length ? members.join(', ') : '(nothing plugged in)'}` + (v !== null && sim.res?.powered && !fl ? `  ·  ${v.toFixed(2)} V` : fl && members.length ? '  ·  floating' : '');
    } catch (err) { this.info.textContent = holeLabel(hole.c, hole.g); }
  }
  onDown(e) {
    if (e.button !== 0) return;
    if (this.mode === 'interact') return this.interactDown(e);
    const hole = this.holeAt(e, !!this.placing);
    if (this.tool === 'wire') {
      if (!hole) return;
      if (!this.wireStart) this.wireStart = hole;
      else {
        if (hole.c === this.wireStart.c && hole.g === this.wireStart.g) { this.wireStart = null; return this.drawOverlay(); }
        this.snapshot(); this.circuit.wires.push({ id: this.nextId('w'), a: this.wireStart, b: hole, color: this.wireColor });
        this.wireStart = null; this.render(); this.app.circuitChanged();
      }
      return this.drawOverlay();
    }
    if (this.placing) {
      if (!hole) return;
      const bad = placementProblem(this.circuit, { type: this.placing.type, c: hole.c, g: hole.g, rot: this.placing.rot, props: this.placing.props });
      if (bad) return this.app.toast(bad, 'warn');
      const p = this.addPart(this.placing.type, hole.c, hole.g, this.placing.rot, this.placing.props);
      if (PARTS[p.type].unique) { this.placing = null; this.tool = null; for (const b of this.palette.querySelectorAll('.tool')) b.classList.remove('on'); this.renderProps(); }
      return;
    }
    const pid = this.partIdAt(e), wid = this.wireIdAt(e);
    if (pid) {
      this.sel = { kind: 'part', id: pid }; const part = this.circuit.parts.find((p) => p.id === pid), p0 = this.pt(e), a = holeXY(part.c, part.g);
      this.drag = { id: pid, offx: p0.x - a.x, offy: p0.y - a.y, x0: p0.x, moved: false };
    } else if (wid) this.sel = { kind: 'wire', id: wid }; else this.sel = null;
    this.render(); this.renderProps();
  }
  onUp(e) {
    if (this.drag) {
      const d = this.drag; this.drag = null;
      const part = this.circuit.parts.find((p) => p.id === d.id);
      if (part && d.ghost && (d.cand.c !== part.c || d.cand.g !== part.g)) {
        if (d.problem) this.app.toast('Cannot move: ' + d.problem, 'warn');
        else { this.snapshot(); part.c = d.cand.c; part.g = d.cand.g; this.app.circuitChanged(); }
      }
      this.render();
    }
    if (this.pressedBtn) { this.app.sim.press(this.pressedBtn, false); this.pressedBtn = null; }
  }
  interactDown(e) {
    const pid = this.partIdAt(e); if (!pid) return;
    const part = this.circuit.parts.find((p) => p.id === pid); if (!part) return;
    const sim = this.app.sim;
    if (part.type === 'btn') {
      if (e.shiftKey) { part.props.pressedLatched = !part.props.pressedLatched; sim.runEval(); this.app.circuitChanged(); return; }
      this.pressedBtn = pid; sim.press(pid, true);
    } else if (part.type === 'enc') {
      const k = this.live.knob[pid], p = this.pt(e), dir = p.x >= k.cx ? 1 : -1;
      sim.stepEncoder(pid, dir);
    } else if (part.type === 'sw') { part.props.closed = !part.props.closed; this.render(); sim.runEval(); this.app.circuitChanged(); }
  }
  onWheel(e) {
    if (this.mode !== 'interact') return;
    const pid = this.partIdAt(e); if (!pid) return;
    const part = this.circuit.parts.find((p) => p.id === pid);
    if (part?.type === 'enc') { e.preventDefault(); this.app.sim.stepEncoder(pid, e.deltaY < 0 ? 1 : -1); }
    else if (part?.type === 'trim') { e.preventDefault(); part.props.pos = Math.min(1, Math.max(0, (part.props.pos ?? 0.5) + (e.deltaY < 0 ? 0.05 : -0.05))); this.render(); this.app.sim.runEval(); this.app.circuitChanged(); }
  }
}
