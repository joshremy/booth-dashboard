// Layers panel: every widget on the page, top-most first. Drag to restack, lock, hide, rename.
import { S, bus, mutate, currentPage, findWidget } from './state.js';
import { h, promptDialog } from './ui.js';
import { TYPES, WIDGET_ICONS } from './widgets.js';
import { layersTopFirst, zOrder, moveLayer } from './editor.js';


export function layerName(w) {
  if (w.name) return w.name;
  const l = String(w.label || '').replace(/\\n|\n/g, ' ').trim();
  return l || TYPES[w.type];
}

export function renderLayersPanel(el) {
  const scroll = el.scrollTop;
  el.innerHTML = '';
  const list = layersTopFirst(currentPage());
  const hasSel = S.selection.size > 0;
  const tool = (where, label, title) => h('button', { disabled: !hasSel, title, onclick: () => zOrder(where) }, label);
  el.append(
    h('div', { class: 'layers-tools' },
      tool('front', '⤒ Front', 'Bring to front (⇧⌘])'),
      tool('forward', '↑ Forward', 'Bring forward one step (⌘])'),
      tool('backward', '↓ Back', 'Send backward one step (⌘[)'),
      tool('back', '⤓ Bottom', 'Send to back (⇧⌘[)')),
    h('div', { class: 'hint', style: { marginBottom: '8px' } }, 'Top of the list = in front. Drag ⋮⋮ to restack. Double-click a name to rename. 🔒 locks a layer so canvas clicks go through it (great for background panels).'),
  );
  if (!list.length) {
    el.append(h('div', { class: 'empty-insp' }, 'No widgets on this page yet.'));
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
  name.addEventListener('dblclick', async (e) => {
    e.stopPropagation();
    const v = await promptDialog('Layer name', w.name || layerName(w));
    if (v != null) mutate(() => { findWidget(w.id).name = v.trim() || undefined; });
  });
  const toggle = (key, onIcon, offIcon, title) => h('button', {
    class: w[key] ? 'on' : '', title,
    onclick: (e) => { e.stopPropagation(); mutate(() => { const t = findWidget(w.id); t[key] = !t[key] || undefined; }); },
  }, w[key] ? onIcon : offIcon);
  const grip = h('span', { class: 'layer-grip', title: 'Drag to restack' }, '⋮⋮');
  const row = h('div', { class: 'layer' + (sel ? ' sel' : '') + (w.hidden ? ' is-hidden' : ''), dataset: undefined },
    grip, typeIcon, name,
    toggle('hidden', '🚫', '👁', 'Hide in Operate mode'),
    toggle('locked', '🔒', '🔓', 'Lock (ignore clicks on the canvas)'));
  row.dataset.id = w.id;
  row.addEventListener('click', (e) => {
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
