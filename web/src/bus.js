import { Emitter } from './util.js';
// WebSocket link to the local server (which owns the simhost process); auto-reconnects.
export class Bus extends Emitter {
  constructor() { super(); this.queue = []; this.connect(); }
  connect() {
    const ws = new WebSocket(`ws://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => { this.emit('open'); for (const m of this.queue.splice(0)) ws.send(m); };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } this.emit('msg', m); this.emit(m.t, m); };
    ws.onclose = () => { this.emit('close'); setTimeout(() => this.connect(), 1000); };
  }
  raw(obj) { const s = JSON.stringify(obj); if (this.ws.readyState === 1) this.ws.send(s); else this.queue.push(s); }
  cmd(line) { this.raw({ t: 'cmd', line }); }
  load() { this.raw({ t: 'load' }); }
  stop() { this.raw({ t: 'stop' }); }
}
