// Shared live state that every screen sees the same way:
//   • checklists and notes, with optional automatic reset (e.g. every Sunday morning)
//   • network checks (ping / TCP port) for the Status Board widget
'use strict';

const fs = require('fs');
const net = require('net');
const { execFile } = require('child_process');

const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,252}$/;

/** Most recent scheduled reset time at or before `now` (or 0 when the list never resets). */
function lastResetBoundary(list, now = Date.now()) {
  const every = list.reset || 'never';
  if (every === 'never') return 0;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(list.resetTime || '06:00'));
  const d = new Date(now);
  d.setHours(m ? parseInt(m[1], 10) : 6, m ? parseInt(m[2], 10) : 0, 0, 0);
  if (every === 'daily') {
    if (d.getTime() > now) d.setDate(d.getDate() - 1);
  } else {
    const day = Math.max(0, Math.min(6, parseInt(list.resetDay ?? 0, 10)));
    let back = (d.getDay() - day + 7) % 7;
    d.setDate(d.getDate() - back);
    if (d.getTime() > now) d.setDate(d.getDate() - 7);
  }
  return d.getTime();
}

class Live {
  /**
   * opts: { file, getDashboard(), broadcast(msg), runAction(a), writeVar(name, value), log() }
   */
  constructor(opts) {
    this.o = opts;
    try { this.shared = JSON.parse(fs.readFileSync(opts.file, 'utf8')) || {}; } catch { this.shared = {}; }
    this.pings = {}; // "host" or "host:port" -> { ok, ms, at }
    this.lastPing = new Map();
    this.pingBusy = new Set();
    setInterval(() => this.checkResets(), 20 * 1000);
    setInterval(() => this.pingLoop(), 1000);
    setInterval(() => this.automationTick(), 5000);
    setTimeout(() => this.automationTick(), 3000);
    setTimeout(() => this.checkResets(), 2000);
  }

  snapshot() { return { shared: this.shared, pings: this.pings, now: Date.now() }; }

  *widgets(type) {
    for (const p of this.o.getDashboard().pages || []) for (const w of p.widgets || []) if (!type || w.type === type) yield w;
  }
  widget(id) {
    for (const w of this.widgets()) if (w.id === id) return w;
    return null;
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      // forget state of widgets that no longer exist
      const ids = new Set([...this.widgets()].map((w) => w.id));
      for (const a of this.o.getDashboard().automations || []) ids.add('auto:' + a.id);
      for (const k of Object.keys(this.shared)) if (!ids.has(k)) delete this.shared[k];
      const tmp = this.o.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.shared, null, 1));
      fs.renameSync(tmp, this.o.file);
    }, 400);
  }
  set(id, value) {
    this.shared[id] = value;
    this.save();
    this.o.broadcast({ type: 'shared', id, value, now: Date.now() });
  }

  /** An operation from a screen: { op, ... }. Returns the new state. */
  op(id, body) {
    const w = this.widget(id);
    if (!w) throw new Error('No such widget');
    if (w.type === 'checklist') return this.listOp(w, body);
    throw new Error('This widget has no live state');
  }

  // ------------------------------------------------------------ checklists & notes
  listState(w) { return this.shared[w.id] || { checked: {}, text: w.list?.text || '', lastReset: Date.now() }; }
  listOp(w, { op, item, value, text }) {
    const s = { ...this.listState(w), checked: { ...this.listState(w).checked } };
    if (op === 'toggle') {
      if (!(w.list?.items || []).some((i) => i.id === item)) throw new Error('No such item');
      if (value ?? !s.checked[item]) s.checked[item] = true; else delete s.checked[item];
    } else if (op === 'reset') {
      s.checked = {};
      s.lastReset = Date.now();
    } else if (op === 'text') {
      s.text = String(text ?? '').slice(0, 20000);
    } else throw new Error('Unknown list action');
    this.set(w.id, s);
    return s;
  }
  checkResets() {
    const now = Date.now();
    for (const w of this.widgets('checklist')) {
      const b = lastResetBoundary(w.list || {}, now);
      if (!b) continue;
      const s = this.shared[w.id];
      if (!s) { this.shared[w.id] = { checked: {}, text: w.list?.text || '', lastReset: now }; this.save(); continue; }
      if ((s.lastReset || 0) < b) this.set(w.id, { ...s, checked: {}, lastReset: now });
    }
  }

  // ------------------------------------------------------------ network checks (Status Board)
  pingTargets() {
    const out = new Map(); // key -> { host, port, every }
    for (const w of this.widgets('status')) {
      const every = Math.max(3, Math.min(600, Number(w.status?.pingEvery) || 10)) * 1000;
      for (const it of w.status?.items || []) {
        if (it.kind !== 'ping') continue;
        const host = String(it.host || '').trim();
        if (!HOST_RE.test(host)) continue;
        const port = parseInt(it.port, 10);
        const key = port > 0 && port < 65536 ? `${host}:${port}` : host;
        const prev = out.get(key);
        out.set(key, { host, port: port > 0 && port < 65536 ? port : 0, every: prev ? Math.min(prev.every, every) : every });
      }
    }
    return out;
  }
  pingLoop() {
    const targets = this.pingTargets();
    for (const k of Object.keys(this.pings)) if (!targets.has(k)) delete this.pings[k];
    const now = Date.now();
    for (const [key, t] of targets) {
      if (this.pingBusy.has(key) || now - (this.lastPing.get(key) || 0) < t.every) continue;
      this.pingBusy.add(key);
      this.lastPing.set(key, now);
      const started = Date.now();
      const done = (ok, ms) => {
        this.pingBusy.delete(key);
        const prev = this.pings[key];
        const res = { ok, ms: ok ? Math.round(ms ?? Date.now() - started) : null, at: Date.now() };
        this.pings[key] = res;
        if (!prev || prev.ok !== res.ok || Math.abs((prev.ms || 0) - (res.ms || 0)) > 20) this.o.broadcast({ type: 'pings', pings: { [key]: res } });
      };
      if (t.port) {
        const sock = net.connect({ host: t.host, port: t.port });
        const end = (ok) => { sock.destroy(); done(ok); };
        sock.setTimeout(2000, () => end(false));
        sock.once('connect', () => end(true));
        sock.once('error', () => end(false));
      } else {
        execFile('/sbin/ping', ['-c', '1', '-t', '2', t.host], { timeout: 4000 }, (err, stdout) => {
          const m = /time[=<]([\d.]+)\s*ms/.exec(stdout || '');
          done(!err, m ? parseFloat(m[1]) : undefined);
        });
      }
    }
  }
}

Live.prototype.automationTick = function () {
  // Automation: switch every screen to a page on a schedule. Each rule fires once per
  // scheduled time; if the computer was asleep, a time up to 2 minutes late still fires.
  const now = new Date();
  for (const a of this.o.getDashboard().automations || []) {
    const due = automationDue(a, now);
    if (!due) continue;
    const key = due.toISOString();
    if (this.shared['auto:' + a.id]?.last === key) continue;
    this.set('auto:' + a.id, { last: key, at: Date.now() });
    this.fireAutomation(a, false);
  }
};
/**
 * Run an event: each of its actions in order (switch page, show a message, lock / unlock).
 * Actions that aren't filled in yet are skipped; one failing (e.g. no lock PIN) doesn't stop the others.
 */
Live.prototype.fireAutomation = function (a, manual) {
  const errors = [];
  for (const st of automationSteps(a)) {
    if (!stepReady(st)) continue;
    try { this.fireStep(a, st, manual); } catch (e) {
      errors.push(e.message);
      this.o.log?.(`[automation] “${a.name || a.id}”: ${e.message}`);
    }
  }
  if (manual && errors.length) throw new Error(errors[0]);
};
Live.prototype.fireStep = function (a, st, manual) {
  const how = manual ? 'ran' : 'fired';
  const where = st.screen && st.screen !== 'all' ? 'one screen' : 'all screens';
  if (st.action === 'lock') {
    const on = st.lockMode === 'unlock' ? false : st.lockMode === 'toggle' ? 'toggle' : true;
    this.o.setLock?.(st.screen || 'all', on);
    this.o.log?.(`[automation] ${how} “${a.name || a.id}” → ${on === true ? 'lock' : on === false ? 'unlock' : 'lock / unlock'} ${where}`);
    return;
  }
  if (st.action === 'message') {
    // a scheduled message: the same banner Companion can show
    const style = ['info', 'warn', 'alert'].includes(st.style) ? st.style : 'info';
    const seconds = st.untilDismissed ? 0 : Math.max(1, Math.min(600, +st.seconds || 10)); // 0 = stays up until someone dismisses it
    this.o.broadcast({ type: 'remote', command: 'message', screen: st.screen || 'all', text: String(st.text || '').slice(0, 300), seconds, style, automation: a.id });
    this.o.log?.(`[automation] ${how} “${a.name || a.id}” → message “${String(st.text || '').slice(0, 60)}”`);
    return;
  }
  this.o.broadcast({ type: 'automation', id: a.id, name: a.name || '', pageId: st.pageId, screen: st.screen || 'all', manual: !!manual });
  this.o.log?.(`[automation] ${how} “${a.name || a.id}” → page ${st.pageId} (${where})`);
};
/** An event's actions. (Events made before events could do several things kept their one action on the event itself.) */
function automationSteps(a) {
  if (Array.isArray(a?.steps)) return a.steps;
  return a ? [{ action: a.action || 'page', screen: a.screen, pageId: a.pageId, text: a.text, style: a.style, seconds: a.seconds, untilDismissed: a.untilDismissed, lockMode: a.lockMode }] : [];
}
/** Has this action got what it needs (a page, or a message)? */
function stepReady(st) {
  if (st.action === 'lock') return true;
  return st.action === 'message' ? !!String(st.text || '').trim() : !!st.pageId;
}
/** Has this event got at least one action ready to run? */
function automationReady(a) {
  return automationSteps(a).some(stepReady);
}

/** The scheduled time that is due right now (within the last 2 minutes), or null. */
function automationDue(a, now = new Date()) {
  if (!a || a.enabled === false || !automationReady(a)) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(a.time || ''));
  if (!m) return null;
  let due;
  if (a.kind === 'once') {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(a.date || ''));
    if (!d) return null;
    due = new Date(+d[1], +d[2] - 1, +d[3], +m[1], +m[2], 0, 0);
  } else {
    due = new Date(now);
    due.setHours(+m[1], +m[2], 0, 0);
    if (due > now) due.setDate(due.getDate() - 1); // e.g. just after midnight for a 23:59 rule
    if (!(a.days || []).map(Number).includes(due.getDay())) return null;
  }
  const late = now - due;
  return late >= 0 && late <= 2 * 60 * 1000 ? due : null;
}

module.exports = { Live, automationDue, automationSteps };
