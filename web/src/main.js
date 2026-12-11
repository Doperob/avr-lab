import { Bus } from './bus.js';
import { Sim } from './sim.js';
import { Breadboard } from './breadboard.js';
import { LivePanel } from './panel.js';
import { Registers } from './regs.js';
import { Wave } from './wave.js';
import { Disasm, Memory } from './disasm.js';
import { createEditor } from './editor.js';
import { HELP } from './help.js';
import { $, h, api, debounce, toast, hex } from './util.js';

const app = {
  circuit: { version: 1, parts: [], wires: [] },
  toast, project: null, files: {}, active: null, dirty: new Set(), lines: [], bps: new Set(), built: false,
};
const bus = new Bus();
app.sim = new Sim(bus, app);

// ------------------------------------------------------------------ views
const bb = new Breadboard($('#v-board'), app);
const live = new LivePanel($('#v-live'), app);
const regs = new Registers($('#v-regs'), app);
const wave = new Wave($('#v-wave'), app);
const disasm = new Disasm($('#v-disasm'), app);
const mem = new Memory($('#v-mem'), app);
$('#v-help').innerHTML = HELP;
app.bb = bb;

const editor = createEditor($('#editor'), {
  onChange: (text) => { if (app.active) { app.files[app.active] = text; app.dirty.add(app.active); renderTabs(); scheduleSave(); } },
  onRun: () => build(true), onSave: () => saveAll(),
  onBreakpoint: (line) => toggleBreakpointLine(line),
});

// ------------------------------------------------------------------ circuit persistence
const saveCircuit = debounce(() => { if (app.project) fetch(`/api/project/${encodeURIComponent(app.project)}/circuit`, { method: 'PUT', body: JSON.stringify(app.circuit) }); }, 600);
app.circuitChanged = () => { saveCircuit(); app.sim.runEval(); bb.updateLive(app.sim.res || {}); };
app.loadPreset = async (name) => {
  const c = await api(`/api/preset/${name}`);
  app.circuit.parts = c.parts; app.circuit.wires = c.wires; bb.history = []; bb.sel = null; bb.render(); app.circuitChanged();
};

// ------------------------------------------------------------------ files / projects
function renderTabs() {
  const t = $('#filetabs'); t.replaceChildren();
  for (const f of Object.keys(app.files).sort((a, b) => (a === 'p.c' ? -1 : b === 'p.c' ? 1 : a.localeCompare(b))))
    t.append(h('button', { class: (f === app.active ? 'on ' : '') + (app.dirty.has(f) ? 'dirty' : ''), onclick: () => openFile(f) }, f));
}
function openFile(name) {
  if (app.active) app.files[app.active] = editor.getDoc();
  app.active = name; editor.setDoc(app.files[name] ?? ''); renderTabs(); refreshEditorMarks();
}
const scheduleSave = debounce(() => saveAll(), 800);
async function saveAll() {
  if (app.active) app.files[app.active] = editor.getDoc();
  for (const f of [...app.dirty]) {
    await fetch(`/api/project/${encodeURIComponent(app.project)}/file?path=${encodeURIComponent(f)}`, { method: 'PUT', body: app.files[f] });
    app.dirty.delete(f);
  }
  renderTabs();
}
async function loadProject(name) {
  app.sim.bus.stop(); app.built = false; app.lines = []; app.bps.clear();
  const p = await api(`/api/project/${encodeURIComponent(name)}`);
  const circ = p.circuit || await api('/api/preset/course');          // everything is fetched before state is replaced
  app.project = name; app.files = p.files; app.dirty.clear(); localStorage.setItem('avr.project', name);
  app.circuit.parts = circ.parts; app.circuit.wires = circ.wires;
  bb.history = []; bb.sel = null; bb.render(); app.sim.runEval();
  const main = Object.keys(app.files).includes('p.c') ? 'p.c' : Object.keys(app.files).find((f) => f.endsWith('.c')) || Object.keys(app.files)[0];
  app.active = null; if (main) openFile(main); else { editor.setDoc(''); renderTabs(); }
  $('#log-build').textContent = ''; disasm.load(name); setStatus();
}
async function refreshProjects(select) {
  const { projects, examples } = await api('/api/projects'); app.examples = examples;
  const sel = $('#projectSel'); sel.replaceChildren(...projects.map((p) => h('option', { value: p, selected: p === select }, p)));
  return projects;
}
$('#projectSel').onchange = (e) => loadProject(e.target.value);
$('#newBtn').onclick = () => {
  let nameIn, fromSel;
  const dlg = h('dialog', {}, h('h3', { text: 'New project' }),
    h('div', { class: 'row' }, 'Name ', nameIn = h('input', { type: 'text', value: 'my_project' })),
    h('div', { class: 'row' }, 'Start from ', fromSel = h('select', {}, h('option', { value: '' }, 'empty LED blink'), ...(app.examples || []).map((x) => h('option', { value: x }, 'example: ' + x)))),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: async () => { try { await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: nameIn.value, from: fromSel.value || undefined }) }); dlg.close(); await refreshProjects(nameIn.value); loadProject(nameIn.value); } catch (e) { toast(e.message, 'error'); } } }, 'Create'), h('button', { onclick: () => dlg.close() }, 'Cancel')));
  document.body.append(dlg); dlg.addEventListener('close', () => dlg.remove()); dlg.showModal();
};

// ------------------------------------------------------------------ build + diagnostics
const logBuild = $('#log-build');
async function build(thenRun) {
  if (!app.project) return;
  await saveAll();
  $('#runBtn').disabled = true; logBuild.textContent = 'Building…';
  let r;
  try { r = await api(`/api/project/${encodeURIComponent(app.project)}/build`, { method: 'POST' }); } catch (e) { toast(e.message, 'error'); $('#runBtn').disabled = false; return; }
  $('#runBtn').disabled = false;
  logBuild.replaceChildren();
  const add = (cls, text, onclick) => logBuild.append(h('div', { class: 'row ' + cls + (onclick ? ' link' : ''), onclick, text }));
  const dg = r.diagnostics || [];
  for (const d of dg) add(d.severity === 'error' ? 'e' : d.severity === 'warning' ? 'w' : 'i', `${d.file}:${d.line}: ${d.severity}: ${d.message}`, d.file && app.files[d.file] != null ? () => { openFile(d.file); editor.view.dispatch({ selection: { anchor: editor.view.state.doc.line(Math.min(d.line, editor.view.state.doc.lines)).from }, scrollIntoView: true }); editor.view.focus(); } : null);
  logBuild.append(h('div', { class: 'row d', text: (r.log || '').split('\n').filter((l) => !/^\S+:\d+:\d+: (warning|error|note)/.test(l)).join('\n') }));
  add(r.ok ? 'ok' : 'e', r.ok ? '✔ build succeeded' : '✘ build failed');
  showBottom('build');
  const here = dg.filter((d) => d.file === app.active); editor.setDiagnostics(here);
  app.built = r.ok; app.lines = (r.lines || []).filter((l) => l.file.endsWith('.c') || l.file.endsWith('.h'));
  if (r.ok) {
    disasm.load(app.project); refreshEditorMarks(); sendBreakpoints();
    if (thenRun) app.sim.start();
  }
}
$('#runBtn').onclick = () => build(true);

// ------------------------------------------------------------------ breakpoints / current line
const rowsFor = (file, line) => app.lines.filter((r) => r.file === file && r.line === line);
function addrForLine(line) {
  const f = app.active; if (!f) return null;
  for (let l = line; l < line + 8; l++) { const rs = rowsFor(f, l); if (rs.length) return Math.min(...rs.map((r) => r.addr)); }
  return null;
}
function toggleBreakpointLine(line) {
  if (!app.built) return toast('Build first - breakpoints need the line table of the compiled program.', 'warn');
  const a = addrForLine(line); if (a == null) return toast('No code on this line.', 'warn');
  toggleBreakpointAddr(a);
}
app.toggleBreakpointAddr = (a) => { app.bps.has(a) ? app.bps.delete(a) : app.bps.add(a); refreshEditorMarks(); sendBreakpoints(); };
app.breakpointAddrs = () => [...app.bps];
function sendBreakpoints() { if (app.sim.status.st !== 'stopped') { app.sim.send('bpclear'); for (const a of app.bps) app.sim.send('bp ' + a.toString(16)); } disasm.markBreakpoints(app.bps); }
function lineOfAddr(pc) {
  let best = null; for (const r of app.lines) if (r.addr <= pc && (!best || r.addr >= best.addr)) best = r;
  return best;
}
function refreshEditorMarks() {
  const lines = new Set(); for (const a of app.bps) { const r = app.lines.find((x) => x.addr === a); if (r && r.file === app.active) lines.add(r.line); }
  editor.setBreakpointLines(lines); disasm.markBreakpoints(app.bps);
}
let lastMark = null;
function markPc(st, pc) {
  const key = st === 'paused' ? 'p' + pc : 'r';
  if (key === lastMark) return; lastMark = key;
  if (st !== 'paused') { editor.setCurrentLine(0); disasm.mark(-1); return; }
  disasm.mark(pc, !$('#v-disasm').hidden);
  const r = lineOfAddr(pc);
  if (r) { if (r.file !== app.active && app.files[r.file] != null) openFile(r.file); editor.setCurrentLine(r.line); }
}

// ------------------------------------------------------------------ run controls
const playBtn = $('#playBtn'), stepBtn = $('#stepBtn'), resetBtn = $('#resetBtn');
playBtn.onclick = () => { const st = app.sim.status.st; if (st === 'run' || st === 'sleep') app.sim.pause(); else app.sim.run(); };
stepBtn.onclick = () => app.sim.step(1);
resetBtn.onclick = () => app.sim.reset();
$('#speedSel').onchange = (e) => app.sim.setSpeed(+e.target.value);
window.addEventListener('keydown', (e) => { if (e.key === 'F5' && !playBtn.disabled) { e.preventDefault(); playBtn.click(); } else if (e.key === 'F10' && !stepBtn.disabled) { e.preventDefault(); stepBtn.click(); } });
function setStatus() {
  const s = app.sim.status, f = app.sim.freq;
  const names = { stopped: 'stopped', run: 'running', sleep: 'sleeping', paused: 'paused', done: 'CPU halted', crashed: 'crashed' };
  $('#status').textContent = `${names[s.st] || s.st}${s.st !== 'stopped' ? ` · ${(s.cyc / f).toFixed(3)} s · PC 0x${hex(s.pc, 4)}` : ''}`;
  const alive = s.st !== 'stopped';
  playBtn.disabled = !alive || s.st === 'done' || s.st === 'crashed'; stepBtn.disabled = !alive; resetBtn.disabled = !alive;
  playBtn.textContent = s.st === 'run' || s.st === 'sleep' ? '⏸ Pause' : '▶ Continue';
}
app.sim.on('status', (s) => { setStatus(); markPc(s.st, s.pc); });
app.sim.on('blocked', () => { toast('The ATmega is not powered correctly - see "Circuit checks".', 'error'); showBottom('checks'); setStatus(); });
app.sim.on('end', (m) => toast(m.why, 'warn'));
app.sim.on('fatal', (m) => toast(m.msg, 'error'));
app.sim.on('encoder', (id, dir) => bb.rotateKnob(id, dir));

// ------------------------------------------------------------------ messages + checks
const msgs = new Map();
app.sim.on('warn', (m) => {
  const key = m.k + m.msg, e = msgs.get(key) || { n: 0, m }; e.n++; e.last = m.cyc; msgs.set(key, e); drawMsgs();
});
app.sim.on('hello', () => { msgs.clear(); drawMsgs(); });
function drawMsgs() {
  const box = $('#log-msgs'); box.replaceChildren(...[...msgs.values()].map((e) => h('div', { class: 'row ' + (/^lcd-(tas|pw|tcyc)/.test(e.m.k) ? 'w' : 'i'), text: `[${(e.last / app.sim.freq).toFixed(4)} s] ${e.m.msg}${e.n > 1 ? `  (×${e.n})` : ''}` })));
  const b = $('#msgBadge'); b.textContent = msgs.size; b.className = 'badge' + (msgs.size ? ' show warn' : '');
}
let lastChk = '';
function drawChecks(res) {
  const w = res?.warnings || []; const key = JSON.stringify(w.map((x) => x.k + x.sev));
  if (key === lastChk) return; lastChk = key;
  $('#log-checks').replaceChildren(...(w.length ? w.map((x) => h('div', { class: 'row ' + (x.sev === 'error' ? 'e' : x.sev === 'warn' ? 'w' : 'i'), text: (x.sev === 'error' ? '✘ ' : x.sev === 'warn' ? '⚠ ' : 'ℹ ') + x.msg })) : [h('div', { class: 'row ok', text: '✔ no problems found in the circuit' })]));
  const b = $('#chkBadge'), errs = w.filter((x) => x.sev === 'error').length;
  b.textContent = w.length; b.className = 'badge' + (w.length ? ' show ' + (errs ? 'err' : 'warn') : '');
}
let lastLive = 0;
app.sim.on('eval', (res) => { drawChecks(res); const n = performance.now(); if (n - lastLive > 30) { lastLive = n; bb.updateLive(res); } });

// ------------------------------------------------------------------ tabs / layout
function showBottom(t) { for (const b of $('#bottomTabs').children) b.classList.toggle('on', b.dataset.t === t); for (const n of ['build', 'msgs', 'checks']) $('#log-' + n).hidden = n !== t; }
for (const b of $('#bottomTabs').children) b.onclick = () => showBottom(b.dataset.t);
function showTab(t) {
  for (const b of $('#tabs').children) b.classList.toggle('on', b.dataset.t === t);
  for (const v of $('#views').children) v.hidden = v.id !== 'v-' + t;
  localStorage.setItem('avr.tab', t);
  if (t === 'regs') regs.draw();
  if (t === 'mem') mem.read();
  if (t === 'disasm') disasm.mark(app.sim.status.pc, app.sim.status.st === 'paused');
}
for (const b of $('#tabs').children) b.onclick = () => showTab(b.dataset.t);
{ // splitter
  const sp = $('#splitter'), left = $('#left'); let drag = false;
  sp.onmousedown = () => { drag = true; document.body.style.userSelect = 'none'; };
  window.addEventListener('mouseup', () => { drag = false; document.body.style.userSelect = ''; });
  window.addEventListener('mousemove', (e) => { if (drag) left.style.width = Math.min(window.innerWidth - 420, Math.max(320, e.clientX)) + 'px'; });
}

// ------------------------------------------------------------------ animation loop
let tPrev = performance.now();
function frame(t) {
  const dt = Math.min(0.1, (t - tPrev) / 1000); tPrev = t;
  app.sim.tick(dt); live.animate();
  if (!$('#v-wave').hidden) wave.draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { if (!$('#v-regs').hidden && ['paused', 'run', 'sleep'].includes(app.sim.status.st)) regs.draw(); }, 250);

// ------------------------------------------------------------------ boot
(async function boot() {
  try {
    const st = await api('/api/status');
    const msgsTool = [];
    if (!st.tools.gcc) msgsTool.push('avr-gcc not found (run ./setup.sh)');
    if (!st.host) msgsTool.push('simhost not built (run ./setup.sh)');
    $('#toolsStatus').textContent = msgsTool.join(' · ');
    const { presets } = await api('/api/presets'); bb.fillPresets(presets);
    const projects = await refreshProjects(localStorage.getItem('avr.project'));
    const want = projects.includes(localStorage.getItem('avr.project')) ? localStorage.getItem('avr.project') : projects[0];
    if (want) { $('#projectSel').value = want; await loadProject(want); }
    else { await app.loadPreset('course'); }
  } catch (e) { toast('Startup failed: ' + e.message, 'error'); }
  showTab(localStorage.getItem('avr.tab') || 'board'); setStatus(); drawChecks(app.sim.res);
})();
window.avrlab = app; // for debugging in the browser console
