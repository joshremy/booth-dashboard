// Sidebar panels: variable library + Companion button browser.
import { S, bus, mutate, api, toast, ls, findWidget, currentPage, actionHasLoc, loadCatalog, connectionValues, uid } from './state.js';
import { DEFAULTS } from './widgets.js';
import { h, modal } from './ui.js';
import { addWidget } from './editor.js';

// ---------------------------------------------------------------- variables
const SUGGESTED = ['internal:time_hms', 'internal:time_hm', 'internal:date_iso', 'internal:instance_errors', 'internal:instance_oks'];

// live values of whole connections, for the "All Companion variables" list
const valCache = new Map(); // label -> { at, values }
async function groupValues(label, maxAge = 1500) {
  const c = valCache.get(label);
  if (c && Date.now() - c.at < maxAge) return c.values;
  const values = await connectionValues(label);
  valCache.set(label, { at: Date.now(), values });
  return values;
}
const MAX_ROWS = 400;
/** Every word of the search must appear in the name or description (any order). */
const matcher = (q) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return (...texts) => { const hay = texts.join(' ').toLowerCase(); return words.every((w) => hay.includes(w)); };
};

export function renderVariablesPanel(el) {
  el.innerHTML = '';
  clearInterval(el._liveTimer);
  const lib = () => S.dashboard.watchVariables;
  const inLib = (ref) => lib().includes(ref);
  const toggleLib = (ref) => {
    if (inLib(ref)) mutate((d) => (d.watchVariables = d.watchVariables.filter((x) => x !== ref)), { source: 'vars' });
    else mutate((d) => d.watchVariables.push(ref), { source: 'vars' });
    renderMine();
    for (const b of el.querySelectorAll(`.star[data-ref="${CSS.escape(ref)}"]`)) b.classList.toggle('on', inLib(ref));
  };
  const copyRef = (ref) => {
    const t = `$(${ref})`;
    (navigator.clipboard?.writeText(t) || Promise.reject()).then(() => toast(`Copied ${t}`), () => toast(t));
  };

  // ---- search
  const search = h('input', { type: 'search', placeholder: 'Search every Companion variable…' });
  const countLine = h('div', { class: 'hint' }, 'Loading the list from Companion…');

  // ---- my variables (library + used by widgets)
  const mine = h('div', { class: 'var-list' });
  const renderMine = () => {
    mine.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    const m = matcher(q);
    const match = (r) => !q || m(r, S.catalogDesc.get(r) || '');
    const libRefs = lib().filter(match);
    const used = Object.keys(S.values).filter((k) => !inLib(k) && match(k)).sort();
    if (!lib().length) mine.append(h('div', { class: 'hint' }, 'Tap ☆ next to any variable below to keep it here. Every variable here shows up first in the $( ) pickers and stays up to date.'));
    for (const ref of libRefs) mine.append(myRow(ref, true));
    if (used.length) {
      mine.append(h('div', { class: 'pop-head', style: { marginTop: '8px' } }, 'Also used by widgets'));
      for (const ref of used) mine.append(myRow(ref, false));
    }
  };
  const myRow = (ref, removable) => {
    const v = S.values[ref];
    const desc = S.catalogDesc.get(ref);
    return h('div', { class: 'var-item' },
      h('span', { class: 'var-name', title: `$(${ref})` }, ref, desc ? h('small', { class: 'var-desc' }, desc) : null),
      h('span', { class: 'var-val' + (v == null ? ' missing' : ''), 'data-ref': ref }, v == null ? '—' : v),
      removable ? h('button', { class: 'star on', title: 'Remove from my variables', 'data-ref': ref, onclick: () => toggleLib(ref) }, '★') : h('span'));
  };

  // ---- all Companion variables, grouped by connection
  const all = h('div', { class: 'cat-list' });
  const openGroups = new Set(ls.get('varOpenGroups', []));
  const catRow = (label, name, desc, values) => {
    const ref = `${label}:${name}`;
    const v = values?.[name];
    return h('div', { class: 'var-item cat-item' },
      h('span', { class: 'var-name', title: `$(${ref})` }, h('span', { class: 'cat-ref' }, name), desc && desc !== name ? h('small', { class: 'var-desc' }, desc) : null),
      h('span', { class: 'var-val' + (v == null ? ' missing' : ''), 'data-cref': ref }, v == null ? '—' : v),
      h('span', { class: 'cat-tools' },
        h('button', { class: 'star' + (inLib(ref) ? ' on' : ''), 'data-ref': ref, title: 'Keep in my variables', onclick: () => toggleLib(ref) }, inLib(ref) ? '★' : '☆'),
        h('button', { title: `Copy $(${ref})`, onclick: () => copyRef(ref) }, h('span', { class: 'material-icons' }, 'content_copy'))));
  };
  const fillGroup = async (box, g, names) => {
    const values = await groupValues(g.label);
    box.innerHTML = '';
    const list = names || g.vars;
    for (const [n, d] of list.slice(0, MAX_ROWS)) box.append(catRow(g.label, n, d, values));
    if (list.length > MAX_ROWS) box.append(h('div', { class: 'hint' }, `Showing ${MAX_ROWS} of ${list.length} — search to find the rest.`));
  };
  const renderAll = () => {
    all.innerHTML = '';
    const cat = S.catalog;
    if (!cat?.groups?.length) {
      all.append(h('div', { class: 'hint' }, cat?.error ? `Couldn’t load the list: ${cat.error}. You can still add variables by name below.` : 'Loading…'));
      return;
    }
    const q = search.value.trim().toLowerCase();
    const m = matcher(q);
    let shown = 0;
    for (const g of cat.groups) {
      const matches = q ? g.vars.filter(([n, d]) => m(`${g.label}:${n}`, d)) : g.vars;
      if (q && !matches.length) continue;
      const box = h('div', { class: 'cat-body' });
      const det = h('details', { class: 'cat-group' }, h('summary', {}, h('span', {}, g.label), h('span', { class: 'cat-count' }, q ? `${matches.length} of ${g.vars.length}` : String(g.vars.length))), box);
      det.dataset.label = g.label;
      if (q ? shown < 8 : openGroups.has(g.label)) { det.open = true; fillGroup(box, g, q ? matches : null); }
      det.addEventListener('toggle', () => {
        if (!q) { if (det.open) openGroups.add(g.label); else openGroups.delete(g.label); ls.set('varOpenGroups', [...openGroups]); }
        if (det.open && !box.childElementCount) fillGroup(box, g, q ? matches : null);
      });
      all.append(det);
      shown++;
    }
    if (!shown) all.append(h('div', { class: 'hint' }, 'No Companion variables match.'));
  };
  let searchTimer;
  search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { renderMine(); renderAll(); }, 180); });

  // ---- add by name (for anything not in the list)
  const input = h('input', { placeholder: 'connection:variable  e.g. atem:pgm1_input' });
  const result = h('div', { class: 'hint' });
  const add = async () => {
    const ref = input.value.trim().replace(/^\$\((.*)\)$/, '$1');
    if (!ref.includes(':')) return (result.textContent = 'Use the form connection:variable — e.g. internal:time_hms or custom:scene');
    try {
      const r = await api('/api/variable?ref=' + encodeURIComponent(ref));
      result.textContent = r.found ? `✓ ${ref} = ${r.value}` : `“${ref}” wasn’t found in Companion (added anyway — check the spelling / connection label).`;
      S.values[ref] = r.found ? r.value : null;
    } catch { result.textContent = 'Companion offline — added anyway.'; }
    if (!inLib(ref)) mutate((d) => d.watchVariables.push(ref), { source: 'vars' });
    input.value = '';
    renderMine();
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && add());

  el._renderList = renderMine;
  el.append(
    h('div', { class: 'var-search' }, search, countLine),
    h('div', { class: 'var-section-title' }, h('span', { class: 'material-icons' }, 'star'), 'My variables'),
    mine,
    h('div', { class: 'var-section-title' }, h('span', { class: 'material-icons' }, 'data_object'), 'All Companion variables'),
    all,
    h('details', { class: 'insp-section', style: { marginTop: '12px' } }, h('summary', {}, 'Add a variable by name'),
      h('div', { class: 'insp-body' },
        h('div', { class: 'row' }, input, h('button', { class: 'primary', onclick: add }, 'Add')), result,
        h('div', { class: 'hint' }, 'For anything not in the list above. Custom variables are ', h('code', {}, 'custom:name'), '.'),
        h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '4px' } },
          ...SUGGESTED.filter((x) => !inLib(x)).map((x) => h('button', { class: 'var-btn', onclick: () => { input.value = x; add(); } }, '+ ' + x))))),
  );
  renderMine();
  renderAll();
  loadCatalog(true).then((c) => {
    const n = (c.groups || []).reduce((a, g) => a + g.vars.length, 0);
    countLine.textContent = c.ok ? `${n.toLocaleString()} variables from ${c.groups.length} connections — tap a connection to see its values, or search.` : `Couldn’t read the full list from Companion (${c.error}).`;
    renderMine();
    renderAll();
  });

  // keep the visible values live while the panel is open
  el._liveTimer = setInterval(async () => {
    if (!el.isConnected || el.classList.contains('hidden')) return;
    for (const det of el.querySelectorAll('.cat-group[open]')) {
      const values = await groupValues(det.dataset.label);
      for (const n of det.querySelectorAll('.var-val[data-cref]')) {
        const name = n.dataset.cref.slice(det.dataset.label.length + 1);
        const v = values[name];
        const t = v == null ? '—' : v;
        if (n.textContent !== t) n.textContent = t;
        n.classList.toggle('missing', v == null);
      }
    }
  }, 2000);
}

/** Light-weight live refresh of values in the variables panel. */
export function updateVariablesPanel(el) {
  for (const n of el.querySelectorAll('.var-val[data-ref]')) {
    const v = S.values[n.dataset.ref];
    n.textContent = v == null ? '—' : v;
    n.classList.toggle('missing', v == null);
  }
}

// ---------------------------------------------------------------- Companion pages & grid
// Page names and grid size come straight from Companion (same as its Buttons page).
let pagesCache = null, pagesAt = 0;
export function companionPages(force = false) {
  if (!force && pagesCache && Date.now() - pagesAt < 30000) return pagesCache;
  pagesAt = Date.now();
  pagesCache = api('/api/companion/pages').catch(() => ({ ok: false, pages: [], grid: null }));
  return pagesCache;
}
const gridDims = (info) => {
  const g = info?.grid;
  if (g && Number.isFinite(g.maxRow) && Number.isFinite(g.maxColumn)) return { rows: g.maxRow + 1, cols: g.maxColumn + 1, fromCompanion: true };
  return { rows: ls.get('cRows', 4), cols: ls.get('cCols', 8), fromCompanion: false };
};

/** Search box for Companion pages: type a number or part of a page name. */
function pagePicker(getPage, onChange) {
  const input = h('input', { class: 'page-search', placeholder: 'Search Companion pages…', autocomplete: 'off' });
  const list = h('div', { class: 'page-results hidden' });
  const box = h('div', { class: 'page-picker' }, h('span', { class: 'material-icons' }, 'search'), input, list);
  let pages = [];
  const label = (p) => `${p.page} · ${p.name && p.name !== 'PAGE' ? p.name : 'Page ' + p.page}`;
  const showCurrent = () => {
    const p = pages.find((x) => x.page === getPage());
    input.value = p ? label(p) : `Page ${getPage()}`;
  };
  const fill = () => {
    const q = input.value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const num = /^\d+$/.test(q) ? parseInt(q, 10) : null;
    let res = pages.filter((p) => !q || (num != null ? String(p.page).startsWith(q) : words.every((w) => `${p.page} ${p.name}`.toLowerCase().includes(w))));
    if (!q) res = res.filter((p) => p.count > 0 || p.page === getPage());
    list.innerHTML = '';
    if (!res.length) list.append(h('div', { class: 'page-empty' }, pages.length ? 'No pages match' : 'Page names aren’t available — type a page number'));
    for (const p of res.slice(0, 120)) {
      list.append(h('button', { class: 'page-item' + (p.count ? '' : ' empty') + (p.page === getPage() ? ' current' : ''), onpointerdown: (e) => { e.preventDefault(); pick(p.page); } },
        h('span', { class: 'page-num' }, String(p.page)),
        h('span', { class: 'page-name' }, p.name && p.name !== 'PAGE' ? p.name : h('i', {}, 'unnamed')),
        h('span', { class: 'page-count' }, p.count ? `${p.count} button${p.count === 1 ? '' : 's'}` : 'empty')));
    }
  };
  const pick = (n) => { list.classList.add('hidden'); input.blur(); onChange(n); };
  input.addEventListener('focus', () => { input.select(); input.value = ''; fill(); list.classList.remove('hidden'); });
  input.addEventListener('input', fill);
  input.addEventListener('blur', () => setTimeout(() => { list.classList.add('hidden'); showCurrent(); }, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = list.querySelector('.page-item');
      if (first) first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      else if (/^\d+$/.test(input.value.trim())) pick(parseInt(input.value.trim(), 10));
    }
    if (e.key === 'Escape') { e.stopPropagation(); input.blur(); }
  });
  companionPages().then((r) => { pages = r.pages || []; showCurrent(); });
  return { el: box, refresh: showCurrent, pages: () => pages };
}

/**
 * A Companion page as a grid of live buttons.
 * onPick(loc, info) — tapped. onDrag(loc, info, pointerEvent) — dragged and released (return true if handled).
 */
function gridView({ page, current, onPick, onPage, onDrag, compact = false }) {
  let curPage = page;
  const wrap = h('div', { class: 'field cgrid-view' });
  const grid = h('div', { class: 'cgrid' });
  const status = h('div', { class: 'hint' });
  const title = h('div', { class: 'cgrid-title' });
  const rowsIn = h('input', { type: 'number', min: 1, max: 16, title: 'Rows on each Companion page' });
  const colsIn = h('input', { type: 'number', min: 1, max: 16, title: 'Columns on each Companion page' });
  const manual = h('div', { class: 'row cgrid-manual hidden' }, h('label', { class: 'field' }, h('span', {}, 'Rows'), rowsIn), h('label', { class: 'field' }, h('span', {}, 'Columns'), colsIn));
  let info = null;
  let cells = [];
  const load = async () => {
    const p = curPage;
    onPage && onPage(p);
    picker.refresh();
    info = await companionPages();
    const dims = gridDims(info);
    if (!dims.fromCompanion) {
      manual.classList.remove('hidden');
      rowsIn.value = dims.rows; colsIn.value = dims.cols;
    }
    const R = dims.fromCompanion ? dims.rows : Math.max(1, parseInt(rowsIn.value, 10) || dims.rows);
    const C = dims.fromCompanion ? dims.cols : Math.max(1, parseInt(colsIn.value, 10) || dims.cols);
    ls.set('cRows', R); ls.set('cCols', C);
    const pinfo = (info.pages || []).find((x) => x.page === p);
    title.textContent = pinfo ? `Page ${p}${pinfo.name && pinfo.name !== 'PAGE' ? ' — ' + pinfo.name : ''} · ${pinfo.count} button${pinfo.count === 1 ? '' : 's'}` : `Page ${p}`;
    grid.style.gridTemplateColumns = `repeat(${C}, 1fr)`;
    grid.innerHTML = '';
    status.textContent = 'Reading Companion page ' + p + '…';
    try {
      const data = await api(`/api/companion/buttons?page=${p}&rows=${R}&cols=${C}`);
      if (p !== curPage) return;
      const map = new Map(data.cells.map((c) => [`${c.row}/${c.col}`, c]));
      cells = [];
      let images = 0;
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        const cell = map.get(`${r}/${c}`) || {};
        const t = cell.text?.replace(/\\n/g, '\n');
        const loc = { page: p, row: r, col: c, text: t };
        const filled = !!t || (!!cell.color && !/^#?0{6}$/.test(cell.color));
        const cur = current && current.page === p && current.row === r && current.col === c;
        const btn = h('button', { class: (cell.image ? 'has-img ' : '') + (filled ? '' : 'empty ') + (cur ? 'current' : ''), title: `${p}/${r}/${c}${t ? ' — ' + t : ''}` },
          cell.image ? h('img', { src: cell.image, alt: t || '', draggable: false }) : t || `${r}/${c}`);
        if (cell.image) images++;
        cells.push({ ...loc, image: cell.image, filled });
        attachPick(btn, loc, cell);
        grid.append(btn);
      }
      status.textContent = images
        ? (onDrag ? 'Tap a button to add it, or drag it onto the canvas.' : 'Tap a button to pick it.')
        : `No image previews (${data.satellite?.error || 'Satellite API not connected'}).`;
    } catch (e) { status.textContent = 'Could not read Companion: ' + e.message; }
  };
  // tap = pick; drag (when allowed) = drop somewhere
  const attachPick = (btn, loc, cell) => {
    btn.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const sx = ev.clientX, sy = ev.clientY;
      let ghost = null;
      const move = (e) => {
        if (!onDrag) return;
        if (!ghost && Math.hypot(e.clientX - sx, e.clientY - sy) < 6) return;
        if (!ghost) {
          ghost = h('div', { class: 'cgrid-ghost' }, cell.image ? h('img', { src: cell.image }) : h('span', {}, loc.text || `${loc.row}/${loc.col}`));
          document.body.append(ghost);
          document.body.classList.add('dragging-companion');
        }
        ghost.style.left = e.clientX - 40 + 'px';
        ghost.style.top = e.clientY - 40 + 'px';
      };
      const up = (e) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (ghost) {
          ghost.remove();
          document.body.classList.remove('dragging-companion');
          onDrag(loc, cell, e);
        } else onPick(loc, cell);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  };
  const go = (n) => { curPage = Math.max(1, n); load(); };
  const step = (d) => {
    // skip empty pages when Companion told us which pages have buttons
    const pages = picker.pages().filter((p) => p.count > 0).map((p) => p.page);
    if (pages.length) {
      const next = d > 0 ? pages.find((n) => n > curPage) : [...pages].reverse().find((n) => n < curPage);
      if (next) return go(next);
      return;
    }
    go(curPage + d);
  };
  const picker = pagePicker(() => curPage, go);
  for (const i of [rowsIn, colsIn]) i.addEventListener('change', load);
  wrap.append(
    h('div', { class: 'cgrid-nav' },
      h('button', { class: 'icon-btn', title: 'Previous page with buttons', onclick: () => step(-1) }, h('span', { class: 'material-icons' }, 'chevron_left')),
      picker.el,
      h('button', { class: 'icon-btn', title: 'Next page with buttons', onclick: () => step(1) }, h('span', { class: 'material-icons' }, 'chevron_right'))),
    manual, title,
    h('div', { class: 'cgrid-wrap' + (compact ? ' compact' : '') }, grid), status);
  wrap.cells = () => cells;
  wrap.page = () => curPage;
  load();
  return wrap;
}

export function companionBrowser({ current, onPick }) {
  const m = modal({
    title: 'Pick a Companion button',
    wide: true,
    body: gridView({ page: current?.page || ls.get('cPage', 1), current, onPage: (p) => ls.set('cPage', p), onPick: (l) => { m.close(); onPick(l); } }),
  });
}

// ---------------------------------------------------------------- "Companion" sheet (toolbar)
/** Companion's logo, redrawn in one colour so it matches the other toolbar icons. */
const COMPANION_LOGO = '<svg class="cmp-logo" viewBox="0 0 24 24" aria-hidden="true"><circle cx="4.4" cy="12" r="2.9" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9.5C7.9 6.3 10.3 4.9 14.3 4.9"/><path d="M7.2 11C9.1 9.9 11.2 9.6 14.3 9.6"/><path d="M7.2 13C9.1 14.1 11.2 14.4 14.3 14.4"/><path d="M6 14.5C7.9 17.7 10.3 19.1 14.3 19.1"/></g><g fill="currentColor"><path d="M13.9 3.2 16.7 4.9 13.9 6.6Z"/><path d="M13.9 7.9 16.7 9.6 13.9 11.3Z"/><path d="M13.9 12.7 16.7 14.4 13.9 16.1Z"/><path d="M13.9 17.4 16.7 19.1 13.9 20.8Z"/><circle cx="20.1" cy="4.9" r="2"/><circle cx="20.1" cy="9.6" r="2"/><circle cx="20.1" cy="14.4" r="2"/><circle cx="20.1" cy="19.1" r="2"/></g></svg>';
/** Add a dashboard button for a Companion button, centred on `at` (canvas coords) if given. */
function addCompanionButton(l, { at = null, mirror = true } = {}) {
  const loc = { page: l.page, row: l.row, col: l.col };
  const w = addWidget('button', at);
  mutate(() => {
    const t = findWidget(w.id);
    t.actions = [{ type: 'press', loc }];
    t.label = l.text || `${l.page}/${l.row}/${l.col}`;
    if (mirror) {
      t.companion = { mode: 'image', sameAsAction: true, fit: 'cover' };
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
      t.w = t.h = 120; // square, like a Companion button
      if (at) { t.x = Math.round(cx - 60); t.y = Math.round(cy - 60); }
    }
  }, { coalesce: 'add' + w.id });
  bus.emit('selection');
  return w;
}
function pointButtonAt(id, l) {
  const loc = { page: l.page, row: l.row, col: l.col };
  mutate(() => {
    const w = findWidget(id);
    w.actions ||= [];
    const first = w.actions.find(actionHasLoc);
    if (first) first.loc = loc;
    else w.actions.unshift({ type: 'press', loc });
  });
  toast(`Button now presses ${l.page}/${l.row}/${l.col}`);
  bus.emit('selection');
}

let sheet = null;
export function closeCompanionSheet() {
  if (!sheet) return;
  sheet.cleanup();
  sheet = null;
}
export function toggleCompanionSheet(anchor, { canvasPoint } = {}) {
  if (sheet) return closeCompanionSheet();
  const mirror = h('input', { type: 'checkbox', checked: ls.get('cLook', true) });
  mirror.addEventListener('change', () => ls.set('cLook', mirror.checked));
  const selBtn = () => { const sel = [...S.selection].map(findWidget).filter(Boolean); return sel.length === 1 && sel[0].type === 'button' ? sel[0] : null; };
  let mode = 'add';
  const modeBox = h('div', { class: 'csheet-mode' });
  const renderMode = () => {
    const b = selBtn();
    modeBox.innerHTML = '';
    if (!b) { mode = 'add'; return; }
    const seg = h('div', { class: 'seg' });
    for (const [v, l] of [['add', 'Add a new button'], ['point', `Change “${(b.label || 'selected button').split('\n')[0].slice(0, 18)}”`]]) {
      seg.append(h('button', { class: mode === v ? 'active' : '', onclick: () => { mode = v; renderMode(); } }, l));
    }
    modeBox.append(h('span', { class: 'muted small' }, 'Tapping a button will:'), seg);
  };
  renderMode();
  const pick = (l) => {
    const b = selBtn();
    if (mode === 'point' && b) return pointButtonAt(b.id, l);
    addCompanionButton(l, { mirror: mirror.checked });
    toast(`Added “${(l.text || `${l.page}/${l.row}/${l.col}`).split('\n')[0]}”`);
    renderMode();
  };
  const drop = (l, cell, ev) => {
    const canvas = document.getElementById('canvas');
    const r = canvas.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return toast('Drop it on the canvas to place it');
    addCompanionButton(l, { at: canvasPoint(ev), mirror: mirror.checked });
    renderMode();
  };
  const view = gridView({ page: ls.get('cPage', 1), onPage: (p) => ls.set('cPage', p), onPick: pick, onDrag: drop, compact: true });
  const addPage = h('button', { title: 'Add every button on this Companion page, laid out like Companion', onclick: () => {
    const cells = view.cells().filter((c) => c.filled);
    if (!cells.length) return toast('No buttons on this page');
    const c = S.dashboard.canvas;
    const r0 = Math.min(...cells.map((x) => x.row)), c0 = Math.min(...cells.map((x) => x.col));
    const R = Math.max(...cells.map((x) => x.row)) - r0 + 1, C = Math.max(...cells.map((x) => x.col)) - c0 + 1;
    const gap = 10, size = Math.floor(Math.min((c.width - 40 - gap * (C - 1)) / C, (c.height - 40 - gap * (R - 1)) / R, 160));
    const page = currentPage();
    const maxZ = Math.max(1, ...page.widgets.map((x) => x.z || 1));
    mutate(() => {
      cells.forEach((cell, i) => {
        const w = { ...JSON.parse(JSON.stringify(DEFAULTS.button)), id: uid('b'), type: 'button', x: 20 + (cell.col - c0) * (size + gap), y: 20 + (cell.row - r0) * (size + gap), w: size, h: size, z: maxZ + 1 + i, rules: [] };
        w.actions = [{ type: 'press', loc: { page: cell.page, row: cell.row, col: cell.col } }];
        w.label = cell.text || `${cell.page}/${cell.row}/${cell.col}`;
        if (mirror.checked) w.companion = { mode: 'image', sameAsAction: true, fit: 'cover' };
        page.widgets.push(w);
      });
    });
    toast(`Added ${cells.length} buttons from page ${view.page()}`);
  } }, h('span', { class: 'material-icons' }, 'grid_on'), ' Add whole page');
  const el = h('div', { class: 'csheet' },
    h('div', { class: 'csheet-head' },
      h('b', {}, h('span', { class: 'cmp-logo-wrap', html: COMPANION_LOGO }), 'Add from Companion'),
      h('button', { class: 'icon-btn', title: 'Close (Esc)', onclick: closeCompanionSheet }, h('span', { class: 'material-icons' }, 'close'))),
    view,
    h('div', { class: 'csheet-foot' },
      h('label', { class: 'inline-check' }, mirror, 'Look exactly like the Companion button (live image + feedbacks)'),
      addPage),
    modeBox);
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.left)) + 'px';
  el.style.top = r.bottom + 6 + 'px';
  anchor.classList.add('open');
  const outside = (e) => {
    if (el.contains(e.target) || anchor.contains(e.target) || e.target.closest('.modal-back, .ctx-menu, .toast')) return;
    if (document.body.classList.contains('dragging-companion')) return;
    closeCompanionSheet(); // any click outside the pop-up closes it
  };
  const key = (e) => { if (e.key === 'Escape' && !(e.target instanceof Element && e.target.closest('input'))) closeCompanionSheet(); };
  const onSel = () => renderMode();
  bus.on('selection', onSel);
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  document.addEventListener('keydown', key);
  sheet = {
    cleanup() {
      el.remove();
      anchor.classList.remove('open');
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key);
      bus.off('selection', onSel);
      sheet = null;
    },
  };
}
