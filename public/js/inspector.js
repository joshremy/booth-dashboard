// The right-hand panel for the selected widget(s), including variable-driven rules.
import { S, bus, mutate, currentPage, findWidget, api, toast, OPS, testRule, varValue, sendAction, setPage, feedbackLoc, actionHasLoc, uid, clone, liveOp, topPages, subpagesOf, pageParent, pageLabel, pagesInOrder, movePage, setPageParent, deletePage } from './state.js';
import { widgetsPreview } from './templates.js';
import { TRANSITIONS, EASINGS, DEFAULT_TRANSITION, usesDirection, liftPage, playTransition } from './transitions.js';
import { h, contextMenu, variablePicker, insertAtCursor, fileToDataURL, confirmDialog, choiceDialog, iconPicker, iconPreview, modal, timeField } from './ui.js';
import { TYPES, DEFAULTS, SHAPES, FONT_NAMES, SHAPE_CSS, WIDGET_ICONS, HOLD_STYLES, previewHold, statusOf, feedbackOn, feedbackBtnLoc, switchState, PAGE_BG_DIRS } from './widgets.js';
import { deleteSelected, duplicateSelected, zOrder, align } from './editor.js';
import { companionBrowser } from './panels.js';
import { SKINS, presetFor, applySkin, skinOf, pageWidgetIds, setGlassVariant, newWidgetSkin, newWidgetGlass, setNewWidgetSkin, menuSkin, menuGlass, setMenuSkin, menuSkinClasses, dressMenus } from './skins.js';
import { slidePill } from './motion.js';
import { layerName } from './layers.js';
import { previewLockScreen } from './lock.js';
import { ptzStatus } from './ndi.js';
import { trackStatusOf } from './track.js';

let root, foot;
export function initInspector(el) {
  root = el;
  foot = document.getElementById('side-foot');
  // every slider in this panel gets a box to type an exact value into — including ones added later
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; root.querySelectorAll('input[type=range]').forEach(valueBoxFor); });
  }).observe(root, { childList: true, subtree: true });
}

// ---------------------------------------------------------------- typeable slider values
// A small number box beside each slider, kept in step both ways: drag the slider and the box
// follows; type a number (Enter or click away) and the slider jumps there and the setting applies.
// Optional data attributes on the slider: data-unit (shown after the box), data-scale (the box
// shows value × scale, e.g. ms shown as seconds), data-zero (a word shown when the value is 0, e.g. "Auto").
const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
function valueBoxFor(r) {
  if (r._box) return;
  const scale = parseFloat(r.dataset.scale) || 1;
  const unit = (r.dataset.unit || '').trim();
  const zero = r.dataset.zero || '';
  const step = parseFloat(r.step) || 1;
  const dec = Math.min(3, Math.max(0, Math.ceil(-Math.log10(step * scale) - 1e-9)));
  // shows the saved setting when the slider knows where it lives (r._get), else the slider's position
  const current = () => (r._get ? r._get() : nativeValue.get.call(r));
  const show = (raw) => { const v = parseFloat(raw); if (!Number.isFinite(v)) return ''; if (zero && v === 0) return ''; return String(+(v * scale).toFixed(Math.max(dec, 3))); };
  const box = h('input', { type: 'number', class: 'val-box', step: +(step * scale).toFixed(dec) || 'any', inputmode: 'decimal', placeholder: zero, title: 'Type a value, then press Enter' });
  const wrap = h('span', { class: 'val-wrap' }, box, unit ? h('span', { class: 'val-unit' }, unit) : null);
  r._box = box;
  const sync = () => { if (document.activeElement !== box) box.value = show(current()); };
  // follow the slider when code moves it too (double-click resets, "Default" buttons…)
  Object.defineProperty(r, 'value', { configurable: true, get() { return nativeValue.get.call(this); }, set(v) { nativeValue.set.call(this, v); sync(); } });
  r.addEventListener('input', sync);
  const commit = () => {
    const txt = box.value.trim();
    let v = txt === '' ? (zero ? 0 : NaN) : parseFloat(txt) / scale;
    if (!Number.isFinite(v)) { box.value = show(current()); return; }
    v = Math.min(parseFloat(r.max), Math.max(parseFloat(r.min), v)); // kept within the slider's range
    // a typed number is used exactly, not rounded to the slider's steps
    const stepAttr = r.getAttribute('step');
    r.setAttribute('step', 'any');
    nativeValue.set.call(r, String(v));
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
    if (stepAttr != null) r.setAttribute('step', stepAttr);
    box.value = show(r._get ? r._get() : v);
  };
  box.addEventListener('change', commit);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); box.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); box.value = show(current()); box.blur(); }
  });
  box.addEventListener('focus', () => box.select());
  // sit where the slider's value used to be shown (that text stays, hidden, for code that still writes to it)
  const old = [...(r.parentElement?.children || [])].find((n) => n.classList.contains('slider-val'));
  if (old) { old.style.display = 'none'; old.after(wrap); } else r.after(wrap);
  sync();
}

// ---------------------------------------------------------------- path helpers
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function setPath(o, p, v) {
  const ks = p.split('.');
  let t = o;
  for (const k of ks.slice(0, -1)) t = t[k] ??= {};
  if (v === undefined) delete t[ks.at(-1)];
  else t[ks.at(-1)] = v;
}

function edit(w, path, value, { rerender = false } = {}) {
  mutate(() => setPath(findWidget(w.id), path, value), { coalesce: w.id + path, source: 'inspector' });
  if (rerender) render();
}

// ---------------------------------------------------------------- field builders
function field(label, ...inputs) {
  // a bare slider gets a row, so its number box sits beside it
  if (inputs.length === 1 && inputs[0]?.type === 'range') inputs[0] = h('div', { class: 'row' }, inputs[0]);
  return h('div', { class: 'field' }, h('span', {}, label), inputs.length > 1 ? h('div', { class: 'row' }, ...inputs) : inputs[0]);
}
function text(w, path, { placeholder = '', area = false, varBtn = true, rerender = false } = {}) {
  const input = h(area ? 'textarea' : 'input', { placeholder, value: getPath(w, path) ?? '' });
  if (area) input.rows = 2;
  input.addEventListener('input', () => edit(w, path, input.value, { rerender }));
  if (!varBtn) return input;
  const btn = h('button', { class: 'var-btn', title: 'Insert a Companion variable', onclick: (e) => { e.preventDefault(); variablePicker(btn, (ref) => insertAtCursor(input, `$(${ref})`)); } }, '$( )');
  return h('div', { class: 'row' }, input, btn);
}
function varField(w, path, placeholder = 'connection:variable') {
  const input = h('input', { placeholder, value: getPath(w, path) ?? '' });
  input.addEventListener('input', () => edit(w, path, input.value.trim().replace(/^\$\((.*)\)$/, '$1')));
  const live = h('span', { class: 'var-val' });
  const upd = () => {
    const v = varValue(input.value.trim());
    live.textContent = input.value.trim() ? (v == null ? 'not found' : `= ${v}`) : '';
    live.classList.toggle('missing', v == null);
  };
  upd();
  input.addEventListener('input', upd);
  liveUpdaters.push(upd);
  const btn = h('button', { class: 'var-btn', title: 'Pick a Companion variable', onclick: (e) => { e.preventDefault(); variablePicker(btn, (ref) => { input.value = ref; input.dispatchEvent(new Event('input')); }); } }, '$( )');
  return h('div', { class: 'field' }, h('div', { class: 'row' }, input, btn), live);
}
function number(w, path, { min, max, step = 1, rerender = false, placeholder = '' } = {}) {
  const input = h('input', { type: 'number', value: getPath(w, path) ?? '', step, placeholder });
  if (min != null) input.min = min;
  if (max != null) input.max = max;
  input.addEventListener('input', () => {
    const v = input.value === '' ? undefined : parseFloat(input.value);
    if (v === undefined || Number.isFinite(v)) edit(w, path, v, { rerender });
  });
  return input;
}
function color(w, path, fallback) {
  const input = h('input', { type: 'color', value: toHex(getPath(w, path) ?? fallback) });
  input.addEventListener('input', () => edit(w, path, input.value));
  return input;
}
function check(w, path, label, { rerender = false, defTrue = false } = {}) {
  const cur = getPath(w, path);
  const input = h('input', { type: 'checkbox', checked: cur === undefined ? defTrue : !!cur });
  input.addEventListener('change', () => edit(w, path, input.checked, { rerender }));
  return h('label', { class: 'inline-check' }, input, label);
}
function select(w, path, options, { rerender = false } = {}) {
  const sel = h('select', {}, ...options.map(([v, l]) => h('option', { value: v }, l)));
  sel.value = getPath(w, path) ?? options[0][0];
  sel.addEventListener('change', () => edit(w, path, sel.value, { rerender }));
  return sel;
}
function seg(w, path, options, { rerender = false } = {}) {
  const cur = getPath(w, path) ?? options[0][0];
  const box = h('div', { class: 'seg' });
  for (const [v, l] of options) {
    box.append(h('button', { class: v === cur ? 'active' : '', onclick: (e) => { e.preventDefault(); edit(w, path, v); [...box.children].forEach((b) => b.classList.remove('active')); e.currentTarget.classList.add('active'); if (rerender) render(); } }, l));
  }
  return box;
}
function range(w, path, min, max, step) {
  const input = h('input', { type: 'range', min, max, step, value: getPath(w, path) ?? max });
  input._get = () => getPath(findWidget(w.id) || w, path) ?? max;
  input.addEventListener('input', () => edit(w, path, parseFloat(input.value)));
  return input;
}
function toHex(c) {
  if (!c || typeof c !== 'string') return '#000000';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + [...c.slice(1)].map((x) => x + x).join('');
  if (/^#[0-9a-f]{8}$/i.test(c)) return c.slice(0, 7); // see-through colors (e.g. Liquid Glass): show the color itself
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(c);
  if (m) return '#' + m.slice(1, 4).map((x) => (+x).toString(16).padStart(2, '0')).join('');
  return '#000000';
}
/** A collapsible section with a clear heading; opening and closing slide smoothly. */
// Each section's icon, by its key or title. A new section needs one here (or pass { icon }).
const SECTION_ICONS = {
  'When tapped': 'touch_app', Safety: 'verified_user', 'When switched on': 'toggle_on', 'When switched off': 'toggle_off',
  'Show the real state': 'sync', 'Names and direction': 'label', Fader: 'tune', 'When moved': 'tune', Scale: 'straighten',
  'Follow the real level': 'sync', Touch: 'pan_tool_alt', 'Step buttons': 'unfold_more', Level: 'bar_chart', Meter: 'bar_chart',
  'strip mute': 'power_settings_new', 'strip solo': 'headphones', 'What it moves': 'control_camera', 'Speed and feel': 'speed',
  Camera: 'videocam', Framing: 'crop_free', Movement: 'directions_walk', 'On the widget': 'widgets', 'ndi video': 'videocam',
  'What it watches': 'visibility', Arrangement: 'view_module', 'checklist items': 'checklist', 'Starting over': 'restart_alt',
  Notes: 'sticky_note_2', Webpage: 'public', Text: 'text_fields', Icon: 'emoji_symbols', Image: 'image', 'Background picture': 'image',
  'Colors and shape': 'palette', Colors: 'palette', 'own style': 'style', 'Name and color': 'label', 'strip button looks': 'smart_button',
  'Match a Companion button': 'grid_view', 'Change with a variable': 'data_object',
  'Name and place': 'label', 'page background': 'wallpaper', 'Page transition': 'animation', Arrange: 'dashboard_customize',
};
// The sections of a tab make one list, with one open at a time. Which one is remembered per widget type and tab.
const openIn = {};   // 'strip/function' → the open section's key ('' = all folded)
let openCtx = '';    // the list on screen now
let openNext = null; // open this one at the next render (an option just added, a part just switched on)
function section(title, open, ...body) {
  // title: text, or { title, key, icon, note, sw }
  //   note(): what's set inside, shown while it's folded: text, or { warn: text } when it still needs setting up
  //   sw: { on, set(on) }: a switch in the heading for an optional part; switched off, there's nothing to open
  const o = typeof title === 'string' ? { title } : title;
  const key = String(o.key || o.title);
  const off = o.sw && !o.sw.on;
  const bodyEl = h('div', { class: 'insp-body' }, ...(off ? [] : body));
  const noteEl = h('span', { class: 'insp-note' });
  const drawNote = () => {
    const n = off ? '' : o.note?.() ?? '';
    noteEl.textContent = n?.warn || n || '';
    noteEl.classList.toggle('warn', !!n?.warn);
  };
  drawNote();
  if (o.note) liveUpdaters.push(drawNote);
  let swEl = null;
  if (o.sw) {
    const i = h('input', { type: 'checkbox', checked: !!o.sw.on, 'aria-label': o.title, title: o.sw.on ? 'Turn off' : 'Turn on' });
    i.addEventListener('change', () => { if (i.checked) openNext = key; o.sw.set(i.checked); });
    swEl = h('span', { class: 'sec-switch' }, i);
  }
  const head = h('div', { class: 'insp-section-head', ...(off ? {} : { role: 'button', tabindex: 0, 'aria-expanded': 'false' }) },
    h('span', { class: 'material-icons sec-ico', 'aria-hidden': 'true' }, o.icon || SECTION_ICONS[key] || 'tune'),
    h('span', { class: 'insp-title' }, o.title),
    h('span', { class: 'insp-head-tools' }),
    noteEl, swEl,
    off ? null : h('span', { class: 'material-icons insp-chev' }, 'expand_more'));
  const d = h('div', { class: 'insp-section' + (off ? ' is-off' : '') }, head, h('div', { class: 'insp-collapse' }, bodyEl));
  d._key = key;
  d._wants = !off && !!open;
  if (off) return d;
  const setOpen = (opening, instant) => {
    if (opening === d.classList.contains('open')) return;
    head.setAttribute('aria-expanded', String(opening));
    drawNote();
    clearTimeout(d._settle);
    d.classList.remove('settled');
    if (opening) {
      d.classList.add('open');
      if (instant) d.classList.add('settled');
      else d._settle = setTimeout(() => d.classList.contains('open') && d.classList.add('settled'), 320);
    } else {
      d.offsetHeight; // let the body clip before it starts shrinking
      d.classList.remove('open');
    }
  };
  const toggle = () => {
    const opening = !d.classList.contains('open');
    if (opening) for (const other of root.querySelectorAll('div.insp-section.open')) other._setOpen?.(false);
    setOpen(opening);
    openIn[openCtx] = opening ? key : '';
    if (opening) keepInView(head);
  };
  d._setOpen = setOpen;
  head.addEventListener('click', (e) => { if (!e.target.closest('.info-btn, .sec-switch')) toggle(); });
  head.addEventListener('keydown', (e) => { if (e.target === head && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); } });
  return d;
}
/** The section above may be folding at the same moment: don't let this heading slide up out of sight. */
function keepInView(head) {
  const until = performance.now() + 340;
  const step = () => {
    if (!head.isConnected) return;
    const top = (root.querySelector('.insp-tabs')?.getBoundingClientRect().bottom ?? root.getBoundingClientRect().top) + 8;
    const gap = head.getBoundingClientRect().top - top;
    if (gap < 0) root.scrollTop += gap;
    if (performance.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
/** Join neighbouring sections into lists, and open the one that was open here before (or the first that wants to be). */
function buildLists(ctx) {
  openCtx = ctx;
  const all = [...root.querySelectorAll('div.insp-section')];
  for (const p of new Set(all.map((d) => d.parentElement))) if (p !== root && p.tagName === 'DIV' && !p.className) p.replaceWith(...p.childNodes);
  let list = null;
  for (const d of all) {
    if (!list || d.previousElementSibling !== list) { list = h('div', { class: 'insp-list' }); d.before(list); }
    list.append(d);
  }
  if (openNext != null) { openIn[ctx] = openNext; openNext = null; }
  const usable = all.filter((d) => d._setOpen);
  const want = openIn[ctx];
  const pick = want === '' ? null : all.some((d) => d._key === want) ? usable.find((d) => d._key === want) : usable.find((d) => d._wants);
  pick?._setOpen(true, true);
}

const ic = (n) => h('span', { class: 'material-icons' }, n);
/** A heading switch that keeps its on / off at `path`. */
const partSwitch = (w, path, defTrue = false) => {
  const v = getPath(w, path);
  return { on: v === undefined ? defTrue : !!v, set: (on) => edit(w, path, on, { rerender: true }) };
};
/** Is this setting different from what a new widget has? */
const changed = (w, path) => {
  const v = getPath(w, path), d = getPath(DEFAULTS[w.type] || {}, path);
  return v !== undefined && v !== '' && JSON.stringify(v) !== JSON.stringify(d);
};
/** Settings few people need, folded under the ones everybody does. A dot says something in there has been changed. */
function more(w, label, paths, ...body) {
  const key = `more.${w.type}.${label}`;
  const used = paths.some((p) => changed(w, p));
  const d = h('details', { class: 'more', open: sessionStorage.getItem(key) === '1' || undefined },
    h('summary', {}, ic('chevron_right'), h('span', {}, label), used ? h('span', { class: 'tab-dot', title: 'Something in here has been changed' }) : null),
    h('div', { class: 'more-body' }, ...body));
  d.addEventListener('toggle', () => sessionStorage.setItem(key, d.open ? '1' : '0'));
  return d;
}
/** One choice from a few, each with a line saying what it means. opts: [value, icon, label, what] */
function choices(cur, opts, pick) {
  return h('div', { class: 'opts', role: 'radiogroup' }, ...opts.map(([v, icon, label, what]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === cur), class: 'opt' + (v === cur ? ' active' : ''), onclick: () => { if (v !== cur) pick(v); } },
    ic(icon), h('span', {}, h('b', {}, label), what ? h('small', {}, what) : null))));
}
/** Colors side by side, each with its name under it. list: [path, name, fallback] */
function swatches(w, ...list) {
  return h('div', { class: 'swatches' }, ...list.filter(Boolean).map(([path, name, fallback]) => h('label', { class: 'swatch' }, color(w, path, fallback), h('span', {}, name))));
}
/** Like seg(), with icons. options: [value, icon, name] */
function iconSeg(w, path, options) {
  const box = seg(w, path, options.map(([v, icon]) => [v, ic(icon)]));
  [...box.children].forEach((b, i) => { b.title = options[i][2]; b.setAttribute('aria-label', options[i][2]); });
  return box;
}
/** Independent on / off buttons in a row (bold, italic…). options: [path, icon, name] */
function flags(w, ...options) {
  return h('div', { class: 'seg' }, ...options.map(([path, icon, name]) => {
    const b = h('button', { type: 'button', title: name, 'aria-label': name, 'aria-pressed': String(!!getPath(w, path)), class: getPath(w, path) ? 'active' : '', onclick: () => {
      const on = !getPath(findWidget(w.id), path);
      edit(w, path, on);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    } }, ic(icon));
    return b;
  }));
}
const locName = (l) => {
  if (!l) return '';
  const t = String(S.buttons[`${l.page}/${l.row}/${l.col}`]?.text || '').replace(/\\n|\n/g, ' ').trim();
  return t || `${l.page}/${l.row}/${l.col}`;
};

// ---------------------------------------------------------------- ⓘ info pop-ups
let infoPop = null;
function closeInfo() {
  if (!infoPop) return;
  const p = infoPop;
  infoPop = null;
  p.el.classList.remove('show');
  p.btn.classList.remove('active');
  p.cleanup();
  setTimeout(() => p.el.remove(), 180);
}
/** Small ⓘ button that shows `content` (text or nodes) in an animated pop-up. */
export function infoButton(content) {
  const btn = h('button', { class: 'info-btn', type: 'button', title: 'More info', 'aria-label': 'More info' }, h('span', { class: 'material-icons' }, 'info'));
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (infoPop?.btn === btn) return closeInfo();
    closeInfo();
    const body = h('div', { class: 'info-pop-body' });
    if (typeof content === 'string') body.textContent = content;
    else for (const n of [].concat(content)) body.append(n.cloneNode ? n.cloneNode(true) : document.createTextNode(String(n)));
    const el = h('div', { class: 'info-pop', role: 'tooltip' }, h('span', { class: 'info-pop-arrow' }), body);
    document.body.append(el);
    const r = btn.getBoundingClientRect();
    const w = el.offsetWidth, hgt = el.offsetHeight;
    let left = Math.min(window.innerWidth - w - 10, Math.max(10, r.left + r.width / 2 - w / 2));
    const below = r.bottom + 10 + hgt < window.innerHeight - 8;
    el.style.left = left + 'px';
    el.style.top = (below ? r.bottom + 10 : r.top - 10 - hgt) + 'px';
    el.classList.add(below ? 'below' : 'above');
    el.querySelector('.info-pop-arrow').style.left = Math.max(12, Math.min(w - 12, r.left + r.width / 2 - left)) + 'px';
    btn.classList.add('active');
    const outside = (ev) => { if (!el.contains(ev.target) && ev.target !== btn && !btn.contains(ev.target)) closeInfo(); };
    const key = (ev) => { if (ev.key === 'Escape') { ev.stopImmediatePropagation(); ev.preventDefault(); closeInfo(); } };
    const scroller = btn.closest('.side-panel');
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
    document.addEventListener('keydown', key, true);
    scroller?.addEventListener('scroll', closeInfo, { once: true });
    infoPop = { el, btn, cleanup: () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); scroller?.removeEventListener('scroll', closeInfo); } };
    el.offsetHeight;
    el.classList.add('show');
  });
  return btn;
}

/**
 * Tidy the panel: long explanations become an ⓘ next to the setting they describe
 * (or in the section heading when they introduce the whole section). Short tips stay visible.
 */
const LONG_HINT = 60;
function tuckHints(container) {
  for (const hint of [...container.querySelectorAll('.hint')]) {
    if (hint.classList.contains('warn') || hint.classList.contains('keep')) continue;
    if (hint.closest('.fb-preview, .guide, .info-pop')) continue;
    const text = hint.textContent.trim();
    if (text.length <= LONG_HINT) continue;
    const btn = infoButton([...hint.childNodes]);
    let prev = hint.previousElementSibling;
    while (prev && (prev.classList.contains('hint') || prev.tagName === 'INPUT' && prev.type === 'file')) prev = prev.previousElementSibling;
    let placed = false;
    // a hint inside a field belongs to that field's label
    const ownField = hint.parentElement?.matches('.field') ? hint.parentElement.querySelector(':scope > span') : null;
    if (ownField && ownField !== hint) { ownField.append(btn); hint.remove(); continue; }
    // an introduction outside any section: a small labelled ⓘ
    if (!hint.closest('.insp-section')) {
      hint.replaceWith(h('div', { class: 'info-line about' }, btn, h('span', {}, 'About these settings')));
      continue;
    }
    if (!prev && hint.parentElement?.matches('.more-body')) { hint.parentElement.previousElementSibling.append(btn); hint.remove(); continue; }
    if (prev?.matches('.subhead')) { prev.append(btn); hint.remove(); continue; }
    if (prev) {
      const label = prev.matches('.field') ? prev.querySelector(':scope > span') : prev.matches('label.inline-check') ? prev : null;
      if (label) { label.append(btn); placed = true; }
      else if (prev.matches('.row') && !prev.querySelector('.row')) { prev.append(btn); placed = true; }
      else if (prev.matches('.seg, .choices, .chips, .grid2, .grid3, .grid4, .item-list, button, .row')) {
        placed = false;
      }
    }
    if (!placed) {
      const sec = hint.closest('.insp-section');
      const tools = sec && hint.parentElement === sec.querySelector('.insp-body') && !prev ? sec.querySelector('.insp-head-tools') : null;
      if (tools) { tools.append(btn); placed = true; }
    }
    if (!placed) {
      // no label to sit beside: the "More" line or section it's in explains itself instead
      const inMore = hint.closest('.more-body, .item-body, .rule, .action-card');
      const tools = inMore ? (inMore.matches('.more-body') ? inMore.previousElementSibling : null) : hint.closest('.insp-section')?.querySelector('.insp-head-tools');
      if (tools && !tools.querySelector('.info-btn')) { tools.append(btn); placed = true; }
    }
    if (!placed) { hint.replaceWith(h('div', { class: 'info-line about' }, btn, h('span', {}, 'About this'))); continue; }
    hint.remove();
  }
}

// ---------------------------------------------------------------- location editor
const locCache = new Map();
async function companionText(loc) {
  const ref = `internal:b_text_${loc.page}_${loc.row}_${loc.col}`;
  if (locCache.has(ref) && performance.now() - locCache.get(ref).t < 4000) return locCache.get(ref).v;
  try {
    const r = await api('/api/variable?ref=' + encodeURIComponent(ref));
    const v = r.found ? r.value : null;
    locCache.set(ref, { v, t: performance.now() });
    return v;
  } catch { return undefined; }
}

export function locEditor(w, path, { test = 'press' } = {}) {
  const loc = () => getPath(findWidget(w.id) || w, path) || { page: 1, row: 0, col: 0 };
  if (!getPath(w, path)) setPath(w, path, { page: 1, row: 0, col: 0 });
  // a live picture of the Companion button this presses (its real look, feedbacks included)
  const tile = h('div', { class: 'loc-tile' });
  const where = h('b', { class: 'loc-where' });
  const state = h('div', { class: 'loc-state muted small' });
  let fetched = null; // a picture fetched for a button the dashboard isn't watching yet
  const draw = () => {
    const l = loc();
    const key = `${l.page}/${l.row}/${l.col}`;
    const st = S.buttons[key] || (fetched?.key === key ? fetched.st : null);
    const text = st?.text != null ? String(st.text).replace(/\\n/g, '\n').replace(/\s*\n\s*/g, ' ').trim() : '';
    where.textContent = text || `Button ${key}`;
    where.title = text;
    if (st?.image) {
      tile.className = 'loc-tile';
      tile.style.background = '';
      tile.innerHTML = '';
      tile.append(h('img', { src: st.image, alt: text, draggable: false }));
      state.innerHTML = '<span class="loc-live"></span>Live';
    } else if (st && (st.color || text)) {
      // no picture: the button's own color and text
      tile.className = 'loc-tile text';
      tile.style.background = st.color || '#000';
      tile.style.color = st.textColor || '#fff';
      tile.textContent = text || '';
      state.innerHTML = '<span class="loc-live"></span>Live';
    }
    return !!st;
  };
  const refresh = async () => {
    const l = loc();
    const key = `${l.page}/${l.row}/${l.col}`;
    if (draw()) return;
    tile.className = 'loc-tile empty';
    tile.style.background = '';
    tile.innerHTML = '<span class="material-icons">hourglass_empty</span>';
    state.textContent = 'Loading…';
    try {
      // ask Companion for this one button (scans up to it on that page)
      const data = await api(`/api/companion/buttons?page=${l.page}&rows=${l.row + 1}&cols=${l.col + 1}`);
      const cell = (data.cells || []).find((c) => c.row === l.row && c.col === l.col);
      if (key !== `${loc().page}/${loc().row}/${loc().col}`) return; // moved on meanwhile
      fetched = { key, st: cell ? { image: cell.image, text: cell.text, color: cell.color, textColor: cell.textColor } : null };
      if (draw()) return;
      tile.innerHTML = '<span class="material-icons">crop_square</span>';
      state.textContent = 'Empty button';
    } catch {
      tile.innerHTML = '<span class="material-icons">cloud_off</span>';
      state.textContent = 'Companion offline';
    }
  };
  // keep it live while the panel shows it
  const onButtons = (changed) => {
    if (!preview.isConnected) { bus.off('buttons', onButtons); return; }
    const l = loc();
    if (!changed || `${l.page}/${l.row}/${l.col}` in changed) draw();
  };
  bus.on('buttons', onButtons);
  let timer;
  const mk = (k, label, min) => {
    const input = h('input', { type: 'number', min, value: loc()[k] });
    input.addEventListener('input', () => {
      const v = parseInt(input.value, 10);
      if (!Number.isFinite(v)) return;
      edit(w, `${path}.${k}`, v);
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    });
    return h('label', { class: 'loc-num' }, h('span', {}, label), input);
  };
  const browse = h('button', { type: 'button', class: 'loc-pick', title: 'Pick from your Companion pages', onclick: () => companionBrowser({ current: loc(), onPick: (l) => { edit(w, path, { page: l.page, row: l.row, col: l.col }); render(); } }) }, 'Choose…');
  const testBtn = h('button', { type: 'button', class: 'icon-btn', title: 'Try it: send this to Companion now', 'aria-label': 'Try it now', onclick: () => { sendAction({ type: test, loc: loc() }).then((ok) => ok && toast(`Sent ${test} to ${loc().page}/${loc().row}/${loc().col}`)); } }, ic('play_arrow'));
  const preview = h('div', { class: 'loc-preview' }, tile, h('div', { class: 'loc-info' }, where, state), browse, testBtn);
  refresh();
  return h('div', { class: 'field loc' }, preview,
    h('div', { class: 'loc-nums' }, mk('page', 'Page', 1), mk('row', 'Row', 0), mk('col', 'Col', 0)));
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- main render
let liveUpdaters = [];
export function render() {
  if (!root) return;
  liveUpdaters = [];
  const scroll = root.scrollTop;
  root.innerHTML = '';
  const sel = [...S.selection].map(findWidget).filter(Boolean);
  closeInfo();
  if (sel.length !== 1) tabFor = null; // picking a widget again starts on Function
  if (!sel.length) root.append(pageInspector());
  else if (sel.length > 1) root.append(multiInspector(sel));
  else root.append(widgetInspector(sel[0]));
  buildLists(sel.length === 1 ? `${sel[0].type}/${curTab}` : sel.length ? 'several' : 'page');
  tuckHints(root);
  renderFoot(sel.length === 1 ? sel[0] : null);
  const id = sel.map((w) => w.id).join();
  root.scrollTop = id === shownFor ? scroll : 0;
  shownFor = id;
}
let shownFor = null;

/** Always in view under the panel: where the selected widget is, how big, how it stacks, lock and hide. */
function renderFoot(w) {
  foot.classList.toggle('hidden', !w);
  if (!w) return foot.replaceChildren();
  const geo = (k, label, name) => { const i = number(w, k); i.dataset.geo = k; i.setAttribute('aria-label', name); return h('label', { class: 'geo', title: name }, h('span', {}, label), i); };
  const z = (where, icon, tip) => h('button', { type: 'button', class: 'icon-btn', title: tip, 'aria-label': tip, onclick: () => zOrder(where) }, h('span', { class: 'material-icons' }, icon));
  const flip = (key, on, off, tipOn, tipOff) => h('button', { type: 'button', class: 'icon-btn' + (w[key] ? ' on' : ''), title: w[key] ? tipOn : tipOff, 'aria-label': w[key] ? tipOn : tipOff, 'aria-pressed': String(!!w[key]), onclick: () => { edit(w, key, w[key] ? undefined : true); render(); } }, h('span', { class: 'material-icons' }, w[key] ? on : off));
  // its own block, headed and set apart: this is about the canvas, not what the widget does
  foot.replaceChildren(
    h('div', { class: 'foot-head' },
      h('span', { class: 'material-icons foot-ico' }, 'open_with'), h('b', {}, 'Position and size'), h('span', { class: 'grow' }),
      flip('locked', 'lock', 'lock_open', 'Locked: clicks on the canvas go through it. Click to unlock', 'Lock, so clicks on the canvas go through it'),
      flip('hidden', 'visibility_off', 'visibility', 'Hidden in Operate mode. Click to show', 'Hide in Operate mode')),
    h('div', { class: 'geo-row' }, geo('x', 'X', 'Distance from the left'), geo('y', 'Y', 'Distance from the top'), geo('w', 'W', 'Width'), geo('h', 'H', 'Height')),
    h('div', { class: 'foot-order' }, h('span', {}, 'Stacking order'), h('span', { class: 'grow' }),
      z('front', 'flip_to_front', 'Bring to front (⇧⌘])'), z('forward', 'arrow_upward', 'One step forward (⌘])'), z('backward', 'arrow_downward', 'One step back (⌘[)'), z('back', 'flip_to_back', 'Send to back (⇧⌘[)')));
}

/** Called on variable updates — refresh the live values / rule badges without rebuilding. */
export function updateLive() {
  for (const fn of liveUpdaters) fn();
}

/** Called while dragging — refresh only the X/Y/W/H inputs. */
export function updateGeometry() {
  const sel = [...S.selection].map(findWidget).filter(Boolean);
  if (sel.length !== 1) return;
  for (const k of ['x', 'y', 'w', 'h']) {
    const inp = foot.querySelector(`[data-geo=${k}]`);
    if (inp && document.activeElement !== inp) inp.value = sel[0][k];
  }
}

function pageInspector() {
  const page = currentPage();
  const name = h('input', { value: page.name });
  name.addEventListener('input', () => mutate(() => (page.name = name.value), { coalesce: 'pname' + page.id, source: 'inspector' }));
  const pages = S.dashboard.pages;
  const parent = pageParent(page);
  const kids = subpagesOf(page);
  const sibs = parent ? subpagesOf(parent) : topPages();
  const idx = sibs.indexOf(page);
  // subpage of… (one level: a page with its own subpages stays top-level)
  const under = h('select', { disabled: kids.length > 0 },
    h('option', { value: '' }, 'Nothing — it has its own tab'),
    ...topPages().filter((p) => p !== page).map((p) => h('option', { value: p.id }, p.name)));
  under.value = page.parent || '';
  under.addEventListener('change', () => setPageParent(page, under.value || null));
  // the home page (where the home button goes)
  const homeId = pages.some((p) => p.id === S.dashboard.homePage) ? S.dashboard.homePage : (topPages()[0] || pages[0])?.id;
  const home = page.id === homeId
    ? h('div', { class: 'page-home is-home' }, h('span', { class: 'material-icons' }, 'home'), 'This is the home page')
    : h('button', { class: 'page-home', title: 'The ☰ menu’s home button goes to the home page (each screen can pick its own)', onclick: () => {
      mutate((d) => (d.homePage = page.id), { source: 'inspector' });
      toast(`“${pageLabel(page)}” is now the home page`);
      render();
    } }, h('span', { class: 'material-icons' }, 'home'), 'Make this the home page');
  const icon = (n) => h('span', { class: 'material-icons' }, n);
  return h('div', {},
    h('div', { class: 'page-insp-head' }, icon('web'), h('b', {}, 'Page'), h('span', { class: 'muted' }, '· ' + pageLabel(page))),
    h('div', { class: 'page-tip' }, page.widgets.length ? 'Click a widget to edit it. These settings are for the page itself.' : 'Nothing on this page yet: add widgets from the left.'),
    section({ title: 'Name and place' }, true,
      field('Page name', name),
      home,
      field('Subpage of', under),
      kids.length ? h('div', { class: 'hint' }, `Has ${kids.length} subpage${kids.length === 1 ? '' : 's'}: ${kids.map((k) => k.name).join(', ')}.`) : null,
      h('div', { class: 'row' },
        h('button', { disabled: idx <= 0, onclick: () => movePage(page, -1) }, icon('chevron_left'), 'Move left'),
        h('button', { disabled: idx < 0 || idx === sibs.length - 1, onclick: () => movePage(page, 1) }, 'Move right', icon('chevron_right'))),
      !parent ? h('button', { onclick: () => document.getElementById('btn-add-subpage').click() }, h('span', { class: 'material-icons', style: { fontSize: '17px', verticalAlign: '-3px' } }, 'subdirectory_arrow_right'), ' Add a subpage…') : null),
    section({ title: 'Background', key: 'page background', note: () => ({ gradient: 'Gradient', fade: 'Fade', liquid: 'Liquid' }[page.bgMode] || 'Solid') }, true, ...pageBgControls(page)),
    transitionSection(page),
    h('div', { class: 'page-actions' },
      h('button', { class: 'save-preset', disabled: !page.widgets.length, title: page.widgets.length ? 'Saves this layout (widgets, looks and actions) so you can start new pages from it under “Add page”' : 'Add some widgets first', onclick: () => savePresetDialog(page) },
        icon('bookmark_add'), 'Save preset…'),
      h('button', { class: 'danger', disabled: pages.length < 2, onclick: async () => {
        const msg = kids.length ? `Delete page “${page.name}” and all its widgets? Its ${kids.length} subpage${kids.length === 1 ? '' : 's'} will become normal pages.` : `Delete page “${page.name}” and all its widgets?`;
        if (!(await confirmDialog(msg, 'Delete', true))) return;
        deletePage(page);
      } }, icon('delete'), 'Delete page')),
    page.widgets.length ? h('button', { class: 'quiet-row', title: 'Choose a style for every widget on this page', onclick: () => restylePage() }, icon('palette'), 'Restyle this page…') : null,
  );
}

/** Give every widget on this page one style (Settings → Style is for the whole dashboard). */
export async function restylePage() {
  const ids = pageWidgetIds();
  const pick = await pickSkin(`Restyle all ${ids.length} widget${ids.length === 1 ? '' : 's'} on this page`);
  if (!pick) return;
  applySkin(ids, pick);
  render();
  toast(`This page is now in ${SKINS.find((x) => x[0] === pick)[1]}`, 'ok');
}

/** The skin every widget added from now on starts in (one choice for the whole dashboard). Settings → Style. */
export function newWidgetStylePicker(rerender) {
  const cur = newWidgetSkin();
  const grid = h('div', { class: 'skin-grid' });
  for (const [key, label, desc] of SKINS) {
    grid.append(h('button', { class: 'skin-card' + (key === cur ? ' active' : ''), title: desc, onclick: () => { setNewWidgetSkin(key, newWidgetGlass()); rerender(); } },
      skinPreview(key),
      h('b', {}, key === cur ? h('span', { class: 'material-icons' }, 'check_circle') : null, label)));
  }
  let kind = null;
  if (cur === 'glass') {
    const g = newWidgetGlass();
    const box = h('div', { class: 'seg' });
    for (const [k, l] of [['regular', 'Regular'], ['clear', 'Clear']]) box.append(h('button', { class: k === g ? 'active' : '', onclick: (e) => { e.preventDefault(); setNewWidgetSkin('glass', k); rerender(); } }, l));
    kind = field('Glass', box);
  }
  return h('div', { class: 'style-picker' }, grid, kind,
    h('div', { class: 'hint keep' }, 'Every widget you add from now on, on any page, starts in this skin, and it’s the style picked for you when you add a page from a layout or preset. Widgets already on your pages keep their look, and duplicated or pasted widgets keep the look they were copied with.'));
}

// ---------------------------------------------------------------- menus & pop-ups style
/** The skin Operate mode's own menus and pop-ups wear on every screen (one choice for the whole dashboard). Settings → Style. */
export function menuStylePicker(rerender) {
  const cur = menuSkin(), g = menuGlass();
  const grid = h('div', { class: 'skin-grid' });
  for (const [key, label, desc] of SKINS) {
    const pick = () => { setMenuSkin(key, g); rerender(); };
    grid.append(h('div', { class: 'skin-card' + (key === cur ? ' active' : ''), role: 'button', tabindex: 0, title: desc, onclick: pick,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } } },
      menuSkinPreview(key, key === 'glass' ? g : 'regular'),
      h('b', {}, key === cur ? h('span', { class: 'material-icons' }, 'check_circle') : null, label)));
  }
  let kind = null;
  if (cur === 'glass') {
    const box = h('div', { class: 'seg' });
    for (const [k, l] of [['regular', 'Regular'], ['clear', 'Clear']]) box.append(h('button', { class: k === g ? 'active' : '', onclick: (e) => { e.preventDefault(); setMenuSkin('glass', k); rerender(); } }, l));
    kind = field('Glass', box);
  }
  const icon = (n) => h('span', { class: 'material-icons' }, n);
  const tries = h('div', { class: 'ms-try' },
    h('button', { class: 'ib', title: 'Show a button’s “Are you sure?” pop-up in this style', onclick: () => previewMenuPopup('safety') }, icon('verified_user'), 'Safety pop-up'),
    h('button', { class: 'ib', title: 'Show an option pop-up in this style', onclick: () => previewMenuPopup('options') }, icon('view_agenda'), 'Options'),
    h('button', { class: 'ib', title: 'Show the lock screen in this style (nothing gets locked: type any PIN to close it)', onclick: () => previewLockScreen(menuSkinClasses()) }, icon('lock'), 'Lock screen'));
  return h('div', { class: 'style-picker' }, grid, kind, field('Preview', tries),
    h('div', { class: 'hint keep' }, 'Dresses Operate mode’s own controls on every screen in a skin: the ☰ and home buttons, the ☰ menu, the page tabs, the “Are you sure?” and option pop-ups, the lock screen and its keypad, the inactivity screen, and messages. Simple is the standard look. Your widgets keep their own style. In Edit mode you’ll see it on the ☰ button at the canvas’s top-right corner.'));
}
/** A miniature "Are you sure?" pop-up and ☰ button in a menu skin, over a colorful page. */
function menuSkinPreview(key, glass) {
  const prev = h('div', { class: 'ms-prev', 'aria-hidden': 'true' },
    h('div', { class: 'ms-stage' },
      h('div', { class: 'ms-dim' }),
      h('div', { class: 'modal confirm' },
        h('div', { class: 'modal-body' }, 'Run “Walk-in”?'),
        h('div', { class: 'modal-foot' }, h('button', { tabindex: -1 }, 'Cancel'), h('button', { class: 'primary', tabindex: -1 }, 'Run'))),
      h('span', { class: 'op-round' }, h('span', { class: 'material-icons' }, 'menu'))));
  dressMenus(prev, key, glass);
  return prev;
}
/** Show a sample pop-up in the menus' skin (here in Edit mode, where pop-ups otherwise keep the standard look). */
async function previewMenuPopup(kind) {
  // the sample goes in its own holder, dressed in the style, so only it wears it (not the Settings window
  // or anything else open underneath)
  const holder = h('div', { class: 'ms-pop-holder' });
  dressMenus(holder);
  document.getElementById('modal-root').append(holder);
  try {
    if (kind === 'safety') await confirmDialog('Run “Walk-in Loop”?', 'Run', false, { root: holder });
    else await choiceDialog('Which service is starting?', [
      { label: '9:00 Service', color: '#2563eb' }, { label: '10:30 Service', color: '#16a34a' },
      { label: 'Rehearsal', color: '#9333ea' }, { label: 'Off' }], { root: holder });
  } finally { holder.remove(); }
}

// ---------------------------------------------------------------- page transition
/** How this page animates in when a screen switches to it (Operate mode). */
function transitionSection(page) {
  const t = { ...DEFAULT_TRANSITION, ...(page.transition || {}) };
  if (!TRANSITIONS.some(([v]) => v === t.type)) t.type = 'fade';
  const setT = (patch, rerender = true) => {
    mutate(() => { const p = S.dashboard.pages.find((x) => x.id === page.id); p.transition = { ...DEFAULT_TRANSITION, ...(p.transition || {}), ...patch }; }, { coalesce: 'tr' + page.id + Object.keys(patch).join(), source: 'inspector' });
    if (rerender) render();
  };
  const preview = () => {
    const canvas = document.getElementById('canvas');
    const cfg = { ...DEFAULT_TRANSITION, ...(S.dashboard.pages.find((x) => x.id === page.id).transition || {}) };
    if (cfg.type === 'none') return toast('No transition — the page just appears');
    playTransition(canvas, liftPage(canvas, true), cfg, 1);
  };
  const cards = h('div', { class: 'tr-cards' });
  for (const [v, label, icon] of TRANSITIONS) {
    cards.append(h('button', { class: 'tr-card' + (t.type === v ? ' active' : ''), onclick: () => { setT({ type: v }); if (v !== 'none') setTimeout(preview, 60); } },
      h('span', { class: 'material-icons' }, icon), label));
  }
  const body = [cards];
  if (t.type !== 'none') {
    const speed = h('input', { type: 'range', min: 150, max: 1200, step: 10, value: t.duration, 'data-unit': 's', 'data-scale': 0.001 }); // stored in ms, typed in seconds
    speed._get = () => ({ ...DEFAULT_TRANSITION, ...(S.dashboard.pages.find((x) => x.id === page.id)?.transition || {}) }).duration;
    const sv = h('span', { class: 'slider-val' }, `${(t.duration / 1000).toFixed(2)} s`);
    speed.addEventListener('input', () => { sv.textContent = `${(speed.value / 1000).toFixed(2)} s`; setT({ duration: +speed.value }, false); });
    speed.addEventListener('change', preview);
    body.push(h('div', { class: 'field' }, h('span', {}, 'Speed'), h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Fast'), speed, h('span', { class: 'small muted' }, 'Slow'), sv)));
    if (usesDirection(t.type)) {
      const dirs = h('div', { class: 'seg' });
      for (const [v, l, icon] of [['auto', 'Auto', 'auto_mode'], ['left', '', 'west'], ['right', '', 'east'], ['up', '', 'north'], ['down', '', 'south']]) {
        dirs.append(h('button', { class: t.direction === v ? 'active' : '', title: v === 'auto' ? 'Follow the page order: forward comes from the right, back from the left' : `Moves ${v}`, onclick: () => { setT({ direction: v }); setTimeout(preview, 60); } },
          h('span', { class: 'material-icons', style: { fontSize: '18px', verticalAlign: '-4px' } }, icon), l ? ' ' + l : ''));
      }
      body.push(field('Direction', dirs));
    }
    const feel = h('div', { class: 'seg' });
    for (const [v, [l]] of Object.entries(EASINGS)) feel.append(h('button', { class: t.easing === v ? 'active' : '', onclick: () => { setT({ easing: v }); setTimeout(preview, 60); } }, l));
    body.push(field('Feel', feel));
  }
  body.push(h('div', { class: 'row' },
    h('button', { onclick: preview }, h('span', { class: 'material-icons', style: { fontSize: '17px', verticalAlign: '-3px' } }, 'play_arrow'), ' Preview'),
    h('button', { title: 'Give every page this same transition', onclick: () => {
      const cfg = { ...DEFAULT_TRANSITION, ...(S.dashboard.pages.find((x) => x.id === page.id).transition || {}) };
      mutate((d) => { for (const p of d.pages) p.transition = { ...cfg }; }, { source: 'inspector' });
      toast('Every page now uses this transition');
    } }, 'Use on all pages')));
  body.push(h('div', { class: 'hint' }, 'Plays when a screen in Operate mode switches to this page — by tab, subpage, a “Go to page” button or Automation.'));
  return section({ title: 'Page transition', note: () => TRANSITIONS.find(([v]) => v === t.type)?.[1] || '' }, false, ...body);
}

/** Save the current page's layout so new pages can start from it. */
export function savePresetDialog(page) {
  const c = S.dashboard.canvas;
  const presets = () => S.dashboard.presets || [];
  const match = () => presets().find((p) => p.name.trim().toLowerCase() === name.value.trim().toLowerCase());
  const name = h('input', { value: page.name });
  const desc = h('input', { placeholder: 'Optional, e.g. “Sunday service audio”', value: match()?.desc || '' });
  const note = h('div', { class: 'hint' });
  const update = () => {
    const m = match();
    note.textContent = m ? `You already have a preset called “${m.name}”. Saving will replace it.` : 'It will be listed under “Your presets” when anyone adds a page, on any device.';
    note.classList.toggle('warn', !!m);
  };
  name.addEventListener('input', update);
  update();
  modal({
    title: 'Save page as preset',
    body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      h('div', { class: 'tpl-thumb preset-save-thumb', html: widgetsPreview(page.widgets, c.width, c.height, page.background || c.background) }),
      h('label', { class: 'field' }, h('span', {}, 'Preset name'), name),
      h('label', { class: 'field' }, h('span', {}, 'Description'), desc),
      note),
    buttons: [
      { label: 'Cancel' },
      { label: 'Save preset', cls: 'primary', onClick: () => {
        const n = name.value.trim();
        if (!n) { name.focus(); return false; }
        const old = match();
        const preset = { id: old?.id || uid('t'), name: n, desc: desc.value.trim() || old?.desc || '', created: Date.now(), canvas: { width: c.width, height: c.height }, widgets: clone(page.widgets) };
        for (const k of ['background', 'bgMode', 'bg2', 'bg3', 'bgSpeed', 'bgAngle']) if (page[k] !== undefined) preset[k] = page[k];
        mutate((d) => {
          d.presets ||= [];
          const i = d.presets.findIndex((p) => p.id === preset.id);
          if (i >= 0) d.presets[i] = preset; else d.presets.push(preset);
        }, { render: false });
        toast(old ? `Updated the preset “${n}”` : `Saved “${n}” — pick it under Add page`);
      } },
    ],
  });
  setTimeout(() => { name.focus(); name.select(); }, 30);
}

// ---------------------------------------------------------------- Style presets (skins)
/** A little swatch of how a preset looks: a key, a fader, a knob and a meter. */
export function skinPreview(key) {
  const panel = presetFor(key, 'fader').style, btn = presetFor(key, 'button').style, dial = presetFor(key, 'dial').style, meter = presetFor(key, 'meter').style;
  const bg = (st) => (st.bgNone ? 'transparent' : st.gradient && st.bg2 ? `linear-gradient(180deg, ${st.bg}, ${st.bg2})` : st.bg);
  const glow = key === 'neon' ? (c) => `0 0 8px ${c}` : () => 'none';
  const glass = key === 'glass';
  const behind = glass ? 'radial-gradient(circle at 15% 30%, #f472b6 0 18%, transparent 40%), radial-gradient(circle at 80% 20%, #facc15 0 16%, transparent 38%), radial-gradient(circle at 60% 95%, #38bdf8 0 22%, transparent 45%), linear-gradient(135deg, #6d28d9, #0f766e)' : '';
  return h('div', { class: 'skin-prev' + (glass ? ' sp-glass' : ''), style: { background: glass ? (panel.bgNone ? behind : `linear-gradient(180deg, ${panel.bg}, ${panel.bg2}), ${behind}`) : bg(panel), border: `1px solid ${panel.border}`, boxShadow: key === 'neon' ? `inset 0 0 14px -4px ${panel.border}` : glass ? 'inset 0 1px 0 rgba(255,255,255,.7)' : 'none', color: panel.fg } },
    h('span', { class: 'sp-btn', style: glass
      ? { background: 'rgba(255,255,255,.1)', color: btn.fg, border: '0', borderRadius: '999px', WebkitBackdropFilter: 'blur(5px) saturate(1.9) brightness(1.08)', backdropFilter: 'blur(5px) saturate(1.9) brightness(1.08)',
        boxShadow: 'inset 1px 1.5px 0 -.5px rgba(255,255,255,.9), inset -1px -1.5px 0 -.5px rgba(255,255,255,.5), inset 0 0 0 .5px rgba(255,255,255,.3), 0 3px 8px rgba(0,0,0,.25)', textShadow: '0 1px 2px rgba(0,0,0,.3)' }
      : { background: bg(btn), color: btn.fg, border: `${Math.min(2, btn.borderWidth || 0)}px solid ${btn.border}`, borderRadius: Math.min(8, btn.radius ?? 8) + 'px', boxShadow: key === 'analog' ? 'inset 0 2px 0 rgba(255,255,255,.6), inset 0 -3px 0 rgba(0,0,0,.25)' : glow(btn.border), textShadow: key === 'neon' ? `0 0 6px ${btn.fg}` : 'none' } }, 'ON'),
    h('span', { class: 'sp-fader' },
      h('i', { style: { background: key === 'analog' ? '#000' : panel.track } }),
      h('b', { style: { background: panel.thumb, boxShadow: key === 'neon' ? `0 0 8px ${panel.thumb}` : '0 2px 3px rgba(0,0,0,.5)', borderRadius: glass ? '999px' : '2px' } })),
    h('span', { class: 'sp-knob', style: {
      background: key === 'analog' ? `radial-gradient(circle at 40% 32%, rgba(255,255,255,.4), transparent 50%), ${dial.thumb}` : glass ? 'linear-gradient(180deg, rgba(255,255,255,.5), rgba(255,255,255,.1))' : 'transparent',
      border: key === 'analog' ? '4px solid #161719' : glass ? '1px solid rgba(255,255,255,.7)' : `3px solid ${dial.fill}`,
      boxShadow: glow(dial.fill), '--ptr': key === 'analog' ? '#f3ecd9' : dial.thumb } }),
    h('span', { class: 'sp-meter', style: { background: meter.track } }, h('i', { style: { background: meter.fill, boxShadow: glow(meter.fill),
      WebkitMaskImage: key === 'analog' || key === 'neon' ? 'repeating-linear-gradient(to top, #000 0 3px, transparent 3px 5px)' : 'none' } })));
}
/** A different style for just these widgets. Folded away: the dashboard's style is chosen once, in Settings → Style. */
function skinSection(ws, title) {
  const ids = ws.map((w) => w.id);
  const cur = new Set(ws.map(skinOf));
  const grid = h('div', { class: 'skin-grid' });
  for (const [key, label, desc] of SKINS) {
    grid.append(h('button', { class: 'skin-card' + (cur.size === 1 && cur.has(key) ? ' active' : ''), title: desc, onclick: () => { applySkin(ids, key); render(); } },
      skinPreview(key),
      h('b', {}, cur.size === 1 && cur.has(key) ? h('span', { class: 'material-icons' }, 'check_circle') : null, label)));
  }
  // Liquid Glass: Apple's two kinds of glass
  let glassKind = null;
  const glassy = ws.filter((w) => !['label', 'ndi', 'web', 'image'].includes(w.type));
  if (cur.size === 1 && cur.has('glass') && glassy.length) {
    const kinds = new Set(glassy.map((w) => (w.glass === 'clear' ? 'clear' : 'regular')));
    const box = h('div', { class: 'seg' });
    for (const [k, l] of [['regular', 'Regular'], ['clear', 'Clear']]) {
      box.append(h('button', { class: kinds.size === 1 && kinds.has(k) ? 'active' : '', onclick: (e) => { e.preventDefault(); setGlassVariant(glassy.map((w) => w.id), k); render(); } }, l));
    }
    glassKind = h('div', {}, field('Glass', box),
      h('div', { class: 'hint' }, 'Regular is frosted, so text stays easy to read over anything. Clear is barely frosted, for widgets over a picture, video or a lively background; keep its text bold and bright.'));
  }
  const body = [
    grid,
    glassKind,
    h('button', { class: 'linkish', type: 'button', onclick: () => bus.emit('settings', 'styles') }, 'Set the style for the whole dashboard'),
  ];
  return section({ title, key: 'own style', note: () => (cur.size === 1 ? SKINS.find((x) => cur.has(x[0]))[1] : 'Mixed') }, false, ...body);
}
function pickSkin(title) {
  return new Promise((resolve) => {
    let chosen = null;
    const grid = h('div', { class: 'skin-grid' });
    let m;
    for (const [key, label, desc] of SKINS) grid.append(h('button', { class: 'skin-card', title: desc, onclick: () => { chosen = key; m?.close?.(); } }, skinPreview(key), h('b', {}, label), h('span', { class: 'small muted' }, desc)));
    m = modal({ title, body: h('div', {}, grid, h('div', { class: 'hint keep', style: { marginTop: '10px' } }, 'Undo (⌘Z) puts everything back.')), buttons: [{ label: 'Cancel' }], onClose: () => resolve(chosen) });
  });
}

function multiInspector(sel) {
  const ic = (n) => h('span', { class: 'material-icons' }, n);
  const a = (k, icon, t) => h('button', { title: t, 'aria-label': t, onclick: () => align(k) }, ic(icon));
  const b = (k, icon, l, t) => h('button', { class: 'ib', title: t, onclick: () => align(k) }, ic(icon), l);
  return h('div', {},
    h('div', { class: 'insp-head' }, h('div', { class: 'insp-title' }, ic('select_all'), h('b', {}, `${sel.length} widgets`)),
      h('button', { class: 'icon-btn', title: 'Duplicate (⌘D)', 'aria-label': 'Duplicate', onclick: duplicateSelected }, ic('content_copy')),
      h('button', { class: 'icon-btn danger-ghost', title: 'Delete', 'aria-label': 'Delete', onclick: deleteSelected }, ic('delete'))),
    section('Arrange', true,
      h('div', { class: 'align-bar' }, a('left', 'align_horizontal_left', 'Align left'), a('hcenter', 'align_horizontal_center', 'Align centers horizontally'), a('right', 'align_horizontal_right', 'Align right'), a('top', 'align_vertical_top', 'Align top'), a('vcenter', 'align_vertical_center', 'Align middles'), a('bottom', 'align_vertical_bottom', 'Align bottom')),
      h('div', { class: 'grid2' }, b('dist-h', 'horizontal_distribute', 'Space across', 'Distribute horizontally'), b('dist-v', 'vertical_distribute', 'Space down', 'Distribute vertically')),
      b('same-size', 'aspect_ratio', 'Make the same size', 'Make all the size of the first selected'),
      h('div', { class: 'grid2' }, h('button', { class: 'ib', onclick: () => zOrder('front') }, ic('flip_to_front'), 'To front'), h('button', { class: 'ib', onclick: () => zOrder('back') }, ic('flip_to_back'), 'To back'))),
    section('Colors', true,
      quickStyle(sel, 'style.bg', 'Background'),
      quickStyle(sel, 'style.fg', 'Text')),
    skinSection(sel, 'Their own style'),
  );
}
function quickStyle(sel, path, label) {
  const input = h('input', { type: 'color', value: toHex(getPath(sel[0], path)) });
  input.addEventListener('input', () => mutate(() => sel.forEach((w) => { setPath(findWidget(w.id), path, input.value); if (path === 'style.bg') findWidget(w.id).style.gradient = false; }), { coalesce: 'multi' + path, source: 'inspector' }));
  return field(label, input);
}

const TABS = [
  ['function', 'Function', 'What it does'],
  ['look', 'Appearance', 'Text, icon, colors, shape and picture'],
  ['feedback', 'Feedback', 'How it changes with Companion: live looks, or by itself with a variable'],
];
// Picking a widget always starts on Function; the tab then stays put while that widget is selected.
let curTab = 'function', tabFor = null, nextTab = null;
/** Open this tab ('function' | 'look' | 'feedback') for the selected widget, or the next one selected. */
export function showTab(k) { nextTab = k; if (S.selection.size === 1) render(); }

/** What it says is part of the first thing people set, so these have it on Function too. */
const LABEL_FIRST = ['button', 'fader', 'dial', 'switch', 'strip', 'meter', 'ndi', 'joystick', 'zoom', 'status', 'checklist'];
function widgetInspector(w) {
  const t = w.type;
  if (tabFor !== w.id) { curTab = 'function'; tabFor = w.id; }
  if (nextTab) { curTab = nextTab; nextTab = null; }
  const name = h('input', { class: 'insp-name', value: w.name || '', placeholder: layerName(w), title: 'Rename (shown in Layers)', 'aria-label': 'Widget name' });
  name.addEventListener('input', () => edit(w, 'name', name.value.trim() || undefined));
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') name.blur(); });
  const ic = (n) => h('span', { class: 'material-icons' }, n);
  const header = h('div', { class: 'insp-head' },
    h('span', { class: 'material-icons type-ico' }, WIDGET_ICONS[t]),
    h('div', { class: 'insp-title' }, name, layerName(w) === TYPES[t] ? null : h('small', {}, TYPES[t])),
    h('button', { class: 'icon-btn', title: 'Duplicate (⌘D)', 'aria-label': 'Duplicate', onclick: duplicateSelected }, ic('content_copy')),
    h('button', { class: 'icon-btn danger-ghost', title: 'Delete (⌫)', 'aria-label': 'Delete', onclick: deleteSelected }, ic('delete')));

  // what each tab holds for this widget type
  const tabs = {
    look: [
      t === 'image' ? imageSection(w) : null,
      t === 'strip' ? stripNameSection(w) : null, t === 'strip' ? stripButtonLooks(w) : null,
      textSection(w),
      t === 'button' ? iconSection(w) : null,
      styleSection(w),
      t !== 'image' ? imageSection(w) : null,
      skinSection([w], 'Its own style'),
    ],
    function: [
LABEL_FIRST.includes(t) ? h('div', { class: 'insp-lead' },
        field(t === 'ndi' ? 'Name shown on the video' : t === 'button' ? 'Text on the button' : t === 'strip' ? 'Channel name' : 'Label', text(w, 'label', { area: t === 'button' })),
        t === 'button' && w.actions?.some(actionHasLoc) ? h('button', { type: 'button', class: 'linkish', onclick: () => {
          const l = findWidget(w.id).actions.find(actionHasLoc).loc;
          edit(w, 'label', `$(internal:b_text_${l.page}_${l.row}_${l.col})`, { rerender: true });
        } }, 'Use the Companion button’s own text') : null) : null,
      t === 'ndi' ? ndiSection(w) : null,
      t === 'joystick' || t === 'zoom' ? ptzSection(w) : null,
      ...(t === 'button' ? buttonFunction(w) : []),
      t === 'ndi' ? actionSection(w, { open: false, none: 'Changes the overlay', empty: 'Tapping the video steps through its overlays: thirds, histogram, both. Add an action to do something else instead.' }) : null,
      t === 'switch' ? switchSection(w) : null,
      ...(t === 'fader' || t === 'dial' ? (({ main, fine }) => [main, ...fine])(controlSections(w)) : []),
      t === 'strip' ? stripSection(w) : null,
      t === 'meter' ? meterSection(w) : null,
      t === 'status' ? statusSection(w) : null,
      t === 'checklist' ? checklistSection(w) : null,
      t === 'web' ? webSection(w) : null,
      ...(t === 'track' || t === 'trackbtns' ? trackSection(w) : []),
    ],
    feedback: [t === 'button' || t === 'fader' || t === 'dial' || t === 'ndi' ? companionSection(w) : null, rulesSection(w)],
  };
  for (const k in tabs) tabs[k] = tabs[k].filter(Boolean);
  // a widget that's only its label (Text, Image, Panel) has nothing under Function
  const avail = TABS.filter(([k]) => tabs[k].length);
  const cur = tabs[curTab].length ? curTab : avail[0][0];

  const bar = h('div', { class: 'insp-tabs', role: 'tablist' });
  const pane = h('div', { class: 'insp-pane', role: 'tabpanel' }, ...tabs[cur]);
  for (const [k, label, tip] of avail) {
    const badge = k === 'feedback' && (w.rules?.length || (w.companion?.mode && w.companion.mode !== 'off'))
      ? h('span', { class: 'tab-dot', title: 'In use' }) : null;
    bar.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === cur), 'data-tab': k, class: k === cur ? 'active' : '', title: tip, onclick: () => { curTab = k; render(); root.scrollTop = 0; } }, label, badge));
  }
  bar.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const i = avail.findIndex(([k]) => k === cur);
    curTab = avail[(i + d + avail.length) % avail.length][0];
    render();
    root.querySelector('.insp-tabs .active')?.focus();
  });
  slidePill(bar, 'insp');
  return h('div', {}, header, avail.length > 1 ? bar : null, pane);
}

// ---------------------------------------------------------------- shared slider with live value + reset
function slider(w, path, label, min, max, step, def, unit = '', { rerender = false } = {}) {
  const val = h('span', { class: 'slider-val' });
  const cur = () => getPath(findWidget(w.id) || w, path) ?? def;
  const show = () => (val.textContent = `${Math.round(cur() * 100) / 100}${unit}`);
  const r = h('input', { type: 'range', min, max, step, value: cur(), 'data-unit': unit });
  r._get = cur;
  r.addEventListener('input', () => { edit(w, path, parseFloat(r.value), { rerender }); show(); });
  r.addEventListener('dblclick', () => { edit(w, path, undefined, { rerender }); r.value = def; show(); });
  show();
  return h('div', { class: 'field slide' }, h('span', {}, label), h('div', { class: 'row' }, r, val));
}
function resetBtn(w, keys, label = 'Reset') {
  return h('button', { class: 'reset-btn', onclick: () => {
    mutate(() => { const st = findWidget(w.id).style; for (const k of keys) delete st[k]; }, { source: 'inspector' });
    render();
  } }, '↺ ' + label);
}
function subhead(text) { return h('div', { class: 'subhead' }, text); }

// ---------------------------------------------------------------- Content: text
function textSection(w) {
  const t = w.type;
  const st = w.style || (w.style = {});
  const what = t === 'panel' ? 'Title' : t === 'label' ? 'Text' : t === 'image' ? 'Caption (optional)' : 'Label';
  const body = [];
  if (!LABEL_FIRST.includes(t)) body.push(field(what, text(w, 'label', { area: t === 'label' })));
  if (t === 'label') body.push(h('div', { class: 'hint keep' }, 'Tap $( ) to put a live Companion value in the text.'));
  body.push(field('Typeface', select(w, 'style.font', FONT_NAMES.map((f) => [f, f[0].toUpperCase() + f.slice(1)]))));
  body.push(h('div', { class: 'type-row' },
    h('label', { class: 'field' }, h('span', {}, 'Size'), number(w, 'style.fontSize', { min: 6, max: 300 })),
    h('label', { class: 'field' }, h('span', {}, 'Color'), color(w, 'style.fg')),
    field('Weight', flags(w, ['style.bold', 'format_bold', 'Bold'], ['style.italic', 'format_italic', 'Italic'], ['style.uppercase', 'text_fields', 'All capitals']))));
  const full = t === 'button' || t === 'label';
  const across = () => iconSeg(w, 'style.align', [['left', 'format_align_left', 'Left'], ['center', 'format_align_center', 'Center'], ['right', 'format_align_right', 'Right']]);
  if (full) body.push(field('Where it sits', across(), iconSeg(w, 'style.valign', [['top', 'vertical_align_top', 'Top'], ['middle', 'vertical_align_center', 'Middle'], ['bottom', 'vertical_align_bottom', 'Bottom']])));
  else if (t === 'panel') body.push(field('Where it sits', across()));
  if (full) {
    const keys = ['labelX', 'labelY', 'labelScale', 'labelRotate', 'letterSpacing', 'lineHeight', 'labelOpacity', 'textOutline', 'textOutlineColor', 'textShadow', 'labelBg', 'labelBgColor', 'labelBgOpacity'];
    body.push(more(w, 'Position and effects', keys.map((k) => 'style.' + k),
      slider(w, 'style.labelX', 'Left / right', -50, 50, 1, 0, '%'),
      slider(w, 'style.labelY', 'Up / down', -50, 50, 1, 0, '%'),
      slider(w, 'style.labelScale', 'Scale', 0.25, 3, 0.05, 1, '×'),
      slider(w, 'style.labelRotate', 'Rotation', -180, 180, 1, 0, '°'),
      slider(w, 'style.letterSpacing', 'Letter gap', -3, 20, 0.5, 0, 'px'),
      slider(w, 'style.lineHeight', 'Line height', 0.7, 2, 0.05, 1.12, ''),
      slider(w, 'style.labelOpacity', 'Opacity', 0.1, 1, 0.05, 1),
      field('Outline: color and width', color(w, 'style.textOutlineColor'), number(w, 'style.textOutline', { min: 0, max: 12, step: 0.5, placeholder: 'None' })),
      check(w, 'style.textShadow', 'Shadow behind the text'),
      check(w, 'style.labelBg', 'Box behind the text', { rerender: true }),
      st.labelBg ? field('Box color and opacity', color(w, 'style.labelBgColor'), range(w, 'style.labelBgOpacity', 0, 1, 0.05)) : null,
      resetBtn(w, keys, 'Reset these')));
  }
  return section('Text', true, ...body);
}

// ---------------------------------------------------------------- Content: icon
function iconSection(w) {
  const st = w.style || (w.style = {});
  const body = [field('Icon', iconField(w, 'icon'))];
  if (w.icon) {
    body.push(field('Placement', seg(w, 'style.iconPos', [['above', 'Above'], ['below', 'Below'], ['left', 'Left'], ['right', 'Right'], ['behind', 'Behind']], { rerender: true })));
    body.push(slider(w, 'style.iconSize', 'Size', 8, 240, 1, 34, 'px'));
    body.push(field('Color', color(w, 'style.iconColor', st.fg || '#ffffff'), h('button', { title: 'Use the text color', onclick: () => edit(w, 'style.iconColor', undefined, { rerender: true }) }, 'Same as text')));
    body.push(slider(w, 'style.iconX', 'Left / right', -50, 50, 1, 0, '%'), slider(w, 'style.iconY', 'Up / down', -50, 50, 1, 0, '%'));
    body.push(slider(w, 'style.iconRotate', 'Rotation', -180, 180, 1, 0, '°'), slider(w, 'style.iconOpacity', 'Opacity', 0.05, 1, 0.05, 1));
    if ((st.iconPos || 'above') !== 'behind') body.push(slider(w, 'style.iconGap', 'Gap to text', 0, 60, 1, ['left', 'right'].includes(st.iconPos) ? 8 : 2, 'px'));
    body.push(resetBtn(w, ['iconPos', 'iconSize', 'iconColor', 'iconX', 'iconY', 'iconRotate', 'iconOpacity', 'iconGap'], 'Reset icon'));
  }
  return section({ title: 'Icon', note: () => (findWidget(w.id)?.icon ? 'On' : 'None') }, !!w.icon, ...body);
}

// ---------------------------------------------------------------- Content: background image
/** Open the file picker and put the chosen picture on a widget (used right after adding an Image). */
export function chooseImage(w) {
  if (!w) return;
  const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try {
      const url = await fileToDataURL(file.files[0], w.type === 'image' ? 1600 : 600);
      mutate(() => { const t = findWidget(w.id); if (t) t.style.image = url; }, { source: 'image' });
      render();
    } catch { toast('Could not read that image', 'error'); }
    file.remove();
  });
  document.body.append(file);
  file.click();
}

function imageSection(w) {
  const st = w.style || (w.style = {});
  const isImg = w.type === 'image';
  const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { edit(w, 'style.image', await fileToDataURL(file.files[0], isImg ? 1600 : 600), { rerender: true }); } catch { toast('Could not read that image', 'error'); }
  });
  const btns = [h('button', { onclick: () => file.click() }, st.image ? 'Replace image…' : 'Add image…'), file];
  if (st.image) btns.push(h('button', { class: 'danger', onclick: () => edit(w, 'style.image', undefined, { rerender: true }) }, 'Remove'));
  const body = [h('div', { class: 'row' }, ...btns)];
  if (st.image) {
    body.push(field('Fit', seg(w, 'style.imageFit', [['cover', 'Fill'], ['contain', 'Fit'], ['fill', 'Stretch']])));
    body.push(slider(w, 'style.imageScale', 'Size', 0.1, 4, 0.05, 1, '×'));
    body.push(slider(w, 'style.imageX', 'Left / right', -100, 100, 1, 0, '%'), slider(w, 'style.imageY', 'Up / down', -100, 100, 1, 0, '%'));
    body.push(slider(w, 'style.imageRotate', 'Rotation', -180, 180, 1, 0, '°'), slider(w, 'style.imageOpacity', 'Opacity', 0.05, 1, 0.05, 1));
    body.push(resetBtn(w, ['imageScale', 'imageX', 'imageY', 'imageRotate', 'imageOpacity'], 'Reset image'));
  } else body.push(h('div', { class: 'hint' }, isImg ? 'Upload a picture or logo, or paste its web address below.' : 'A logo or picture behind the text and icon.'));
  if (isImg) {
    // a picture from the web (or another device on the network) instead of an upload
    const url = h('input', { placeholder: 'https://…/logo.png', value: st.image && !String(st.image).startsWith('data:') ? st.image : '' });
    url.addEventListener('change', () => {
      const v = url.value.trim();
      if (!v) return;
      edit(w, 'style.image', /^(https?:|data:)/i.test(v) ? v : 'http://' + v, { rerender: true });
    });
    body.splice(1, 0, field('Or a web address', url));
  }
  return section({ title: isImg ? 'Image' : 'Background picture', note: () => (st.image ? 'On' : 'None') }, isImg, ...body);
}

// ---------------------------------------------------------------- icon field
function iconField(w, path, { rerender = true } = {}) {
  const val = getPath(w, path) || '';
  const prev = iconPreview(val);
  const input = h('input', { value: val, placeholder: 'emoji or text' });
  input.addEventListener('input', () => { edit(w, path, input.value); prev.replaceWith(iconPreview(input.value)); });
  const choose = h('button', { onclick: (e) => { e.preventDefault(); iconPicker(choose, (v) => edit(w, path, v, { rerender })); } }, 'Choose…');
  const wrap = h('div', { class: 'icon-field' }, prev, input, choose);
  if (val) wrap.append(h('button', { title: 'Remove icon', onclick: () => edit(w, path, '', { rerender }) }, '✕'));
  return wrap;
}

// ---------------------------------------------------------------- hold to run
function holdControls(w) {
  const hold = w.holdToRun || {};
  const out = [check(w, 'holdToRun.enabled', 'Must be held down, not just tapped', { rerender: true }),
    h('div', { class: 'hint' }, 'Prevents accidental taps: the actions only run once the button has been held for the set time. Letting go early cancels.')];
  if (!hold.enabled) return out;
  if (hold.ms == null) hold.ms = 1000;
  out.push(slider(w, 'holdToRun.ms', 'Hold time', 200, 5000, 100, 1000, ' ms'));
  const cards = h('div', { class: 'hold-styles' });
  for (const [k, label, icon] of HOLD_STYLES) {
    cards.append(h('button', { class: (hold.style || 'ring') === k ? 'active' : '', onclick: (e) => { e.preventDefault(); edit(w, 'holdToRun.style', k, { rerender: true }); setTimeout(() => previewHold(w.id), 80); } },
      h('span', { class: 'material-icons' }, icon), label));
  }
  out.push(field('Progress animation', cards));
  out.push(field('Progress color', color(w, 'holdToRun.color', '#ffffff')));
  out.push(h('div', { class: 'row wrap' }, check(w, 'holdToRun.countdown', 'Show countdown', { defTrue: true }), check(w, 'holdToRun.tag', 'Show “hold” badge', { defTrue: true, rerender: true })));
  out.push(h('button', { onclick: (e) => { e.preventDefault(); previewHold(w.id); } }, h('span', { class: 'material-icons', style: { fontSize: '16px', verticalAlign: '-3px', marginRight: '4px' } }, 'play_arrow'), 'Preview on the canvas'));
  return out;
}

// ---------------------------------------------------------------- actions (buttons)
// What a tap can do, by what it acts on. [heading, [[type, name, icon]]]
const ACTION_GROUPS = [
  ['Companion', [
    ['press', 'Press a button', 'touch_app'],
    ['hold', 'Hold a button down', 'pan_tool_alt'],
    ['rotate-left', 'Turn a button left', 'rotate_left'],
    ['rotate-right', 'Turn a button right', 'rotate_right'],
    ['step', 'Jump a button to a step', 'low_priority'],
  ]],
  ['Variables', [
    ['setVar', 'Set a variable', 'data_object'],
    ['toggleVar', 'Flip between two values', 'swap_horiz'],
  ]],
  ['This dashboard', [
    ['page', 'Go to another page', 'web'],
    ['lock', 'Lock or unlock screens', 'lock'],
    ['delay', 'Wait a moment', 'hourglass_empty'],
  ]],
  ['Camera', [
    ['ptzRecall', 'Go to a preset', 'videocam'],
    ['ptzMove', 'Move while held', 'control_camera'],
    ['ptzStore', 'Save a preset', 'save'],
    ['ptzAutoFocus', 'Auto focus', 'center_focus_strong'],
  ]],
];
const actionName = (t) => ACTION_GROUPS.flatMap(([, l]) => l).find(([v]) => v === t)?.[1] || t;
/** What a list of actions does, in a few words. */
const actionsNote = (acts, none) => (!acts?.length ? none : acts.length > 1 ? `${acts.length} actions` : acts[0].type === 'press' ? `Presses ${locName(acts[0].loc)}` : actionName(acts[0].type));
const PTZ_MOVES = [['up', 'Tilt up'], ['down', 'Tilt down'], ['left', 'Pan left'], ['right', 'Pan right'], ['upleft', 'Up-left'], ['upright', 'Up-right'], ['downleft', 'Down-left'], ['downright', 'Down-right'], ['zoomIn', 'Zoom in'], ['zoomOut', 'Zoom out'], ['focusNear', 'Focus near'], ['focusFar', 'Focus far']];
// ---------------------------------------------------------------- Option Pop-Up (buttons)
// Tapping the button asks which option to run; each option has its own list of actions.
// ---------------------------------------------------------------- button: Function tab
// Laid out in the order things happen on a tap:
//   1. When tapped — run actions, or show an option pop-up (with a one-line summary of the whole flow)
//   2. Safety — hold to run, "Are you sure?"
//   3. Option Pop-Up — the question and options (pop-up mode only)
//   4. Actions — or one section per option
function setPopup(w, on) {
  mutate(() => {
    const fw = findWidget(w.id);
    fw.choices ||= {};
    fw.choices.enabled = on;
    if (on && !fw.choices.options?.length) {
      // start with two options; the first keeps the button's current actions
      fw.choices.options = [
        { id: uid('o'), label: 'Option 1', actions: clone(fw.actions || []) },
        { id: uid('o'), label: 'Option 2', actions: [] },
      ];
    }
  }, { source: 'inspector' });
  render();
}
function buttonFunction(w) {
  const popup = !!w.choices?.enabled;
  const mode = h('div', { class: 'seg' }, ...[[false, 'Just do it'], [true, 'Ask which one']].map(([on, l]) => h('button', { type: 'button', class: popup === on ? 'active' : '', title: on ? 'A pop-up lets the operator pick from options, each with its own actions' : 'The same thing every time', onclick: () => { if (popup !== on) setPopup(w, on); } }, l)));
  const guarded = popup || w.confirm || w.holdToRun?.enabled;
  const out = [section({ title: 'When tapped', note: () => { const x = findWidget(w.id) || w; return x.choices?.enabled ? `Asks: ${x.choices.options?.length || 0} options` : actionsNote(x.actions, 'Nothing yet'); } }, true,
    mode, guarded ? tapFlow(w) : null, ...(popup ? popupBody(w) : actionList(w, 'actions', { empty: 'Nothing happens yet: this button only shows its text.' })))];
  if (popup) out.push(...(w.choices.options || []).map((o, i) => optionSection(w, i)));
  out.push(safetySection(w));
  return out;
}
/** A one-line picture of what a tap does, e.g.  Tap → Hold 1 s → “Which camera?” (3) → Are you sure? → Run */
function tapFlow(w) {
  const steps = [['touch_app', 'Tap']];
  if (w.holdToRun?.enabled) steps.push(['timer', `Hold ${(Math.max(150, +w.holdToRun.ms || 1000) / 1000).toFixed(1).replace(/\.0$/, '')} s`]);
  if (w.choices?.enabled) steps.push(['list', `Pick 1 of ${w.choices.options?.length || 0}`]);
  if (w.confirm) steps.push(['help_outline', 'Are you sure?']);
  const n = w.choices?.enabled ? null : (w.actions || []).length;
  steps.push(['play_arrow', n == null ? 'That option’s actions' : n ? `${n} action${n === 1 ? '' : 's'}` : 'Nothing yet']);
  const flow = h('div', { class: 'tap-flow' });
  steps.forEach(([icon, label], i) => {
    if (i) flow.append(h('span', { class: 'material-icons tap-arrow' }, 'chevron_right'));
    flow.append(h('span', { class: 'tap-step' }, h('span', { class: 'material-icons' }, icon), label));
  });
  return flow;
}
function safetyControls(w) {
  const popup = !!w.choices?.enabled;
  const body = [check(w, 'confirm', popup ? 'Ask “Are you sure?” after an option is picked' : 'Ask “Are you sure?” first', { rerender: true })];
  if (w.confirm) body.push(field('The question', text(w, 'confirmText', { placeholder: popup ? 'Run “Option name”?' : `Run “${w.label || 'Label'}”?` })));
  return [...body, ...holdControls(w)];
}
function safetySection(w) {
  const note = () => { const x = findWidget(w.id) || w; return [x.confirm && 'Asks first', x.holdToRun?.enabled && 'Hold to run'].filter(Boolean).join(', ') || 'Runs right away'; };
  return section({ title: 'Safety', note }, false, ...safetyControls(w));
}
function popupBody(w) {
  const opts = w.choices?.options || [];
  return [
    field('The question it asks', text(w, 'choices.title', { varBtn: false, placeholder: w.label || 'Choose an option' })),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'ib', onclick: () => {
        const id = uid('o');
        openNext = 'option ' + id; // a new one opens, ready to set up
        mutate(() => { const fw = findWidget(w.id); (fw.choices.options ||= []).push({ id, label: `Option ${fw.choices.options.length + 1}`, actions: [] }); }, { source: 'inspector' });
        render();
      } }, ic('add'), 'Add an option'),
      h('button', { type: 'button', class: 'ib', title: 'See the pop-up as operators will (nothing runs)', disabled: !opts.length, onclick: async () => {
        const fw = findWidget(w.id);
        const i = await choiceDialog(fw.choices.title || fw.label || 'Choose an option', fw.choices.options.map((o) => ({ label: o.label, color: o.color })));
        toast(i == null ? 'Cancelled: nothing would run' : `“${fw.choices.options[i].label}” would run ${fw.choices.options[i].actions?.length || 0} action(s)`);
      } }, ic('visibility'), 'Preview')),
    h('div', { class: 'hint keep' }, opts.length ? 'Each option has its own actions below.' : 'Add at least one option: until then, the button runs nothing.'),
  ];
}
function optionSection(w, i) {
  const o = w.choices.options[i];
  const n = w.choices.options.length;
  const move = (d, icon, tip) => h('button', { type: 'button', class: 'icon-btn', title: tip, 'aria-label': tip, disabled: i + d < 0 || i + d >= n, onclick: () => {
    mutate(() => { const os = findWidget(w.id).choices.options; const [x] = os.splice(i, 1); os.splice(i + d, 0, x); }, { source: 'inspector' });
    render();
  } }, ic(icon));
  const remove = h('button', { type: 'button', class: 'icon-btn danger-ghost', title: 'Remove this option', 'aria-label': 'Remove this option', onclick: async () => {
    if (o.actions?.length && !(await confirmDialog(`Remove “${o.label || 'this option'}” and its ${o.actions.length} action(s)?`, 'Remove', true))) return;
    mutate(() => findWidget(w.id).choices.options.splice(i, 1), { source: 'inspector' });
    render();
  } }, ic('delete'));
  const top = [
    h('div', { class: 'name-row' }, field('Name on its button', text(w, `choices.options.${i}.label`, { varBtn: false, placeholder: `Option ${i + 1}` })),
      h('label', { class: 'field' }, h('span', {}, 'Color'), color(w, `choices.options.${i}.color`, '#334155'))),
  ];
  const sec = actionSection(w, { path: `choices.options.${i}.actions`, title: o.label || `Option ${i + 1}`, icon: 'radio_button_checked', key: `option ${o.id || i}`, empty: 'Nothing happens for this option yet.', top, open: n <= 2 });
  sec.querySelector('.insp-body').append(h('div', { class: 'foot-tools' }, move(-1, 'arrow_upward', 'Move up'), move(1, 'arrow_downward', 'Move down'), h('span', { class: 'grow' }), o.color ? h('button', { type: 'button', class: 'linkish', onclick: () => edit(w, `choices.options.${i}.color`, undefined, { rerender: true }) }, 'Standard color') : null, remove));
  return sec;
}

// ---------------------------------------------------------------- Switch
function switchSection(w) {
  const sw = w.switch || (w.switch = {});
  const now = h('div', { class: 'sw-now' });
  const showNow = () => {
    const fw = findWidget(w.id) || w;
    const ref = fw.switch?.var;
    if (!ref) { now.textContent = 'No variable: each screen remembers which side it was last switched to.'; return; }
    const v = varValue(ref);
    const el = document.querySelector(`#canvas .w[data-id="${w.id}"]`);
    const on = el ? switchState(el) : null;
    now.innerHTML = '';
    now.append('Now: ', h('code', {}, v == null || v === '' ? '(no value yet)' : String(v)), ' → ', h('b', { class: on ? 'sw-now-on' : 'sw-now-off' }, on == null ? '—' : on ? (fw.switch.onLabel || 'ON') : (fw.switch.offLabel || 'OFF')));
  };
  showNow();
  liveUpdaters.push(showNow);
  const x = () => (findWidget(w.id) || w).switch || {};
  return h('div', {},
    actionSection(w, { path: 'onActions', title: 'When switched on', empty: 'Nothing happens yet, e.g. press a Companion button.' }),
    actionSection(w, { path: 'offActions', title: 'When switched off', empty: 'Nothing happens yet.' }),
    section({ title: 'Show the real state', note: () => x().var || 'Not linked' }, false,
      h('div', { class: 'hint keep' }, 'Link a variable and the switch always shows what’s really happening, even when something else changes it.'),
      field('Variable', varField(w, 'switch.var')),
      field('It’s on when the value is', text(w, 'switch.onValue', { varBtn: false, placeholder: 'any “on” value (1, true, on)' })),
      now),
    section({ title: 'Names and direction', note: () => `${x().offLabel || 'OFF'} / ${x().onLabel || 'ON'}` }, false,
      h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', {}, 'Off side'), text(w, 'switch.offLabel', { varBtn: false, placeholder: 'OFF' })),
        h('label', { class: 'field' }, h('span', {}, 'On side'), text(w, 'switch.onLabel', { varBtn: false, placeholder: 'ON' }))),
      check(w, 'switch.showLabels', 'Show the names', { defTrue: true }),
      field('Direction', seg(w, 'switch.orientation', [['auto', 'Auto'], ['horizontal', 'Across'], ['vertical', 'Up and down']]))),
    section({ title: 'Safety', note: () => (x().confirm ? 'Asks first' : 'Switches right away') }, false, check(w, 'switch.confirm', 'Ask “Are you sure?” first')));
}

function actionList(w, path, { empty = 'Nothing happens yet.', hint = 'These run from top to bottom.' } = {}) {
  if (!Array.isArray(getPath(w, path))) setPath(w, path, []);
  const acts = getPath(w, path);
  const live = () => getPath(findWidget(w.id), path) || [];
  const list = h('div', { class: 'action-list' });
  acts.forEach((a, i) => list.append(actionCard(w, a, i, path)));
  // drag an action by its side grip to change the order
  makeSortable(list, (from, to) => {
    mutate(() => { const as = getPath(findWidget(w.id), path); const [x] = as.splice(from, 1); as.splice(to, 0, x); }, { source: 'inspector' });
    render();
  });
  if (!acts.length) list.append(h('div', { class: 'hint keep' }, empty));
  const addType = (type) => {
    const all = [...(w.actions || []), ...(w.onActions || []), ...(w.offActions || [])];
    const prev = [...all].reverse().find((a) => a.loc);
    mutate(() => { const fw = findWidget(w.id); if (!Array.isArray(getPath(fw, path))) setPath(fw, path, []); getPath(fw, path).push({ type, loc: { ...(prev?.loc || { page: 1, row: 0, col: 0 }) } }); }, { source: 'inspector' });
    render();
  };
  const add = h('button', { type: 'button', class: 'ib', 'aria-haspopup': 'menu', onclick: () => {
    const r = add.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, ACTION_GROUPS.flatMap(([g, l], i) => [i ? '-' : null, { header: g }, ...l.filter(([v]) => v !== 'ptzMove' || path === 'actions').map(([v, label, icon]) => ({ label, icon, onClick: () => addType(v) }))]));
  } }, ic('add'), acts.length ? 'Add another' : 'Add an action');
  const test = h('button', { type: 'button', class: 'ib', title: 'Run every action now', onclick: async () => {
    for (const a of live()) {
      if (a.type === 'page') { toast('(page change skipped while editing)'); continue; }
      if (a.type === 'lock') { toast('(screen lock skipped while testing)'); continue; }
      if (a.type === 'delay') { await new Promise((r) => setTimeout(r, Math.min(5000, parseInt(a.ms, 10) || 0))); continue; }
      if (actionHasLoc(a) && !['setVar', 'toggleVar'].includes(a.type)) await sendAction({ type: a.type === 'hold' ? 'press' : a.type, loc: a.loc, step: a.step });
    }
    toast('Test sent');
  } }, ic('play_arrow'), 'Try it');
  return [list, h('div', { class: 'row' }, add, acts.length ? test : null), acts.length > 1 ? h('div', { class: 'hint keep' }, hint) : null];
}
function actionSection(w, { path = 'actions', title = 'When tapped', key, icon, empty, top = [], open = true, none = 'Nothing yet' } = {}) {
  const body = [...top, ...actionList(w, path, { empty })];
  // (an NDI video's tap actions keep their safety here; buttons have their own Safety section)
  if (path === 'actions' && w.type !== 'button' && w.actions?.length) body.push(subhead('Safety'), ...safetyControls(w));
  return section({ title, key, icon, note: () => actionsNote(getPath(findWidget(w.id) || w, path), none) }, open, ...body);
}

/**
 * Drag-to-reorder for a list of cards: grab a card's .drag-grip and move it; the other cards slide
 * out of the way, and onMove(from, to) is called on release. Works with mouse, pen and touch, and
 * scrolls the panel when dragging near its top or bottom edge.
 */
function makeSortable(list, onMove) {
  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.drag-grip');
    if (!grip || !list.contains(grip) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const card = grip.closest('.action-card');
    const cards = [...list.children].filter((c) => c.querySelector('.drag-grip'));
    const from = cards.indexOf(card);
    if (from < 0 || cards.length < 2) return;
    e.preventDefault();
    const rects = cards.map((c) => c.getBoundingClientRect());
    const gap = rects[1].top - rects[0].bottom;
    const step = rects[from].height + gap; // how far the others move to make room
    const scroller = root;
    const startY = e.clientY, startScroll = scroller.scrollTop;
    let lastY = startY, to = from, raf = 0;
    card.classList.add('dragging-card');
    list.classList.add('sorting');
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const update = () => {
      const dy = lastY - startY + (scroller.scrollTop - startScroll);
      card.style.transform = `translateY(${dy}px)`;
      const mid = rects[from].top + rects[from].height / 2 + dy;
      to = rects.reduce((n, r, i) => (i !== from && mid > r.top + r.height / 2 ? n + 1 : n), 0);
      cards.forEach((c, i) => {
        if (i === from) return;
        const shift = from < to && i > from && i <= to ? -step : from > to && i >= to && i < from ? step : 0;
        c.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    // keep scrolling while held near the panel's edge
    const edge = () => {
      const r = scroller.getBoundingClientRect();
      const d = lastY < r.top + 50 ? -(r.top + 50 - lastY) : lastY > r.bottom - 50 ? lastY - (r.bottom - 50) : 0;
      if (d) { scroller.scrollTop += Math.max(-18, Math.min(18, d / 3)); update(); }
      raf = requestAnimationFrame(edge);
    };
    raf = requestAnimationFrame(edge);
    const onMoveEv = (ev) => { lastY = ev.clientY; update(); };
    const done = () => {
      cancelAnimationFrame(raf);
      grip.removeEventListener('pointermove', onMoveEv);
      grip.removeEventListener('pointerup', done);
      grip.removeEventListener('pointercancel', done);
      card.classList.remove('dragging-card');
      list.classList.remove('sorting');
      cards.forEach((c) => (c.style.transform = ''));
      if (to !== from) onMove(from, to);
    };
    grip.addEventListener('pointermove', onMoveEv);
    grip.addEventListener('pointerup', done);
    grip.addEventListener('pointercancel', done);
  });
}

function actionCard(w, a, i, base = 'actions') {
  const p = `${base}.${i}`;
  const n = getPath(w, base).length;
  const listOf = () => getPath(findWidget(w.id), base);
  const typeSel = h('select', { 'aria-label': 'What this step does' }, ...ACTION_GROUPS.map(([g, l]) => h('optgroup', { label: g }, ...l.filter(([v]) => v !== 'ptzMove' || base === 'actions').map(([v, name]) => h('option', { value: v }, name)))));
  typeSel.value = a.type;
  typeSel.addEventListener('change', () => edit(w, `${p}.type`, typeSel.value, { rerender: true }));
  // up / down buttons, alongside dragging by the side grip
  const move = (d, icon, tip) => h('button', { class: 'move-btn', title: tip, disabled: i + d < 0 || i + d >= n, onclick: (e) => {
    e.preventDefault();
    mutate(() => { const as = listOf(); const [x] = as.splice(i, 1); as.splice(i + d, 0, x); }, { source: 'inspector' });
    render();
  } }, h('span', { class: 'material-icons' }, icon));
  const body = [h('div', { class: 'action-head' }, n > 1 ? h('span', { class: 'num' }, String(i + 1)) : null, typeSel,
    h('button', { type: 'button', class: 'icon-btn danger-ghost', title: 'Remove this action', 'aria-label': 'Remove this action', onclick: () => { mutate(() => listOf().splice(i, 1)); render(); } }, ic('close')))];
  // down the left side, in one column: ↑ button at the top, the grip to drag in the middle, ↓ button at the bottom
  // (only when there's something to reorder; the arrows are buttons, only the grip drags)
  if (n > 1) body.unshift(h('div', { class: 'action-rail' },
    move(-1, 'keyboard_arrow_up', 'Move up'),
    h('span', { class: 'drag-grip', title: 'Drag to change the order' }, h('span', { class: 'material-icons' }, 'drag_indicator')),
    move(1, 'keyboard_arrow_down', 'Move down')));
  if (['press', 'hold', 'rotate-left', 'rotate-right', 'step'].includes(a.type)) body.push(locEditor(w, `${p}.loc`, { test: a.type === 'hold' || a.type === 'step' ? 'press' : a.type }));
  if (a.type === 'step') body.push(field('Step number', number(w, `${p}.step`, { min: 1 })));
  if (a.type === 'setVar' || a.type === 'toggleVar') {
    body.push(field('Custom variable', text(w, `${p}.varName`, { varBtn: false, placeholder: 'e.g. scene' })));
    body.push(field(a.type === 'setVar' ? 'Set it to' : 'First value (on)', text(w, `${p}.value`)));
    if (a.type === 'toggleVar') body.push(field('Second value (off)', text(w, `${p}.value2`)));
    body.push(check(w, `${p}.thenPress`, 'Then press a Companion button', { rerender: true }));
    if (a.thenPress) body.push(locEditor(w, `${p}.loc`));
  }
  if (a.type === 'page') {
    if (a.targetPage === undefined) a.targetPage = S.dashboard.pages[0].id; // a brand-new action starts on the first page
    // "Choose a page…" = none yet (the Home screen layout's page buttons start like this)
    body.push(field('Page', select(w, `${p}.targetPage`, [['', 'Choose a page…'], ...pagesInOrder().map((pg) => [pg.id, pageLabel(pg)])])));
  }
  if (a.type === 'delay') body.push(field('Wait (milliseconds)', number(w, `${p}.ms`, { min: 0, step: 50, placeholder: '500' })));
  if (a.type === 'lock') {
    if (!a.lockMode) a.lockMode = 'lock';
    if (!a.screen) a.screen = 'this';
    body.push(field('Do', select(w, `${p}.lockMode`, [['lock', 'Lock'], ['unlock', 'Unlock'], ['toggle', 'Lock if unlocked, unlock if locked']])));
    body.push(field('Which screens', lockTargetSelect(w, `${p}.screen`)));
    body.push(h('div', { class: 'hint' }, S.locks?.pinLength
      ? 'A locked screen shows a lock screen and asks for the lock PIN before anyone can use it.'
      : '⚠ There’s no lock PIN yet — set one in Settings → PINs or the ☰ menu (Screen lock), or this won’t lock anything.'));
  }
  if (a.type?.startsWith('ptz')) {
    body.push(field('NDI camera', ndiSourceSelect(w, `${p}.source`)));
    if (a.type === 'ptzRecall' || a.type === 'ptzStore') body.push(field('Preset number (0 to 99)', number(w, `${p}.preset`, { min: 0, max: 99, placeholder: '0' })));
    if (a.type === 'ptzRecall') body.push(field('Move speed', range(w, `${p}.speed`, 0.05, 1, 0.05)));
    if (a.type === 'ptzMove') {
      body.push(field('Direction', select(w, `${p}.move`, PTZ_MOVES)));
      body.push(field('Speed', range(w, `${p}.speed`, 0.05, 1, 0.05)));
      body.push(h('div', { class: 'hint' }, 'The camera moves while the button is held and stops when the finger lifts.'));
    }
    if (a.type === 'ptzStore') body.push(h('div', { class: 'hint' }, 'Saves the camera’s current position into this preset — consider ticking “Ask Are you sure?” below.'));
  }
  if (a.type === 'rotate-left' || a.type === 'rotate-right') body.push(h('div', { class: 'hint' }, 'The Companion button must have “Enable rotary actions” turned on.'));
  return h('div', { class: 'action-card' }, ...body);
}

// ---------------------------------------------------------------- which screens to lock (Lock / unlock action)
function lockTargetSelect(w, path) {
  const cur = getPath(w, path) || 'this';
  const base = [['this', 'This screen (the one tapped)'], ['others', 'Every other screen'], ['all', 'All screens']];
  const sel = h('select', {}, ...base.map(([v, l]) => h('option', { value: v }, l)));
  if (!base.some(([v]) => v === cur)) sel.append(h('option', { value: cur }, 'A named screen'));
  sel.value = cur;
  sel.addEventListener('change', () => edit(w, path, sel.value));
  api('/api/screens').then((r) => {
    const devs = r.devices || [];
    if (!devs.length) return;
    [...sel.querySelectorAll('option')].slice(base.length).forEach((o) => o.remove());
    const grp = h('optgroup', { label: 'One screen' }, ...devs.map((d) => h('option', { value: d.device }, d.connected ? d.name : `${d.name} (not connected now)`)));
    sel.append(grp);
    if (!base.some(([v]) => v === cur) && !devs.some((d) => d.device === cur)) grp.append(h('option', { value: cur }, 'A screen that isn’t connected'));
    sel.value = cur;
  }).catch(() => {});
  return sel;
}

// ---------------------------------------------------------------- NDI source picker (shared)
function ndiSourceSelect(w, path) {
  const cur = getPath(w, path) || '';
  const sel = h('select', {}, h('option', { value: cur }, cur || 'Loading…'));
  sel.addEventListener('change', () => edit(w, path, sel.value, { rerender: true }));
  api('/api/ndi/status').then((n) => {
    sel.innerHTML = '';
    sel.append(h('option', { value: '' }, n.library ? '— choose a camera —' : 'NDI not installed'));
    for (const src of n.sources.filter((x) => !x.test)) sel.append(h('option', { value: src.id }, src.name));
    if (cur && !n.sources.some((x) => x.id === cur)) sel.append(h('option', { value: cur }, `${cur} (not seen right now)`));
    sel.value = cur;
  }).catch(() => {});
  return sel;
}

// ---------------------------------------------------------------- PTZ joystick / rocker
function ptzSection(w) {
  const t = w.type;
  w.ptz ||= {};
  const p = w.ptz;
  const target = p.target || 'ndi';
  const body = [choices(target, [
    ['ndi', 'videocam', 'Move an NDI camera', 'Straight to the camera, any speed'],
    ['buttons', 'grid_view', 'Hold Companion buttons', 'One for each direction'],
    ['vars', 'data_object', 'Set Companion variables', 'Speeds, for your own triggers'],
  ], (v) => edit(w, 'ptz.target', v, { rerender: true }))];
  if (t === 'zoom') body.unshift(field('Moves the', seg(w, 'ptz.function', [['zoom', 'Zoom'], ['focus', 'Focus']], { rerender: true })));
  if (target === 'ndi') {
    body.push(field('Camera', ndiSourceSelect(w, 'ptz.source')));
    const st = h('div', { class: 'ndi-status' });
    const upd = () => {
      const s = p.source ? ptzStatus.get(findWidget(w.id)?.ptz?.source) : null;
      st.className = 'ndi-status' + (s === 'ptz-ready' ? '' : ' bad');
      st.textContent = !p.source ? 'Pick the camera to control.' : s === 'ptz-ready' ? '✓ Camera accepts PTZ control over NDI.' : s === 'ptz-unsupported' ? 'This NDI source doesn’t offer PTZ control. Use the Companion options instead.' : s === 'nolib' ? 'NDI isn’t installed on the dashboard computer.' : 'Connecting to the camera…';
    };
    liveUpdaters.push(upd);
    upd();
    body.push(st);
  }
  if (target === 'vars') {
    if (t === 'joystick') {
      body.push(h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', {}, 'Pan variable'), text(w, 'ptz.panVar', { varBtn: false })),
        h('label', { class: 'field' }, h('span', {}, 'Tilt variable'), text(w, 'ptz.tiltVar', { varBtn: false }))));
    } else body.push(field('Custom variable', text(w, 'ptz.varName', { varBtn: false })));
    body.push(field('Value at full speed', number(w, 'ptz.varScale', { min: 1, max: 1000 })));
    body.push(h('div', { class: 'hint' }, t === 'joystick'
      ? 'Right / up are positive, left / down negative, 0 when released. Use these variables in your Companion PTZ actions (e.g. a trigger on variable change).'
      : 'Zoom in / near is positive, out / far negative, 0 when released.'));
  }
  if (target === 'buttons') {
    const dirs = t === 'joystick'
      ? [['upLoc', 'Up'], ['downLoc', 'Down'], ['leftLoc', 'Left'], ['rightLoc', 'Right'], ['upleftLoc', 'Up-left (optional)'], ['uprightLoc', 'Up-right (optional)'], ['downleftLoc', 'Down-left (optional)'], ['downrightLoc', 'Down-right (optional)']]
      : [['posLoc', p.function === 'focus' ? 'Focus near' : 'Zoom in'], ['negLoc', p.function === 'focus' ? 'Focus far' : 'Zoom out']];
    body.push(h('div', { class: 'hint' }, 'Each Companion button is held down while the control points that way and released when it moves away or the finger lifts — just like holding the button on a Stream Deck.'));
    for (const [k, label] of dirs) {
      const has = !!p[k];
      body.push(h('div', { class: 'action-card' },
        h('div', { class: 'action-head' }, h('b', {}, label), h('span', { style: { flex: 1 } }),
          has ? h('button', { class: 'danger', onclick: () => edit(w, `ptz.${k}`, undefined, { rerender: true }) }, '✕') : h('button', { onclick: () => edit(w, `ptz.${k}`, { page: 1, row: 0, col: 0 }, { rerender: true }) }, 'Set…')),
        has ? locEditor(w, `ptz.${k}`) : null));
    }
  }
  const D = DEFAULTS[t]?.ptz || {};
  const feel = [slider(w, 'ptz.maxSpeed', 'Top speed', 0.05, 1, 0.05, D.maxSpeed ?? 1),
    slider(w, 'ptz.curve', 'Fine control', 1, 3, 0.1, D.curve ?? 1.6), h('div', { class: 'hint keep' }, 'Higher is gentler near the middle.'),
    slider(w, 'ptz.deadzone', 'Dead zone', 0, 0.4, 0.01, D.deadzone ?? 0.08), h('div', { class: 'hint keep' }, 'How far to push before it moves.')];
  if (t === 'joystick') {
    // switching axes reshapes the widget: round pad for pan+tilt, a slot for single-axis
    const axesSeg = h('div', { class: 'seg' });
    for (const [v, l] of [['both', 'Pan + tilt'], ['pan', 'Pan only'], ['tilt', 'Tilt only']]) {
      axesSeg.append(h('button', { class: (p.axes || 'both') === v ? 'active' : '', onclick: (ev) => {
        ev.preventDefault();
        mutate(() => {
          const t = findWidget(w.id);
          const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
          const long = Math.max(t.w, t.h), short = Math.round(Math.max(90, long * 0.36));
          const [nw, nh] = v === 'both' ? [long, long] : v === 'pan' ? [long, short] : [short, long];
          Object.assign(t, { w: nw, h: nh, x: Math.round(cx - nw / 2), y: Math.round(cy - nh / 2) });
          t.ptz.axes = v;
          t.style ||= {};
          if (v === 'both') t.style.shape = 'circle';
          else if (t.style.shape === 'circle') { t.style.shape = 'rounded'; t.style.radius = 16; }
        }, { source: 'inspector' });
        render();
      } }, l));
    }
    body.push(field('Moves', axesSeg));
    feel.push(check(w, 'ptz.invertPan', 'Swap left and right'), check(w, 'ptz.invertTilt', 'Swap up and down'));
  } else {
    body.push(field('Direction', seg(w, 'ptz.orientation', [['auto', 'Auto'], ['vertical', 'Upright'], ['horizontal', 'Across']])));
    feel.push(check(w, 'ptz.invert', 'Swap directions'));
  }
  body.push(h('div', { class: 'hint' }, 'Safety: the camera stops as soon as the finger lifts — and the dashboard computer also stops it if an iPad disconnects mid-move.'));
  const P = () => (findWidget(w.id) || w).ptz || {};
  return h('div', {},
    section({ title: 'What it moves', note: () => (P().target === 'vars' ? 'Variables' : P().target === 'buttons' ? 'Companion buttons' : P().source || { warn: 'Needs a camera' }) }, true, ...body),
    section({ title: 'Speed and feel', note: () => `Up to ${Math.round((P().maxSpeed ?? 1) * 100)}%` }, false, ...feel));
}

// ---------------------------------------------------------------- auto tracking
function trackSection(w) {
  w.track ||= {};
  const t = w.track;
  const proto = t.proto || 'canon';
  const video = t.video || 'auto';
  const isVideo = w.type === 'track';
  const portDef = { canon: '80', 'visca-udp': '52381', 'visca-tcp': '5678' }[proto];

  // ---- live status, at the top of Camera: is everything working?
  const state = h('div', { class: 'ndi-status' });
  const upd = () => {
    const cur = findWidget(w.id) || w;
    const s = trackStatusOf(cur);
    const c = cur.track || {};
    const lines = [];
    let bad = false;
    if (!c.host) { lines.push('Type the camera’s IP address below.'); bad = true; }
    else if (!s) lines.push('Connecting…');
    else if (s.helper === false) { lines.push('The tracking helper isn’t built on the dashboard computer. Rebuild the app (zsh mac/build.sh), then restart the server.'); bad = true; }
    else if (s.video?.status !== 'live') { lines.push(s.video?.detail || 'Waiting for the camera’s picture…'); bad = true; }
    else {
      if (s.tracking) { lines.push((s.camera?.ok === false ? '' : '✓ ') + (s.text || 'Tracking')); bad = s.camera?.ok === false; }
      else lines.push(`✓ Ready${s.people?.length ? ` — ${s.people.length} ${s.people.length === 1 ? 'person' : 'people'} in view` : ''}`);
      lines.push('Picture: ' + (s.picture?.kind === 'ndi' ? `NDI — ${s.picture.name}${s.picture.found ? ' (found automatically)' : ''}` : s.picture?.kind === 'canon' ? 'the Canon’s own preview' : '—')
        + (s.delay ? ` · ${s.delay.toFixed(2)} s behind` : ''));
    }
    state.replaceChildren(...lines.flatMap((l, i) => (i ? [h('br'), l] : [l])));
    state.className = 'ndi-status' + (bad ? ' bad' : '');
  };
  liveUpdaters.push(upd);
  setTimeout(upd, 400);
  upd();

  // ---- Camera: which camera, and the picture to follow people in
  const videoOpts = [['auto', proto === 'canon' ? 'Automatic (recommended)' : 'Automatic — its NDI picture'], ['ndi', 'An NDI source I pick']];
  if (proto === 'canon') videoOpts.push(['canon', 'The Canon’s own preview']);
  const camera = section('Camera', true,
    h('div', { class: 'hint' }, isVideo
      ? 'In Operate mode, tap a person on the picture to follow them, or press Track to follow whoever is nearest the middle. A framing button reframes the shot. Tracking keeps going until Stop (or the same camera’s NDI joystick moves it).'
      : 'In Operate mode, Track follows whoever is nearest the middle of the shot, and a framing button reframes it. Tracking keeps going until Stop (or the same camera’s NDI joystick moves it).'),
    state,
    field('Camera type', select(w, 'track.proto', [
      ['canon', 'Canon PTZ'],
      ['visca-udp', 'VISCA over IP (UDP)'],
      ['visca-tcp', 'VISCA over TCP'],
    ], { rerender: true })),
    h('div', { class: 'hint' }, 'Canon: CR-N series and other Canon PTZs (no login needed). VISCA over IP (UDP): Sony, BirdDog, Panasonic, newer PTZOptics. VISCA over TCP: PTZOptics and most budget cameras.'),
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, 'IP address'), text(w, 'track.host', { placeholder: '192.168.1.50', varBtn: false })),
      h('label', { class: 'field' }, h('span', {}, 'Port'), number(w, 'track.port', { min: 1, max: 65535, placeholder: portDef }))),
    h('div', { class: 'hint' }, proto === 'canon'
      ? 'Leave Port empty for the usual one. A Canon lets one controller move it at a time: if Companion or the camera’s web page has control, tracking waits for it.'
      : 'Leave Port empty for the usual one. Turn on the camera’s VISCA over IP setting if it has one.'),
    field('Picture to follow people in', select(w, 'track.video', videoOpts, { rerender: true })),
    h('div', { class: 'hint' }, proto === 'canon'
      ? 'Automatic uses the camera’s NDI picture, found by its IP address (usually the quickest), and the Canon’s own preview if there’s no NDI.'
      : 'VISCA cameras don’t send a picture over VISCA, so tracking uses their NDI picture, found by the camera’s IP address unless you pick one.'),
    video === 'ndi' ? field('NDI source', ndiSourceSelect(w, 'track.ndi')) : null,
  );

  // ---- Framing: the buttons on the widget, and the shot it starts with
  const framing = section('Framing', true,
    field('Framing buttons', h('div', { class: 'grid2' },
      check(w, 'track.btn.shoulders', 'Close', { defTrue: true }),
      check(w, 'track.btn.waist', 'Waist', { defTrue: true }),
      check(w, 'track.btn.full', 'Full', { defTrue: true }),
      check(w, 'track.btn.wide', 'Thirds', { defTrue: true }))),
    h('div', { class: 'hint' }, 'Close: shoulders up. Waist: waist up. Full: full length. Thirds: the Full size framed lower, with the head on the upper third line. Untick any you don’t want on the widget.'),
    field('Start with', select(w, 'track.shot', [['auto', 'Keep the current framing'], ['shoulders', 'Close'], ['waist', 'Waist'], ['full', 'Full'], ['wide', 'Thirds']])),
    h('div', { class: 'hint' }, 'The shot used when Track is pressed or a person is tapped. Keep the current framing holds whatever size the camera is set to.'),
  );

  // ---- Movement: how the camera follows
  const movement = section('Movement', false,
    slider(w, 'track.speed', 'Follow speed', 0.5, 2, 0.1, 1, '×'),
    h('div', { class: 'hint' }, 'Higher keeps up with someone walking quickly; lower is calmer. 1× suits most people walking a stage.'),
    check(w, 'track.tilt', 'Tilt to follow them up and down', { defTrue: true }),
    check(w, 'track.zoom', 'Zoom to keep them the same size', { defTrue: true }),
  );

  // ---- On the widget: what it shows
  const display = section('On the widget', false,
    isVideo ? check(w, 'track.showOverlay', 'Overlay button (rule of thirds / histogram)', { defTrue: true, rerender: true }) : null,
    check(w, 'track.showLabel', isVideo ? 'Show camera name' : 'Show the widget’s label above the buttons', { defTrue: true, rerender: true }),
    h('div', { class: 'hint' }, isVideo
      ? 'Shows the camera’s name in the corner of the picture, taken from its NDI source (or its IP address when using the Canon’s own preview).'
      : 'The label is the widget’s name from the Appearance tab, e.g. “Center cam”.'),
  );
  return [camera, framing, movement, display];
}

// ---------------------------------------------------------------- NDI video
function ndiSection(w) {
  w.ndi ||= { source: '', preset: 'medium', fit: 'contain', showLabel: true };
  const c = w.ndi;
  const state = h('div', { class: 'ndi-status' }, 'Looking for NDI sources…');
  const sel = h('select', {}, h('option', { value: '' }, 'Loading…'));
  const manual = h('input', { value: c.source || '', placeholder: 'or type its exact name' });
  manual.addEventListener('change', () => edit(w, 'ndi.source', manual.value.trim(), { rerender: true }));
  sel.addEventListener('change', () => { if (sel.value !== '__keep') edit(w, 'ndi.source', sel.value, { rerender: true }); });
  const load = async () => {
    try {
      const n = await api('/api/ndi/status');
      sel.innerHTML = '';
      sel.append(h('option', { value: '' }, '— choose a source —'));
      for (const src of n.sources) sel.append(h('option', { value: src.id }, src.test ? `🧪 ${src.name}` : src.name));
      if (c.source && !n.sources.some((x) => x.id === c.source)) sel.append(h('option', { value: '__keep' }, `${c.source} (not seen right now)`));
      sel.value = c.source && n.sources.some((x) => x.id === c.source) ? c.source : c.source ? '__keep' : '';
      const real = n.sources.length - 1;
      state.className = 'ndi-status' + (n.library ? '' : ' bad');
      state.textContent = n.library
        ? `NDI ready — ${real} source${real === 1 ? '' : 's'} on the network.${real ? '' : ' (Sources can take a few seconds to appear — press Refresh.)'}`
        : 'NDI isn’t installed on the dashboard computer yet. Install the free “NDI SDK for Apple” (or NDI Tools) from ndi.video, then press Refresh. The test pattern works without it.';
    } catch (e) { state.textContent = 'Could not read NDI status: ' + e.message; }
  };
  load();
  return section({ title: 'Video', key: 'ndi video', note: () => (c.source ? c.source : { warn: 'Needs a source' }) }, true,
    state,
    field('Source', h('div', { class: 'row' }, sel, h('button', { onclick: (e) => { e.preventDefault(); load(); } }, 'Refresh'))),
    manual,
    field('Quality', seg(w, 'ndi.preset', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], { rerender: true })),
    h('div', { class: 'hint' }, { low: 'Low: 640 px wide, 10 fps, uses the NDI low-bandwidth preview stream — lightest on the network and the iPad.', medium: 'Medium: 960 px wide, 20 fps — a good default for confidence monitors.', high: 'High: 1280 px wide, 30 fps — smoothest; uses more CPU and Wi-Fi.' }[c.preset || 'medium']),
    field('Picture', seg(w, 'ndi.fit', [['contain', 'Whole'], ['cover', 'Fill'], ['fill', 'Stretch']])),
    check(w, 'ndi.showLabel', 'Show its name', { rerender: true, defTrue: true }),
    c.showLabel === false ? null : field('Name position', select(w, 'ndi.labelPos', [['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right'], ['top-left', 'Top left'], ['top-center', 'Top center'], ['top-right', 'Top right']])),
    more(w, 'Exact frame rate and size', ['ndi.fps', 'ndi.width'], h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, 'Frames a second'), number(w, 'ndi.fps', { min: 1, max: 60, placeholder: 'Auto' })),
      h('label', { class: 'field' }, h('span', {}, 'Width (px)'), number(w, 'ndi.width', { min: 160, max: 3840, step: 10, placeholder: 'Auto' })))),
    h('div', { class: 'hint' }, 'For a tally border, open Feedback and match the Companion button that switches this camera.'));
}

// ---------------------------------------------------------------- Companion appearance / feedbacks
function companionSection(w) {
  const t = w.type;
  w.companion ||= { mode: 'off', sameAsAction: true };
  const cm = w.companion;
  const body = [choices(cm.mode || 'off', [
    ['off', 'brush', 'My own design', 'It keeps the look you gave it'],
    t === 'button' ? ['image', 'grid_view', 'Look exactly like it', 'The Companion button’s live picture'] : null,
    ['colors', 'palette', 'Just take its colors', t === 'ndi' ? 'E.g. a red border when this camera is live' : 'Your design, lit up like the Companion button'],
  ].filter(Boolean), (v) => edit(w, 'companion.mode', v, { rerender: true }))];
  const sat = S.status.satellite;
  if (cm.mode && cm.mode !== 'off' && sat && (sat.subscriptions === false || !sat.connected)) {
    body.push(h('div', { class: 'ndi-status bad', title: sat.error || '' }, 'Can’t get live looks from Companion yet. Check that it’s running and that Satellite is on in its settings (port 16622).'));
  }
  if (cm.mode && cm.mode !== 'off') {
    body.push(check(w, 'companion.sameAsAction', t === 'button' ? 'Follow the button it presses' : 'Follow the button set under Function', { rerender: true, defTrue: true }));
    if (cm.sameAsAction === false) {
      if (!cm.loc) cm.loc = { ...((w.actions || []).find((a) => a.loc)?.loc || w.control?.loc || { page: 1, row: 0, col: 0 }) };
      body.push(locEditor(w, 'companion.loc'));
    }
    // live preview
    const pv = h('div', { class: 'cfb-preview' });
    const upd = () => {
      const cur = findWidget(w.id);
      const loc = cur && feedbackLoc(cur);
      const st = loc && S.buttons[loc];
      pv.innerHTML = '';
      if (!loc) return pv.append(h('span', { class: 'hint' }, 'It doesn’t press a Companion button yet. Add one under Function, or turn off the switch above and choose one.'));
      if (!st) return pv.append(h('span', { class: 'hint' }, `Waiting for Companion button ${loc}…`));
      pv.append(h('img', { src: st.image || '' }),
        h('div', { class: 'hint' }, h('div', {}, `Companion ${loc}`), h('div', {}, 'Background ', h('span', { class: 'cfb-swatch', style: { background: st.color || '#000' } }), ' ', st.color || '—'),
          h('div', {}, 'Text ', h('span', { class: 'cfb-swatch', style: { background: st.textColor || '#fff' } }), ' ', (st.text || '').replace(/\\n/g, ' ') || '—')));
    };
    liveUpdaters.push(upd);
    upd();
    body.push(pv);
    if (cm.mode === 'image') {
      body.push(field('Image fit', seg(w, 'companion.fit', [['cover', 'Fill'], ['contain', 'Fit'], ['fill', 'Stretch']])));
      body.push(check(w, 'companion.showLabel', 'Show my text and icon on top', { rerender: true }));
      body.push(h('div', { class: 'hint' }, 'Tip: a square button shows the Companion image without cropping.'));
    }
    if (cm.mode === 'colors') {
      const targets = t === 'ndi' ? [['border', 'Border (tally)'], ['bg', 'Background'], ['none', 'Nothing']] : t === 'button' ? [['bg', 'Background'], ['border', 'Border'], ['none', 'Nothing']] : [['fill', 'Fill'], ['bg', 'Background'], ['border', 'Border'], ['none', 'Nothing']];
      body.push(field('Put its color on the', select(w, 'companion.colorTarget', targets)));
      body.push(check(w, 'companion.useText', 'Use its text color', { defTrue: true }));
      if (t === 'button') body.push(check(w, 'companion.useLabel', 'Use its text too'));
      body.push(check(w, 'companion.ignoreBlack', 'Keep my colors while it’s black', { defTrue: true }));
    }
  }
  return section({ title: 'Match a Companion button', note: () => ({ image: 'Looks like it', colors: 'Takes its colors' }[(findWidget(w.id) || w).companion?.mode] || 'Off') }, !w.rules?.length || (cm.mode && cm.mode !== 'off'), ...body);
}

// ---------------------------------------------------------------- fader / dial
/** Copy text to the clipboard (falls back to a hidden textarea where the Clipboard API isn't allowed, e.g. plain-http iPads). */
function copyText(t) {
  const fallback = () => {
    const ta = h('textarea', { value: t, style: { position: 'fixed', opacity: 0 } });
    document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(t).catch(fallback); else fallback();
  toast(`Copied ${t}`);
}
function chip(t) {
  return h('span', { class: 'copy-chip', title: 'Click to copy', onclick: (e) => { e.preventDefault(); copyText(t); } }, h('code', {}, t), h('span', { class: 'material-icons' }, 'content_copy'));
}

/** Step-by-step: make a Companion trigger react to this fader/dial's custom variable. */
/** The Companion trigger set-up guide, in its own window. */
function openTriggerGuide(w, noun, varName) {
  const g = triggerGuide(w, noun, varName);
  const body = h('div', { class: 'guide guide-modal' }, ...[...g.childNodes].filter((n) => n.tagName !== 'SUMMARY'));
  modal({ title: `Set up Companion to use this ${noun}`, body, buttons: [{ label: 'Done', cls: 'primary' }] });
}

function triggerGuide(w, noun, varName) {
  const v = varName || 'Dashboard_Fader_1';
  const steps = [
    [h('b', {}, 'Create the variable. '), 'In Companion open ', h('b', {}, 'Variables → Custom Variables'), ' and add one named ', chip(v), '. Set its startup value to where you want the gear to start (e.g. 0), and tick ', h('i', {}, 'Persist value'), ' if it should be remembered after a restart.'],
    [h('b', {}, 'Add a trigger. '), 'Open ', h('b', {}, 'Triggers'), ' and click ', h('b', {}, 'Add Trigger'), '. Give it a name like “', v, ' → mixer”.'],
    [h('b', {}, 'Event: '), 'under ', h('b', {}, 'Events'), ' add ', h('b', {}, 'On variable change'), ' and set ', h('i', {}, 'Variable to watch'), ' to ', chip('custom:' + v), '. This runs the trigger every time the ', noun, ' moves.'],
    [h('b', {}, 'Condition: '), 'leave ', h('b', {}, 'Condition'), ' empty.'],
    [h('b', {}, 'Action: '), 'under ', h('b', {}, 'Actions'), ' add your device’s action that sets the level — e.g. your console’s “Set fader level” / “Channel volume”, a lighting “Set intensity”, a camera “Set iris”. In its value field type ', chip(`$(custom:${v})`), '. If there’s a small toggle next to the field, switch it to ', h('i', {}, 'expression'), ' mode first.'],
    [h('b', {}, 'Enable the trigger. '), 'New triggers start ', h('b', {}, 'disabled'), ' in Companion — switch it on.'],
    [h('b', {}, 'Test. '), 'Move this ', noun, ' in Operate mode: the variable’s value in Companion changes and your gear follows.'],
  ];
  return h('details', { class: 'guide', open: !sessionStorage.getItem('guide.closed') ? true : undefined, ontoggle: (e) => sessionStorage.setItem('guide.closed', e.currentTarget.open ? '' : '1') },
    h('summary', {}, h('span', { class: 'material-icons' }, 'school'), `Set up Companion to use this ${noun}`),
    h('ol', {}, ...steps.map((parts) => h('li', {}, ...parts))),
    h('div', { class: 'guide-tips' },
      h('div', {}, h('b', {}, 'Match the range: '), 'set Min / Max in “Scale” to the values your device expects — e.g. −90 … +10 for a console fader in dB, 0 … 100 for a percentage.'),
      h('div', {}, h('b', {}, 'Follow the real level: '), 'to make the ', noun, ' follow changes made on the gear itself, put the device’s level variable (e.g. ', h('code', {}, '$(x32:ch_1_fader)'), ') in “Follow the real level”.'),
      h('div', {}, h('b', {}, 'Slow device? '), 'turn on “Only send when I let go”, under More.'),
      h('div', {}, h('b', {}, 'No trigger? '), 'instead choose “Then press a button”, under More, and give that button the device action that uses ', h('code', {}, `$(custom:${v})`), '.')));
}

const SCALES = [
  ['0 to 100', { min: 0, max: 100, step: 1, decimals: 0, unit: '', taper: 'linear' }],
  ['Percent', { min: 0, max: 100, step: 1, decimals: 0, unit: '%', taper: 'linear' }],
  ['Mixer dB', { min: -90, max: 10, step: 0.5, decimals: 1, unit: ' dB', taper: 'console' }],
];
/** The setup of a fader, dial or strip's fader. main: what moving it does; fine: everything that has a sensible default. */
function controlSections(w) {
  const c = w.control;
  const isF = w.type === 'fader' || w.type === 'strip';
  const noun = isF ? 'fader' : 'dial';
  const out = c.output || 'setVar';
  const steps = c.steps || {};
  const C = () => (findWidget(w.id) || w).control || {};
  const varName = (c.varName || '').replace(/^custom:/, '');

  // ---- what moving it does
  const s1 = [choices(out, [
    ['setVar', 'data_object', 'Set a Companion variable', 'Best for levels'],
    ['rotate', 'rotate_right', 'Turn a Companion button', 'Like a Stream Deck+ dial'],
    ['none', 'visibility', 'Nothing, just show a level', 'Moves by itself, for watching only'],
  ], (v) => edit(w, 'control.output', v, { rerender: true }))];
  if (out === 'setVar') {
    s1.push(field('Custom variable', text(w, 'control.varName', { varBtn: false, placeholder: 'e.g. mic1_level' })));
    s1.push(h('button', { type: 'button', class: 'linkish', onclick: () => openTriggerGuide(w, noun, varName) }, 'How to use this variable in Companion'));
    s1.push(more(w, 'More', ['control.pressAfter', 'control.sendOnRelease'],
      check(w, 'control.sendOnRelease', 'Only send when I let go'),
      field('Then press a button', select(w, 'control.pressAfter', [['none', 'No'], ['change', 'After each change'], ['release', 'When I let go']], { rerender: true })),
      c.pressAfter && c.pressAfter !== 'none' ? locEditor(w, 'control.loc') : null));
  }
  if (out === 'rotate') {
    s1.push(locEditor(w, 'control.loc', { test: 'rotate-right' }));
    s1.push(h('div', { class: 'hint keep' }, 'In Companion, that button needs “Enable rotary actions” turned on.'));
    s1.push(more(w, 'More', ['control.rotateStep', 'control.pxPerTick'], isF ? field('Value change per turn', number(w, 'control.rotateStep', { min: 0, step: 'any' })) : slider(w, 'control.pxPerTick', 'Drag per turn', 4, 60, 1, 14, 'px')));
  }
  const mainNote = () => { const x = C(), o = x.output || 'setVar'; return o === 'rotate' ? `Turns ${locName(x.loc)}` : o === 'none' ? 'Shows a level' : x.varName ? `Sets ${String(x.varName).replace(/^custom:/, '')}` : { warn: 'Needs a variable' }; };

  // ---- scale
  const taper = c.taper || 'linear';
  const now = { min: +(c.min ?? 0), max: +(c.max ?? 100), step: +(c.step ?? 1), decimals: +(c.decimals ?? 0), unit: (c.unit || '').trim(), taper };
  const scale = SCALES.find(([, v]) => Object.keys(v).every((k) => (k === 'unit' ? v.unit.trim() === now.unit : v[k] === now[k])));
  const s2 = [
    h('div', { class: 'seg' }, ...SCALES.map((x) => h('button', { type: 'button', class: x === scale ? 'active' : '', onclick: () => { mutate(() => Object.assign(findWidget(w.id).control, x[1]), { source: 'inspector' }); render(); } }, x[0])), scale ? null : h('button', { type: 'button', class: 'active' }, 'Custom')),
    h('div', { class: 'grid3' },
      h('label', { class: 'field' }, h('span', {}, 'Lowest'), number(w, 'control.min')),
      h('label', { class: 'field' }, h('span', {}, 'Highest'), number(w, 'control.max')),
      h('label', { class: 'field' }, h('span', {}, 'Unit'), text(w, 'control.unit', { varBtn: false, placeholder: 'dB, %' }))),
    check(w, 'control.showValue', 'Show the value'),
    isF ? check(w, 'control.ticks', 'Show scale markings', { defTrue: true }) : null,
    more(w, 'Steps and curve', ['control.step', 'control.decimals', 'control.taper', 'control.taperStrength'],
      h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', {}, 'Moves in steps of'), number(w, 'control.step', { min: 0, step: 'any' })),
        h('label', { class: 'field' }, h('span', {}, 'Decimals shown'), number(w, 'control.decimals', { min: 0, max: 6 }))),
      field('Response', seg(w, 'control.taper', [['linear', 'Even'], ['log', 'Volume'], ['console', 'Mixer']], { rerender: true })),
      h('div', { class: 'hint keep' }, { linear: 'The same change all the way along.', log: 'Fine control at the bottom, faster at the top.', console: 'Like a mixing desk: 0 dB sits three quarters up.' }[taper]),
      taper === 'log' ? slider(w, 'control.taperStrength', 'Strength', 0.5, 4, 0.1, 2) : null),
  ];

  // ---- follow
  const s3 = [
    h('div', { class: 'hint keep' }, `When nobody is touching it, the ${noun} moves to this variable’s value. Pick your device’s own level and it stays right when someone moves it on the desk.`),
    field('Follow', varField(w, 'control.feedbackVar', out === 'setVar' ? 'its own variable' : 'connection:variable')),
  ];
  const followNote = () => { const x = C(); return x.feedbackVar || ((x.output || 'setVar') === 'setVar' ? 'Its own variable' : { warn: 'Not set' }); };

  // ---- step buttons
  const rot = (steps.mode || 'nudge') === 'rotate';
  const s4 = [
    field('Where', seg(w, 'control.steps.position', [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']], { rerender: true })),
    field('Symbols', seg(w, 'control.steps.icons', [['arrows', '▲ ▼'], ['plusminus', '− +'], ['chevrons', '‹ ›'], ['rotate', '⟲ ⟳']])),
    field('Each press', seg(w, 'control.steps.mode', [['nudge', 'Nudges the value'], ['rotate', 'Turns a button']], { rerender: true })),
  ];
  if (rot) {
    if (out === 'rotate') s4.push(check(w, 'control.steps.useOwnLoc', `Not the same button as the ${noun}`, { rerender: true }));
    if (out !== 'rotate' || steps.useOwnLoc) {
      if (!steps.useOwnLoc) steps.useOwnLoc = true;
      s4.push(steps.loc ? locEditor(w, 'control.steps.loc', { test: 'rotate-right' }) : h('button', { type: 'button', onclick: () => edit(w, 'control.steps.loc', { page: 1, row: 0, col: 0 }, { rerender: true }) }, 'Choose the Companion button…'));
    }
  } else s4.push(field('By how much', number(w, 'control.steps.amount', { step: 'any', placeholder: String(c.step || 1) })));
  s4.push(check(w, 'control.steps.repeat', 'Keep going while held', { defTrue: true }));

  // ---- touch
  const s5 = [];
  if (isF) {
    s5.push(field('Dragging', seg(w, 'control.touchMode', [['relative', 'From anywhere'], ['jump', 'Jumps to finger']])));
    if (w.type !== 'strip') s5.push(field('Direction', seg(w, 'control.orientation', [['auto', 'Auto'], ['vertical', 'Upright'], ['horizontal', 'Across']])));
    s5.push(check(w, 'control.springBack', 'Spring back when I let go (like a T-bar)', { rerender: true }));
    if (c.springBack) s5.push(field('Spring back to', number(w, 'control.springTo', { step: 'any' })));
  } else {
    if (out !== 'rotate') s5.push(slider(w, 'control.dragRange', 'Full turn', 40, 600, 10, 220, 'px'));
    s5.push(check(w, 'control.tapPress', 'Tapping it presses a Companion button', { rerender: true }));
    if (c.tapPress) s5.push(locEditor(w, 'control.tapLoc'));
  }
  const touchNote = () => { const x = C(); return isF ? [x.touchMode === 'jump' ? 'Jumps to finger' : 'Drag from anywhere', x.springBack && 'springs back'].filter(Boolean).join(', ') : x.tapPress ? `Tap presses ${locName(x.tapLoc)}` : 'Drag to turn'; };

  return {
    main: section({ title: w.type === 'strip' ? 'Fader' : 'When moved', note: mainNote }, true, ...s1),
    fine: [
      section({ title: 'Scale', note: () => { const x = C(); return `${x.min ?? 0} to ${x.max ?? 100}${x.unit ? ' ' + x.unit.trim() : ''}`; } }, false, ...s2),
      section({ title: 'Follow the real level', note: followNote }, false, ...s3),
      section({ title: 'Touch', note: touchNote }, false, ...s5),
      section({ title: 'Step buttons', sw: partSwitch(w, 'control.steps.enabled'), note: () => (C().steps?.mode === 'rotate' ? 'Turn a button' : `By ${C().steps?.amount ?? (C().step || 1)}`) }, true, ...s4),
    ],
  };
}

function meterSection(w) {
  return section({ title: 'Level', note: () => (findWidget(w.id) || w).control?.var || { warn: 'Needs a variable' } }, true, ...meterControls(w, 'control'));
}
/** What a meter shows (the Meter widget, or a channel strip's meter), kept at `p`. */
function meterControls(w, p) {
  const own = p === 'control';
  const f = (k, label, o = {}) => h('label', { class: 'field' }, h('span', {}, label), number(w, `${p}.${k}`, { step: 'any', ...o }));
  return [
    field('Variable to show', varField(w, `${p}.var`)),
    h('div', { class: 'grid2' }, f('min', 'Lowest', { placeholder: '-99' }), f('max', 'Highest'), f('warnAt', 'Turns amber at'), f('peakAt', 'Turns red at')),
    own ? check(w, 'control.showValue', 'Show the value') : null,
    more(w, 'More', [`${p}.pollMs`, ...(own ? ['control.unit', 'control.decimals', 'control.orientation'] : [])],
      own ? h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', {}, 'Unit'), text(w, 'control.unit', { varBtn: false, placeholder: 'dB, %' })), f('decimals', 'Decimals shown', { min: 0, max: 6, step: 1 })) : null,
      own ? field('Direction', seg(w, 'control.orientation', [['auto', 'Auto'], ['vertical', 'Upright'], ['horizontal', 'Across']])) : null,
      pollRateField(w, `${p}.pollMs`)),
  ];
}

function pollRateField(w, path = 'control.pollMs') {
  const global = parseInt(S.settings.pollInterval, 10) || 300;
  const cur = () => parseInt(getPath(findWidget(w.id) || w, path), 10) || 0;
  const label = h('span', { class: 'small' });
  const slider = h('input', { type: 'range', min: 30, max: 1000, step: 10, value: cur() || global, 'data-unit': 'ms' });
  slider._get = () => cur() || global;
  const show = () => {
    const ms = cur() || global;
    label.textContent = `${(1000 / ms).toFixed(ms < 100 ? 0 : 1)} times a second${cur() ? '' : ' (standard)'}`;
  };
  slider.addEventListener('input', () => { edit(w, path, parseInt(slider.value, 10)); show(); });
  const reset = h('button', { title: `Use the global refresh rate from Settings (${global} ms)`, onclick: () => { edit(w, path, undefined); slider.value = global; show(); } }, 'Standard');
  show();
  return h('div', { class: 'field' }, h('span', {}, 'How often it updates'),
    h('div', { class: 'row' }, slider, reset), label,
    h('div', { class: 'hint' }, 'Left = faster / smoother. Very fast rates send more requests to Companion — 50–100 ms is plenty for audio meters.'));
}

// ---------------------------------------------------------------- style
/** Background fill: one choice at a time — Solid, Gradient, Color Fade or None. */
export const fillModeOf = (st) => (st.bgNone ? 'none' : st.fillMode === 'fade' || st.fillMode === 'liquid' ? st.fillMode : st.gradient ? 'gradient' : 'solid');
// ---------------------------------------------------------------- page background (Solid / Gradient / Color Fade / Liquid Color)
function pageBgControls(page) {
  const mode = ['gradient', 'fade', 'liquid'].includes(page.bgMode) ? page.bgMode : 'solid';
  const set = (fn, coalesce) => mutate(() => fn(S.dashboard.pages.find((p) => p.id === page.id) || page), { coalesce: coalesce ? coalesce + page.id : null, source: 'inspector' });
  const swatch = (key, def, coalesce) => {
    const inp = h('input', { type: 'color', value: toHex(page[key] || def) });
    inp.addEventListener('input', () => set((p) => (p[key] = inp.value), 'pbg-' + key));
    return inp;
  };
  const setMode = (m) => {
    set((p) => {
      if (m === 'solid') delete p.bgMode; else p.bgMode = m;
      if (m !== 'solid') p.background ||= S.dashboard.canvas.background || '#0b0e13';
      if (m === 'gradient') p.bg2 ||= '#1e293b';
      if (m === 'fade' || m === 'liquid') { p.bg2 ||= '#2a1458'; p.bgSpeed = Math.min(60, p.bgSpeed ?? (m === 'liquid' ? 20 : 10)); }
    });
    render();
  };
  const seg = h('div', { class: 'seg fill-seg' }, ...[['solid', 'Solid'], ['gradient', 'Gradient'], ['fade', 'Fade'], ['liquid', 'Liquid']]
    .map(([v, l]) => h('button', { class: v === mode ? 'active' : '', onclick: (e) => { e.preventDefault(); if (v !== mode) setMode(v); } }, l)));
  const base = page.background || S.dashboard.canvas.background || '#0b0e13';
  const reset = h('button', { title: 'Go back to the canvas color (Settings → Canvas)', onclick: () => { set((p) => { for (const k of ['background', 'bgMode', 'bg2', 'bg3', 'bgSpeed', 'bgAngle']) delete p[k]; }); render(); } }, 'Use the canvas color');
  const out = [seg];
  if (mode === 'solid') out.push(field('Color', h('div', { class: 'row' }, swatch('background', base), reset)));
  if (mode === 'gradient') {
    const dir = h('select', {}, ...PAGE_BG_DIRS.map(([v, l]) => h('option', { value: v }, l)));
    dir.value = page.bgAngle || '180deg';
    dir.addEventListener('change', () => set((p) => (p.bgAngle = dir.value)));
    out.push(field('From / to', h('div', { class: 'row' }, swatch('background', base), swatch('bg2', '#1e293b'))), field('Direction', dir));
  }
  if (mode === 'fade' || mode === 'liquid') {
    const third = !!page.bg3;
    out.push(field('Colors', h('div', { class: 'row' }, swatch('background', base), swatch('bg2', '#2a1458'), third ? swatch('bg3', '#08333f') : null,
      h('button', { class: 'fade-third', title: third ? 'Two colors only' : 'Add a third color', onclick: (e) => { e.preventDefault(); set((p) => { if (third) delete p.bg3; else p.bg3 = '#08333f'; }); render(); } }, third ? 'Remove 3rd' : 'Add a 3rd'))));
    const defSpeed = mode === 'liquid' ? 20 : 10;
    const cur = () => Math.min(60, (S.dashboard.pages.find((p) => p.id === page.id) || page).bgSpeed ?? defSpeed);
    const val = h('span', { class: 'slider-val' });
    const show = () => (val.textContent = `${Math.round(cur() * 10) / 10} s`);
    const r = h('input', { type: 'range', min: 1, max: 60, step: 0.5, value: cur(), 'data-unit': 's' });
    r._get = cur;
    r.addEventListener('input', () => { set((p) => (p.bgSpeed = parseFloat(r.value)), 'pbg-speed'); show(); });
    r.addEventListener('dblclick', () => { set((p) => (p.bgSpeed = defSpeed)); r.value = defSpeed; show(); });
    show();
    out.push(h('div', { class: 'field' }, h('span', {}, mode === 'liquid' ? 'Flow speed (one full round)' : 'Fade speed (one full round)'), h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Fast'), r, h('span', { class: 'small muted' }, 'Slow'), val)));
    out.push(h('div', { class: 'hint' }, mode === 'liquid'
      ? 'Pools of these colors drift and blend under flowing “liquid glass” ridges, behind everything on this page. Darker colors keep buttons easy to read; a slower speed is calmer.'
      : `The whole page background slowly fades ${third ? '1 → 2 → 3 →' : '1 → 2 →'} back to 1, over and over.`));
  }
  if (mode !== 'solid') out.push(h('div', { class: 'row' }, reset));
  return out;
}

function fillControls(w) {
  const st = w.style || (w.style = {});
  const mode = fillModeOf(st);
  const setMode = (m) => {
    mutate(() => {
      const s2 = findWidget(w.id).style;
      s2.bgNone = m === 'none';
      s2.gradient = m === 'gradient';
      if (m === 'fade' || m === 'liquid') {
        s2.fillMode = m;
        s2.fade2 ||= '#7c3aed'; // a clearly different second color, so the animation shows straight away
        s2.fadeSpeed = Math.min(60, s2.fadeSpeed ?? (m === 'liquid' ? 12 : 6));
      } else delete s2.fillMode;
      if (m === 'gradient' && !s2.bg2) s2.bg2 = '#0f131a';
    }, { source: 'inspector' });
    render();
  };
  const opts = [['none', 'None'], ['solid', 'Solid'], ['gradient', 'Gradient'], ['fade', 'Fade'], ['liquid', 'Liquid']];
  const segEl = h('div', { class: 'seg fill-seg' }, ...opts.map(([v, l]) => h('button', { class: v === mode ? 'active' : '', onclick: (e) => { e.preventDefault(); if (v !== mode) setMode(v); } }, l)));
  const out = [field('Background', segEl)];
  if (mode === 'solid') out.push(swatches(w, ['style.bg', 'Color']));
  if (mode === 'gradient') out.push(swatches(w, ['style.bg', 'Top'], ['style.bg2', 'Bottom']));
  if (mode === 'fade' || mode === 'liquid') {
    const third = !!st.fade3;
    const defSpeed = mode === 'liquid' ? 12 : 6;
    out.push(field('Colors', color(w, 'style.bg'), color(w, 'style.fade2', '#7c3aed'),
      third ? color(w, 'style.fade3', '#06b6d4') : null,
      h('button', { class: 'fade-third', title: third ? 'Fade between two colors only' : 'Add a third color to the fade', onclick: (e) => { e.preventDefault(); edit(w, 'style.fade3', third ? undefined : '#06b6d4', { rerender: true }); } }, third ? 'Remove 3rd' : 'Add a 3rd')));
    // speed: seconds for one full round through the colors (left = fast)
    const val = h('span', { class: 'slider-val' });
    const cur = () => Math.min(60, getPath(findWidget(w.id) || w, 'style.fadeSpeed') ?? defSpeed);
    const show = () => (val.textContent = `${Math.round(cur() * 10) / 10} s`);
    const r = h('input', { type: 'range', min: 1, max: 60, step: 0.5, value: cur(), 'data-unit': 's' });
    r._get = cur;
    r.addEventListener('input', () => { edit(w, 'style.fadeSpeed', parseFloat(r.value)); show(); });
    r.addEventListener('dblclick', () => { edit(w, 'style.fadeSpeed', defSpeed); r.value = defSpeed; show(); });
    show();
    out.push(h('div', { class: 'field' }, h('span', {}, mode === 'liquid' ? 'Flow speed (one full round)' : 'Fade speed (one full round)'), h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Fast'), r, h('span', { class: 'small muted' }, 'Slow'), val)));
    out.push(h('div', { class: 'hint' }, mode === 'liquid'
      ? 'Pools of these colors drift and blend into each other under flowing, embossed “liquid glass” ridges. Color 1 is the base. A Companion color or a rule that sets the background takes over while it applies.'
      : `The background slowly fades ${third ? '1 → 2 → 3 →' : '1 → 2 →'} back to 1, over and over. A Companion color or a rule that sets the background takes over while it applies.`));
  }
  return out;
}

function styleSection(w) {
  const st = w.style || (w.style = {});
  const t = w.type;
  const shapes = h('div', { class: 'shape-picker' });
  for (const sh of SHAPES) {
    const sw = h('span', { class: 'shape-sw', style: SHAPE_CSS(sh) });
    if (sh === 'circle') sw.style.width = '18px';
    shapes.append(h('button', { class: (st.shape || 'rounded') === sh ? 'active' : '', title: sh, onclick: () => edit(w, 'style.shape', sh, { rerender: true }) }, sw));
  }
  const body = [field('Shape', shapes)];
  if ((st.shape || 'rounded') === 'rounded') body.push(slider(w, 'style.radius', 'Corners', 0, 80, 1, 12, 'px'));
  body.push(...fillControls(w));
  const C = { track: 'Track', fill: 'Fill', thumb: 'Knob' };
  const cols = {
    strip: [['style.track', 'Track'], ['style.fill', 'Fader fill'], ['style.thumb', 'Knob'], ['style.meterFill', 'Meter', '#22c55e'], ['style.warn', 'Amber', '#f59e0b'], ['style.peak', 'Red', '#ef4444']],
    status: [['style.ok', 'OK', '#22c55e'], ['style.warn', 'Warning', '#f59e0b'], ['style.peak', 'Problem', '#ef4444']],
    checklist: [['style.fill', 'Ticks', '#22c55e']],
    switch: [['style.track', 'Off track'], ['style.fill', 'On'], ['style.thumb', 'Knob']],
    joystick: [['style.track', 'Ring'], ['style.thumb', 'Knob']],
    meter: [['style.track', 'Behind'], ['style.fill', 'Normal'], ['style.warn', 'Amber'], ['style.peak', 'Red']],
  }[t] || (['fader', 'dial', 'zoom'].includes(t) ? Object.entries(C).map(([k, l]) => ['style.' + k, l]) : null);
  if (cols) body.push(field('Parts', swatches(w, ...cols)));
  body.push(field('Border: color and width', color(w, 'style.border'), number(w, 'style.borderWidth', { min: 0, max: 30, placeholder: '0' })));
  body.push(check(w, 'style.shadow', 'Drop shadow'));
  body.push(slider(w, 'style.opacity', 'Opacity', 0.1, 1, 0.05, 1));
  return section({ title: 'Colors and shape', note: () => ({ none: 'See-through', solid: 'Solid', gradient: 'Gradient', fade: 'Fade', liquid: 'Liquid' }[fillModeOf((findWidget(w.id) || w).style || {})]) }, false, ...body);
}

// ---------------------------------------------------------------- rules
function rulesSection(w) {
  w.rules ||= [];
  const add = h('button', { type: 'button', class: 'ib', onclick: () => {
    mutate(() => findWidget(w.id).rules.push({ var: '', op: 'eq', value: '1', set: { bg: '#16a34a' } }), { source: 'inspector' });
    render();
  } }, ic('add'), w.rules.length ? 'Add another rule' : 'Add a rule');
  return section({ title: 'Change with a variable', note: () => (w.rules.length ? `${w.rules.length} rule${w.rules.length === 1 ? '' : 's'}` : 'Off') }, true,
    w.rules.length === 1 ? null : h('div', { class: 'hint keep' }, w.rules.length ? 'If two rules disagree, the lower one wins.' : `Make this ${TYPES[w.type].toLowerCase()} react by itself. For example: turn red when a mic is muted, or hide when the stream is off.`),
    ...w.rules.map((r, i) => ruleEditor(w, r, i)), add);
}

function ruleEditor(w, r, i) {
  const p = `rules.${i}`;
  const t = w.type;
  const badge = h('span', { class: 'rule-state' });
  const upd = () => {
    const rule = findWidget(w.id)?.rules?.[i];
    const on = rule && rule.var && testRule(rule);
    badge.textContent = on ? 'On now' : 'Off now';
    badge.classList.toggle('on', !!on);
  };
  liveUpdaters.push(upd);
  const valueInput = text(w, `${p}.value`, { placeholder: 'value' });
  const opSel = select(w, `${p}.op`, OPS, {});
  opSel.addEventListener('change', () => { valueInput.style.display = ['truthy', 'falsy'].includes(opSel.value) ? 'none' : ''; upd(); });
  valueInput.style.display = ['truthy', 'falsy'].includes(r.op) ? 'none' : '';
  valueInput.addEventListener('input', upd);
  const vf = varField(w, `${p}.var`);
  vf.addEventListener('input', upd);

  // the changes this rule makes; the rest are under “Add a change”
  const effects = [], left = [];
  const eff = (key, label, makeInput, def, icon) => {
    if (!(r.set && key in r.set)) return left.push({ label, icon, onClick: () => edit(w, `${p}.set.${key}`, def, { rerender: true }) });
    effects.push(h('div', { class: 'effect' }, h('span', {}, label), h('div', {}, makeInput()),
      h('button', { type: 'button', class: 'icon-btn', title: 'Take this change out', 'aria-label': `Remove ${label}`, onclick: () => edit(w, `${p}.set.${key}`, undefined, { rerender: true }) }, ic('close'))));
  };
  const colorIn = (key, def) => () => { const c = h('input', { type: 'color', value: toHex(r.set?.[key] ?? def) }); c.addEventListener('input', () => r.set && key in r.set && edit(w, `${p}.set.${key}`, c.value)); return c; };
  const textIn = (key) => () => { const c = h('input', { value: r.set?.[key] ?? '' }); c.addEventListener('input', () => r.set && key in r.set && edit(w, `${p}.set.${key}`, c.value)); return c; };
  eff('bg', 'Background', colorIn('bg', '#16a34a'), '#16a34a', 'format_color_fill');
  eff('fg', 'Text color', colorIn('fg', '#ffffff'), '#ffffff', 'format_color_text');
  eff('border', 'Border', colorIn('border', '#facc15'), '#facc15', 'border_color');
  if (t === 'fader' || t === 'dial' || t === 'meter' || t === 'switch') eff('fill', t === 'switch' ? 'On color' : 'Fill', colorIn('fill', '#ef4444'), '#ef4444', 'opacity');
  eff('label', 'Text', textIn('label'), w.label || '', 'title');
  if (t === 'button') eff('icon', 'Icon', () => {
    const b = h('button', { style: { display: 'flex', gap: '6px', alignItems: 'center' }, onclick: (e) => { e.preventDefault(); if (!(r.set && 'icon' in r.set)) return; iconPicker(b, (v) => edit(w, `${p}.set.icon`, v, { rerender: true })); } }, iconPreview(r.set?.icon ?? ''), 'Choose…');
    b.firstChild.style.cssText = 'width:26px;height:26px;font-size:16px';
    return b;
  }, 'mi:circle', 'emoji_symbols');
  eff('opacity', 'Opacity', () => { const c = h('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: r.set?.opacity ?? 0.5 }); c.addEventListener('input', () => r.set && 'opacity' in r.set && edit(w, `${p}.set.opacity`, parseFloat(c.value))); return c; }, 0.5, 'brightness_medium');
  eff('blink', 'Blink', () => null, true, 'flare');
  eff('hidden', 'Hide it', () => null, true, 'visibility_off');
  if (t === 'button' || t === 'fader' || t === 'dial' || t === 'switch') eff('disabled', 'Grey out, ignore taps', () => null, true, 'block');
  const locRule = (t === 'button' || t === 'fader' || t === 'dial');
  if (locRule) eff('loc', 'Use another Companion button', () => null, { ...((w.actions || []).find((a) => a.loc)?.loc || w.control?.loc || { page: 1, row: 0, col: 0 }) }, 'swap_horiz');

  const n = w.rules.length;
  const tool = (icon, tip, on, off = false, cls = '') => h('button', { type: 'button', class: 'icon-btn ' + cls, title: tip, 'aria-label': tip, disabled: off, onclick: () => { mutate(() => on(findWidget(w.id).rules)); render(); } }, ic(icon));
  const swap = (d) => (rs) => { const [x] = rs.splice(i, 1); rs.splice(i + d, 0, x); };
  const add = left.length ? h('button', { type: 'button', class: 'ib', 'aria-haspopup': 'menu', onclick: () => { const b = add.getBoundingClientRect(); contextMenu(b.left, b.bottom + 4, left); } }, ic('add'), effects.length ? 'Add a change' : 'Choose what changes') : null;
  upd();
  return h('div', { class: 'rule' },
    h('div', { class: 'rule-head' }, h('b', {}, n > 1 ? `Rule ${i + 1}` : 'When'), badge, h('span', { class: 'grow' }),
      n > 1 ? tool('arrow_upward', 'Move up', swap(-1), i === 0) : null, n > 1 ? tool('arrow_downward', 'Move down', swap(1), i === n - 1) : null,
      tool('delete', 'Delete this rule', (rs) => rs.splice(i, 1), false, 'danger-ghost')),
    vf, h('div', { class: 'row' }, opSel, valueInput),
    h('b', { class: 'rule-then' }, 'Then'),
    ...effects,
    r.set?.loc ? locEditor(w, `${p}.set.loc`) : null, add);
}


// ---------------------------------------------------------------- booth helper widgets
/** Number input for a time stored in seconds, shown as minutes (decimals allowed). */
function minutes(w, path, { placeholder = '' } = {}) {
  const cur = getPath(w, path);
  const input = h('input', { type: 'number', min: 0, step: 0.5, placeholder, value: cur == null ? '' : +(cur / 60).toFixed(2) });
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    edit(w, path, input.value === '' ? undefined : Number.isFinite(v) ? Math.round(v * 60) : getPath(w, path));
  });
  return input;
}
/** Move / remove buttons for one row of a list editor. */
function listRowTools(w, path, i, len) {
  const move = (d) => { mutate(() => { const a = getPath(findWidget(w.id), path); const [x] = a.splice(i, 1); a.splice(i + d, 0, x); }, { source: 'inspector' }); render(); };
  return h('div', { class: 'list-tools' },
    h('button', { title: 'Move up', disabled: i === 0, onclick: () => move(-1) }, h('span', { class: 'material-icons' }, 'arrow_upward')),
    h('button', { title: 'Move down', disabled: i === len - 1, onclick: () => move(1) }, h('span', { class: 'material-icons' }, 'arrow_downward')),
    h('button', { title: 'Remove', class: 'danger', onclick: () => { mutate(() => getPath(findWidget(w.id), path).splice(i, 1), { source: 'inspector' }); render(); } }, h('span', { class: 'material-icons' }, 'close')));
}

// ---- channel strip
function stripSection(w) {
  const sp = w.strip || (w.strip = {});
  const X = () => (findWidget(w.id) || w).strip || {};
  // the ON / Mute key and the Solo key
  const key = (k, title) => {
    const b = sp[k] || {};
    const press = (b.action || 'press') === 'press';
    const body = [];
    if (k === 'mute') {
      // ON key or MUTE key: switching also swaps the default text and color
      body.push(choices(b.meaning || 'mute', [['on', 'power_settings_new', 'An ON key', 'Lit while the channel is on'], ['mute', 'volume_off', 'A Mute key', 'Lit while the channel is muted']], (v) => {
        mutate(() => {
          const x = findWidget(w.id).strip.mute;
          const wasDefault = !x.label || x.label === 'ON' || x.label === 'MUTE';
          x.meaning = v;
          if (wasDefault) { x.label = v === 'on' ? 'ON' : 'MUTE'; x.color = v === 'on' ? '#16a34a' : '#dc2626'; }
        }, { source: 'inspector' });
        render();
      }));
    }
    body.push(field('Tapping it', seg(w, `strip.${k}.action`, [['press', 'Presses a button'], ['toggleVar', 'Flips a variable']], { rerender: true })));
    if (press) body.push(locEditor(w, `strip.${k}.loc`));
    else body.push(field('Custom variable', text(w, `strip.${k}.varName`, { varBtn: false, placeholder: `ch1_${k}` })),
      h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', {}, 'Value when on'), text(w, `strip.${k}.onValue`, { varBtn: false, placeholder: '1' })),
        h('label', { class: 'field' }, h('span', {}, 'Value when off'), text(w, `strip.${k}.offValue`, { varBtn: false, placeholder: '0' }))));
    // what lights it: one list for what used to be a choice plus a tick box
    const from = b.stateFrom === 'button' ? (press && !b.fbOther ? 'same' : 'other') : b.stateFrom || 'button';
    const light = h('select', {}, ...[press ? ['same', 'That same Companion button'] : null, ['other', press ? 'A different Companion button' : 'A Companion button'], ['var', 'A variable'], ['none', 'Nothing: it never lights']].filter(Boolean).map(([v, l]) => h('option', { value: v }, l)));
    light.value = from;
    light.addEventListener('change', () => {
      mutate(() => {
        const x = findWidget(w.id).strip[k], v = light.value;
        x.stateFrom = v === 'same' || v === 'other' ? 'button' : v;
        if (v === 'same') delete x.fbOther;
        if (v === 'other') { x.fbOther = true; x.fbLoc ||= { ...(x.loc || { page: 1, row: 0, col: 0 }) }; }
      }, { source: 'inspector' });
      render();
    });
    body.push(field('It lights up from', light));
    if (from === 'other') { if (!b.fbLoc) b.fbLoc = { ...(b.loc || { page: 1, row: 0, col: 0 }) }; body.push(locEditor(w, `strip.${k}.fbLoc`)); }
    if (from === 'var') body.push(field('Variable', varField(w, `strip.${k}.var`)), field('Lit when the value is', text(w, `strip.${k}.onValue`, { varBtn: false, placeholder: 'any “on” value (1, true, on)' })));
    if (from === 'same' || from === 'other') body.push(more(w, 'When it counts as lit', [`strip.${k}.litWhen`], ...feedbackControls(w, `strip.${k}`, () => feedbackBtnLoc(findWidget(w.id)?.strip?.[k]))));
    const note = () => { const x = X()[k] || {}; return (x.action || 'press') === 'press' ? `Presses ${locName(x.loc)}` : x.varName ? `Flips ${x.varName}` : { warn: 'Needs a variable' }; };
    return section({ title, key: 'strip ' + k, icon: k === 'mute' && b.meaning !== 'on' ? 'volume_off' : undefined, sw: partSwitch(w, `strip.${k}.enabled`), note }, false, ...body);
  };
  const c = controlSections(w);
  return h('div', {},
    c.main,
    key('mute', sp.mute?.meaning === 'on' ? 'ON button' : 'Mute button'),
    key('solo', 'Solo button'),
    section({ title: 'Meter', sw: partSwitch(w, 'strip.meter.enabled', true), note: () => X().meter?.var || { warn: 'Needs a variable' } }, false, ...meterControls(w, 'strip.meter')),
    h('div', { class: 'insp-group' }, 'Fine-tune the fader'),
    ...c.fine);
}

// ---- status board
const STATUS_KINDS = [['ping', 'A device on the network'], ['connection', 'A Companion connection'], ['var', 'A variable'], ['button', 'A Companion button’s light'], ['companion', 'Companion itself']];
let connList = null;
async function companionConnections(force) {
  if (!connList || force) connList = api('/api/companion/connections').then((r) => r.connections || []).catch(() => []);
  return connList;
}
/** Live preview + "counts as on when…" options for reading a feedback from a Companion button's look. */
function feedbackControls(w, base, getLoc) {
  const cfg = () => getPath(findWidget(w.id) || w, base) || {};
  const mode = cfg().litWhen || 'lit';
  const thumb = h('div', { class: 'fb-thumb' });
  const info = h('div', { class: 'fb-info' });
  const upd = () => {
    const l = getLoc();
    const st = l ? S.buttons[`${l.page}/${l.row}/${l.col}`] : null;
    thumb.innerHTML = '';
    if (st?.image) thumb.append(h('img', { src: st.image }));
    else thumb.style.background = st?.color || '#000';
    const on = feedbackOn(cfg(), st);
    info.innerHTML = '';
    info.append(
      st ? h('div', {}, 'Color now ', h('span', { class: 'fb-swatch', style: { background: st.color || '#000' } }), ' ', h('code', {}, st.color || '—'), st.text ? h('span', { class: 'muted' }, ` · “${st.text}”`) : null)
        : h('div', { class: 'muted' }, l ? 'Waiting for that button’s look…' : 'Choose the button above.'),
      h('div', {}, 'Right now: ', h('b', { class: on ? 'fb-on' : 'fb-off' }, on == null ? '—' : on ? 'ON (lit)' : 'OFF')));
  };
  liveUpdaters.push(upd);
  upd();
  const grab = (key) => h('button', { onclick: () => {
    const l = getLoc();
    const st = l && S.buttons[`${l.page}/${l.row}/${l.col}`];
    if (!st?.color) return toast('No live look from that button yet');
    edit(w, `${base}.${key}`, st.color, { rerender: true });
  } }, 'Use its color now');
  const out = [
    h('div', { class: 'fb-preview' }, thumb, info),
    field('It counts as on when that button', select(w, `${base}.litWhen`, [['lit', 'is any color but black'], ['color', 'is one certain color'], ['notColor', 'isn’t its “off” color'], ['text', 'shows certain words']], { rerender: true })),
  ];
  if (mode === 'color') out.push(field('On color', color(w, `${base}.litColor`, '#ff0000'), grab('litColor')), h('div', { class: 'hint' }, 'Turn the thing on (e.g. mute the channel), then tap “Use its color now”. Close shades count too.'));
  if (mode === 'notColor') out.push(field('Off color', color(w, `${base}.offColor`, '#000000'), grab('offColor')), h('div', { class: 'hint' }, 'For buttons that are grey (not black) when off: with it off, tap “Use its color now” — any other color counts as on.'));
  if (mode === 'text') out.push(field('On when its text contains', text(w, `${base}.litText`, { varBtn: false, placeholder: 'e.g. MUTED' })));
  return out;
}
const openItems = new Set(); // status board items being edited
function statusSection(w) {
  const c = w.status || (w.status = {});
  c.items ||= [];
  const list = h('div', { class: 'item-list' });
  c.items.forEach((it, i) => {
    const p = `status.items.${i}`;
    const badge = h('span', { class: 'st-badge' });
    const upd = () => {
      const cur = findWidget(w.id)?.status?.items?.[i];
      if (!cur) return;
      const r = statusOf(cur);
      badge.textContent = r.state === 'ok' ? 'OK' : r.state === 'bad' ? (cur.severity === 'warn' ? 'WARNING' : 'PROBLEM') : '—';
      badge.className = 'st-badge ' + (r.state === 'bad' && cur.severity === 'warn' ? 'warn' : r.state);
      if (r.text) badge.textContent += ' · ' + r.text;
    };
    liveUpdaters.push(upd);
    upd();
    const rows = [
      field('Name', text(w, `${p}.name`, { varBtn: false, placeholder: 'e.g. Projector 1' })),
      field('What to check', select(w, `${p}.kind`, STATUS_KINDS, { rerender: true })),
    ];
    if (it.kind === 'ping') rows.push(h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, 'IP address'), text(w, `${p}.host`, { varBtn: false, placeholder: '192.168.1.50' })),
      h('label', { class: 'field' }, h('span', {}, 'Port (optional)'), number(w, `${p}.port`, { min: 1, max: 65535, placeholder: 'ping' }))));
    if (it.kind === 'ping') rows.push(h('div', { class: 'hint' }, 'Without a port it pings the device. With a port (e.g. 80 for a web page, 4352 for PJLink projectors) it checks that port answers.'));
    if (it.kind === 'var') {
      rows.push(varField(w, `${p}.var`));
      const opSel = select(w, `${p}.op`, OPS);
      const val = text(w, `${p}.value`, { varBtn: false, placeholder: 'value' });
      rows.push(field('OK when the value', opSel, val));
      rows.push(check(w, `${p}.showValue`, 'Show the value', { defTrue: true }));
    }
    if (it.kind === 'button') {
      rows.push(locEditor(w, `${p}.loc`));
      rows.push(...feedbackControls(w, p, () => findWidget(w.id)?.status?.items?.[i]?.loc));
      rows.push(check(w, `${p}.invert`, 'OK when it is NOT on (for a button whose feedback lights up on errors)'));
    }
    if (it.kind === 'connection') {
      const sel = h('select', {}, h('option', { value: '' }, 'Loading connections…'));
      companionConnections().then((list) => {
        sel.innerHTML = '';
        sel.append(h('option', { value: '' }, 'Choose a connection…'));
        for (const c of list) sel.append(h('option', { value: c.label }, c.label + (c.enabled ? '' : ' (disabled)')));
        if (it.connection && !list.some((c) => c.label === it.connection)) sel.append(h('option', { value: it.connection }, it.connection));
        sel.value = it.connection || '';
      });
      sel.addEventListener('change', () => {
        mutate(() => {
          const t = findWidget(w.id).status.items[i];
          t.connection = sel.value;
          t.var = sel.value ? `internal:connection_${sel.value}_status` : '';
          if (!t.name) t.name = sel.value.replace(/_/g, ' ');
        }, { source: 'inspector' });
        render();
      });
      rows.push(sel, h('div', { class: 'hint' }, 'Green when Companion says the connection is OK, red when it has an error (the same status as Companion’s Connections page).'));
    }
    if (it.kind === 'companion') rows.push(h('div', { class: 'hint' }, 'Green while this dashboard can reach Companion.'));
    rows.push(field('When it fails, show', seg(w, `${p}.severity`, [['error', 'Problem (red)'], ['warn', 'Warning (amber)']])));
    // one line each; tap one to edit it
    const d = h('details', { class: 'item-card', open: openItems.has(it.id) || undefined },
      h('summary', {}, ic('chevron_right'), h('b', {}, it.name || 'Unnamed'), badge),
      h('div', { class: 'item-body' }, ...rows, h('div', { class: 'foot-tools' }, h('span', { class: 'grow' }), listRowTools(w, 'status.items', i, c.items.length))));
    d.addEventListener('toggle', () => { if (d.open) openItems.add(it.id); else openItems.delete(it.id); });
    list.append(d);
  });
  const add = (kind, extra = {}) => { const id = uid('s'); openItems.add(id); mutate(() => findWidget(w.id).status.items.push({ id, name: '', kind, ...extra }), { source: 'inspector' }); render(); };
  const addAll = async () => {
    const list = (await companionConnections(true)).filter((c) => c.enabled);
    if (!list.length) return toast('Couldn’t read the connection list from Companion');
    const have = new Set((findWidget(w.id).status.items || []).map((x) => x.connection).filter(Boolean));
    const fresh = list.filter((c) => !have.has(c.label));
    mutate(() => findWidget(w.id).status.items.push(...fresh.map((c) => ({ id: uid('s'), kind: 'connection', name: c.label.replace(/_/g, ' '), connection: c.label, var: `internal:connection_${c.label}_status` }))), { source: 'inspector' });
    toast(`Added ${fresh.length} connection${fresh.length === 1 ? '' : 's'}`);
    render();
  };
  const addBtn = h('button', { type: 'button', class: 'ib', 'aria-haspopup': 'menu', onclick: () => {
    const r = addBtn.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, [
      { label: 'A device on the network', icon: 'router', onClick: () => add('ping', { name: 'Device', host: '' }) },
      { label: 'A Companion connection', icon: 'hub', onClick: () => add('connection', { connection: '', var: '' }) },
      { label: 'Every Companion connection', icon: 'playlist_add', onClick: addAll },
      { label: 'A variable', icon: 'data_object', onClick: () => add('var', { op: 'truthy', var: '' }) },
      { label: 'A Companion button’s light', icon: 'lightbulb', onClick: () => add('button', { loc: { page: 1, row: 0, col: 0 } }) },
    ]);
  } }, ic('add'), 'Add something to watch');
  return h('div', {},
    section({ title: 'What it watches', note: () => `${c.items.length} item${c.items.length === 1 ? '' : 's'}` }, true, list,
      addBtn),
    section({ title: 'Arrangement', note: () => (c.layout === 'list' ? 'List' : 'Tiles') }, false,
      field('Arrange', seg(w, 'status.layout', [['grid', 'Tiles'], ['list', 'List']], { rerender: true })),
      tileSizeControls(w),
      check(w, 'status.showSummary', 'Show the overall result in the title', { defTrue: true }),
      field('Check devices every (seconds)', number(w, 'status.pingEvery', { min: 3, max: 600, placeholder: '10' }))));
}

// ---- checklist / notes
function checklistSection(w) {
  const c = w.list || (w.list = {});
  c.items ||= [];
  const mode = c.mode || 'checklist';
  const out = [h('div', { class: 'insp-lead' }, seg(w, 'list.mode', [['checklist', 'Checklist'], ['notes', 'Notes']], { rerender: true }))];
  if (mode === 'notes') {
    const area = h('textarea', { rows: 8, placeholder: 'Notes everyone sees…' });
    area.value = S.shared[w.id]?.text ?? c.text ?? '';
    let tmr;
    area.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(() => liveOp(w.id, { op: 'text', text: area.value }), 500); });
    out.push(section('Notes', true, area, h('div', { class: 'hint' }, 'Anyone can type here, or on the widget itself in Operate mode — every screen sees the same notes.')));
    return h('div', {}, ...out);
  }
  const list = h('div', { class: 'item-list' });
  c.items.forEach((it, i) => list.append(h('div', { class: 'item-row' }, text(w, `list.items.${i}.text`, { varBtn: false, placeholder: 'Item' }), listRowTools(w, 'list.items', i, c.items.length))));
  const addOne = h('button', { onclick: () => { mutate(() => findWidget(w.id).list.items.push({ id: uid('c'), text: '' }), { source: 'inspector' }); render(); } }, ic('add'), 'Add an item');
  addOne.className = 'ib';
  const bulk = h('textarea', { rows: 3, placeholder: 'One item per line' });
  const addMany = h('button', { onclick: () => {
    const lines = bulk.value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!lines.length) return;
    mutate(() => findWidget(w.id).list.items.push(...lines.map((text) => ({ id: uid('c'), text }))), { source: 'inspector' });
    render();
  } }, 'Add these lines');
  out.push(section({ title: 'Items', key: 'checklist items', note: () => `${c.items.length}` }, true, list, addOne, more(w, 'Paste a list', [], bulk, addMany)));
  const day = select(w, 'list.resetDay', ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => [i, d]));
  day.addEventListener('change', () => edit(w, 'list.resetDay', parseInt(day.value, 10)));
  const time = timeField({ value: c.resetTime || '06:00', onChange: (v) => edit(w, 'list.resetTime', v) });
  const resetRows = [field('Untick everything', seg(w, 'list.reset', [['never', 'Never'], ['daily', 'Every day'], ['weekly', 'Every week']], { rerender: true }))];
  if (c.reset === 'weekly') resetRows.push(field('On', day, time));
  if (c.reset === 'daily') resetRows.push(field('At', time));
  resetRows.push(h('button', { onclick: () => liveOp(w.id, { op: 'reset' }) }, h('span', { class: 'material-icons' }, 'restart_alt'), ' Untick all now'));
  resetRows.push(check(w, 'list.showProgress', 'Show a progress bar', { defTrue: true }));
  resetRows.push(h('div', { class: 'hint' }, 'Ticks are shared: tick an item on one iPad and it’s ticked everywhere. Tap ↺ on the widget to untick all.'));
  out.push(section({ title: 'Starting over', note: () => ({ daily: 'Every day', weekly: 'Every week' }[c.reset] || 'By hand') }, false, ...resetRows));
  return h('div', {}, ...out);
}

// ---- webpage
function webSection(w) {
  const c = w.web || (w.web = {});
  return section('Webpage', true,
    field('Web address', text(w, 'web.url', { placeholder: 'e.g. 192.168.1.50:1025' })),
    h('div', { class: 'row' }, h('button', { onclick: () => { const u = String(c.url || '').trim(); if (u) window.open(/^https?:/i.test(u) ? u : 'http://' + u, '_blank'); } }, 'Open in a new tab')),
    h('div', { class: 'hint' }, 'Good for ProPresenter stage displays, Planning Center Live, OBS or vMix web controls, a projector’s web page or a weather radar. Some websites refuse to be shown inside other pages — if it stays blank, that site doesn’t allow it. Sites behind a “verify you’re human” check often loop inside a page on an iPad, because Safari hides their cookies from embedded pages: turn on the open button below and use the site in its own tab instead.'),
    slider(w, 'web.zoom', 'Zoom', 0.25, 2, 0.05, 1, '×'),
    check(w, 'web.interactive', 'Let people tap inside the page', { defTrue: true }),
    more(w, 'More', ['web.showReload', 'web.showOpen', 'web.refresh'],
      check(w, 'web.showReload', 'Show a reload button', { defTrue: true }),
      check(w, 'web.showOpen', 'Show a button to open it in its own tab'),
      field('Reload by itself every (seconds)', number(w, 'web.refresh', { min: 0, max: 86400, placeholder: 'Never' }))));
}


// ---- channel strip looks (Appearance tab)
function shapeControls(w, base) {
  const out = [field('Shape', seg(w, `${base}.shape`, [['rect', 'Square'], ['rounded', 'Rounded'], ['pill', 'Pill']], { rerender: true }))];
  if ((getPath(w, `${base}.shape`) || 'rounded') === 'rounded') out.push(slider(w, `${base}.radius`, 'Corners', 0, 40, 1, 8, 'px'));
  return out;
}
function heightSlider(w, path, label, max) {
  const el = slider(w, path, label, 0, max, 1, 0, 'px');
  el.querySelector('input[type=range]').dataset.zero = 'Auto';
  const val = el.querySelector('.slider-val');
  const fix = () => { if (!(getPath(findWidget(w.id) || w, path) > 0)) val.textContent = 'Auto'; };
  el.querySelector('input').addEventListener('input', fix);
  el.querySelector('input').addEventListener('dblclick', fix);
  fix();
  return el;
}
function clearBtn(w, path, label = 'Default') {
  return h('button', { title: 'Back to the default', onclick: () => edit(w, path, undefined, { rerender: true }) }, label);
}

function stripNameSection(w) {
  const sp = w.strip || (w.strip = {});
  const nb = sp.name || {};
  const bar = nb.bar || 'top';
  const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { edit(w, 'strip.name.image', await fileToDataURL(file.files[0], 400), { rerender: true }); } catch { toast('Could not read that image', 'error'); }
  });
  const N = (...ks) => ks.map((k) => 'strip.name.' + k);
  return section({ title: 'Name and color', sw: { on: !nb.hidden, set: (on) => edit(w, 'strip.name.hidden', on ? undefined : true, { rerender: true }) } }, true,
    field('Channel color', color(w, 'strip.color', '#3b82f6'), companionColorBtn(w)),
    field('Show the color', seg(w, 'strip.name.bar', [['top', 'Above'], ['bottom', 'Below'], ['left', 'Side'], ['full', 'Fill'], ['none', 'No']], { rerender: true })),
    field('Name sits at the', seg(w, 'strip.name.position', [['top', 'Top of the strip'], ['bottom', 'Bottom']])),
    h('div', { class: 'type-row' },
      h('label', { class: 'field' }, h('span', {}, 'Size'), number(w, 'strip.name.fontSize', { min: 6, max: 120, placeholder: String(w.style?.fontSize || 14) })),
      h('label', { class: 'field' }, h('span', {}, 'Color'), color(w, 'strip.name.textColor', w.style?.fg || '#e2e8f0')),
      field('Alignment', iconSeg(w, 'strip.name.align', [['left', 'format_align_left', 'Left'], ['center', 'format_align_center', 'Center'], ['right', 'format_align_right', 'Right']]))),
    check(w, 'strip.name.wrap', 'Let long names use two lines'),
    more(w, 'Box shape and outline', N('barSize', 'shape', 'radius', 'height', 'bg', 'border', 'borderWidth', 'showText'),
      ['top', 'bottom', 'left'].includes(bar) ? slider(w, 'strip.name.barSize', 'Color bar', 1, 24, 1, 4, 'px') : null,
      ...shapeControls(w, 'strip.name'),
      heightSlider(w, 'strip.name.height', 'Height', 200),
      swatches(w, bar !== 'full' ? ['strip.name.bg', 'Box', '#1e2533'] : null, ['strip.name.border', 'Outline', '#ffffff']),
      field('Outline width', number(w, 'strip.name.borderWidth', { min: 1, max: 12, placeholder: '1' })),
      check(w, 'strip.name.showText', 'Show the name', { defTrue: true }),
      h('button', { type: 'button', class: 'reset-btn', onclick: () => { mutate(() => { const x = findWidget(w.id).strip.name || {}; for (const k of ['bg', 'border', 'borderWidth', 'textColor', 'height', 'radius', 'shape', 'barSize']) delete x[k]; }, { source: 'inspector' }); render(); } }, 'Reset these')),
    more(w, 'Picture', N('image'),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => file.click() }, nb.image ? 'Replace…' : 'Add a picture…'), file,
        nb.image ? h('button', { type: 'button', class: 'danger', onclick: () => edit(w, 'strip.name.image', undefined, { rerender: true }) }, 'Remove') : null),
      ...(nb.image ? [
        field('Fit', seg(w, 'strip.name.imageFit', [['cover', 'Fill'], ['contain', 'Fit'], ['fill', 'Stretch']])),
        slider(w, 'strip.name.imageOpacity', 'Opacity', 0.05, 1, 0.05, 1),
        check(w, 'strip.name.textShadow', 'Shadow behind the name', { defTrue: true }),
      ] : [h('div', { class: 'hint keep' }, 'E.g. a photo of the singer, behind the name.')])));
}

function stripButtonLooks(w) {
  const sp = w.strip || (w.strip = {});
  const onKey = sp.mute?.meaning === 'on';
  const both = sp.mute?.enabled && sp.solo?.enabled;
  if (!sp.mute?.enabled && !sp.solo?.enabled) return null;
  const body = [field('They sit', seg(w, 'strip.buttons.position', [['top', 'Above the fader'], ['bottom', 'Below it']]))];
  if (both) body.push(field('Arranged', seg(w, 'strip.buttons.layout', [['stack', 'Stacked'], ['row', 'Side by side']])),
    field('First', seg(w, 'strip.buttons.soloFirst', [[true, 'Solo'], [false, onKey ? 'ON' : 'Mute']])));
  for (const [k, noun, def] of [['mute', onKey ? 'ON' : 'Mute', onKey ? '#16a34a' : '#dc2626'], ['solo', 'Solo', '#eab308']]) {
    if (!sp[k]?.enabled) continue;
    const B = (...ks) => ks.map((x) => `strip.${k}.${x}`);
    if (both) body.push(subhead(`${noun} button`));
    body.push(field('Text', text(w, `strip.${k}.label`, { varBtn: false, placeholder: noun.toUpperCase() })),
      field('Colors', swatches(w, [`strip.${k}.color`, 'Lit', def], [`strip.${k}.onText`, 'Lit text', '#ffffff'], [`strip.${k}.offBg`, 'Unlit', '#262d3a'], [`strip.${k}.offText`, 'Unlit text', '#c0c6d0'])),
      more(w, `${noun} size and shape`, B('fontSize', 'shape', 'radius', 'height'),
        field('Text size', number(w, `strip.${k}.fontSize`, { min: 6, max: 80, placeholder: 'Auto' })),
        ...shapeControls(w, `strip.${k}`),
        heightSlider(w, `strip.${k}.height`, 'Height', 140),
        h('button', { type: 'button', class: 'reset-btn', onclick: () => { mutate(() => { const x = findWidget(w.id).strip[k]; for (const y of ['offBg', 'offText', 'onText', 'fontSize', 'shape', 'radius', 'height']) delete x[y]; }, { source: 'inspector' }); render(); } }, 'Reset these')));
  }
  return section({ title: both ? (onKey ? 'ON and Solo buttons' : 'Mute and Solo buttons') : sp.mute?.enabled ? (onKey ? 'ON button' : 'Mute button') : 'Solo button', key: 'strip button looks', note: () => (sp.buttons?.position === 'bottom' ? 'Below the fader' : 'Above the fader') }, false, ...body);
}


// ---- status board tile size
function tileSizeControls(w) {
  const c = w.status || {};
  const grid = (c.layout || 'grid') !== 'list';
  const auto = (path, label, max) => {
    const el = slider(w, path, label, 0, max, 2, 0, 'px');
    el.querySelector('input[type=range]').dataset.zero = 'Auto';
    const val = el.querySelector('.slider-val');
    const fix = () => { if (!(getPath(findWidget(w.id) || w, path) > 0)) val.textContent = 'Auto'; };
    el.querySelector('input').addEventListener('input', fix);
    el.querySelector('input').addEventListener('dblclick', fix);
    fix();
    return el;
  };
  return h('div', { class: 'field' },
    auto('status.tileW', grid ? 'Tile width' : 'Row width', 600),
    auto('status.tileH', grid ? 'Tile height' : 'Row height', 300),
    grid ? field('Columns (0 fits as many as it can)', number(w, 'status.columns', { min: 0, max: 12, placeholder: '0' })) : null,
    check(w, 'status.stretch', grid ? 'Stretch tiles to fill each row' : 'Rows fill the full width', { defTrue: true }),
    slider(w, 'status.gap', 'Space between', 0, 30, 1, 8, 'px'),
    h('div', { class: 'hint' }, 'Slide to 0 for automatic. Double-click a slider to reset it. Text size is on the Appearance tab.'));
}


/** "Use Companion's color": copies the current color of the strip's ON / Mute Companion button into the channel color. */
function companionColorBtn(w) {
  const btn = h('button', { class: 'ib small-btn', title: 'Set the channel color to the current color of the ON / Mute button’s Companion button' },
    h('span', { class: 'material-icons' }, 'colorize'), 'Copy from Companion');
  btn.addEventListener('click', async (e) => {
    e.preventDefault();
    const m = findWidget(w.id)?.strip?.mute || {};
    // the Companion button it presses, or the one its light follows
    const l = (m.action !== 'toggleVar' && m.loc) || m.fbLoc || m.loc;
    if (!m.enabled || !l) return toast('Set up the ON / Mute button’s Companion button first (Function tab)');
    const key = `${l.page}/${l.row}/${l.col}`;
    let color = S.buttons[key]?.color;
    if (!color) {
      try {
        const r = await api(`/api/companion/buttons?page=${l.page}&rows=${+l.row + 1}&cols=${+l.col + 1}`);
        color = r.cells.find((c) => c.row === +l.row && c.col === +l.col)?.color;
      } catch {}
    }
    if (!color) return toast(`Couldn’t read Companion button ${key} — is Companion connected?`, 'error');
    if (/^#?0{6}$/.test(color)) return toast(`Companion button ${key} is black right now — turn the channel on (or set a color in Companion) and try again`);
    edit(w, 'strip.color', color, { rerender: true });
    toast(`Channel color set from Companion button ${key}`);
  });
  return btn;
}
