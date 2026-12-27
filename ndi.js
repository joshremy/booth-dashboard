// NDI video for the dashboard.
// bin/ndi-bridge (see ndi/ndi-bridge.c) receives NDI and outputs JPEG frames; this module
// shares one bridge per stream between all viewers and pushes frames to browsers over a
// small built-in WebSocket (/ndi-ws), so many video tiles don't exhaust browser connections.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { Tracker } = require('./tracker');

// The standalone app keeps the helper in its Contents/MacOS folder and passes its path in NDI_BRIDGE.
const BRIDGE = process.env.NDI_BRIDGE || path.join(__dirname, 'bin', 'ndi-bridge');
const TEST_SOURCE = { name: 'Booth Dashboard Test Pattern', id: '__test__', test: true };

const PRESETS = {
  low: { width: 640, fps: 10, quality: 0.6, bandwidth: 'lowest' },
  medium: { width: 960, fps: 20, quality: 0.7, bandwidth: 'highest' },
  high: { width: 1280, fps: 30, quality: 0.8, bandwidth: 'highest' },
};

// ------------------------------------------------------------------ library lookup
function findLibrary(configured) {
  const c = [];
  if (configured) c.push(configured);
  for (const v of ['NDI_RUNTIME_DIR_V6', 'NDI_RUNTIME_DIR_V5']) if (process.env[v]) c.push(path.join(process.env[v], 'libndi.dylib'));
  c.push(
    '/Library/NDI SDK for Apple/lib/macOS/libndi.dylib',
    '/Library/NDI SDK for macOS/lib/macOS/libndi.dylib',
    '/Library/NDI Advanced SDK for Apple/lib/macOS/libndi_advanced.dylib',
    '/usr/local/lib/libndi.dylib',
    '/usr/local/lib/libndi.6.dylib',
    '/usr/local/lib/libndi.5.dylib',
    '/opt/homebrew/lib/libndi.dylib'
  );
  for (const p of c) if (p && fs.existsSync(p)) return p;
  // NDI Tools / other NDI apps bundle the runtime inside their .app
  try {
    for (const app of fs.readdirSync('/Applications')) {
      const dirs = [path.join('/Applications', app)];
      if (!app.endsWith('.app')) {
        try { for (const sub of fs.readdirSync(dirs[0])) if (sub.endsWith('.app')) dirs.push(path.join(dirs[0], sub)); } catch {}
      }
      for (const d of dirs) {
        const fw = path.join(d, 'Contents', 'Frameworks');
        let files = [];
        try { files = fs.readdirSync(fw); } catch { continue; }
        const lib = files.find((f) => /^libndi.*\.dylib$/i.test(f));
        if (lib) return path.join(fw, lib);
      }
    }
  } catch {}
  return null;
}

// ------------------------------------------------------------------ minimal WebSocket
function wsAccept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
}
function wsFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}
/** Parse client→server frames (always masked). Returns [messages, rest]. */
function wsParse(buf) {
  const out = [];
  let i = 0;
  while (buf.length - i >= 2) {
    const op = buf[i] & 0x0f;
    let len = buf[i + 1] & 0x7f;
    const masked = buf[i + 1] & 0x80;
    let p = i + 2;
    if (len === 126) { if (buf.length < p + 2) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (buf.length < p + 8) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    const mask = masked ? buf.slice(p, p + 4) : null;
    if (masked) p += 4;
    if (buf.length < p + len) break;
    const data = Buffer.from(buf.slice(p, p + len));
    if (mask) for (let k = 0; k < data.length; k++) data[k] ^= mask[k & 3];
    out.push({ op, data });
    i = p + len;
  }
  return [out, buf.slice(i)];
}

// ------------------------------------------------------------------ NDI manager
class NDI extends EventEmitter {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings;
    this.lib = null;
    this.sources = [];
    this.discoverError = '';
    this.discover = null;
    this.streams = new Map(); // key -> stream
    this.clients = new Set();
    this.ptz = new Map(); // source -> PTZ controller
    this.refreshLibrary();
    this.tracker = new Tracker(this); // auto tracking (tracker.js) shares this WebSocket and the NDI pictures
    setInterval(() => this.ptzWatchdog(), 250);
    setInterval(() => this.housekeeping(), 2000);
    setInterval(() => { for (const c of this.clients) this.sendRaw(c, wsFrame(0x9, Buffer.alloc(0))); }, 20000);
  }

  refreshLibrary() {
    const lib = findLibrary(this.getSettings().ndiLibrary);
    if (lib !== this.lib) {
      this.lib = lib;
      if (this.discover) this.discover.kill();
      this.discover = null;
      for (const s of this.streams.values()) if (!s.test) this.stopStream(s);
    }
    return lib;
  }

  status() {
    return {
      bridge: fs.existsSync(BRIDGE),
      library: this.lib,
      discovering: !!this.discover,
      error: this.lib ? this.discoverError : 'NDI runtime not installed',
      sources: [TEST_SOURCE, ...this.sources],
    };
  }

  startDiscovery() {
    if (this.discover || !this.lib) return;
    // no helper built yet (a fresh copy before ndi/build.sh): no NDI, but don't take the server down
    if (!fs.existsSync(BRIDGE)) { this.discoverError = 'The NDI helper isn’t built (zsh ndi/build.sh)'; return; }
    const p = spawn(BRIDGE, ['discover', '--lib', this.lib], { stdio: ['pipe', 'pipe', 'pipe'] });
    p.on('error', (e) => { this.discoverError = e.message; });
    this.discover = p;
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          this.sources = JSON.parse(line).map((s) => ({ name: s.name, url: s.url, id: s.name }));
          this.discoverError = '';
          this.emit('sources');
        } catch {}
      }
    });
    p.stderr.on('data', (d) => {
      const m = String(d).match(/STATUS error (.*)/);
      if (m) this.discoverError = m[1].trim();
    });
    p.on('exit', () => {
      if (this.discover === p) this.discover = null;
      // restarted by housekeeping
    });
  }

  // ---- streams
  static keyOf(o) {
    return JSON.stringify([o.source || '', o.width | 0, +o.fps || 0, +o.quality || 0, o.bandwidth || 'highest']);
  }
  static normalise(req) {
    const p = PRESETS[req.preset] || PRESETS.medium;
    return {
      source: String(req.source || ''),
      width: Math.max(160, Math.min(3840, parseInt(req.width, 10) || p.width)),
      fps: Math.max(1, Math.min(60, parseFloat(req.fps) || p.fps)),
      quality: Math.max(0.2, Math.min(0.95, parseFloat(req.quality) || p.quality)),
      bandwidth: req.bandwidth === 'lowest' || req.bandwidth === 'highest' ? req.bandwidth : p.bandwidth,
    };
  }

  ensureStream(opts) {
    const key = NDI.keyOf(opts);
    let s = this.streams.get(key);
    if (!s) {
      s = { key, opts, test: opts.source === '__test__', proc: null, frame: null, status: 'starting', detail: '', subs: new Set(), taps: new Set(), idleSince: 0, restarts: 0 };
      this.streams.set(key, s);
    }
    if (!s.proc) this.startStream(s);
    return s;
  }

  startStream(s) {
    if (!s.test && !this.lib) return this.setStreamStatus(s, 'nolib', 'NDI runtime not installed');
    const src = this.sources.find((x) => x.name === s.opts.source);
    const args = ['recv', '--source', s.opts.source, '--width', String(s.opts.width), '--fps', String(s.opts.fps), '--quality', String(s.opts.quality), '--bandwidth', s.opts.bandwidth];
    if (this.lib) args.push('--lib', this.lib);
    if (src && src.url) args.push('--url', src.url);
    const p = spawn(BRIDGE, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    p.on('error', (e) => this.setStreamStatus(s, 'error', 'NDI helper: ' + e.message));
    s.proc = p;
    this.setStreamStatus(s, 'connecting', s.opts.source);
    let buf = Buffer.alloc(0);
    p.stdout.on('data', (d) => {
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (buf.length < 4 + len) break;
        const jpeg = buf.slice(4, 4 + len);
        buf = buf.slice(4 + len);
        s.frame = jpeg;
        s.restarts = 0;
        for (const t of s.taps) { try { t.frame(jpeg); } catch (e) { console.error('[ndi] tap:', e.message); } }
        this.broadcastFrame(s, jpeg);
      }
    });
    p.stderr.on('data', (d) => {
      for (const line of String(d).split('\n')) {
        const m = line.match(/^STATUS (\S+) ?(.*)$/);
        if (m) this.setStreamStatus(s, m[1], m[2]);
      }
    });
    p.on('exit', () => {
      if (s.proc !== p) return;
      s.proc = null;
      if (s.status !== 'error' && s.status !== 'nolib') this.setStreamStatus(s, 'connecting', 'restarting');
      s.restarts++;
    });
  }

  stopStream(s) {
    if (s.proc) { const p = s.proc; s.proc = null; try { p.stdin.end(); p.kill(); } catch {} }
  }

  setStreamStatus(s, status, detail) {
    s.status = status;
    s.detail = detail || '';
    for (const t of s.taps || []) { try { t.status?.(status, s.detail); } catch {} }
    const msg = wsFrame(0x1, Buffer.from(JSON.stringify({ type: 'status', key: s.key, status, detail: s.detail })));
    for (const c of s.subs) this.sendRaw(c, msg);
  }

  broadcastFrame(s, jpeg) {
    if (!s.subs.size) return;
    const k = Buffer.from(s.key);
    const head = Buffer.alloc(2);
    head.writeUInt16BE(k.length);
    const msg = wsFrame(0x2, Buffer.concat([head, k, jpeg]));
    for (const c of s.subs) {
      // drop frames for slow clients instead of queueing (keeps latency low)
      if (c.socket.writableLength > 1.5 * 1024 * 1024) continue;
      this.sendRaw(c, msg);
    }
  }

  sendRaw(c, buf) {
    try { c.socket.write(buf); } catch {}
  }
  sendJSON(c, obj) { this.sendRaw(c, wsFrame(0x1, Buffer.from(JSON.stringify(obj)))); }
  /** A picture for one client, under `key`; dropped for a slow client instead of queued. */
  sendFrame(c, key, jpeg) {
    if (!c.socket || c.socket.writableLength > 1.5 * 1024 * 1024) return;
    const k = Buffer.from(key);
    const head = Buffer.alloc(2);
    head.writeUInt16BE(k.length);
    this.sendRaw(c, wsFrame(0x2, Buffer.concat([head, k, jpeg])));
  }

  /** Server-side use of a stream's pictures (auto tracking): calls frame(jpeg) for each one and
   *  status(status, detail) when it changes. Keeps the stream running until the returned function is called. */
  tap(req, frame, status) {
    const s = this.ensureStream(NDI.normalise(req));
    const t = { frame, status };
    s.taps.add(t);
    if (status) status(s.status, s.detail);
    return () => s.taps.delete(t);
  }

  housekeeping() {
    const now = Date.now();
    const wantNdi = [...this.streams.values()].some((s) => !s.test) || this.clients.size > 0;
    if (wantNdi && this.lib && !this.discover) this.startDiscovery();
    for (const s of this.streams.values()) {
      if (s.subs.size || s.taps.size) {
        s.idleSince = 0;
        if (!s.proc && s.status !== 'nolib' && s.restarts < 1000) this.startStream(s);
      } else {
        if (!s.idleSince) s.idleSince = now;
        if (now - s.idleSince > 8000) { this.stopStream(s); this.streams.delete(s.key); }
      }
    }
  }

  // ---- PTZ control (pan/tilt/zoom/focus/presets over NDI)
  ptzController(source) {
    let c = this.ptz.get(source);
    if (!c) {
      c = { source, proc: null, status: 'connecting', watchers: new Set(), moving: new Map(), idleSince: 0 };
      this.ptz.set(source, c);
    }
    if (!c.proc && this.lib) {
      const src = this.sources.find((x) => x.name === source);
      const args = ['ptz', '--lib', this.lib, '--source', source];
      if (src && src.url) args.push('--url', src.url);
      if (process.env.NDI_PTZ_DRY) args.push('--dry'); // testing: log commands without moving the camera
      const p = spawn(BRIDGE, args, { stdio: ['pipe', 'ignore', 'pipe'] });
      p.on('error', (e) => console.log('[ndi] PTZ helper:', e.message));
      c.proc = p;
      p.stderr.on('data', (d) => {
        for (const line of String(d).split('\n')) {
          const m = line.match(/^STATUS (\S+)/);
          if (m) this.setPtzStatus(c, m[1]);
          if (line.startsWith('CMD ') && process.env.NDI_PTZ_LOG) console.log('[ptz]', source, line);
        }
      });
      p.on('exit', () => { if (c.proc === p) { c.proc = null; this.setPtzStatus(c, 'connecting'); } });
      p.stdin.on('error', () => {});
    } else if (!this.lib) this.setPtzStatus(c, 'nolib');
    return c;
  }

  setPtzStatus(c, status) {
    c.status = status;
    const msg = wsFrame(0x1, Buffer.from(JSON.stringify({ type: 'ptz-status', source: c.source, status })));
    for (const w of c.watchers) this.sendRaw(w, msg);
  }

  ptzLine(c, line) {
    if (c.proc) try { c.proc.stdin.write(line + '\n'); } catch {}
  }

  /** One PTZ command from a dashboard client. */
  ptzCommand(client, m) {
    if (!m.source) return;
    const c = this.ptzController(String(m.source));
    const f = (v) => Math.max(-1, Math.min(1, Number(v) || 0)).toFixed(3);
    const now = Date.now();
    const mv = c.moving.get(client) || {};
    // tell auto tracking a hand is on this camera (it stops, or for a zoom, holds the new size)
    if ((m.cmd === 'move' && (Number(m.pan) || Number(m.tilt))) || m.cmd === 'recall') this.emit('ptz-manual', c.source, 'move');
    else if (m.cmd === 'zoom' && Number(m.speed)) this.emit('ptz-manual', c.source, 'zoom');
    switch (m.cmd) {
      case 'move': mv.pt = Number(m.pan) || Number(m.tilt) ? now : 0; this.ptzLine(c, `PT ${f(m.pan)} ${f(m.tilt)}`); break;
      case 'zoom': mv.z = Number(m.speed) ? now : 0; this.ptzLine(c, `Z ${f(m.speed)}`); break;
      case 'focus': mv.f = Number(m.speed) ? now : 0; this.ptzLine(c, `F ${f(m.speed)}`); break;
      case 'autofocus': this.ptzLine(c, 'AF'); break;
      case 'recall': this.ptzLine(c, `RP ${Math.max(0, Math.min(99, parseInt(m.preset, 10) || 0))} ${Math.max(0, Math.min(1, Number(m.speed ?? 1))).toFixed(3)}`); break;
      case 'store': this.ptzLine(c, `SP ${Math.max(0, Math.min(99, parseInt(m.preset, 10) || 0))}`); break;
      case 'stop': mv.pt = mv.z = mv.f = 0; this.ptzLine(c, 'STOP'); break;
    }
    c.moving.set(client, mv);
  }

  /** Safety: a moving client must keep refreshing; if it goes quiet (Wi-Fi drop, closed tab), stop the camera. */
  ptzWatchdog() {
    const now = Date.now();
    for (const c of this.ptz.values()) {
      for (const [client, mv] of c.moving) {
        if (mv.pt && now - mv.pt > 1200) { mv.pt = 0; this.ptzLine(c, 'PT 0 0'); }
        if (mv.z && now - mv.z > 1200) { mv.z = 0; this.ptzLine(c, 'Z 0'); }
        if (mv.f && now - mv.f > 1200) { mv.f = 0; this.ptzLine(c, 'F 0'); }
        if (!this.clients.has(client)) c.moving.delete(client);
      }
      // keep controllers alive while watched; close 60 s after the last watcher leaves
      if (c.watchers.size) c.idleSince = 0;
      else if (!c.idleSince) c.idleSince = now;
      else if (now - c.idleSince > 60000) {
        if (c.proc) { const p = c.proc; c.proc = null; try { p.stdin.end(); } catch {} setTimeout(() => p.kill(), 500); }
        this.ptz.delete(c.source);
      } else if (!c.proc && this.lib && c.watchers.size) this.ptzController(c.source);
    }
  }

  // ---- websocket clients
  handleUpgrade(req, socket) {
    wsAccept(req, socket);
    const c = { socket, keys: new Set() };
    this.clients.add(c);
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      let msgs;
      [msgs, buf] = wsParse(Buffer.concat([buf, d]));
      for (const m of msgs) {
        if (m.op === 0x8) { socket.end(wsFrame(0x8, Buffer.alloc(0))); return; }
        if (m.op === 0x9) { this.sendRaw(c, wsFrame(0xA, m.data)); continue; }
        if (m.op !== 0x1) continue;
        try { this.onClientMessage(c, JSON.parse(m.data.toString('utf8'))); } catch {}
      }
    });
    const bye = () => {
      this.clients.delete(c);
      for (const k of c.keys) this.streams.get(k)?.subs.delete(c);
      this.tracker.drop(c);
      for (const p of this.ptz.values()) {
        p.watchers.delete(c);
        const mv = p.moving.get(c);
        if (mv && (mv.pt || mv.z || mv.f)) this.ptzLine(p, 'STOP');
        p.moving.delete(c);
      }
    };
    socket.on('close', bye);
    socket.on('error', bye);
    this.sendRaw(c, wsFrame(0x1, Buffer.from(JSON.stringify({ type: 'hello', ndi: this.status() }))));
  }

  onClientMessage(c, msg) {
    if (msg.type === 'ptz') return this.ptzCommand(c, msg);
    if (msg.type === 'track-watch') return this.tracker.watch(c, msg.cams);
    if (msg.type === 'track') return this.tracker.command(c, msg);
    if (msg.type === 'ptz-watch' && Array.isArray(msg.sources)) {
      const want = new Set(msg.sources.map(String).filter(Boolean));
      for (const p of this.ptz.values()) if (!want.has(p.source)) p.watchers.delete(c);
      for (const src of want) {
        const p = this.ptzController(src);
        p.watchers.add(c);
        this.sendRaw(c, wsFrame(0x1, Buffer.from(JSON.stringify({ type: 'ptz-status', source: src, status: p.status }))));
      }
      return;
    }
    if (msg.type !== 'subscribe' || !Array.isArray(msg.streams)) return;
    const want = new Map();
    const ids = {}; // client's id for each request -> stream key
    for (const r of msg.streams) {
      const o = NDI.normalise(r);
      if (!o.source) continue;
      const k = NDI.keyOf(o);
      want.set(k, o);
      ids[String(r.id)] = k;
    }
    this.sendRaw(c, wsFrame(0x1, Buffer.from(JSON.stringify({ type: 'keys', map: ids }))));
    for (const k of c.keys) if (!want.has(k)) this.streams.get(k)?.subs.delete(c);
    c.keys = new Set(want.keys());
    for (const [k, o] of want) {
      const s = this.ensureStream(o);
      s.subs.add(c);
      this.sendRaw(c, wsFrame(0x1, Buffer.from(JSON.stringify({ type: 'status', key: k, status: s.status, detail: s.detail }))));
      if (s.frame) {
        const kb = Buffer.from(k);
        const head = Buffer.alloc(2);
        head.writeUInt16BE(kb.length);
        this.sendRaw(c, wsFrame(0x2, Buffer.concat([head, kb, s.frame])));
      }
    }
  }
}

module.exports = { NDI, PRESETS };
