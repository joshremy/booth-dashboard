// Left rail → Add: every widget there is, by what it's for, with a search. Click one to add it, or drag
// it onto the canvas to choose where it goes.
import { bus, toast } from './state.js';
import { h } from './ui.js';
import { CAMERA_TOOLS, TOOL_ITEMS, WIDGET_ICONS } from './widgets.js';
import { addWidget, addCameraTool, canvasPoint } from './editor.js';
import { chooseImage } from './inspector.js';

const tool = (key) => [...CAMERA_TOOLS, ...TOOL_ITEMS].find((t) => t.key === key);
const W = (type, label, what, words = '') => ({ id: type, label, what, words, icon: WIDGET_ICONS[type], add: (at) => addWidget(type, at) });
const T = (key, label, what, words = '') => ({ id: key, label, what, words, icon: tool(key).icon, add: (at) => { const w = addCameraTool(key, at); if (key === 'image') chooseImage(w); return w; } });

/** [group, items]. Also what the command palette (⌘K) offers under "Add". */
export const ADD_GROUPS = [
  ['Controls', [
    W('button', 'Button', 'Presses Companion buttons, changes page, sets variables…', 'press tap action trigger'),
    W('fader', 'Fader', 'A slider that sets a level', 'slider volume level'),
    W('dial', 'Dial', 'A knob that sets a level', 'knob rotary encoder'),
    W('switch', 'Switch', 'Two sides, each with its own actions', 'toggle on off'),
    W('strip', 'Channel strip', 'Fader, meter, mute and solo together', 'audio mixer mute solo channel'),
  ]],
  ['Display', [
    T('label', 'Text', 'Words or a live Companion value', 'label title variable value clock time'),
    W('meter', 'Meter', 'A bar driven by a variable', 'level audio vu bar'),
    T('image', 'Image', 'A picture or logo', 'picture photo logo'),
    T('panel', 'Panel', 'A box to group widgets', 'group box background frame'),
    W('web', 'Webpage', 'Stage display, Planning Center, a device’s page…', 'website browser url planning center'),
    W('ndi', 'NDI video', 'A live NDI picture', 'video camera monitor source'),
  ]],
  ['Camera (PTZ)', [
    T('joystick', 'Joystick', 'Pan and tilt', 'ptz pan tilt camera'),
    T('pan', 'Pan slider', 'Left and right only', 'ptz camera'),
    T('tilt', 'Tilt slider', 'Up and down only', 'ptz camera'),
    T('zoom', 'Zoom', 'Zoom rocker', 'ptz camera'),
    T('focus', 'Focus', 'Focus rocker', 'ptz camera'),
    T('track', 'Auto tracking', 'Video with tracking controls', 'follow person ptz camera'),
    T('trackbtns', 'Tracking buttons', 'Just the tracking controls', 'follow person ptz camera'),
  ]],
  ['Booth tools', [
    T('status', 'Status board', 'Shows which devices are up', 'ping online device monitor'),
    T('checklist', 'Checklist', 'Things to tick off', 'todo list tasks'),
    T('notes', 'Notes', 'A shared notepad', 'text memo'),
  ]],
];

const matches = (it, group, q) => q.toLowerCase().split(/\s+/).every((w) => `${it.label} ${it.what} ${it.words} ${group}`.toLowerCase().includes(w));

/** Tap adds in the middle; dragging past a few pixels carries it to the canvas instead. */
function tapOrDrag(btn, it) {
  let dragged = false;
  btn.addEventListener('click', () => { if (!dragged) it.add(null); dragged = false; });
  btn.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    dragged = false;
    const sx = ev.clientX, sy = ev.clientY;
    let ghost = null;
    const move = (e) => {
      // a touch that starts by going up or down is a scroll
      if (!ghost && (Math.hypot(e.clientX - sx, e.clientY - sy) < 8 || (ev.pointerType !== 'mouse' && Math.abs(e.clientY - sy) > Math.abs(e.clientX - sx)))) return;
      if (!ghost) {
        dragged = true;
        ghost = h('div', { class: 'add-ghost' }, h('span', { class: 'material-icons' }, it.icon), it.label);
        document.body.append(ghost);
        document.body.classList.add('dragging-companion');
      }
      ghost.style.left = e.clientX + 'px';
      ghost.style.top = e.clientY + 'px';
    };
    const end = (e) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (!ghost) return;
      ghost.remove();
      document.body.classList.remove('dragging-companion');
      setTimeout(() => { dragged = false; }, 0);
      if (e.type === 'pointercancel') return;
      const r = document.getElementById('canvas').getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return toast('Drop it on the canvas to place it');
      it.add(canvasPoint(e));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
}

export function renderAddPanel(el, { addPage }) {
  if (el.childElementCount) return; // nothing in it changes: keep the search and the scroll position
  const search = h('input', { type: 'search', placeholder: 'Search widgets', 'aria-label': 'Search widgets' });
  const list = h('div', { class: 'add-groups' });
  const draw = () => {
    const q = search.value.trim();
    list.replaceChildren();
    for (const [group, items] of ADD_GROUPS) {
      const hit = q ? items.filter((it) => matches(it, group, q)) : items;
      if (!hit.length) continue;
      list.append(h('div', { class: 'side-label' }, group), h('div', { class: 'add-grid' }, ...hit.map((it) => {
        const b = h('button', { type: 'button', class: 'add-tile', 'data-add': it.id, title: it.what }, h('span', { class: 'material-icons' }, it.icon), h('span', {}, it.label));
        tapOrDrag(b, it);
        return b;
      })));
    }
    if (!list.childElementCount) list.append(h('div', { class: 'side-empty' }, `Nothing called “${q}”.`));
  };
  search.addEventListener('input', draw);
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') list.querySelector('.add-tile')?.click(); });
  draw();
  el.append(
    h('div', { class: 'search-box' }, h('span', { class: 'material-icons' }, 'search'), search),
    list,
    h('div', { class: 'side-label' }, 'Whole pages'),
    h('button', { type: 'button', class: 'side-row', onclick: () => addPage() }, h('span', { class: 'material-icons' }, 'dashboard_customize'), h('span', {}, h('b', {}, 'Start from a layout'), h('small', {}, 'Ready-made pages and your presets'))),
    h('button', { type: 'button', class: 'side-row', onclick: () => bus.emit('left-panel', 'companion') }, h('span', { class: 'material-icons' }, 'grid_view'), h('span', {}, h('b', {}, 'Bring in Companion buttons'), h('small', {}, 'One at a time, or a whole page'))));
}
