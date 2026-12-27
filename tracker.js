// Auto tracking: a PTZ camera follows one person around the stage.
//
// Ported from Churchfront Video's auto tracking (Sources/CueVideo/Tracker.swift, Identity.swift and
// Sources/CueATEM/PTZ.swift; Apache License 2.0, github.com/Churchfront/churchfront-video). Only the
// tracking came over: the rest of that app (switcher, shots, stage scan, routing) did not.
//
// How it works: a picture of the camera (its NDI feed, or a Canon's own preview) goes to
// bin/person-detect, which finds people and their body landmarks with Apple's Vision framework
// (vision/person-detect.swift). This file keeps hold of the person being followed, works out whether
// the shot is shoulders up, waist up or full length, and pans, tilts and gently zooms the camera to
// frame them the way a broadcast operator would. Cameras are driven over Canon's HTTP control
// protocol (CR-N series and other Canon PTZs) or VISCA over IP (UDP 52381, or TCP 5678 for PTZOptics).
// Canon cameras report their real angle and angle of view, which tracking uses to move in real angles.
//
// Dashboard clients talk to it over the NDI WebSocket (ndi.js): "track-watch" to see a camera's
// picture and state, "track" to start, stop or reframe.
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const dgram = require('dgram');
const { spawn } = require('child_process');

const now = () => performance.now() / 1000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);

// ------------------------------------------------------------------ shot sizes
/// Framing follows broadcast practice: eyes on or near the upper third line, frame edges between
/// joints, lead room for someone walking or facing one way, a little freedom to move before the
/// camera follows. Sizes are measured by the eyes-to-shoulders drop as a share of frame height.
const SHOTS = {
  shoulders: { name: 'Shoulders up', short: 'Close', eyeLine: 0.29, scale: 0.36, leadRoom: 0.06, deadX: 0.08, deadY: 0.05 },
  waist: { name: 'Waist up', short: 'Waist', eyeLine: 0.29, scale: 0.21, leadRoom: 0.07, deadX: 0.07, deadY: 0.05 },
  full: { name: 'Full length', short: 'Full', eyeLine: 0.12, scale: 0.097, leadRoom: 0.08, deadX: 0.06, deadY: 0.04 },
  // "Thirds": the Full size framed lower, head on the upper third line (eyes just above it), bottom of the frame at
  // the ankles; centred, with lead room when walking like the others. Saved as 'wide', its first name.
  wide: { name: 'Thirds (head on the upper third)', short: 'Thirds', eyeLine: 0.25, scale: 0.097, leadRoom: 0.08, deadX: 0.06, deadY: 0.04 },
};
function classify(scale, ankles, hips) {
  if (scale != null) {
    if (scale < 0.145) return 'full';
    if (scale < 0.275) return ankles ? 'full' : 'waist';
    return hips ? 'waist' : 'shoulders';
  }
  if (ankles) return 'full';
  return hips ? 'waist' : null;
}
const sizeOf = (p) => classify(p.scale, p.ankles, p.hips);

// ------------------------------------------------------------------ geometry
const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const contains = (r, p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const R = (a) => ({ x: a[0], y: a[1], w: a[2], h: a[3] });
function minBy(arr, f) { let best = null, bv = Infinity; for (const x of arr) { const v = f(x); if (v < bv) { bv = v; best = x; } } return best; }

// ------------------------------------------------------------------ what someone looks like
function lookDistance(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
function galleryDistance(look, gallery) {
  let best = null;
  for (const g of gallery) { const d = lookDistance(look, g); if (d != null && (best == null || d < best)) best = d; }
  return best;
}
/// Which person in a new frame is the one being followed, from where everyone is and what they look like.
function chooseIdentity(people, reach, gone, model) {
  const near = people.map((_, i) => i).filter((i) => people[i].position < reach);
  if (!near.length) return null;
  const nearest = minBy(near, (i) => people[i].position);
  const known = near.filter((i) => people[i].appearance != null).sort((a, b) => people[a].appearance - people[b].appearance);
  const continuous = gone < 0.7;
  let limit = null;
  if (model.own != null) limit = model.others != null && model.others > model.own ? Math.max(0.45, model.own + (model.others - model.own) * 0.5) : Math.max(0.6, model.own * 3);
  if (known.length >= 2) {
    const best = people[known[0]].appearance, next = people[known[1]].appearance;
    const clear = best < next * 0.8 && (limit == null || best < limit * 1.3);
    if (clear) return { i: known[0], sure: true };
    return continuous ? { i: nearest, sure: false } : null;
  }
  if (known.length === 1 && near.length === 1 && limit != null) {
    if (people[known[0]].appearance <= limit) return { i: nearest, sure: true };
    return continuous ? { i: nearest, sure: false } : null;
  }
  return { i: nearest, sure: false };
}

// ------------------------------------------------------------------ the person finder (Vision)
const DETECT_PATHS = [
  process.env.PERSON_DETECT,
  path.join(__dirname, 'bin', 'person-detect'),
  path.join(__dirname, '..', '..', 'MacOS', 'person-detect'), // the app: Contents/Resources/app -> Contents/MacOS
].filter(Boolean);
const detectorPath = () => DETECT_PATHS.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;

class Detector {
  constructor() {
    this.proc = null;
    this.next = 0;
    this.waiting = new Map();
    this.startedAt = 0;
    this.error = '';
  }
  available() { return !!detectorPath(); }
  start() {
    const bin = detectorPath();
    if (!bin) { this.error = 'The auto tracking helper isn’t installed. Rebuild the app (zsh mac/build.sh).'; return; }
    if (now() - this.startedAt < 2) return;
    this.startedAt = now();
    let p;
    try { p = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { this.error = e.message; return; }
    this.proc = p;
    this.error = '';
    let buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        const cb = this.waiting.get(m.id);
        if (cb) { this.waiting.delete(m.id); cb(m); }
      }
    });
    p.stderr.on('data', (d) => { const s = String(d).trim(); if (s) console.log('[track] person-detect:', s.slice(0, 300)); });
    p.stdin.on('error', () => {});
    p.on('error', (e) => { this.error = e.message; });
    p.on('exit', (code) => {
      if (this.proc !== p) return;
      this.proc = null;
      if (code) this.error = `The auto tracking helper stopped (code ${code}).`;
      for (const cb of this.waiting.values()) cb(null);
      this.waiting.clear();
    });
  }
  /** People in a JPEG picture. Resolves with {w, h, people} or null. */
  run(jpeg, looks) {
    if (!this.proc) this.start();
    const p = this.proc;
    if (!p || p.stdin.writableLength > 4 * 1024 * 1024) return Promise.resolve(null);
    this.next = (this.next % 0x7ffffffe) + 1;
    const id = this.next;
    const head = Buffer.alloc(8);
    head.writeUInt32BE(4 + jpeg.length, 0);
    head.writeUInt32BE((id | (looks ? 0x80000000 : 0)) >>> 0, 4);
    try { p.stdin.write(head); p.stdin.write(jpeg); } catch { return Promise.resolve(null); }
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.waiting.delete(id); resolve(null); }, 3000);
      this.waiting.set(id, (m) => { clearTimeout(t); resolve(m ? Detector.parse(m) : null); });
    });
  }
  static parse(m) {
    const people = (m.people || []).map((p) => {
      let look = null;
      if (p.look) {
        const b = Buffer.from(p.look, 'base64');
        look = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)));
      }
      return {
        box: R(p.box), core: R(p.core), eye: { x: p.eye[0], y: p.eye[1] }, scale: p.scale ?? null,
        hips: !!p.hips, ankles: !!p.ankles, facing: p.facing | 0, span: p.span ?? null, outline: !!p.outline, look,
      };
    });
    return { w: m.w, h: m.h, people };
  }
  stop() { if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch {} this.proc = null; } }
}

// ------------------------------------------------------------------ HTTP helper
function httpGet(url, agent, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const req = http.get(url, { agent, timeout }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 300000) body += d; });
      res.on('end', () => finish({ status: res.statusCode, body }));
      res.on('error', () => finish(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => finish(null));
  });
}

// ------------------------------------------------------------------ Canon (HTTP)
/// Canon's control protocol: open a session, claim control, then control.cgi with
/// pan=left|right|stop, tilt=up|down|stop, zoom=tele|wide|stop. Canon hands control to one session
/// at a time; the others are told to wait (a logged-in one, like the camera's own web page, wins).
class CanonLink {
  constructor(host, port) {
    this.kind = 'canon';
    this.base = `http://${host}${port === 80 ? '' : ':' + port}/-wvhttp-01-/`;
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    // position reads (several a second) get their own connection, so they never hold up a move
    this.readAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    this.session = null;
    this.opening = false;
    this.stopped = true;
    this.online = false;
    this.hasControl = false;
    this.claimRetry = false;
    this.sending = false;
    this.queue = [];
    this.lastDrive = '';
    this.lastZoom = '';
  }
  static parse(text) {
    const out = {};
    for (const l of String(text || '').split(/\r?\n/)) {
      let i = l.indexOf(':='), n = 2;
      if (i < 0) { i = l.indexOf('=='); }
      if (i >= 0) out[l.slice(0, i)] = l.slice(i + n);
    }
    return out;
  }
  async get(p, agent = this.agent, timeout = 3000) {
    const r = await httpGet(this.base + p, agent, timeout);
    if (!r) return null;
    if (r.status !== 200 && (!r.body || r.body.includes('Error'))) return null;
    return r.body;
  }
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
    this.timer = setInterval(() => this.keepAlive(), 10000);
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    const s = this.session;
    this.session = null;
    this.online = false;
    this.hasControl = false;
    this.queue = [];
    if (s) httpGet(this.base + `close.cgi?s=${s}`, undefined, 2000);
    this.agent.destroy();
    this.readAgent.destroy();
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    this.readAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  }
  async open() {
    if (this.opening || this.stopped) return;
    this.opening = true;
    const text = await this.get('open.cgi');
    this.opening = false;
    const s = text && CanonLink.parse(text).s;
    if (!s) {
      this.online = false;
      if (!this.stopped) setTimeout(() => this.open(), 3000);
      return;
    }
    this.session = s;
    this.claim(s);
  }
  async claim(s) {
    const text = await this.get(`claim.cgi?s=${s}`);
    if (this.session !== s) return;
    if (text == null) { this.session = null; this.hasControl = false; this.online = false; this.open(); return; }
    this.online = true;
    this.hasControl = (CanonLink.parse(text)['s.control'] || '').startsWith('enabled');
    if (!this.hasControl && !this.claimRetry) {
      this.claimRetry = true;
      setTimeout(() => { this.claimRetry = false; if (!this.stopped && !this.hasControl && this.session) this.claim(this.session); }, 1500);
    }
    if (this.hasControl) this.pump();
  }
  keepAlive() { if (!this.session) this.open(); else this.claim(this.session); }
  static isStop(q) { return q === 'pan=stop&tilt=stop' || q === 'zoom=stop'; }
  control(query, key) {
    const i = key ? this.queue.findIndex((x) => x.key === key) : -1;
    if (i >= 0) { this.queue[i].query = query; this.queue[i].tries = 0; } else this.queue.push({ key, query, tries: 0 });
    this.pump();
  }
  async pump() {
    if (this.sending || !this.queue.length) return;
    const s = this.session;
    // No session: moves that were waiting are dropped, but a stop is kept and sent once it's back.
    if (!s) { this.queue = this.queue.filter((x) => CanonLink.isStop(x.query)); this.open(); return; }
    const next = this.queue.shift();
    this.sending = true;
    const text = await this.get(`control.cgi?s=${s}&${next.query}`);
    this.sending = false;
    if (text == null) {
      this.queue = this.queue.filter((x) => CanonLink.isStop(x.query));
      if (CanonLink.isStop(next.query) && next.tries < 3 && !this.queue.some((x) => x.key === next.key)) this.queue.unshift({ ...next, tries: next.tries + 1 });
      this.hasControl = false;
      if (this.session) this.claim(this.session);
    } else this.pump();
  }
  /** Speeds in the camera's units: hundredths of a degree a second (20 to 10000), right and up positive. */
  driveRaw(pan, tilt) {
    const p = pan === 0 ? 'pan=stop' : `pan=${pan < 0 ? 'left' : 'right'}&pan.speed=${Math.min(10000, Math.max(20, Math.abs(Math.round(pan))))}`;
    const t = tilt === 0 ? 'tilt=stop' : `tilt=${tilt > 0 ? 'up' : 'down'}&tilt.speed=${Math.min(10000, Math.max(20, Math.abs(Math.round(tilt))))}`;
    const q = p + '&' + t;
    this.lastDrive = q;
    this.control(q, 'drive');
    if (pan === 0 && tilt === 0) setTimeout(() => { if (this.lastDrive === q && !this.stopped) this.control(q, 'drive'); }, 300);
  }
  zoom(v) {
    const q = v === 0 ? 'zoom=stop' : `zoom=${v > 0 ? 'tele' : 'wide'}&zoom.speed=${Math.min(127, Math.round(1 + Math.abs(v) * 60))}`;
    this.lastZoom = q;
    this.control(q, 'zoom');
    if (v === 0) setTimeout(() => { if (this.lastZoom === q && !this.stopped) this.control(q, 'zoom'); }, 300);
  }
  /** Pan and tilt in hundredths of a degree, zoom as the horizontal angle of view in hundredths of a degree. */
  async readPosition() {
    const text = await this.get('info.cgi?item=c.1.pan,c.1.tilt,c.1.zoom', this.readAgent, 2000);
    if (!text) return null;
    const kv = CanonLink.parse(text);
    const p = parseInt(kv['c.1.pan'], 10), t = parseInt(kv['c.1.tilt'], 10), z = parseInt(kv['c.1.zoom'], 10);
    return Number.isFinite(p) && Number.isFinite(t) && Number.isFinite(z) ? { pan: p, tilt: t, zoom: z } : null;
  }
  state() {
    if (!this.online) return { ok: false, text: 'Can’t reach the camera' };
    if (!this.hasControl) return { ok: false, text: 'Waiting for control of the camera (another controller has it)' };
    return { ok: true, text: '' };
  }
}

// ------------------------------------------------------------------ VISCA over IP (UDP) / TCP
/// PTZOptics-style units: 0x4000 is zoomed all the way in; the angle of view is an estimate for a
/// 20x lens (errs narrow on a 12x, which makes tracking gentler, not jumpy).
const VISCA_FOV = (z) => 58 * Math.pow(1 / 20, clamp(z / 16384, 0, 1));

class ViscaLink {
  constructor(host, port, tcp) {
    this.kind = 'visca';
    this.host = host;
    this.port = port;
    this.tcp = tcp;
    this.seq = 0;
    this.rx = Buffer.alloc(0);
    this.zoomWaiters = [];
    this.stopped = true;
    this.online = false;
    this.lastReply = 0;
  }
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }
  connect() {
    if (this.stopped) return;
    if (this.tcp) {
      const s = net.connect({ host: this.host, port: this.port });
      this.sock = s;
      s.setNoDelay(true);
      s.on('connect', () => { this.online = true; });
      s.on('data', (d) => this.received(d));
      const bye = () => { if (this.sock !== s) return; this.sock = null; this.online = false; setTimeout(() => this.connect(), 2000); };
      s.on('close', bye);
      s.on('error', () => {});
    } else {
      const s = dgram.createSocket('udp4');
      this.sock = s;
      s.on('message', (m) => { this.lastReply = now(); this.online = true; this.received(m.length > 8 && m[0] === 0x01 ? m.subarray(8) : m); });
      s.on('error', () => {});
      this.online = true; // UDP: assume reachable until replies say otherwise
    }
  }
  stop() {
    this.stopped = true;
    const s = this.sock;
    this.sock = null;
    try { if (s) this.tcp ? s.destroy() : s.close(); } catch {}
    this.online = false;
  }
  send(bytes, inquiry = false) {
    const s = this.sock;
    if (!s) return;
    const visca = Buffer.from(bytes);
    if (this.tcp) { try { s.write(visca); } catch {} return; }
    this.seq = (this.seq + 1) >>> 0;
    const head = Buffer.alloc(8);
    head[0] = 0x01; head[1] = inquiry ? 0x10 : 0x00;
    head.writeUInt16BE(visca.length, 2);
    head.writeUInt32BE(this.seq, 4);
    s.send(Buffer.concat([head, visca]), this.port, this.host, () => {});
  }
  drive(pan, tilt) {
    const ps = pan === 0 ? 1 : Math.max(1, Math.min(0x18, Math.round(pan * pan * 24)));
    const ts = tilt === 0 ? 1 : Math.max(1, Math.min(0x14, Math.round(tilt * tilt * 20)));
    const p = pan === 0 ? 0x03 : pan < 0 ? 0x01 : 0x02;
    const t = tilt === 0 ? 0x03 : tilt > 0 ? 0x01 : 0x02;
    this.send([0x81, 0x01, 0x06, 0x01, ps, ts, p, t, 0xff]);
  }
  driveRaw(pan, tilt) {
    const v = (r) => (r === 0 ? 0 : Math.sign(r) * Math.min(1, Math.sqrt(Math.abs(r) / 10000) * 1.8));
    this.drive(v(pan), v(tilt));
  }
  zoom(v) {
    const p = Math.min(7, Math.max(0, Math.round(Math.abs(v) * 7)));
    if (v === 0) this.send([0x81, 0x01, 0x04, 0x07, 0x00, 0xff]);
    else this.send([0x81, 0x01, 0x04, 0x07, (v > 0 ? 0x20 : 0x30) | p, 0xff]);
  }
  /** The angle of view in hundredths of a degree, or null after a second. */
  readZoom() {
    return new Promise((resolve) => {
      this.zoomWaiters.push(resolve);
      if (this.zoomWaiters.length > 1) return;
      this.send([0x81, 0x09, 0x04, 0x47, 0xff], true);
      setTimeout(() => { const w = this.zoomWaiters; this.zoomWaiters = []; for (const f of w) f(null); }, 1000);
    });
  }
  received(d) {
    this.rx = Buffer.concat([this.rx, d]);
    if (this.rx.length > 4096) this.rx = this.rx.subarray(-256);
    let end;
    while ((end = this.rx.indexOf(0xff)) >= 0) {
      const m = this.rx.subarray(0, end + 1);
      this.rx = this.rx.subarray(end + 1);
      if (m.length === 7 && (m[1] & 0xf0) === 0x50) {
        const z = ((m[2] & 15) << 12) | ((m[3] & 15) << 8) | ((m[4] & 15) << 4) | (m[5] & 15);
        const w = this.zoomWaiters; this.zoomWaiters = [];
        for (const f of w) f(Math.round(VISCA_FOV(z) * 100));
      }
    }
  }
  state() {
    if (!this.online) return { ok: false, text: 'Can’t reach the camera' };
    return { ok: true, text: '' };
  }
}

// ------------------------------------------------------------------ a Canon's own preview picture
/// Motion JPEG over HTTP (/-wvhttp-01-/video.cgi; 1280x720 at about 15 fps on the CR-N series). No login needed.
class CanonPreview {
  constructor(host, port, onFrame, onStatus) {
    this.url = `http://${host}${port === 80 ? '' : ':' + port}/-wvhttp-01-/video.cgi`;
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.stopped = false;
    this.backoff = 2;
    this.connect();
  }
  connect() {
    if (this.stopped) return;
    this.onStatus('connecting', 'Connecting to the camera’s preview…');
    let buf = Buffer.alloc(0);
    const req = http.get(this.url, { timeout: 5000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); this.onStatus('offline', `The camera’s preview answered ${res.statusCode}`); return; }
      res.on('data', (d) => {
        buf = buf.length ? Buffer.concat([buf, d]) : d;
        for (;;) {
          const a = buf.indexOf(Buffer.from([0xff, 0xd8]));
          if (a < 0) { buf = Buffer.alloc(0); break; }
          const b = buf.indexOf(Buffer.from([0xff, 0xd9]), a + 2);
          if (b < 0) { if (a > 0) buf = buf.subarray(a); break; }
          const jpeg = Buffer.from(buf.subarray(a, b + 2));
          buf = buf.subarray(b + 2);
          this.backoff = 2;
          this.onFrame(jpeg);
        }
        if (buf.length > 8 * 1024 * 1024) buf = Buffer.alloc(0);
      });
      res.on('end', () => this.retry('The camera’s preview stopped'));
      res.on('error', () => this.retry('The camera’s preview stopped'));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', (e) => this.retry('Can’t reach the camera’s preview (' + (e.code || e.message) + ')'));
    this.req = req;
  }
  retry(why) {
    if (this.stopped || this.retrying) return;
    this.retrying = true;
    this.onStatus('offline', why);
    setTimeout(() => { this.retrying = false; this.connect(); }, this.backoff * 1000);
    this.backoff = Math.min(10, this.backoff * 1.5);
  }
  stop() { this.stopped = true; try { this.req?.destroy(); } catch {} }
}

// ------------------------------------------------------------------ one camera
const PHASE_TEXT = { starting: 'Looking for someone…', following: 'Following', searching: 'Lost them, looking…', lost: 'Lost them — waiting for them to come back' };

class Cam {
  constructor(tracker, cfg) {
    this.tracker = tracker;
    this.key = cfg.key;
    this.cfg = {};
    this.link = null;
    this.source = null;
    this.watchers = new Set();
    this.frameWatchers = new Set();
    this.session = null;
    this.people = [];
    this.peopleAt = 0;
    this.frame = null;
    this.frameAt = 0;
    this.detecting = false;
    this.detectAt = 0;
    this.video = { status: 'off', detail: '' };
    this.idleSince = now();
    this.statusAt = 0;
    this.statusTimer = null;
    this.message = '';
    this.configure(cfg);
  }

  configure(cfg) {
    const old = this.cfg;
    this.cfg = cfg;
    if (old.proto !== cfg.proto || old.host !== cfg.host || old.port !== cfg.port) {
      if (this.link) this.link.stop();
      this.link = !cfg.host ? null : cfg.proto === 'canon' ? new CanonLink(cfg.host, cfg.port) : new ViscaLink(cfg.host, cfg.port, cfg.proto === 'visca-tcp');
      if (this.link && this.session) this.link.start();
    }
    if (this.source && this.videoKey(old) !== this.videoKey(cfg)) this.stopSource();
    this.ensureSource();
  }
  videoKey(c) {
    const v = this.videoOf(c);
    return v.kind + '|' + (v.kind === 'ndi' ? v.source : c.host + ':' + c.port);
  }
  videoOf(c = this.cfg) {
    // Automatic (and NDI with no source picked): the camera's own NDI source, found by its IP address.
    // NDI is usually quicker than a Canon's preview; that preview is the fallback.
    const found = !c.ndi && (c.video === 'auto' || c.video === 'ndi') ? this.ndiByAddress(c.host) : null;
    if (c.video === 'ndi' || (c.video === 'auto' && (c.ndi || found))) return c.ndi || found ? { kind: 'ndi', source: c.ndi || found, found: !c.ndi } : { kind: 'none' };
    if ((c.video === 'canon' || c.video === 'auto') && c.host && c.proto === 'canon') return { kind: 'canon' };
    return { kind: 'none' };
  }
  /** The NDI source whose address is this camera's IP, if the dashboard computer can see one. */
  ndiByAddress(host) {
    if (!host) return null;
    const hit = (this.tracker.ndi.sources || []).find((x) => String(x.url || '').replace(/^[a-z]+:\/\//i, '').split(/[:/]/)[0] === host);
    return hit ? hit.name : null;
  }
  wantSource() { return !!this.session || this.frameWatchers.size > 0; }
  ensureSource() {
    if (!this.wantSource()) {
      if (this.source && !this.sourceIdle) this.sourceIdle = now();
      return;
    }
    this.sourceIdle = 0;
    if (this.source) return;
    const v = this.videoOf();
    this.sourceKey = this.videoKey(this.cfg);
    const onFrame = (jpeg) => this.onFrame(jpeg);
    if (v.kind === 'ndi') {
      const untap = this.tracker.ndi.tap({ source: v.source, width: 960, fps: 15, quality: 0.7, bandwidth: 'highest' }, onFrame,
        (status, detail) => this.setVideo(status === 'live' ? 'live' : status, detail));
      this.source = { stop: untap };
      this.setVideo('connecting', 'Connecting to ' + v.source + '…');
    } else if (v.kind === 'canon') {
      this.source = new CanonPreview(this.cfg.host, this.cfg.port, onFrame, (s, d) => this.setVideo(s, d));
    } else {
      this.source = { stop() {} };
      this.setVideo('none', this.cfg.proto === 'canon' || !this.cfg.host ? 'Set the camera’s address or pick its NDI picture' : 'Pick the camera’s NDI picture (VISCA cameras don’t send one)');
    }
  }
  stopSource() {
    if (this.source) { try { this.source.stop(); } catch {} }
    this.source = null;
    this.sourceIdle = 0;
    this.setVideo('off', '');
  }
  setVideo(status, detail) {
    if (this.video.status === status && this.video.detail === (detail || '')) return;
    this.video = { status, detail: detail || '' };
    this.pushStatus();
  }

  // ---- frames
  onFrame(jpeg) {
    this.frame = jpeg;
    this.frameAt = now();
    if (this.video.status !== 'live') this.setVideo('live', '');
    for (const c of this.frameWatchers) this.tracker.ndi.sendFrame(c, 'track:' + this.key, jpeg);
    this.detect(jpeg);
  }
  async detect(jpeg) {
    if (this.detecting) return;
    const tracking = !!this.session;
    // Watched but not tracking: outlines a few times a second, so people can be tapped to follow.
    if (!tracking && (!this.frameWatchers.size || now() - this.detectAt < 0.25)) return;
    this.detecting = true;
    const r = await this.tracker.detector.run(jpeg, tracking);
    this.detecting = false;
    this.detectAt = now();
    if (!r) return;
    this.people = r.people;
    this.peopleAt = now();
    if (this.session) this.update(r.people);
    this.smoothBoxes();
    this.pushStatus();
  }

  // ---- tracking
  start(o) {
    if (!this.cfg.host) { this.message = 'Set the camera’s address in the widget’s Function tab first.'; this.pushStatus(true); return; }
    if (!this.tracker.detector.available()) { this.message = 'The auto tracking helper isn’t installed. Rebuild the app (zsh mac/build.sh).'; this.pushStatus(true); return; }
    if (this.session) this.halt();
    const t = now();
    const asked = SHOTS[o.size] ? o.size : null;
    this.session = {
      phase: 'starting', target: null, size: asked || 'waist', asked, holdScale: null, seen: null,
      pick: o.point && Number.isFinite(o.point.x) && Number.isFinite(o.point.y) ? { x: clamp(o.point.x, 0, 1), y: clamp(o.point.y, 0, 1) } : null,
      eye: null, scale: null, lead: 0, lastSeen: t, started: t, lastFrame: t, manualZoomAt: null,
      panning: false, tilting: false, zooming: false, sentPan: 0, sentTilt: 0, sentZoom: 0,
      fov: 40, lastPos: null, gainPan: 1, gainTilt: 1, sentLog: [], lastEye: null, imgVX: 0, imgVY: 0, moveX: 0, moveY: 0,
      polling: false, zoomReadAt: t, polls: [], zoomWrongSince: null, zoomEnded: -1e9, zoomDir: 0, holdLearnUntil: -1e9,
      locking: true, lockStart: t, // the first framing after Track (or a size button) is quick; after that, calm
      walkW: 0, walkSpeed: 0, walkWY: 0, walkSpeedY: 0, squareSpan: null, turn: 0, turnSince: t,
      gallery: [], anchors: 1, galleryAt: -1e9, ownLook: null, otherLook: null, aloneSince: null, headAt: null,
      speed: clamp(num(o.speed, 1), 0.5, 2), tilt: o.tilt !== false, zoom: o.zoom !== false,
      // how late the picture is: measured while tracking (Canon), starting from the last measurement for this camera
      latency: clamp(num(o.latency, this.measuredLatency ?? (this.videoOf().kind === 'canon' ? 0.5 : 0.45)), 0.1, 1.2),
      latencyFixed: Number.isFinite(parseFloat(o.latency)), eyeLog: [], latencyAt: t,
    };
    this.message = '';
    this.link.start();
    clearInterval(this.rampTimer);
    this.rampTimer = setInterval(() => this.rampTick(), 40);
    this.ensureSource();
    this.pushStatus(true);
    console.log(`[track] ${this.cfg.host}: started${asked ? ' (' + asked + ')' : ''}`);
  }
  setSize(size) {
    const s = this.session;
    if (!s || !SHOTS[size]) return;
    s.asked = size; s.size = size; s.custom = null; s.holdScale = SHOTS[size].scale; s.manualZoomAt = null;
    s.zoomWrongSince = -1e9; s.zoomEnded = -1e9; s.zoomDir = 0; // a size picked on purpose reframes now
    s.locking = true; s.lockStart = now();
    this.pushStatus(true);
  }
  /** Stops the camera and ends the session (no message). */
  halt() {
    const s = this.session;
    if (!s) return;
    this.session = null;
    clearInterval(this.rampTimer);
    if (this.link) {
      if (s.sentPan !== 0 || s.sentTilt !== 0) this.link.driveRaw(0, 0);
      if (s.sentZoom !== 0) this.link.zoom(0);
    }
  }
  stopTracking(why, release = false) {
    if (!this.session) return;
    this.halt();
    this.message = why || '';
    this.stoppedAt = now();
    // let go of the camera's control once the stop has gone out, so other controllers can move it
    if (release) setTimeout(() => { if (!this.session && this.link) this.link.stop(); }, 350);
    this.ensureSource();
    this.pushStatus(true);
    console.log(`[track] ${this.cfg.host}: stopped${why ? ' — ' + why : ''}`);
  }
  manualZoom() {
    const s = this.session;
    if (!s) return;
    s.manualZoomAt = now(); s.zooming = false; s.sentZoom = 0; s.zoomReadAt = null;
  }

  update(people) {
    const s = this.session;
    const t = now();
    s.lastFrame = t;
    if (!s.target) {
      const p = s.pick || { x: 0.5, y: 0.5 };
      const pick = people.find((q) => contains(q.box, p)) || minBy(people, (q) => dist(center(q.core), p));
      if (pick) {
        s.target = pick;
        s.eye = { ...pick.eye };
        s.scale = pick.scale;
        s.seen = sizeOf(pick);
        // frame as asked; otherwise keep the shot that was set up: its size class, and its exact size to hold
        s.size = s.asked || sizeOf(pick) || 'waist';
        s.holdScale = s.asked ? SHOTS[s.size].scale : pick.scale;
        // "Keep the current framing": hold the shot exactly as it is — their size and how high they sit in the
        // frame — not the nearest standard shot (a Thirds-like framing would otherwise jump to Full's).
        s.custom = s.asked ? null : { ...SHOTS[s.size], name: 'Current framing', short: 'Current', eyeLine: clamp(pick.eye.y, 0.1, 0.45) };
        s.holdLearnUntil = t + 1.5;
        s.lastSeen = t;
        s.phase = 'following';
        this.message = '';
        if (!s.gallery.length && pick.look) { s.gallery = [pick.look]; s.anchors = 1; s.galleryAt = t; }
      } else if (t - s.started > 4) this.message = 'No one is in the picture.';
      return;
    }
    // keep hold of the same person: by where they were and by what they look like
    const last = s.target;
    const gone = t - s.lastSeen;
    const reach = Math.min(0.5, 0.2 + Math.max(last.core.w, last.core.h) * 0.6 + gone * 0.15);
    const lc = center(last.core);
    // Someone a very different size (nearer or farther from the camera) isn't them, unless they've been gone a while.
    const sizeOk = (p) => p.outline !== last.outline || gone > 2 || Math.abs(Math.log(Math.max(0.02, p.box.h) / Math.max(0.02, last.box.h))) < 0.45;
    const candidates = people.map((p) => ({
      position: sizeOk(p) ? dist(center(p.core), lc) : Infinity,
      appearance: s.gallery.length && p.look ? galleryDistance(p.look, s.gallery) : null,
    }));
    let choice = chooseIdentity(candidates, reach, gone, { own: s.ownLook, others: s.otherLook });
    // A pick that isn't sure by looks must be right where they were (allowing for walking): when the
    // person is missed for a frame or two in a crowd, the nearest stranger mustn't take their place.
    // People seen at the same time as them are someone else: those are followed too (loosely) and
    // never taken for the person being followed unless their looks clearly match.
    const strangers = s.strangers || [];
    const isStranger = (p) => strangers.some((q) => dist(center(p.core), q) < Math.max(0.05, p.core.w * 0.6));
    if (choice && !choice.sure) {
      const tight = 0.03 + last.core.w * 0.5 + Math.min(gone, 3) * 0.2;
      if (candidates[choice.i].position > tight || (gone > 0.12 && isStranger(people[choice.i]))) choice = null;
    }
    // where everyone else is now
    // (someone no longer in view is forgotten, so the followed person coming back there isn't mistaken for them)
    const moved = (list) => strangers.map((q) => { const n = minBy(list, (p) => dist(center(p.core), q)); return n && dist(center(n.core), q) < 0.08 ? center(n.core) : null; }).filter(Boolean);
    if (choice) s.strangers = people.filter((_, j) => j !== choice.i).map((p) => center(p.core));
    else s.strangers = moved(people);
    if (choice) {
      const next = { ...people[choice.i] };
      // arms up or across the body can hide the landmarks for a moment: keep the head where it was
      if (next.outline && (!last.outline || s.headAt != null)) {
        if (s.headAt == null) s.headAt = t;
        if (t - s.headAt < 0.8) { next.eye = last.eye; next.core = last.core; next.outline = last.outline; }
      } else s.headAt = null;
      this.learn(s, next, candidates, choice.i, choice.sure, reach, gone, t);
      s.target = next;
      s.lastSeen = t;
      s.phase = 'following';
      this.message = '';
      const o = s.eye || next.eye;
      s.eye = { x: o.x + (next.eye.x - o.x) * 0.5, y: o.y + (next.eye.y - o.y) * 0.4 };
      // their size is smoothed a lot once framed (no zoom hunting), little while first framing them (no overshoot)
      if (next.scale != null) s.scale = s.scale != null ? s.scale + (next.scale - s.scale) * (s.locking ? 0.6 : 0.08) : next.scale;
      const z = sizeOf(next);
      if (z) s.seen = z;
      this.steer(s, next);
    } else {
      if (gone > 0.6) this.hold(s);
      s.phase = gone > 5 ? 'lost' : 'searching';
    }
  }
  /// Learns what the followed person looks like, only when it's certain who they are.
  learn(s, next, candidates, i, sure, reach, gone, t) {
    const alone = candidates.filter((c) => c.position < reach * 1.5).length === 1;
    if (!alone) s.aloneSince = null; else if (s.aloneSince == null) s.aloneSince = t;
    const settled = gone < 0.7 && s.aloneSince != null && t - s.aloneSince > 1;
    if (!(sure || settled) || !next.look) return;
    const d = candidates[i].appearance;
    if (d != null) s.ownLook = s.ownLook != null ? s.ownLook + (d - s.ownLook) * 0.2 : d;
    if (sure) candidates.forEach((c, j) => {
      if (j !== i && c.position < reach * 1.5 && c.appearance != null) s.otherLook = s.otherLook != null ? s.otherLook + (c.appearance - s.otherLook) * 0.2 : c.appearance;
    });
    if (t - s.galleryAt <= 0.7) return;
    s.galleryAt = t;
    if (s.gallery.length >= 6 && s.gallery.length > s.anchors) s.gallery.splice(s.anchors, 1);
    if (s.gallery.length < 6) s.gallery.push(next.look);
  }

  isVisca() { return this.link?.kind === 'visca'; }

  /// Pan, tilt and zoom toward the framing for this shot size.
  steer(s, person) {
    const eye = s.eye;
    if (!eye) return;
    const t = now();
    // after a manual zoom settles, hold whatever size was chosen
    if (s.manualZoomAt != null && t - s.manualZoomAt > 0.8) {
      s.manualZoomAt = null;
      s.zoomReadAt = t;
      if (s.scale != null) { s.holdScale = s.scale; if (!s.custom) s.size = classify(s.scale, person.ankles, person.hips) || s.size; }
    }
    const size = s.custom || SHOTS[s.size];
    if (!s.asked && t < s.holdLearnUntil && s.scale != null) s.holdScale = s.scale;

    let ey = size.eyeLine - eye.y; // eyes above the line: tilt up (corrected for the late picture below)
    // first lock-on: pan and zoom briskly to the framing, then hand over to the calm, smooth follow
    if (s.locking && t - s.lockStart > 6) s.locking = false;
    const k = s.speed * (s.locking ? 1.8 : 1);
    const fovX = s.fov, fovY = s.fov * 9 / 16;
    const latency = s.latency;
    s.eyeLog.push({ at: t, x: person.eye.x, fov: fovX });
    while (s.eyeLog.length && t - s.eyeLog[0].at > 8) s.eyeLog.shift();
    if (t - s.latencyAt > 2) { s.latencyAt = t; this.measureLatency(s); }

    // how fast they're really moving: their motion in the picture plus the camera's own motion then
    const dtFrame = Math.min(0.3, Math.max(0.03, s.lastEye ? t - s.lastEye.at : 0.07));
    if (s.lastEye) {
      const dt = t - s.lastEye.at;
      if (dt > 0.02 && dt < 0.6) {
        const vx = (person.eye.x - s.lastEye.p.x) / dt, vy = (person.eye.y - s.lastEye.p.y) / dt;
        s.imgVX += (vx - s.imgVX) * 0.35;
        s.imgVY += (vy - s.imgVY) * 0.35;
      } else { s.imgVX = 0; s.imgVY = 0; }
    }
    s.lastEye = { p: { ...person.eye }, at: t };
    const ta = t - latency + 0.05;
    const before = s.polls.filter((p) => p.at <= ta);
    let camRX = 0, camRY = 0;
    if (this.isVisca()) {
      const v = Cam.sentSpeed(s.sentLog, ta - 0.4, ta - 0.1);
      camRX = v.pan / 100 * s.gainPan / fovX;
      camRY = v.tilt / 100 * s.gainTilt / fovY;
    } else if (before.length >= 2) {
      const a = before[Math.max(0, before.length - 3)], b = before[before.length - 1];
      const dt = b.at - a.at;
      if (dt > 0.05 && dt < 1) { camRX = (b.pan - a.pan) / dt / fovX; camRY = (b.tilt - a.tilt) / dt / fovY; }
    }
    if (!this.isVisca() && s.polls.length >= 2) {
      // Canon: where they are in the room (where the camera pointed when the picture was taken, plus where they
      // were in it), and their speed from that. Steadier than adding picture and camera speeds measured at
      // slightly different moments, which swings while the camera speeds up and slows down.
      // The speed is the trend over the last 0.8 s (a straight-line fit), so detection wobble on someone standing
      // still doesn't read as walking.
      const wx = this.angleAt(s, 'pan', ta) + (person.eye.x - 0.5) * fovX;
      const wy = this.angleAt(s, 'tilt', ta) - (person.eye.y - 0.5) * fovY;
      const h = (s.world ||= []);
      if (h.length && t - h[h.length - 1].at > 0.6) h.length = 0; // a gap: start the trend again
      h.push({ x: wx, y: wy, at: t });
      while (h.length && t - h[0].at > 0.8) h.shift();
      if (h.length >= 4 && t - h[0].at > 0.3) {
        const n = h.length, mt = h.reduce((a, p) => a + p.at, 0) / n;
        const mx = h.reduce((a, p) => a + p.x, 0) / n, my = h.reduce((a, p) => a + p.y, 0) / n;
        let st = 0, sx = 0, sy = 0;
        for (const p of h) { const d = p.at - mt; st += d * d; sx += d * (p.x - mx); sy += d * (p.y - my); }
        if (st > 0) { s.moveX += (sx / st / fovX - s.moveX) * 0.5; s.moveY += (sy / st / fovY - s.moveY) * 0.5; }
      }
      // and the last ~0.35 s on its own, to notice quickly when they stop
      const r = h.filter((p) => t - p.at <= 0.35);
      if (r.length >= 3) {
        const n = r.length, mt = r.reduce((a, p) => a + p.at, 0) / n, mx = r.reduce((a, p) => a + p.x, 0) / n;
        let st = 0, sx = 0;
        for (const p of r) { const d = p.at - mt; st += d * d; sx += d * (p.x - mx); }
        s.recentX = st > 0 ? sx / st / fovX : null;
      } else s.recentX = null;
    } else {
      s.moveX += ((s.imgVX + camRX) - s.moveX) * 0.2;
      s.moveY += ((camRY - s.imgVY) - s.moveY) * 0.2;
    }
    // which way their whole body is turned (shoulders narrower than usual, head the same way)
    if (person.span != null) s.squareSpan = Math.max(person.span, (s.squareSpan ?? person.span) * 0.995);
    const turnNow = Cam.bodyTurn(person.facing, person.span, s.squareSpan);
    if (turnNow !== s.turn) { s.turn = turnNow; s.turnSince = t; }
    const bodyDir = t - s.turnSince > 0.3 ? s.turn : 0;

    // walking, as a steady speed the camera keeps up, eased in and out
    const walking = (v, wKey, spKey, min, toward, recent = null) => {
      let d = v > min ? 1 : v < -min ? -1 : 0;
      // They've stopped (or turned back): the last fraction of a second says so before the longer trend does.
      // Let go of the walk quickly, or the camera carries on past them and has to come back.
      const stopping = recent != null && s[wKey] !== 0 && Math.abs(s[spKey]) > 0 && recent * Math.sign(s[wKey]) < Math.abs(s[spKey]) * 0.4;
      if (stopping) d = 0;
      s[wKey] = Cam.walkWeight(s[wKey], d, dtFrame, Cam.walkConfirm(d, toward), stopping ? 0.15 : 0.6);
      const w = s[wKey];
      if (w === 0) { s[spKey] = 0; return 0; }
      if (d !== 0 && (d > 0) === (w > 0)) s[spKey] += (v - s[spKey]) * 0.15;
      if ((s[spKey] > 0) !== (w > 0)) return 0;
      const a = Math.abs(w);
      return s[spKey] * a * a * (3 - 2 * a);
    };
    const shiftXEarly = (now_) => this.cameraShift(s, 'pan', now_ - latency + 0.05, now_) / fovX;
    // a slow walk across a wide shot is only a few percent of the frame a second; count it as walking
    const walkMin = !this.isVisca() && s.polls.length >= 2 ? 0.04 : 0.12; // VISCA's speed estimate is rougher
    const walkVX = walking(s.moveX, 'walkW', 'walkSpeed', walkMin, bodyDir, s.recentX ?? null);
    const walkVY = walking(s.moveY, 'walkWY', 'walkSpeedY', walkMin * 1.25, 0);
    const walkingX = Math.abs(s.walkW) > 0.3, walkingY = Math.abs(s.walkWY) > 0.3;

    // lead room: the full lead only ahead of someone really walking; facing only nudges it
    // When they stop, the camera stops where it is and re-centres them slowly a moment later, instead of
    // swinging straight back.
    const leadWant = Cam.leadTarget(Math.abs(s.walkW) > 0.5 ? walkVX : 0, bodyDir, size.leadRoom);
    if (Math.abs(s.walkW) > 0.5) s.walkedAt = t;
    const justStopped = s.walkedAt != null && t - s.walkedAt < 1 && Math.abs(leadWant) < Math.abs(s.lead);
    if (justStopped) s.lead = clamp(eye.x - shiftXEarly(t) - 0.5, -0.25, 0.25); // keep them where they are (if well in frame)
    else s.lead += (leadWant - s.lead) * (Math.abs(leadWant) < Math.abs(s.lead) ? 0.04 : 0.06);
    // The picture is about `latency` seconds old. Work out where they are in the frame NOW: take off how far the
    // camera itself has turned since that picture (it knows where it's pointing), and add how far a walking
    // person has gone. Steering on the old picture alone makes the camera overshoot and swing back and forth.
    const shiftX = this.cameraShift(s, 'pan', t - latency + 0.05, t) / fovX;
    const shiftY = this.cameraShift(s, 'tilt', t - latency + 0.05, t) / fovY;
    const ahead = Math.abs(s.walkW) > 0.3 ? clamp(walkVX * latency, -0.15, 0.15) : 0;
    ey -= shiftY; // tilting up since the picture moved them down the frame
    const ex = clamp(eye.x - shiftX + ahead, -0.5, 1.5) - (0.5 + s.lead); // right of the mark: pan right

    const box = person.core;
    const urgency = Cam.edgeUrgency(box, eye.x, ex > 0);
    s.urgent = urgency > 0.3 || s.locking;

    // A small re-centre (not walking, not near the edge) only starts once they've been off the mark for a moment,
    // so a lean or a gesture doesn't set the camera off.
    if (Math.abs(ex) > size.deadX && !walkingX && urgency === 0) { if (s.offSince == null) s.offSince = t; } else s.offSince = null;
    if ((Math.abs(ex) > size.deadX && s.offSince != null && t - s.offSince > 0.35) || walkingX || urgency > 0) s.panning = true;
    else if (Math.abs(ex) < size.deadX * 0.5 && !walkingX) s.panning = false;
    if (s.tilt && (Math.abs(ey) > size.deadY || walkingY)) s.tilting = true;
    else if (!s.tilt || (Math.abs(ey) < size.deadY * 0.5 && !walkingY)) s.tilting = false;

    // camera speed in frames a second: their own speed plus a gentle pull toward the mark
    // Small re-centring moves (not walking, not near the edge) are gentle: a softer pull, eased in and out slowly,
    // like an operator drifting the shot over rather than nudging it.
    const rate = (e, move, on, prev, walk) => {
      const gentle = !walk && urgency < 0.2;
      const kp = Math.min(2.5, Math.min(1.6, 1.2 * k) * (1 + 1.5 * urgency)) * (gentle ? 0.6 : 1);
      const want = on ? move + kp * e : 0;
      return Cam.easeRate(prev, want, dtFrame, urgency > 0.3, k, gentle);
    };
    const camNowX = s.sentPan / 100 * s.gainPan / fovX, camNowY = s.sentTilt / 100 * s.gainTilt / fovY;
    const rx = rate(ex, walkVX, s.panning, camNowX, walkingX);
    const ry = rate(ey, walkVY, s.tilting, camNowY, walkingY);
    const units = (r, fov, g, correcting) => Cam.cameraSpeed(r * fov * 100 / Math.max(0.05, g), correcting);
    const pan = units(rx, fovX, s.gainPan, s.panning);
    const tilt = units(ry, fovY, s.gainTilt, s.tilting);

    // hold the shot size calmly: only when clearly wrong for 1.5 s, slowly, never hunting
    let zoom = 0, zr = null;
    if (s.zoom && s.manualZoomAt == null && s.holdScale != null && s.scale != null && person.scale != null) {
      // Canon reports its angle of view: allow for how far it has zoomed since the (late) picture was taken,
      // so a quick zoom stops on the right size instead of overshooting.
      const zoomedSince = !this.isVisca() && s.polls.length >= 2 ? this.angleAt(s, 'fov', ta) / s.fov : 1;
      const r = Math.log(s.holdScale / (s.scale * zoomedSince)); // positive: they look too small, zoom in
      zr = r;
      const dir = r > 0 ? 1 : -1;
      if (s.locking && !s.zooming && Math.abs(r) > 0.12) { s.zooming = true; s.zoomDir = dir; } // no waiting the first time
      else if (s.zooming) {
        if (Math.abs(r) < 0.08 || dir !== s.zoomDir) { s.zooming = false; s.zoomEnded = t; s.zoomWrongSince = null; }
      } else if (Math.abs(r) > 0.3) {
        if (s.zoomWrongSince == null) s.zoomWrongSince = t;
        const settled = t - s.zoomEnded > 2;
        const reversing = dir !== s.zoomDir && t - s.zoomEnded < 5;
        if (t - s.zoomWrongSince > 1.5 && settled && !reversing) { s.zooming = true; s.zoomDir = dir; }
      } else s.zoomWrongSince = null;
      if (s.zooming) {
        const v = s.locking ? Math.min(2.1, Math.max(0.2, Math.abs(r) * 2.2)) : Math.min(0.45, Math.max(0.04, Math.abs(r) * 0.3));
        zoom = Math.round((r > 0 ? v : -v) * 50) / 50;
      }
    } else if (s.zooming) { s.zooming = false; s.zoomEnded = t; }
    // framed: the size is right (or zoom is off) and they're inside the dead zone
    if (s.locking && !s.zooming && Math.abs(ex) < size.deadX && (zr == null || Math.abs(zr) < 0.12)) s.locking = false;
    this.send(s, pan, tilt, zoom);
  }

  /// Degrees the camera turned on one axis between two moments: from its position reports (Canon), or
  /// from the speeds it was sent (VISCA), plus what it has turned since the last report.
  cameraShift(s, axis, from, to) {
    const gain = axis === 'pan' ? s.gainPan : s.gainTilt;
    if (this.isVisca() || s.polls.length < 2) {
      const v = Cam.sentSpeed(s.sentLog, from, to);
      return (v[axis] / 100) * gain * (to - from);
    }
    const ps = s.polls;
    const at = (time) => this.angleAt(s, axis, time);
    const last = ps[ps.length - 1];
    const since = Math.max(0, to - Math.max(last.at, from));
    const sent = axis === 'pan' ? s.sentPan : s.sentTilt;
    return at(Math.min(to, last.at)) - at(from) + (sent / 100) * gain * since;
  }

  /// How late the picture really is. Where the person stands in the room is where the camera pointed when the
  /// picture was taken plus where they were in it. With the right delay that comes out as smooth movement; with
  /// a wrong one, every camera move leaves a bump in it. So try delays from 0.1 to 1.2 s and keep the smoothest.
  /// Needs the camera to have moved in the last few seconds (Canon position reports); NDI|HX, decoding and
  /// person detection together vary a lot between setups, and a wrong guess makes the camera overshoot or lag.
  measureLatency(s) {
    if (s.latencyFixed || this.isVisca() || s.polls.length < 12 || s.eyeLog.length < 25) return;
    const ps = s.polls;
    const pans = ps.map((p) => p.pan), fovs = ps.map((p) => p.fov || s.fov);
    if (Math.max(...pans) - Math.min(...pans) < 1.5) return; // the camera hardly moved: nothing to learn from
    if (Math.max(...fovs) / Math.min(...fovs) > 1.05) return; // zooming muddles it
    const log = s.eyeLog.filter((e) => e.at - 1.3 > ps[0].at);
    if (log.length < 20) return;
    // the person's picture positions on an even 0.1 s grid (detections wobble, so speeds are taken over 0.4 s)
    const grid = [];
    for (let at = log[0].at, j = 0; at <= log[log.length - 1].at; at += 0.1) {
      while (j < log.length - 2 && log[j + 1].at < at) j++;
      const a = log[j], b = log[j + 1];
      if (!b || b.at - a.at > 0.5) continue;
      const k = clamp((at - a.at) / (b.at - a.at || 1), 0, 1);
      grid.push({ at, x: a.x + (b.x - a.x) * k, fov: a.fov });
    }
    if (grid.length < 30) return;
    const cost = (L) => {
      const w = grid.map((g) => this.angleAt(s, 'pan', g.at - L) + (g.x - 0.5) * g.fov);
      let c = 0, pv = null;
      for (let i = 4; i < w.length; i++) {
        const v = (w[i] - w[i - 4]) / 0.4;
        if (pv != null) c += (v - pv) * (v - pv);
        pv = v;
      }
      return c;
    };
    let best = s.latency, bc = Infinity;
    for (let L = 0.1; L <= 1.2001; L += 0.05) { const c = cost(L); if (c < bc) { bc = c; best = L; } }
    if (bc < cost(s.latency) * 0.85) {
      s.latency = clamp(s.latency + (best - s.latency) * 0.5, 0.1, 1.2);
      this.measuredLatency = s.latency;
    }
  }

  /// Where the camera pointed (degrees) at a moment, from its position reports.
  angleAt(s, axis, time) {
    const ps = s.polls;
    if (!ps.length) return 0;
    if (time <= ps[0].at) return ps[0][axis];
    for (let i = 1; i < ps.length; i++) {
      if (ps[i].at >= time) { const a = ps[i - 1], b = ps[i]; return a[axis] + (b[axis] - a[axis]) * (time - a.at) / (b.at - a.at || 1); }
    }
    return ps[ps.length - 1][axis];
  }

  static leadTarget(walkVX, facing, leadRoom) {
    if (walkVX !== 0) return walkVX > 0 ? -leadRoom : leadRoom;
    return -facing * leadRoom * 0.35;
  }
  static bodyTurn(facing, span, square) {
    if (!facing || span == null || !square) return 0;
    return span < square * 0.7 ? facing : 0;
  }
  static walkWeight(w, moving, dt, rise, fall = 0.6) {
    const dir = w > 0 ? 1 : w < 0 ? -1 : 0;
    if (moving !== 0 && (dir === 0 || dir === moving)) return clamp(w + moving * dt / rise, -1, 1);
    const faded = w - dir * dt / fall;
    return dir > 0 ? Math.max(0, faded) : Math.min(0, faded);
  }
  static easeRate(prev, want, dt, urgent, k, gentle = false) {
    const slowing = Math.abs(want) < Math.abs(prev) || want * prev < 0;
    const accel = urgent ? 3 : gentle ? (slowing ? 0.9 : 0.45) : slowing ? 3 : 1.5; // frames a second, each second
    const limit = accel * Math.max(1, k) * dt;
    const step = Math.min(limit, Math.max(Math.abs(want - prev) * (slowing ? (gentle ? 0.3 : 0.5) : gentle ? 0.2 : 0.35), 0.003));
    return prev + clamp(want - prev, -step, step);
  }
  /// Hundredths of a degree a second (20 is the slowest). Settled, under 15 is no move; correcting, anything is at least the slowest.
  static cameraSpeed(raw, correcting) {
    if (Math.abs(raw) < (correcting ? 1 : 15)) return 0;
    return Math.round(Math.min(10000, Math.max(20, Math.abs(raw))) / 10) * 10 * (raw < 0 ? -1 : 1);
  }
  static walkConfirm(direction, bodyTurn) { return direction !== 0 && direction === bodyTurn ? 0.15 : 0.3; }
  static edgeUrgency(core, eyeX, right) {
    const gap = core.w < 0.5 ? (right ? 1 - (core.x + core.w) : core.x) : (right ? 1 - eyeX : eyeX) - 0.1;
    return clamp((0.28 - gap) / 0.28, 0, 1); // start hurrying a little before they reach the edge
  }
  static sentSpeed(log, from, to) {
    const span = to - from;
    if (span <= 0) return { pan: 0, tilt: 0 };
    let pan = 0, tilt = 0;
    log.forEach((e, i) => {
      const a = Math.max(from, e.at), b = Math.min(to, i + 1 < log.length ? log[i + 1].at : to);
      if (b > a) { pan += e.pan * (b - a); tilt += e.tilt * (b - a); }
    });
    return { pan: pan / span, tilt: tilt / span };
  }

  hold(s) { s.panning = false; s.tilting = false; s.zooming = false; this.send(s, 0, 0, 0, true); }
  drive(s, pan, tilt) {
    if (pan === s.sentPan && tilt === s.sentTilt) return;
    s.sentPan = pan; s.sentTilt = tilt;
    s.sentLog.push({ at: now(), pan, tilt });
    if (s.sentLog.length > 80) s.sentLog.splice(0, s.sentLog.length - 80);
    this.link.driveRaw(pan, tilt);
  }
  rampTick() {
    const s = this.session;
    if (!s || !this.link || s.wantPan == null) return;
    const t = now();
    const dt = clamp(t - (s.rampAt ?? t - 0.04), 0, 0.2);
    s.rampAt = t;
    // speed change allowed, in hundredths of a degree a second, each second (×fov/40 so it's the same in the picture)
    const k = s.fov / 40;
    const accel = (s.urgent ? 9000 : 3500) * k;
    const step = (cur, want) => {
      const lim = accel * dt;
      if (Math.abs(want - cur) <= lim) return want;
      const next = cur + Math.sign(want - cur) * lim;
      return Math.abs(next) < 20 && want === 0 ? 0 : Math.round(next / 10) * 10; // below the slowest speed: stopped
    };
    this.drive(s, step(s.sentPan, s.wantPan), step(s.sentTilt, s.wantTilt));
  }
  /// Pan and tilt speeds are not sent straight to the camera: they ramp toward the wanted speed 25 times a
  /// second (rampTick), so every speed-up and slow-down is a smooth curve instead of a step each time a new
  /// picture is looked at. `now_` sends at once (stopping when the picture is lost, or ending tracking).
  send(s, pan, tilt, zoom, now_ = false) {
    if (!this.link) return;
    s.wantPan = pan; s.wantTilt = tilt;
    if (now_) this.drive(s, pan, tilt); else this.rampTick();
    if (zoom !== s.sentZoom) {
      if (zoom === 0) s.zoomReadAt = now() + 0.4; // read where the zoom ended up once it has stopped
      s.sentZoom = zoom;
      this.link.zoom(zoom);
    }
  }

  async poll() {
    const s = this.session;
    if (!s || s.polling || !this.link) return;
    if (this.isVisca()) {
      // VISCA: only the angle of view, at the start and once a zoom has stopped
      if (s.sentZoom !== 0 || s.zoomReadAt == null || s.zoomReadAt > now()) return;
      s.polling = true;
      const z = await this.link.readZoom();
      s.polling = false;
      if (this.session !== s) return;
      if (z && z > 50) { s.fov = z / 100; s.zoomReadAt = null; } else s.zoomReadAt = now() + 1;
      return;
    }
    s.polling = true;
    const pos = await this.link.readPosition();
    s.polling = false;
    if (this.session !== s || !pos) return;
    const t = now();
    if (pos.zoom > 50) s.fov = pos.zoom / 100;
    const pan = pos.pan / 100, tilt = pos.tilt / 100;
    if (s.lastPos && t - s.lastPos.at > 0.1) {
      // how far it was asked to turn (the camera reacts about 0.15 s late) against how far it really turned
      const asked = (axis) => {
        const from = s.lastPos.at - 0.15, to = t - 0.15;
        let total = 0;
        s.sentLog.forEach((e, i) => {
          const a = Math.max(from, e.at), b = Math.min(to, i + 1 < s.sentLog.length ? s.sentLog[i + 1].at : to);
          if (b > a) total += e[axis] / 100 * (b - a);
        });
        return total;
      };
      const learn = (g, moved, want) => {
        if (Math.abs(want) <= 0.3 || moved * want <= 0) return g;
        const seen = Math.abs(moved) / Math.abs(want);
        return Number.isFinite(seen) ? g + (clamp(seen, 0.05, 1.5) - g) * 0.35 : g;
      };
      s.gainPan = learn(s.gainPan, pan - s.lastPos.pan, asked('pan'));
      s.gainTilt = learn(s.gainTilt, tilt - s.lastPos.tilt, asked('tilt'));
    }
    s.lastPos = { pan, tilt, at: t };
    s.polls.push({ at: t, pan, tilt, fov: pos.zoom > 50 ? pos.zoom / 100 : s.fov });
    if (s.polls.length > 48) s.polls.splice(0, s.polls.length - 48); // 12 s: enough to measure the picture delay
  }

  tick() {
    const t = now();
    const s = this.session;
    if (s) {
      this.poll();
      // the picture stopped coming in: stop the camera, so it never drifts on old frames
      if (t - s.lastFrame > 0.6 && (s.sentPan !== 0 || s.sentTilt !== 0 || s.sentZoom !== 0)) { this.hold(s); s.phase = 'searching'; this.pushStatus(); }
      if (!s.target && t - s.started > 4 && !this.message) { this.message = this.frameAt && t - this.frameAt < 2 ? 'No one is in the picture.' : 'The picture isn’t coming in.'; this.pushStatus(); }
      if (t - (this.statusAt || 0) > 1) this.pushStatus(); // camera control state changes
    }
    // Automatic picture: move to the camera's NDI source once it appears (NDI sources are found over a few seconds)
    if (this.source && this.cfg.video === 'auto' && !this.cfg.ndi && t - (this.videoCheckAt || 0) > 3) {
      this.videoCheckAt = t;
      if (this.sourceKey && this.sourceKey !== this.videoKey(this.cfg)) { this.stopSource(); this.ensureSource(); }
    }
    // stop the picture a few seconds after nobody needs it; drop the camera link a while after tracking ends
    if (this.source && this.sourceIdle && t - this.sourceIdle > 5) this.stopSource();
    if (!s && this.link && !this.link.stopped && this.stoppedAt && t - this.stoppedAt > 1.5) this.link.stop();
    if (s || this.watchers.size) this.idleSince = 0; else if (!this.idleSince) this.idleSince = t;
  }
  dispose() {
    this.halt();
    this.stopSource();
    setTimeout(() => this.link?.stop(), 800);
  }

  /// Outlines drawn on the dashboard follow each person smoothly instead of jumping with every frame.
  smoothBoxes() {
    const iou = (a, b) => {
      const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
      const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      const i = x * y;
      return i / (a.w * a.h + b.w * b.h - i || 1);
    };
    const ease = (prev, cur, k) => (prev ? { x: prev.x + (cur.x - prev.x) * k, y: prev.y + (cur.y - prev.y) * k, w: prev.w + (cur.w - prev.w) * k, h: prev.h + (cur.h - prev.h) * k } : { ...cur });
    const old = this.shown || [];
    const used = new Set();
    this.shown = this.people.map((p) => {
      let best = null, bv = 0.25;
      old.forEach((o, j) => { if (!used.has(j)) { const v = iou(o, p.box); if (v > bv) { bv = v; best = j; } } });
      if (best != null) used.add(best);
      return { ...ease(best != null ? old[best] : null, p.box, 0.6), o: p.outline };
    });
    const s = this.session;
    const t = s && s.target && s.phase === 'following' ? s.target.box : null;
    this.shownTarget = t ? ease(this.shownTarget, t, 0.6) : null;
  }

  // ---- state for the dashboard
  status() {
    const s = this.session;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const box = (b) => [r3(b.x), r3(b.y), r3(b.w), r3(b.h)];
    const recent = now() - this.peopleAt < 1.5;
    let text = this.message;
    let link = this.link && s ? this.link.state() : { ok: true, text: '' };
    if (s && !link.ok && now() - s.started < 3 && !this.link.online) link = { ok: true, text: '' }; // still connecting
    if (s && !link.ok) text = link.text;
    else if (s && !text) text = PHASE_TEXT[s.phase] || '';
    if (s && this.video.status !== 'live' && this.video.detail) text = this.video.detail;
    return {
      type: 'track-status', cam: this.key, tracking: !!s, phase: s ? s.phase : 'idle',
      // the framing button to light: the one asked for, or once someone is found, the standard shot being held
      // (none while keeping the current framing, and none before the person is found)
      size: s && (s.asked || (s.target && !s.custom)) ? s.size : null, asked: s ? s.asked : null, text,
      people: recent ? (this.shown || []).map((p) => ({ b: box(p), o: p.o ? 1 : 0 })) : [],
      target: s && this.shownTarget && s.phase === 'following' ? box(this.shownTarget) : null,
      video: this.video, camera: link, helper: this.tracker.detector.available(),
      delay: s ? Math.round(s.latency * 100) / 100 : this.measuredLatency ?? null,
      picture: (() => { const v = this.videoOf(); return v.kind === 'ndi' ? { kind: 'ndi', name: v.source, found: !!v.found } : { kind: v.kind }; })(),
    };
  }
  pushStatus(now_ = false) {
    // tell Companion (via the server) when tracking starts, stops, reframes or loses someone
    if (this.tracker.onChange) {
      const s = this.session;
      const sig = s ? `${s.phase}|${s.asked || (s.target && !s.custom ? s.size : '')}` : 'idle';
      if (sig !== this.remoteSig) { this.remoteSig = sig; this.tracker.onChange(this); }
    }
    if (!this.watchers.size) return;
    const t = now();
    const send = () => {
      this.statusTimer = null;
      this.statusAt = now();
      const st = this.status();
      for (const c of this.watchers) this.tracker.ndi.sendJSON(c, st);
    };
    if (now_ || t - this.statusAt >= 0.1) { if (this.statusTimer) clearTimeout(this.statusTimer); send(); }
    else if (!this.statusTimer) this.statusTimer = setTimeout(send, Math.max(10, (0.1 - (t - this.statusAt)) * 1000));
  }
}

// ------------------------------------------------------------------ all cameras
class Tracker {
  constructor(ndi) {
    this.ndi = ndi;
    this.cams = new Map();
    this.detector = new Detector();
    this.timer = setInterval(() => this.tick(), 250);
    // A hand on the same camera (an NDI joystick, zoom rocker or preset) takes over at once: tracking
    // stops and lets go of the camera's control, so the joystick's moves go through. The camera is
    // matched by its NDI name or by its IP address (NDI sources carry the camera's address), so it
    // works when tracking watches the Canon's own preview instead of NDI.
    ndi.on('ptz-manual', (source, kind) => {
      const url = (ndi.sources || []).find((x) => x.name === source)?.url || '';
      const ip = String(url).replace(/^[a-z]+:\/\//i, '').split(/[:/]/)[0];
      for (const c of this.cams.values()) {
        if (!c.session) continue;
        const v = c.videoOf();
        if (!((v.kind === 'ndi' && v.source === source) || (ip && ip === c.cfg.host))) continue;
        c.stopTracking(kind === 'zoom' ? 'Stopped: the camera was zoomed by hand.' : 'Stopped: the joystick took over.', true);
      }
    });
  }

  /** A camera's settings from a dashboard widget, made safe. */
  static norm(o = {}) {
    const proto = ['canon', 'visca-udp', 'visca-tcp'].includes(o.proto) ? o.proto : 'canon';
    const host = String(o.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').slice(0, 200);
    const defPort = proto === 'canon' ? 80 : proto === 'visca-udp' ? 52381 : 5678;
    const port = clamp(parseInt(o.port, 10) || defPort, 1, 65535);
    const video = ['auto', 'ndi', 'canon'].includes(o.video) ? o.video : 'auto';
    const ndi = String(o.ndi || '').slice(0, 300);
    const key = host ? `${proto}|${host}|${port}` : `video|${ndi}`;
    return { key, proto, host, port, video, ndi };
  }
  cam(o) {
    const cfg = Tracker.norm(o);
    let c = this.cams.get(cfg.key);
    if (!c) { c = new Cam(this, cfg); this.cams.set(cfg.key, c); }
    else if (JSON.stringify(c.cfg) !== JSON.stringify(cfg)) c.configure(cfg);
    return c;
  }

  /** What a dashboard client is showing: [{id, ...camera settings, frames}]. */
  watch(client, list) {
    const ids = {};
    const want = new Map();
    for (const o of Array.isArray(list) ? list.slice(0, 16) : []) {
      const c = this.cam(o);
      ids[String(o.id)] = c.key;
      const w = want.get(c) || { frames: false };
      w.frames = w.frames || !!o.frames;
      want.set(c, w);
    }
    this.ndi.sendJSON(client, { type: 'track-keys', map: ids });
    for (const c of this.cams.values()) {
      const w = want.get(c);
      if (w) c.watchers.add(client); else c.watchers.delete(client);
      if (w && w.frames) c.frameWatchers.add(client); else c.frameWatchers.delete(client);
      c.ensureSource();
    }
    for (const c of want.keys()) {
      this.ndi.sendJSON(client, c.status());
      if (c.frame && c.frameWatchers.has(client)) this.ndi.sendFrame(client, 'track:' + c.key, c.frame);
    }
  }
  command(client, m) {
    if (m.cmd === 'stopAll') return this.stopAll('Stopped.');
    const c = this.cam(m.cam || {});
    if (m.cmd === 'start') c.start({ point: m.point, size: m.size, speed: m.speed, tilt: m.tilt, zoom: m.zoom, latency: m.latency });
    else if (m.cmd === 'stop') c.stopTracking('Stopped.');
    else if (m.cmd === 'size') { if (c.session) c.setSize(m.size); else c.start({ size: m.size, speed: m.speed, tilt: m.tilt, zoom: m.zoom }); }
  }
  drop(client) {
    for (const c of this.cams.values()) { c.watchers.delete(client); c.frameWatchers.delete(client); c.ensureSource(); }
  }
  tracking() { return [...this.cams.values()].some((c) => c.session); }
  stopAll(why) { for (const c of this.cams.values()) c.stopTracking(why); }
  tick() {
    const t = now();
    for (const c of this.cams.values()) {
      c.tick();
      if (c.idleSince && t - c.idleSince > 120) { c.dispose(); this.cams.delete(c.key); }
    }
    if (![...this.cams.values()].some((c) => c.session || c.frameWatchers.size) && this.detector.proc && t - (this.lastBusy || t) > 60) this.detector.stop();
    if ([...this.cams.values()].some((c) => c.session || c.frameWatchers.size)) this.lastBusy = t;
  }
}

module.exports = { Tracker, Cam, CanonLink, ViscaLink, SHOTS, classify, chooseIdentity, _test: { Detector } };
