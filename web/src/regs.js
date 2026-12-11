// Register inspector with bit names (generated from avr-libc's iom1284p.h) + CPU state.
import REGS from './regs1284p.json';
import { h, hex } from './util.js';

const PRESC = ['stopped', 'clk/1', 'clk/8', 'clk/64', 'clk/256', 'clk/1024', 'ext. T falling', 'ext. T rising'];
const PRESC2 = ['stopped', 'clk/1', 'clk/8', 'clk/32', 'clk/64', 'clk/128', 'clk/256', 'clk/1024'];
const WGM16 = ['Normal', 'PWM phase correct 8-bit', 'PWM phase correct 9-bit', 'PWM phase correct 10-bit', 'CTC (TOP=OCR1A)', 'Fast PWM 8-bit', 'Fast PWM 9-bit', 'Fast PWM 10-bit', 'PWM phase+freq correct (ICR1)', 'PWM phase+freq correct (OCR1A)', 'PWM phase correct (ICR1)', 'PWM phase correct (OCR1A)', 'CTC (TOP=ICR1)', '(reserved)', 'Fast PWM (TOP=ICR1)', 'Fast PWM (TOP=OCR1A)'];
const WGM8 = ['Normal', 'PWM phase correct (TOP=0xFF)', 'CTC (TOP=OCR0A)', 'Fast PWM (TOP=0xFF)', '(reserved)', 'PWM phase correct (TOP=OCR0A)', '(reserved)', 'Fast PWM (TOP=OCR0A)'];
const ISC = ['low level', 'any edge', 'falling edge', 'rising edge'];
const COM = ['normal port', 'toggle on match', 'clear on match', 'set on match'];

function decode(name, v, io) {
  const g = (a) => io(a);
  if (/^TCCR(0|1|3)B$/.test(name)) { const t = name[4]; const cs = v & 7; let s = 'prescaler: ' + PRESC[cs]; if (t === '1' || t === '3') { const wg = ((v >> 3) & 3) << 2 | (g(t === '1' ? 0x80 : 0x90) & 3); s += ' · mode ' + wg + ': ' + WGM16[wg]; } else { const wg = ((v >> 3) & 1) << 2 | (g(0x44) & 3); s += ' · mode ' + wg + ': ' + WGM8[wg]; } return s; }
  if (name === 'TCCR2B') return 'prescaler: ' + PRESC2[v & 7];
  if (/^TCCR(1|3)A$/.test(name)) return `COMnA: ${COM[v >> 6]} · COMnB: ${COM[(v >> 4) & 3]}`;
  if (name === 'TCCR0A') return `COM0A: ${COM[v >> 6]} · COM0B: ${COM[(v >> 4) & 3]}`;
  if (name === 'EICRA') return [0, 2, 4].map((s, i) => `INT${i}: ${ISC[(v >> s) & 3]}`).join(' · ');
  if (name === 'SREG') return v & 0x80 ? 'interrupts enabled' : 'interrupts disabled';
  if (/^DDR[A-D]$/.test(name)) return 'bit=1 → output';
  return '';
}

export class Registers {
  constructor(root, app) {
    this.root = root; this.app = app; this.prev = null; this.filter = ''; this.group = 'common'; this.hideZero = false;
    this.search = h('input', { type: 'text', placeholder: 'filter, e.g. TCCR1, INT, PORT', oninput: () => { this.filter = this.search.value.trim().toUpperCase(); this.draw(); } });
    this.groupSel = h('select', { onchange: () => { this.group = this.groupSel.value; this.draw(); } },
      [['common', 'Common (ports, interrupts, timers)'], ['ports', 'I/O ports'], ['timers', 'Timers'], ['int', 'Interrupts'], ['all', 'All registers']].map(([v, l]) => h('option', { value: v, text: l })));
    this.zero = h('label', { class: 'chk' }, h('input', { type: 'checkbox', onchange: (e) => { this.hideZero = e.target.checked; this.draw(); } }), ' hide zero');
    this.cpu = h('div'); this.list = h('div');
    root.append(h('div', { class: 'rtool' }, this.groupSel, this.search, this.zero), this.cpu, this.list);
    app.sim.on('regs', () => { if (!root.hidden) this.draw(); });
  }
  inGroup(r) {
    const n = r.name;
    switch (this.group) {
      case 'ports': return /^(PIN|DDR|PORT)[A-D]$/.test(n) || n === 'MCUCR';
      case 'timers': return /^(TCCR|TCNT|OCR|ICR|TIMSK|TIFR|GTCCR)[0-3]/.test(n);
      case 'int': return /^(EIMSK|EIFR|EICRA|PCICR|PCIFR|PCMSK|TIMSK|SREG)/.test(n);
      case 'common': return /^(PIN|DDR|PORT)[A-D]$|^(EIMSK|EIFR|EICRA|SREG|SP|MCUCR|TIMSK\d|TCCR[0-3][AB]|TCNT\d|OCR\dA|OCR\dB|ICR1)$/.test(n);
      default: return true;
    }
  }
  draw() {
    const m = this.app.sim.regs; if (!m) { this.list.textContent = 'Run a program to see registers.'; return; }
    const io = new Uint8Array(0x200);
    for (let i = 0; i < m.io.length / 2; i++) io[0x20 + i] = parseInt(m.io.substr(i * 2, 2), 16);
    const gpr = []; for (let i = 0; i < 32; i++) gpr.push(parseInt(m.gpr.substr(i * 2, 2), 16));
    const rd = (a) => io[a];
    // CPU
    const sreg = io[0x5f], sp = io[0x5d] | (io[0x5e] << 8);
    this.cpu.replaceChildren(h('div', { class: 'sec', text: 'CPU' }),
      h('div', {}, h('span', { class: 'val', text: `PC = 0x${hex(m.pc, 4)}` }), h('span', { class: 'val', text: `SP = 0x${hex(sp, 4)}` }), h('span', { class: 'val', text: `cycles = ${m.cyc}` }), h('span', { class: 'note', text: `${(m.cyc / this.app.sim.freq * 1000).toFixed(3)} ms` })),
      h('div', { class: 'bits', style: 'margin:6px 0' }, ...['C', 'Z', 'N', 'V', 'S', 'H', 'T', 'I'].map((n, i) => ({ n, i })).reverse().map(({ n, i }) => h('div', { class: 'bit' + ((sreg >> i) & 1 ? ' one' : ''), title: ['carry', 'zero', 'negative', 'two’s complement overflow', 'sign', 'half carry', 'bit copy', 'global interrupt enable'][i] }, h('b', { text: (sreg >> i) & 1 }), n))),
      h('div', { class: 'gpr' }, ...gpr.map((v, i) => h('div', {}, h('span', { text: 'R' + i + ' ' }), hex(v)))));
    const rows = [];
    const changedAny = [];
    for (const r of REGS) {
      if (!this.inGroup(r)) continue;
      if (this.filter && !(r.name.includes(this.filter) || r.bits.some((b) => b.name.includes(this.filter)))) continue;
      let v = io[r.addr]; if (r.size === 2) v |= io[r.addr + 1] << 8;
      if (this.hideZero && v === 0) continue;
      const prev = this.prev ? (this.prev[r.addr] | (r.size === 2 ? this.prev[r.addr + 1] << 8 : 0)) : v;
      const bits = r.size === 1 ? [7, 6, 5, 4, 3, 2, 1, 0].map((b) => { const bn = r.bits.filter((x) => x.bit === b).map((x) => x.name).join('/'); return h('div', { class: 'bit' + ((v >> b) & 1 ? ' one' : ''), title: `bit ${b}` }, h('b', { text: (v >> b) & 1 }), bn || '·'); }) : [];
      const note = r.size === 1 ? decode(r.name, v, rd) : '';
      rows.push(h('div', { class: 'reg' + (prev !== v ? ' chg' : '') },
        h('div', { class: 'rn', text: r.name }), h('div', { class: 'ra', text: '0x' + hex(r.addr) }),
        h('div', {}, h('span', { class: 'val', text: r.size === 1 ? `0x${hex(v)} = ${v.toString(2).padStart(8, '0')}b = ${v}` : `0x${hex(v, 4)} = ${v}` }), note ? h('span', { class: 'note', text: note }) : null, h('div', { class: 'bits' }, ...bits))));
    }
    this.list.replaceChildren(h('div', { class: 'sec', text: 'Registers' }), ...rows);
    this.prev = io;
  }
}
