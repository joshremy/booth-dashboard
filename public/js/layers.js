// Layers panel: every widget on the page, top-most first. Drag to restack, lock, hide, rename.
import { S, bus, mutate, currentPage, findWidget } from './state.js';
import { h, promptDialog } from './ui.js';
import { TYPES, WIDGET_ICONS } from './widgets.js';
import { layersTopFirst, moveLayer } from './editor.js';


export function layerName(w) {
  if (w.name) return w.name;
  const l = String(w.label || '').replace(/\\n|\n/g, ' ').trim();
  return l || TYPES[w.type];
}

export function renderLayersPanel(el) {
  const scroll = el.scrollTop;
  el.innerHTML = '';
  const list = layersTopFirst(currentPage());
  el.append(h('div', { class: 'side-note' }, 'Top of the list is in front. Drag to restack, double-click to rename.'));
  if (!list.length) {
    el.append(h('div', { class: 'side-empty' }, 'Nothing on this page yet.'));
    return;
  }
  const box = h('div', { class: 'layer-list' });
  list.forEach((w, i) => box.append(layerRow(w, i, box)));
  el.append(box);
  el.scrollTop = scroll;
}

function layerRow(w, index, box) {
  const sel = S.selection.has(w.id);
  const typeIcon = h('span', { class: 'layer-type' });
  typeIcon.append(h('span', { class: 'material-icons' }, WIDGET_ICONS[w.type] || 'help_outline'));
  const name = h('span', { class: 'layer-name', title: layerName(w) }, layerName(w), w.name ? null : h('small', {}, TYPES[w.type]));
  const rename = async () => {
    const v = await promptDialog('Layer name', w.name || layerName(w));
    if (v != null) mutate(() => { findWidget(w.id).name = v.trim() || undefined; });
  };
  const toggle = (key, onIcon, offIcon, title) => h('button', {
    type: 'button', class: 'icon-btn' + (w[key] ? ' on' : ''), title, 'aria-label': title, 'aria-pressed': String(!!w[key]),
    onclick: (e) => { e.stopPropagation(); mutate(() => { const t = findWidget(w.id); t[key] = !t[key] || undefined; }); },
  }, h('span', { class: 'material-icons' }, w[key] ? onIcon : offIcon));
  const grip = h('span', { class: 'layer-grip', title: 'Drag to restack' }, h('span', { class: 'material-icons' }, 'drag_indicator'));
  const row = h('div', { class: 'layer' + (sel ? ' sel' : '') + (w.hidden ? ' is-hidden' : ''), dataset: undefined },
    grip, typeIcon, name,
    toggle('hidden', 'visibility_off', 'visibility', w.hidden ? 'Hidden in Operate mode. Click to show' : 'Hide in Operate mode'),
    toggle('locked', 'lock', 'lock_open', w.locked ? 'Locked. Click to unlock' : 'Lock (clicks on the canvas go through it)'));
  row.dataset.id = w.id;
  row.addEventListener('click', (e) => {
    // the first click redraws the list, so a dblclick event would get lost: count clicks instead
    if (e.detail > 1 && e.target.closest('.layer-name')) return rename();
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      if (S.selection.has(w.id)) S.selection.delete(w.id); else S.selection.add(w.id);
    } else S.selection = new Set([w.id]);
    bus.emit('selection');
  });
  grip.addEventListener('pointerdown', (e) => startDrag(e, w, index, row, box));
  return row;
}

function startDrag(ev, w, fromIndex, row, box) {
  ev.preventDefault();
  ev.stopPropagation();
  grip(row).setPointerCapture(ev.pointerId);
  row.classList.add('dragging');
  const marker = h('div', { class: 'layer-drop' });
  let target = fromIndex;
  const rows = () => [...box.querySelectorAll('.layer')];
  const onMove = (e) => {
    const rs = rows();
    let idx = rs.length;
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { idx = i; break; }
    }
    target = idx;
    if (idx >= rs.length) box.append(marker); else box.insertBefore(marker, rs[idx]);
  };
  const onUp = () => {
    grip(row).removeEventListener('pointermove', onMove);
    marker.remove();
    row.classList.remove('dragging');
    // target is an insertion point in the current list; adjust for the removed row
    const to = target > fromIndex ? target - 1 : target;
    if (to !== fromIndex) moveLayer(w.id, to);
  };
  grip(row).addEventListener('pointermove', onMove);
  grip(row).addEventListener('pointerup', onUp, { once: true });
  grip(row).addEventListener('pointercancel', onUp, { once: true });
}
const grip = (row) => row.querySelector('.layer-grip');
