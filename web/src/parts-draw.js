// SVG drawings of the breadboard parts. Positions come from the part's pin holes, so everything stays aligned to the grid.
import { holeX, holeY, holeXY, PITCH, areaRow, railRow } from './model/board.js';
import { PARTS, LED_COLORS, partPinHoles, fmtOhm } from './model/parts.js';

const NS = 'http://www.w3.org/2000/svg';
export const s = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v != null) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};
const BAND = ['#111', '#7b4a1e', '#d32', '#f80', '#ee2', '#2a4', '#24d', '#a3d', '#888', '#fff'];
function bands(ohm) {
  if (!(ohm >= 1)) return ['#111', '#111', '#111'];
  let e = Math.floor(Math.log10(ohm)) - 1, m = Math.round(ohm / Math.pow(10, e)); if (m >= 100) { m = Math.round(m / 10); e++; }
  return [BAND[Math.floor(m / 10)] || '#111', BAND[m % 10] || '#111', e >= 0 && e <= 9 ? BAND[e] : '#c9a227'];
}
// where the programmer ribbon cable leaves the adapter (left of the board) - shared by adapter and header drawings
export const ribbonStart = () => ({ x: holeX(1) - 34, y: (holeY(areaRow(0, 'E')) + holeY(areaRow(0, 'G'))) / 2 });

export function drawPart(part, o = {}) {
  const def = PARTS[part.type], props = { ...def.props, ...(part.props || {}) };
  const P = partPinHoles(part).map((p) => ({ ...p, ...holeXY(p.c, p.g) }));
  const g = s('g', { 'data-part': part.id, class: 'part' + (o.sel ? ' sel' : '') + (o.ghost ? ' ghost ' + o.ghost : '') });
  const live = o.live || {};
  const pin = (n) => P.find((p) => p.n === n);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const ang = (a, b) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const txt = (x, y, t, size = 6, fill = '#222', extra = {}) => s('text', { x, y, 'font-size': size, fill, 'text-anchor': 'middle', ...extra }, t);
  const legs = (...pairs) => { for (const [p, q] of pairs) g.append(s('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, stroke: '#9a9a9a', 'stroke-width': 1.6, 'stroke-linecap': 'round' })); };
  const rotG = (a, b, ...kids) => { const m = mid(a, b); return s('g', { transform: `translate(${m.x} ${m.y}) rotate(${ang(a, b)})` }, ...kids); };
  switch (part.type) {
    case 'res': {
      const [a, b] = P, L = Math.hypot(b.x - a.x, b.y - a.y), bw = Math.min(30, Math.max(15, L - 7)), bd = bands(props.ohm);
      legs([a, b]);
      g.append(rotG(a, b, s('rect', { x: -bw / 2, y: -4.5, width: bw, height: 9, rx: 3.5, fill: '#d9bf8c', stroke: '#8a7040', 'stroke-width': 0.6 }),
        ...bd.map((c, i) => s('rect', { x: -bw / 2 + 4.5 + i * 4.8, y: -4.5, width: 2.6, height: 9, fill: c })), s('rect', { x: bw / 2 - 5.5, y: -4.5, width: 2.6, height: 9, fill: '#c9a227' })));
      break;
    }
    case 'cap': {
      const [a, b] = P, m = mid(a, b), pf = /p$/i.test(props.val); legs([a, m], [m, b]);
      if (pf) g.append(s('ellipse', { cx: m.x, cy: m.y, rx: 4.6, ry: 6.5, fill: '#e8a53a', stroke: '#8a5a10', 'stroke-width': 0.6, transform: `rotate(${Math.abs(a.x - b.x) < 2 ? 0 : 90} ${m.x} ${m.y})` }), txt(m.x, m.y + 1.6, props.val, 4.4));
      else g.append(s('rect', { x: m.x - 9, y: m.y - 5.5, width: 18, height: 11, rx: 5, fill: '#d6a52b', stroke: '#8a6a10', 'stroke-width': 0.6 }), txt(m.x, m.y + 2, { '100n': '104', '10n': '103', '1u': '105', '1n': '102' }[props.val] || props.val, 6, '#7a4a10', { 'font-weight': 'bold' }));
      break;
    }
    case 'xtal': {
      const [a, b] = P, m = mid(a, b); legs([a, m], [m, b]);
      g.append(s('rect', { x: m.x - 33, y: m.y - 6, width: 66, height: 12, rx: 6, fill: '#cdd1d6', stroke: '#8a8f96', 'stroke-width': 0.8 }), txt(m.x, m.y + 2.3, props.mhz + ' MHz', 6, '#6b7078'));
      break;
    }
    case 'led': {
      const [a, k] = P, m = mid(a, k), col = LED_COLORS[props.color || 'red'].rgb; legs([a, m], [k, m]);
      g.append(s('circle', { 'data-led': part.id, cx: m.x, cy: m.y, r: 17, fill: col, opacity: 0, filter: 'url(#blur)' }),
        s('circle', { cx: m.x, cy: m.y, r: 7.5, fill: col, 'fill-opacity': 0.55, stroke: col, 'stroke-width': 1 }), s('circle', { 'data-core': part.id, cx: m.x, cy: m.y, r: 4.3, fill: '#fff', opacity: 0 }),
        txt(a.x, a.y - 9, '+', 7, '#333', { 'font-weight': 'bold' }));
      break;
    }
    case 'btn': {
      const [l0, r0, l1] = [pin('L0'), pin('R0'), pin('L1')], cx = (l0.x + r0.x) / 2, cy = (l0.y + l1.y) / 2;
      g.append(s('rect', { x: l0.x - 6, y: l0.y - 6, width: r0.x - l0.x + 12, height: l1.y - l0.y + 12, rx: 3, fill: '#c9cacd', stroke: '#777' }), ...P.map((p) => s('circle', { cx: p.x, cy: p.y, r: 2.6, fill: '#222' })),
        s('circle', { 'data-btn': part.id, class: 'btnface', cx, cy, r: 8.5, fill: '#1c1c1f', stroke: '#000' }));
      break;
    }
    case 'sw': {
      const [a, b] = P, m = mid(a, b); legs([a, b]);
      g.append(s('rect', { x: m.x - 11, y: m.y - 6, width: 22, height: 12, rx: 2, fill: '#444' }), s('rect', { 'data-sw': part.id, x: props.closed ? m.x : m.x - 10, y: m.y - 4.5, width: 10, height: 9, fill: '#eee' }));
      break;
    }
    case 'enc': {                                   // body 3 columns wide, knob in the middle, push-switch pins below
      const [B, C, A, S1, S2] = [pin('B'), pin('C'), pin('A'), pin('SW1'), pin('SW2')], cx = C.x, cy = (B.y + S1.y) / 2 + 1;
      g.append(s('rect', { x: B.x - 12, y: B.y - 3, width: A.x - B.x + 24, height: S1.y - B.y + 8, rx: 5, fill: '#c5c7cb', stroke: '#6c6f75' }),
        ...[[-8, 2], [A.x - B.x + 8, 2], [-8, S1.y - B.y - 2], [A.x - B.x + 8, S1.y - B.y - 2]].map(([dx, dy]) => s('circle', { cx: B.x + dx, cy: B.y + dy, r: 2.6, fill: '#222' })),
        s('circle', { 'data-enc-knob': part.id, cx, cy, r: 19, fill: '#17171a', stroke: '#000' }),
        s('g', { 'data-knob': part.id, transform: `rotate(${live.knobAngle?.[part.id] || 0} ${cx} ${cy})` }, s('line', { x1: cx, y1: cy - 3, x2: cx, y2: cy - 16, stroke: '#e8e8e8', 'stroke-width': 2.6, 'stroke-linecap': 'round' })));
      for (const [p, n] of [[B, 'B'], [C, 'C'], [A, 'A']]) g.append(txt(p.x, p.y - 6, n, 6, '#555'));
      for (const p of P) g.append(s('circle', { cx: p.x, cy: p.y, r: 2.4, fill: '#8f8f8f' }));
      for (const [dx, dir, ch] of [[-1, -1, '⟲'], [1, 1, '⟳']]) g.append(s('g', { 'data-act': 'enc', 'data-dir': dir, 'data-id': part.id, class: 'arrow' }, s('circle', { cx: cx + dx * 27, cy: cy + 31, r: 7.5, fill: '#2d6bd6', stroke: '#124' }), txt(cx + dx * 27, cy + 34.5, ch, 11, '#fff')));
      live.encCenter ||= {}; live.encCenter[part.id] = { cx, cy };
      break;
    }
    case 'trim': {
      const w = pin('w'), a = pin('a'), b = pin('b'), cx = w.x, cy = (w.y + a.y) / 2 + 1, pos = props.pos ?? 0.5, th = (pos * 270 - 225) * Math.PI / 180;
      g.append(s('rect', { x: a.x - 7, y: w.y - 3, width: b.x - a.x + 14, height: a.y - w.y + 9, rx: 3, fill: '#1c3f8f', stroke: '#0b1d4a' }),
        s('circle', { 'data-trim': part.id, cx, cy, r: 17, fill: '#16161a', stroke: '#000' }), s('circle', { cx, cy, r: 9, fill: '#d5d5d8' }), s('line', { x1: cx - 7 * Math.cos(th), y1: cy - 7 * Math.sin(th), x2: cx + 7 * Math.cos(th), y2: cy + 7 * Math.sin(th), stroke: '#333', 'stroke-width': 2.4 }));
      for (const p of P) g.append(s('circle', { cx: p.x, cy: p.y, r: 2.4, fill: '#8f8f8f' }));
      g.append(txt(cx, cy + 27, `${fmtOhm(props.ohm)} ${Math.round(pos * 100)}%`, 6, '#444'));
      break;
    }
    case 'psu': {                                    // the green power/programming adapter of the script (page 10, part 1)
      const x0 = holeX(1) + 18, x1 = holeX(13) + 6, y0 = holeY(railRow(0, '-')) - 11, y1 = holeY(railRow(1, '+')) + 11, w = x1 - x0, h = y1 - y0, nx = x1 - 10;
      const rs = ribbonStart();
      g.append(s('path', { d: `M${x0} ${y0} H${x1 - 2} L${nx + 8} ${y0 + 8} V${y0 + 36} L${nx - 6} ${y0 + 50} V${y1 - 52} L${nx + 8} ${y1 - 38} V${y1 - 8} L${x1 - 4} ${y1} H${x0} Z`, fill: '#0b8a0b', stroke: '#000', 'stroke-width': 2 }),
        s('rect', { x: x0 + 9, y: y0 + 28, width: 52, height: 52, rx: 2, fill: '#c9c9c9', stroke: '#777' }), txt(x0 + 35, y0 + 58, 'USB', 10, '#555', { 'font-weight': 'bold' }),
        s('rect', { x: x0 + 9, y: y1 - 56, width: 56, height: 44, rx: 5, fill: '#5a5a5d', stroke: '#222' }),
        s('circle', { cx: x0 + 52, cy: y0 + 124, r: 20, fill: '#fff', stroke: '#000', 'stroke-width': 5 }), s('circle', { cx: x0 + 17, cy: y0 + 124, r: 5, fill: '#7cfc00', stroke: '#050' }),
        s('rect', { x: x1 - 62, y: y0 + 64, width: 30, height: 128, fill: '#ffff00', stroke: '#000' }), s('rect', { x: x1 - 55, y: y0 + 74, width: 16, height: 108, fill: '#f4f4f4', stroke: '#444' }),
        s('rect', { x: x1 - 71, y: y0 + 14, width: 12, height: 60, rx: 6, fill: '#ffff00' }), s('rect', { x: x1 - 56, y: y1 - 76, width: 24, height: 58, rx: 12, fill: '#ffff00' }),
        s('circle', { cx: x1 - 14, cy: y1 - 20, r: 6, fill: '#7cfc00', stroke: '#050' }), s('rect', { x: x0 + 78, y: y0 + 146, width: 22, height: 44, fill: '#111' }),
        txt(x0 + 78, y1 - 4, 'USB 5 V · fuse · JTAG adapter', 7, '#d8ffd8', { 'text-anchor': 'middle' }));
      for (const p of P) g.append(s('circle', { cx: p.x + 36, cy: p.y, r: 3.2, fill: '#bbb', stroke: '#444' }));        // the four supply pins (PH1-PH4)
      g.append(s('rect', { x: rs.x - 14, y: rs.y - 38, width: 22, height: 76, rx: 2, fill: '#1a1a1a' }), txt(rs.x - 3, rs.y - 44, '1', 8, '#888'), txt(rs.x - 3, rs.y + 52, '10', 8, '#888'),
        txt(rs.x - 2, rs.y - 56, 'JTAG ribbon → PC / programmer', 7, '#9aa0a8', { 'text-anchor': 'start' }));
      for (let i = 0; i < 10; i++) g.append(s('line', { x1: rs.x + 8, y1: rs.y - 34 + i * 7.6, x2: x0 + 8, y2: rs.y - 34 + i * 7.6, stroke: '#c9c9c9', 'stroke-width': 4 }));
      g.setAttribute('class', g.getAttribute('class') + ' top');
      break;
    }
    case 'mcu': case 'l293d': {
      const xs = P.map((p) => p.x), ys = [...new Set(P.map((p) => p.y))].sort((a, b) => a - b), x0 = Math.min(...xs) - 7, x1 = Math.max(...xs) + 7, y0 = ys[0] - 5, y1 = ys[ys.length - 1] + 5;
      g.append(s('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 2, fill: '#fcfcfc', stroke: '#000', 'stroke-width': 2.5 }), s('path', { d: `M${x0} ${(y0 + y1) / 2 - 5} a5 5 0 0 1 0 10`, fill: '#fff', stroke: '#000', 'stroke-width': 2 }));
      const nm = (n) => n.replace(/^GND\d*$/, 'GND').replace('AVCC', 'AVC').replace('AREF', 'ARF').replace('RESET', 'RST').replace(/^nc.*/, '');
      for (const p of P) {
        const top = p.y === ys[0], tx = p.x + 2;
        g.append(s('rect', { x: p.x - 2.6, y: top ? y0 - 3 : y1 - 1, width: 5.2, height: 4, fill: '#999' }),
          s('text', { x: tx, y: top ? y0 + 4 : y1 - 4, 'font-size': 7.6, fill: '#000', 'font-family': 'Helvetica, Arial, sans-serif', transform: `rotate(${top ? 90 : -90} ${tx} ${top ? y0 + 4 : y1 - 4})`, 'text-anchor': 'start' }, nm(p.n)));
      }
      break;
    }
    case 'hdr': {                                    // male pin header on row G + the grey programmer ribbon + the RST wire ring
      const pins = P.filter((p) => p.n !== 'RST'), rst = pin('RST'), rs = ribbonStart();
      g.append(s('rect', { x: pins[0].x - 9, y: pins[0].y - 8, width: pins[pins.length - 1].x - pins[0].x + 18, height: 16, rx: 3, fill: '#111' }));
      pins.forEach((p, i) => { const y = rs.y - 28 + i * 9; g.append(s('path', { d: `M${rs.x + 8} ${y} H${holeX(14)} C${holeX(20)} ${y} ${p.x - 30} ${p.y + 12 - i * 2} ${p.x} ${p.y}`, fill: 'none', stroke: '#c4c4c4', 'stroke-width': 4.5, 'stroke-linecap': 'round' }), s('circle', { cx: p.x, cy: p.y, r: 5.2, fill: '#c4c4c4', stroke: '#777' })); });
      g.append(s('path', { d: `M${holeX(14)} ${rs.y + 33} C${holeX(22)} ${rs.y + 33} ${rst.x - 4} ${rst.y - 80} ${rst.x} ${rst.y}`, fill: 'none', stroke: '#c4c4c4', 'stroke-width': 4.5 }), s('circle', { cx: rst.x, cy: rst.y, r: 6, fill: 'none', stroke: '#111', 'stroke-width': 3 }));
      for (const [p, n] of pins.map((p) => [p, p.n]).filter(([p]) => p)) g.append(txt(p.x, p.y + 15, n, 4.6, '#789'));
      break;
    }
    case 'lcd': {                                     // module: pins on top, display window with the live picture
      const p0 = P[0], x0 = p0.x - 3.6 * PITCH, w = 31.5 * PITCH, y0 = p0.y - 9, h = 14.4 * PITCH;
      g.append(s('rect', { x: x0, y: y0, width: w, height: h, rx: 3, fill: '#0f8a2f', stroke: '#064', 'stroke-width': 1.5 }),
        s('rect', { x: x0 + 3.3 * PITCH, y: y0 + 2.2 * PITCH, width: w - 6.6 * PITCH, height: h - 4.2 * PITCH, rx: 2, fill: '#0a0a0a', stroke: '#222' }),
        ...[[x0 + 1.4 * PITCH, y0 + 1.3 * PITCH], [x0 + 1.4 * PITCH, y0 + h - 1.3 * PITCH], [x0 + w - 1.4 * PITCH, y0 + 1.3 * PITCH], [x0 + w - 1.4 * PITCH, y0 + h - 1.3 * PITCH]].map(([cx, cy]) => s('circle', { cx, cy, r: 7, fill: '#e8c200', stroke: '#444' })));
      const wx = x0 + 4.4 * PITCH, wy = y0 + 3.3 * PITCH, ww = w - 8.8 * PITCH, wh = h - 6.4 * PITCH;
      g.append(s('image', { 'data-lcd-image': '1', x: wx, y: wy, width: ww, height: wh, preserveAspectRatio: 'none', href: live.lcdUrl || '' }));
      P.forEach((p) => { if (!/^nc/.test(p.n)) g.append(s('text', { x: p.x, y: y0 + 22, 'font-size': 5.2, fill: '#bfe', transform: `rotate(-90 ${p.x} ${y0 + 22})`, 'text-anchor': 'start' }, p.n.replace('GND16', 'GND'))); g.append(s('circle', { cx: p.x, cy: p.y, r: 3, fill: '#e0c070', stroke: '#6a5200' })); });
      live.lcdBox = { x: wx, y: wy, w: ww, h: wh };
      break;
    }
    case 'servo': {                                   // 3-pin plug + cable + servo body whose horn follows the measured pulse width
      const [gnd, vp, sig] = P, bx = holeX(34), by = gnd.y - 66, cx = bx + 150, cy = by + 28;
      g.append(s('rect', { x: gnd.x - 8, y: gnd.y - 8, width: sig.x - gnd.x + 16, height: 16, rx: 3, fill: '#111' }));
      [[gnd, '#8b5a2b', 0], [vp, '#e5372f', 5], [sig, '#f08a1c', 10]].forEach(([p, col, o2]) => g.append(s('path', { d: `M${p.x} ${p.y} C${p.x + 8} ${p.y - 40} ${bx - 30} ${by + 20 + o2} ${bx} ${by + 20 + o2}`, fill: 'none', stroke: col, 'stroke-width': 4, 'stroke-linecap': 'round' }), s('circle', { cx: p.x, cy: p.y, r: 4, fill: col })));
      g.append(s('g', { class: 'deco' }, s('rect', { x: bx, y: by, width: 120, height: 56, rx: 4, fill: '#1a3fa8', stroke: '#0a1e60', 'stroke-width': 1.5 }), s('rect', { x: bx - 16, y: by + 20, width: 152, height: 16, rx: 3, fill: '#1a3fa8', stroke: '#0a1e60' }),
        s('circle', { cx: bx - 8, cy: by + 28, r: 3, fill: '#111' }), s('circle', { cx: bx + 128, cy: by + 28, r: 3, fill: '#111' }),
        s('circle', { cx, cy, r: 20, fill: '#2a56d6', stroke: '#0a1e60' }),
        s('g', { 'data-servo-horn': part.id, transform: `rotate(${live.servoAngle ?? 90} ${cx} ${cy})` }, s('circle', { cx, cy, r: 9, fill: '#f2f2f2', stroke: '#777' }), s('rect', { x: cx - 3.5, y: cy - 4, width: 7, height: 42 + 4 - 4, rx: 3, fill: '#f2f2f2', stroke: '#777', transform: `rotate(90 ${cx} ${cy})` }), s('circle', { cx: cx + 36, cy, r: 3, fill: '#999' })),
        txt(bx + 52, by + 12, 'SERVO', 8, '#cfe0ff', { 'font-weight': 'bold' })));
      live.servoCenter ||= {}; live.servoCenter[part.id] = { cx, cy };
      break;
    }
    case 'motor': {                                   // can + shaft + slotted disc (for the light barrier) that really turns
      const [a, b] = P, m = mid(a, b), r = 17, dx = m.x + 56, dy = m.y - 20;
      legs([a, m], [m, b]);
      g.append(s('g', { class: 'deco' }, s('rect', { x: m.x - 26, y: m.y - 38, width: 52, height: 34, rx: 6, fill: '#aeb3ba', stroke: '#555' }), txt(m.x, m.y - 15, 'M', 14, '#222', { 'font-weight': 'bold' }),
        s('rect', { x: m.x + 26, y: dy - 2, width: 28, height: 4, fill: '#888' }),
        s('g', { 'data-motor-disc': part.id }, s('g', { 'data-motor-rot': part.id, transform: `rotate(0 ${dx} ${dy})` }, s('circle', { cx: dx, cy: dy, r, fill: '#2b2e33', stroke: '#111' }), ...Array.from({ length: 12 }, (_, i) => s('rect', { x: dx - 1.8, y: dy - r + 2, width: 3.6, height: 6, fill: '#e8e8e8', transform: `rotate(${i * 30} ${dx} ${dy})` })), s('circle', { cx: dx, cy: dy, r: 3, fill: '#999' })))));
      live.motorCenter ||= {}; live.motorCenter[part.id] = { cx: dx, cy: dy };
      break;
    }
    case 'lbar': {
      const [v, gn, out] = P; g.append(s('path', { d: `M${v.x - 7} ${v.y + 5} v-26 h8 v12 h26 v-12 h8 v26 z`, fill: '#2a2d33', stroke: '#000' }), txt(gn.x, v.y - 26, 'light barrier', 6, '#555'));
      [[v, '#d33'], [gn, '#36c'], [out, '#f90']].forEach(([p, col]) => g.append(s('circle', { cx: p.x, cy: p.y, r: 3, fill: col })));
      break;
    }
    default: for (const p of P) g.append(s('circle', { cx: p.x, cy: p.y, r: 3, fill: '#c33' }));
  }
  return g;
}
