import { Bus } from './bus.js';
import { Sim } from './sim.js';
import { Breadboard } from './breadboard.js';
import { LivePanel } from './panel.js';
import { Registers } from './regs.js';
import { Wave } from './wave.js';
import { Disasm, Memory } from './disasm.js';
import { createEditor } from './editor.js';
import { FileTree } from './files.js';
import { TerminalPanel } from './terminal.js';
import { LcdScreen } from './lcdview.js';
import { HELP } from './help.js';
import { $, h, api, debounce, toast, hex } from './util.js';

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.split('/').pop();
const joinRel = (d, f) => { const out = []; for (const part of (d ? `${d}/${f}` : f).split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); } return out.join('/'); };
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };

const app = { circuit: { version: 1, parts: [], wires: [] }, toast, workspace: null, dir: null, dirInfo: null, tabs: new Map(), active: null, lines: [], bps: new Set(), built: false, examples: [] };
const bus = new Bus(); app.sim = new Sim(bus, app);
const lcdScreen = new LcdScreen(4);

// ------------------------------------------------------------------ views
const bb = new Breadboard($('#v-board'), app); app.bb = bb;
const live = new LivePanel($('#v-live'), app, lcdScreen);
const regs = new Registers($('#v-regs'), app);
const wave = new Wave($('#v-wave'), app);
const disasm = new Disasm($('#v-disasm'), app);
const mem = new Memory($('#v-mem'), app);
const tree = new FileTree($('#filetree'), app); app.tree = tree;
const term = new TerminalPanel($('#log-term'), app);
$('#v-help').innerHTML = HELP;
const editor = createEditor($('#editor'), {
  onChange: (text) => { const t = app.tabs.get(app.active); if (t) { t.text = text; t.dirty = true; renderTabs(); scheduleSave(); } },
  onRun: () => runClicked(), onSave: () => saveAll(), onBreakpoint: (line) => toggleBreakpointLine(line),
});

// ------------------------------------------------------------------ workspace
app.workspaceChosen = async (ws) => {
  app.workspace = ws; app.tabs.clear(); app.active = null; app.dir = null; editor.setDoc(''); renderTabs(); setText($('#wsName'), ws.split('/').filter(Boolean).pop() || ws); $('#wsBtn').title = ws;
  await tree.setWorkspace(ws); term.restart?.call(term);
  const last = localStorage.getItem('avr.lastdir:' + ws); if (last) { try { await app.openDir(last, true); } catch {} }
};
$('#wsBtn').onclick = () => tree.chooseWorkspace();

// ------------------------------------------------------------------ files / tabs
function renderTabs() {
  const t = $('#filetabs'); t.replaceChildren();
  for (const [p, f] of app.tabs) t.append(h('button', { class: (p === app.active ? 'on ' : '') + (f.dirty ? 'dirty' : ''), title: p, onclick: () => openFile(p) }, baseOf(p), ' ', h('span', { class: 'x', title: 'close', onclick: (e) => { e.stopPropagation(); closeTab(p); } }, '×')));
}
function closeTab(p) { app.tabs.delete(p); if (app.active === p) { const next = [...app.tabs.keys()].pop(); app.active = null; next ? openFile(next) : (editor.setDoc(''), renderTabs()); } else renderTabs(); }
async function openFile(rel) {
  if (app.active && app.tabs.has(app.active)) app.tabs.get(app.active).text = editor.getDoc();
  if (!app.tabs.has(rel)) { try { const r = await api('/api/file?path=' + encodeURIComponent(rel)); app.tabs.set(rel, { text: r.text, dirty: false }); } catch (e) { toast(`${baseOf(rel)}: ${e.message}`, 'warn'); return; } }
  app.active = rel; editor.setDoc(app.tabs.get(rel).text); renderTabs();
  const d = dirOf(rel); if (d !== app.dir && /\.(c|h)$|makefile/i.test(baseOf(rel))) await setProjectDir(d, true);
  tree.setActive(rel, app.dir); refreshEditorMarks();
}
app.openFile = openFile;
app.openDir = async (rel, silent) => {
  const info = await api('/api/fs?path=' + encodeURIComponent(rel)); tree.cache.set(rel, info); if (rel) tree.open.add(rel);
  if (!info.isProject) { tree.selected = rel; tree.render(); return; }
  await setProjectDir(rel, true);
  if (info.main) await openFile(rel ? `${rel}/${info.main}` : info.main); else tree.setActive(null, rel);
  localStorage.setItem('avr.lastdir:' + app.workspace, rel); void silent;
};
app.pathRenamed = (from) => { for (const p of [...app.tabs.keys()]) if (p === from || p.startsWith(from + '/')) closeTab(p); };
app.pathDeleted = app.pathRenamed;
const scheduleSave = debounce(() => saveAll(), 800);
async function saveAll() {
  if (app.active && app.tabs.has(app.active)) app.tabs.get(app.active).text = editor.getDoc();
  for (const [p, f] of app.tabs) if (f.dirty) { await fetch(`/api/file?path=${encodeURIComponent(p)}`, { method: 'PUT', body: f.text }); f.dirty = false; }
  renderTabs();
}

// ------------------------------------------------------------------ project (the folder that is built and simulated)
function boardForDir(d) {
  const m = /^(\d+)/.exec(baseOf(d || '')); if (!m) return '05-lcd'; const n = +m[1];
  return n <= 3 ? '01-grundaufbau' : n <= 6 ? '02-taster' : n <= 10 ? '03-drehgeber' : n === 11 ? '04-servo' : n <= 14 ? '05-lcd' : '06-motor';
}
async function setProjectDir(dir) {
  if (dir === app.dir) return;
  app.sim.stop(); app.dir = dir; app.built = false; app.lines = []; app.bps.clear(); app.dirInfo = tree.cache.get(dir) || await api('/api/fs?path=' + encodeURIComponent(dir)); tree.cache.set(dir, app.dirInfo);
  fillPrograms(); term.setDir(dir); if (term.started) term.cd();
  let circ = await api('/api/circuit?dir=' + encodeURIComponent(dir)).catch(() => null);
  if (!circ?.parts) circ = await api('/api/board?kind=preset&id=' + boardForDir(dir));
  app.circuit.parts = circ.parts; app.circuit.wires = circ.wires; bb.history = []; bb.sel = null; bb.render(); app.sim.runEval();
  disasm.reset(); setStatus(true);
}
function fillPrograms() {
  const sel = $('#progSel'), prev = sel.value; sel.replaceChildren(h('option', { value: '__build__' }, 'build my code (p.c)'));
  for (const e of app.dirInfo?.elfs || []) sel.append(h('option', { value: e }, e === 's.elf' ? 's.elf – lecturer solution' : e + ' (existing program)'));
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : '__build__';
}

// ------------------------------------------------------------------ build + run
const logBuild = $('#log-build');
async function build() {
  if (!app.dir && app.dir !== '') return toast('Open a folder with code first.', 'warn');
  await saveAll(); $('#buildBtn').disabled = $('#runBtn').disabled = true; logBuild.textContent = 'Building…'; showBottom('build');
  let r; try { r = await api('/api/build', { method: 'POST', body: JSON.stringify({ dir: app.dir }) }); } catch (e) { toast(e.message, 'error'); $('#buildBtn').disabled = $('#runBtn').disabled = false; return null; }
  $('#buildBtn').disabled = $('#runBtn').disabled = false; logBuild.replaceChildren();
  const add = (cls, text, onclick) => logBuild.append(h('div', { class: 'row ' + cls + (onclick ? ' link' : ''), onclick, text }));
  for (const d of r.diagnostics || []) {
    const rel = d.file ? joinRel(app.dir, d.file) : '';
    add(d.severity === 'error' ? 'e' : d.severity === 'warning' ? 'w' : 'i', `${d.file}:${d.line}: ${d.severity}: ${d.message}`, rel ? async () => { await openFile(rel); editor.view.dispatch({ selection: { anchor: editor.view.state.doc.line(Math.min(d.line, editor.view.state.doc.lines)).from }, scrollIntoView: true }); editor.view.focus(); } : null);
  }
  logBuild.append(h('div', { class: 'row d', text: (r.log || '').split('\n').filter((l) => !/^\S+:\d+:\d+: (warning|error|note)/.test(l)).join('\n') }));
  add(r.ok ? 'ok' : 'e', r.ok ? '✔ build succeeded' : '✘ build failed');
  const here = (r.diagnostics || []).filter((d) => d.file && joinRel(app.dir, d.file) === app.active); editor.setDiagnostics(here);
  if (r.ok) { app.built = true; app.lines = r.lines.filter((l) => /\.[ch]$/.test(l.file)); app.dirInfo = await tree.load(app.dir); fillPrograms(); $('#progSel').value = '__build__'; await disasm.load(app.dir, r.elf); refreshEditorMarks(); sendBreakpoints(); await tree.refresh(); }
  return r;
}
async function runElf(dir, name) {
  try {
    if (dir !== app.dir) await setProjectDir(dir);
    const r = await api('/api/load', { method: 'POST', body: JSON.stringify({ dir, elf: name }) });
    app.built = true; app.lines = r.lines; await disasm.load(dir, name); refreshEditorMarks(); sendBreakpoints(); app.sim.start();
  } catch (e) { toast(e.message, 'error'); }
}
app.runElf = runElf;
async function runClicked() {
  const sel = $('#progSel').value;
  if (sel === '__build__') { const r = await build(); if (r?.ok) app.sim.start(); } else runElf(app.dir, sel);
}
$('#buildBtn').onclick = () => build(); $('#runBtn').onclick = () => runClicked();

// ------------------------------------------------------------------ breakpoints / current line
const rowsFor = (file, line) => app.lines.filter((r) => r.file === file && r.line === line);
function addrForLine(line) { const f = app.active && baseOf(app.active); if (!f) return null; for (let l = line; l < line + 8; l++) { const rs = rowsFor(f, l); if (rs.length) return Math.min(...rs.map((r) => r.addr)); } return null; }
function toggleBreakpointLine(line) {
  if (!app.built) return toast('Build (or load a program) first - breakpoints need its line table.', 'warn');
  const a = addrForLine(line); if (a == null) return toast('No code on this line.', 'warn'); app.toggleBreakpointAddr(a);
}
app.toggleBreakpointAddr = (a) => { app.bps.has(a) ? app.bps.delete(a) : app.bps.add(a); refreshEditorMarks(); sendBreakpoints(); };
app.breakpointAddrs = () => [...app.bps];
function sendBreakpoints() { if (app.sim.status.st !== 'stopped') { app.sim.send('bpclear'); for (const a of app.bps) app.sim.send('bp ' + a.toString(16)); } disasm.markBreakpoints(app.bps); }
function lineOfAddr(pc) { let best = null; for (const r of app.lines) if (r.addr <= pc && (!best || r.addr >= best.addr)) best = r; return best; }
function refreshEditorMarks() { const lines = new Set(); for (const a of app.bps) { const r = app.lines.find((x) => x.addr === a); if (r && app.active && r.file === baseOf(app.active)) lines.add(r.line); } editor.setBreakpointLines(lines); disasm.markBreakpoints(app.bps); }
let lastMark = null;
function markPc(st, pc) {
  const key = st === 'paused' ? 'p' + pc : 'r'; if (key === lastMark) return; lastMark = key;
  if (st !== 'paused') { editor.setCurrentLine(0); disasm.mark(-1); return; }
  disasm.mark(pc, !$('#v-disasm').hidden);
  const r = lineOfAddr(pc); if (r) { const rel = app.dir ? `${app.dir}/${r.file}` : r.file; if (app.tabs.has(rel) && rel !== app.active) openFile(rel); if (rel === app.active) editor.setCurrentLine(r.line); }
}

// ------------------------------------------------------------------ run controls (optimistic state: the button always reacts at once)
const playBtn = $('#playBtn'), stepBtn = $('#stepBtn'), resetBtn = $('#resetBtn'), stopBtn = $('#stopBtn');
playBtn.onclick = () => app.sim.toggle();
stepBtn.onclick = () => app.sim.step(1); resetBtn.onclick = () => app.sim.reset(); stopBtn.onclick = () => app.sim.stop();
$('#speedSel').onchange = (e) => app.sim.setSpeed(+e.target.value);
function setStatus() {
  const s = app.sim.status, f = app.sim.freq, names = { stopped: 'stopped', run: 'running', sleep: 'sleeping', paused: 'paused', done: 'CPU halted', crashed: 'crashed' };
  setText($('#status'), `${names[s.st] || s.st}${s.st !== 'stopped' ? ` · ${(s.cyc / f).toFixed(3)} s · PC 0x${hex(s.pc, 4)}` : ''}`);
  const alive = s.st !== 'stopped', fin = s.st === 'done' || s.st === 'crashed';
  playBtn.disabled = !alive || fin; stepBtn.disabled = !alive || fin; resetBtn.disabled = !alive; stopBtn.disabled = !alive;
  const running = app.sim.isRunning(); setText(playBtn, running ? '⏸ Pause' : '▶ Continue'); playBtn.classList.toggle('paused', alive && !running && !fin);
}
app.sim.on('status', (s) => { setStatus(); markPc(s.st, s.pc); });
app.sim.on('blocked', () => { toast('The ATmega is not powered correctly - see "Circuit checks".', 'error'); showBottom('checks'); setStatus(); });
app.sim.on('end', (m) => toast(m.why, 'warn')); app.sim.on('fatal', (m) => toast(m.msg, 'error')); app.sim.on('encoder', (id, dir) => bb.rotateKnob(id, dir));
function typing(t) { return /INPUT|TEXTAREA|SELECT/.test(t?.tagName || '') || t?.closest?.('.cm-editor, .xterm, dialog'); }
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && bb.mode === 'edit' && !t0(e)) { bb.setMode('interact'); e.preventDefault(); }
  else if (e.key === ' ' && !typing(e.target) && !playBtn.disabled) { e.preventDefault(); app.sim.toggle(); }
  else if (e.key === 'F5' && !playBtn.disabled) { e.preventDefault(); app.sim.toggle(); }
  else if (e.key === 'F10' && !stepBtn.disabled) { e.preventDefault(); app.sim.step(1); }
});
function t0(e) { return e.target?.closest?.('.cm-editor, .xterm, dialog'); }
document.addEventListener('click', (e) => { const b = e.target.closest?.('button'); if (b && !b.closest('dialog, .xterm')) b.blur(); });   // so that Space always means pause/continue

// ------------------------------------------------------------------ boards (script boards + my boards)
async function refreshBoards() { const b = await api('/api/boards'); app.boardList = b; bb.fillBoards(b); }
app.circuitChanged = () => { saveCircuit(); app.sim.runEval(); bb.updateLive(app.sim.res || {}); };
const saveCircuit = debounce(() => { if (app.dir != null) fetch(`/api/circuit?dir=${encodeURIComponent(app.dir)}`, { method: 'PUT', body: JSON.stringify({ parts: app.circuit.parts, wires: app.circuit.wires }) }); }, 600);
app.loadBoard = async (kind, id) => {
  const c = await api(`/api/board?kind=${kind}&id=${encodeURIComponent(id)}`); bb.snapshot();
  app.circuit.parts = c.parts; app.circuit.wires = c.wires; bb.sel = null; bb.render(); bb.renderProps(); app.circuitChanged(); toast(`Board loaded: ${c.name || id}`);
};
app.saveBoardDialog = async () => {
  const name = prompt('Name for this board (saved in ~/.avrlab/boards):', 'my board'); if (!name) return;
  const description = prompt('Short description (optional):', '') || '';
  await api(`/api/board?kind=user&id=${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify({ name, description, parts: app.circuit.parts, wires: app.circuit.wires }) });
  await refreshBoards(); toast(`Board "${name}" saved. Load it any time from the Boards menu.`);
};
app.deleteBoardDialog = async () => {
  const list = app.boardList?.user || []; if (!list.length) return toast('You have no saved boards yet.', 'info');
  const dlg = h('dialog', {}, h('h3', { text: 'Delete one of my boards' }), ...list.map((b) => h('div', { class: 'row' }, h('span', { text: b.name, style: 'flex:1' }), h('button', { onclick: async () => { if (confirm(`Delete board "${b.name}"?`)) { await api(`/api/board?kind=user&id=${encodeURIComponent(b.id)}`, { method: 'DELETE' }); dlg.close(); refreshBoards(); } } }, 'Delete'))), h('div', { class: 'row' }, h('button', { onclick: () => dlg.close() }, 'Close')));
  document.body.append(dlg); dlg.addEventListener('close', () => dlg.remove()); dlg.showModal();
};

// ------------------------------------------------------------------ messages + checks
const msgs = new Map();
app.sim.on('warn', (m) => { const key = m.k + m.msg, e = msgs.get(key) || { n: 0, m }; e.n++; e.last = m.cyc; msgs.set(key, e); drawMsgs(); });
app.sim.on('hello', () => { msgs.clear(); drawMsgs(); });
function drawMsgs() {
  $('#log-msgs').replaceChildren(...[...msgs.values()].map((e) => h('div', { class: 'row ' + (/^lcd-(tas|pw|tcyc|busy)/.test(e.m.k) ? 'w' : 'i'), text: `[${(e.last / app.sim.freq).toFixed(4)} s] ${e.m.msg}${e.n > 1 ? `  (×${e.n})` : ''}` })));
  const b = $('#msgBadge'); b.textContent = msgs.size; b.className = 'badge' + (msgs.size ? ' show warn' : '');
}
let lastChk = '';
function drawChecks(res) {
  const w = res?.warnings || [], key = JSON.stringify(w.map((x) => x.k + x.sev)); if (key === lastChk) return; lastChk = key;
  $('#log-checks').replaceChildren(...(w.length ? w.map((x) => h('div', { class: 'row ' + (x.sev === 'error' ? 'e' : x.sev === 'warn' ? 'w' : 'i'), text: (x.sev === 'error' ? '✘ ' : x.sev === 'warn' ? '⚠ ' : 'ℹ ') + x.msg })) : [h('div', { class: 'row ok', text: '✔ no problems found in the circuit' })]));
  const b = $('#chkBadge'), errs = w.filter((x) => x.sev === 'error').length; b.textContent = w.length; b.className = 'badge' + (w.length ? ' show ' + (errs ? 'err' : 'warn') : '');
}
let lastLive = 0; app.sim.on('eval', (res) => { drawChecks(res); const n = performance.now(); if (n - lastLive > 30) { lastLive = n; bb.updateLive(res); } });

// ------------------------------------------------------------------ tabs / layout
function showBottom(t) { for (const b of $('#bottomTabs').children) b.classList.toggle('on', b.dataset.t === t); for (const n of ['term', 'build', 'msgs', 'checks']) $('#log-' + n).hidden = n !== t; localStorage.setItem('avr.btab', t); if (t === 'term') term.show(); }
for (const b of $('#bottomTabs').children) b.onclick = () => showBottom(b.dataset.t);
function showTab(t) {
  for (const b of $('#tabs').children) b.classList.toggle('on', b.dataset.t === t);
  const both = t === 'both'; $('#views').classList.toggle('split', both);
  for (const v of $('#views').children) v.hidden = both ? !['v-board', 'v-live'].includes(v.id) : v.id !== 'v-' + t;
  localStorage.setItem('avr.tab', t);
  if (t === 'regs') regs.draw(); if (t === 'mem') mem.read(); if (t === 'disasm') disasm.mark(app.sim.status.pc, app.sim.status.st === 'paused');
}
for (const b of $('#tabs').children) b.onclick = () => showTab(b.dataset.t);
function dragSplit(handle, apply) { let drag = false; handle.onmousedown = () => { drag = true; document.body.style.userSelect = 'none'; }; window.addEventListener('mouseup', () => { drag = false; document.body.style.userSelect = ''; }); window.addEventListener('mousemove', (e) => { if (drag) apply(e); }); }
dragSplit($('#split1'), (e) => { $('#sidebar').style.width = Math.min(480, Math.max(140, e.clientX)) + 'px'; });
dragSplit($('#splitter'), (e) => { const x = e.clientX - $('#sidebar').offsetWidth - 10; $('#left').style.width = Math.min(window.innerWidth - 520, Math.max(300, x)) + 'px'; try { term.fit.fit(); } catch {} });

// ------------------------------------------------------------------ animation loop
let tPrev = performance.now(), tLcd = 0;
function frame(t) {
  const dt = Math.min(0.1, (t - tPrev) / 1000); tPrev = t;
  app.sim.tick(dt); live.animate();
  if (t - tLcd > 80) { tLcd = t; live.update(); }
  bb.animate(app.sim, lcdScreen);
  if (!$('#v-wave').hidden) wave.draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { if (!$('#v-regs').hidden && ['paused', 'run', 'sleep'].includes(app.sim.status.st)) regs.draw(); }, 250);

// ------------------------------------------------------------------ boot
(async function boot() {
  try {
    const st = await api('/api/status'), problems = [];
    if (!st.tools.gcc) problems.push('avr-gcc not found (run ./setup.sh)'); if (!st.host) problems.push('simhost not built (run ./setup.sh)');
    setText($('#toolsStatus'), problems.join(' · '));
    await refreshBoards();
    if (st.workspace) await app.workspaceChosen(st.workspace); else { await tree.setWorkspace(null); tree.chooseWorkspace(); }
    if (!app.dir && app.dir !== '') { const c = await api('/api/board?kind=preset&id=05-lcd'); app.circuit.parts = c.parts; app.circuit.wires = c.wires; bb.render(); app.sim.runEval(); }
  } catch (e) { toast('Startup failed: ' + e.message, 'error'); }
  showTab(localStorage.getItem('avr.tab') || 'board'); showBottom(localStorage.getItem('avr.btab') || 'term'); setStatus(); drawChecks(app.sim.res);
})();
window.avrlab = app;
