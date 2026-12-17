// HD44780 character LCD rendered to a canvas (real A00 font from the Wokwi package, CGRAM, cursor, contrast, backlight).
import { fontA00 } from '@wokwi/elements/dist/esm/lcd1602-font-a00.js';

const COLS = 16, ROWS = 2, CW = 6, CH = 9;                 // 5x8 glyph + 1 px gap
export class LcdScreen {
  constructor(scale = 4) {
    this.scale = scale; this.pad = 2 * scale;
    this.canvas = document.createElement('canvas');
    this.canvas.width = COLS * CW * scale + 2 * this.pad - scale; this.canvas.height = ROWS * CH * scale + 2 * this.pad - scale;
    this.ctx = this.canvas.getContext?.('2d') || null; this.key = ''; this.version = 0;
  }
  get width() { return this.canvas.width; } get height() { return this.canvas.height; }
  // state: { lcd: res.lcd (from the circuit), m: last host LCD message }
  draw(lcd, m, blinkOn) {
    const c = this.ctx; if (!c) return false;
    const powered = !!lcd?.powered, ready = !!lcd?.ready && !!m?.on && !!m?.pw;
    const contrast = lcd ? lcd.contrast : 0, show = powered && ready && m.disp;
    const tooStrong = powered && contrast > 4.95, textA = powered ? Math.min(1, Math.max(0, (contrast - 3.9) / 0.7)) : 0;
    const key = JSON.stringify([powered, !!lcd?.backlight, textA.toFixed(2), tooStrong, show ? m.rows : 0, show ? m.cg : 0, show && m.cur, show && m.blink && blinkOn, m?.addr]);
    if (key === this.key) return false;
    this.key = key; this.version++;
    const s = this.scale, W = this.canvas.width, H = this.canvas.height;
    const bg = !powered ? '#23303f' : lcd.backlight ? '#2a6df0' : '#6d7f8c';
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    // ghost pixels (unlit segments) visible when powered and contrast is up
    const pxOff = powered ? `rgba(0,20,80,${0.16 * textA})` : 'rgba(0,0,0,0.08)', pxOn = powered ? `rgba(255,255,255,${textA})` : 'rgba(0,0,0,0)';
    const font = this.font || (this.font = new Uint8Array(fontA00));
    for (let r = 0; r < ROWS; r++) for (let col = 0; col < COLS; col++) {
      const ch = show ? m.rows[r][col] : 0x20; let glyph;
      if (show && (ch & 0xf7) < 8) glyph = Array.from({ length: 8 }, (_, i) => m.cg[(ch & 7) * 8 + i]);
      else glyph = Array.from({ length: 8 }, (_, i) => font[ch * 8 + i]);
      const x0 = this.pad + col * CW * s, y0 = this.pad + r * CH * s;
      const isCursor = show && m.cur && m.addr >= 0 && ((m.addr >= 0x40 ? 1 : 0) === r) && ((m.addr >= 0x40 ? m.addr - 0x40 : m.addr) === col);
      const blockCur = isCursor && m.blink && blinkOn;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++) {
        let on = (glyph[y] >> (4 - x)) & 1;
        if (tooStrong) on = 1;                                       // contrast far too high: all pixels dark/lit blocks
        if (blockCur) on = 1; if (isCursor && y === 7 && m.cur) on = 1;
        c.fillStyle = on ? (tooStrong ? 'rgba(5,15,60,0.95)' : pxOn) : pxOff; c.fillRect(x0 + x * s, y0 + y * s, s - 0.6, s - 0.6);
      }
    }
    return true;
  }
  dataUrl() { try { return this.canvas.toDataURL('image/png'); } catch { return ''; } }
}
