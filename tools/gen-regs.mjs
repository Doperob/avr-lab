// Generates web/src/regs1284p.json from avr-libc's iom1284p.h (register names, addresses, bit names)
import fs from 'node:fs';
const cands = process.argv[2] ? [process.argv[2]] : [
  '/usr/lib/avr/include/avr/iom1284p.h',
  '/opt/homebrew/opt/avr-gcc/avr/include/avr/iom1284p.h',
  '/opt/homebrew/Cellar/avr-gcc@9/avr/include/avr/iom1284p.h',
  '/usr/local/avr/include/avr/iom1284p.h',
];
const file = cands.find((f) => fs.existsSync(f));
if (!file) { console.error('iom1284p.h not found; pass its path'); process.exit(1); }
const regs = []; let cur = null;
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  let m = /^#define\s+(\w+)\s+_SFR_(IO|MEM)(8|16)\((0x[0-9A-Fa-f]+)\)/.exec(line);
  if (m) {
    let addr = parseInt(m[4], 16); if (m[2] === 'IO') addr += 0x20;
    cur = { name: m[1], addr, size: m[3] === '16' ? 2 : 1, bits: [] };
    regs.push(cur); continue;
  }
  m = /^#define\s+(\w+)\s+(\d)\s*(?:\/\*.*)?$/.exec(line);
  if (m && cur && cur.size === 1 && !/^(_|SIGNATURE|FUSE|LOCK|SPM|RAMEND|XRAMEND|E2END|FLASHEND)/.test(m[1])) cur.bits.push({ name: m[1], bit: +m[2] });
}
// SREG / SP are defined in avr/common.h, not in the device header
regs.push({ name: 'SREG', addr: 0x5f, size: 1, bits: ['C','Z','N','V','S','H','T','I'].map((n, i) => ({ name: n, bit: i })) });
regs.push({ name: 'SP', addr: 0x5d, size: 2, bits: [] });
const out = regs.filter((r) => r.addr < 0x200).sort((a, b) => a.addr - b.addr);
fs.writeFileSync(new URL('../web/src/regs1284p.json', import.meta.url), JSON.stringify(out));
console.log(`${out.length} registers from ${file}`);
const t = out.find((r) => r.name === 'TCCR1B'); console.log('TCCR1B', t && t.addr.toString(16), t && t.bits.map((b) => b.name + b.bit).join(' '));
