// Disassembly view (like "make show") + SRAM viewer
import { h, hex } from './util.js';

export class Disasm {
  constructor(root, app) { this.root = root; this.app = app; this.lines = []; this.byAddr = new Map(); this.cur = null; this.box = h('div', { class: 'code' }); root.append(h('div', { class: 'rtool' }, h('span', { class: 'note', text: 'avr-objdump -d -S – click an instruction line to toggle a breakpoint' })), this.box); }
  reset() { this.byAddr.clear(); this.cur = null; this.box.textContent = 'Build or load a program to see the disassembly.'; }
  async load(dir, elf) {
    this.lines = []; this.byAddr.clear();
    try {
      const r = await fetch(`/api/disasm?dir=${encodeURIComponent(dir)}&elf=${encodeURIComponent(elf || 'p.elf')}`); if (!r.ok) { this.box.textContent = 'Build the project to see the disassembly.'; return; }
      const { text } = await r.json(); const rows = text.split('\n').slice(0, 30000), frag = document.createDocumentFragment();
      rows.forEach((t, i) => {
        const m = /^\s*([0-9a-f]+):\t/.exec(t), d = h('div', { class: 'ln' + (m ? ' addr' : '') + (/^[0-9a-f]{8} <.*>:$/.test(t) ? ' fn' : '') + (!m && t && !/^[0-9a-f]{8}/.test(t) && !/^\s*$/.test(t) && !/^Disassembly|file format/.test(t) ? ' src' : ''), text: t || ' ' });
        if (m) { const a = parseInt(m[1], 16); d.dataset.addr = a; this.byAddr.set(a, d); d.onclick = () => this.app.toggleBreakpointAddr(a); }
        frag.append(d);
      });
      this.box.replaceChildren(frag);
    } catch { this.box.textContent = 'Could not load disassembly.'; }
  }
  mark(pc, scroll) {
    if (this.cur) this.cur.classList.remove('cur');
    const el = this.byAddr.get(pc); this.cur = el || null;
    if (el) { el.classList.add('cur'); if (scroll) el.scrollIntoView({ block: 'center' }); }
  }
  markBreakpoints(set) { for (const [a, el] of this.byAddr) el.classList.toggle('bp', set.has(a)); }
}

export class Memory {
  constructor(root, app) {
    this.root = root; this.app = app; this.addr = 0x100; this.len = 256;
    this.in = h('input', { type: 'text', value: '0100', size: 6, onchange: () => { this.addr = parseInt(this.in.value, 16) || 0; this.read(); } });
    this.out = h('div', { class: 'code' });
    root.append(h('div', { class: 'rtool' }, 'SRAM address 0x', this.in, h('button', { onclick: () => this.read() }, 'Read'), h('span', { class: 'note', text: 'Data space: 0x0100–0x40FF is SRAM (16 KB). Global variables start at 0x0100. Stack grows down from 0x40FF.' })), this.out);
    app.sim.on('mem', (m) => this.show(m));
    this.timer = setInterval(() => { if (!root.hidden && ['run', 'sleep', 'paused'].includes(app.sim.status.st)) this.read(); }, 600);
  }
  read() { this.app.sim.send(`mem ${this.addr.toString(16)} ${this.len}`); }
  show(m) {
    const bytes = []; for (let i = 0; i < m.d.length; i += 2) bytes.push(parseInt(m.d.substr(i, 2), 16));
    const rows = [];
    for (let i = 0; i < bytes.length; i += 16) {
      const chunk = bytes.slice(i, i + 16);
      rows.push(h('div', { class: 'memrow' }, h('span', { class: 'a', text: hex(m.a + i, 4) }), h('span', { text: chunk.map((b) => hex(b)).join(' ') }), h('span', { class: 't', text: chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('') })));
    }
    this.out.replaceChildren(...rows);
  }
}
