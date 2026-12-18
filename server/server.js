// Local server: static UI, workspace file manager, build, saved boards, terminal and the WebSocket bridge to simhost.
// It binds to 127.0.0.1 only and rejects requests from other web pages (it can compile code and open a shell).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { build, disassemble, lineTable, toolsAvailable } from './toolchain.js';
import { toLocalPath, isWSL } from './paths.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const PORT = +arg('port', process.env.PORT || 5173);
const HOSTBIN = path.join(ROOT, 'simhost', 'simhost');
const DIST = path.join(ROOT, 'web', 'dist');
const PRESETS = path.join(ROOT, 'presets');
const DATA = process.env.AVRLAB_HOME || path.join(os.homedir(), '.avrlab');          // user data: boards, settings, circuits
const BOARDS = path.join(DATA, 'boards');
fs.mkdirSync(BOARDS, { recursive: true });

// ------------------------------------------------------------------ config
const cfgFile = path.join(DATA, 'config.json');
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch {}
const saveCfg = () => fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 1));
const expand = (p) => toLocalPath(p);
let WORKSPACE = arg('workspace', process.env.AVR_SIM_WORKSPACE) || cfg.workspace || null;
if (WORKSPACE) WORKSPACE = path.resolve(expand(WORKSPACE));
if (WORKSPACE && !fs.existsSync(WORKSPACE)) WORKSPACE = null;

const JUNK = new Set(['.git', 'node_modules', '__MACOSX', '.DS_Store', '.idea', '.vscode']);
function inWs(rel) {                                  // resolve a workspace-relative path safely
  if (!WORKSPACE) throw new Error('no workspace selected');
  const p = path.resolve(WORKSPACE, rel || '.');
  if (p !== WORKSPACE && !p.startsWith(WORKSPACE + path.sep)) throw new Error('path outside the workspace');
  return p;
}
const relOf = (abs) => path.relative(WORKSPACE, abs).split(path.sep).join('/');
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'board';

// ------------------------------------------------------------------ helpers
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.map': 'application/json' };
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c).toString('utf8'))); });
const okHosts = () => new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const okOrigins = () => new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const isSafeRequest = (req) => okHosts().has(req.headers.host) && (!req.headers.origin || okOrigins().has(req.headers.origin));

function dirInfo(abs) {
  let names = []; try { names = fs.readdirSync(abs); } catch {}
  const cs = names.filter((n) => /\.c$/.test(n));
  const elfs = names.filter((n) => /\.elf$/.test(n));
  const hasMake = names.some((n) => /^makefile$/i.test(n));
  return { isProject: hasMake || cs.length > 0, hasMake, main: cs.includes('p.c') ? 'p.c' : cs[0] || null, sources: cs, elfs };
}

// ------------------------------------------------------------------ simulation process
let host = null, current = null;                       // current = { dir, elf, lines }
const clients = new Set();
const broadcast = (s) => { for (const c of clients) if (c.readyState === 1) c.send(s); };
const COMMANDS = /^(ext |seq |pulse |run$|pause$|step( \d+)?$|speed [\d.]+$|reset$|bp [0-9a-f]+$|bpclear$|mem [0-9a-f]+ \d+$|lcd [A-D0-7 \-]+$|lcdoff$)/;
function stopHost() { if (host) { try { host.stdin.write('quit\n'); } catch {} host.kill(); host = null; } }
function startHost(elf) {
  stopHost();
  if (!fs.existsSync(HOSTBIN)) { broadcast(JSON.stringify({ t: 'fatal', msg: 'simhost is not built. Run ./setup.sh' })); return false; }
  const h = spawn(HOSTBIN, [elf, '--paused']); host = h; let buf = '';
  h.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { broadcast(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  h.stderr.on('data', (d) => broadcast(JSON.stringify({ t: 'warn', k: 'host', msg: String(d).trim() })));
  h.on('close', (code) => { if (host === h) { host = null; broadcast(JSON.stringify({ t: 'exit', code })); } });
  return true;
}
async function selectElf(dirRel, elfName) {
  const dir = inWs(dirRel); const elf = path.join(dir, elfName);
  if (!/^[\w.-]+\.elf$/.test(elfName) || !fs.existsSync(elf)) throw new Error(`${elfName} not found in ${dirRel || '.'}`);
  const lines = (await lineTable(elf)).filter((l) => /\.[ch]$/.test(l.file));
  current = { dir, rel: dirRel, elf, name: elfName, lines };
  return { elf: elfName, lines };
}

// ------------------------------------------------------------------ HTTP API
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const p = decodeURIComponent(url.pathname); const q = (k) => url.searchParams.get(k) ?? '';
  if (!isSafeRequest(req)) { res.writeHead(403); return res.end('forbidden'); }
  try {
    if (p === '/api/status') return json(res, 200, { tools: await toolsAvailable(), host: fs.existsSync(HOSTBIN), workspace: WORKSPACE, recent: cfg.recent || [], home: os.homedir(), data: DATA, wsl: isWSL(), platform: process.platform });
    if (p === '/api/workspace' && req.method === 'POST') {
      const d = path.resolve(expand(JSON.parse(await body(req)).path));
      if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) return json(res, 400, { error: 'not a folder: ' + d });
      WORKSPACE = d; cfg.workspace = d; cfg.recent = [d, ...(cfg.recent || []).filter((x) => x !== d)].slice(0, 8); saveCfg();
      return json(res, 200, { workspace: d });
    }
    if (p === '/api/browse') {                      // folder picker for choosing the workspace
      const d = path.resolve(expand(q('path') || '~'));
      const dirs = fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b));
      return json(res, 200, { path: d, parent: path.dirname(d), dirs, ...dirInfo(d) });
    }
    if (p === '/api/fs' && req.method === 'GET') {
      const abs = inWs(q('path')); const entries = [];
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        if (JUNK.has(e.name)) continue;
        const full = path.join(abs, e.name); let st; try { st = fs.statSync(full); } catch { continue; }
        entries.push({ name: e.name, type: st.isDirectory() ? 'dir' : 'file', size: st.size, mtime: st.mtimeMs });
      }
      entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'dir' ? -1 : 1));
      return json(res, 200, { path: relOf(abs), entries, ...dirInfo(abs) });
    }
    if (p === '/api/file' && req.method === 'GET') {
      const f = inWs(q('path')); const st = fs.statSync(f);
      if (st.size > 2e6) return json(res, 413, { error: 'file too large' });
      const buf = fs.readFileSync(f); if (buf.includes(0)) return json(res, 415, { error: 'binary file' });
      return json(res, 200, { text: buf.toString('utf8') });
    }
    if (p === '/api/file' && req.method === 'PUT') { const f = inWs(q('path')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, await body(req)); return json(res, 200, { ok: true }); }
    if (p === '/api/fsop' && req.method === 'POST') {
      const { op, path: rel, to } = JSON.parse(await body(req)); const abs = inWs(rel);
      if (op === 'mkdir') fs.mkdirSync(abs, { recursive: true });
      else if (op === 'newfile') { if (fs.existsSync(abs)) return json(res, 409, { error: 'exists' }); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, ''); }
      else if (op === 'rename') { const dst = inWs(to); if (fs.existsSync(dst)) return json(res, 409, { error: 'target exists' }); fs.renameSync(abs, dst); }
      else if (op === 'delete') { if (abs === WORKSPACE) return json(res, 400, { error: 'refusing to delete the workspace' }); fs.rmSync(abs, { recursive: true, force: true }); }
      else if (op === 'copy') { const dst = inWs(to); if (fs.existsSync(dst)) return json(res, 409, { error: 'target exists' }); fs.cpSync(abs, dst, { recursive: true }); }
      else return json(res, 400, { error: 'unknown op' });
      return json(res, 200, { ok: true });
    }
    if (p === '/api/build' && req.method === 'POST') {
      const { dir } = JSON.parse(await body(req)); const abs = inWs(dir);
      const r = await build(abs); let lines = [];
      if (r.ok) { const s = await selectElf(dir, path.basename(r.elf)); lines = s.lines; }
      return json(res, 200, { ok: r.ok, log: r.log, diagnostics: r.diagnostics, size: r.size, lines, elf: r.elf ? path.basename(r.elf) : null });
    }
    if (p === '/api/load' && req.method === 'POST') { const { dir, elf } = JSON.parse(await body(req)); return json(res, 200, { ok: true, ...(await selectElf(dir, elf)) }); }
    if (p === '/api/disasm') {
      const elf = path.join(inWs(q('dir')), q('elf') || 'p.elf'); if (!fs.existsSync(elf)) return json(res, 404, { error: 'build first' });
      return json(res, 200, { text: await disassemble(elf) });
    }
    // saved boards: script presets (read-only) + the user's own boards in ~/.avrlab/boards
    if (p === '/api/boards') {
      const rd = (dir, kind) => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => { try { const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); return { id: f.slice(0, -5), kind, name: j.name || f.slice(0, -5), description: j.description || '', updated: fs.statSync(path.join(dir, f)).mtimeMs }; } catch { return null; } }).filter(Boolean);
      return json(res, 200, { presets: rd(PRESETS, 'preset'), user: rd(BOARDS, 'user') });
    }
    if (p === '/api/board') {
      const id = slug(q('id')); const f = path.join(q('kind') === 'preset' ? PRESETS : BOARDS, id + '.json');
      if (req.method === 'GET') return fs.existsSync(f) ? json(res, 200, JSON.parse(fs.readFileSync(f, 'utf8'))) : json(res, 404, { error: 'no such board' });
      if (q('kind') === 'preset') return json(res, 403, { error: 'script boards are read-only' });
      if (req.method === 'PUT') { const b = JSON.parse(await body(req)); fs.writeFileSync(f, JSON.stringify({ version: 1, ...b }, null, 1)); return json(res, 200, { ok: true, id }); }
      if (req.method === 'DELETE') { fs.rmSync(f, { force: true }); return json(res, 200, { ok: true }); }
    }
    if (p === '/api/circuit') {                      // the board used with a folder (stored in ~/.avrlab, not in your repo)
      const file = path.join(DATA, 'circuits.json'); let all = {}; try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      const key = WORKSPACE + '::' + q('dir');
      if (req.method === 'GET') return json(res, 200, all[key] || null);
      if (req.method === 'PUT') { all[key] = JSON.parse(await body(req)); fs.writeFileSync(file, JSON.stringify(all)); return json(res, 200, { ok: true }); }
    }
    // static files
    const fp = path.join(DIST, p === '/' ? '/index.html' : p);
    if (fp.startsWith(DIST) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(fp).pipe(res);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { json(res, 500, { error: String(e.message || e) }); }
});

// ------------------------------------------------------------------ WebSockets: /ws (simulation) and /term (terminal)
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (!isSafeRequest(req) || !req.headers.origin) { socket.destroy(); return; }
  const u = new URL(req.url, 'http://x');
  wss.handleUpgrade(req, socket, head, (ws) => (u.pathname === '/term' ? terminal(ws, u) : u.pathname === '/ws' ? simSocket(ws) : ws.close()));
});
function simSocket(ws) {
  clients.add(ws);
  ws.send(JSON.stringify({ t: 'hello-server', running: !!host }));
  ws.on('message', (data) => {
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.t === 'load') { if (!current) return ws.send(JSON.stringify({ t: 'fatal', msg: 'Nothing built yet' })); startHost(current.elf); }
    else if (m.t === 'stop') { stopHost(); broadcast(JSON.stringify({ t: 'exit', code: 0 })); }
    else if (m.t === 'cmd' && host) for (const line of String(m.line).split('\n')) if (COMMANDS.test(line)) host.stdin.write(line + '\n');
  });
  ws.on('close', () => clients.delete(ws));
}
// The terminal: a real pseudo-terminal through a small Python helper (macOS' `script` needs a tty on its own stdin, so it cannot be used here).
const PTY_HELPER = path.join(ROOT, 'server', 'ptyhelper.py');
const python = (() => { for (const c of ['python3', 'python']) { try { if (spawnSync(c, ['-c', 'import pty, termios']).status === 0) return c; } catch {} } return null; })();
function terminal(ws, u) {
  let cwd; try { cwd = inWs(u.searchParams.get('dir') || ''); } catch { cwd = WORKSPACE || os.homedir(); }
  const cols = Math.max(20, +u.searchParams.get('cols') || 100), rows = Math.max(5, +u.searchParams.get('rows') || 16);
  const shell = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/bash';
  const env = { ...process.env, TERM: 'xterm-256color' };
  const out = (d) => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'data', d: typeof d === 'string' ? d : d.toString('utf8') }));
  let proc, ctl = null;
  try {
    if (python) { proc = spawn(python, [PTY_HELPER, String(cols), String(rows), shell], { cwd, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }); ctl = proc.stdio[3]; }
    else if (process.platform === 'linux') proc = spawn('script', ['-qfc', `/bin/sh -c 'stty cols ${cols} rows ${rows} 2>/dev/null; exec ${shell} -i'`, '/dev/null'], { cwd, env });   // util-linux fallback
    else { out('The terminal needs Python 3 (macOS: run "xcode-select --install"; it is part of the Command Line Tools).\r\n'); return ws.close(); }
  } catch (e) { out(`cannot start terminal: ${e.message}\r\n`); return ws.close(); }
  proc.stdout.on('data', out); proc.stderr.on('data', out);
  proc.on('error', (e) => out(`terminal error: ${e.message}\r\n`));
  proc.on('close', () => { if (ws.readyState === 1) { ws.send(JSON.stringify({ t: 'exit' })); ws.close(); } });
  ws.on('message', (data) => {
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.t === 'in' && typeof m.d === 'string') proc.stdin.write(m.d);
    else if (m.t === 'resize' && ctl && Number.isInteger(m.cols) && Number.isInteger(m.rows)) ctl.write(`${m.cols} ${m.rows}\n`);
  });
  ws.on('close', () => { try { proc.kill('SIGHUP'); } catch {} });
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`AVR Lab running at http://localhost:${PORT}`);
  console.log(`workspace: ${WORKSPACE || '(none yet - choose a folder in the app)'}   data: ${DATA}`);
});
process.on('SIGINT', () => { stopHost(); process.exit(0); });
process.on('exit', stopHost);
