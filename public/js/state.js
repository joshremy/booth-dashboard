// Shared state, server communication, variables and rule evaluation.

const listeners = {};
export const bus = {
  on(evt, fn) { (listeners[evt] ||= []).push(fn); },
  off(evt, fn) { listeners[evt] = (listeners[evt] || []).filter((f) => f !== fn); },
  emit(evt, ...args) { (listeners[evt] || []).forEach((fn) => fn(...args)); },
};

const ls = {
  get(k, d) { try { const v = localStorage.getItem('bd.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bd.' + k, JSON.stringify(v)); } catch {} },
};
export { ls };

/**
 * What Operate mode's ☰ menu offers on the screens (Settings → Screens → ☰ menu on the screens), so a
 * wall-mounted iPad can be locked down. [key, label, what it lets someone do, shown unless changed].
 * A hidden choice falls back to the dashboard's own setting: page tabs, home button, home page, dimming.
 */
export const OP_MENU = [
  ['pages', 'Pages', 'Switch to any page from the menu', true],
  ['tabPosition', 'Page tab position', 'Each screen moves or hides its own page tabs', false],
  ['homeToggle', 'Home button switch and home page', 'Each screen turns its home button on or off, and picks its own home page', false],
  ['idleToggle', 'Dim switch', 'Each screen turns dimming off for itself', false],
  ['fullscreen', 'Full screen', 'Make the browser full screen', true],
  ['reload', 'Reload', 'Reload the dashboard on that screen', true],
  ['dimNow', 'Dim now', 'Dim that screen straight away', true],
  ['lock', 'Lock this screen', 'Lock that screen (it needs the lock PIN to open)', true],
  ['lockPin', 'Set / change lock PIN', 'Set or change the lock PIN (changing it asks for the current one)', true],
  ['edit', 'Edit dashboard', 'Switch that screen to Edit mode (it asks for the edit PIN, if there is one)', false],
  ['address', 'Addresses', 'The network addresses: Companion’s (after “Companion connected”) and the “Open on any device” line', false],
];
/** Whether the ☰ menu on the screens offers this (OP_MENU key). */
export function opMenu(key) {
  const v = S.dashboard?.operateMenu?.[key];
  return v === undefined ? !!OP_MENU.find((x) => x[0] === key)?.[3] : !!v;
}
/** Whether this screen shows the home button: its own choice if the ☰ menu offers one, or the dashboard's. */
export function homeButtonOn() {
  const all = S.dashboard?.homeButton !== false;
  return opMenu('homeToggle') ? !!ls.get('homeBtn', all) : all;
}

export const S = {
  clientId: Math.random().toString(36).slice(2, 10),
  dashboard: null,
  values: {}, // "conn:name" -> string|null
  buttons: {}, // "page/row/col" -> live Companion button state { image, color, textColor, text, pressed }
  status: { ok: false, error: 'Connecting…' },
  serverConnected: false,
  settings: {},
  mode: 'operate',
  pageId: ls.get('pageId', null),
  selection: new Set(),
  editPin: ls.get('editPin', ''),
  dirty: false,
  shared: {}, // live checklist / notes state, by widget id (same on every screen)
  pings: {}, // network check results for Status Boards: "host[:port]" -> { ok, ms, at }
  screens: [], // every connected screen (for the editor's Screens panel)
  timeOffset: 0, // server clock − this device's clock, so timers agree everywhere
  catalog: null, // full Companion variable list { groups: [{ label, vars: [[name, description]] }] }
  catalogDesc: new Map(), // "conn:name" -> description
  appVersion: '', // the dashboard computer's Booth Dashboard version
  update: null, // Check for Updates: what the server last found (see updates.js)
};

/** Every Companion variable with its description, grouped by connection (loaded on demand). */
let catalogPromise = null, catalogAt = 0;
export function loadCatalog(force = false) {
  if (!force && catalogPromise && Date.now() - catalogAt < 60000) return catalogPromise;
  catalogAt = Date.now();
  catalogPromise = api('/api/companion/catalog').then((c) => {
    S.catalog = c;
    S.catalogDesc = new Map();
    for (const g of c.groups || []) for (const [n, d] of g.vars) S.catalogDesc.set(`${g.label}:${n}`, d);
    bus.emit('catalog');
    return c;
  }).catch((e) => { catalogPromise = null; return { ok: false, error: e.message, groups: [] }; });
  return catalogPromise;
}
/** Current values of all of one connection's variables (straight from Companion). */
export async function connectionValues(label) {
  try { return (await api('/api/companion/values?label=' + encodeURIComponent(label))).values || {}; } catch { return {}; }
}

/** Server time now (timers use the server's clock so every screen shows the same). */
export const serverNow = () => Date.now() + S.timeOffset;
const syncClock = (now) => { if (Number.isFinite(now)) S.timeOffset = now - Date.now(); };

/** Send a checklist / notes action to the server (it broadcasts the result to every screen). */
export async function liveOp(id, body) {
  try {
    const r = await api('/api/live/' + encodeURIComponent(id), { method: 'POST', body });
    syncClock(r.now);
    S.shared[id] = r.value;
    bus.emit('shared', id);
    return r.value;
  } catch (e) {
    toast(e.message, 'error');
    return null;
  }
}

export const uid = (p = 'w') => p + '_' + Math.random().toString(36).slice(2, 9);
export const clone = (o) => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------- API
// ---------------------------------------------------------------- screen lock state (from the server)
// Remembered on the device too, so a locked screen is covered straight away when it reloads.
S.locks = ls.get('locks', null) || { all: false, devices: [], except: [], at: 0, pinLength: 0 };
export function setLocks(l) {
  S.locks = { all: !!l.all, devices: l.devices || [], except: l.except || [], at: l.at || 0, pinLength: l.pinLength || 0 };
  ls.set('locks', S.locks);
  bus.emit('locks');
}
/** Is this device (or another one) locked right now? */
export function isLocked(id = device.id) {
  const l = S.locks;
  return (l.all && !l.except.includes(id)) || l.devices.includes(id);
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Edit-Pin': S.editPin || '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error((data && data.error) || res.statusText);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Messages stack like Sonner's: the newest in front, older ones tucked behind; pointing at the stack
// (Edit mode) fans it out and holds it. In Operate mode they never catch a tap.
const TOAST_ICONS = { error: 'error', ok: 'check_circle' };
function restack() {
  const list = [...document.querySelectorAll('#toasts .toast:not(.leaving)')].reverse();
  let off = 0;
  list.forEach((el, i) => { el.style.setProperty('--i', i); el.style.setProperty('--off', off + 'px'); el.classList.toggle('buried', i > 2); off += el.offsetHeight + 8; });
}
/** Show a message. kind: '' | 'ok' | 'error'. action: { label, onClick } adds a button (e.g. Undo). */
export function toast(msg, kind = '', { action = null } = {}) {
  const root = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  if (TOAST_ICONS[kind]) {
    const ic = document.createElement('span');
    ic.className = 'material-icons';
    ic.textContent = TOAST_ICONS[kind];
    el.append(ic);
  }
  const text = document.createElement('span');
  text.textContent = msg;
  el.append(text);
  let left = kind === 'error' ? 4500 : action ? 5000 : 2200;
  const close = () => {
    if (el.classList.contains('leaving')) return;
    clearInterval(timer);
    el.classList.add('leaving');
    restack();
    setTimeout(() => el.remove(), 200);
  };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.addEventListener('click', () => { close(); action.onClick(); });
    el.append(b);
  }
  root.append(el);
  restack();
  const timer = setInterval(() => { if (root.matches(':hover') && S.mode === 'edit') return; left -= 100; if (left <= 0) close(); }, 100);
  return close;
}

// ------------------------------------------------------------- this device (for the Screens panel)
// A lasting id per device/browser, plus a friendly default name worked out from the browser.
export const device = (() => {
  let id = ls.get('deviceId', null);
  if (!id) { id = 'd' + Math.random().toString(36).slice(2, 10); ls.set('deviceId', id); }
  const ua = navigator.userAgent || '';
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1; // iPadOS asks for desktop sites
  let kind = 'computer', name = 'Computer';
  if (/iPad/.test(ua) || touchMac) { kind = 'tablet'; name = 'iPad'; }
  else if (/iPhone|iPod/.test(ua)) { kind = 'phone'; name = 'iPhone'; }
  else if (/Android/.test(ua)) { kind = /Mobile/.test(ua) ? 'phone' : 'tablet'; name = kind === 'phone' ? 'Android phone' : 'Android tablet'; }
  else if (/Macintosh|Mac OS X/.test(ua)) name = 'Mac';
  else if (/Windows/.test(ua)) name = 'Windows PC';
  else if (/CrOS/.test(ua)) name = 'Chromebook';
  else if (/Linux/.test(ua)) name = 'Linux computer';
  if (kind === 'computer') {
    const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    if (b) name += ` (${b})`;
  }
  // system and browser, with versions, for the Screens panel's Details
  let os = '';
  const iosV = /OS (\d+)[_.](\d+)/.exec(ua);
  if (kind === 'tablet' && touchMac) os = 'iPadOS';
  else if (/iPad/.test(ua)) os = 'iPadOS' + (iosV ? ` ${iosV[1]}.${iosV[2]}` : '');
  else if (/iPhone|iPod/.test(ua)) os = 'iOS' + (iosV ? ` ${iosV[1]}.${iosV[2]}` : '');
  else if (/Android ([\d.]+)/.test(ua)) os = 'Android ' + /Android ([\d.]+)/.exec(ua)[1];
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  const bv = (re) => { const m = re.exec(ua); return m ? m[1].split('.')[0] : ''; };
  let browser = '';
  if (/Edg\//.test(ua)) browser = 'Edge ' + bv(/Edg\/([\d.]+)/);
  else if (/CriOS\//.test(ua)) browser = 'Chrome ' + bv(/CriOS\/([\d.]+)/);
  else if (/FxiOS\//.test(ua)) browser = 'Firefox ' + bv(/FxiOS\/([\d.]+)/);
  else if (/Firefox\//.test(ua)) browser = 'Firefox ' + bv(/Firefox\/([\d.]+)/);
  else if (/Chrome\//.test(ua)) browser = 'Chrome ' + bv(/Chrome\/([\d.]+)/);
  else if (/Safari\//.test(ua)) browser = 'Safari ' + bv(/Version\/([\d.]+)/);
  return { id, kind, name, os, browser: browser.trim() };
})();
// how much room the dashboard gets in Operate mode (after page tabs), remembered between modes
let opArea = ls.get('opArea', null);
function measureOpArea() {
  if (S.mode !== 'operate') return;
  const st = document.getElementById('stage')?.getBoundingClientRect();
  if (st && st.width > 50 && st.height > 50) { opArea = { w: Math.round(st.width), h: Math.round(st.height), vw: Math.round(innerWidth), vh: Math.round(innerHeight), ...measureOpLayout() }; ls.set('opArea', opArea); }
}
// Where the canvas really sits on this screen, and how much the system status bar covers (safe area),
// so the editor can preview the status bar and the ☰ / home buttons in the right place.
let insetProbe = null;
function measureOpLayout() {
  if (!insetProbe) {
    insetProbe = document.createElement('div');
    insetProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(insetProbe);
  }
  const cs = getComputedStyle(insetProbe);
  const cv = document.getElementById('canvas');
  const r = cv?.getBoundingClientRect();
  const cw = S.dashboard?.canvas?.width || 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    sat: r2(parseFloat(cs.paddingTop) || 0), sar: r2(parseFloat(cs.paddingRight) || 0),
    cx: r ? r2(r.left) : 0, cy: r ? r2(r.top) : 0, k: r && cw ? Math.round((r.width / cw) * 10000) / 10000 : 1,
  };
}
// only trust the remembered measurement while the window is still the size it was measured at
const opAreaNow = () => (opArea && opArea.vw === Math.round(innerWidth) && opArea.vh === Math.round(innerHeight) ? opArea : null);
const screenInfo = () => {
  measureOpArea();
  return {
    mode: S.mode, pageId: S.pageId || '', w: Math.round(innerWidth), h: Math.round(innerHeight), visible: !document.hidden,
    sw: screen.width, sh: screen.height, dpr: Math.round((devicePixelRatio || 1) * 100) / 100,
    aw: opAreaNow()?.w || 0, ah: opAreaNow()?.h || 0,
    op: opAreaNow() ? { sat: opArea.sat ?? 0, sar: opArea.sar ?? 0, cx: opArea.cx ?? 0, cy: opArea.cy ?? 0, k: opArea.k ?? 1, vw: opArea.vw } : null,
    standalone: !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches),
    touch: (navigator.maxTouchPoints || 0) > 0, os: device.os, browser: device.browser,
  };
};
let reportTimer = null;
/** Tell the server what this screen is showing (mode, page, size). Batched, so calling it often is fine. */
export function reportScreen() {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => {
    // (a short wait so the page has finished laying out before it's measured)
    if (!S.serverConnected) return;
    fetch('/api/screens/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: S.clientId, ...screenInfo() }) }).catch(() => {});
  }, 350);
}
document.addEventListener('visibilitychange', reportScreen);
addEventListener('resize', reportScreen);

// ------------------------------------------------------------- live events
let es;
export function connectEvents() {
  if (es) es.close();
  const { mode, pageId, w, h } = screenInfo();
  const q = new URLSearchParams({ client: S.clientId, device: device.id, name: device.name, kind: device.kind, mode, pageId, w, h });
  es = new EventSource('/api/events?' + q);
  es.onopen = () => { S.serverConnected = true; bus.emit('status'); reportScreen(); };
  es.onerror = () => { S.serverConnected = false; bus.emit('status'); };
  es.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'hello') {
      S.serverConnected = true;
      Object.assign(S.values, msg.values);
      S.status = msg.status;
      S.buttons = msg.buttons || {};
      if (msg.live) { S.shared = msg.live.shared || {}; S.pings = msg.live.pings || {}; syncClock(msg.live.now); }
      if (!S.dirty) setDashboard(msg.dashboard);
      if (msg.locks) setLocks(msg.locks);
      // the dashboard computer was updated (or rolled back) while this page was open: load the new web app
      // (also when this page was waiting for an update to restart the server, or the server is too old to say its version)
      const restarted = S.update?.install?.phase === 'restart';
      if (S.appVersion && (msg.appVersion !== S.appVersion || restarted)) { location.reload(); return; }
      S.appVersion = msg.appVersion;
      if (msg.update) { S.update = msg.update; bus.emit('update'); }
      bus.emit('status');
      bus.emit('vars', null);
      bus.emit('buttons', null);
      bus.emit('shared', null);
    } else if (msg.type === 'vars') {
      for (const [k, v] of Object.entries(msg.values)) {
        if (localOverride.has(k) && performance.now() - localOverride.get(k) < 900) continue;
        S.values[k] = v;
      }
      bus.emit('vars', msg.values);
    } else if (msg.type === 'buttons') {
      Object.assign(S.buttons, msg.states);
      bus.emit('buttons', msg.states);
    } else if (msg.type === 'shared') {
      syncClock(msg.now);
      S.shared[msg.id] = msg.value;
      bus.emit('shared', msg.id);
    } else if (msg.type === 'automation') {
      bus.emit('automation', msg);
    } else if (msg.type === 'remote') {
      // a command from Companion (the Booth Dashboard module): for every screen, or just this one
      if (msg.screen === 'all' || msg.screen === device.id) bus.emit('remote', msg);
    } else if (msg.type === 'locks') {
      setLocks(msg.locks);
    } else if (msg.type === 'update') {
      S.update = msg.update;
      bus.emit('update');
    } else if (msg.type === 'screens') {
      S.screens = msg.screens || [];
      bus.emit('screens');
    } else if (msg.type === 'pings') {
      Object.assign(S.pings, msg.pings);
      bus.emit('pings');
    } else if (msg.type === 'status') {
      S.status = msg.status;
      bus.emit('status');
    } else if (msg.type === 'dashboard') {
      if (msg.source === S.clientId) return;
      setDashboard(msg.dashboard);
    }
  };
}

const localOverride = new Map();
export function setLocalValue(ref, value) {
  S.values[ref] = String(value);
  localOverride.set(ref, performance.now());
}

function setDashboard(d) {
  S.dashboard = d;
  migrate(d);
  if (!d.pages.find((p) => p.id === S.pageId)) S.pageId = d.pages[0].id;
  // drop selection of widgets that no longer exist
  const ids = new Set(currentPage().widgets.map((w) => w.id));
  for (const id of [...S.selection]) if (!ids.has(id)) S.selection.delete(id);
  bus.emit('dashboard');
}

function migrate(d) {
  d.canvas ||= {};
  d.canvas.width ||= 1180;
  d.canvas.height ||= 820;
  d.canvas.background ||= '#0b0e13';
  d.canvas.grid ||= 10;
  if (d.canvas.showTabs === undefined) d.canvas.showTabs = true;
  d.watchVariables ||= [];
  if (!Array.isArray(d.presets)) d.presets = []; // pages saved as presets for new pages
  if (!Array.isArray(d.automations)) d.automations = []; // scheduled page changes
  if (!d.pages?.length) d.pages = [{ id: uid('p'), name: 'Main', widgets: [] }];
  // subpages: one level deep — a page's parent must be a top-level page that exists
  const byId = new Map(d.pages.map((p) => [p.id, p]));
  for (const p of d.pages) {
    const par = p.parent && byId.get(p.parent);
    if (p.parent && (!par || par === p || par.parent)) delete p.parent;
  }
  // v2: buttons have a list of actions instead of a single one
  for (const p of d.pages) for (const w of p.widgets || []) {
    if (w.type === 'button' && !Array.isArray(w.actions)) {
      w.actions = w.action ? [w.action] : [];
      delete w.action;
    }
  }
}

const LOC_TYPES = new Set(['press', 'hold', 'rotate-left', 'rotate-right', 'step']);
export const actionHasLoc = (a) => !!a && (LOC_TYPES.has(a.type) || ((a.type === 'setVar' || a.type === 'toggleVar') && a.thenPress));
/** The Companion button ("page/row/col") whose look/feedbacks a widget mirrors, or null. Mirrors server.js feedbackLoc(). */
export function feedbackLoc(w, force = false) {
  const c = w.companion || {};
  if (!force && (!c.mode || c.mode === 'off')) return null;
  let l = c.sameAsAction === false ? c.loc : null;
  if (!l) {
    if (w.type === 'button' || w.type === 'ndi') l = (w.actions || []).find((a) => actionHasLoc(a) && a.loc)?.loc;
    else if (w.control) l = w.control.tapPress && w.control.output !== 'rotate' && w.control.pressAfter === 'none' ? w.control.tapLoc : w.control.loc;
  }
  return l ? `${parseInt(l.page, 10)}/${parseInt(l.row, 10)}/${parseInt(l.col, 10)}` : null;
}
const isBlack = (c) => !c || /^#0{6}$/i.test(c) || /^rgb\(0,0,0\)$/i.test(c);

export function currentPage() {
  const d = S.dashboard;
  return d.pages.find((p) => p.id === S.pageId) || d.pages[0];
}
// ------------------------------------------------------------- pages & subpages
/** The page's parent (for a subpage), or null. */
export function pageParent(p) {
  return p?.parent ? S.dashboard.pages.find((x) => x.id === p.parent) || null : null;
}
/** Subpages of a page, in order. */
export function subpagesOf(p) {
  return p ? S.dashboard.pages.filter((x) => x.parent === p.id) : [];
}
/** Top-level pages, in order. */
export function topPages() {
  return S.dashboard.pages.filter((p) => !pageParent(p));
}
/** The top-level page a page belongs to (itself, or its parent). */
export function pageRoot(p) {
  return pageParent(p) || p;
}
/** "Audio › Band" for a subpage, "Audio" for a top-level page. */
export function pageLabel(p) {
  const par = pageParent(p);
  return par ? `${par.name} › ${p.name}` : p.name;
}
/** All pages in display order: each top-level page followed by its subpages. */
export function pagesInOrder() {
  return topPages().flatMap((p) => [p, ...subpagesOf(p)]);
}

/** Rebuild the page list from a top-level order: each top page followed by its subpages. */
function regroup(pages) {
  const tops = pages.filter((p) => !p.parent || !pages.some((x) => x.id === p.parent));
  const out = tops.flatMap((t) => [t, ...pages.filter((x) => x.parent === t.id)]);
  for (const p of pages) if (!out.includes(p)) out.push(p);
  return out;
}
/** Move a page one step left/right among its siblings (subpages move with their parent). */
export function movePage(page, dir) {
  mutate((d) => {
    const sibs = page.parent ? d.pages.filter((x) => x.parent === page.parent) : d.pages.filter((x) => !x.parent);
    const i = sibs.indexOf(page), j = i + dir;
    if (i < 0 || j < 0 || j >= sibs.length) return;
    const a = d.pages.indexOf(sibs[i]), b = d.pages.indexOf(sibs[j]);
    [d.pages[a], d.pages[b]] = [d.pages[b], d.pages[a]];
    d.pages = regroup(d.pages);
  });
}
/** Make a page a subpage of another top-level page (or a normal page again with parentId = null). */
export function setPageParent(page, parentId) {
  if (parentId && (parentId === page.id || subpagesOf(page).length)) return false;
  mutate((d) => {
    const p = d.pages.find((x) => x.id === page.id);
    if (parentId) p.parent = parentId; else delete p.parent;
    // put it at the end of its new group
    d.pages = d.pages.filter((x) => x !== p);
    if (parentId) {
      let at = d.pages.findIndex((x) => x.id === parentId);
      while (at + 1 < d.pages.length && d.pages[at + 1].parent === parentId) at++;
      d.pages.splice(at + 1, 0, p);
    } else d.pages.push(p);
    d.pages = regroup(d.pages);
  });
  return true;
}
/** Delete a page. Its subpages become normal pages rather than being deleted. */
export function deletePage(page) {
  const kids = subpagesOf(page).length;
  mutate((d) => {
    d.pages = d.pages.filter((p) => p.id !== page.id);
    for (const p of d.pages) if (p.parent === page.id) delete p.parent;
  });
  if (!S.dashboard.pages.find((p) => p.id === S.pageId)) setPage((page.parent && S.dashboard.pages.find((p) => p.id === page.parent)?.id) || S.dashboard.pages[0].id);
  else bus.emit('dashboard');
  return kids;
}

export function setPage(id) {
  S.pageId = id;
  ls.set('pageId', id);
  // remember the last subpage visited in each group, so its tab returns there
  const p = S.dashboard?.pages.find((x) => x.id === id);
  if (p) { const last = ls.get('lastSub', {}); last[pageRoot(p).id] = id; ls.set('lastSub', last); }
  S.selection.clear();
  bus.emit('page');
}
export function findWidget(id) {
  return currentPage().widgets.find((w) => w.id === id);
}

// ------------------------------------------------------------- editing + undo + save
const undoStack = [];
const redoStack = [];
let lastCoalesce = { key: null, t: 0 };

/** Apply a change to the dashboard. `coalesce` merges rapid edits (typing) into one undo step. */
export function mutate(fn, { coalesce = null, render = true, source = '' } = {}) {
  const now = performance.now();
  if (!(coalesce && coalesce === lastCoalesce.key && now - lastCoalesce.t < 1500)) {
    undoStack.push(JSON.stringify(S.dashboard));
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
  }
  lastCoalesce = { key: coalesce, t: now };
  fn(S.dashboard);
  scheduleSave();
  bus.emit('changed', { render, source });
}
export function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(S.dashboard));
  S.dashboard = JSON.parse(undoStack.pop());
  lastCoalesce = { key: null, t: 0 };
  afterHistory();
}
export function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(S.dashboard));
  S.dashboard = JSON.parse(redoStack.pop());
  afterHistory();
}
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
function afterHistory() {
  if (!S.dashboard.pages.find((p) => p.id === S.pageId)) S.pageId = S.dashboard.pages[0].id;
  const ids = new Set(currentPage().widgets.map((w) => w.id));
  for (const id of [...S.selection]) if (!ids.has(id)) S.selection.delete(id);
  scheduleSave();
  bus.emit('changed', { render: true });
}

let saveTimer = null;
function scheduleSave() {
  S.dirty = true;
  bus.emit('save-state', 'Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 450);
}
export async function saveNow() {
  clearTimeout(saveTimer);
  try {
    await api('/api/dashboard', { method: 'PUT', body: { dashboard: S.dashboard, client: S.clientId } });
    S.dirty = false;
    bus.emit('save-state', 'All changes saved');
  } catch (e) {
    bus.emit('save-state', 'Not saved!');
    toast('Could not save: ' + e.message, 'error');
    if (e.status === 403) bus.emit('need-pin');
  }
}

// ------------------------------------------------------------- variables & templates
const TEMPLATE_RE = /\$\(([^:()\s]+:[^()\s]+)\)/g;

export function varValue(ref) {
  if (!ref) return undefined;
  ref = String(ref).trim().replace(/^\$\((.*)\)$/, '$1');
  return S.values[ref];
}
export function resolveTemplate(str) {
  if (str == null) return '';
  return String(str).replace(TEMPLATE_RE, (_, ref) => {
    const v = S.values[ref];
    return v == null ? '' : v;
  });
}

export const OPS = [
  ['eq', 'is'], ['ne', 'is not'], ['truthy', 'is on'], ['falsy', 'is off'],
  ['gt', 'is above'], ['gte', 'is at least'], ['lt', 'is below'], ['lte', 'is at most'], ['contains', 'contains'],
];
function isTruthy(v) {
  if (v == null) return false;
  const s = String(v).trim().toLowerCase();
  return !(s === '' || s === '0' || s === 'false' || s === 'off' || s === 'no' || s === 'null' || s === 'undefined');
}
export function testRule(rule) {
  const a = varValue(rule.var);
  const b = resolveTemplate(rule.value ?? '');
  const na = parseFloat(a), nb = parseFloat(b);
  const num = Number.isFinite(na) && Number.isFinite(nb);
  const sa = a == null ? '' : String(a).trim();
  const sb = String(b).trim();
  switch (rule.op) {
    case 'eq': return num ? na === nb : sa.toLowerCase() === sb.toLowerCase();
    case 'ne': return num ? na !== nb : sa.toLowerCase() !== sb.toLowerCase();
    case 'gt': return num && na > nb;
    case 'gte': return num && na >= nb;
    case 'lt': return num && na < nb;
    case 'lte': return num && na <= nb;
    case 'contains': return sa.toLowerCase().includes(sb.toLowerCase());
    case 'truthy': return isTruthy(a);
    case 'falsy': return !isTruthy(a);
  }
  return false;
}

/** Effective (rule-applied) props of a widget. */
export function effective(w) {
  const style = { ...(w.style || {}) };
  const out = { style, label: w.label ?? '', icon: w.icon ?? '', hidden: false, disabled: false, blink: false, loc: null, active: [], companionImage: null };
  // Companion appearance / feedbacks (applied before rules, so rules can still override)
  const cm = w.companion || {};
  const loc = feedbackLoc(w);
  const fb = loc && S.buttons[loc];
  if (fb) {
    if (cm.mode === 'image' && fb.image) out.companionImage = fb.image;
    if (cm.mode === 'colors') {
      const ignore = cm.ignoreBlack !== false;
      const target = cm.colorTarget || (w.type === 'button' ? 'bg' : w.type === 'ndi' ? 'border' : 'fill');
      if (cm.useBg !== false && !(ignore && isBlack(fb.color))) {
        if (target === 'bg') { style.bg = fb.color; style.gradient = false; style.bgNone = false; style.fillMode = undefined; }
        else if (target === 'fill') style.fill = fb.color;
        else if (target === 'border') { style.border = fb.color; style.borderWidth = Math.max(style.borderWidth || 0, 3); }
      }
      if (cm.useText !== false && fb.textColor && !(ignore && isBlack(fb.textColor) && isBlack(fb.color))) style.fg = fb.textColor;
      if (cm.useLabel && fb.text != null) out.label = fb.text;
    }
  }
  for (const r of w.rules || []) {
    if (!r.var || !testRule(r)) { out.active.push(false); continue; }
    out.active.push(true);
    const s = r.set || {};
    if (s.bg != null) style.bg = s.bg, style.gradient = false, style.fillMode = undefined;
    if (s.fg != null) style.fg = s.fg;
    if (s.border != null) style.border = s.border, style.borderWidth = Math.max(style.borderWidth || 0, 3);
    if (s.fill != null) style.fill = s.fill;
    if (s.opacity != null) style.opacity = s.opacity;
    if (s.label != null) out.label = s.label;
    if (s.icon != null) out.icon = s.icon;
    if (s.blink) out.blink = true;
    if (s.hidden) out.hidden = true;
    if (s.disabled) out.disabled = true;
    if (s.loc) out.loc = s.loc;
  }
  out.label = resolveTemplate(out.label).replace(/\\n/g, '\n'); // Companion uses a literal \n for line breaks
  out.icon = resolveTemplate(out.icon);
  return out;
}

/** All variable refs known to the UI: library + everything referenced in the dashboard. */
export function knownVariables() {
  const set = new Set(S.dashboard?.watchVariables || []);
  const walk = (v, key) => {
    if (typeof v === 'string') {
      for (const m of v.matchAll(TEMPLATE_RE)) set.add(m[1]);
      if ((key === 'var' || key === 'feedbackVar') && v.includes(':')) set.add(v.trim());
    } else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === 'object') for (const k in v) if (k !== 'image') walk(v[k], k);
  };
  walk(S.dashboard?.pages);
  for (const k of Object.keys(S.values)) set.add(k);
  return [...set].sort();
}

// ------------------------------------------------------------- Companion actions
export async function sendAction(action) {
  try {
    await api('/api/action', { method: 'POST', body: action });
    return true;
  } catch (e) {
    toast('Companion: ' + e.message, 'error');
    return false;
  }
}
