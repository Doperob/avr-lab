// Virtual breadboard geometry + connectivity, modelled on the course's board:
// 60 columns, four rail pairs (R0..R3) and three component areas (S0..S2, rows A-J,
// A-E and F-J separated by the centre gap):   R0 S0 R1 S1 R2 S2 R3
export const COLS = 60;
export const PITCH = 12;

// global row index g -> info
export const ROWS = [];
for (let r = 0; r < 4; r++) {
  ROWS.push({ kind: 'rail', pair: r, pol: '-' }, { kind: 'rail', pair: r, pol: '+' });   // blue (-) row on top, red (+) row below (script figure)
  if (r < 3) for (let i = 0; i < 10; i++) ROWS.push({ kind: 'area', area: r, row: i, label: 'ABCDEFGHIJ'[i] });
}
export const NROWS = ROWS.length; // 38
// named rows: railRow(1,'+') = plus rail of the 2nd rail pair; areaRow(1,'E') = row E of the 2nd component area
export const railRow = (pair, pol) => pair * 12 + (pol === '+' ? 1 : 0);
export const areaRow = (area, letter) => 2 + area * 12 + 'ABCDEFGHIJ'.indexOf(letter);

// pixel layout
export const X0 = 34, Y0 = 18;
const GAP_CENTER = 10, GAP_BLOCK = 8;
const Y = [];
{
  let y = Y0;
  for (let g = 0; g < NROWS; g++) {
    if (g > 0) {
      y += PITCH;
      const prev = ROWS[g - 1], cur = ROWS[g];
      if (prev.kind === 'area' && prev.row === 4) y += GAP_CENTER;
      else if (prev.kind !== cur.kind || (prev.kind === 'rail' && prev.pair !== cur.pair)) y += GAP_BLOCK;
    }
    Y.push(y);
  }
}
export const BOARD_H = Y[NROWS - 1] + 24;       // the board itself
export const HEIGHT = BOARD_H + 150;            // viewBox: room below the board for overhanging modules (LCD)
export const WIDTH = X0 * 2 + (COLS - 1) * PITCH + 4;

export const holeX = (c) => X0 + (c - 1) * PITCH;
export const holeY = (g) => Y[g];
export const holeXY = (c, g) => ({ x: holeX(c), y: Y[g] });
export const validHole = (c, g) => Number.isInteger(c) && Number.isInteger(g) && c >= 1 && c <= COLS && g >= 0 && g < NROWS;

export function nearestHole(x, y, maxDist = PITCH * 0.9) {
  const c = Math.round((x - X0) / PITCH) + 1;
  let best = null, bd = Infinity;
  for (let g = 0; g < NROWS; g++) {
    const d = Math.abs(Y[g] - y);
    if (d < bd) { bd = d; best = g; }
  }
  if (best === null || bd > maxDist || c < 1 || c > COLS || Math.abs(holeX(c) - x) > maxDist) return null;
  return { c, g: best };
}

// electrical node of a hole: whole rail row, or one half-column of an area
export function nodeOf(c, g) {
  const r = ROWS[g];
  if (r.kind === 'rail') return `R${g}`;
  return `S${r.area}:${c}:${r.row < 5 ? 't' : 'b'}`;
}
export const holeLabel = (c, g) => {
  const r = ROWS[g];
  return r.kind === 'rail' ? `rail ${r.pair}${r.pol} col ${c}` : `${r.label}${c} (area ${r.area + 1})`;
};
export const holeKey = (c, g) => `${c},${g}`;

export class UnionFind {
  constructor() { this.p = new Map(); }
  find(a) { if (!this.p.has(a)) this.p.set(a, a); let r = a; while (this.p.get(r) !== r) r = this.p.get(r); while (this.p.get(a) !== r) { const n = this.p.get(a); this.p.set(a, r); a = n; } return r; }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(ra, rb); }
}
