// Terminal panel (xterm.js) connected to a real shell on this computer, started in the project folder.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { h } from './util.js';

export class TerminalPanel {
  constructor(root, app) {
    this.root = root; this.app = app; this.dir = ''; this.started = false;
    this.box = h('div', { class: 'termbox' });
    this.bar = h('div', { class: 'termbar' }, h('button', { onclick: () => this.restart() }, '↻ New terminal'), h('button', { onclick: () => this.cd() }, 'cd to project'),
      h('button', { onclick: () => this.type('make\r') }, 'make'), h('button', { onclick: () => this.type('make show\r') }, 'make show'), h('button', { onclick: () => this.type('make clean\r') }, 'make clean'),
      this.label = h('span', { class: 'note', text: '' }));
    root.append(this.bar, this.box);
    this.term = new Terminal({ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12.5, cursorBlink: true, scrollback: 5000, theme: { background: '#14161a' } });
    this.fit = new FitAddon(); this.term.loadAddon(this.fit); this.term.open(this.box);
    this.term.onData((d) => this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: 'in', d })));
    // keep the shell's idea of the window size in sync with the panel (so long lines wrap correctly)
    this.sendSize = () => { if (this.ws?.readyState === 1 && this.term.cols) this.ws.send(JSON.stringify({ t: 'resize', cols: this.term.cols, rows: this.term.rows })); };
    let t; if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => { if (this.box.offsetParent) { try { this.fit.fit(); } catch {} this.sendSize(); } }, 120); }).observe(this.box);
  }
  show() { requestAnimationFrame(() => { try { this.fit.fit(); } catch {} if (!this.started) this.start(); this.term.focus(); }); }
  start() {
    if (!this.app.workspace) { this.term.write('Choose a workspace folder first.\r\n'); return; }
    this.started = true; let cols = 100, rows = 14; try { this.fit.fit(); cols = this.term.cols; rows = this.term.rows; } catch {}
    const ws = new WebSocket(`ws://${location.host}/term?dir=${encodeURIComponent(this.dir)}&cols=${cols}&rows=${rows}`); this.ws = ws;
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'data') this.term.write(m.d); else if (m.t === 'exit') this.term.write('\r\n[shell ended - press "New terminal"]\r\n'); };
    ws.onclose = () => { if (this.ws === ws) this.label.textContent = 'disconnected'; }; ws.onopen = () => { this.label.textContent = 'folder: /' + (this.dir || ''); this.sendSize(); };
  }
  restart() { try { this.ws?.close(); } catch {} this.term.reset(); this.started = false; this.start(); this.term.focus(); }
  setDir(dir) { this.dir = dir || ''; }
  type(cmd) { if (!this.started) this.start(); setTimeout(() => this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: 'in', d: cmd })), this.started ? 0 : 400); this.term.focus(); }
  cd() { this.type(`cd "${this.app.workspace}/${this.dir}" 2>/dev/null && clear\r`); }
}
