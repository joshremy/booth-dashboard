// Edit-mode canvas interactions: select, move, resize, marquee, keyboard, clipboard, alignment.
import { S, bus, mutate, currentPage, findWidget, uid, clone, undo, redo, ls, toast } from './state.js';
import { DEFAULTS, CAMERA_TOOLS, TOOL_ITEMS } from './widgets.js';
import { dressNewWidget } from './skins.js';

let canvasEl, stageEl, getScale;
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function initEditor(canvas, stage, scaleFn) {
  canvasEl = canvas;
  stageEl = stage;
  getScale = scaleFn;
  stageEl.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onKey);
}

const snapOn = (ev) => S.dashboard.canvas.snap && !(ev && ev.altKey);
const grid = () => Math.max(1, S.dashboard.canvas.grid || 10);
const snapV = (v, ev) => (snapOn(ev) ? Math.round(v / grid()) * grid() : Math.round(v));

// ---------------------------------------------------------------- layout guides
// With "Guides" on, a widget being moved or resized snaps its edges and centre to the canvas's
// edges, middle, thirds and quarters, and to the edges and centres of the other widgets on the page.
// Hold Option/Alt to move freely. Guides win over the grid when they're close enough.
const guidesOn = (ev) => S.dashboard.canvas.guides && !(ev && ev.altKey);
const FRACTIONS = [[0, 'edge'], [1 / 4, 'quarter'], [1 / 3, 'third'], [1 / 2, 'middle'], [2 / 3, 'third'], [3 / 4, 'quarter'], [1, 'edge']];
function guideLines(exclude) {
  const c = S.dashboard.canvas;
  const out = { x: [], y: [] };
  for (const [f, kind] of FRACTIONS) {
    out.x.push({ v: c.width * f, kind });
    out.y.push({ v: c.height * f, kind });
  }
  if (S.statusBarH > 0) out.y.push({ v: Math.round(S.statusBarH), kind: 'edge' });
  for (const w of currentPage().widgets) {
    if (exclude.has(w.id)) continue;
    out.x.push({ v: w.x, kind: 'widget' }, { v: w.x + w.w / 2, kind: 'widget' }, { v: w.x + w.w, kind: 'widget' });
    out.y.push({ v: w.y, kind: 'widget' }, { v: w.y + w.h / 2, kind: 'widget' }, { v: w.y + w.h, kind: 'widget' });
  }
  return out;
}
/** Best snap for a span starting at `pos` whose snapping points sit at `offsets` from it. */
function bestSnap(pos, offsets, lines, tol) {
  let best = null;
  for (const o of offsets) for (const l of lines) {
    const d = l.v - (pos + o);
    // canvas lines win a near-tie with widget lines
    const score = Math.abs(d) - (l.kind === 'widget' ? 0 : 0.75);
    if (Math.abs(d) <= tol && (!best || score < best.score)) best = { d, score };
  }
  return best ? best.d : null;
}
/** The lines that a span now lines up with (to draw). */
function hits(pos, offsets, lines) {
  const seen = new Map();
  for (const o of offsets) for (const l of lines) if (Math.abs(l.v - (pos + o)) < 0.6 && !seen.has(Math.round(l.v))) seen.set(Math.round(l.v), l);
  return [...seen.values()];
}
let guideLayer = null;
function drawGuides(xs, ys) {
  if (!guideLayer) { guideLayer = document.createElement('div'); guideLayer.className = 'snap-guides'; }
  if (!guideLayer.isConnected) canvasEl.append(guideLayer);
  const k = getScale();
  const c = S.dashboard.canvas;
  guideLayer.style.setProperty('--gt', Math.max(1, 1 / k) + 'px');
  guideLayer.replaceChildren(
    ...xs.map((l) => Object.assign(document.createElement('div'), { className: `snap-guide v ${l.kind}`, style: `left:${l.v}px;height:${c.height}px` })),
    ...ys.map((l) => Object.assign(document.createElement('div'), { className: `snap-guide h ${l.kind}`, style: `top:${l.v}px;width:${c.width}px` })),
  );
}
function clearGuides() { guideLayer?.remove(); }

export function selectOnly(id) {
  S.selection.clear();
  if (id) S.selection.add(id);
  bus.emit('selection');
}

export function canvasPoint(ev) {
  const r = canvasEl.getBoundingClientRect();
  const k = getScale();
  return { x: (ev.clientX - r.left) / k, y: (ev.clientY - r.top) / k };
}

function onPointerDown(ev) {
  if (S.mode !== 'edit') return;
  if (ev.button !== 0 && ev.pointerType === 'mouse') return;
  // On a Mac, Control-click is a right-click: leave it to the context menu.
  if (ev.ctrlKey && ev.pointerType === 'mouse' && /Mac/.test(navigator.platform)) return;
  const handle = ev.target.closest('.handle');
  if (handle) return startResize(ev, handle.dataset.h);
  const wEl = ev.target.closest('.w');
  if (wEl && canvasEl.contains(wEl)) {
    const id = wEl.dataset.id;
    if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
      if (S.selection.has(id)) S.selection.delete(id); else S.selection.add(id);
      bus.emit('selection');
      if (!S.selection.has(id)) return;
    } else if (!S.selection.has(id)) selectOnly(id);
    return startMove(ev);
  }
  // empty area: marquee
  if (!(ev.shiftKey || ev.metaKey)) selectOnly(null);
  startMarquee(ev);
}

function startMove(ev) {
  ev.preventDefault();
  const k = getScale();
  const items = [...S.selection].map((id) => findWidget(id)).filter((w) => w && !w.locked);
  if (!items.length) return;
  const start = items.map((w) => ({ id: w.id, x: w.x, y: w.y }));
  const lead = start[0];
  // the selection's bounding box, for guide snapping
  const box = {
    x: Math.min(...items.map((w) => w.x)), y: Math.min(...items.map((w) => w.y)),
    r: Math.max(...items.map((w) => w.x + w.w)), b: Math.max(...items.map((w) => w.y + w.h)),
  };
  const bw = box.r - box.x, bh = box.b - box.y;
  const lines = guideLines(new Set(items.map((w) => w.id)));
  const sx = ev.clientX, sy = ev.clientY;
  const key = 'move' + Math.random();
  let moved = false;
  stageEl.setPointerCapture(ev.pointerId);
  const onMove = (e) => {
    const dx = (e.clientX - sx) / k, dy = (e.clientY - sy) / k;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3 / k) return;
    moved = true;
    // snap the lead widget; move the rest by the same amount
    let ddx = snapV(lead.x + dx, e) - lead.x;
    let ddy = snapV(lead.y + dy, e) - lead.y;
    if (guidesOn(e)) {
      const tol = 9 / k;
      const gx = bestSnap(box.x + dx, [0, bw / 2, bw], lines.x, tol);
      const gy = bestSnap(box.y + dy, [0, bh / 2, bh], lines.y, tol);
      if (gx !== null) ddx = Math.round(dx + gx);
      if (gy !== null) ddy = Math.round(dy + gy);
      drawGuides(gx !== null ? hits(box.x + ddx, [0, bw / 2, bw], lines.x) : [], gy !== null ? hits(box.y + ddy, [0, bh / 2, bh], lines.y) : []);
    } else clearGuides();
    mutate(() => {
      for (const s of start) {
        const w = findWidget(s.id);
        if (w) { w.x = s.x + ddx; w.y = s.y + ddy; }
      }
    }, { coalesce: key, render: false });
  };
  const onUp = () => {
    clearGuides();
    stageEl.removeEventListener('pointermove', onMove);
    stageEl.removeEventListener('pointerup', onUp);
    stageEl.removeEventListener('pointercancel', onUp);
  };
  stageEl.addEventListener('pointermove', onMove);
  stageEl.addEventListener('pointerup', onUp);
  stageEl.addEventListener('pointercancel', onUp);
}

function startResize(ev, dir) {
  ev.preventDefault();
  ev.stopPropagation();
  const id = [...S.selection][0];
  const w = findWidget(id);
  if (!w || w.locked) return;
  const k = getScale();
  const s = { x: w.x, y: w.y, w: w.w, h: w.h };
  const sx = ev.clientX, sy = ev.clientY;
  const key = 'resize' + Math.random();
  const MIN = 20;
  const lines = guideLines(new Set([id]));
  stageEl.setPointerCapture(ev.pointerId);
  const onMove = (e) => {
    const dx = (e.clientX - sx) / k, dy = (e.clientY - sy) / k;
    let x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
    if (dir.includes('w')) x1 = Math.min(snapV(s.x + dx, e), x2 - MIN);
    if (dir.includes('e')) x2 = Math.max(snapV(s.x + s.w + dx, e), x1 + MIN);
    if (dir.includes('n')) y1 = Math.min(snapV(s.y + dy, e), y2 - MIN);
    if (dir.includes('s')) y2 = Math.max(snapV(s.y + s.h + dy, e), y1 + MIN);
    // guides: the edge being dragged snaps to canvas fractions and other widgets' edges
    const gxs = [], gys = [];
    if (guidesOn(e)) {
      const tol = 9 / k;
      const g = (raw, ls, out) => { const d = bestSnap(raw, [0], ls, tol); if (d === null) return null; const v = Math.round(raw + d); out.push(...hits(v, [0], ls)); return v; };
      let v;
      if (dir.includes('w') && (v = g(s.x + dx, lines.x, gxs)) !== null && v <= x2 - MIN) x1 = v;
      if (dir.includes('e') && (v = g(s.x + s.w + dx, lines.x, gxs)) !== null && v >= x1 + MIN) x2 = v;
      if (dir.includes('n') && (v = g(s.y + dy, lines.y, gys)) !== null && v <= y2 - MIN) y1 = v;
      if (dir.includes('s') && (v = g(s.y + s.h + dy, lines.y, gys)) !== null && v >= y1 + MIN) y2 = v;
    }
    if (gxs.length || gys.length) drawGuides(gxs, gys); else clearGuides();
    if (e.shiftKey && dir.length === 2) {
      // keep aspect ratio
      const ratio = s.w / s.h;
      const nw = x2 - x1, nh = y2 - y1;
      if (nw / nh > ratio) { const fix = nh * ratio; if (dir.includes('w')) x1 = x2 - fix; else x2 = x1 + fix; }
      else { const fix = nw / ratio; if (dir.includes('n')) y1 = y2 - fix; else y2 = y1 + fix; }
    }
    mutate(() => {
      const t = findWidget(id);
      Object.assign(t, { x: Math.round(x1), y: Math.round(y1), w: Math.round(x2 - x1), h: Math.round(y2 - y1) });
    }, { coalesce: key, render: false });
    showTip(`${Math.round(x2 - x1)} × ${Math.round(y2 - y1)}`, x2, y2);
  };
  const onUp = () => {
    hideTip();
    clearGuides();
    stageEl.removeEventListener('pointermove', onMove);
    stageEl.removeEventListener('pointerup', onUp);
    stageEl.removeEventListener('pointercancel', onUp);
    bus.emit('changed', { render: true });
  };
  stageEl.addEventListener('pointermove', onMove);
  stageEl.addEventListener('pointerup', onUp);
  stageEl.addEventListener('pointercancel', onUp);
}

let tipEl;
function showTip(text, x, y) {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'size-tip'; }
  canvasEl.append(tipEl);
  const k = getScale();
  tipEl.textContent = text;
  Object.assign(tipEl.style, { left: x + 6 + 'px', top: y + 6 + 'px', transform: `scale(${1 / k})`, transformOrigin: '0 0' });
}
function hideTip() { tipEl && tipEl.remove(); }

function startMarquee(ev) {
  const p0 = canvasPoint(ev);
  const box = document.createElement('div');
  box.id = 'marquee';
  let started = false;
  const base = new Set(S.selection);
  stageEl.setPointerCapture(ev.pointerId);
  const onMove = (e) => {
    const p = canvasPoint(e);
    const x = Math.min(p.x, p0.x), y = Math.min(p.y, p0.y), w = Math.abs(p.x - p0.x), hh = Math.abs(p.y - p0.y);
    if (!started && w + hh < 4) return;
    if (!started) { started = true; canvasEl.append(box); }
    Object.assign(box.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
    S.selection = new Set(base);
    for (const wd of currentPage().widgets) {
      if (wd.locked) continue;
      if (wd.x < x + w && wd.x + wd.w > x && wd.y < y + hh && wd.y + wd.h > y) S.selection.add(wd.id);
    }
    bus.emit('selection');
  };
  const onUp = () => {
    box.remove();
    stageEl.removeEventListener('pointermove', onMove);
    stageEl.removeEventListener('pointerup', onUp);
    stageEl.removeEventListener('pointercancel', onUp);
  };
  stageEl.addEventListener('pointermove', onMove);
  stageEl.addEventListener('pointerup', onUp);
  stageEl.addEventListener('pointercancel', onUp);
}

/** Draw selection outlines + resize handles. */
export function drawHandles() {
  canvasEl.querySelectorAll('.handle, .sel-box').forEach((n) => n.remove());
  canvasEl.querySelectorAll('.w').forEach((el) => el.classList.toggle('selected', S.mode === 'edit' && S.selection.has(el.dataset.id)));
  if (S.mode !== 'edit') return;
  const k = getScale();
  // selection outlines live in an overlay, so a selected widget keeps its real stacking order
  for (const id of S.selection) {
    const sw = findWidget(id);
    if (!sw) continue;
    const box = document.createElement('div');
    box.className = 'sel-box' + (sw.locked ? ' locked' : '');
    Object.assign(box.style, { left: sw.x + 'px', top: sw.y + 'px', width: sw.w + 'px', height: sw.h + 'px', borderWidth: 2 / k + 'px' });
    canvasEl.append(box);
  }
  if (S.selection.size !== 1) return;
  const w = findWidget([...S.selection][0]);
  if (!w || w.locked) return;
  const size = (window.matchMedia('(pointer: coarse)').matches ? 22 : 13) / k;
  const pos = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
  for (const hd of HANDLES) {
    const n = document.createElement('div');
    n.className = 'handle';
    n.dataset.h = hd;
    Object.assign(n.style, {
      left: w.x + w.w * pos[hd][0] + 'px', top: w.y + w.h * pos[hd][1] + 'px',
      width: size + 'px', height: size + 'px', marginLeft: -size / 2 + 'px', marginTop: -size / 2 + 'px', borderWidth: 2 / k + 'px',
    });
    canvasEl.append(n);
  }
}

// ------------------------------------------------------------- commands
/** Automatic custom-variable names for new faders, dials and channel strips. */
export const VAR_PREFIX = { fader: 'Dashboard_Fader_', dial: 'Dashboard_Dial_', strip: 'Dashboard_Strip_' };
export const AUTO_VAR = /^Dashboard_(Fader|Dial|Strip)_\d+$/;
export function nextVarName(prefix, extra = []) {
  const used = new Set(extra);
  for (const p of S.dashboard.pages) for (const x of p.widgets) if (x.control?.varName) used.add(String(x.control.varName).replace(/^custom:/, ''));
  let n = 1;
  while (used.has(prefix + n)) n++;
  return prefix + n;
}

export function addWidget(type, at = null, tweak = null) {
  const page = currentPage();
  const d = clone(DEFAULTS[type]);
  const c = S.dashboard.canvas;
  const n = page.widgets.length;
  const w = {
    id: uid(type[0]), type, ...d,
    z: type === 'panel' ? 0 : Math.max(1, ...page.widgets.map((x) => x.z || 1)) + 1,
    rules: [],
  };
  if (tweak) tweak(w);
  dressNewWidget(w); // the dashboard's style for new widgets (Simple: left as is)
  if (at) {
    w.x = snapV(Math.max(0, Math.min(c.width - w.w, at.x - w.w / 2)));
    w.y = snapV(Math.max(0, Math.min(c.height - w.h, at.y - w.h / 2)));
  } else {
    w.x = snapV(Math.max(0, c.width / 2 - w.w / 2 + ((n * 20) % 200) - 100));
    w.y = snapV(Math.max(0, c.height / 2 - w.h / 2 + ((n * 20) % 200) - 100));
  }
  // give each new fader/dial its own Companion variable: Dashboard_Fader_1, _2, …
  if (VAR_PREFIX[type] && w.control) w.control.varName = nextVarName(VAR_PREFIX[type]);
  // checklist items need their own ids
  if (w.list?.items) w.list.items = w.list.items.map((i) => ({ ...i, id: uid('c') }));
  if (w.status?.items) w.status.items = w.status.items.map((i) => ({ ...i, id: uid('s') }));
  mutate(() => page.widgets.push(w));
  selectOnly(w.id);
  return w;
}

/** Add one of the camera controls (joystick, pan/tilt slider, zoom or focus rocker). */
export function addCameraTool(key, at = null) {
  const t = [...CAMERA_TOOLS, ...TOOL_ITEMS].find((x) => x.key === key);
  return t && addWidget(t.type, at, t.tweak);
}

export function deleteSelected() {
  if (!S.selection.size) return;
  const ids = new Set(S.selection);
  mutate(() => { const p = currentPage(); p.widgets = p.widgets.filter((w) => !ids.has(w.id)); });
  selectOnly(null);
  toast(ids.size === 1 ? 'Widget deleted' : `${ids.size} widgets deleted`, '', { action: { label: 'Undo', onClick: undo } });
}

export function copySelected() {
  const items = currentPage().widgets.filter((w) => S.selection.has(w.id));
  if (items.length) ls.set('clipboard', items);
  return items.length;
}

/** Paste the clipboard. `at` = canvas point for the pasted group's top-left corner (right-click → Paste here). */
export function paste(offset = 20, at = null) {
  const items = ls.get('clipboard', []);
  if (!items.length) return;
  const page = currentPage();
  const maxZ = Math.max(1, ...page.widgets.map((x) => x.z || 1));
  let dx = offset, dy = offset;
  if (at) {
    dx = snapV(at.x) - Math.min(...items.map((w) => w.x));
    dy = snapV(at.y) - Math.min(...items.map((w) => w.y));
  }
  const copies = items.map((w, i) => ({ ...clone(w), id: uid(w.type[0]), x: w.x + dx, y: w.y + dy, z: w.type === 'panel' ? w.z : maxZ + 1 + i }));
  // copies of auto-named faders/dials get the next free variable instead of sharing one
  for (const c of copies) {
    const m = AUTO_VAR.exec(c.control?.varName || '');
    if (m) c.control.varName = '';
  }
  const given = [];
  for (const c of copies) if (c.control && c.control.varName === '') given.push((c.control.varName = nextVarName(VAR_PREFIX[c.type] || 'Dashboard_Fader_', given)));
  mutate(() => page.widgets.push(...copies));
  S.selection = new Set(copies.map((c) => c.id));
  bus.emit('selection');
  ls.set('clipboard', copies);
}

export function duplicateSelected() {
  if (copySelected()) paste(grid() * 2);
}

export const hasClipboard = () => ls.get('clipboard', []).length > 0;

/** Copy the look of a widget so it can be applied to others of the same type. */
export function copyStyle(w) {
  ls.set('styleClipboard', { type: w.type, style: clone(w.style || {}) });
}
export function styleClipboard() { return ls.get('styleClipboard', null); }
export function pasteStyle() {
  const sc = styleClipboard();
  if (!sc) return 0;
  const targets = currentPage().widgets.filter((w) => S.selection.has(w.id) && w.type === sc.type);
  if (targets.length) mutate(() => { for (const w of targets) w.style = clone(sc.style); });
  return targets.length;
}

/** Move (or copy) the selected widgets to another page, keeping their positions. */
export function sendSelectedToPage(pageId, copy) {
  const from = currentPage();
  const to = S.dashboard.pages.find((p) => p.id === pageId);
  if (!to || to === from) return 0;
  const items = from.widgets.filter((w) => S.selection.has(w.id));
  if (!items.length) return 0;
  const maxZ = Math.max(1, ...to.widgets.map((x) => x.z || 1));
  const given = [];
  const moved = items.map((w, i) => {
    const c = clone(w);
    if (c.type !== 'panel') c.z = maxZ + 1 + i;
    if (copy) {
      c.id = uid(c.type[0]);
      if (AUTO_VAR.test(c.control?.varName || '')) given.push((c.control.varName = nextVarName(VAR_PREFIX[c.type] || 'Dashboard_Fader_', given)));
    }
    return c;
  });
  mutate(() => {
    if (!copy) from.widgets = from.widgets.filter((w) => !S.selection.has(w.id));
    to.widgets.push(...moved);
  });
  if (!copy) selectOnly(null);
  return moved.length;
}

/** Widgets of a page from top-most to bottom-most (same order the canvas stacks them). */
export function layersTopFirst(page = currentPage()) {
  return page.widgets.map((w, i) => ({ w, i })).sort((a, b) => (b.w.z || 0) - (a.w.z || 0) || b.i - a.i).map((x) => x.w);
}
function applyOrder(topFirst) {
  const n = topFirst.length;
  topFirst.forEach((w, i) => (w.z = n - i));
}

/** where: 'front' | 'back' | 'forward' | 'backward' — acts on the selected widgets. */
export function zOrder(where) {
  if (!S.selection.size) return;
  mutate(() => {
    const list = layersTopFirst();
    const sel = (w) => S.selection.has(w.id);
    let out = [...list];
    if (where === 'front') out = [...list.filter(sel), ...list.filter((w) => !sel(w))];
    else if (where === 'back') out = [...list.filter((w) => !sel(w)), ...list.filter(sel)];
    else if (where === 'forward') {
      for (let i = 1; i < out.length; i++) if (sel(out[i]) && !sel(out[i - 1])) [out[i - 1], out[i]] = [out[i], out[i - 1]];
    } else if (where === 'backward') {
      for (let i = out.length - 2; i >= 0; i--) if (sel(out[i]) && !sel(out[i + 1])) [out[i], out[i + 1]] = [out[i + 1], out[i]];
    }
    applyOrder(out);
  });
}

/** Move one widget to a position in the top-first layer list. */
export function moveLayer(id, toIndex) {
  mutate(() => {
    const list = layersTopFirst();
    const from = list.findIndex((w) => w.id === id);
    if (from < 0) return;
    const [w] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, w);
    applyOrder(list);
  });
}

export function align(kind) {
  const items = currentPage().widgets.filter((w) => S.selection.has(w.id));
  if (items.length < 2) return;
  const L = Math.min(...items.map((w) => w.x)), R = Math.max(...items.map((w) => w.x + w.w));
  const T = Math.min(...items.map((w) => w.y)), B = Math.max(...items.map((w) => w.y + w.h));
  mutate(() => {
    if (kind === 'dist-h' || kind === 'dist-v') {
      const hz = kind === 'dist-h';
      const sorted = [...items].sort((a, b) => (hz ? a.x - b.x : a.y - b.y));
      const total = sorted.reduce((s, w) => s + (hz ? w.w : w.h), 0);
      const gap = ((hz ? R - L : B - T) - total) / (sorted.length - 1);
      let p = hz ? L : T;
      for (const w of sorted) { if (hz) w.x = Math.round(p); else w.y = Math.round(p); p += (hz ? w.w : w.h) + gap; }
      return;
    }
    for (const w of items) {
      if (kind === 'left') w.x = L;
      if (kind === 'right') w.x = R - w.w;
      if (kind === 'hcenter') w.x = Math.round((L + R) / 2 - w.w / 2);
      if (kind === 'top') w.y = T;
      if (kind === 'bottom') w.y = B - w.h;
      if (kind === 'vcenter') w.y = Math.round((T + B) / 2 - w.h / 2);
      if (kind === 'same-size') { w.w = items[0].w; w.h = items[0].h; }
    }
  });
}

function nudge(dx, dy) {
  if (!S.selection.size) return;
  mutate(() => {
    for (const id of S.selection) { const w = findWidget(id); if (w && !w.locked) { w.x += dx; w.y += dy; } }
  }, { coalesce: 'nudge', render: false });
}

function onKey(e) {
  if (S.mode !== 'edit') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (document.querySelector('.modal-back')) return;
  const mod = e.metaKey || e.ctrlKey;
  const step = e.shiftKey ? grid() : 1;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-step, 0); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(step, 0); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); nudge(0, -step); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); nudge(0, step); }
  else if (e.key === 'Escape') selectOnly(null);
  else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (mod && e.key.toLowerCase() === 'c') { copySelected(); }
  else if (mod && e.key.toLowerCase() === 'x') { if (copySelected()) deleteSelected(); }
  else if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); paste(); }
  else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); }
  else if (mod && e.key === ']') { e.preventDefault(); zOrder(e.shiftKey ? 'front' : 'forward'); }
  else if (mod && e.key === '[') { e.preventDefault(); zOrder(e.shiftKey ? 'back' : 'backward'); }
  else if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    S.selection = new Set(currentPage().widgets.filter((w) => !w.locked).map((w) => w.id));
    bus.emit('selection');
  }
}
