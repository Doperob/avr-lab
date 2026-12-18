// Server-side tests: terminal (pty), Windows/WSL path translation, CRLF makefiles. Run: node test/server.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { toLocalPath } from '../server/paths.js';
import { build } from '../server/toolchain.js';

let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(new URL('..', import.meta.url).pathname);

console.log('Windows paths inside WSL');
process.env.AVRLAB_FORCE_WSL = '1';
ok(toLocalPath('C:\\Users\\Robin\\2026-27-avr') === '/mnt/c/Users/Robin/2026-27-avr', 'C:\\Users\\Robin\\2026-27-avr -> /mnt/c/Users/Robin/2026-27-avr');
ok(toLocalPath('"d:/Uni/avr"') === '/mnt/d/Uni/avr', 'quoted d:/Uni/avr -> /mnt/d/Uni/avr');
ok(toLocalPath('\\\\wsl$\\Ubuntu\\home\\robin\\repo') === '/home/robin/repo', '\\\\wsl$\\Ubuntu\\home\\robin\\repo -> /home/robin/repo');
ok(toLocalPath('~/repo') === os.homedir() + '/repo' && toLocalPath('/tmp/x') === '/tmp/x', '~ and Linux paths unchanged');
delete process.env.AVRLAB_FORCE_WSL;
ok(toLocalPath('C:\\x') === 'C:\\x', 'outside WSL a Windows path is left alone');

console.log('makefile with Windows line endings (CRLF)');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crlf-')), proj = path.join(tmp, '01_led');
  fs.mkdirSync(proj);
  const crlf = (s) => s.replace(/\n/g, '\r\n');
  fs.writeFileSync(path.join(tmp, 'avr_makefile'), crlf('CC=avr-gcc\nCFLAGS=-mmcu=atmega1284p -DF_CPU=20000000UL -Os -gdwarf-2\nall: p.elf\np.elf: p.c\n\t$(CC) $(CFLAGS) -o $@ $<\nclean:\n\trm -f p.elf\n'));
  fs.writeFileSync(path.join(proj, 'makefile'), crlf('include ../avr_makefile\n'));
  fs.writeFileSync(path.join(proj, 'p.c'), crlf('#include <avr/io.h>\nint main(void)\n{\n    DDRD |= 1;\n    PORTD |= 1;\n    while (1) { }\n}\n'));
  const r = await build(proj);
  ok(r.ok && r.converted && fs.existsSync(path.join(proj, 'p.elf')), 'CRLF makefile + include: built from a converted copy, p.elf copied back');
  ok(/CRLF|line endings/.test(r.log), 'the build log explains what happened and how to fix it permanently');
  fs.writeFileSync(path.join(proj, 'p.c'), crlf('#include <avr/io.h>\nint main(void)\n{\n    DDRD |= 1\n}\n'));
  const bad = await build(proj); ok(!bad.ok && bad.diagnostics.some((d) => d.file === 'p.c' && d.severity === 'error'), 'compiler errors are still reported with file and line: ' + (bad.diagnostics[0] ? `${bad.diagnostics[0].file}:${bad.diagnostics[0].line}` : 'none'));
  const lf = path.join(tmp, '02_lf'); fs.mkdirSync(lf); fs.writeFileSync(path.join(lf, 'makefile'), 'include ../avr_makefile\n'); fs.writeFileSync(path.join(tmp, 'avr_makefile'), fs.readFileSync(path.join(tmp, 'avr_makefile'), 'utf8').replace(/\r\n/g, '\n')); fs.writeFileSync(path.join(lf, 'p.c'), '#include <avr/io.h>\nint main(void){ DDRD |= 1; while (1) { } }\n');
  const r2 = await build(lf); ok(r2.ok && !r2.converted, 'normal LF makefiles are built directly (no copy)');
}

console.log('terminal');
{
  const PORT = 5203, B = `http://localhost:${PORT}`, home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-')), wsd = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')); fs.mkdirSync(path.join(wsd, 'proj'));
  const srv = spawn('node', ['server/server.js', '--port', PORT, '--workspace', wsd], { cwd: root, env: { ...process.env, AVRLAB_HOME: home } }); srv.stderr.on('data', (d) => process.stderr.write(d)); await sleep(1200);
  const ws = new WebSocket(`ws://localhost:${PORT}/term?dir=proj&cols=90&rows=20`, { headers: { Origin: B } }); let out = '';
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'data') out += m.d; }); await new Promise((r) => ws.on('open', r)); await sleep(700);
  const lines = () => out.replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, '').split(/\r?\n/).map((s) => s.trim());
  const send = (d) => ws.send(JSON.stringify({ t: 'in', d }));
  send('stty size; pwd; echo hello-$((6*7))\r'); await sleep(900);
  ok(lines().includes('20 90'), 'shell has the requested size 20x90'); ok(lines().includes(path.join(wsd, 'proj')), 'starts in the project folder'); ok(lines().includes('hello-42'), 'commands run');
  ws.send(JSON.stringify({ t: 'resize', cols: 132, rows: 33 })); await sleep(300); send('stty size\r'); await sleep(600); ok(lines().includes('33 132'), 'resize reaches the shell (33x132)');
  send('sleep 30\r'); await sleep(300); send('\x03'); await sleep(400); send('echo alive\r'); await sleep(500); ok(lines().includes('alive'), 'Ctrl+C interrupts a running command');
  const bad = new WebSocket(`ws://localhost:${PORT}/term`, { headers: { Origin: 'http://evil.example' } }); const refused = await new Promise((r) => { bad.on('error', () => r(true)); bad.on('open', () => r(false)); });
  ok(refused, 'a web page from another origin cannot open a terminal');
  send('exit\r'); await sleep(700); ok(ws.readyState === 3, 'exit closes the session'); srv.kill();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
