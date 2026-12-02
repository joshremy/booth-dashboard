// Companion Satellite API client used only for *button subscriptions*:
// Companion streams a rendered image (with feedbacks applied) plus colors/text
// of any page/row/column button. Requires Companion 4.x/5.x with
// "Satellite subscriptions" allowed (Settings → Satellite).
'use strict';

const net = require('net');
const { EventEmitter } = require('events');

const BITMAP = 216; // px — crisp on retina iPads at typical button sizes

function parseLine(line) {
  const sp = line.indexOf(' ');
  const cmd = sp === -1 ? line : line.slice(0, sp);
  const rest = sp === -1 ? '' : line.slice(sp + 1);
  const args = {};
  const re = /([A-Za-z0-9_-]+)(?:=("(?:[^"\\]|\\.)*"|\S*))?/g;
  let m;
  while ((m = re.exec(rest))) {
    let v = m[2] === undefined ? true : m[2];
    if (typeof v === 'string' && v.startsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    args[m[1]] = v;
  }
  // "ADD-SUB OK ..." / "ADD-SUB ERROR ..."
  const words = rest.split(' ');
  return { cmd, args, status: words[0] === 'OK' || words[0] === 'ERROR' ? words[0] : null };
}

const subId = (loc) => `b-${loc}`.replace(/\//g, '-');
const locOf = (id) => id.replace(/^b-/, '').replace(/-/g, '/');

class Satellite extends EventEmitter {
  constructor() {
    super();
    this.host = null;
    this.port = 16622;
    this.sock = null;
    this.connected = false;
    this.subsAllowed = null; // null = unknown
    this.error = '';
    this.active = new Set(); // locations subscribed on the current socket
    this.widgetLocs = new Set(); // wanted because a widget mirrors it
    this.tempLocs = new Map(); // loc -> expiry (Browse previews)
    this.states = new Map(); // loc -> { image, color, textColor, text, pressed, type, t }
    this.waiters = [];
    setInterval(() => this.tick(), 1000);
  }

  setTarget(host, port) {
    if (host === this.host && port === this.port) return;
    this.host = host;
    this.port = port;
    this.reconnect();
  }

  reconnect() {
    if (this.sock) this.sock.destroy();
    this.sock = null;
    this.connected = false;
    this.active.clear();
    if (this.host) this.connect();
  }

  connect() {
    if (this.sock || !this.host) return;
    const sock = net.connect(this.port, this.host);
    this.sock = sock;
    let buf = '';
    sock.setNoDelay(true);
    sock.on('connect', () => {
      this.connected = true;
      this.error = '';
      this.emit('status');
    });
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line) this.onLine(line);
      }
    });
    const down = (err) => {
      if (this.sock !== sock) return;
      this.sock = null;
      this.connected = false;
      this.active.clear();
      if (err) this.error = `Satellite port ${this.port}: ${err.code || err.message}`;
      this.emit('status');
    };
    sock.on('error', down);
    sock.on('close', () => down());
  }

  onLine(line) {
    const { cmd, args, status } = parseLine(line);
    if (cmd === 'CAPS') {
      this.subsAllowed = args.SUBSCRIPTIONS === '1' || args.SUBSCRIPTIONS === true;
      if (!this.subsAllowed) this.error = 'Button subscriptions are turned off in Companion (Settings → Satellite → allow subscriptions)';
      this.emit('status');
      this.sync();
    } else if (cmd === 'SUB-STATE') {
      const loc = locOf(String(args.SUBID || ''));
      const st = {
        image: typeof args.BITMAP === 'string' && args.BITMAP ? (args.BITMAP.startsWith('data:') ? args.BITMAP : 'data:image/png;base64,' + args.BITMAP) : null,
        color: args.COLOR || null,
        textColor: args.TEXTCOLOR || null,
        text: typeof args.TEXT === 'string' ? Buffer.from(args.TEXT, 'base64').toString('utf8') : '',
        pressed: args.PRESSED === '1' || args.PRESSED === 'true',
        type: args.TYPE || 'BUTTON',
        t: Date.now(),
      };
      this.states.set(loc, st);
      this.emit('state', loc, st);
      this.waiters = this.waiters.filter((w) => !w(loc));
    } else if (cmd === 'ADD-SUB' && status === 'ERROR') {
      const loc = locOf(String(args.SUBID || ''));
      this.active.delete(loc);
      if (args.MESSAGE) this.error = String(args.MESSAGE);
    }
  }

  send(line) {
    if (this.sock && this.connected) this.sock.write(line + '\n');
  }

  wanted() {
    const now = Date.now();
    const out = new Set(this.widgetLocs);
    for (const [loc, exp] of this.tempLocs) {
      if (exp < now) this.tempLocs.delete(loc);
      else out.add(loc);
    }
    return out;
  }

  /** Reconcile subscriptions with what's wanted. */
  sync() {
    if (!this.connected || this.subsAllowed === false) return;
    const want = this.wanted();
    for (const loc of want) {
      if (this.active.has(loc)) continue;
      this.active.add(loc);
      this.send(`ADD-SUB SUBID=${subId(loc)} LOCATION=${loc} BITMAP=${BITMAP} BITMAP_FORMAT=png COLORS=hex TEXT=true`);
    }
    for (const loc of [...this.active]) {
      if (want.has(loc)) continue;
      this.active.delete(loc);
      this.states.delete(loc);
      this.send(`REMOVE-SUB SUBID=${subId(loc)}`);
    }
  }

  tick() {
    if (!this.sock && this.host) this.connect();
    this.send('PING booth');
    this.sync();
  }

  setWidgetLocs(locs) {
    this.widgetLocs = new Set(locs);
    this.sync();
  }

  /** Subscribe temporarily (for previews) and wait until each has a state or the timeout passes. */
  async preview(locs, ms = 1500) {
    const exp = Date.now() + 120000;
    for (const l of locs) this.tempLocs.set(l, Math.max(exp, this.tempLocs.get(l) || 0));
    this.sync();
    if (!this.connected || this.subsAllowed === false) return;
    const pending = new Set(locs.filter((l) => !this.states.has(l)));
    if (!pending.size) return;
    await new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done() { clearTimeout(timer); resolve(); }
      this.waiters.push((loc) => {
        pending.delete(loc);
        if (!pending.size) { done(); return true; }
        return false;
      });
    });
  }

  status() {
    return { connected: this.connected, subscriptions: this.subsAllowed, error: this.error };
  }
}

module.exports = { Satellite };
