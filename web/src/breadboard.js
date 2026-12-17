// Breadboard view: rendering, circuit editing (parts + freely routed jumper wires) and live interaction.
import { COLS, NROWS, ROWS, PITCH, WIDTH, HEIGHT, BOARD_H, holeX, holeY, holeXY, nearestHole, nodeOf, holeLabel } from './model/board.js';
import { PARTS, LED_COLORS, partPinHoles, defaultProps, fmtOhm, parseOhm } from './model/parts.js';
import { placementProblem, buildNetlist } from './model/netlist.js';
import { s, drawPart } from './parts-draw.js';
import { h } from './util.js';

export const WIRE_COLORS = { red: '#e5372f', blue: '#2f6fe5', green: '#2fa84f', yellow: '#f2e100', orange: '#f5a623', purple: '#8e1f8c', gray: '#b5b5b5', black: '#2a2a2e', white: '#f4f4f4', brown: '#a8743f' };
const snap3 = (v) => Math.round(v / 3) * 3;

function wirePath(pts, r = 7) {                         // polyline with rounded corners
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p = pts[i], p1 = pts[i + 1], d0 = Math.hypot(p.x - p0.x, p.y - p0.y), d1 = Math.hypot(p1.x - p.x, p1.y - p.y), k0 = Math.min(r, d0 / 2) / (d0 || 1), k1 = Math.min(r, d1 / 2) / (d1 || 1);
    d += ` L${p.x + (p0.x - p.x) * k0} ${p.y + (p0.y - p.y) * k0} Q${p.x} ${p.y} ${p.x + (p1.x - p.x) * k1} ${p.y + (p1.y - p.y) * k1}`;
  }
  const l = pts[pts.length - 1]; return d + ` L${l.x} ${l.y}`;
}

export class Breadboard {
  constructor(root, app) {
    this.root = root; this.app = app;
    this.mode = 'interact'; this.tool = null; this.placing = null; this.wireStart = null; this.wireColor = 'green';
    this.sel = null; this.drag = null; this.hover = null; this.history = []; this.live = { knobAngle: {}, servoAngle: 90 };
    this.lcdVersion = -1;
    this.build(); this.render();
  }
  get circuit() { return this.app.circuit; }

  // ------------------------------------------------------------------ DOM
  build() {
    const r = this.root; r.innerHTML = '';
    this.svg = s('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, class: 'bb-svg', preserveAspectRatio: 'xMinYMin meet' });
    this.svg.append(s('defs', {}, s('filter', { id: 'blur', x: '-100%', y: '-100%', width: '300%', height: '300%' }, s('feGaussianBlur', { stdDeviation: 4.5 }))));
    this.gBoard = s('g'); this.gParts = s('g'); this.gWires = s('g'); this.gTop = s('g'); this.gOver = s('g', { 'pointer-events': 'none' }); this.gHandles = s('g');
    this.svg.append(this.gBoard, this.gParts, this.gWires, this.gTop, this.gOver, this.gHandles);
    this.drawBoard();
    this.seg = h('div', { class: 'segctl', title: 'Esc leaves edit mode' },
      this.btnInteract = h('button', { onclick: () => this.setMode('interact') }, '☝ Interact'), this.btnEdit = h('button', { onclick: () => this.setMode('edit') }, '✎ Edit board'));
    this.boardSel = h('select', { title: 'Load a board: the boards of the script or your own saved boards', onchange: () => { const v = this.boardSel.value; this.boardSel.value = ''; if (v) { const [kind, id] = v.split(':'); this.app.loadBoard(kind, id); } } }, h('option', { value: '' }, 'Boards…'));
    this.palette = h('div', { class: 'palette' }); this.propsBar = h('div', { class: 'propsbar' });
    this.info = h('div', { class: 'bb-info', text: 'Hover a hole to see its net and voltage.' });
    this.banner = h('div', { class: 'editbanner' }, '✎ Editing the board – wires and parts. ', h('button', { class: 'primary', onclick: () => this.setMode('interact') }, '✔ Done (Esc)'));
    this.bar = h('div', { class: 'bb-bar' }, this.seg, this.boardSel,
      h('button', { onclick: () => this.app.saveBoardDialog(), title: 'Save the current board under a name (kept in ~/.avrlab/boards)' }, '💾 Save board…'),
      this.delBtn = h('button', { onclick: () => this.app.deleteBoardDialog(), title: 'Delete one of your saved boards' }, '🗑'),
      h('button', { onclick: () => this.undo(), title: 'Undo (Ctrl/Cmd+Z)' }, '↶ Undo'),
      h('label', { class: 'chk', title: 'Contact bounce, filtered by the RC network of the board' }, this.bounceChk = h('input', { type: 'checkbox', onchange: () => (this.app.sim.bounce = this.bounceChk.checked) }), ' contact bounce'));
    r.append(this.bar, this.banner, this.palette, h('div', { class: 'bb-scroll' }, this.svg), this.propsBar, this.info);
    this.buildPalette(); this.bind(); this.setMode('interact');
  }
  fillBoards({ presets, user }) {
    const keep = this.boardSel.firstChild; this.boardSel.replaceChildren(keep);
    const grp = (label, list, kind) => { if (!list.length) return; const g = h('optgroup', { label }); for (const b of list) g.append(h('option', { value: `${kind}:${b.id}`, title: b.description }, b.name)); this.boardSel.append(g); };
    grp('Boards of the script', presets, 'preset'); grp('My boards', user, 'user');
  }
  drawBoard() {
    const g = this.gBoard; g.innerHTML = '';
    g.append(s('rect', { x: 2, y: 2, width: WIDTH - 4, height: BOARD_H - 4, rx: 8, fill: '#f1f2f2', stroke: '#b0b2b5', 'stroke-width': 1.5 }));
    const areaRows = (a) => ROWS.map((r, i) => [r, i]).filter(([r]) => r.kind === 'area' && r.area === a).map(([, i]) => i);
    const lbl = (x, y, t, o = {}) => s('text', { x, y, 'font-size': 7, fill: '#444', 'text-anchor': o.a || 'middle', ...o }, t);
    const strips = [];
    for (let a = 0; a < 3; a++) {
      const rs = areaRows(a), cy = (holeY(rs[4]) + holeY(rs[5])) / 2;
      g.append(s('rect', { x: holeX(1) - 11, y: cy - 3.5, width: (COLS - 1) * PITCH + 22, height: 7, fill: '#d6d8da' }));
      for (const y of [holeY(rs[0]) - 10, holeY(rs[9]) + 11]) for (const c of [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]) g.append(lbl(holeX(c), y, c));
      rs.forEach((gi) => { g.append(lbl(holeX(1) - 22, holeY(gi) + 2.5, ROWS[gi].label)); g.append(lbl(holeX(COLS) + 22, holeY(gi) + 2.5, ROWS[gi].label)); });
      for (let c = 1; c <= COLS; c++) { const x = holeX(c); strips.push(`M${x} ${holeY(rs[0])}V${holeY(rs[4])}M${x} ${holeY(rs[5])}V${holeY(rs[9])}`); }
    }
    g.append(s('path', { d: strips.join(''), stroke: '#dcdee0', 'stroke-width': 4, fill: 'none', 'stroke-linecap': 'round' }));
    for (let pr = 0; pr < 4; pr++) {                     // rail pairs: blue (−) row on top, red (+) row below, like the script
      const yn = holeY(pr * 12), yp = holeY(pr * 12 + 1);
      g.append(s('path', { d: `M${holeX(1)} ${yn}H${holeX(COLS)}M${holeX(1)} ${yp}H${holeX(COLS)}`, stroke: '#dcdee0', 'stroke-width': 4, fill: 'none' }));
      g.append(s('line', { x1: holeX(1) - 6, x2: holeX(COLS) + 6, y1: yn - 8.5, y2: yn - 8.5, stroke: '#7cb5f5', 'stroke-width': 1.3 }), s('line', { x1: holeX(1) - 6, x2: holeX(COLS) + 6, y1: yp + 8.5, y2: yp + 8.5, stroke: '#ff2a00', 'stroke-width': 1.3 }));
      for (const x of [holeX(1) - 24, holeX(COLS) + 24]) g.append(lbl(x, yn + 3, '−', { fill: '#4a8de0', 'font-size': 11, 'font-weight': 'bold' }), lbl(x, yp + 4, '+', { fill: '#e8210a', 'font-size': 12, 'font-weight': 'bold' }));
    }
    const holes = [];
    for (let gi = 0; gi < NROWS; gi++) for (let c = 1; c <= COLS; c++) { const { x, y } = holeXY(c, gi); holes.push(`M${x - 2.4} ${y - 2.4}h4.8v4.8h-4.8z`); }
    g.append(s('path', { d: holes.join(''), fill: '#8d8f93' }));
  }

  buildPalette() {
    const p = this.palette; p.innerHTML = '';
    const groups = {}; for (const [type, def] of Object.entries(PARTS)) if (type !== 'psu') (groups[def.group] ||= []).push(type);
    p.append(h('button', { class: 'tool', 'data-tool': 'wire', onclick: () => this.pickTool('wire') }, '〰 Wire'));
    this.wireSel = h('select', { title: 'Wire colour', onchange: () => (this.wireColor = this.wireSel.value) }, Object.keys(WIRE_COLORS).map((c) => h('option', { value: c, selected: c === this.wireColor }, c))); p.append(this.wireSel);
    for (const [grp, types] of Object.entries(groups)) { p.append(h('span', { class: 'grp', text: grp })); for (const t of types) p.append(h('button', { class: 'tool', 'data-tool': t, title: PARTS[t].hint || '', onclick: () => this.pickTool(t) }, PARTS[t].label)); }
    p.append(h('span', { class: 'hint', text: 'R rotates · Del removes · Esc = done' }));
  }
  setMode(m) {
    this.mode = m; this.tool = null; this.placing = null; this.wireStart = null; this.sel = null;
    this.btnInteract.classList.toggle('on', m === 'interact'); this.btnEdit.classList.toggle('on', m === 'edit');
    this.palette.style.display = m === 'edit' ? 'flex' : 'none'; this.banner.style.display = m === 'edit' ? 'flex' : 'none';
    this.svg.classList.toggle('editing', m === 'edit'); this.root.classList.toggle('editing', m === 'edit');
    for (const b of this.palette.querySelectorAll('.tool')) b.classList.remove('on');
    this.render(); this.renderProps();
  }
  pickTool(t) {
    this.tool = t; this.wireStart = null; this.sel = null;
    if (t === 'wire') this.placing = null;
    else {
      const def = PARTS[t];
      if (def.unique && this.circuit.parts.some((p) => p.type === t)) { this.app.toast(`Only one ${def.label} is supported - select the existing one to move or delete it.`, 'warn'); this.tool = null; return; }
      this.placing = { type: t, rot: 0, props: defaultProps(t) };
    }
    for (const b of this.palette.querySelectorAll('.tool')) b.classList.toggle('on', b.dataset.tool === t);
    this.render(); this.renderProps();
  }

  // ------------------------------------------------------------------ history / edits
  snapshot() { this.history.push(JSON.stringify({ parts: this.circuit.parts, wires: this.circuit.wires })); if (this.history.length > 80) this.history.shift(); }
  undo() { const j = this.history.pop(); if (!j) return; Object.assign(this.app.circuit, JSON.parse(j)); this.sel = null; this.render(); this.renderProps(); this.app.circuitChanged(); }
  nextId(type) { let n = 1; const ids = new Set([...this.circuit.parts, ...this.circuit.wires].map((x) => x.id)); while (ids.has(`${type}${n}`)) n++; return `${type}${n}`; }
  addPart(type, c, g, rot, props) { this.snapshot(); const p = { id: this.nextId(type), type, c, g, rot, props: { ...props } }; this.circuit.parts.push(p); this.render(); this.app.circuitChanged(); return p; }
  deleteSel() {
    if (!this.sel) return; this.snapshot();
    if (this.sel.kind === 'part') this.circuit.parts = this.circuit.parts.filter((p) => p.id !== this.sel.id); else this.circuit.wires = this.circuit.wires.filter((w) => w.id !== this.sel.id);
    this.sel = null; this.render(); this.renderProps(); this.app.circuitChanged();
  }
  wirePts(w) { const a = holeXY(w.a.c, w.a.g), b = holeXY(w.b.c, w.b.g); return [a, ...(w.via || []), b]; }

  // ------------------------------------------------------------------ rendering
  render() {
    this.gParts.innerHTML = ''; this.gWires.innerHTML = ''; this.gTop.innerHTML = ''; this.gHandles.innerHTML = '';
    for (const part of this.circuit.parts) { const el = drawPart(part, { sel: this.sel?.kind === 'part' && this.sel.id === part.id, live: this.live }); (part.type === 'psu' ? this.gTop : this.gParts).append(el); }
    for (const w of this.circuit.wires) this.gWires.append(this.drawWire(w));
    this.drawOverlay(); this.drawHandles();
    if (this.lastRes) this.updateLive(this.lastRes);
    this.lcdVersion = -1; this.live.servoAngle = null;
  }
  drawWire(w) {
    const pts = this.wirePts(w), d = wirePath(pts), col = WIRE_COLORS[w.color] || WIRE_COLORS.green, sel = this.sel?.kind === 'wire' && this.sel.id === w.id;
    return s('g', { 'data-wire': w.id, class: 'wire' }, s('path', { d, stroke: 'transparent', 'stroke-width': 11, fill: 'none', class: 'hit' }),
      s('path', { d, stroke: sel ? '#2b8cff' : '#0006', 'stroke-width': sel ? 6 : 4.8, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      s('path', { d, stroke: col, 'stroke-width': 3.3, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      s('circle', { cx: pts[0].x, cy: pts[0].y, r: 3.3, fill: col, stroke: '#0007' }), s('circle', { cx: pts[pts.length - 1].x, cy: pts[pts.length - 1].y, r: 3.3, fill: col, stroke: '#0007' }));
  }
  drawHandles() {                                        // draggable end points, bend points and "add bend" handles of the selected wire
    const g = this.gHandles; g.innerHTML = '';
    if (this.mode !== 'edit' || this.sel?.kind !== 'wire') return;
    const w = this.circuit.wires.find((x) => x.id === this.sel.id); if (!w) return; const pts = this.wirePts(w);
    const mk = (x, y, kind, idx, r, cls) => s('circle', { cx: x, cy: y, r, class: 'handle ' + cls, 'data-h': kind, 'data-i': idx });
    for (let i = 0; i < pts.length - 1; i++) g.append(mk((pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2, 'mid', i, 4, 'mid'));
    (w.via || []).forEach((p, i) => g.append(mk(p.x, p.y, 'via', i, 5, 'via')));
    g.append(mk(pts[0].x, pts[0].y, 'end', 0, 6, 'end'), mk(pts[pts.length - 1].x, pts[pts.length - 1].y, 'end', 1, 6, 'end'));
  }
  drawOverlay() {
    const g = this.gOver; g.innerHTML = '';
    if (this.mode !== 'edit') return;
    if (this.hover && this.placing) {
      const part = { id: '_ghost', type: this.placing.type, c: this.hover.c, g: this.hover.g, rot: this.placing.rot, props: this.placing.props };
      const bad = placementProblem(this.circuit, part);
      g.append(drawPart(part, { ghost: bad ? 'bad' : 'ok', live: {} }));
      if (bad) g.append(s('text', { x: holeX(this.hover.c) + 10, y: holeY(this.hover.g) - 10, 'font-size': 8, fill: '#d22', 'font-weight': 'bold' }, bad));
    }
    if (this.tool === 'wire') {
      if (this.wireStart) { const a = holeXY(this.wireStart.c, this.wireStart.g), b = this.hover ? holeXY(this.hover.c, this.hover.g) : a; g.append(s('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: WIRE_COLORS[this.wireColor], 'stroke-width': 3, 'stroke-dasharray': '5 3', 'stroke-linecap': 'round' })); }
      if (this.hover) g.append(s('circle', { cx: holeX(this.hover.c), cy: holeY(this.hover.g), r: 5.5, fill: 'none', stroke: WIRE_COLORS[this.wireColor], 'stroke-width': 1.8 }));
    }
    if (this.sel?.kind === 'part') { const part = this.circuit.parts.find((p) => p.id === this.sel.id); if (part) for (const p of partPinHoles(part)) { const { x, y } = holeXY(p.c, p.g); g.append(s('circle', { cx: x, cy: y, r: 5, fill: 'none', stroke: '#2b8cff', 'stroke-width': 1.5 })); } }
    if (this.drag?.ghost) g.append(drawPart(this.drag.ghost, { ghost: this.drag.problem ? 'bad' : 'ok', live: {} }));
  }

  // ------------------------------------------------------------------ live updates
  updateLive(res) {
    this.lastRes = res;
    for (const l of this.circuit.parts.filter((p) => p.type === 'led')) {
      const L = res.leds?.[l.id], glow = this.svg.querySelector(`[data-led="${l.id}"]`), core = this.svg.querySelector(`[data-core="${l.id}"]`); if (!glow) continue;
      const b = L ? L.b : 0; glow.setAttribute('opacity', (0.95 * b).toFixed(2)); core.setAttribute('opacity', b.toFixed(2)); glow.parentNode.classList.toggle('burnt', !!L?.burnt);
    }
    const ui = this.app.sim.ui;
    for (const f of this.svg.querySelectorAll('[data-btn]')) {
      const p = this.circuit.parts.find((x) => x.id === f.getAttribute('data-btn')), on = !!ui.buttons[p?.id] || !!p?.props?.pressedLatched;
      f.setAttribute('fill', on ? '#4a4a50' : '#1c1c1f'); f.setAttribute('r', on ? 7.4 : 8.5);
    }
  }
  animate(sim, lcdScreen) {                              // every animation frame: servo horn, motor disc, LCD picture
    const sv = this.circuit.parts.find((p) => p.type === 'servo');
    if (sv) { const el = this.svg.querySelector(`[data-servo-horn="${sv.id}"]`), c = this.live.servoCenter?.[sv.id]; if (el && c) { const a = sim.servo.ok ? sim.servo.angle : 90; if (a !== this.live.servoAngle) { this.live.servoAngle = a; el.setAttribute('transform', `rotate(${(180 - a).toFixed(1)} ${c.cx} ${c.cy})`); } } }
    const mo = this.circuit.parts.find((p) => p.type === 'motor');
    if (mo) { const el = this.svg.querySelector(`[data-motor-rot="${mo.id}"]`), c = this.live.motorCenter?.[mo.id], st = Object.values(sim.motor)[0]; if (el && c && st) el.setAttribute('transform', `rotate(${st.angle.toFixed(1)} ${c.cx} ${c.cy})`); }
    const img = this.svg.querySelector('[data-lcd-image]');
    if (img && lcdScreen && this.lcdVersion !== lcdScreen.version) { this.lcdVersion = lcdScreen.version; const u = lcdScreen.dataUrl(); if (u) { img.setAttribute('href', u); this.live.lcdUrl = u; } }
  }
  rotateKnob(id, dir) {
    this.live.knobAngle[id] = ((this.live.knobAngle[id] || 0) + dir * 36) % 360;
    const el = this.svg.querySelector(`[data-knob="${id}"]`), c = this.live.encCenter?.[id]; if (el && c) el.setAttribute('transform', `rotate(${this.live.knobAngle[id]} ${c.cx} ${c.cy})`);
  }

  // ------------------------------------------------------------------ properties of the selection
  renderProps() {
    const b = this.propsBar; b.innerHTML = '';
    if (this.sel?.kind === 'wire') {
      const w = this.circuit.wires.find((x) => x.id === this.sel.id); if (!w) return;
      b.append(h('b', { text: 'Wire' }), h('select', { onchange: (e) => { this.snapshot(); w.color = e.target.value; this.render(); this.app.circuitChanged(); } }, Object.keys(WIRE_COLORS).map((c) => h('option', { value: c, selected: c === w.color }, c))),
        h('button', { onclick: () => this.route(w, 'straight') }, 'Straight'), h('button', { onclick: () => this.route(w, 'elbow-h') }, 'Elbow ┐'), h('button', { onclick: () => this.route(w, 'elbow-v') }, 'Elbow └'),
        h('span', { class: 'hint', text: 'Drag the big handles to re-plug an end, the small dots to add a bend; double-click a bend to remove it.' }), h('button', { onclick: () => this.deleteSel() }, 'Delete'));
      return;
    }
    let target, apply;
    if (this.placing) { target = this.placing; apply = (fn) => { fn(this.placing.props); this.drawOverlay(); this.renderProps(); }; }
    else if (this.sel?.kind === 'part') {
      const p = this.circuit.parts.find((x) => x.id === this.sel.id); if (!p) return; target = p;
      apply = (fn) => { const np = { ...p, props: { ...p.props } }; fn(np.props); const bad = placementProblem(this.circuit, np, p.id); if (bad) { this.app.toast(bad, 'warn'); this.renderProps(); return; } this.snapshot(); p.props = np.props; this.render(); this.app.circuitChanged(); this.renderProps(); };
    } else return;
    const def = PARTS[target.type], props = { ...def.props, ...target.props };
    b.append(h('b', { text: def.label + (target.id ? ` (${target.id})` : '') }));
    const num = (key, label, min, max, step = 1) => b.append(h('label', {}, label + ' ', h('input', { type: 'number', min, max, step, value: props[key], onchange: (e) => apply((pp) => (pp[key] = +e.target.value)) })));
    if (target.type === 'res') b.append(h('label', {}, 'Value ', h('input', { type: 'text', value: fmtOhm(props.ohm), size: 6, onchange: (e) => { const v = parseOhm(e.target.value); if (v) apply((pp) => (pp.ohm = v)); } }), ' Ω'));
    if (target.type === 'trim') b.append(h('label', {}, 'Max ', h('input', { type: 'text', value: fmtOhm(props.ohm), size: 6, onchange: (e) => { const v = parseOhm(e.target.value); if (v) apply((pp) => (pp.ohm = v)); } }), ' Ω'));
    if ('val' in props) b.append(h('label', {}, 'Value ', h('input', { type: 'text', value: props.val, size: 5, onchange: (e) => apply((pp) => (pp.val = e.target.value)) }), ' (e.g. 100n, 33p)'));
    if ('color' in props) b.append(h('select', { onchange: (e) => apply((pp) => (pp.color = e.target.value)) }, Object.keys(LED_COLORS).map((c) => h('option', { value: c, selected: c === props.color }, c))));
    if ('span' in props && target.type !== 'motor') num('span', 'Leg spacing', -20, 20);
    if ('slots' in props) num('slots', 'Slots', 2, 200);
    if (target.type === 'trim' && !this.placing) b.append(h('label', {}, 'Position ', h('input', { type: 'range', min: 0, max: 100, value: Math.round(props.pos * 100), oninput: (e) => { const p = this.circuit.parts.find((x) => x.id === target.id); if (p) { p.props.pos = e.target.value / 100; this.app.sim.runEval(); this.render(); this.app.circuitChanged(); } } })));
    if (!['psu', 'mcu', 'hdr', 'lcd', 'servo', 'l293d'].includes(target.type)) b.append(h('button', { onclick: () => (this.placing ? ((this.placing.rot ^= 1), this.drawOverlay()) : this.rotateSel()) }, '⟳ Rotate (R)'));
    if (!this.placing && target.type !== 'psu') b.append(h('button', { onclick: () => this.deleteSel() }, 'Delete'));
  }
  rotateSel() {
    const p = this.circuit.parts.find((x) => x.id === this.sel?.id); if (!p) return;
    const np = { ...p, rot: p.rot ^ 1 }, bad = placementProblem(this.circuit, np, p.id); if (bad) return this.app.toast('Cannot rotate: ' + bad, 'warn');
    this.snapshot(); p.rot = np.rot; this.render(); this.app.circuitChanged();
  }
  route(w, how) {
    this.snapshot(); const a = holeXY(w.a.c, w.a.g), b = holeXY(w.b.c, w.b.g);
    w.via = how === 'straight' ? [] : how === 'elbow-h' ? [{ x: b.x, y: a.y }] : [{ x: a.x, y: b.y }];
    this.render(); this.renderProps(); this.app.circuitChanged();
  }

  // ------------------------------------------------------------------ pointer handling
  pt(e) { const r = this.svg.getBoundingClientRect(), k = r.width / WIDTH || 1; return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; }
  holeAt(e, loose = false) { const p = this.pt(e); return nearestHole(p.x, p.y, loose ? PITCH * 1.4 : PITCH * 0.75); }
  partIdAt(e) { return e.target.closest?.('[data-part]')?.getAttribute('data-part') || null; }
  wireIdAt(e) { return e.target.closest?.('[data-wire]')?.getAttribute('data-wire') || null; }
  cancelTool() { this.tool = null; this.placing = null; this.wireStart = null; for (const b of this.palette.querySelectorAll('.tool')) b.classList.remove('on'); }
  bind() {
    const svg = this.svg;
    svg.addEventListener('mousemove', (e) => this.onMove(e)); svg.addEventListener('mouseleave', () => { this.hover = null; this.drawOverlay(); });
    svg.addEventListener('mousedown', (e) => this.onDown(e)); svg.addEventListener('dblclick', (e) => this.onDbl(e)); window.addEventListener('mouseup', () => this.onUp());
    svg.addEventListener('contextmenu', (e) => { e.preventDefault(); if (this.mode === 'edit') { this.cancelTool(); this.render(); this.renderProps(); } });
    svg.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('mousemove', (e) => this.onMoveGlobal(e));
    window.addEventListener('keydown', (e) => {
      const ae = document.activeElement; if (!this.root.offsetParent || /INPUT|TEXTAREA|SELECT/.test(ae?.tagName || '') || ae?.closest?.('.cm-editor, .xterm')) return;
      if (this.mode === 'edit') {
        if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSel(); e.preventDefault(); }
        else if (e.key === 'r' || e.key === 'R') { if (this.placing) { this.placing.rot ^= 1; this.drawOverlay(); } else this.rotateSel(); }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && this.mode === 'edit') { this.undo(); e.preventDefault(); }
    });
  }
  onMoveGlobal(e) {
    if (this.encDrag) {                                     // turning the encoder knob by dragging
      const d = this.encDrag; d.acc += e.movementX; if (Math.abs(e.clientX - d.x0) > 4) d.moved = true;
      while (Math.abs(d.acc) >= 24) { const dir = d.acc > 0 ? 1 : -1; d.acc -= dir * 24; this.app.sim.stepEncoder(d.id, dir); }
    }
    if (this.trimDrag) { const d = this.trimDrag, p = this.circuit.parts.find((x) => x.id === d.id); if (p) { p.props.pos = Math.min(1, Math.max(0, d.pos0 + (d.y0 - e.clientY) / 120)); this.render(); this.app.sim.runEval(); } }
  }
  onMove(e) {
    const hole = this.holeAt(e, this.mode === 'edit' && !!this.placing);
    if (this.drag?.kind === 'part') {
      const part = this.circuit.parts.find((p) => p.id === this.drag.id), p0 = this.pt(e), hh = nearestHole(p0.x - this.drag.offx, p0.y - this.drag.offy, PITCH * 2.5);
      if (hh && part) { const np = { ...part, c: hh.c, g: hh.g }; Object.assign(this.drag, { cand: hh, problem: placementProblem(this.circuit, np, part.id), ghost: np }); }
      this.hover = hole; this.drawOverlay(); return;
    }
    if (this.drag?.kind === 'handle') { this.dragHandle(e); return; }
    this.hover = hole; if (this.mode === 'edit') this.drawOverlay();
    if (hole) this.showInfo(hole); else this.info.textContent = 'Hover a hole to see its net and voltage.';
  }
  dragHandle(e) {
    const d = this.drag, w = this.circuit.wires.find((x) => x.id === d.id); if (!w) return; const p = this.pt(e);
    if (d.h === 'via') w.via[d.i] = { x: snap3(p.x), y: snap3(p.y) };
    else if (d.h === 'end') { const hole = this.holeAt(e, true); if (hole) w[d.i === 0 ? 'a' : 'b'] = { c: hole.c, g: hole.g }; }
    this.render(); this.hover = this.holeAt(e, true);
  }
  showInfo(hole) {
    try {
      const sim = this.app.sim, nl = buildNetlist(this.circuit, sim.ui), r = nl.uf.find(nodeOf(hole.c, hole.g)), pins = [];
      for (const p of this.circuit.parts) for (const ph of partPinHoles(p)) if (nl.uf.find(nodeOf(ph.c, ph.g)) === r) pins.push(p.type === 'mcu' ? ph.n : `${p.id}.${ph.n}`);
      const v = sim.res?.base?.volt ? sim.res.base.volt(r) : null, fl = sim.res?.base?.floating ? sim.res.base.floating(r) : false;
      this.info.textContent = `${holeLabel(hole.c, hole.g)}  ·  net: ${pins.length ? pins.join(', ') : '(nothing plugged in)'}` + (v !== null && sim.res?.powered && !fl ? `  ·  ${v.toFixed(2)} V` : fl && pins.length ? '  ·  floating' : '');
    } catch { this.info.textContent = holeLabel(hole.c, hole.g); }
  }
  onDown(e) {
    if (e.button !== 0) return;
    if (this.mode === 'interact') return this.interactDown(e);
    const hEl = e.target.closest?.('[data-h]');
    if (hEl) {                                              // wire handle
      const w = this.circuit.wires.find((x) => x.id === this.sel?.id); if (!w) return; this.snapshot(); const kind = hEl.getAttribute('data-h'), i = +hEl.getAttribute('data-i');
      if (kind === 'mid') { const pts = this.wirePts(w), a = pts[i], b = pts[i + 1]; w.via = w.via || []; w.via.splice(i, 0, { x: snap3((a.x + b.x) / 2), y: snap3((a.y + b.y) / 2) }); this.drag = { kind: 'handle', id: w.id, h: 'via', i }; }
      else this.drag = { kind: 'handle', id: w.id, h: kind, i };
      this.render(); e.preventDefault(); return;
    }
    const hole = this.holeAt(e, !!this.placing);
    if (this.tool === 'wire') {
      if (!hole) return;
      if (!this.wireStart) this.wireStart = hole;
      else if (hole.c === this.wireStart.c && hole.g === this.wireStart.g) this.wireStart = null;
      else { this.snapshot(); const w = { id: this.nextId('w'), a: this.wireStart, b: hole, color: this.wireColor, via: [] }; this.circuit.wires.push(w); this.cancelTool(); this.sel = { kind: 'wire', id: w.id }; this.render(); this.renderProps(); this.app.circuitChanged(); return; }
      return this.drawOverlay();
    }
    if (this.placing) {
      if (!hole) return; const bad = placementProblem(this.circuit, { type: this.placing.type, c: hole.c, g: hole.g, rot: this.placing.rot, props: this.placing.props }); if (bad) return this.app.toast(bad, 'warn');
      const p = this.addPart(this.placing.type, hole.c, hole.g, this.placing.rot, this.placing.props);
      if (PARTS[p.type].unique) { this.cancelTool(); this.sel = { kind: 'part', id: p.id }; this.render(); this.renderProps(); }
      return;
    }
    const pid = this.partIdAt(e), wid = this.wireIdAt(e);
    if (wid) this.sel = { kind: 'wire', id: wid };
    else if (pid) { this.sel = { kind: 'part', id: pid }; const part = this.circuit.parts.find((p) => p.id === pid), p0 = this.pt(e), a = holeXY(part.c, part.g); this.drag = { kind: 'part', id: pid, offx: p0.x - a.x, offy: p0.y - a.y }; }
    else this.sel = null;
    this.render(); this.renderProps();
  }
  onDbl(e) { const hEl = e.target.closest?.('[data-h="via"]'); if (!hEl || this.sel?.kind !== 'wire') return; const w = this.circuit.wires.find((x) => x.id === this.sel.id); if (w?.via) { this.snapshot(); w.via.splice(+hEl.getAttribute('data-i'), 1); this.render(); this.renderProps(); this.app.circuitChanged(); } }
  onUp() {
    if (this.drag) {
      const d = this.drag; this.drag = null;
      if (d.kind === 'part') { const part = this.circuit.parts.find((p) => p.id === d.id); if (part && d.ghost && (d.cand.c !== part.c || d.cand.g !== part.g)) { if (d.problem) this.app.toast('Cannot move: ' + d.problem, 'warn'); else { this.snapshot(); part.c = d.cand.c; part.g = d.cand.g; this.app.circuitChanged(); } } }
      else this.app.circuitChanged();
      this.render(); this.renderProps();
    }
    if (this.pressedBtn) { this.app.sim.press(this.pressedBtn, false); this.pressedBtn = null; }
    if (this.encDrag) { const d = this.encDrag; this.encDrag = null; if (!d.moved) { this.app.sim.press(d.id, true); setTimeout(() => this.app.sim.press(d.id, false), 180); } }
    if (this.trimDrag) { this.trimDrag = null; this.app.circuitChanged(); }
  }
  interactDown(e) {
    const sim = this.app.sim, act = e.target.closest?.('[data-act="enc"]');
    if (act) { sim.stepEncoder(act.getAttribute('data-id'), +act.getAttribute('data-dir')); return; }
    const pid = this.partIdAt(e); if (!pid) return; const part = this.circuit.parts.find((p) => p.id === pid); if (!part) return;
    if (part.type === 'btn') { if (e.shiftKey) { part.props.pressedLatched = !part.props.pressedLatched; sim.runEval(); this.app.circuitChanged(); } else { this.pressedBtn = pid; sim.press(pid, true); } }
    else if (part.type === 'enc') { e.preventDefault(); this.encDrag = { id: pid, x0: e.clientX, acc: 0, moved: false }; }
    else if (part.type === 'trim') { e.preventDefault(); this.trimDrag = { id: pid, y0: e.clientY, pos0: part.props.pos ?? 0.5 }; }
    else if (part.type === 'sw') { part.props.closed = !part.props.closed; this.render(); sim.runEval(); this.app.circuitChanged(); }
  }
  onWheel(e) {
    if (this.mode !== 'interact') return; const pid = this.partIdAt(e); if (!pid) return; const part = this.circuit.parts.find((p) => p.id === pid);
    if (part?.type === 'enc') { e.preventDefault(); this.app.sim.stepEncoder(pid, e.deltaY < 0 ? 1 : -1); }
    else if (part?.type === 'trim') { e.preventDefault(); part.props.pos = Math.min(1, Math.max(0, (part.props.pos ?? 0.5) + (e.deltaY < 0 ? 0.04 : -0.04))); this.render(); this.app.sim.runEval(); this.app.circuitChanged(); }
  }
}
