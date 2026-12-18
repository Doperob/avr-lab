// File manager for the workspace (your course repo): tree, context menu, workspace chooser.
import { h, api } from './util.js';

const icon = (e, open) => e.type === 'dir' ? (open ? '📂' : '📁') : /\.[ch]$/.test(e.name) ? '🅲' : /^makefile$|\.mk$/i.test(e.name) ? '⚙' : /\.elf$/.test(e.name) ? '▶' : /\.pdf$/.test(e.name) ? '📕' : '▫';
const HIDE = /\.(o|d|map|lst|hex|bin|a)$/;           // build products are hidden unless "show all" is on

export class FileTree {
  constructor(root, app) {
    this.root = root; this.app = app; this.cache = new Map(); this.open = new Set(['']); this.selected = ''; this.showAll = false; this.filter = '';
    this.title = h('div', { class: 'ft-title' }); this.list = h('div', { class: 'ft-list' });
    this.root.append(h('div', { class: 'ft-head' }, this.title, h('div', { class: 'ft-tools' },
      h('button', { title: 'Change the workspace folder', onclick: () => this.chooseWorkspace() }, '📂'), h('button', { title: 'New file in the selected folder', onclick: () => this.newEntry('file') }, '＋📄'),
      h('button', { title: 'New folder', onclick: () => this.newEntry('dir') }, '＋📁'), h('button', { title: 'Refresh', onclick: () => this.refresh() }, '↻'),
      h('label', { class: 'chk', title: 'Also show .o, .map, .lst ... files' }, h('input', { type: 'checkbox', onchange: (e) => { this.showAll = e.target.checked; this.render(); } }), 'all'))), this.list);
    this.menu = h('div', { class: 'ctx', hidden: true }); document.body.append(this.menu); window.addEventListener('click', () => (this.menu.hidden = true));
  }
  async setWorkspace(ws) { this.ws = ws; this.cache.clear(); this.open = new Set(['']); this.title.textContent = ws ? ws.split('/').filter(Boolean).pop() : 'no workspace'; this.title.title = ws || ''; if (ws) { await this.load(''); this.render(); } else this.list.replaceChildren(h('div', { class: 'ft-empty' }, 'Choose the folder of your course repository.', h('br'), h('button', { class: 'primary', onclick: () => this.chooseWorkspace() }, 'Open folder…'))); }
  async load(path) { const r = await api('/api/fs?path=' + encodeURIComponent(path)); this.cache.set(path, r); return r; }
  async refresh() { for (const p of [...this.open]) { try { await this.load(p); } catch { this.open.delete(p); } } this.render(); }
  setActive(file, dir) { this.activeFile = file; this.activeDir = dir; this.render(); }
  render() {
    const rows = [];
    const walk = (path, depth) => {
      const info = this.cache.get(path); if (!info) return;
      for (const e of info.entries) {
        if (!this.showAll && e.type === 'file' && HIDE.test(e.name)) continue;
        const rel = path ? `${path}/${e.name}` : e.name, isOpen = this.open.has(rel);
        const cls = ['ft-row', e.type, rel === this.activeFile ? 'active' : '', rel === this.activeDir ? 'proj' : '', rel === this.selected ? 'sel' : ''].join(' ');
        const row = h('div', { class: cls, style: `padding-left:${6 + depth * 14}px`, title: rel }, h('span', { class: 'ic', text: icon(e, isOpen) }), h('span', { class: 'nm', text: e.name }));
        row.onclick = (ev) => { ev.stopPropagation(); this.click(rel, e, isOpen); }; row.oncontextmenu = (ev) => { ev.preventDefault(); ev.stopPropagation(); this.context(ev, rel, e); }; rows.push(row);
        if (e.type === 'dir' && isOpen) walk(rel, depth + 1);
      }
    };
    walk('', 0); this.list.replaceChildren(...rows); this.list.oncontextmenu = (ev) => { ev.preventDefault(); this.context(ev, '', { type: 'dir', name: '' }); };
  }
  async click(rel, e, wasOpen) {
    this.selected = rel;
    if (e.type === 'dir') {
      if (wasOpen) this.open.delete(rel); else { this.open.add(rel); if (!this.cache.has(rel)) await this.load(rel); }
      this.render(); await this.app.openDir(rel);                     // opens the code of the folder as soon as it is clicked
    } else this.app.openFile(rel);
  }
  context(ev, rel, e) {
    const items = [];
    const dirRel = e.type === 'dir' ? rel : rel.split('/').slice(0, -1).join('/');
    items.push(['New file…', () => this.newEntry('file', dirRel)], ['New folder…', () => this.newEntry('dir', dirRel)]);
    if (rel) items.push(['Rename…', () => this.rename(rel)], ['Duplicate', () => this.duplicate(rel)], ['Delete', () => this.remove(rel, e)]);
    if (e.type === 'dir' && rel) items.push(['Open as project', () => this.app.openDir(rel)]);
    if (/\.elf$/.test(e.name)) items.push(['Run this program', () => this.app.runElf(dirRel, e.name)]);
    this.menu.replaceChildren(...items.map(([t, f]) => h('div', { class: 'ci', onclick: f }, t)));
    this.menu.style.left = Math.min(ev.clientX, window.innerWidth - 180) + 'px'; this.menu.style.top = Math.min(ev.clientY, window.innerHeight - 160) + 'px'; this.menu.hidden = false;
  }
  async newEntry(kind, dir) {
    const base = dir ?? (this.cache.has(this.selected) || !this.selected ? this.selected : this.selected.split('/').slice(0, -1).join('/'));
    const name = prompt(kind === 'dir' ? 'Name of the new folder:' : 'Name of the new file (e.g. p.c):'); if (!name) return;
    const rel = base ? `${base}/${name}` : name;
    try { await api('/api/fsop', { method: 'POST', body: JSON.stringify({ op: kind === 'dir' ? 'mkdir' : 'newfile', path: rel }) }); this.open.add(base); await this.refresh(); if (kind === 'file') this.app.openFile(rel); } catch (e) { this.app.toast(e.message, 'error'); }
  }
  async rename(rel) { const nn = prompt('New name:', rel.split('/').pop()); if (!nn) return; const to = rel.split('/').slice(0, -1).concat(nn).join('/'); try { await api('/api/fsop', { method: 'POST', body: JSON.stringify({ op: 'rename', path: rel, to }) }); await this.refresh(); this.app.pathRenamed?.(rel, to); } catch (e) { this.app.toast(e.message, 'error'); } }
  async duplicate(rel) { const to = prompt('Copy to:', rel + '_copy'); if (!to) return; try { await api('/api/fsop', { method: 'POST', body: JSON.stringify({ op: 'copy', path: rel, to }) }); await this.refresh(); } catch (e) { this.app.toast(e.message, 'error'); } }
  async remove(rel, e) { if (!confirm(`Delete ${e.type === 'dir' ? 'the folder' : 'the file'} "${rel}"${e.type === 'dir' ? ' and everything in it' : ''}? This cannot be undone.`)) return; try { await api('/api/fsop', { method: 'POST', body: JSON.stringify({ op: 'delete', path: rel }) }); await this.refresh(); this.app.pathDeleted?.(rel); } catch (er) { this.app.toast(er.message, 'error'); } }

  // ---- workspace chooser (browse folders on this computer)
  async chooseWorkspace() {
    const st = await api('/api/status'); let cur = st.workspace || st.home;
    const drives = st.wsl ? await api('/api/browse?path=/mnt').then((r) => r.dirs.filter((d) => /^[a-z]$/.test(d))).catch(() => []) : [];
    const dlg = h('dialog', { class: 'wsdlg' }); const pathIn = h('input', { type: 'text', size: 50 }), list = h('div', { class: 'brlist' }), info = h('div', { class: 'note' });
    const go = async (p) => { try { const r = await api('/api/browse?path=' + encodeURIComponent(p)); cur = r.path; pathIn.value = r.path; info.textContent = r.isProject ? `contains code (${r.main || 'makefile'})` : `${r.dirs.length} sub-folders`;
      list.replaceChildren(h('div', { class: 'ci', onclick: () => go(r.parent) }, '⬑ ..'), ...r.dirs.map((d) => h('div', { class: 'ci', onclick: () => go(r.path + '/' + d) }, '📁 ' + d))); } catch (e) { info.textContent = e.message; } };
    pathIn.onkeydown = (e) => { if (e.key === 'Enter') go(pathIn.value); };
    dlg.append(h('h3', { text: 'Open your workspace folder' }), h('div', { class: 'note', text: 'Pick the folder that contains your course folders (01_led, 02_..., makefile, avr_makefile).' }),
      h('div', { class: 'row' }, pathIn, h('button', { onclick: () => go(pathIn.value) }, 'Go')),
      st.wsl ? h('div', { class: 'row' }, 'Windows drives: ', ...drives.map((d) => h('button', { onclick: () => go('/mnt/' + d) }, d.toUpperCase() + ':')), h('span', { class: 'note', text: 'or type a path like C:\\Users\\you\\2026-27-avr' })) : null,
      st.recent?.length ? h('div', { class: 'row' }, 'Recent: ', ...st.recent.slice(0, 4).map((r) => h('button', { onclick: () => go(r), title: r }, r.split('/').pop()))) : null, list, info,
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: async () => { try { await api('/api/workspace', { method: 'POST', body: JSON.stringify({ path: cur }) }); dlg.close(); this.app.workspaceChosen(cur); } catch (e) { this.app.toast(e.message, 'error'); } } }, 'Use this folder'), h('button', { onclick: () => dlg.close() }, 'Cancel')));
    document.body.append(dlg); dlg.addEventListener('close', () => dlg.remove()); dlg.showModal(); go(cur);
  }
}
