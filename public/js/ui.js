// Small UI helpers: modals, confirm, prompt, popovers, element builder.
import { S, knownVariables, ls, loadCatalog } from './state.js';
import { MATERIAL_ICONS } from './material-icons.js';
import { EMOJI_CATEGORIES } from './emoji.js';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list') try { el[k] = v; } catch { el.setAttribute(k, v); }
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

/** A pop-up window. root: where it goes (the pop-up layer, #modal-root, unless given). */
export function modal({ title, body, buttons = [], wide = false, cls = '', onClose, root = document.getElementById('modal-root') }) {
  const back = h('div', { class: 'modal-back' });
  const before = document.activeElement;
  let closed = false;
  const close = (v) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', key);
    back.remove();
    if (before?.isConnected && before !== document.body) before.focus({ preventScroll: true });
    onClose && onClose(v);
  };
  // Esc closes the front pop-up; Tab stays inside it
  const key = (e) => {
    const all = document.querySelectorAll('.modal-back');
    if (all[all.length - 1] !== back || e.defaultPrevented) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(undefined); }
    if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      if (e.shiftKey && (a === first || a === box)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    }
  };
  const foot = h('div', { class: 'modal-foot' });
  for (const b of buttons) foot.append(h('button', { class: b.cls || '', onclick: () => { const r = b.onClick ? b.onClick() : undefined; if (r !== false) close(b.value); } }, b.label));
  const box = h('div', { class: `modal ${wide ? 'wide' : ''} ${cls}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Pop-up', tabindex: -1 },
    title ? h('div', { class: 'modal-head' }, h('span', {}, title), h('button', { class: 'modal-x', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => close(undefined) }, h('span', { class: 'material-icons' }, 'close'))) : null,
    h('div', { class: 'modal-body' }, body),
    buttons.length ? foot : null);
  back.append(box);
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(undefined); });
  root.append(back);
  document.addEventListener('keydown', key);
  box.focus({ preventScroll: true });
  return { close, el: box };
}

/**
 * Option pop-up: a question and a big button per option (plus Cancel).
 * options: [{ label, color }]. Resolves to the chosen index, or null when cancelled.
 */
export function choiceDialog(title, options, { confirm = null, root } = {}) {
  // confirm(i): optional "Are you sure?" asked over the pop-up before the pick counts;
  // saying no goes back to the options
  return new Promise((resolve) => {
    let picked = null, busy = false;
    let m;
    const grid = h('div', { class: 'choice-grid' + (options.length > 3 ? ' two' : '') },
      ...options.map((o, i) => h('button', {
        class: 'choice-btn', style: o.color ? `--c:${o.color}` : '',
        onclick: async (e) => {
          if (picked != null || busy) return;
          const b = e.currentTarget;
          if (confirm) {
            busy = true;
            const ok = await confirm(i);
            busy = false;
            if (!ok) return;
          }
          picked = i;
          // make the pick obvious: it pops, glows and gets a tick while the others fade, then the pop-up closes
          b.classList.add('picked');
          b.insertAdjacentHTML('afterbegin', '<span class="material-icons choice-tick">check_circle</span>');
          grid.classList.add('has-pick');
          setTimeout(() => m.close(i), 520);
        },
      }, o.label || `Option ${i + 1}`)));
    m = modal({
      body: h('div', { class: 'choice-body' }, title ? h('div', { class: 'choice-title' }, title) : null, grid),
      cls: 'confirm opt-popup',
      buttons: [{ label: 'Cancel', value: null }],
      onClose: () => resolve(picked),
      root,
    });
  });
}

export function confirmDialog(message, okLabel = 'OK', danger = false, { root } = {}) {
  return new Promise((resolve) => {
    modal({
      root,
      body: h('div', {}, message),
      cls: 'confirm',
      buttons: [
        { label: 'Cancel', value: false },
        { label: okLabel, value: true, cls: danger ? 'danger' : 'primary' },
      ],
      onClose: (v) => resolve(!!v),
    });
  });
}

export function promptDialog(title, value = '', { type = 'text', placeholder = '' } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type, value, placeholder });
    let result = null;
    const m = modal({
      title,
      body: input,
      buttons: [
        { label: 'Cancel', value: null },
        { label: 'OK', cls: 'primary', onClick: () => { result = input.value; } },
      ],
      onClose: () => resolve(result),
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { result = input.value; m.close(); } });
    input.focus();
    input.select();
  });
}

let openPop = null;
export function closePopover() { if (openPop) { openPop.remove(); openPop = null; } }

/**
 * Variable picker popover. Shows every known Companion variable with its live value.
 * onPick(ref) is called with "connection:name".
 */
export function variablePicker(anchor, onPick, { extra = [] } = {}) {
  closePopover();
  const input = h('input', { placeholder: 'Search or type connection:variable…' });
  const list = h('div', { class: 'pop-list' });
  const pop = h('div', { class: 'popover' }, input, list);
  document.body.append(pop);
  openPop = pop;
  const r = anchor.getBoundingClientRect();
  const left = Math.min(window.innerWidth - 340, Math.max(8, r.right - 330));
  let top = r.bottom + 6;
  if (top + 360 > window.innerHeight) top = Math.max(8, r.top - 366);
  Object.assign(pop.style, { left: left + 'px', top: top + 'px' });

  const fill = () => {
    const q = input.value.trim().toLowerCase();
    list.innerHTML = '';
    const mine = [...new Set([...extra, ...knownVariables()])];
    // every Companion variable too (searched by name and description)
    const words = q.split(/\s+/).filter(Boolean);
    const hit = (...t) => { const hay = t.join(' ').toLowerCase(); return words.every((x) => hay.includes(x)); };
    const all = mine.filter((v) => !q || hit(v, S.catalogDesc.get(v) || ''));
    if (q && S.catalogDesc.size) {
      const seen = new Set(all);
      for (const [ref, d] of S.catalogDesc) {
        if (all.length > 400) break;
        if (!seen.has(ref) && hit(ref, d)) all.push(ref);
      }
    }
    if (q.includes(':') && !all.includes(q)) {
      list.append(h('div', { class: 'pop-item hl', onclick: () => { closePopover(); onPick(input.value.trim()); } },
        h('span', { class: 'var-name' }, `Use “${input.value.trim()}”`)));
    }
    if (!all.length && !q.includes(':')) list.append(h('div', { class: 'pop-head' }, 'No variables yet — add them in the Variables tab, or type connection:variable'));
    if (!q && S.catalogDesc.size) list.append(h('div', { class: 'pop-head' }, `Your variables — type to search all ${S.catalogDesc.size.toLocaleString()} Companion variables`));
    for (const v of all) {
      const val = S.values[v];
      const desc = S.catalogDesc.get(v);
      list.append(h('div', { class: 'pop-item', onclick: () => { closePopover(); onPick(v); } },
        h('span', { class: 'var-name' }, v, desc ? h('small', { class: 'var-desc' }, desc) : null),
        h('span', { class: 'var-val' + (val == null ? ' missing' : '') }, val == null ? '—' : val)));
    }
  };
  loadCatalog().then(() => { if (openPop === pop) fill(); });
  input.addEventListener('input', fill);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
    if (e.key === 'Enter') { const first = list.querySelector('.pop-item'); first && first.click(); }
  });
  fill();
  setTimeout(() => input.focus(), 20);
  setTimeout(() => {
    const off = (e) => { if (!pop.contains(e.target) && e.target !== anchor) { closePopover(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  });
}

export function insertAtCursor(input, text) {
  const s = input.selectionStart ?? input.value.length;
  const e = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, s) + text + input.value.slice(e);
  input.selectionStart = input.selectionEnd = s + text.length;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

/** Shrink an uploaded image to a reasonable data URL. */
export function fileToDataURL(file, maxSize = 600) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (file.type === 'image/svg+xml' || file.type === 'image/gif') return resolve(reader.result);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxSize / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.88));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const FAVORITE_ICONS = ('mic mic_off mic_external_on record_voice_over headset volume_up volume_down volume_off graphic_eq equalizer tune ' +
  'videocam videocam_off video_camera_front photo_camera camera switch_video live_tv tv monitor desktop_windows cast cast_connected screen_share ' +
  'play_arrow pause stop fiber_manual_record radio_button_checked skip_next skip_previous fast_forward fast_rewind replay repeat loop shuffle ' +
  'sensors podcasts wifi_tethering stream broadcast_on_personal settings_input_antenna lightbulb highlight wb_sunny brightness_high brightness_low light_mode dark_mode flare ' +
  'slideshow present_to_all subtitles closed_caption music_note queue_music lyrics church auto_stories celebration groups person ' +
  'zoom_in zoom_out center_focus_strong pan_tool open_with control_camera arrow_upward arrow_downward arrow_back arrow_forward ' +
  'check check_circle close cancel block warning error info help power_settings_new restart_alt refresh sync lock lock_open ' +
  'home dashboard grid_view apps menu more_horiz settings build timer schedule alarm hourglass_empty notifications campaign star favorite').split(' ');

/** Small preview element for an icon value ("mi:name" or emoji). */
export function iconPreview(icon) {
  const box = h('div', { class: 'icon-preview' });
  if (icon && icon.startsWith('mi:')) box.append(h('span', { class: 'material-icons' }, icon.slice(3)));
  else box.textContent = icon || '';
  return box;
}

/**
 * Icon picker popover with two sections: Google Material Icons and Apple emoji.
 * onPick(value) gets "mi:name", an emoji, or '' for no icon.
 */
export function iconPicker(anchor, onPick) {
  closePopover();
  let tab = ls.get('iconTab', 'material');
  const search = h('input', { placeholder: 'Search icons… (e.g. mic, camera, play, light)' });
  const tabs = h('div', { class: 'icon-tabs' });
  const scroll = h('div', { class: 'icon-scroll' });
  const pop = h('div', { class: 'popover icon-pop' }, tabs, search, scroll);
  document.body.append(pop);
  openPop = pop;
  const r = anchor.getBoundingClientRect();
  const left = Math.min(window.innerWidth - 450, Math.max(8, r.right - 440));
  let top = r.bottom + 6;
  if (top + 480 > window.innerHeight) top = Math.max(8, window.innerHeight - 490);
  Object.assign(pop.style, { left: left + 'px', top: top + 'px' });
  const pick = (v) => { closePopover(); onPick(v); };

  const renderTabs = () => {
    tabs.innerHTML = '';
    for (const [k, l] of [['material', 'Material icons'], ['emoji', 'Emoji'], ['none', 'No icon']]) {
      tabs.append(h('button', { class: tab === k ? 'active' : '', onclick: () => { if (k === 'none') return pick(''); tab = k; ls.set('iconTab', k); renderTabs(); fill(); } }, l));
    }
  };
  const fill = () => {
    const q = search.value.trim().toLowerCase().replace(/\s+/g, '_');
    scroll.innerHTML = '';
    if (tab === 'material') {
      const mk = (n) => h('button', { title: n.replace(/_/g, ' '), onclick: () => pick('mi:' + n) }, h('span', { class: 'material-icons' }, n));
      if (!q) {
        scroll.append(h('div', { class: 'icon-cat' }, 'Booth favorites'));
        scroll.append(h('div', { class: 'icon-grid' }, ...FAVORITE_ICONS.filter((n) => MATERIAL_ICONS.includes(n)).map(mk)));
        scroll.append(h('div', { class: 'icon-cat' }, 'All icons (search to find more)'));
      }
      const list = MATERIAL_ICONS.filter((n) => !q || n.includes(q)).slice(0, 600);
      const grid = h('div', { class: 'icon-grid' });
      for (const n of list) grid.append(h('button', { title: n.replace(/_/g, ' '), onclick: () => pick('mi:' + n) }, h('span', { class: 'material-icons' }, n)));
      if (!list.length) scroll.append(h('div', { class: 'pop-head' }, 'No matching icons'));
      scroll.append(grid);
    } else {
      const qq = search.value.trim().toLowerCase();
      for (const cat of EMOJI_CATEGORIES) {
        const items = cat.items.filter((i) => !qq || i.keywords.includes(qq) || cat.name.toLowerCase().includes(qq));
        if (!items.length) continue;
        scroll.append(h('div', { class: 'icon-cat' }, cat.name));
        const grid = h('div', { class: 'icon-grid' });
        for (const i of items) grid.append(h('button', { title: i.keywords, onclick: () => pick(i.char) }, i.char));
        scroll.append(grid);
      }
    }
  };
  search.addEventListener('input', fill);
  search.addEventListener('keydown', (e) => e.key === 'Escape' && closePopover());
  renderTabs();
  fill();
  if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => search.focus(), 20);
  setTimeout(() => {
    const off = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) { closePopover(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  });
}

// ---------------------------------------------------------------- right-click menus
let openMenu = null;
export function closeContextMenu() {
  if (!openMenu) return;
  openMenu.cleanup();
  openMenu = null;
}

/**
 * Show a context menu at (x, y). Items:
 *   '-'                               separator
 *   { header: 'Text' }                small heading
 *   { label, icon, shortcut, onClick, disabled, checked, danger, submenu: [...] }
 * icon is a Material icon name.
 */
export function contextMenu(x, y, items) {
  closeContextMenu();
  const menus = [];
  const build = (list, level) => {
    const el = h('div', { class: 'ctx-menu', role: 'menu' });
    let sub = null, subTimer = null;
    const closeSub = () => { if (sub) { sub.remove(); menus.splice(menus.indexOf(sub), 1); sub = null; } };
    for (const it of list) {
      if (!it) continue;
      if (it === '-') { el.append(h('div', { class: 'ctx-sep' })); continue; }
      if (it.header) { el.append(h('div', { class: 'ctx-head' }, it.header)); continue; }
      const disabled = it.disabled || (it.submenu && !it.submenu.filter(Boolean).length);
      const row = h('button', { class: 'ctx-item' + (it.danger ? ' ctx-danger' : '') + (it.submenu ? ' has-sub' : ''), role: 'menuitem', disabled: !!disabled },
        h('span', { class: 'ctx-icon material-icons' }, it.checked ? 'check' : it.icon || ''),
        h('span', { class: 'ctx-label' }, it.label),
        it.shortcut ? h('span', { class: 'ctx-key' }, it.shortcut) : null,
        it.submenu ? h('span', { class: 'ctx-arrow material-icons' }, 'chevron_right') : null);
      const openSub = () => {
        clearTimeout(subTimer);
        if (sub && sub._owner === row) return;
        closeSub();
        if (!it.submenu || disabled) return;
        sub = build(it.submenu, level + 1);
        sub._owner = row;
        const r = row.getBoundingClientRect();
        place(sub, r.right - 4, r.top - 5, r.left + 4);
      };
      row.addEventListener('pointerenter', () => { clearTimeout(subTimer); subTimer = setTimeout(openSub, it.submenu ? 80 : 150); });
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        if (disabled) return;
        if (it.submenu) return openSub();
        closeContextMenu();
        it.onClick && it.onClick();
      });
      el.append(row);
    }
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(el);
    menus.push(el);
    return el;
  };
  // Keep the menu on screen; submenus flip to the left if there's no room on the right.
  const place = (el, left, top, flipRight) => {
    const w = el.offsetWidth, hgt = el.offsetHeight;
    if (left + w > innerWidth - 6) left = flipRight != null ? flipRight - w : innerWidth - 6 - w;
    if (top + hgt > innerHeight - 6) top = Math.max(6, innerHeight - 6 - hgt);
    el.style.left = Math.max(6, left) + 'px';
    el.style.top = Math.max(6, top) + 'px';
  };
  const root = build(items, 0);
  place(root, x, y);

  const outside = (e) => { if (!menus.some((m) => m.contains(e.target))) closeContextMenu(); };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeContextMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const menu = menus.find((m) => m.contains(document.activeElement)) || root;
      const rows = [...menu.querySelectorAll('.ctx-item:not([disabled])')];
      const i = rows.indexOf(document.activeElement);
      rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
    }
    if (e.key === 'ArrowRight' && document.activeElement?.classList.contains('has-sub')) { e.preventDefault(); document.activeElement.click(); menus[menus.length - 1].querySelector('.ctx-item:not([disabled])')?.focus(); }
    if (e.key === 'ArrowLeft' && menus.length > 1) { e.preventDefault(); const owner = menus[menus.length - 1]._owner; menus.pop().remove(); owner?.focus(); }
  };
  const gone = () => closeContextMenu();
  let closed = false;
  setTimeout(() => {
    if (closed) return; // closed again already: leaving these behind would shut the next menu
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('contextmenu', outside, true);
  });
  document.addEventListener('keydown', key, true);
  window.addEventListener('blur', gone);
  window.addEventListener('resize', gone);
  openMenu = {
    cleanup() {
      closed = true;
      for (const m of menus) m.remove();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('contextmenu', outside, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', gone);
      window.removeEventListener('resize', gone);
    },
  };
}

// ---------------------------------------------------------------- date & time pickers
// The browser's own pickers can't be styled, so these match the app and animate in.
const pad2 = (n) => String(n).padStart(2, '0');
let openPicker = null;
function closePicker() {
  if (!openPicker) return;
  const p = openPicker;
  openPicker = null;
  p.cleanup();
  p.anchor.classList.remove('open');
  p.el.classList.remove('show');
  setTimeout(() => p.el.remove(), 200);
}
/** Show `el` as an animated pop-up under (or above) `anchor`. */
function showPickerPop(anchor, el) {
  closePicker();
  el.classList.add('pick-pop');
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, hgt = el.offsetHeight;
  const below = r.bottom + 8 + hgt < window.innerHeight - 8 || r.top < hgt + 16;
  el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + 'px';
  el.style.top = (below ? r.bottom + 8 : r.top - 8 - hgt) + 'px';
  el.classList.add(below ? 'below' : 'above');
  anchor.classList.add('open');
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) closePicker(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); closePicker(); } };
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  document.addEventListener('keydown', key, true);
  openPicker = { el, anchor, cleanup: () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); } };
  el.offsetHeight;
  el.classList.add('show');
}

const fmtTime = (v) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v || '');
  if (!m) return 'Choose a time';
  const H = +m[1], ap = H < 12 ? 'AM' : 'PM', h12 = H % 12 || 12;
  return `${h12}:${m[2]} ${ap}`;
};

/** A time field ("HH:MM", 24-hour value) with a matching pop-up: hour / minute / AM-PM columns. */
export function timeField({ value = '09:00', onChange }) {
  let cur = value || '09:00';
  const label = h('span', {}, fmtTime(cur));
  const btn = h('button', { class: 'pick-field', type: 'button' }, h('span', { class: 'material-icons' }, 'schedule'), label, h('span', { class: 'material-icons pick-caret' }, 'expand_more'));
  const set = (v) => { cur = v; label.textContent = fmtTime(v); onChange && onChange(v); };
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    if (openPicker?.anchor === btn) return closePicker();
    const [H0, M0] = cur.split(':').map(Number);
    let H = H0, M = M0;
    const big = h('div', { class: 'pick-big' });
    const cols = h('div', { class: 'time-cols' });
    // Build the three columns once; selecting only moves the highlight (no redraw = no flicker).
    const mkCol = (items, pick) => {
      const c = h('div', { class: 'time-col' });
      for (const it of items) {
        const b = h('button', { type: 'button', onclick: () => { pick(it.v); update(c); } }, it.label);
        b.dataset.v = it.v;
        c.append(b);
      }
      return c;
    };
    const hourCol = mkCol([...Array(12)].map((_, i) => ({ v: i + 1, label: String(i + 1) })), (v) => { H = (v % 12) + (H >= 12 ? 12 : 0); });
    const minCol = mkCol([...Array(12)].map((_, i) => ({ v: i * 5, label: pad2(i * 5) })), (v) => { M = v; });
    const apCol = mkCol([{ v: 'AM', label: 'AM' }, { v: 'PM', label: 'PM' }], (v) => { H = (H % 12) + (v === 'PM' ? 12 : 0); });
    cols.append(hourCol, minCol, apCol);
    const centre = (c, smooth) => {
      const on = c.querySelector('.on');
      if (!on) return;
      const top = on.offsetTop - c.clientHeight / 2 + on.offsetHeight / 2;
      if (Math.abs(c.scrollTop - top) > 1) c.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
    };
    const mark = (c, v) => { for (const b of c.children) b.classList.toggle('on', b.dataset.v === String(v)); };
    // a minute that isn't on the 5-minute list (from − / +) gets its own row
    const ensureMinute = () => {
      if ([...minCol.children].some((b) => b.dataset.v === String(M))) return;
      [...minCol.querySelectorAll('.extra')].forEach((b) => b.remove());
      const b = h('button', { type: 'button', class: 'extra', onclick: () => update(minCol) }, pad2(M));
      b.dataset.v = M;
      const after = [...minCol.children].find((x) => +x.dataset.v > M);
      minCol.insertBefore(b, after || null);
    };
    const update = (changedCol, smooth = true) => {
      const v = `${pad2(H)}:${pad2(M)}`;
      big.textContent = fmtTime(v);
      if (v !== cur) set(v);
      ensureMinute();
      mark(hourCol, H % 12 || 12);
      mark(minCol, M);
      mark(apCol, H >= 12 ? 'PM' : 'AM');
      for (const c of [hourCol, minCol, apCol]) if (!changedCol || c !== changedCol) centre(c, smooth);
      if (changedCol) centre(changedCol, true);
    };
    const draw = () => update(null, true);
    // fine-tune by one minute
    const nudge = (d) => { let t = H * 60 + M + d; t = (t + 1440) % 1440; H = Math.floor(t / 60); M = t % 60; draw(); };
    const quick = h('div', { class: 'pick-quick' }, ...[['8:00 AM', 8, 0], ['9:00 AM', 9, 0], ['10:30 AM', 10, 30], ['6:00 PM', 18, 0]].map(([l, hh, mm]) => h('button', { type: 'button', onclick: () => { H = hh; M = mm; draw(); } }, l)));
    const pop = h('div', { class: 'time-pop' },
      h('div', { class: 'pick-head' },
        h('button', { type: 'button', class: 'pick-nav', title: '1 minute earlier', onclick: () => nudge(-1) }, h('span', { class: 'material-icons' }, 'remove')),
        big,
        h('button', { type: 'button', class: 'pick-nav', title: '1 minute later', onclick: () => nudge(1) }, h('span', { class: 'material-icons' }, 'add'))),
      h('div', { class: 'time-col-labels' }, h('span', {}, 'Hour'), h('span', {}, 'Minute'), h('span', {}, '')),
      cols, quick,
      h('div', { class: 'pick-foot' }, h('button', { type: 'button', class: 'primary', onclick: closePicker }, 'Done')));
    showPickerPop(btn, pop);
    update(null, false); // start centred, without any scrolling animation
  });
  btn.setValue = (v) => { cur = v; label.textContent = fmtTime(v); };
  return btn;
}

const parseYmd = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const toYmd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** A date field ("YYYY-MM-DD") with a calendar pop-up; min / max limit what can be picked. */
export function dateField({ value, min, max, onChange }) {
  let cur = value;
  const fmt = (v) => { const d = parseYmd(v); return d ? d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : 'Choose a date'; };
  const label = h('span', {}, fmt(cur));
  const btn = h('button', { class: 'pick-field', type: 'button' }, h('span', { class: 'material-icons' }, 'calendar_month'), label, h('span', { class: 'material-icons pick-caret' }, 'expand_more'));
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    if (openPicker?.anchor === btn) return closePicker();
    const lo = parseYmd(min), hi = parseYmd(max);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let view = parseYmd(cur) || today;
    view = new Date(view.getFullYear(), view.getMonth(), 1);
    const title = h('div', { class: 'pick-title' });
    const grid = h('div', { class: 'cal-grid' });
    const prev = h('button', { type: 'button', class: 'pick-nav', title: 'Previous month' }, h('span', { class: 'material-icons' }, 'chevron_left'));
    const next = h('button', { type: 'button', class: 'pick-nav', title: 'Next month' }, h('span', { class: 'material-icons' }, 'chevron_right'));
    const draw = (dir = 0) => {
      title.textContent = view.toLocaleDateString([], { month: 'long', year: 'numeric' });
      const first = new Date(view);
      const start = new Date(first); start.setDate(1 - first.getDay());
      const sel = parseYmd(cur);
      const days = h('div', { class: 'cal-days' + (dir ? (dir > 0 ? ' slide-left' : ' slide-right') : '') });
      for (let i = 0; i < 42; i++) {
        const d = new Date(start); d.setDate(start.getDate() + i);
        const out = (lo && d < lo) || (hi && d > hi);
        const cls = ['cal-day', d.getMonth() !== view.getMonth() ? 'other' : '', sel && d.getTime() === sel.getTime() ? 'sel' : '', d.getTime() === today.getTime() ? 'today' : ''].filter(Boolean).join(' ');
        days.append(h('button', { type: 'button', class: cls, disabled: out, onclick: () => { cur = toYmd(d); label.textContent = fmt(cur); onChange && onChange(cur); closePicker(); } }, String(d.getDate())));
      }
      grid.innerHTML = '';
      grid.append(days);
      const prevEnd = new Date(view.getFullYear(), view.getMonth(), 0);
      const nextStart = new Date(view.getFullYear(), view.getMonth() + 1, 1);
      prev.disabled = !!lo && prevEnd < lo;
      next.disabled = !!hi && nextStart > hi;
    };
    prev.onclick = () => { view = new Date(view.getFullYear(), view.getMonth() - 1, 1); draw(-1); };
    next.onclick = () => { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); draw(1); };
    const todayOk = !(lo && today < lo) && !(hi && today > hi);
    const pop = h('div', { class: 'cal-pop' },
      h('div', { class: 'pick-head' }, prev, title, next),
      h('div', { class: 'cal-week' }, ...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => h('span', {}, d))),
      grid,
      h('div', { class: 'pick-foot' },
        h('button', { type: 'button', disabled: !todayOk, onclick: () => { cur = toYmd(today); label.textContent = fmt(cur); onChange && onChange(cur); closePicker(); } }, 'Today'),
        h('button', { type: 'button', class: 'primary', onclick: closePicker }, 'Close')));
    draw();
    showPickerPop(btn, pop);
  });
  return btn;
}
