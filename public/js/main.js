// App shell: boot, layout/scaling, modes, page tabs, settings, operate menu.
import { opMenu, homeButtonOn } from './state.js';
import { S, bus, api, connectEvents, reportScreen, device, currentPage, setPage, mutate, undo, redo, canUndo, canRedo, toast, ls, uid, saveNow, topPages, subpagesOf, pageRoot, pageParent, pageLabel, pagesInOrder } from './state.js';
import { createWidgetEl, repaintForVars, repaintForButtons, paint, WIDGET_ICONS, TYPES, pageBgCss, paintPageFill } from './widgets.js';
import { initEditor, drawHandles, layersTopFirst, nextVarName, canvasPoint } from './editor.js';
import { renderLayersPanel, layerName } from './layers.js';
import { syncNdi } from './ndi.js';
import { syncTrack } from './track.js';
import { updatePtzBadge } from './ptz.js';
import { TEMPLATES, buildTemplate, templatePreview, widgetsPreview, buildPreset } from './templates.js';
import * as inspector from './inspector.js';
import { initMenus } from './menus.js';
import { openAutomation } from './automation.js';
import { openScreens, operateCount } from './screens.js';
import { syncLock, lockPinDialog, lockScreens } from './lock.js';
import { syncIdle, idleMessage, renderIdleMenu } from './idle.js';
import { openSettings, settingsIndex } from './settings.js';
import { renderAddPanel, ADD_GROUPS } from './addpanel.js';
import { openPalette, closePalette } from './palette.js';
import { flowNumber } from './motion.js';
import { initUpdates } from './updates.js';
import { isIOS, isHomeScreenApp, showAddToHomeScreen, maybeOfferAddToHomeScreen } from './homescreen.js';
import { liftPage, playTransition, isTransitioning, afterTransition } from './transitions.js';
import { renderVariablesPanel, updateVariablesPanel, renderCompanionPanel } from './panels.js';
import { h, modal, promptDialog, closePopover, confirmDialog, contextMenu } from './ui.js';
import { SKINS, newWidgetSkin, newWidgetGlass, dressWidget, dressMenus } from './skins.js';

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const canvas = $('#canvas');
let scale = 1;

// ---------------------------------------------------------------- layout
function layout() {
  if (!S.dashboard) return;
  const c = S.dashboard.canvas;
  const pad = S.mode === 'edit' ? 20 : 0;
  const r = stage.getBoundingClientRect();
  scale = Math.max(0.05, Math.min((r.width - pad * 2) / c.width, (r.height - pad * 2) / c.height));
  const ox = Math.round((r.width - c.width * scale) / 2);
  const oy = Math.round((r.height - c.height * scale) / 2);
  canvas.style.width = c.width + 'px';
  canvas.style.height = c.height + 'px';
  canvas.style.transform = `translate(${ox}px, ${oy}px) scale(${scale})`;
  drawHandles();
}

function renderCanvas() {
  if (!S.dashboard) return;
  shownPageId = currentPage().id;
  const page = currentPage();
  const c = S.dashboard.canvas;
  const bg = pageBgCss(page, c);
  canvas.style.background = bg;
  if (S.mode === 'operate') stage.style.background = page.bgMode === 'gradient' ? (page.background || c.background) : bg;
  else stage.style.background = '';
  canvas.classList.toggle('grid-on', S.mode === 'edit' && c.snap);
  canvas.style.backgroundSize = `${c.grid}px ${c.grid}px`;
  canvas.innerHTML = '';
  paintPageFill(canvas, page, c); // Color Fade / Liquid Color page backgrounds, behind every widget
  const widgets = layersTopFirst(page).reverse(); // bottom-most first
  for (const w of widgets) canvas.append(createWidgetEl(w));
  // Edit mode: show where Operate mode's ☰ and home buttons sit (and the status bar), so nothing important ends up under them
  if (S.mode === 'edit') drawOpPreview();
  renderStartHere();
  drawHandles();
  syncNdi(canvas);
  syncTrack(canvas);
}

// ---------------------------------------------------------------- Operate-mode preview (Edit mode)
// Uses what a real screen measured about itself in Operate mode: where the canvas sits, its scale, and
// how tall its status bar is. Without one yet, assumes an iPad with the canvas filling the screen.
const DEFAULT_OP = { sat: 24, sar: 0, cx: 0, cy: 0, k: 1, vw: 0, name: '' };
function refScreen() {
  const mine = (S.screens || []).filter((s) => s.op && s.mode === 'operate' && s.touch);
  mine.sort((a, b) => (b.standalone - a.standalone) || (b.seen - a.seen));
  if (mine[0]) ls.set('refScreen', { ...mine[0].op, name: mine[0].name, standalone: !!mine[0].standalone });
  const g = ls.get('refScreen', null);
  return g ? { ...DEFAULT_OP, ...g, measured: true } : { ...DEFAULT_OP, vw: S.dashboard.canvas.width, measured: false };
}
let clockTimer = null;
function drawOpPreview() {
  canvas.querySelector('.op-preview')?.remove();
  const c = S.dashboard.canvas;
  const g = refScreen();
  const k = g.k || 1;
  const toY = (y) => (y - g.cy) / k; // screen points → canvas units
  const rightGap = g.vw - g.cx - c.width * k; // screen points between the canvas and the right edge
  const wrap = h('div', { class: 'op-preview', 'aria-hidden': 'true' });
  wrap.style.setProperty('--pk', 1 / k);
  // the system status bar (time, date, Wi-Fi, battery)
  const barH = toY(g.sat);
  S.statusBarH = c.statusBar && barH > 1 ? barH : 0;
  if (S.statusBarH) {
    const time = h('span', { class: 'sb-time' }), date = h('span', { class: 'sb-date' });
    const tick = () => {
      const d = new Date();
      time.textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      date.textContent = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    };
    tick();
    clearInterval(clockTimer);
    clockTimer = setInterval(() => (time.isConnected ? tick() : clearInterval(clockTimer)), 15000);
    const bar = h('div', { class: 'sb-preview', title: g.measured ? `Status bar, as measured on ${g.name || 'the iPad'}` : 'Status bar (typical iPad size — open the dashboard on the iPad in Operate mode to measure it)' },
      h('div', { class: 'sb-inner' },
        h('div', { class: 'sb-left' }, time, date),
        h('div', { class: 'sb-right' }, h('span', { class: 'material-icons' }, 'wifi'), h('span', { class: 'sb-pct' }, '100%'), h('span', { class: 'sb-batt' }, h('span')))));
    bar.style.height = barH + 'px';
    wrap.append(bar);
  }
  // ☰ and home buttons
  const btns = h('div', { class: 'op-btn-preview' },
    h('div', { class: 'op-btn-ghost op-round', title: 'Menu button (Operate mode)' }, h('span', { class: 'material-icons' }, 'menu')),
    h('div', { class: 'op-btn-ghost op-round home', title: 'Home button (Operate mode, when a screen turns it on)' }, h('span', { class: 'material-icons' }, 'home')));
  dressMenus(btns); // in the menus' skin
  btns.style.top = toY(8 + g.sat) + 'px';
  btns.style.right = (8 + g.sar - rightGap) / k + 'px';
  wrap.append(btns);
  canvas.append(wrap);
}
// a screen re-measured itself: move the preview
bus.on('screens', () => { if (S.mode === 'edit' && S.dashboard) drawOpPreview(); });

let tabDragging = false;
/**
 * Drag a page tab sideways to reorder pages (Edit mode). Mouse: starts after a small move.
 * Touch: hold the tab for a moment first, so a normal swipe still scrolls the tab bar.
 */
function startTabDrag(ev, tab, bar = $('#page-tabs')) {
  if (S.mode !== 'edit' || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  if (tab.classList.contains('no-drag') || bar.querySelectorAll('.page-tab:not(.no-drag)').length < 2) return;
  const startX = ev.clientX, startY = ev.clientY;
  const touch = ev.pointerType === 'touch';
  let dragging = false, armed = !touch, grab = 0;
  const holdTimer = touch ? setTimeout(() => { armed = true; tab.classList.add('drag-ready'); }, 350) : null;

  const begin = () => {
    dragging = tabDragging = true;
    grab = startX - tab.getBoundingClientRect().left;
    tab.classList.add('dragging');
    bar.classList.add('tab-drag');
    try { tab.setPointerCapture(ev.pointerId); } catch {}
  };
  const move = (e) => {
    if (!dragging) {
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (!armed) { if (Math.hypot(dx, dy) > 8) cleanup(); return; } // touch moved early: it's a scroll
      if (Math.abs(dx) < 6) return;
      begin();
    }
    e.preventDefault();
    // Reorder the DOM live as the pointer passes the middle of a neighbour
    const others = [...bar.querySelectorAll('.page-tab:not(.no-drag)')].filter((t) => t !== tab);
    const x = e.clientX;
    let before = null;
    for (const t of others) { const r = t.getBoundingClientRect(); if (x < r.left + r.width / 2) { before = t; break; } }
    if (before !== tab.nextElementSibling || (!before && tab !== bar.lastElementChild)) {
      const firstRects = new Map(others.map((t) => [t, t.getBoundingClientRect().left]));
      bar.insertBefore(tab, before);
      // slide the neighbours into their new spots
      for (const t of others) {
        const d = firstRects.get(t) - t.getBoundingClientRect().left;
        if (!d) continue;
        t.style.transition = 'none';
        t.style.transform = `translateX(${d}px)`;
        requestAnimationFrame(() => { t.style.transition = 'transform .15s ease'; t.style.transform = ''; });
      }
    }
    // keep the dragged tab under the pointer
    tab.style.transform = '';
    const natural = tab.getBoundingClientRect().left;
    tab.style.transform = `translateX(${x - grab - natural}px)`;
    // scroll the tab bar when dragging near its edges
    const br = bar.getBoundingClientRect();
    if (x < br.left + 30) bar.scrollLeft -= 12; else if (x > br.right - 30) bar.scrollLeft += 12;
  };
  const up = () => {
    const wasDragging = dragging;
    cleanup();
    if (!wasDragging) return;
    // swallow the click that follows a drag so it doesn't also switch page
    tab.addEventListener('click', (e) => { e.stopImmediatePropagation(); e.preventDefault(); }, { capture: true, once: true });
    const order = [...bar.querySelectorAll('.page-tab:not(.no-drag)')].map((t) => t.dataset.page);
    tabDragging = false;
    // rebuild the page list: each top-level page followed by its subpages
    const byId = new Map(S.dashboard.pages.map((p) => [p.id, p]));
    const subParent = bar.dataset.parent || null;
    const tops = subParent ? topPages() : order.map((id) => byId.get(id)).filter(Boolean);
    const next = tops.flatMap((t) => [t, ...(t.id === subParent ? order.map((id) => byId.get(id)).filter(Boolean) : subpagesOf(t))]);
    for (const p of S.dashboard.pages) if (!next.includes(p)) next.push(p);
    if (next.every((p, i) => S.dashboard.pages[i] === p)) return renderTabs();
    mutate((d) => { d.pages = next; });
  };
  // After a touch hold, stop the tab bar from scrolling so the finger drags the tab instead.
  const noScroll = (e) => { if (armed && e.cancelable) e.preventDefault(); };
  function cleanup() {
    clearTimeout(holdTimer);
    window.removeEventListener('touchmove', noScroll);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    tab.classList.remove('dragging', 'drag-ready');
    bar.classList.remove('tab-drag');
    for (const t of bar.querySelectorAll('.page-tab')) { t.style.transform = ''; t.style.transition = ''; }
    dragging = false;
  }
  if (touch) window.addEventListener('touchmove', noScroll, { passive: false });
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/** Open a top-level page's group: back to the subpage you were last on, or the page itself. */
function openGroup(p) {
  const last = ls.get('lastSub', {})[p.id];
  const ok = last && (last === p.id || subpagesOf(p).some((k) => k.id === last));
  setPage(ok ? last : p.id);
}
function renamePage(p) {
  return async () => {
    if (S.mode !== 'edit') return;
    const name = await promptDialog(p.parent ? 'Rename subpage' : 'Rename page', p.name);
    if (name) mutate(() => (p.name = name));
  };
}

function renderTabs() {
  if (tabDragging) return; // redrawn when the drag ends
  const cur = currentPage();
  const root = pageRoot(cur);
  const pos = tabPosition();
  const vertical = S.mode === 'operate' && (pos === 'left' || pos === 'right');
  const tabs = $('#page-tabs');
  tabs.innerHTML = '';
  for (const p of topPages()) {
    const kids = subpagesOf(p);
    const active = vertical ? p === cur : p === root;
    const b = h('button', { class: 'page-tab' + (active ? ' active' : '') + (p === root && !active ? ' in-group' : '') + (kids.length ? ' has-subs' : ''), onclick: () => (vertical ? setPage(p.id) : openGroup(p)) },
      h('span', { class: 'tab-name' }, p.name), kids.length && !vertical ? h('span', { class: 'sub-count', title: `${kids.length} subpage${kids.length === 1 ? '' : 's'}` }, String(kids.length)) : null);
    b.dataset.page = p.id;
    b.addEventListener('dblclick', renamePage(p));
    b.addEventListener('pointerdown', (e) => startTabDrag(e, b, tabs));
    tabs.append(b);
    // side tabs: show the open group's subpages indented under it
    if (vertical && p === root) for (const k of kids) {
      const sb = h('button', { class: 'page-tab sub' + (k === cur ? ' active' : ''), onclick: () => setPage(k.id) }, k.name);
      sb.dataset.page = k.id;
      tabs.append(sb);
    }
  }
  // second row: the subpages of the open page
  const sub = $('#subpage-tabs');
  sub.innerHTML = '';
  const kids = subpagesOf(root);
  const showSub = !vertical && kids.length > 0;
  $('#subpage-bar').classList.toggle('hidden', !showSub);
  sub.dataset.parent = root.id;
  if (showSub) {
    const home = h('button', { class: 'page-tab sub no-drag' + (cur === root ? ' active' : ''), title: `${root.name} itself`, onclick: () => setPage(root.id) },
      h('span', { class: 'material-icons' }, 'home'), root.name);
    home.dataset.page = root.id;
    home.addEventListener('dblclick', renamePage(root));
    sub.append(home);
    for (const k of kids) {
      const sb = h('button', { class: 'page-tab sub' + (k === cur ? ' active' : ''), onclick: () => setPage(k.id) }, k.name);
      sb.dataset.page = k.id;
      sb.addEventListener('dblclick', renamePage(k));
      sb.addEventListener('pointerdown', (e) => startTabDrag(e, sb, sub));
      sub.append(sb);
    }
  }
  const showOp = pos !== 'hidden' && S.dashboard.pages.length > 1;
  for (const p of ['bottom', 'top', 'left', 'right']) document.body.classList.toggle('tabs-' + p, S.mode === 'operate' && showOp && pos === p);
  $('#pagebar').classList.toggle('hidden-op', !showOp);
  $('#pagebar').style.display = S.mode === 'operate' && !showOp ? 'none' : '';
}

/** Where page tabs go in Operate mode on this device (remembered per device). */
function tabPosition() {
  return (opMenu('tabPosition') && ls.get('tabPos', null)) || (S.dashboard.canvas.showTabs ? 'bottom' : 'hidden'); // (its own choice only while the ☰ menu offers one)
}
function renderTabPosButtons() {
  const pos = tabPosition();
  document.querySelectorAll('#op-tabpos button').forEach((b) => b.classList.toggle('active', b.dataset.pos === pos));
}
document.querySelectorAll('#op-tabpos button').forEach((b) => b.addEventListener('click', () => {
  ls.set('tabPos', b.dataset.pos);
  renderTabPosButtons();
  renderTabs();
  relayoutSoon();
}));
/** Re-fit the canvas once the page bar has moved (some browsers report the new size a frame late). */
function relayoutSoon() {
  requestAnimationFrame(layout);
  setTimeout(layout, 60);
  setTimeout(layout, 300);
  reportScreen(); // the room left for the dashboard may have changed (Screens panel → Details)
}

// The left panel: one at a time, from the rail. Remembered on this computer ('' = closed).
const LEFT = { add: 'Add', companion: 'Companion buttons', layers: 'Layers', variables: 'Variables' };
const leftPanel = () => { const p = ls.get('leftPanel', floating() ? '' : 'add'); return LEFT[p] ? p : ''; };
const floating = () => matchMedia('(max-width: 1250px)').matches; // over the canvas instead of beside it (iPad)
let leftShown = null;
function openLeft(name) {
  ls.set('leftPanel', name || '');
  renderLeft();
}
function renderLeft() {
  const cur = S.mode === 'edit' ? leftPanel() : '';
  const opening = cur !== leftShown;
  leftShown = cur;
  $('#leftbar').classList.toggle('hidden', !cur);
  $('#leftbar').dataset.panel = cur;
  $('#left-title').textContent = LEFT[cur] || '';
  document.querySelectorAll('#rail [data-left]').forEach((b) => { b.classList.toggle('active', b.dataset.left === cur); b.setAttribute('aria-expanded', String(b.dataset.left === cur)); });
  for (const n of Object.keys(LEFT)) $('#side-' + n).classList.toggle('hidden', n !== cur);
  if (cur === 'add') renderAddPanel($('#side-add'), { addPage: () => addPageDialog() });
  if (cur === 'companion') renderCompanionPanel($('#side-companion'), { canvasPoint, fresh: opening });
  if (cur === 'layers') renderLayersPanel($('#side-layers'));
  if (cur === 'variables' && opening) renderVariablesPanel($('#side-variables'));
}
function renderSide() {
  renderLeft();
  if (S.mode === 'edit') inspector.render();
}

/** An empty page says how to begin. */
function renderStartHere() {
  const el = $('#start-here');
  const show = S.mode === 'edit' && !currentPage().widgets.length;
  el.classList.toggle('hidden', !show);
  if (!show || el.childElementCount) return;
  const go = (icon, label, what, run) => h('button', { type: 'button', onclick: run }, h('span', { class: 'material-icons' }, icon), h('span', {}, h('b', {}, label), h('small', {}, what)));
  el.append(h('div', { class: 'start-card' },
    h('b', { class: 'start-title' }, 'Build this page'),
    h('div', { class: 'start-opts' },
      go('grid_view', 'Use my Companion buttons', 'Bring them in one by one, or a whole page', () => openLeft('companion')),
      go('add_box', 'Add a widget', 'Buttons, faders, meters, video…', () => { openLeft('add'); $('#side-add input').focus(); }),
      go('dashboard_customize', 'Start from a layout', 'Ready-made pages to fill in', () => addPageDialog()),
      go('palette', 'Choose a style', 'How everything you add will look', () => openSettings('styles')))));
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('.start-card')) e.stopPropagation(); });
}

function renderAll() {
  if (!S.dashboard) return;
  document.body.classList.toggle('mode-edit', S.mode === 'edit');
  document.body.classList.toggle('mode-operate', S.mode === 'operate');
  dressMenus(document.body, S.mode === 'operate' ? undefined : 'simple'); // the menus' skin (Operate mode only)
  renderTabs();
  renderCanvas();
  renderSide();
  updateUndo();
  // layout after the DOM has settled (toolbar/sidebar visibility changes the stage size)
  relayoutSoon();
  updateHomeBtn();
  applyOpMenu();
  syncLock();
  syncIdle();
}

// ---------------------------------------------------------------- what the ☰ menu offers (Settings → Screens)
function applyOpMenu() {
  const show = (el, on) => el?.classList.toggle('hidden', !on);
  show($('#op-pages').closest('.op-sec'), opMenu('pages'));
  show($('#op-tabpos-row'), opMenu('tabPosition'));
  show($('.op-home-row'), opMenu('homeToggle'));
  const acts = [['#op-fullscreen', 'fullscreen'], ['#op-reload', 'reload'], ['#op-idle-now', 'dimNow']];
  for (const [sel, k] of acts) show($(sel), opMenu(k));
  const n = acts.filter(([, k]) => opMenu(k)).length;
  const row = $('#op-fullscreen').parentElement;
  show(row, n > 0);
  row.style.gridTemplateColumns = n ? `repeat(${n}, 1fr)` : '';
  renderIdleMenu();
  const screenSec = $('#op-tabpos-row').closest('.op-sec');
  show(screenSec, opMenu('tabPosition') || opMenu('homeToggle') || !$('#op-idle-row').classList.contains('hidden') || n > 0);
  show($('#op-lock'), opMenu('lock'));
  show($('#op-lock-pin'), opMenu('lockPin'));
  show($('#op-lock').closest('.op-sec'), opMenu('lock') || opMenu('lockPin'));
  show($('#op-edit'), opMenu('edit'));
  show($('#op-url'), opMenu('address'));
  renderStatus();
}

// ---------------------------------------------------------------- home button (Operate mode)
// The dashboard has a home page (set from a page's right-click menu; the first page if none).
// Each screen can show a home button under ☰ and pick its own home page instead.
function dashboardHome() {
  const pages = S.dashboard.pages;
  return pages.find((p) => p.id === S.dashboard.homePage) || topPages()[0] || pages[0];
}
function homePage() {
  const own = opMenu('homeToggle') ? ls.get('homePage', '') : '';
  return S.dashboard.pages.find((p) => p.id === own) || dashboardHome();
}
function updateHomeBtn() {
  const btn = $('#op-home-btn');
  btn.classList.toggle('hidden', !homeButtonOn());
  const home = homePage();
  btn.classList.toggle('at-home', !!home && home.id === S.pageId);
  btn.title = home ? `Home: ${pageLabel(home)}` : 'Home page';
}
$('#op-home-btn').onclick = () => {
  const home = homePage();
  if (home && home.id !== S.pageId) setPage(home.id);
};
function renderHomeOptions() {
  $('#op-home-show').checked = homeButtonOn();
  const sel = $('#op-home-page');
  sel.innerHTML = '';
  sel.append(h('option', { value: '' }, `Dashboard's home (${pageLabel(dashboardHome())})`),
    ...pagesInOrder().map((p) => h('option', { value: p.id }, pageLabel(p))));
  const own = ls.get('homePage', '');
  sel.value = S.dashboard.pages.some((p) => p.id === own) ? own : '';
  $('.op-home-page').classList.toggle('off', !$('#op-home-show').checked);
}
$('#op-home-show').onchange = (e) => { ls.set('homeBtn', e.target.checked); renderHomeOptions(); updateHomeBtn(); };
$('#op-home-page').onchange = (e) => { ls.set('homePage', e.target.value); updateHomeBtn(); };

function updateUndo() {
  $('#btn-undo').disabled = !canUndo();
  $('#btn-redo').disabled = !canRedo();
}

// ---------------------------------------------------------------- events from state
bus.on('dashboard', renderAll);
// Changing page in Operate mode plays the destination page's transition
let shownPageId = null;
bus.on('page', () => {
  reportScreen();
  const from = shownPageId, to = S.pageId;
  const page = S.dashboard?.pages.find((p) => p.id === to);
  const cfg = page?.transition;
  const animate = S.mode === 'operate' && from && to && from !== to && canvas.childElementCount && (cfg?.type ?? 'fade') !== 'none'
    && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ghost = null;
  if (animate) ghost = liftPage(canvas);
  renderAll();
  if (ghost) {
    const order = pagesInOrder().map((p) => p.id);
    playTransition(canvas, ghost, cfg, order.indexOf(to) >= order.indexOf(from) ? 1 : -1);
  }
});
bus.on('selection', () => {
  drawHandles();
  if (S.mode === 'edit') inspector.render();
  if (leftShown === 'layers') renderLayersPanel($('#side-layers'));
});
bus.on('changed', ({ render, source }) => {
  updateUndo();
  if (!render) {
    // geometry-only change (drag / nudge)
    for (const el of canvas.querySelectorAll('.w')) if (S.selection.has(el.dataset.id)) paint(el);
    drawHandles();
    inspector.updateGeometry();
    return;
  }
  renderTabs();
  renderCanvas();
  if (S.mode === 'edit' && source !== 'inspector' && source !== 'vars') inspector.render();
  if (leftShown === 'layers') renderLayersPanel($('#side-layers'));
  layout();
});
// live updates that arrive mid-transition are held (merged) and applied when it ends
let heldVars = null, heldButtons = null;
bus.on('vars', (changed) => {
  if (isTransitioning()) {
    if (heldVars !== true) heldVars = changed ? { ...(heldVars || {}), ...changed } : true;
    afterTransition(() => { const v = heldVars; heldVars = null; if (v) repaintForVars(canvas, v === true ? null : v); });
  } else repaintForVars(canvas, changed);
  inspector.updateLive();
  if (leftShown === 'variables') updateVariablesPanel($('#side-variables'));
});
// live checklist / notes state and Status Board checks
bus.on('shared', (id) => {
  for (const el of canvas.querySelectorAll(id ? `.w[data-id="${CSS.escape(id)}"]` : '.w-checklist')) paint(el);
});
// Automation: a scheduled rule switches every screen to its page
bus.on('automation', (msg) => {
  if (msg.screen && msg.screen !== 'all' && msg.screen !== device.id) return; // aimed at another screen
  const page = S.dashboard?.pages.find((p) => p.id === msg.pageId);
  if (!page) return;
  if (S.mode === 'operate') {
    if (currentPage().id !== page.id) setPage(page.id);
    toast(`${msg.name || 'Automation'} → ${pageLabel(page)}`);
  } else {
    // don't yank someone out of what they're editing
    toast(`Automation “${msg.name || 'rule'}” switched the screens to “${pageLabel(page)}”`);
  }
});
// ---------------------------------------------------------------- commands from Companion (Booth Dashboard module)
bus.on('remote', (msg) => {
  if (!S.dashboard) return;
  if (msg.command === 'page') {
    let page;
    if (msg.step) {
      const order = pagesInOrder();
      const i = order.findIndex((p) => p.id === S.pageId);
      page = order[((i < 0 ? 0 : i) + msg.step + order.length) % order.length];
    } else page = S.dashboard.pages.find((p) => p.id === msg.pageId);
    if (!page) return;
    if (S.mode === 'operate') { if (currentPage().id !== page.id) setPage(page.id); }
    else toast(`Companion switched the screens to “${pageLabel(page)}”`); // don't yank an editor off their page
  } else if (msg.command === 'mode') {
    if (msg.mode !== S.mode) setMode(msg.mode);
  } else if (msg.command === 'message') {
    showRemoteMessage(msg.text, msg.seconds, msg.style);
  } else if (msg.command === 'clear-message') {
    document.querySelectorAll('.remote-msg').forEach((m) => m._dismiss?.());
  } else if (msg.command === 'identify') {
    showRemoteMessage(screenName(), 6, 'identify');
  } else if (msg.command === 'reload') {
    if (S.mode === 'edit' && S.dirty) { saveNow(); setTimeout(() => location.reload(), 800); } else location.reload();
  }
});
/** This screen's name as shown in the Screens panel. */
function screenName() {
  const me = S.screens.find((s) => s.client === S.clientId);
  return me?.name || device.name;
}
/** A big message across the screen (from Companion or a scheduled Automation). Tap it, or swipe it up, to dismiss. */
function showRemoteMessage(text, seconds = 5, style = 'info') {
  document.querySelector('.remote-msg')?.remove();
  if (!text) return;
  idleMessage(style === 'identify'); // a dimmed screen wakes up for it (Settings → Inactivity screen)
  const el = h('div', { class: 'remote-msg ' + style },
    h('span', { class: 'material-icons' }, style === 'identify' ? 'devices' : style === 'alert' ? 'warning' : style === 'warn' ? 'error_outline' : 'campaign'),
    h('div', {}, style === 'identify' ? h('div', { class: 'remote-msg-sub' }, 'This screen is') : null, h('div', { class: 'remote-msg-text' }, text)));
  document.body.append(el);
  el.offsetWidth; // lay it out first, so the slide-in animates
  el.classList.add('show');
  let gone = false;
  const close = () => { if (gone) return; gone = true; el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
  // swipe it up and away (it follows the finger); a short drag springs back; a tap dismisses
  const flyAway = () => {
    if (gone) return;
    gone = true;
    el.classList.remove('dragging');
    el.classList.add('flying');
    el.style.setProperty('--dy', `${-(el.getBoundingClientRect().bottom + 40)}px`);
    setTimeout(() => el.remove(), 320);
  };
  let y0 = null, t0 = 0, dy = 0, moved = false;
  el.addEventListener('pointerdown', (e) => {
    y0 = e.clientY; t0 = performance.now(); dy = 0; moved = false;
    try { el.setPointerCapture(e.pointerId); } catch {}
    el.classList.add('dragging');
  });
  el.addEventListener('pointermove', (e) => {
    if (y0 == null) return;
    const d = e.clientY - y0;
    if (Math.abs(d) > 6) moved = true;
    dy = d < 0 ? d : d * 0.25; // pulling down only stretches a little
    el.style.setProperty('--dy', `${dy}px`);
    el.style.opacity = String(1 - Math.min(0.7, Math.max(0, -dy) / 220));
  });
  const release = () => {
    if (y0 == null) return;
    const speed = -dy / Math.max(1, performance.now() - t0); // px per ms, upwards
    y0 = null;
    el.classList.remove('dragging');
    el.style.opacity = '';
    if (!moved || dy < -45 || speed > 0.5) return moved ? flyAway() : close();
    el.style.setProperty('--dy', '0px'); // not far enough: spring back
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el._dismiss = close;
  // seconds 0 = stays up until someone taps it, swipes it away, or Companion clears it
  if (+seconds > 0) setTimeout(close, Math.max(1, seconds) * 1000);
  else el.classList.add('sticky');
}

bus.on('pings', () => { for (const el of canvas.querySelectorAll('.w-status')) paint(el); });
bus.on('status', () => { for (const el of canvas.querySelectorAll('.w-status')) paint(el); });
bus.on('buttons', (changed) => {
  if (isTransitioning()) {
    if (heldButtons !== true) heldButtons = changed ? { ...(heldButtons || {}), ...changed } : true;
    afterTransition(() => { const v = heldButtons; heldButtons = null; if (v) repaintForButtons(canvas, v === true ? null : v); });
  } else repaintForButtons(canvas, changed);
  inspector.updateLive();
});
bus.on('ptz', () => {
  for (const el of canvas.querySelectorAll('.w-joystick, .w-zoom')) updatePtzBadge(el);
  inspector.updateLive();
});
bus.on('status', renderStatus);
bus.on('save-state', (t) => ($('#save-state').textContent = t));
bus.on('need-pin', () => setMode('operate'));

let wasOk = null;
function renderStatus() {
  const ok = S.serverConnected && S.status.ok;
  for (const d of [$('#status-dot'), $('#status-dot-2')]) d.classList.toggle('ok', ok);
  const text = !S.serverConnected ? 'Reconnecting to the dashboard computer…' : !S.status.ok ? 'Companion disconnected' : `Companion connected (${S.status.host}:${S.status.port})`;
  $('#status-dot').title = text + (S.status.error ? '\n' + S.status.error : '');
  $('#op-status-text').textContent = S.status.ok && S.serverConnected && !opMenu('address') ? 'Companion connected' : text; // (the ☰ menu leaves the address out unless Settings → Screens offers it)
  const banner = $('#banner');
  // in the editor the toolbar says it, so the canvas stays clear
  $('#btn-status').classList.toggle('ok', ok);
  $('#btn-status').title = $('#status-dot').title;
  $('#status-label').textContent = !S.serverConnected ? 'Reconnecting…' : ok ? 'Companion' : 'Companion offline';
  if (wasOk === false && ok && leftShown === 'companion') renderCompanionPanel($('#side-companion'), { canvasPoint, fresh: true });
  wasOk = ok;
  banner.classList.toggle('hidden', ok);
  banner.textContent = !S.serverConnected ? '⚠ Reconnecting to the dashboard computer…' : '⚠ Companion is not connected — buttons won’t do anything';
}

// ---------------------------------------------------------------- modes
async function setMode(mode) {
  closePalette();
  if (mode === 'edit' && S.settings.hasPin && !S.settings.isLocal) {
    let ok = false;
    if (S.editPin) ok = await api('/api/auth', { method: 'POST', body: { pin: S.editPin } }).then(() => true, () => false);
    if (!ok) {
      const pin = await promptDialog('Enter the edit PIN', '', { type: 'password' });
      if (pin == null) return;
      ok = await api('/api/auth', { method: 'POST', body: { pin } }).then(() => true, () => false);
      if (!ok) return toast('Wrong PIN', 'error');
      S.editPin = pin;
      ls.set('editPin', pin);
    }
  }
  if (S.mode === 'edit' && mode === 'operate' && S.dirty) saveNow();
  S.mode = mode;
  ls.set('mode', mode);
  reportScreen();
  S.selection.clear();
  closePopover();
  $('#op-menu').classList.add('hidden');
  renderAll();
  if (mode === 'operate') requestWakeLock();
  bus.emit('mode');
}

// ---------------------------------------------------------------- toolbar
document.querySelectorAll('#rail [data-left]').forEach((b) => { b.onclick = () => openLeft(leftPanel() === b.dataset.left ? '' : b.dataset.left); });
$('#left-close').onclick = () => openLeft('');
// floating over the canvas, it gets out of the way when you go back to the canvas
stage.addEventListener('pointerdown', () => { if (S.mode === 'edit' && leftShown && floating()) openLeft(''); }, true);
bus.on('left-panel', openLeft);
const VIEW = [
  ['snap', 'Snap to grid', 'grid_4x4', 'grid align'],
  ['guides', 'Snap to guides', 'border_inner', 'align middle thirds quarters other widgets'],
  ['statusBar', 'Show the iPad’s status bar', 'signal_wifi_4_bar', 'time wifi battery'],
];
const flipView = (k) => mutate((d) => (d.canvas[k] = !d.canvas[k]));
$('#btn-view').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  contextMenu(r.left, r.bottom + 6, [
    ...VIEW.map(([k, label, icon]) => ({ label, icon, checked: !!S.dashboard.canvas[k], onClick: () => flipView(k) })),
    '-',
    { label: 'Canvas size and grid…', icon: 'aspect_ratio', onClick: () => openSettings('canvas') },
  ]);
};
$('#btn-status').onclick = () => openSettings('companion');

// ---------------------------------------------------------------- find anything (⌘K)
function paletteItems() {
  const go = (group, icon, label, run, more = {}) => ({ group, icon, label, run, ...more });
  const out = [];
  for (const [g, items] of ADD_GROUPS) for (const it of items) out.push(go('Add', it.icon, `Add ${it.label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`, () => it.add(null), { hint: it.what, words: `${it.words} ${g} new widget`, quiet: g !== 'Controls' }));
  for (const p of pagesInOrder()) out.push(go('Pages', 'web', pageLabel(p), () => setPage(p.id), { words: 'go to page', hint: p === currentPage() ? 'You’re here' : '' }));
  out.push(go('Pages', 'add', 'Add a page', () => addPageDialog(), { words: 'new layout preset template' }));
  for (const p of S.dashboard.pages) for (const w of p.widgets) out.push(go('Widgets', WIDGET_ICONS[w.type], layerName(w), () => { if (p.id !== S.pageId) setPage(p.id); S.selection = new Set([w.id]); bus.emit('selection'); }, { hint: `${TYPES[w.type]} on ${p.name}`, words: `${TYPES[w.type]} select edit`, quiet: true }));
  for (const s of settingsIndex()) out.push(go('Settings', s.icon, s.label, () => openSettings(s.topic), { hint: s.hint, words: s.words }));
  for (const [k, label] of Object.entries(LEFT)) out.push(go('Open', { add: 'add_box', companion: 'grid_view', layers: 'layers', variables: 'data_object' }[k], label, () => openLeft(k), { words: 'panel show' }));
  out.push(
    go('Open', 'schedule', 'Automation', () => openAutomation(), { words: 'schedule event timer' }),
    go('Open', 'devices', 'Screens', () => openScreens(), { words: 'ipad devices connected preview' }));
  if (S.selection.size) out.push(
    go('Selected widget', 'bolt', 'Function', () => inspector.showTab('function'), { words: 'actions does edit' }),
    go('Selected widget', 'palette', 'Appearance', () => inspector.showTab('look'), { words: 'text colour color icon font style edit' }),
    go('Selected widget', 'sensors', 'Feedback', () => inspector.showTab('feedback'), { words: 'rules companion edit' }));
  for (const [k, label, icon, words] of VIEW) out.push(go('View', icon, label, () => flipView(k), { hint: S.dashboard.canvas[k] ? 'On' : 'Off', words, quiet: true }));
  out.push(
    go('Do', 'play_arrow', 'Switch to Operate mode', () => setMode('operate'), { shortcut: '⌘E', words: 'run preview live' }),
    go('Do', 'undo', 'Undo', undo, { shortcut: '⌘Z', quiet: true }), go('Do', 'redo', 'Redo', redo, { shortcut: '⇧⌘Z', quiet: true }));
  return out;
}
$('#btn-search').onclick = () => openPalette(paletteItems);
$('#btn-undo').onclick = undo;
$('#btn-redo').onclick = redo;
$('#btn-operate').onclick = () => setMode('operate');
$('#btn-settings').onclick = () => openSettings();
$('#btn-automation').onclick = () => openAutomation();
$('#btn-screens').onclick = () => openScreens();
// the Screens button shows how many other screens are in Operate mode right now
bus.on('screens', () => {
  const n = operateCount(), el = $('#screens-count');
  el.hidden = !n;
  flowNumber(el, n);
  $('#btn-screens').title = `Screens: ${S.screens.length} connected, ${n} other${n === 1 ? '' : 's'} in Operate mode`;
});
$('#btn-add-page').onclick = () => addPageDialog();
$('#btn-add-subpage').onclick = () => addPageDialog({ parent: pageRoot(currentPage()).id });

/** New page: pick a saved preset or a starter layout, optionally linking its buttons to a Companion page. */
/** New page (or subpage when opts.parent is a page id). */
function addPageDialog(opts = {}) {
  let chosen = 'blank';
  const where = h('select', {},
    h('option', { value: '' }, 'As a new page (its own tab)'),
    ...topPages().map((p) => h('option', { value: p.id }, `As a subpage of “${p.name}”`)));
  where.value = opts.parent || '';
  const defaultName = () => (where.value ? 'Subpage ' + (subpagesOf(S.dashboard.pages.find((p) => p.id === where.value)).length + 1) : 'Page ' + (topPages().length + 1));
  const name = h('input', { value: defaultName() });
  where.addEventListener('change', () => { if (name.dataset.auto !== 'no') name.value = defaultName(); });
  const cards = h('div', { class: 'tpl-sections' });
  const linkOn = h('input', { type: 'checkbox' });
  const linkPage = h('input', { type: 'number', min: 1, value: ls.get('cPage', 1), style: { width: '80px' } });
  const mirror = h('input', { type: 'checkbox', checked: true });
  const linkNote = h('div', { class: 'hint preset-note' }, 'Presets keep the actions and Companion links they were saved with.');
  const linkBox = h('div', { class: 'tpl-link' },
    h('label', { class: 'inline-check' }, linkOn, 'Link the buttons to Companion page', linkPage),
    h('label', { class: 'inline-check' }, mirror, 'Make them look like the Companion buttons (live image + feedbacks)'),
    h('div', { class: 'hint' }, 'Buttons are assigned in reading order to that page’s buttons (row 0 left→right, then row 1…) and take their names. The Button Grid maps row/column exactly. Leave unticked to set actions yourself.'));
  // the widget style for the new page: starts on the dashboard's style for new widgets
  let look = newWidgetSkin(), lookGlass = newWidgetGlass();
  const lookBox = h('div', { class: 'field tpl-look' });
  const renderLook = () => {
    lookBox.innerHTML = '';
    const grid = h('div', { class: 'skin-grid tpl-look-grid' });
    for (const [key, label, desc] of [['keep', 'As designed', 'Keep each widget’s look exactly as the preset or layout has it.'], ...SKINS]) {
      grid.append(h('button', { type: 'button', class: 'skin-card' + (key === look ? ' active' : ''), title: desc, onclick: () => { look = key; renderLook(); } },
        key === 'keep' ? h('div', { class: 'skin-prev skin-prev-keep' }, h('span', { class: 'material-icons' }, 'auto_awesome')) : inspector.skinPreview(key),
        h('b', {}, key === look ? h('span', { class: 'material-icons' }, 'check_circle') : null, label)));
    }
    let kind = null;
    if (look === 'glass') {
      kind = h('div', { class: 'seg tpl-look-glass' }, ...[['regular', 'Regular glass'], ['clear', 'Clear glass']].map(([k, l]) =>
        h('button', { type: 'button', class: k === lookGlass ? 'active' : '', onclick: () => { lookGlass = k; renderLook(); } }, l)));
    }
    lookBox.append(h('span', {}, 'Widget style'), grid, ...(kind ? [kind] : []),
      h('div', { class: 'hint' }, look === 'keep'
        ? 'Every widget keeps the look the preset or layout gives it.'
        : `Widgets come in ${SKINS.find((x) => x[0] === look)[1]}${look === 'glass' ? ` (${lookGlass === 'clear' ? 'Clear' : 'Regular'})` : ''}; any already in that style keep their own colours. This starts on your “Style for new widgets” choice.`));
  };
  renderLook();
  const isPreset = () => chosen.startsWith('preset:');
  const pick = (id, label) => {
    chosen = id;
    cards.querySelectorAll('.tpl-card').forEach((c) => c.classList.toggle('active', c.dataset.id === id));
    if (name.dataset.auto !== 'no') name.value = id === 'blank' ? defaultName() : label;
    linkBox.classList.toggle('off', isPreset());
    linkBox.querySelectorAll('input').forEach((i) => (i.disabled = isPreset()));
    linkNote.style.display = isPreset() ? '' : 'none';
    lookBox.style.display = id === 'blank' ? 'none' : ''; // a blank page has no widgets to style yet
  };
  const c = S.dashboard.canvas;

  const renderCards = () => {
    cards.innerHTML = '';
    const presets = S.dashboard.presets || [];
    if (presets.length) {
      const grid = h('div', { class: 'tpl-grid' });
      for (const p of presets) {
        const id = 'preset:' + p.id;
        const n = (p.widgets || []).length;
        const iconBtn = (icon, title, fn) => h('span', { class: 'tpl-act', role: 'button', title, onclick: (e) => { e.stopPropagation(); fn(); } }, h('span', { class: 'material-icons' }, icon));
        grid.append(h('button', { class: 'tpl-card preset' + (id === chosen ? ' active' : ''), 'data-id': id, onclick: () => pick(id, p.name) },
          h('div', { class: 'tpl-thumb', html: widgetsPreview(p.widgets || [], p.canvas?.width || c.width, p.canvas?.height || c.height, p.background || c.background) }),
          h('div', { class: 'tpl-acts' },
            iconBtn('edit', 'Rename', async () => {
              const nn = await promptDialog('Rename preset', p.name);
              if (nn && nn.trim()) { mutate((d) => { const x = d.presets.find((q) => q.id === p.id); if (x) x.name = nn.trim(); }); renderCards(); }
            }),
            iconBtn('delete', 'Delete preset', async () => {
              if (!(await confirmDialog(`Delete the preset “${p.name}”? Pages already made from it aren’t affected.`, 'Delete', true))) return;
              mutate((d) => { d.presets = d.presets.filter((x) => x.id !== p.id); });
              if (chosen === id) pick('blank', '');
              renderCards();
            })),
          h('div', { class: 'tpl-name' }, h('span', { class: 'material-icons' }, 'bookmark'), h('span', { class: 'tpl-title' }, p.name)),
          h('div', { class: 'tpl-desc' }, p.desc || `${n} widget${n === 1 ? '' : 's'}` + (p.created ? ' · saved ' + new Date(p.created).toLocaleDateString() : ''))));
      }
      cards.append(h('div', { class: 'tpl-section-title' }, 'Your presets'), grid);
    }
    const grid = h('div', { class: 'tpl-grid' });
    for (const t of TEMPLATES) {
      grid.append(h('button', { class: 'tpl-card' + (t.id === chosen ? ' active' : ''), 'data-id': t.id, onclick: () => pick(t.id, t.name) },
        h('div', { class: 'tpl-thumb', html: templatePreview(t.id) }),
        h('div', { class: 'tpl-name' }, h('span', { class: 'material-icons' }, t.icon), t.name),
        h('div', { class: 'tpl-desc' }, t.desc)));
    }
    cards.append(h('div', { class: 'tpl-section-title' }, presets.length ? 'Built-in layouts' : 'Layouts'), grid);
    if (!presets.length) cards.append(h('div', { class: 'hint' }, h('span', { class: 'material-icons', style: { fontSize: '15px', verticalAlign: '-3px' } }, 'bookmark_add'),
      ' Tip: to reuse a page you’ve made, click an empty spot on its canvas and choose “Save as preset…” (or right-click its page tab). It’ll show up here.'));
  };
  renderCards();
  pick('blank', '');
  name.addEventListener('input', () => (name.dataset.auto = 'no'));
  modal({
    title: opts.parent ? 'Add a subpage' : 'Add a page',
    wide: true,
    body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', {}, 'Page name'), name), h('label', { class: 'field' }, h('span', {}, 'Put it…'), where)),
      h('div', { class: 'field' }, h('span', {}, 'Start from'), cards),
      lookBox,
      linkBox, linkNote),
    buttons: [
      { label: 'Cancel' },
      { label: 'Create page', cls: 'primary', onClick: () => {
        const nm = name.value.trim() || 'Page';
        const parent = where.value || null;
        const style = { look, glass: lookGlass };
        if (isPreset()) createFromPreset(chosen.slice(7), nm, parent, style);
        else createPage(chosen, nm, linkOn.checked ? { page: parseInt(linkPage.value, 10) || 1, mirror: mirror.checked } : null, parent, style);
      } },
    ],
  });
}

/** Add a new page: subpages go right after their group's last page. */
export function insertPage(p, parent) {
  if (parent && S.dashboard.pages.some((x) => x.id === parent)) p.parent = parent;
  mutate((d) => {
    if (!p.parent) return d.pages.push(p);
    let at = d.pages.findIndex((x) => x.id === p.parent);
    while (at + 1 < d.pages.length && d.pages[at + 1].parent === p.parent) at++;
    d.pages.splice(at + 1, 0, p);
  });
}

/** Put a new page's widgets in the chosen style ('keep' leaves them as designed). */
function styleWidgets(widgets, style) {
  if (style && style.look !== 'keep') for (const w of widgets) dressWidget(w, style.look, style.glass);
  return widgets;
}

const PAGE_BG_KEYS = ['background', 'bgMode', 'bg2', 'bg3', 'bgSpeed', 'bgAngle'];
function createFromPreset(presetId, name, parent = null, style = null) {
  const preset = (S.dashboard.presets || []).find((p) => p.id === presetId);
  if (!preset) return toast('That preset no longer exists');
  const p = { id: uid('p'), name, widgets: styleWidgets(buildPreset(preset, S.dashboard.canvas, nextVarName), style) };
  for (const k of PAGE_BG_KEYS) if (preset[k] !== undefined) p[k] = preset[k];
  insertPage(p, parent);
  setPage(p.id);
  toast(`Added “${name}” from your preset`);
}

async function createPage(tpl, name, link, parent = null, style = null) {
  const c = S.dashboard.canvas;
  const ctx = { W: c.width, H: c.height, rows: ls.get('cRows', 4), cols: ls.get('cCols', 8), ndiSource: '', link: null };
  try { // first real NDI source, so camera / video layouts work straight away
    const n = await api('/api/ndi/status');
    ctx.ndiSource = n.sources.find((s) => !s.test)?.id || '';
  } catch {}
  if (link) {
    ctx.link = { page: link.page, mirror: link.mirror, texts: new Map() };
    try {
      const b = await api(`/api/companion/buttons?page=${link.page}&rows=${ctx.rows}&cols=${ctx.cols}`);
      for (const cell of b.cells) if (cell.text) ctx.link.texts.set(`${cell.row}/${cell.col}`, cell.text);
    } catch { toast('Couldn’t read Companion — buttons are linked but keep the template names'); }
  }
  const p = { id: uid('p'), name, widgets: styleWidgets(buildTemplate(tpl, ctx), style) };
  const t = TEMPLATES.find((x) => x.id === tpl);
  if (t?.page) Object.assign(p, JSON.parse(JSON.stringify(t.page))); // e.g. the Home screen's moving background
  insertPage(p, parent);
  setPage(p.id);
  if (tpl !== 'blank') toast(`Added “${name}” — tap any widget to customise it`);
}
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
    e.preventDefault();
    setMode(S.mode === 'edit' ? 'operate' : 'edit');
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && S.mode === 'edit' && S.dashboard) { e.preventDefault(); openPalette(paletteItems); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); }
  if ((e.metaKey || e.ctrlKey) && e.key === ',' && S.mode === 'edit') { e.preventDefault(); openSettings(); }
});

// ---------------------------------------------------------------- operate menu
$('#op-menu-btn').onclick = () => {
  const pages = $('#op-pages');
  pages.innerHTML = '';
  // each top-level page is a card; a parent's subpages slide down in a tray under that row
  const cur = currentPage();
  const go = (id) => { setPage(id); $('#op-menu').classList.add('hidden'); };
  let tray = null;
  const closeTray = () => {
    if (!tray) return;
    const t = tray;
    tray = null;
    t.card.classList.remove('open');
    t.el.classList.remove('show');
    setTimeout(() => t.el.remove(), 260);
  };
  const openTray = (card, kids) => {
    const same = tray?.card === card;
    closeTray();
    if (same) return;
    const box = h('div', { class: 'op-tray-box' }, h('span', { class: 'op-tray-caret' }),
      ...kids.map((k, i) => { const b = h('button', { class: 'op-sub' + (k === cur ? ' active' : ''), onclick: () => go(k.id) }, k.name); b.style.setProperty('--i', i); return b; }));
    const el = h('div', { class: 'op-tray' }, h('div', { class: 'op-tray-inner' }, box));
    // the tray goes after the last card on the same row, so nothing else moves sideways
    let last = card;
    for (const c of pages.querySelectorAll('.op-page')) if (c.offsetTop === card.offsetTop) last = c;
    last.after(el);
    box.querySelector('.op-tray-caret').style.left = card.offsetLeft - el.offsetLeft + card.offsetWidth / 2 - 7 + 'px';
    card.classList.add('open');
    tray = { card, el };
    el.offsetHeight; // start the animation from the closed state
    el.classList.add('show');
  };
  for (const p of topPages()) {
    const kids = subpagesOf(p);
    const inGroup = pageRoot(cur) === p;
    const card = h('div', { class: 'op-page' + (p === cur ? ' active' : inGroup ? ' in-group' : '') + (kids.length ? ' has-subs' : '') });
    card.append(h('button', { class: 'op-page-main', onclick: () => go(p.id) },
      h('span', { class: 'op-page-name' }, p.name),
      inGroup && cur !== p ? h('span', { class: 'op-page-sub' }, '↳ ' + cur.name) : null));
    if (kids.length) card.append(h('button', { class: 'op-sub-toggle', title: `Show its ${kids.length} subpage${kids.length === 1 ? '' : 's'}`, onclick: () => openTray(card, kids) },
      h('span', {}, String(kids.length)), h('span', { class: 'material-icons' }, 'expand_more')));
    pages.append(card);
    card._kids = kids;
  }
  // the group you're in starts open
  const mine = [...pages.querySelectorAll('.op-page.in-group, .op-page.active.has-subs')][0];
  if (mine) setTimeout(() => openTray(mine, mine._kids), 60);
  const ip = S.settings.lanAddresses?.[0];
  $('#op-url').textContent = ip ? `Open on any device: http://${ip}:${S.settings.port}` : '';
  renderTabPosButtons();
  renderHomeOptions();
  applyOpMenu();
  renderLockOptions();
  $('#op-menu').classList.remove('hidden');
};
$('#op-menu').addEventListener('pointerdown', (e) => { if (e.target.id === 'op-menu') $('#op-menu').classList.add('hidden'); });
$('#op-reload').onclick = () => location.reload();
// ☰ → Screen lock: lock this screen, set / change the PIN
function renderLockOptions() {
  const has = (S.locks.pinLength || 0) > 0;
  $('#op-lock-pin-label').textContent = has ? 'Change lock PIN' : 'Set lock PIN';
  $('#op-lock-hint').textContent = has
    ? `A locked screen asks for the ${S.locks.pinLength}-digit PIN before anyone can use it.`
    : 'Set a PIN first: a locked screen asks for it before anyone can use it.';
}
$('#op-lock').onclick = async () => {
  $('#op-menu').classList.add('hidden');
  await lockScreens(device.id, true);
};
$('#op-lock-pin').onclick = async () => { await lockPinDialog(); renderLockOptions(); };
$('#op-close').onclick = () => $('#op-menu').classList.add('hidden');
$('#op-edit').onclick = () => setMode('edit');
// On an iPad or iPhone in Safari, a page can't really go full screen: the button shows how to add the
// dashboard to the Home Screen instead (which opens it full screen)
const iosBrowser = isIOS() && !isHomeScreenApp();
if (iosBrowser) $('#op-fullscreen').replaceChildren(h('span', { class: 'material-icons' }, 'add_to_home_screen'), 'Home Screen');
$('#op-fullscreen').onclick = () => {
  if (iosBrowser) { $('#op-menu').classList.add('hidden'); showAddToHomeScreen(); return; }
  const d = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else if (d.requestFullscreen) d.requestFullscreen().catch(() => fsHint());
  else if (d.webkitRequestFullscreen) d.webkitRequestFullscreen();
  else fsHint();
  $('#op-menu').classList.add('hidden');
};
function fsHint() { showAddToHomeScreen(); }
// Offer the Home Screen steps once on an iPad or iPhone (Operate mode, in Safari)
maybeOfferAddToHomeScreen();
bus.on('mode', () => { if (S.mode === 'operate') maybeOfferAddToHomeScreen(); });

// ---------------------------------------------------------------- Settings (settings.js)
bus.on('canvas-dialog', (pre) => openSettings('canvas', { pre })); // Screens panel → "use this screen's size"
bus.on('settings', (topic) => { if (S.mode === 'edit') openSettings(topic); }); // links in the Properties panel and elsewhere

// ---------------------------------------------------------------- iPad niceties
let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null)); } } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { requestWakeLock(); connectIfStale(); }
});
document.addEventListener('pointerdown', () => S.mode === 'operate' && requestWakeLock(), { passive: true });
// block pinch-zoom, double-tap zoom and rubber-band scrolling outside scrollable panels
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => { if (S.mode === 'operate') e.preventDefault(); });
document.addEventListener('touchmove', (e) => {
  if (!e.target.closest('.side-panel, .cmdk-list, .modal-body, .op-menu-card, .pop-list, #page-tabs, .cl-items, textarea.notes, .status-items, .ctx-menu')) e.preventDefault();
}, { passive: false });
document.addEventListener('contextmenu', (e) => { if (S.mode === 'operate' || e.target.closest('#canvas')) e.preventDefault(); });

let lastHello = Date.now();
function connectIfStale() {
  if (!S.serverConnected || Date.now() - lastHello > 30000) connectEvents();
  lastHello = Date.now();
}

new ResizeObserver(() => layout()).observe(stage);
window.addEventListener('orientationchange', () => setTimeout(layout, 250));

// ---------------------------------------------------------------- boot
async function boot() {
  try { S.settings = await api('/api/settings'); } catch { S.settings = {}; }
  const params = new URLSearchParams(location.search);
  const want = params.get('mode') || ls.get('mode', null) || (S.settings.isLocal ? 'edit' : 'operate');
  S.mode = want === 'edit' && S.settings.hasPin && !S.settings.isLocal && !S.editPin ? 'operate' : want;
  if (params.get('page')) S.pageId = params.get('page');
  initEditor(canvas, stage, () => scale);
  initMenus({ renderSide, addPageDialog, openSettings });
  inspector.initInspector($('#side-inspector'));
  bus.on('dashboard', () => {
    if (params.get('page')) {
      const p = S.dashboard.pages.find((x) => x.id === params.get('page') || x.name.toLowerCase() === params.get('page').toLowerCase());
      if (p && S.pageId !== p.id) { S.pageId = p.id; renderAll(); }
    }
  });
  initUpdates();
  connectEvents();
  renderStatus();
  // ?settings=updates (the menu bar app's "Check for Updates…"): open Settings at that topic
  if (params.get('settings') && S.mode === 'edit') setTimeout(() => openSettings(params.get('settings')), 300);
}
boot();
