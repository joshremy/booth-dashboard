#!/usr/bin/env node
// Booth Dashboard — a dashboard creator/editor for Bitfocus Companion.
// Zero dependencies: needs only Node.js 18+.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Satellite } = require('./satellite');
const { NDI } = require('./ndi');
const { Tracker } = require('./tracker');
const { Live, automationSteps } = require('./live');
const { CompanionCatalog } = require('./companion-catalog');
const { Updater } = require('./updater');
const APP_VERSION = require('./package.json').version;

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const DASHBOARD_FILE = path.join(DATA, 'dashboard.json');
const BACKUP_DIR = path.join(DATA, 'backups');
const SHARED_FILE = path.join(DATA, 'shared.json'); // live timer / checklist / notes state
const SCREENS_FILE = path.join(DATA, 'screens.json'); // names given to screens in the editor's Screens panel
const LOCKS_FILE = path.join(DATA, 'locks.json'); // which screens are locked (kept across restarts)

fs.mkdirSync(BACKUP_DIR, { recursive: true });

// ---------------------------------------------------------------- persistence
const DEFAULT_SETTINGS = {
  port: 8080,
  companionHost: '', // '' = auto-detect (127.0.0.1, then this computer's LAN addresses)
  companionPort: 8000,
  pollInterval: 300, // ms between variable polls
  satellitePort: 16622, // Companion Satellite API (live button images / feedbacks)
  ndiLibrary: '', // path to libndi.dylib ('' = find it automatically)
  editPin: '', // if set, network devices need this PIN to edit
  remoteControl: true, // let Companion (the Booth Dashboard module) control the screens
  lockPin: '', // 4–8 digits: unlocks a locked screen ('' = screen lock not set up)
  autoUpdateCheck: true, // look for a new version on GitHub once a day
};

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJSONAtomic(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

let settings = { ...DEFAULT_SETTINGS, ...readJSON(SETTINGS_FILE, {}) };
if (process.env.PORT) settings.port = Number(process.env.PORT);
writeJSONAtomic(SETTINGS_FILE, settings);

function defaultDashboard() {
  return {
    version: 1,
    rev: 1,
    canvas: { width: 1180, height: 820, background: '#0b0e13', grid: 10, snap: true, showTabs: true },
    watchVariables: ['internal:time_hms', 'internal:date_iso'],
    // New dashboards start in Liquid Glass, for new widgets and for Operate mode's menus and pop-ups.
    // (Existing dashboards without these keys stay on Simple; both can be changed in Settings → Styles.)
    newSkin: 'glass',
    menuSkin: 'glass',
    pages: [{ id: 'p_' + crypto.randomBytes(4).toString('hex'), name: 'Main', widgets: [] }],
  };
}
let dashboard = readJSON(DASHBOARD_FILE, null) || defaultDashboard();
if (!fs.existsSync(DASHBOARD_FILE)) writeJSONAtomic(DASHBOARD_FILE, dashboard);

let lastBackup = 0;
function saveDashboard() {
  writeJSONAtomic(DASHBOARD_FILE, dashboard);
  const now = Date.now();
  if (now - lastBackup > 10 * 60 * 1000) {
    // keep a rolling backup every 10 minutes of editing (last 30)
    lastBackup = now;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(BACKUP_DIR, `dashboard-${stamp}.json`), JSON.stringify(dashboard));
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json')).sort();
    while (files.length > 30) fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
  }
}

// ---------------------------------------------------------------- network helpers
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}
function isLocalRequest(req) {
  const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
  return ip === '127.0.0.1' || ip === '::1' || lanAddresses().includes(ip);
}

// ---------------------------------------------------------------- Companion client
const companion = {
  host: null, // resolved host
  ok: false,
  error: 'Not connected yet',
  lastOk: 0,
};

function companionBase(host = companion.host) {
  return `http://${host}:${settings.companionPort}`;
}

async function cfetch(pathname, opts = {}, host) {
  const h = host || companion.host;
  if (!h) throw new Error('Companion host not resolved');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout || 2500);
  try {
    const res = await fetch(companionBase(h) + pathname, { method: opts.method || 'GET', signal: ctrl.signal });
    const text = await res.text();
    return { status: res.status, text };
  } finally {
    clearTimeout(t);
  }
}

async function probeHost(host) {
  try {
    const r = await cfetch('/api/variable/internal/time_hms/value', { timeout: 1500 }, host);
    return r.status === 200;
  } catch {
    return false;
  }
}

async function resolveCompanion() {
  const candidates = settings.companionHost ? [settings.companionHost] : ['127.0.0.1', ...lanAddresses()];
  for (const h of candidates) {
    if (await probeHost(h)) {
      if (companion.host !== h) console.log(`[companion] connected at ${h}:${settings.companionPort}`);
      companion.host = h;
      sat.setTarget(h, parseInt(settings.satellitePort, 10) || 16622);
      setStatus(true, '');
      return true;
    }
  }
  companion.host = settings.companionHost || null;
  setStatus(false, `Cannot reach Companion on port ${settings.companionPort} (tried ${candidates.join(', ')}). Is Companion running with the HTTP API enabled?`);
  return false;
}

function setStatus(ok, error) {
  const changed = ok !== companion.ok || error !== companion.error;
  companion.ok = ok;
  companion.error = error;
  if (ok) companion.lastOk = Date.now();
  if (changed) broadcast({ type: 'status', status: statusPayload() });
}
function statusPayload() {
  return { ok: companion.ok, error: companion.error, host: companion.host, port: settings.companionPort, satellite: sat.status() };
}

// ---------------------------------------------------------------- Companion button images (Satellite subscriptions)
const sat = new Satellite();
sat.on('status', () => broadcast({ type: 'status', status: statusPayload() }));
let pendingStates = {};
let stateTimer = null;
sat.on('state', (loc, st) => {
  pendingStates[loc] = st;
  if (!stateTimer)
    stateTimer = setTimeout(() => {
      broadcast({ type: 'buttons', states: pendingStates });
      pendingStates = {};
      stateTimer = null;
    }, 40);
});
const LOC_TYPES = new Set(['press', 'hold', 'rotate-left', 'rotate-right', 'step']);
/** Which Companion button a widget mirrors for appearance/feedback ("page/row/col"), or null. */
function feedbackLoc(w) {
  const c = w.companion || {};
  if (!c.mode || c.mode === 'off') return null;
  let l = c.sameAsAction === false ? c.loc : null;
  if (!l) {
    if (w.type === 'button' || w.type === 'ndi') {
      const acts = Array.isArray(w.actions) ? w.actions : w.action ? [w.action] : [];
      const a = acts.find((a) => a && a.loc && (LOC_TYPES.has(a.type) || ((a.type === 'setVar' || a.type === 'toggleVar') && a.thenPress)));
      l = a && a.loc;
    } else if (w.control) l = w.control.tapPress && w.control.output !== 'rotate' && w.control.pressAfter === 'none' ? w.control.tapLoc : w.control.loc;
  }
  return l ? `${parseInt(l.page, 10)}/${parseInt(l.row, 10)}/${parseInt(l.col, 10)}` : null;
}
/** Other Companion buttons a widget watches the colour of (channel-strip mute/solo, status-board lights). */
function watchedLocs(w) {
  const out = [];
  const add = (l) => l && out.push(`${parseInt(l.page, 10)}/${parseInt(l.row, 10)}/${parseInt(l.col, 10)}`);
  if (w.type === 'strip') for (const k of ['mute', 'solo']) {
    const b = w.strip?.[k];
    if (b?.enabled && b.stateFrom === 'button') add(b.fbOther || b.action === 'toggleVar' ? b.fbLoc : b.loc);
  }
  if (w.type === 'status') for (const it of w.status?.items || []) if (it.kind === 'button') add(it.loc);
  return out;
}
function updateSatelliteSubs() {
  const locs = new Set();
  for (const p of dashboard.pages || []) for (const w of p.widgets || []) {
    const l = feedbackLoc(w);
    if (l) locs.add(l);
    for (const x of watchedLocs(w)) locs.add(x);
  }
  sat.setWidgetLocs(locs);
}

// Variable path for a "connection:name" reference
function variablePath(ref) {
  const i = ref.indexOf(':');
  if (i < 1) return null;
  const conn = ref.slice(0, i).trim();
  const name = ref.slice(i + 1).trim();
  if (!name) return null;
  if (conn === 'custom') return `/api/custom-variable/${encodeURIComponent(name)}/value`;
  return `/api/variable/${encodeURIComponent(conn)}/${encodeURIComponent(name)}/value`;
}

// ---------------------------------------------------------------- variables
const varValues = {}; // ref -> string | null (null = not found)
const recentlyWritten = new Map(); // ref -> timestamp (don't let a stale poll overwrite an optimistic write)

function collectVariableRefs() {
  const refs = new Set(dashboard.watchVariables || []);
  const re = /\$\(([^:()\s]+:[^()\s]+)\)/g;
  const walk = (v, key) => {
    if (typeof v === 'string') {
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(v))) refs.add(m[1]);
      if (/^(var|feedbackVar|valueVar)$/.test(key || '') && v.includes(':')) refs.add(v.trim());
    } else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) if (k !== 'image') walk(v[k], k);
  };
  walk(dashboard.pages);
  return [...refs].filter((r) => variablePath(r));
}

// Each variable is polled on its own schedule: the global "pollInterval" by default,
// or faster/slower when a widget (e.g. a meter) asks for its own refresh rate.
const TICK = 25;
let refsCache = null;
function pollPlan() {
  if (refsCache) return refsCache;
  const plan = new Map();
  for (const r of collectVariableRefs()) plan.set(r, settings.pollInterval);
  for (const p of dashboard.pages || []) for (const w of p.widgets || []) {
    const src = w.type === 'strip' ? w.strip?.meter || {} : w.control || {};
    const ms = parseInt(src.pollMs, 10);
    const ref = (src.var || '').trim().replace(/^\$\((.*)\)$/, '$1');
    if (ms > 0 && ref && variablePath(ref)) plan.set(ref, Math.min(plan.get(ref) ?? Infinity, Math.max(30, ms)));
  }
  return (refsCache = plan);
}
const lastPoll = new Map();
const inflight = new Set();
let lastSuccess = Date.now();
let lastReconnect = 0;
let lastProbe = 0;

function pollVariables() {
  const now = Date.now();
  if (!companion.ok) {
    if (now - lastReconnect > 3000) {
      lastReconnect = now;
      resolveCompanion().then((ok) => ok && (lastSuccess = Date.now()));
    }
    return;
  }
  const plan = pollPlan();
  if (!plan.size && now - lastProbe > 2000) {
    lastProbe = now;
    probeHost(companion.host).then((ok) => (ok ? setStatus(true, '') : setStatus(false, 'Lost connection to Companion')));
  }
  for (const [ref, interval] of plan) {
    if (inflight.has(ref) || now - (lastPoll.get(ref) || 0) < interval) continue;
    inflight.add(ref);
    lastPoll.set(ref, now);
    cfetch(variablePath(ref), { timeout: 2000 })
      .then((r) => {
        lastSuccess = Date.now();
        setStatus(true, '');
        const val = r.status === 200 ? r.text : null;
        const wrote = recentlyWritten.get(ref);
        if (wrote && Date.now() - wrote < 1200) return;
        if (varValues[ref] !== val) {
          varValues[ref] = val;
          broadcast({ type: 'vars', values: { [ref]: val } });
        }
      })
      .catch(() => {
        if (Date.now() - lastSuccess > 3000) setStatus(false, 'Lost connection to Companion');
      })
      .finally(() => inflight.delete(ref));
  }
}
setInterval(pollVariables, TICK);
function restartPolling() {
  refsCache = null;
}

// ---------------------------------------------------------------- actions
// Serialise requests per key so down/up, rotate ticks etc. arrive in order.
const queues = new Map();
function enqueue(key, fn) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(key, next.catch(() => {}));
  return next;
}
// Coalesce rapid variable writes (faders): only the latest pending value is sent.
const pendingWrites = new Map(); // name -> { value, promise }
function writeCustomVar(name, value) {
  const ref = 'custom:' + name;
  varValues[ref] = String(value);
  recentlyWritten.set(ref, Date.now());
  broadcast({ type: 'vars', values: { [ref]: String(value) } });
  const pending = pendingWrites.get(name);
  if (pending) {
    pending.value = String(value);
    return pending.promise;
  }
  const entry = { value: String(value) };
  pendingWrites.set(name, entry);
  entry.promise = enqueue('var:' + name, async () => {
    pendingWrites.delete(name);
    const r = await cfetch(`/api/custom-variable/${encodeURIComponent(name)}/value?value=${encodeURIComponent(entry.value)}`, { method: 'POST' });
    recentlyWritten.set(ref, Date.now());
    if (r.status >= 300) throw new Error(`Companion: ${r.text || r.status}`);
    return { ok: true };
  });
  return entry.promise;
}

const LOC_ACTIONS = new Set(['press', 'down', 'up', 'rotate-left', 'rotate-right']);
function locPath(loc, verb) {
  const p = parseInt(loc.page, 10), r = parseInt(loc.row, 10), c = parseInt(loc.col, 10);
  if (![p, r, c].every(Number.isFinite)) throw new Error('Invalid button location');
  return `/api/location/${p}/${r}/${c}/${verb}`;
}

async function runAction(a) {
  if (!companion.host) throw new Error('Companion not connected');
  if (LOC_ACTIONS.has(a.type)) {
    const key = `loc:${a.loc.page}/${a.loc.row}/${a.loc.col}`;
    const times = Math.min(50, Math.max(1, parseInt(a.times || 1, 10)));
    return enqueue(key, async () => {
      for (let i = 0; i < times; i++) {
        const r = await cfetch(locPath(a.loc, a.type), { method: 'POST' });
        if (r.status >= 300) throw new Error(`Companion: ${r.text || r.status}`);
      }
      return { ok: true };
    });
  }
  if (a.type === 'step') {
    const key = `loc:${a.loc.page}/${a.loc.row}/${a.loc.col}`;
    return enqueue(key, async () => {
      const r = await cfetch(locPath(a.loc, 'step') + `?step=${encodeURIComponent(a.step || 1)}`, { method: 'POST' });
      if (r.status >= 300) throw new Error(`Companion: ${r.text || r.status}`);
      return { ok: true };
    });
  }
  if (a.type === 'setVar') {
    if (!a.name) throw new Error('No custom variable name');
    return writeCustomVar(String(a.name).replace(/^custom:/, ''), a.value ?? '');
  }
  throw new Error('Unknown action ' + a.type);
}

// ---------------------------------------------------------------- SSE clients
const clients = new Set();
function broadcast(msg, except) {
  const data = `data: ${JSON.stringify(msg)}\n\n`;
  for (const c of clients) if (c !== except) c.res.write(data);
}
setInterval(() => {
  for (const c of clients) c.res.write(': ping\n\n');
}, 15000);

// ---------------------------------------------------------------- Check for Updates (Settings → Updates)
const updater = new Updater({
  root: ROOT,
  dataDir: DATA,
  version: APP_VERSION,
  autoCheck: () => settings.autoUpdateCheck !== false,
  broadcast: (update) => broadcast({ type: 'update', update }),
  log: (m) => console.log(m),
});

// ---------------------------------------------------------------- connected screens (the editor's Screens panel)
// Each open dashboard reports which device it is, its mode, the page it's showing and its screen
// size; editors get the list live. Names given in the editor are kept per device.
let screenNames = {};
try { screenNames = JSON.parse(fs.readFileSync(SCREENS_FILE, 'utf8')) || {}; } catch {}
const clip = (v, n = 60) => String(v ?? '').slice(0, n);
function screensPayload() {
  return [...clients].filter((c) => c.device).map((c) => ({
    client: c.id, device: c.device, name: screenNames[c.device] || c.name || 'Screen', autoName: c.name || 'Screen', named: !!screenNames[c.device],
    kind: c.kind, ip: c.ip, mode: c.mode, pageId: c.pageId, w: c.w, h: c.h, visible: c.visible !== false, since: c.since, seen: c.seen,
    locked: isLocked(c.device),
    sw: c.sw, sh: c.sh, dpr: c.dpr, aw: c.aw, ah: c.ah, op: c.op || null, standalone: c.standalone, touch: c.touch, os: c.os, browser: c.browser,
  }));
}
// ---------------------------------------------------------------- screen lock
// A locked screen covers the dashboard (in Operate mode) until someone types the lock PIN. "All screens"
// is one switch, so screens that connect later are locked too; a screen unlocked with the PIN while
// everything is locked is remembered as an exception until the next "lock all".
let locks = (() => {
  const l = readJSON(LOCKS_FILE, {});
  return { all: !!l.all, devices: new Set(l.devices || []), except: new Set(l.except || []), at: +l.at || 0 };
})();
function isLocked(device) {
  return !!device && ((locks.all && !locks.except.has(device)) || locks.devices.has(device));
}
function locksPayload() {
  return { all: locks.all, devices: [...locks.devices], except: [...locks.except], at: locks.at, pinLength: String(settings.lockPin || '').length };
}
function locksChanged() {
  writeJSONAtomic(LOCKS_FILE, { all: locks.all, devices: [...locks.devices], except: [...locks.except], at: locks.at });
  broadcast({ type: 'locks', locks: locksPayload() });
  screensChanged();
}
/**
 * Lock or unlock screens. target: 'all', 'others' (every screen but `from`), or a device id.
 * on: true (lock), false (unlock) or 'toggle'. Returns how many connected screens changed.
 */
function setLock(target, on, from = '') {
  target = String(target || 'all');
  if (on === 'toggle') on = target === 'all' || target === 'others' ? !(locks.all || locks.devices.size) : !isLocked(target);
  if (on && !settings.lockPin) throw new Error('Set a screen lock PIN first (Settings or the ☰ menu → Screen lock)');
  const devicesNow = [...new Set([...clients].map((c) => c.device).filter(Boolean))];
  const before = new Map(devicesNow.map((d) => [d, isLocked(d)]));
  if (target === 'all' || target === 'others') {
    const keep = target === 'others' && from ? from : '';
    const keepLocked = keep && isLocked(keep);
    locks.devices.clear();
    locks.except.clear();
    locks.all = !!on;
    if (on && keep) locks.except.add(keep); // "lock every other screen": not the one asking
    if (!on && keepLocked) locks.devices.add(keep);
  } else if (on) {
    locks.devices.add(target);
    locks.except.delete(target);
  } else {
    locks.devices.delete(target);
    if (locks.all) locks.except.add(target);
  }
  if (on) locks.at = Date.now();
  locksChanged();
  return devicesNow.filter((d) => before.get(d) !== isLocked(d)).length;
}
// wrong PINs: after 5 in a row, wait 30 s (doubling up to 5 minutes) before trying again
const pinTries = new Map();
function pinWait(key) {
  const t = pinTries.get(key);
  return t && t.until > Date.now() ? Math.ceil((t.until - Date.now()) / 1000) : 0;
}
function pinWrong(key) {
  const t = pinTries.get(key) || { n: 0, until: 0, penalty: 15 };
  t.n++;
  if (t.n >= 5) { t.penalty = Math.min(300, t.penalty * 2); t.until = Date.now() + t.penalty * 1000; t.n = 0; }
  pinTries.set(key, t);
  return pinWait(key);
}

let screensTimer = null;
function screensChanged() {
  clearTimeout(screensTimer);
  screensTimer = setTimeout(() => { broadcast({ type: 'screens', screens: screensPayload() }); remoteChanged(); }, 250);
}

// ---------------------------------------------------------------- remote control (the Booth Dashboard Companion module)
// GET /api/remote/state and the /api/remote/events stream give the module a small summary (pages, screens,
// automations, checklists); POST /api/remote/command asks screens to change page, show a message, etc.
const remoteClients = new Set();
function pageLabelOf(p) {
  const parent = p.parentId && (dashboard.pages || []).find((x) => x.id === p.parentId);
  return parent ? `${parent.name} › ${p.name}` : p.name;
}
function pagesInOrder() {
  // top-level pages in order, each followed by its subpages (same order as the dashboard's page tabs)
  const all = dashboard.pages || [];
  const out = [];
  for (const p of all.filter((x) => !x.parentId || !all.some((y) => y.id === x.parentId))) {
    out.push(p);
    for (const c of all.filter((x) => x.parentId === p.id)) out.push(c);
  }
  return out;
}
function remoteState() {
  const devices = new Map(Object.entries(screenNames).map(([device, name]) => [device, { device, name, connected: false }]));
  const screens = screensPayload();
  for (const s of screens) devices.set(s.device, { device: s.device, name: s.name, connected: true });
  for (const d of devices.values()) d.locked = isLocked(d.device);
  const lists = [];
  for (const p of dashboard.pages || []) for (const w of p.widgets || []) if (w.type === 'checklist' && (w.list?.mode || 'checklist') !== 'notes') {
    const items = w.list?.items || [];
    const checked = live.listState(w).checked || {};
    const done = items.filter((i) => checked[i.id]).length;
    lists.push({ id: w.id, name: w.label || 'Checklist', page: p.name, done, total: items.length, items: items.map((i) => ({ id: i.id, text: String(i.text || '').slice(0, 80), done: !!checked[i.id] })) });
  }
  return {
    cameras: trackedCameras(),
    checks: deviceChecks(),
    enabled: settings.remoteControl !== false,
    pages: pagesInOrder().map((p) => ({ id: p.id, name: p.name, label: pageLabelOf(p), parentId: p.parentId || null })),
    screens,
    devices: [...devices.values()],
    automations: (dashboard.automations || []).map((a) => {
      // what the event does: its kinds of action, e.g. ['page', 'lock']
      const steps = automationSteps(a);
      const kinds = [...new Set(steps.map((st) => (['message', 'lock'].includes(st.action) ? st.action : 'page')))];
      return { id: a.id, name: a.name || 'Untitled event', action: kinds.length === 1 ? kinds[0] : 'multi', kinds, pageId: steps.find((st) => !['message', 'lock'].includes(st.action))?.pageId };
    }),
    lock: { all: locks.all, pinSet: !!settings.lockPin },
    checklists: lists,
  };
}
/** Cameras that have an auto tracking widget on the dashboard, with what each is doing (for Companion). */
function trackedCameras() {
  const out = new Map();
  for (const p of dashboard.pages || []) for (const w of p.widgets || []) {
    if ((w.type !== 'track' && w.type !== 'trackbtns') || !w.track?.host) continue;
    const cfg = Tracker.norm(w.track);
    if (out.has(cfg.key)) continue;
    const cam = ndi.tracker.cams.get(cfg.key);
    const st = cam ? cam.status() : null;
    const ndiName = st?.picture?.kind === 'ndi' ? st.picture.name : cfg.ndi;
    out.set(cfg.key, {
      id: cfg.key, widget: w.id, name: ndiName || (w.label && w.label !== 'Auto tracking' ? w.label : cfg.host), host: cfg.host,
      tracking: !!st?.tracking, phase: st?.phase || 'idle', size: st?.size || null, text: st?.text || '',
    });
  }
  return [...out.values()];
}
/** Status Board network checks (ping / port), with their latest result (for Companion). */
function deviceChecks() {
  const out = [];
  const seen = new Set();
  const snap = live.snapshot().pings || {};
  for (const p of dashboard.pages || []) for (const w of p.widgets || []) {
    if (w.type !== 'status') continue;
    for (const it of w.status?.items || []) {
      if (it.kind !== 'ping' || !String(it.host || '').trim()) continue;
      const port = parseInt(it.port, 10);
      const key = port > 0 && port < 65536 ? `${String(it.host).trim()}:${port}` : String(it.host).trim();
      const id = `${w.id}:${it.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const r = snap[key];
      out.push({ id, name: it.name || key, target: key, ok: r ? r.ok : null, ms: r?.ms ?? null });
    }
  }
  return out;
}
// ---- the Companion module package that comes with this copy (Settings → Companion offers it as a download)
// Packaged app: Contents/Resources/companion-module/booth-dashboard-<v>.tgz (beside the server's folder).
// Source version: companion-module/booth-dashboard-<v>.tgz once built with `npm run package`.
function companionModule() {
  for (const dir of [path.join(ROOT, '..', 'companion-module'), path.join(ROOT, 'companion-module')]) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^booth-dashboard-.+\.tgz$/.test(f)); } catch {}
    if (files.length) {
      const file = files.sort().pop();
      return { file: path.join(dir, file), version: file.replace(/^booth-dashboard-|\.tgz$/g, '') };
    }
  }
  let version = null;
  try { version = require('./companion-module/package.json').version; } catch {}
  return { file: null, version };
}
const remoteModules = new Map(); // event stream → { version, ip, since }: the module connections open now
function modulePayload() {
  const m = companionModule();
  const connections = [...remoteModules.values()].map((c) => ({ version: c.version, ip: c.ip, since: c.since }));
  return { version: m.version, available: !!m.file, connections, remoteControl: settings.remoteControl !== false };
}

let remoteTimer = null;
function remoteChanged() {
  if (!remoteClients.size) return;
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(() => {
    const data = `data: ${JSON.stringify({ type: 'state', state: remoteState() })}\n\n`;
    for (const c of remoteClients) c.write(data);
  }, 200);
}
setInterval(() => { for (const c of remoteClients) c.write(': ping\n\n'); }, 15000);
const REMOTE_COMMANDS = ['page', 'mode', 'message', 'clear-message', 'identify', 'reload'];
const TRACK_SIZES = ['shoulders', 'waist', 'full', 'wide'];
function applyScreenInfo(c, q) {
  if (q.device != null) c.device = clip(q.device, 40);
  if (q.name != null) c.name = clip(q.name);
  if (q.kind != null) c.kind = clip(q.kind, 12);
  if (q.mode != null) c.mode = q.mode === 'edit' ? 'edit' : 'operate';
  if (q.pageId != null) c.pageId = clip(q.pageId, 40);
  if (q.w != null) c.w = Math.max(0, Math.min(10000, parseInt(q.w, 10) || 0));
  if (q.h != null) c.h = Math.max(0, Math.min(10000, parseInt(q.h, 10) || 0));
  if (q.visible != null) c.visible = q.visible !== false && q.visible !== 'false';
  const n = (v, max = 20000) => Math.max(0, Math.min(max, Math.round(+v) || 0));
  if (q.sw != null) c.sw = n(q.sw);
  if (q.sh != null) c.sh = n(q.sh);
  if (q.aw != null) c.aw = n(q.aw);
  if (q.ah != null) c.ah = n(q.ah);
  if (q.dpr != null) c.dpr = Math.max(0, Math.min(8, +q.dpr || 1));
  // where its canvas sits in Operate mode and how tall its status bar is (for the editor's preview)
  if (q.op !== undefined) {
    const o = q.op && typeof q.op === 'object' ? q.op : null;
    const f = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(+v) ? +v : 0));
    c.op = o ? { sat: f(o.sat, 0, 200), sar: f(o.sar, 0, 200), cx: f(o.cx, -5000, 5000), cy: f(o.cy, -5000, 5000), k: f(o.k, 0.01, 20) || 1, vw: f(o.vw, 0, 20000) } : null;
  }
  if (q.standalone != null) c.standalone = !!q.standalone;
  if (q.touch != null) c.touch = !!q.touch;
  if (q.os != null) c.os = clip(q.os, 30);
  if (q.browser != null) c.browser = clip(q.browser, 30);
  c.seen = Date.now();
}

// ---------------------------------------------------------------- full Companion variable list (Variables tab)
const catalog = new CompanionCatalog({
  target: () => (companion.ok && companion.host ? { host: companion.host, port: settings.companionPort } : null),
  log: (m) => console.log(m),
});

// ---------------------------------------------------------------- live shared state (timers, checklists, network checks)
const live = new Live({
  file: SHARED_FILE,
  getDashboard: () => dashboard,
  broadcast: (m) => { broadcast(m); if (m.type === 'shared' || m.type === 'pings') remoteChanged(); },
  runAction: (a) => runAction(a),
  setLock: (target, on) => setLock(target, on),
  writeVar: (name, value) => (companion.ok ? writeCustomVar(name, value) : Promise.reject(new Error('offline'))),
  log: (m) => console.log(m),
});

// ---------------------------------------------------------------- HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}
function canEdit(req) {
  if (!settings.editPin || isLocalRequest(req)) return true;
  return req.headers['x-edit-pin'] === settings.editPin;
}
/** The new version for the menu bar menu ("Update to … Available"), or null. */
function updateForMenu() {
  const u = updater.state();
  return u.available && u.skip !== u.latest ? u.latest : null;
}
function publicSettings(req) {
  const local = isLocalRequest(req);
  const s = { ...settings, hasPin: !!settings.editPin, hasLockPin: !!settings.lockPin, isLocal: local, lanAddresses: lanAddresses(), appVersion: APP_VERSION };
  if (!local) { delete s.editPin; delete s.lockPin; }
  return s;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    // ---- API
    if (p === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const client = { res, id: url.searchParams.get('client') || '', ip: (req.socket.remoteAddress || '').replace('::ffff:', ''), since: Date.now() };
      applyScreenInfo(client, Object.fromEntries(['device', 'name', 'kind', 'mode', 'pageId', 'w', 'h'].map((k) => [k, url.searchParams.get(k)]).filter(([, v]) => v != null)));
      clients.add(client);
      screensChanged();
      res.write(`retry: 1500\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'hello', dashboard, values: varValues, status: statusPayload(), buttons: Object.fromEntries(sat.states), live: live.snapshot(), locks: locksPayload(), appVersion: APP_VERSION, update: updater.state() })}\n\n`);
      req.on('close', () => { clients.delete(client); screensChanged(); });
      return;
    }
    // ---- the Companion module package (Settings → Companion)
    if (p === '/api/companion-module' && req.method === 'GET') return send(res, 200, modulePayload());
    if (p === '/api/companion-module/download' && req.method === 'GET') {
      const m = companionModule();
      if (!m.file) return send(res, 404, { error: 'This copy of Booth Dashboard doesn’t include the Companion module package' });
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store', 'Content-Length': fs.statSync(m.file).size,
        'Content-Disposition': `attachment; filename="booth-dashboard-companion-module-${m.version}.tgz"` });
      return fs.createReadStream(m.file).pipe(res);
    }

    // ---- remote control (Booth Dashboard Companion module)
    if (p.startsWith('/api/remote/')) {
      if (settings.remoteControl === false) return send(res, 403, { error: 'Remote control is turned off in Booth Dashboard settings' });
      if (!canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      if (p === '/api/remote/state' && req.method === 'GET') return send(res, 200, remoteState());
      if (p === '/api/remote/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`retry: 2000\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'state', state: remoteState() })}\n\n`);
        remoteClients.add(res);
        remoteModules.set(res, { version: clip(req.headers['x-booth-module-version'] || '', 20) || null, ip: (req.socket.remoteAddress || '').replace('::ffff:', ''), since: Date.now() });
        req.on('close', () => { remoteClients.delete(res); remoteModules.delete(res); });
        return;
      }
      if (p === '/api/remote/command' && req.method === 'POST') {
        const b = await readBody(req, 16384);
        const cmd = String(b.command || '');
        const screen = b.screen ? clip(b.screen, 60) : 'all';
        if (cmd === 'lock' || cmd === 'unlock' || cmd === 'toggle-lock') {
          try { return send(res, 200, { ok: true, screens: setLock(screen, cmd === 'toggle-lock' ? 'toggle' : cmd === 'lock') }); }
          catch (e) { return send(res, 409, { error: e.message }); }
        }
        if (REMOTE_COMMANDS.includes(cmd)) {
          const msg = { type: 'remote', command: cmd, screen };
          if (cmd === 'page') {
            if (b.step) msg.step = Math.sign(+b.step) || 1;
            else {
              // a page by id, name or "Parent › Child" label (case doesn't matter)
              const want = String(b.page ?? '').trim().toLowerCase();
              const page = (dashboard.pages || []).find((x) => x.id === b.page) || pagesInOrder().find((x) => x.name.toLowerCase() === want || pageLabelOf(x).toLowerCase() === want);
              if (!page) return send(res, 404, { error: `No page called “${b.page}”` });
              msg.pageId = page.id;
            }
          }
          if (cmd === 'mode') msg.mode = b.mode === 'edit' ? 'edit' : 'operate';
          if (cmd === 'message') {
            msg.text = clip(b.text, 300);
            msg.seconds = b.untilDismissed ? 0 : Math.max(1, Math.min(600, +b.seconds || 5)); // 0 = until dismissed
            msg.style = ['info', 'warn', 'alert'].includes(b.style) ? b.style : 'info';
          }
          broadcast(msg);
          return send(res, 200, { ok: true, screens: screensPayload().filter((s) => screen === 'all' || s.device === screen).length });
        }
        if (cmd === 'automation') {
          const rule = (dashboard.automations || []).find((a) => a.id === b.id || (a.name || '').toLowerCase() === String(b.id || '').toLowerCase());
          if (!rule) return send(res, 404, { error: 'No such automation event' });
          try { live.fireAutomation(rule, true); } catch (e) { return send(res, 409, { error: e.message }); }
          return send(res, 200, { ok: true });
        }
        if (cmd === 'track') {
          // auto tracking from Companion: start / stop / toggle a camera, or reframe it
          const cam = trackedCameras().find((c) => c.id === b.camera || c.name.toLowerCase() === String(b.camera || '').toLowerCase() || c.host === b.camera);
          if (!cam && b.action !== 'stop-all') return send(res, 404, { error: 'No auto tracking camera called “' + (b.camera || '') + '”' });
          if (b.action === 'stop-all') { ndi.tracker.stopAll('Stopped from Companion.'); return send(res, 200, { ok: true }); }
          const w = live.widget(cam.widget);
          const t = w.track || {};
          const size = TRACK_SIZES.includes(b.size) ? b.size : null;
          const opts = { cam: t, speed: t.speed, tilt: t.tilt !== false, zoom: t.zoom !== false };
          const start = (sz) => ndi.tracker.command(null, { ...opts, cmd: 'start', size: sz || (t.shot && t.shot !== 'auto' ? t.shot : null) });
          if (b.action === 'start') start(size);
          else if (b.action === 'stop') ndi.tracker.command(null, { ...opts, cmd: 'stop' });
          else if (b.action === 'toggle') cam.tracking ? ndi.tracker.command(null, { ...opts, cmd: 'stop' }) : start(size);
          else if (b.action === 'size') { if (!size) return send(res, 400, { error: 'Pick a framing' }); ndi.tracker.command(null, { ...opts, cmd: 'size', size }); }
          else return send(res, 400, { error: 'Unknown tracking action' });
          remoteChanged();
          return send(res, 200, { ok: true });
        }
        if (cmd === 'checklist-tick') {
          const w = live.widget(b.id);
          if (!w || w.type !== 'checklist') return send(res, 404, { error: 'No such checklist' });
          const want = String(b.item || '').trim().toLowerCase();
          const item = (w.list?.items || []).find((i) => i.id === b.item || String(i.text || i.label || '').trim().toLowerCase() === want);
          if (!item) return send(res, 404, { error: 'No such item on that checklist' });
          live.op(w.id, { op: 'toggle', item: item.id, value: b.value === 'tick' ? true : b.value === 'untick' ? false : undefined });
          return send(res, 200, { ok: true });
        }
        if (cmd === 'checklist-reset') {
          const w = live.widget(b.id);
          if (!w || w.type !== 'checklist') return send(res, 404, { error: 'No such checklist' });
          live.op(w.id, { op: 'reset' });
          return send(res, 200, { ok: true });
        }
        return send(res, 400, { error: `Unknown command “${cmd}”` });
      }
      return send(res, 404, { error: 'Not found' });
    }
    // ---- connected screens
    if (p === '/api/screens' && req.method === 'GET') return send(res, 200, { screens: screensPayload(), devices: remoteState().devices });
    // Screens panel → Identify: show a screen's name in big letters (works even with Companion control off)
    if (p === '/api/screens/identify' && req.method === 'POST') {
      if (!canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      const body = await readBody(req, 4096);
      broadcast({ type: 'remote', command: 'identify', screen: body.screen ? clip(body.screen, 60) : 'all' });
      return send(res, 200, { ok: true });
    }
    // Lock / unlock screens: from the editor (Screens panel) or a dashboard button
    if (p === '/api/screens/lock' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const fromScreen = [...clients].find((x) => x.id && x.id === body.client);
      if (!canEdit(req) && !fromScreen) return send(res, 403, { error: 'Edit PIN required' });
      const on = body.lock === 'toggle' ? 'toggle' : !!body.lock;
      try { return send(res, 200, { ok: true, screens: setLock(clip(body.screen || 'all', 60), on, fromScreen?.device || clip(body.device, 40)) }); }
      catch (e) { return send(res, 409, { error: e.message }); }
    }
    // A locked screen unlocks itself with the PIN
    if (p === '/api/screens/unlock' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const dev = clip(body.device, 40);
      const key = 'unlock:' + (req.socket.remoteAddress || ''); // per network address, so changing the device id doesn't reset it
      const wait = pinWait(key);
      if (wait) return send(res, 429, { error: `Too many tries — wait ${wait} s`, wait });
      if (!settings.lockPin || String(body.pin || '') === settings.lockPin) {
        pinTries.delete(key);
        if (dev && isLocked(dev)) setLock(dev, false);
        return send(res, 200, { ok: true });
      }
      const w = pinWrong(key);
      return send(res, 403, { error: w ? `Wrong PIN — wait ${w} s` : 'Wrong PIN', wait: w });
    }
    // Set, change or remove the lock PIN (the ☰ menu on any screen): needs the current PIN, if there is one
    if (p === '/api/lockpin' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const key = 'lockpin:' + (req.socket.remoteAddress || '');
      const wait = pinWait(key);
      if (wait) return send(res, 429, { error: `Too many tries — wait ${wait} s`, wait });
      if (settings.lockPin && !isLocalRequest(req) && String(body.current || '') !== settings.lockPin) {
        const w = pinWrong(key);
        return send(res, 403, { error: w ? `Wrong PIN — wait ${w} s` : 'That isn’t the current lock PIN', wait: w });
      }
      if (!settings.lockPin && !canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      pinTries.delete(key);
      if (body.check) return send(res, 200, { ok: true }); // just checking the current PIN
      const pin = String(body.pin ?? '');
      if (pin && !/^\d{4,8}$/.test(pin)) return send(res, 400, { error: 'The lock PIN must be 4–8 digits' });
      settings.lockPin = pin;
      writeJSONAtomic(SETTINGS_FILE, settings);
      if (!pin) { locks.all = false; locks.devices.clear(); locks.except.clear(); } // no PIN: nothing can stay locked
      locksChanged();
      return send(res, 200, { ok: true, pinSet: !!pin });
    }
    if (p === '/api/screens/report' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const c = [...clients].find((x) => x.id && x.id === body.client);
      if (!c) return send(res, 404, { error: 'Not connected' });
      applyScreenInfo(c, body);
      screensChanged();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/screens/name' && req.method === 'POST') {
      if (!canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      const body = await readBody(req, 4096);
      const device = clip(body.device, 40), name = clip(body.name).trim();
      if (!device) return send(res, 400, { error: 'No device' });
      if (name) screenNames[device] = name; else delete screenNames[device];
      fs.writeFileSync(SCREENS_FILE, JSON.stringify(screenNames, null, 1));
      screensChanged();
      remoteChanged();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/dashboard' && req.method === 'GET') return send(res, 200, dashboard);
    if (p === '/api/dashboard' && req.method === 'PUT') {
      if (!canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      const body = await readBody(req);
      if (!body || !Array.isArray(body.dashboard?.pages)) return send(res, 400, { error: 'Invalid dashboard' });
      dashboard = { ...body.dashboard, rev: (dashboard.rev || 0) + 1 };
      saveDashboard();
      broadcast({ type: 'dashboard', dashboard, source: body.client || '' });
      remoteChanged();
      updateSatelliteSubs();
      refsCache = null;
      return send(res, 200, { ok: true, rev: dashboard.rev });
    }
    if (p === '/api/settings' && req.method === 'GET') return send(res, 200, publicSettings(req));
    // Used by the menu bar app to show what's going on.
    if (p === '/api/status' && req.method === 'GET') {
      return send(res, 200, { companion: statusPayload(), clients: clients.size, port: settings.port, lanAddresses: lanAddresses(), uptime: Math.round(process.uptime()), pid: process.pid, version: APP_VERSION, update: updateForMenu() });
    }
    if (p === '/api/settings' && req.method === 'PUT') {
      if (!isLocalRequest(req)) return send(res, 403, { error: 'Settings can only be changed on the dashboard computer' });
      const body = await readBody(req);
      if ('lockPin' in body && body.lockPin && !/^\d{4,8}$/.test(String(body.lockPin))) return send(res, 400, { error: 'The screen lock PIN must be 4–8 digits' });
      const prevPort = settings.port;
      const prevLockPin = settings.lockPin;
      for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in body) settings[k] = body[k];
      settings.port = parseInt(settings.port, 10) || 8080;
      settings.companionPort = parseInt(settings.companionPort, 10) || 8000;
      settings.pollInterval = Math.max(100, parseInt(settings.pollInterval, 10) || 300);
      settings.satellitePort = parseInt(settings.satellitePort, 10) || 16622;
      sat.setTarget(null, 0);
      ndi.refreshLibrary();
      settings.companionHost = String(settings.companionHost || '').trim();
      settings.lockPin = String(settings.lockPin || '');
      writeJSONAtomic(SETTINGS_FILE, settings);
      if (settings.lockPin !== prevLockPin) {
        if (!settings.lockPin) { locks.all = false; locks.devices.clear(); locks.except.clear(); } // no PIN: nothing can stay locked
        locksChanged();
      }
      // remote control switched off: drop any connected Companion modules (they'll see why when they retry)
      if (settings.remoteControl === false) { for (const c of remoteClients) c.end(); remoteClients.clear(); }
      restartPolling();
      companion.ok = false;
      await resolveCompanion();
      return send(res, 200, { ok: true, restartRequired: prevPort !== settings.port, settings: publicSettings(req) });
    }
    // ---- Check for Updates. Anyone may look; only the dashboard computer can change or install.
    if (p === '/api/update' && req.method === 'GET') return send(res, 200, updater.state());
    if (p === '/api/update/check' && req.method === 'POST') {
      if (!canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      return send(res, 200, await updater.check());
    }
    if (p.startsWith('/api/update/') && req.method === 'POST') {
      if (!isLocalRequest(req)) return send(res, 403, { error: 'Updates can only be managed on the dashboard computer' });
      const body = await readBody(req, 4096);
      if (p === '/api/update/auto') {
        settings.autoUpdateCheck = body.on !== false;
        writeJSONAtomic(SETTINGS_FILE, settings);
        updater.changed();
        return send(res, 200, updater.state());
      }
      if (p === '/api/update/skip') { updater.skip(body.version); return send(res, 200, updater.state()); }
      if (p === '/api/update/install') {
        try { return send(res, 200, await updater.installUpdate()); }
        catch (e) { return send(res, 409, { error: e.message }); }
      }
    }
    if (p === '/api/auth' && req.method === 'POST') {
      const body = await readBody(req);
      if (!settings.editPin || isLocalRequest(req) || body.pin === settings.editPin) return send(res, 200, { ok: true });
      return send(res, 403, { error: 'Wrong PIN' });
    }
    if (p === '/api/action' && req.method === 'POST') {
      const body = await readBody(req);
      const list = Array.isArray(body.actions) ? body.actions : [body];
      for (const a of list) await runAction(a);
      return send(res, 200, { ok: true });
    }
    // Automation: run a rule now (the "Run now" button)
    const am = /^\/api\/automation\/([\w-]+)\/run$/.exec(p);
    if (am && req.method === 'POST') {
      if (!canEdit(req)) return send(res, 403, { error: 'Edit PIN required' });
      const rule = (dashboard.automations || []).find((x) => x.id === am[1]);
      if (!rule) return send(res, 404, { error: 'No such automation' });
      try { live.fireAutomation(rule, true); } catch (e) { return send(res, 409, { error: e.message }); }
      return send(res, 200, { ok: true });
    }
    // Timers / checklists / notes: { op: 'toggle' | 'start' | 'pause' | 'reset' | 'add' | 'text', ... }
    const lm = /^\/api\/live\/([\w-]+)$/.exec(p);
    if (lm && req.method === 'POST') {
      const body = await readBody(req, 100 * 1024);
      try { return send(res, 200, { ok: true, value: live.op(lm[1], body || {}), now: Date.now() }); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/companion/catalog' && req.method === 'GET') return send(res, 200, await catalog.catalog());
    if (p === '/api/companion/pages' && req.method === 'GET') return send(res, 200, catalog.pageList());
    if (p === '/api/companion/values' && req.method === 'GET') {
      try { return send(res, 200, { ok: true, values: await catalog.values(url.searchParams.get('label') || 'internal') }); }
      catch (e) { return send(res, 200, { ok: false, error: e.message, values: {} }); }
    }
    if (p === '/api/companion/connections' && req.method === 'GET') {
      // Companion 5.1+: every connection with its status
      try {
        const r = await cfetch('/api/connections');
        return send(res, 200, r.status === 200 ? { ok: true, connections: JSON.parse(r.text) } : { ok: false, connections: [] });
      } catch (e) { return send(res, 200, { ok: false, error: e.message, connections: [] }); }
    }
    if (p === '/api/variable' && req.method === 'GET') {
      // one-off read (used by the "test" button in the variable library)
      const ref = url.searchParams.get('ref') || '';
      const vp = variablePath(ref);
      if (!vp) return send(res, 400, { error: 'Use the form connection:variable, e.g. internal:time_hms' });
      const r = await cfetch(vp);
      return send(res, 200, { ref, found: r.status === 200, value: r.status === 200 ? r.text : null });
    }
    if (p === '/api/companion/buttons' && req.method === 'GET') {
      // Scan a Companion page for button labels using internal:b_text_<page>_<row>_<col>
      const page = parseInt(url.searchParams.get('page') || '1', 10);
      const rows = Math.min(16, parseInt(url.searchParams.get('rows') || '4', 10));
      const cols = Math.min(16, parseInt(url.searchParams.get('cols') || '8', 10));
      const cells = [];
      const locs = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) locs.push(`${page}/${r}/${c}`);
      await sat.preview(locs); // live images via Satellite subscriptions (if allowed)
      const jobs = [];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const st = sat.states.get(`${page}/${r}/${c}`);
          if (st) {
            cells.push({ row: r, col: c, text: st.text || null, image: st.image, color: st.color, textColor: st.textColor, type: st.type });
            continue;
          }
          jobs.push(
            cfetch(`/api/variable/internal/b_text_${page}_${r}_${c}/value`)
              .then((x) => cells.push({ row: r, col: c, text: x.status === 200 ? x.text : null }))
              .catch(() => cells.push({ row: r, col: c, text: null }))
          );
        }
      await Promise.all(jobs);
      return send(res, 200, { page, rows, cols, cells, satellite: sat.status() });
    }
    if (p === '/api/ndi/status') {
      ndi.refreshLibrary();
      if (ndi.lib) ndi.startDiscovery();
      return send(res, 200, ndi.status());
    }
    if (p === '/api/companion/status') {
      await resolveCompanion();
      return send(res, 200, statusPayload());
    }
    if (p === '/api/backups' && req.method === 'GET') {
      const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json')).sort().reverse();
      return send(res, 200, files);
    }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    // ---- static files
    let file = path.normalize(path.join(PUBLIC, p === '/' ? 'index.html' : decodeURIComponent(p)));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(res, 500, { error: e.message || String(e) });
  }
});

// ---------------------------------------------------------------- NDI video
const ndi = new NDI(() => settings);
ndi.tracker.onChange = () => remoteChanged(); // auto tracking started / stopped / reframed: tell Companion
// Quitting stops any camera auto tracking is moving, then lets the signal end the server as before.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    const moving = ndi.tracker.tracking();
    if (moving) ndi.tracker.stopAll('The dashboard computer stopped.');
    setTimeout(() => { process.removeAllListeners(sig); process.kill(process.pid, sig); }, moving ? 400 : 0);
  });
}
server.on('upgrade', (req, socket) => {
  if (req.url.startsWith('/ndi-ws')) ndi.handleUpgrade(req, socket);
  else socket.destroy();
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\nPort ${settings.port} is already in use. Is Booth Dashboard already running?\nChange "port" in data/settings.json or run with PORT=xxxx.\n`);
    process.exit(1);
  }
  throw e;
});

server.listen(settings.port, '0.0.0.0', async () => {
  console.log('\n  Booth Dashboard is running\n');
  console.log(`  On this computer:   http://localhost:${settings.port}`);
  for (const ip of lanAddresses()) console.log(`  On iPad / network:  http://${ip}:${settings.port}`);
  console.log('\n  Press Ctrl+C (or quit the app) to stop.\n');
  updateSatelliteSubs();
  updater.startAuto();
  await resolveCompanion();
  if (!companion.ok) console.log('[companion] ' + companion.error);
  if (process.argv.includes('--open')) require('child_process').exec(`open http://localhost:${settings.port}`);
});
