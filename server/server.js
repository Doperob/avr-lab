// Local server: static UI, project files, build, and a WebSocket bridge to the simhost process.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { build, disassemble, lineTable, toolsAvailable, run } from './toolchain.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const PORT = +arg('port', process.env.PORT || 5173);
const WORKSPACE = path.resolve(arg('workspace', process.env.AVR_SIM_WORKSPACE || path.join(ROOT, 'projects')));
const HOSTBIN = path.join(ROOT, 'simhost', 'simhost');
const DIST = path.join(ROOT, 'web', 'dist');
const PRESETS = path.join(ROOT, 'presets');
const EXAMPLES = path.join(ROOT, 'examples');

fs.mkdirSync(WORKSPACE, { recursive: true });
// seed the default workspace with the shipped examples (never overwrites)
if (WORKSPACE === path.join(ROOT, 'projects')) {
  for (const d of fs.readdirSync(EXAMPLES)) {
    const dst = path.join(WORKSPACE, d);
    if (!fs.existsSync(dst) && fs.statSync(path.join(EXAMPLES, d)).isDirectory()) fs.cpSync(path.join(EXAMPLES, d), dst, { recursive: true });
  }
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.map': 'application/json' };
const TEXT_EXT = /\.(c|h|S|s|txt|md|json|mk)$|^(makefile|Makefile)$/;

function safeProject(name) {
  if (!name || /[\\/]|^\./.test(name)) return null;
  const p = path.join(WORKSPACE, name);
  return p.startsWith(WORKSPACE + path.sep) && fs.existsSync(p) && fs.statSync(p).isDirectory() ? p : null;
}
function safeFile(proj, rel) {
  const p = path.resolve(proj, rel || '');
  return p.startsWith(proj + path.sep) ? p : null;
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c).toString('utf8'))); });

// ---------------------------------------------------------------- simulation process
let host = null, hostInfo = null, buildInfo = null;
const clients = new Set();
const broadcast = (s) => { for (const c of clients) if (c.readyState === 1) c.send(s); };
const COMMANDS = /^(ext |seq |pulse |run$|pause$|step( \d+)?$|speed [\d.]+$|reset$|bp [0-9a-f]+$|bpclear$|mem [0-9a-f]+ \d+$|lcd [A-D0-7 \-]+$|lcdoff$)/;

function stopHost() { if (host) { try { host.stdin.write('quit\n'); } catch {} host.kill(); host = null; } }
function startHost(elf) {
  stopHost();
  if (!fs.existsSync(HOSTBIN)) { broadcast(JSON.stringify({ t: 'fatal', msg: 'simhost is not built. Run ./setup.sh' })); return false; }
  const h = spawn(HOSTBIN, [elf, '--paused']);
  host = h; let buf = '';
  h.stdout.on('data', (d) => {
    buf += d; let i; let out = [];
    while ((i = buf.indexOf('\n')) >= 0) { out.push(buf.slice(0, i)); buf = buf.slice(i + 1); }
    for (const l of out) broadcast(l);
  });
  h.stderr.on('data', (d) => broadcast(JSON.stringify({ t: 'warn', k: 'host', msg: String(d).trim() })));
  h.on('close', (code) => { if (host === h) { host = null; broadcast(JSON.stringify({ t: 'exit', code })); } });
  return true;
}

// ---------------------------------------------------------------- HTTP API
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  try {
    if (p === '/api/status') {
      const tools = await toolsAvailable();
      return json(res, 200, { tools, host: fs.existsSync(HOSTBIN), workspace: WORKSPACE, port: PORT });
    }
    if (p === '/api/projects' && req.method === 'GET') {
      const list = fs.readdirSync(WORKSPACE).filter((d) => !d.startsWith('.') && fs.statSync(path.join(WORKSPACE, d)).isDirectory())
        .filter((d) => fs.readdirSync(path.join(WORKSPACE, d)).some((f) => f.endsWith('.c') || /^makefile$/i.test(f))).sort();
      return json(res, 200, { projects: list, examples: fs.readdirSync(EXAMPLES).filter((d) => fs.statSync(path.join(EXAMPLES, d)).isDirectory()) });
    }
    if (p === '/api/projects' && req.method === 'POST') {
      const { name, from } = JSON.parse(await body(req));
      if (!/^[\w.-]+$/.test(name || '')) return json(res, 400, { error: 'invalid name' });
      const dst = path.join(WORKSPACE, name);
      if (fs.existsSync(dst) && !from) return json(res, 409, { error: 'exists' });
      fs.mkdirSync(dst, { recursive: true });
      if (from && fs.existsSync(path.join(EXAMPLES, from))) fs.cpSync(path.join(EXAMPLES, from), dst, { recursive: true });
      else fs.writeFileSync(path.join(dst, 'p.c'), `#include <avr/io.h>\n#include <util/delay.h>\n\nint main(void)\n{\n    DDRD |= (1 << PD0);\n    while (1) {\n        PORTD ^= (1 << PD0);\n        _delay_ms(500);\n    }\n}\n`);
      return json(res, 200, { ok: true });
    }
    let m = /^\/api\/project\/([^/]+)$/.exec(p);
    if (m) {
      const dir = safeProject(m[1]); if (!dir) return json(res, 404, { error: 'no such project' });
      const files = {};
      for (const f of fs.readdirSync(dir)) {
        const fp = path.join(dir, f);
        if (fs.statSync(fp).isFile() && TEXT_EXT.test(f) && fs.statSync(fp).size < 400000 && f !== 'circuit.json') files[f] = fs.readFileSync(fp, 'utf8');
      }
      let circuit = null; const cp = path.join(dir, 'circuit.json');
      if (fs.existsSync(cp)) try { circuit = JSON.parse(fs.readFileSync(cp, 'utf8')); } catch {}
      return json(res, 200, { files, circuit });
    }
    m = /^\/api\/project\/([^/]+)\/file$/.exec(p);
    if (m && req.method === 'PUT') {
      const dir = safeProject(m[1]); const f = dir && safeFile(dir, url.searchParams.get('path'));
      if (!f || !TEXT_EXT.test(path.basename(f))) return json(res, 400, { error: 'bad path' });
      fs.writeFileSync(f, await body(req)); return json(res, 200, { ok: true });
    }
    if (m && req.method === 'DELETE') {
      const dir = safeProject(m[1]); const f = dir && safeFile(dir, url.searchParams.get('path'));
      if (!f) return json(res, 400, { error: 'bad path' }); fs.rmSync(f, { force: true }); return json(res, 200, { ok: true });
    }
    m = /^\/api\/project\/([^/]+)\/circuit$/.exec(p);
    if (m && req.method === 'PUT') {
      const dir = safeProject(m[1]); if (!dir) return json(res, 404, {});
      fs.writeFileSync(path.join(dir, 'circuit.json'), await body(req)); return json(res, 200, { ok: true });
    }
    m = /^\/api\/project\/([^/]+)\/build$/.exec(p);
    if (m && req.method === 'POST') {
      const dir = safeProject(m[1]); if (!dir) return json(res, 404, {});
      const r = await build(dir);
      let lines = [];
      if (r.ok) { lines = await lineTable(r.elf); buildInfo = { elf: r.elf, dir, lines }; }
      return json(res, 200, { ok: r.ok, log: r.log, diagnostics: r.diagnostics, size: r.size, lines });
    }
    m = /^\/api\/project\/([^/]+)\/disasm$/.exec(p);
    if (m) {
      const dir = safeProject(m[1]); const elf = dir && ['p.elf'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
      if (!elf) return json(res, 404, { error: 'build first' });
      return json(res, 200, { text: await disassemble(elf) });
    }
    if (p === '/api/presets') return json(res, 200, { presets: fs.readdirSync(PRESETS).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) });
    m = /^\/api\/preset\/(\w+)$/.exec(p);
    if (m) { const f = path.join(PRESETS, m[1] + '.json'); return fs.existsSync(f) ? json(res, 200, JSON.parse(fs.readFileSync(f, 'utf8'))) : json(res, 404, {}); }
    if (p === '/api/addr2line') {
      if (!buildInfo) return json(res, 200, {});
      const a = parseInt(url.searchParams.get('a'), 16);
      const r = await run('avr-addr2line', ['-e', buildInfo.elf, '-f', '0x' + a.toString(16)]);
      const parts = r.out.split('\n'); const [file, line] = (parts[1] || '').split(':');
      return json(res, 200, { fn: parts[0], file: path.basename(file || ''), line: +line || 0 });
    }
    // static
    let f = p === '/' ? '/index.html' : p;
    const fp = path.join(DIST, f);
    if (fp.startsWith(DIST) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(fp).pipe(res);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { json(res, 500, { error: String(e.message || e) }); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  clients.add(ws);
  ws.send(JSON.stringify({ t: 'hello-server', running: !!host }));
  ws.on('message', (data) => {
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.t === 'load') {                       // start simulation from the latest build
      if (!buildInfo) return ws.send(JSON.stringify({ t: 'fatal', msg: 'Nothing built yet' }));
      startHost(buildInfo.elf);
    } else if (m.t === 'stop') { stopHost(); }
    else if (m.t === 'cmd' && host) {
      for (const line of String(m.line).split('\n')) if (COMMANDS.test(line)) host.stdin.write(line + '\n');
    }
  });
  ws.on('close', () => clients.delete(ws));
});

// bind to loopback only: the simulator can compile and run code, never expose it
server.listen(PORT, '127.0.0.1', () => {
  console.log(`AVR simulator running at http://localhost:${PORT}`);
  console.log(`workspace: ${WORKSPACE}`);
});
process.on('SIGINT', () => { stopHost(); process.exit(0); });
process.on('exit', stopHost);
