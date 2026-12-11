// Build / inspect firmware with the same toolchain and flags the course uses.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const MCU = 'atmega1284p';
export const F_CPU = 20000000;

// Flags copied from the course's avr_makefile output (script chapter 2.3)
export const CFLAGS = [
  `-mmcu=${MCU}`, `-DF_CPU=${F_CPU}UL`, '-I.', '-gdwarf-2', '-Os',
  '-funsigned-char', '-funsigned-bitfields', '-fshort-enums',
  '-Wall', '-Wstrict-prototypes', '-std=gnu11',
];

export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: opts.cwd, env: { ...process.env, ...(opts.env || {}) } });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => resolve({ code: -1, out, err: err + String(e.message), missing: e.code === 'ENOENT' }));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

export async function toolsAvailable() {
  const r = await run('avr-gcc', ['--version']);
  const o = await run('avr-objdump', ['--version']);
  return { gcc: r.code === 0, objdump: o.code === 0, version: (r.out.split('\n')[0] || '').trim() };
}

export function parseDiagnostics(text, dir) {
  const diags = [];
  const re = /^(.+?):(\d+):(?:(\d+):)?\s*(warning|error|fatal error|note):\s*(.*)$/;
  for (const line of text.split('\n')) {
    const m = re.exec(line);
    if (m) {
      let file = m[1];
      if (path.isAbsolute(file) && file.startsWith(dir)) file = path.relative(dir, file);
      diags.push({ file, line: +m[2], col: m[3] ? +m[3] : 1, severity: m[4] === 'note' ? 'info' : m[4].includes('error') ? 'error' : 'warning', message: m[5] });
    } else if (/undefined reference to/.test(line)) {
      diags.push({ file: '', line: 0, col: 0, severity: 'error', message: line.replace(/^.*?: /, '') });
    }
  }
  return diags;
}

function findElf(dir) {
  const p = path.join(dir, 'p.elf');
  if (fs.existsSync(p)) return p;
  const elfs = fs.readdirSync(dir).filter((f) => f.endsWith('.elf')).map((f) => path.join(dir, f));
  elfs.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return elfs[0] || null;
}

export async function build(dir) {
  const log = [];
  const hasMake = ['makefile', 'Makefile', 'GNUmakefile'].some((f) => fs.existsSync(path.join(dir, f)));
  const startMs = Date.now() - 1000;
  let res;
  if (hasMake) {
    log.push('$ make');
    res = await run('make', [], { cwd: dir });
  } else {
    const srcs = fs.readdirSync(dir).filter((f) => f.endsWith('.c'));
    if (!srcs.length) return { ok: false, log: 'No .c files in project folder', diagnostics: [] };
    const args = [...CFLAGS, ...srcs];
    const libs = fs.readdirSync(dir).filter((f) => /^lib(.+)\.a$/.test(f));
    if (libs.length) { args.push('-L.'); for (const l of libs) args.push('-l' + l.replace(/^lib|\.a$/g, '')); }
    args.push('-lm', '-o', 'p.elf', '-Wl,-Map=p.map');
    log.push('$ avr-gcc ' + args.join(' '));
    res = await run('avr-gcc', args, { cwd: dir });
    if (res.missing) return { ok: false, log: 'avr-gcc not found. Run ./setup.sh (macOS: brew tap osx-cross/avr && brew install avr-gcc)', diagnostics: [] };
  }
  const text = res.out + res.err;
  log.push(text);
  const diagnostics = parseDiagnostics(text, dir);
  const elf = findElf(dir);
  const fresh = elf && fs.statSync(elf).mtimeMs >= startMs;
  const ok = res.code === 0 && !!elf && fresh;
  let size = null;
  if (ok) {
    const s = await run('avr-size', ['-C', `--mcu=${MCU}`, elf]);
    if (s.code === 0) { log.push(s.out); size = s.out; }
  }
  return { ok, elf: ok ? elf : null, log: log.join('\n'), diagnostics, size };
}

// "make show": disassembly with interleaved C source
export async function disassemble(elf) {
  const r = await run('avr-objdump', ['-d', '-S', '-z', '-C', elf]);
  return r.code === 0 ? r.out : r.err;
}

// Source line <-> flash address table (for breakpoints and "current line")
export async function lineTable(elf) {
  const r = await run('avr-objdump', ['--dwarf=decodedline', elf]);
  const rows = [];
  if (r.code !== 0) return rows;
  const re = /^(\S+\.[ch])\s+(\d+)\s+(0x[0-9a-f]+)/i;
  for (const line of r.out.split('\n')) {
    const m = re.exec(line);
    if (m) rows.push({ file: m[1], line: +m[2], addr: parseInt(m[3], 16) });
  }
  return rows;
}
