// Inactivity screen: in Operate mode, when nobody has touched a screen for a while (Settings →
// Inactivity screen), it dims and shows a calm view (clock, date, logo, title…) with "Tap anywhere to
// wake". The tap that wakes it is swallowed, so it never presses anything underneath; a locked screen
// wakes to its lock screen. It wears the dashboard's Menus & pop-ups style. The settings live in the
// dashboard (d.idle), so every screen follows them; each screen can turn it off for itself or dim
// straight away from its ☰ menu.
import { S, bus, ls, mutate, serverNow, isLocked, currentPage, toast, opMenu } from './state.js';
import { h, fileToDataURL } from './ui.js';
import { SKINS, menuSkin, menuGlass, menuSkinClasses } from './skins.js';
import { pagePreview } from './screens.js';
import { lockOverlay } from './lock.js';
import { morphToLock, morphToIdle } from './lockmorph.js';

export const IDLE_TIMES = [
  [15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [180, '3 minutes'], [300, '5 minutes'],
  [600, '10 minutes'], [900, '15 minutes'], [1200, '20 minutes'], [1800, '30 minutes'], [2700, '45 minutes'], [3600, '1 hour'], [7200, '2 hours'],
];
const localUses24h = (() => {
  try { return /^h2[34]$/.test(new Intl.DateTimeFormat([], { hour: 'numeric' }).resolvedOptions().hourCycle || ''); } catch { return false; }
})();
/** How the clock, logo and title move about (CSS: .motion-<key>). speed: how fast its picker tile plays it. */
export const IDLE_MOTIONS = [
  ['none', 'Still', 'Stays in the middle.', 0],
  ['drift', 'Drift', 'Wanders slowly around the middle.', 0.1],
  ['float', 'Float', 'Bobs and sways gently, as if on water.', 0.35],
  ['breathe', 'Breathe', 'Slowly swells and glows, then settles.', 0.3],
  ['orbit', 'Orbit', 'Circles slowly around the middle.', 0.15],
  ['bounce', 'Bounce', 'Glides from edge to edge and bounces off the sides.', 0.14],
  ['hop', 'Hop', 'Fades out and back in somewhere new every 20 seconds.', 0.1],
];
export const IDLE_DEFAULTS = {
  on: false, after: 300, // dim after this many seconds without a touch
  bg: 'dim', dark: 0.82, motion: 'drift', // dim / blur / black; how dark; how it moves (IDLE_MOTIONS)
  clock: true, clockSize: 'm', hour24: localUses24h, date: true,
  logo: '', logoSize: 22, title: '', status: false,
  hint: 'Tap anywhere to wake', hintBox: true, wakeForMessages: true,
};
/** The dashboard's inactivity settings with the defaults filled in. */
export function idleCfg(raw = S.dashboard?.idle) {
  const c = { ...IDLE_DEFAULTS, ...(raw || {}) };
  if (raw && !raw.motion && 'drift' in raw) c.motion = raw.drift ? 'drift' : 'none'; // saved before there was a choice
  if (!IDLE_MOTIONS.some(([k]) => k === c.motion)) c.motion = IDLE_DEFAULTS.motion;
  delete c.drift;
  return c;
}
export function timeLabel(sec) {
  const t = IDLE_TIMES.find(([s]) => s === +sec);
  if (t) return t[1];
  return sec < 60 ? `${sec} seconds` : sec % 3600 === 0 ? `${sec / 3600} hours` : `${Math.round(sec / 60)} minutes`;
}
const shortTime = (sec) => timeLabel(sec).replace(/ seconds?/, ' s').replace(/ minutes?/, ' min').replace(/ hours?/, ' h');

// ---------------------------------------------------------------- the view
function clockText(c, d) {
  // the hours and minutes only (no AM / PM), like the iPad's own lock screen
  const f = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', hour12: !c.hour24 });
  return f.formatToParts(d).filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
}

/**
 * The inactivity screen for settings c. mini: a miniature for the settings preview (fills its box).
 * Returns { el, tick, setLocked, setStatus }.
 */
export function idleView(c, { mini = false, preview = false } = {}) {
  const clock = c.clock ? h('div', { class: 'id-clock' }) : null;
  const date = c.date ? h('div', { class: 'id-date' }) : null;
  const statusText = h('span', {});
  const status = c.status ? h('div', { class: 'id-status' }, h('span', { class: 'id-dot' }), statusText) : null;
  const content = h('div', { class: 'id-content' },
    c.logo ? h('img', { class: 'id-logo', src: c.logo, alt: '', draggable: false, style: `--logo:${+c.logoSize || 22}` }) : null,
    clock, date,
    c.title ? h('div', { class: 'id-title' }, c.title) : null,
    status);
  const hint = h('div', { class: 'id-hint' },
    h('span', { class: 'id-tap' }, h('span', { class: 'material-icons' }, 'touch_app')),
    h('span', { class: 'id-hint-text' }, (c.hint || '').trim() || IDLE_DEFAULTS.hint),
    h('span', { class: 'id-locked' }, h('span', { class: 'material-icons' }, 'lock'), 'Locked'));
  const el = h('div', {
    class: `idle-screen bg-${['dim', 'blur', 'black'].includes(c.bg) ? c.bg : 'dim'} clock-${c.clockSize || 'm'} motion-${c.motion}` + (c.hintBox === false ? ' hint-plain' : '') + (mini ? ' mini' : ''),
    style: `--id-dark:${Math.max(0.2, Math.min(0.97, +c.dark || IDLE_DEFAULTS.dark))}`,
    role: mini ? null : 'dialog', 'aria-modal': mini ? null : 'true', 'aria-label': preview ? 'Inactivity screen preview — tap to close' : 'Screen inactive — tap to wake',
  },
  h('div', { class: 'id-veil' }),
  h('div', { class: 'id-stage' }, h('div', { class: 'id-dx' }, h('div', { class: 'id-dy' }, content))),
  hint,
  preview ? h('div', { class: 'id-preview-tag' }, 'Preview: tap anywhere to close') : null);
  const tick = () => {
    const d = new Date(serverNow());
    if (clock) { const t = clockText(c, d); if (clock.textContent !== t) clock.textContent = t; }
    if (date) { const t = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }); if (date.textContent !== t) date.textContent = t; }
  };
  const setStatus = () => {
    if (!status) return;
    const ok = S.serverConnected && S.status.ok;
    status.classList.toggle('ok', ok);
    statusText.textContent = !S.serverConnected ? 'Reconnecting to the dashboard computer…' : ok ? 'Companion connected' : 'Companion not connected';
  };
  const setLocked = (on) => el.classList.toggle('locked', !!on);
  tick();
  setStatus();
  return { el, tick, setLocked, setStatus };
}

// ---------------------------------------------------------------- going idle and waking
let cur = null; // the inactivity screen showing now: { view, host, preview, key, timer, leaving }
let last = performance.now(); // last touch, key or mouse movement
let mouseAt = null;
S.idle = false;

/** On for this screen: switched on for the dashboard and not turned off in this screen's ☰ menu. */
const onHere = (c) => !!c.on && !(opMenu('idleToggle') && ls.get('idleOff', false)); // (its own switch only while the ☰ menu offers it)
const wanted = (c) => !!S.dashboard && S.mode === 'operate' && onHere(c);

const activity = () => { last = performance.now(); };
for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(t, activity, { capture: true, passive: true });
window.addEventListener('pointermove', (e) => {
  if (!cur || cur.leaving) { activity(); return; }
  // moving the mouse wakes a computer's screen (a finger has to tap); a tiny nudge doesn't count
  if (e.pointerType !== 'mouse' || cur.preview) return;
  if (!mouseAt) { mouseAt = [e.clientX, e.clientY]; return; }
  if (Math.hypot(e.clientX - mouseAt[0], e.clientY - mouseAt[1]) > 14) wakeIdle();
}, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') activity(); }); // just woken up: start counting again
// a key wakes it (and does nothing else — the lock screen doesn't get it as a PIN digit either)
window.addEventListener('keydown', (e) => {
  if (!cur || cur.leaving) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  wakeIdle();
}, true);

setInterval(() => {
  if (cur || document.visibilityState !== 'visible') return;
  const c = idleCfg();
  if (wanted(c) && performance.now() - last >= Math.max(5, +c.after || 300) * 1000) showIdle(c);
}, 1000);

function showIdle(c, { preview = false, instant = false } = {}) {
  if (cur) return;
  const view = idleView(c, { preview });
  let host = view.el;
  if (preview) host = h('div', { class: ['id-holder', ...menuSkinClasses()].join(' ') }, view.el); // Edit mode: wear the menus' style here
  if (instant) view.el.classList.add('instant');
  view.setLocked(!preview && isLocked());
  // the waking tap stops here: nothing under the screen sees it
  view.el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); wakeIdle({ pointer: true }); });
  view.el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
  view.el.addEventListener('contextmenu', (e) => e.preventDefault());
  if (!preview) document.getElementById('op-menu')?.classList.add('hidden');
  document.activeElement?.blur?.();
  // locked too: the lock screen morphs into this one (lockmorph.js) instead of being faded over
  const lockEl = !preview && !instant && !reducedMotion() ? lockOverlay() : null;
  document.body.append(host);
  cur = { view, host, preview, key: JSON.stringify(c), timer: setInterval(view.tick, 1000), leaving: false, morph: null };
  S.idle = true;
  mouseAt = null;
  if (lockEl) {
    const me = cur;
    me.morph = morphToIdle(view.el, lockEl, () => { me.morph = null; });
    return;
  }
  void view.el.offsetWidth; // start the fade from the hidden state
  view.el.classList.add('show');
  if (!preview) document.body.classList.add('is-idle'); // (a lock screen underneath hides its clock and keypad meanwhile)
}
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Wake the screen (a tap, a key, the mouse, or a message from Companion). */
export function wakeIdle({ pointer = false } = {}) {
  if (!cur || cur.leaving) return;
  const c = cur;
  c.leaving = true;
  cur = null;
  S.idle = false;
  if (c.morph) { c.morph.cancel(); c.morph = null; } // woken while it was still dimming: the lock screen is simply back
  else if (!c.preview && !reducedMotion() && lockOverlay()) morphToLock(c.view.el, lockOverlay()); // locked: morph into the lock screen
  document.body.classList.remove('is-idle');
  activity();
  clearInterval(c.timer);
  c.view.el.classList.add('waking');
  const remove = () => c.host.remove();
  if (!pointer) { setTimeout(remove, 600); return; }
  // it fades straight away but keeps catching touches until the finger lifts, and a moment after
  // (an iPad sends its "click" after the finger lifts): the waking tap never reaches a button underneath
  let done = false;
  const up = () => {
    if (done) return;
    done = true;
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    setTimeout(remove, 450);
  };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  setTimeout(up, 4000);
}

function hideNow() {
  if (!cur) return;
  cur.morph?.cancel();
  clearInterval(cur.timer);
  cur.host.remove();
  cur = null;
  S.idle = false;
  document.body.classList.remove('is-idle');
  activity();
}

/** Keep the inactivity screen in step with the mode, the settings and the lock (called on every render). */
export function syncIdle() {
  if (!cur || cur.preview || cur.leaving) return;
  const c = idleCfg();
  if (!wanted(c)) { hideNow(); return; }
  if (JSON.stringify(c) !== cur.key) { hideNow(); showIdle(c, { instant: true }); return; } // changed on another screen: redraw in place
  cur.view.setLocked(isLocked());
}
bus.on('locks', () => { if (cur && !cur.preview) cur.view.setLocked(isLocked()); });
bus.on('status', () => cur?.view.setStatus());

/** A message from Companion or Automation is showing: wake up for it (if the settings say so). */
export function idleMessage(force = false) {
  if (cur && !cur.preview && (force || idleCfg().wakeForMessages)) wakeIdle();
}
/** ☰ → Dim now. */
export function dimNow() {
  if (!S.dashboard || S.mode !== 'operate') return;
  showIdle(idleCfg());
}
/** Show the inactivity screen with settings c (from the settings dialog) without waiting; a tap closes it. */
export function previewIdle(c) { showIdle(c, { preview: true }); }

// ---------------------------------------------------------------- ☰ menu → This screen
const $ = (s) => document.querySelector(s);
export function renderIdleMenu() {
  const c = idleCfg();
  const row = $('#op-idle-row');
  if (!row) return;
  row.classList.toggle('hidden', !c.on || !opMenu('idleToggle'));
  $('#op-idle-on').checked = !ls.get('idleOff', false);
  $('#op-idle-label').textContent = `Dim after ${shortTime(c.after)} without a touch`;
}
$('#op-idle-on')?.addEventListener('change', (e) => { ls.set('idleOff', !e.target.checked); activity(); renderIdleMenu(); });
$('#op-idle-now')?.addEventListener('click', () => { $('#op-menu').classList.add('hidden'); dimNow(); });

// ---------------------------------------------------------------- Settings → Inactivity screen
/** The settings as they're stored in the dashboard. */
function cleanCfg(d) {
  const out = {};
  for (const k of Object.keys(IDLE_DEFAULTS)) out[k] = d[k];
  out.title = (out.title || '').trim();
  out.hint = (out.hint || '').trim() || IDLE_DEFAULTS.hint;
  if (!out.logo) delete out.logo;
  return out;
}

/**
 * Settings → Inactivity screen: when screens dim and what they show, with a live preview. Every change
 * is saved straight away, and every screen follows it. width: the preview's width. Returns { el, destroy }.
 */
export function inactivityPanel({ width = 340 } = {}) {
  const d = idleCfg();
  let saved = JSON.stringify(cleanCfg(d));
  const persist = () => {
    const out = cleanCfg(d), j = JSON.stringify(out);
    if (j === saved) return;
    saved = j;
    mutate((dash) => { dash.idle = out; }, { coalesce: 'idle-settings', render: false, source: 'settings' });
  };
  // controls
  const sw = (key, label, after = () => {}) => {
    const input = h('input', { type: 'checkbox', checked: !!d[key] });
    input.addEventListener('change', () => { d[key] = input.checked; after(); refresh(); });
    return h('label', { class: 'inline-check' }, input, label);
  };
  const seg = (key, options, after = () => {}) => {
    const box = h('div', { class: 'seg' });
    for (const [v, l] of options) {
      box.append(h('button', { type: 'button', class: d[key] === v ? 'active' : '', onclick: (e) => {
        d[key] = v;
        [...box.children].forEach((b) => b.classList.toggle('active', b === e.currentTarget));
        after();
        refresh();
      } }, l));
    }
    return box;
  };
  const range = (key, min, max, step, fmt) => {
    const val = h('span', { class: 'slider-val' }, fmt(d[key]));
    const r = h('input', { type: 'range', min, max, step, value: d[key] });
    r.addEventListener('input', () => { d[key] = parseFloat(r.value); val.textContent = fmt(d[key]); refresh(); });
    return h('div', { class: 'row' }, r, val);
  };
  const textIn = (key, placeholder, maxlength = 80) => {
    const i = h('input', { value: d[key] || '', placeholder, maxlength });
    i.addEventListener('input', () => { d[key] = i.value; refresh(); });
    return i;
  };

  // the switch and the time
  const onSwitch = h('input', { type: 'checkbox', checked: !!d.on });
  const after = h('select', {}, ...IDLE_TIMES.map(([s, l]) => h('option', { value: s }, l)));
  if (!IDLE_TIMES.some(([s]) => s === d.after)) after.prepend(h('option', { value: d.after }, timeLabel(d.after)));
  after.value = d.after;
  after.addEventListener('change', () => { d.after = +after.value; refresh(); });
  const head = h('div', { class: 'idd-head' },
    h('label', { class: 'idd-on' }, h('span', { class: 'switch' }, onSwitch, h('span', { class: 'switch-ui' })), h('span', {}, 'Dim screens nobody is using')),
    h('label', { class: 'idd-after' }, h('span', {}, 'after'), after, h('span', {}, 'without a touch')));
  onSwitch.addEventListener('change', () => {
    d.on = onSwitch.checked;
    refresh();
    toast(d.on ? `Inactivity screen on: screens dim after ${timeLabel(d.after)} without a touch` : 'Inactivity screen off');
  });

  // the logo
  const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  const logoBtns = h('div', { class: 'row idd-logo-btns' });
  const logoSize = h('div', { class: 'field' }, h('span', {}, 'Logo size'), range('logoSize', 8, 60, 1, (v) => `${Math.round(v)}%`));
  const drawLogoBtns = () => {
    logoBtns.replaceChildren(...[
      d.logo ? h('img', { class: 'idd-logo-thumb', src: d.logo, alt: '' }) : null,
      h('button', { type: 'button', class: 'ib', onclick: () => file.click() }, h('span', { class: 'material-icons' }, 'image'), d.logo ? 'Replace logo…' : 'Add a logo…'),
      d.logo ? h('button', { type: 'button', class: 'danger', onclick: () => { d.logo = ''; drawLogoBtns(); refresh(); } }, 'Remove') : null,
      file].filter(Boolean));
    logoSize.classList.toggle('hidden', !d.logo);
  };
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { d.logo = await fileToDataURL(file.files[0], 800); drawLogoBtns(); refresh(); } catch { toast('Could not read that image', 'error'); }
    file.value = '';
  });
  drawLogoBtns();

  const darkness = h('div', { class: 'field' }, h('span', {}, 'How dark'), range('dark', 0.3, 0.95, 0.05, (v) => `${Math.round(v * 100)}%`));
  const clockOpts = h('div', { class: 'row idd-clock-opts' },
    seg('hour24', [[false, '12-hour'], [true, '24-hour']]),
    seg('clockSize', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]));

  // the animation picker: a tile per choice, each playing its movement (sped up)
  const motionNote = h('div', { class: 'hint' });
  const motions = h('div', { class: 'mot-grid', role: 'radiogroup', 'aria-label': 'Animation' });
  const pickMotion = (key) => {
    d.motion = key;
    for (const t of motions.children) { t.classList.toggle('on', t.dataset.key === key); t.setAttribute('aria-checked', t.dataset.key === key); }
    motionNote.textContent = (IDLE_MOTIONS.find(([k]) => k === key) || IDLE_MOTIONS[1])[2];
    refresh();
  };
  for (const [key, label, , speed] of IDLE_MOTIONS) {
    const tile = h('div', { class: `mot-tile motion-${key}`, style: `--id-speed:${speed || 1}`, 'aria-hidden': 'true' },
      h('div', { class: 'id-stage' }, h('div', { class: 'id-dx' }, h('div', { class: 'id-dy' }, h('div', { class: 'mot-blob' }, h('span', {}), h('span', {}))))),
      h('span', { class: 'mot-pill' }));
    motions.append(h('div', { class: 'mot-card', role: 'radio', tabindex: 0, 'data-key': key, title: (IDLE_MOTIONS.find(([k]) => k === key) || [])[2],
      onclick: () => pickMotion(key), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickMotion(key); } } },
      tile, h('span', { class: 'mot-label' }, label)));
  }

  const sec = (title, ...kids) => h('div', { class: 'idd-sec' }, h('div', { class: 'idd-sub' }, title), ...kids);
  const opts = h('div', { class: 'idd-opts' },
    sec('Background',
      seg('bg', [['dim', 'Dimmed page'], ['blur', 'Blurred page'], ['black', 'Black']]),
      darkness),
    sec('Animation', motions, motionNote),
    sec('Show',
      h('div', { class: 'idd-line' }, sw('clock', 'Clock'), clockOpts),
      sw('date', 'Date'),
      h('div', { class: 'field' }, h('span', {}, 'Logo'), logoBtns), logoSize,
      h('label', { class: 'field' }, h('span', {}, 'Title (optional)'), textIn('title', 'e.g. Main Auditorium · Booth')),
      sw('status', 'Companion connection (a green or red light)'),
      h('label', { class: 'field' }, h('span', {}, 'Wake-up message'), textIn('hint', IDLE_DEFAULTS.hint, 60)),
      sw('hintBox', 'Box around the wake-up message')),
    sec('Waking up',
      sw('wakeForMessages', 'Wake up when Companion or Automation shows a message'),
      h('div', { class: 'hint' }, 'The tap that wakes a screen never presses anything underneath it. A locked screen wakes to its lock screen and still asks for the PIN. Each screen can turn dimming off for itself, or dim straight away, from its ☰ menu.')));

  // the live preview: this page, dimmed, with the inactivity screen on top
  const c = S.dashboard.canvas;
  const W = width;
  const { box } = pagePreview(currentPage().id, c.width, c.height, W);
  box.classList.add('idd-screen');
  const holder = h('div', { class: ['id-holder', 'in-prev', ...menuSkinClasses()].join(' ') });
  box.append(holder);
  let view = null, timer = null;
  const skinName = (SKINS.find(([k]) => k === menuSkin()) || SKINS.find((x) => x[0] === 'simple'))[1] + (menuSkin() === 'glass' ? ` (${menuGlass() === 'clear' ? 'Clear' : 'Regular'})` : '');
  const drawView = () => {
    view = idleView(d, { mini: true });
    view.el.classList.add('show', 'instant');
    holder.replaceChildren(view.el);
  };
  const refresh = () => {
    head.classList.toggle('off', !d.on);
    darkness.classList.toggle('hidden', d.bg === 'black');
    clockOpts.classList.toggle('off', !d.clock);
    drawView();
    persist();
  };
  const left = h('div', { class: 'idd-left' }, box,
    h('button', { type: 'button', class: 'ib idd-try', onclick: () => previewIdle({ ...d }) }, h('span', { class: 'material-icons' }, 'fullscreen'), 'Preview full screen'),
    h('div', { class: 'hint keep' }, `It wears your Menus & pop-ups style (${skinName}). `, h('button', { type: 'button', class: 'linkish', onclick: () => bus.emit('settings', 'styles') }, 'Change it in Styles')));
  left.style.width = W + 'px';
  pickMotion(d.motion);
  timer = setInterval(() => view?.tick(), 1000);

  return {
    el: h('div', { class: 'idd' }, head, h('div', { class: 'idd-cols' }, left, opts)),
    destroy: () => clearInterval(timer),
  };
}
