// Screens panel (Edit mode): every device that has the dashboard open right now, whether it's in
// Operate or Edit mode, and a live preview of the page it's showing — drawn from the same
// widgets and live values, scaled to that device's screen shape.
import { S, bus, api, toast, setPage, pageLabel } from './state.js';
import { h, modal, promptDialog } from './ui.js';
import { createWidgetEl, repaintForVars, repaintForButtons, WIDGET_ICONS, pageBgCss, paintPageFill } from './widgets.js';
import { layersTopFirst } from './editor.js';
import { lockScreens, padlock } from './lock.js';

const KIND_ICON = { tablet: 'tablet_mac', phone: 'smartphone', computer: 'computer' };
const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const hr = Math.floor(m / 60);
  return `${hr} h ${m % 60} min`;
};

/** Live mini version of a page, fitted inside a box shaped like the device's screen. */
export function pagePreview(pageId, sw, sh, W = 300) { // W: preview width in px
  const page = S.dashboard.pages.find((p) => p.id === pageId);
  const c = S.dashboard.canvas;
  const ratio = sw > 0 && sh > 0 ? sh / sw : c.height / c.width;
  const H = Math.round(Math.max(120, Math.min(340, W * ratio)));
  const box = h('div', { class: 'scr-prev', style: { width: W + 'px', height: H + 'px' } });
  if (!page) { box.append(h('div', { class: 'scr-prev-empty' }, 'Page not found')); return { box, layer: null }; }
  const bg = pageBgCss(page, c);
  box.style.background = page.background || c.background;
  const k = Math.min(W / c.width, H / c.height);
  const layer = h('div', { class: 'scr-prev-canvas', style: {
    width: c.width + 'px', height: c.height + 'px', background: bg,
    transform: `translate(${(W - c.width * k) / 2}px, ${(H - c.height * k) / 2}px) scale(${k})`,
  } });
  for (const w of layersTopFirst(page).reverse()) {
    if (w.hidden) continue;
    if (w.type === 'ndi' || w.type === 'web' || w.type === 'track') {
      // video and web pages aren't streamed into previews: a labelled stand-in instead
      layer.append(h('div', { class: 'scr-stand-in', style: { left: w.x + 'px', top: w.y + 'px', width: w.w + 'px', height: w.h + 'px', zIndex: Math.max(0, (w.z || 0) + 10) } },
        h('span', { class: 'material-icons' }, WIDGET_ICONS[w.type]), h('span', {}, w.label || (w.type === 'ndi' ? 'Video' : w.type === 'track' ? 'Auto tracking' : 'Webpage'))));
      continue;
    }
    layer.append(createWidgetEl(w));
  }
  paintPageFill(layer, page, c); // a moving page background moves in the preview too
  box.append(layer);
  return { box, layer };
}

// ---------------------------------------------------------------- one screen's details
/** The screen's size the right way round for how it's being held right now. */
function screenSize(s) {
  let sw = s.sw || 0, sh = s.sh || 0;
  if (sw && sh && s.w && s.h && (sw >= sh) !== (s.w >= s.h)) [sw, sh] = [sh, sw]; // iPads report their portrait size
  return { sw, sh };
}
/** The room the dashboard gets on that screen in Operate mode: measured there, or estimated. */
function dashArea(s) {
  if (s.aw > 0 && s.ah > 0) return { w: s.aw, h: s.ah, measured: true };
  const tabs = S.dashboard.canvas.showTabs !== false;
  return { w: s.w || 0, h: Math.max(0, (s.h || 0) - (tabs ? 64 : 0)), measured: false };
}
/** How the current canvas sits on that screen: exact fit, or how big the bars are. */
function fitText(area) {
  const c = S.dashboard.canvas;
  if (!area.w || !area.h) return { text: 'Unknown — this screen hasn’t reported its size yet', ok: false };
  const k = Math.min(area.w / c.width, area.h / c.height);
  const bx = Math.round((area.w - c.width * k) / 2), by = Math.round((area.h - c.height * k) / 2);
  const pct = Math.round(k * 100);
  if (bx <= 2 && by <= 2) return { text: `Fills it exactly (shown at ${pct}%)`, ok: true };
  return { text: `Shown at ${pct}% with empty bars ${bx > by ? `${bx} pt on the left and right` : `${by} pt at the top and bottom`}`, ok: false };
}

function openDetails(client) {
  const body = h('div', { class: 'det' });
  const draw = () => {
    body.innerHTML = '';
    const s = S.screens.find((x) => x.client === client);
    if (!s) { body.append(h('div', { class: 'auto-empty' }, 'This screen has disconnected.')); return; }
    const c = S.dashboard.canvas;
    const { sw, sh } = screenSize(s);
    const dpr = s.dpr || 1;
    const area = dashArea(s);
    const fit = fitText(area);
    const page = S.dashboard.pages.find((p) => p.id === s.pageId);
    const row = (label, value, note) => h('div', { class: 'det-row' }, h('span', { class: 'det-label' }, label), h('span', { class: 'det-val' }, h('b', {}, value), note ? h('span', { class: 'muted small' }, note) : null));
    const sameAsCanvas = area.w === c.width && area.h === c.height;
    body.append(
      // the headline: what size to make the canvas
      h('div', { class: 'det-best' + (sameAsCanvas ? ' ok' : '') },
        h('div', {},
          h('div', { class: 'det-best-label' }, 'Best canvas size for this screen'),
          h('div', { class: 'det-best-size' }, area.w && area.h ? `${area.w} × ${area.h}` : '—'),
          h('div', { class: 'muted small' }, area.measured
            ? `The exact room the dashboard gets on this screen in Operate mode${s.mode === 'operate' ? '' : ' (measured the last time it was in Operate mode)'}, after page tabs.`
            : `Estimated from its browser window${c.showTabs !== false ? ', leaving about 64 for page tabs' : ''}. It's measured exactly once this screen opens Operate mode.`)),
        area.w && area.h ? (sameAsCanvas
          ? h('span', { class: 'det-match' }, h('span', { class: 'material-icons' }, 'check_circle'), 'Your canvas is this size')
          : h('button', { class: 'primary ib', onclick: () => {
            m.close();
            bus.emit('canvas-dialog', { w: area.w, h: area.h, note: `${area.w} × ${area.h} is the room the dashboard gets on “${s.name}” in Operate mode. “Scale the widgets on every page” is ticked to keep your layouts in proportion.` });
          } }, h('span', { class: 'material-icons' }, 'aspect_ratio'), 'Use this size for the canvas…')) : null),
      h('div', { class: 'det-sec' }, 'Screen'),
      row('Screen size', sw && sh ? `${sw} × ${sh} points` : 'Unknown', sw && sh ? `${Math.round(sw * dpr)} × ${Math.round(sh * dpr)} pixels · ${dpr}× ${dpr >= 2 ? '(Retina)' : ''}` : ''),
      row('Orientation', s.w >= s.h ? 'Landscape' : 'Portrait', 'how it’s being held right now'),
      row('Browser window', s.w && s.h ? `${s.w} × ${s.h}` : 'Unknown', s.standalone ? 'the whole screen (Home Screen app)' : 'the part of the screen the browser leaves for the page'),
      row('Room for the dashboard', area.w && area.h ? `${area.w} × ${area.h}` : 'Unknown', area.measured ? 'in Operate mode, after page tabs (measured)' : 'in Operate mode, after page tabs (estimated)'),
      h('div', { class: 'det-sec' }, 'Your canvas on this screen'),
      row('Canvas size', `${c.width} × ${c.height}`),
      row('How it fits', fit.text),
      h('div', { class: 'det-sec' }, 'Device'),
      row('Device', s.autoName || s.name, s.named ? `named “${s.name}”` : ''),
      row('System', s.os || 'Unknown'),
      row('Browser', s.browser || 'Unknown'),
      row('Running as', s.standalone ? 'Home Screen app (full screen)' : 'Browser tab', s.standalone ? '' : 'Add to Home Screen gives the dashboard the whole screen'),
      row('Touch screen', s.touch ? 'Yes' : 'No'),
      row('Network address', s.ip || 'Unknown'),
      row('Mode', s.mode === 'operate' ? 'Operate' : 'Editing', s.visible ? '' : 'screen off or app in the background'),
      row('Page', page ? pageLabel(page) : 'Unknown'),
      row('Connected', new Date(s.since).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }), `for ${ago(s.since)}`),
    );
  };
  bus.on('screens', draw);
  const s0 = S.screens.find((x) => x.client === client);
  const m = modal({ title: `${s0?.name || 'Screen'} — details`, body, cls: 'det-modal', buttons: [{ label: 'Done', cls: 'primary' }], onClose: () => bus.off('screens', draw) });
  draw();
}

/** Ask a screen (or every screen) to show its name in big letters. */
async function identify(screen, name) {
  try {
    await api('/api/screens/identify', { method: 'POST', body: { screen } });
    toast(screen === 'all' ? 'Every screen is showing its name' : `“${name}” is showing its name`);
  } catch (e) { toast(e.message, 'error'); }
}

async function lockFromPanel(target, on, name) {
  const r = await lockScreens(target, on);
  if (!r) return;
  if (target === 'all') toast(on ? 'Every screen is locked' : 'Every screen is unlocked');
  else toast(`“${name}” is ${on ? 'locked' : 'unlocked'}`);
}

let open = null; // { list, layers }

export function openScreens() {
  if (open) return;
  const list = h('div', { class: 'scr-grid' });
  const st = { list, layers: [] };
  const draw = () => {
    st.layers = [];
    list.innerHTML = '';
    const screens = [...S.screens].sort((a, b) => (a.client === S.clientId ? -1 : b.client === S.clientId ? 1 : 0) || (a.mode === b.mode ? a.since - b.since : a.mode === 'operate' ? -1 : 1));
    if (!screens.length) list.append(h('div', { class: 'auto-empty' }, 'No screens connected yet.'));
    // the same device can have more than one tab open
    const perDevice = {};
    for (const s of screens) perDevice[s.device] = (perDevice[s.device] || 0) + 1;
    for (const s of screens) {
      const me = s.client === S.clientId;
      const page = S.dashboard.pages.find((p) => p.id === s.pageId);
      const { box, layer } = pagePreview(s.pageId, s.w, s.h);
      if (layer) st.layers.push(layer);
      if (!s.visible) box.append(h('div', { class: 'scr-asleep' }, h('span', { class: 'material-icons' }, 'bedtime'), 'Screen off or app in the background'));
      else if (s.locked && s.mode === 'operate') box.append(h('div', { class: 'scr-locked' }, h('div', { class: 'scr-locked-icon' }, padlock()), 'Locked'));
      const rename = h('button', { class: 'icon-btn', title: 'Rename this screen', onclick: async () => {
        const name = await promptDialog('Name this screen', s.named ? s.name : '', { placeholder: s.autoName });
        if (name == null) return;
        try { await api('/api/screens/name', { method: 'POST', body: { device: s.device, name } }); } catch (e) { toast(e.message, 'error'); }
      } }, h('span', { class: 'material-icons' }, 'edit'));
      const info = h('button', { class: 'ib scr-info', title: 'Screen size and device details', onclick: () => openDetails(s.client) }, h('span', { class: 'material-icons' }, 'info'), 'Details');
      const card = h('div', { class: 'scr-card' + (s.mode === 'operate' ? ' operate' : ' edit') + (me ? ' me' : '') },
        h('div', { class: 'scr-head' },
          h('span', { class: 'material-icons scr-kind' }, KIND_ICON[s.kind] || 'devices'),
          h('div', { class: 'scr-name' },
            h('b', { title: s.name }, s.name),
            h('div', { class: 'scr-sub' },
              h('span', { class: 'scr-tag ' + (s.mode === 'operate' ? 'op' : 'ed') }, h('span', { class: 'scr-dot' }), s.mode === 'operate' ? 'Operate' : 'Editing'),
              s.locked ? h('span', { class: 'scr-tag lk', title: s.mode === 'operate' ? 'Locked: asks for the lock PIN' : 'Locked: it will ask for the lock PIN in Operate mode' }, h('span', { class: 'material-icons' }, 'lock'), 'Locked') : null,
              me ? h('span', { class: 'scr-tag me' }, 'This screen') : null,
              h('span', { class: 'muted small' }, [s.named ? s.autoName : '', s.ip, perDevice[s.device] > 1 ? `${perDevice[s.device]} tabs` : ''].filter(Boolean).join(' · ')))),
          rename),
        box,
        h('div', { class: 'scr-foot' },
          h('span', {}, h('span', { class: 'material-icons' }, 'description'), page ? pageLabel(page) : 'Unknown page'),
          h('span', { class: 'muted small', title: 'Connected for', 'data-since': s.since }, ago(s.since))),
        h('div', { class: 'scr-btns' },
          h('button', { class: 'ib', title: 'Show this screen’s name in big letters on it for a few seconds', onclick: () => identify(s.device, s.name) }, h('span', { class: 'material-icons' }, 'center_focus_strong'), 'Identify'),
          h('button', { class: 'ib' + (s.locked ? ' scr-unlock' : ''), title: s.locked ? 'Unlock this screen' : 'Lock this screen: it asks for the lock PIN before anyone can use it', onclick: () => lockFromPanel(s.device, !s.locked, s.name) },
            h('span', { class: 'material-icons' }, s.locked ? 'lock_open' : 'lock'), s.locked ? 'Unlock' : 'Lock'),
          info,
          page && !me ? h('button', { class: 'ib', title: 'Open this page here in the editor', onclick: () => { setPage(page.id); m.close(); } }, h('span', { class: 'material-icons' }, 'edit_note'), 'Edit page') : null));
      list.append(card);
    }
    const ops = screens.filter((s) => s.mode === 'operate').length;
    const locked = screens.filter((s) => s.locked).length;
    count.textContent = `${screens.length} connected · ${ops} in Operate mode` + (locked ? ` · ${locked} locked` : '');
  };
  const count = h('span', { class: 'muted small' });
  // keep it live: screens coming and going, pages changing, live values on the previews
  const handlers = {
    screens: draw,
    dashboard: draw,
    locks: draw,
    vars: (changed) => st.layers.forEach((l) => repaintForVars(l, changed)),
    buttons: (changed) => st.layers.forEach((l) => repaintForButtons(l, changed)),
  };
  for (const [evt, fn] of Object.entries(handlers)) bus.on(evt, fn);
  const tick = setInterval(() => list.querySelectorAll('[data-since]').forEach((n) => (n.textContent = ago(+n.dataset.since))), 30000);
  const m = modal({
    title: 'Screens',
    wide: true,
    cls: 'scr-modal',
    body: h('div', {},
      h('div', { class: 'scr-top' },
        h('div', { class: 'scr-top-row' }, count,
          h('div', { class: 'scr-top-btns' },
            h('button', { class: 'ib', title: 'Every screen shows its own name in big letters for a few seconds', onclick: () => identify('all') }, h('span', { class: 'material-icons' }, 'center_focus_strong'), 'Identify all'),
            h('button', { class: 'ib', title: 'Lock every screen (including ones that connect later) until someone types the lock PIN', onclick: () => lockFromPanel('all', true) }, h('span', { class: 'material-icons' }, 'lock'), 'Lock all'),
            h('button', { class: 'ib', title: 'Unlock every screen', onclick: () => lockFromPanel('all', false) }, h('span', { class: 'material-icons' }, 'lock_open'), 'Unlock all'))),
        h('span', { class: 'hint keep' }, 'Every device with the dashboard open, and a live preview of the page each one is showing. Video and webpages show as labelled boxes.')),
      list),
    buttons: [{ label: 'Done', cls: 'primary' }],
    onClose: () => { for (const [evt, fn] of Object.entries(handlers)) bus.off(evt, fn); clearInterval(tick); open = null; },
  });
  open = st;
  draw();
  api('/api/screens').then((r) => { S.screens = r.screens || []; draw(); }).catch(() => {});
}

/** Number shown on the toolbar button: screens in Operate mode (not counting this one). */
export function operateCount() {
  return S.screens.filter((s) => s.mode === 'operate' && s.client !== S.clientId).length;
}
