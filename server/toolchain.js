// Build / inspect firmware with the same toolchain and flags the course uses.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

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

// Makefiles checked out on Windows often have CRLF line endings, which GNU make on Linux cannot parse. Instead of failing,
// build from a temporary copy with LF endings and copy the results back.
const TEXT = /\.(c|h|s|S|mk|txt)$|^(makefile|Makefile|GNUmakefile|avr_makefile)$/;
function includesOf(file) { try { return [...fs.readFileSync(file, 'utf8').matchAll(/^[ \t]*-?include[ \t]+(\S+)/gm)].map((m) => m[1]); } catch { return []; } }
function hasCR(file) { try { return fs.readFileSync(file, 'utf8').includes('\r'); } catch { return false; } }
export function needsLfCopy(dir, mk) {
  const mkf = path.join(dir, mk); if (hasCR(mkf)) return true;
  return includesOf(mkf).some((i) => !i.includes('$') && hasCR(path.resolve(dir, i)));
}
async function buildLfCopy(dir, mk) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avrlab-lf-')), proj = path.join(tmpRoot, 'work', path.basename(dir));
  fs.mkdirSync(proj, { recursive: true });
  const put = (src, dst) => {                                   // keep the modification times so that make still sees what is out of date
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (TEXT.test(path.basename(src))) fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n')); else fs.copyFileSync(src, dst);
    const st = fs.statSync(src); fs.utimesSync(dst, st.atimeMs / 1000, st.mtimeMs / 1000);
  };
  // build outputs are not copied: every build in the temporary copy starts clean, so nothing can look "up to date" by mistake
  for (const f of fs.readdirSync(dir)) { const s = path.join(dir, f); if (fs.statSync(s).isFile() && !/\.(elf|o|d|lst|map|hex)$/.test(f)) put(s, path.join(proj, f)); }
  const queue = includesOf(path.join(dir, mk)).filter((i) => !i.includes('$'));
  for (const inc of queue) {                                  // e.g. ../avr_makefile (one level of nested includes is followed too)
    const src = path.resolve(dir, inc), dst = path.resolve(proj, inc); if (!fs.existsSync(src) || !dst.startsWith(tmpRoot)) continue;
    put(src, dst); for (const n of includesOf(src)) { if (n.includes('$')) continue; const s2 = path.resolve(path.dirname(src), n), d2 = path.resolve(path.dirname(dst), n); if (fs.existsSync(s2) && d2.startsWith(tmpRoot)) put(s2, d2); }
  }
  const res = await run('make', [], { cwd: proj });
  const text = res.out + res.err, diagnostics = parseDiagnostics(text, proj);
  let elf = null;
  if (res.code === 0) for (const f of fs.readdirSync(proj)) if (/\.(elf|lst|map)$/.test(f)) { fs.copyFileSync(path.join(proj, f), path.join(dir, f)); if (f === 'p.elf' || (!elf && f.endsWith('.elf'))) elf = path.join(dir, f); }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  const note = 'Note: the makefile has Windows line endings (CRLF). Built from a temporary converted copy; to fix it permanently run `git config core.autocrlf input` and check the repository out again (or use `dos2unix makefile ../avr_makefile`).';
  let size = null; if (elf) { const s = await run('avr-size', ['-C', `--mcu=${MCU}`, elf]); if (s.code === 0) size = s.out; }
  return { ok: res.code === 0 && !!elf, elf, log: [note, '$ make (in converted copy)', text, size || ''].join('\n'), diagnostics, size, converted: true };
}

export async function build(dir) {
  const log = [];
  const hasMake = ['makefile', 'Makefile', 'GNUmakefile'].some((f) => fs.existsSync(path.join(dir, f)));
  const startMs = Date.now() - 1000;
  let res;
  if (hasMake && needsLfCopy(dir, ['makefile', 'Makefile', 'GNUmakefile'].find((f) => fs.existsSync(path.join(dir, f))))) return buildLfCopy(dir, ['makefile', 'Makefile', 'GNUmakefile'].find((f) => fs.existsSync(path.join(dir, f))));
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
    if (res.missing) return { ok: false, log: 'avr-gcc not found. Run ./setup.sh (it installs the AVR toolchain for macOS, Debian/Ubuntu, Fedora and Arch)', diagnostics: [] };
  }
  const text = res.out + res.err;
  log.push(text);
  const diagnostics = parseDiagnostics(text, dir);
  const elf = findElf(dir);
  const ok = res.code === 0 && !!elf;          // `make` may legitimately say "nothing to be done"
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
