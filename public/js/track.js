// Auto tracking widgets (the tracking itself runs on the dashboard computer, see tracker.js):
// - "track":     the camera's picture with everyone it can see outlined, plus Track / Stop and
//                Close / Waist / Full. Tap a person on the picture to follow them.
// - "trackbtns": the same buttons and status line, with no picture.
import { toast } from './state.js';
import { onTrack, setTrackWatch, trackSend, cycleOverlay, refreshOverlay, overlayOf, OVERLAYS } from './ndi.js';

const SHORT = { shoulders: 'Close', waist: 'Waist', full: 'Full', wide: 'Thirds' };
// Icons drawn for these buttons (24×24, in the button's text colour).
const svg = (body, w = 24) => `<svg class="trk-ico" viewBox="0 0 ${w} 24" width="${w / 24}em" height="1em" fill="currentColor" aria-hidden="true">${body}</svg>`;
const FRAME = '<rect x="2" y="4" width="20" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/>';
const FIGURE = (y) => `<circle cx="12" cy="${y}" r="1.6"/><path d="M10.1 ${y + 2.3}h3.8l.6 4.6h-1v4.4h-1.2v-4.4h-.6v4.4h-1.2v-4.4h-1z"/>`;
const SHOT_ICON = {
  shoulders: svg(`${FRAME}<circle cx="12" cy="10.6" r="3.2"/><path d="M4.8 19.2c0-3.6 3.2-5 7.2-5s7.2 1.4 7.2 5z"/>`),
  waist: svg(`${FRAME}<circle cx="12" cy="9" r="2.3"/><path d="M7.6 19.2c0-4.7 1.9-7 4.4-7s4.4 2.3 4.4 7z"/>`),
  full: svg(`${FRAME}${FIGURE(7)}`),
  wide: svg(`${FRAME}<path d="M3.5 9.33h17" stroke="currentColor" stroke-width=".9" stroke-dasharray="1.6 1.2" opacity=".75"/>${FIGURE(8.4)}`),
};
const GRID = '<rect x="2" y="4" width="20" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8.7 4.8v14.4M15.3 4.8v14.4M2.8 9.4h18.4M2.8 14.6h18.4" stroke="currentColor" stroke-width="1.2"/>';
const HIST = '<path d="M2.5 19.5h19" stroke="currentColor" stroke-width="1.6"/><path d="M3 19c2-1 3-7 5-9.5s3 5 4.5 5.2S15 8 17 6.5s2.5 7 4.5 12.5z"/>';
/** The overlay button shows what's on: the grid, the histogram, both, or a crossed-out grid. */
function overlayIcon(o) {
  if (o.thirds && o.hist) return svg(GRID) + '<span class="trk-ico-slash">/</span>' + svg(HIST);
  if (o.thirds) return svg(GRID);
  if (o.hist) return svg(HIST);
  return svg(`<g opacity=".55">${GRID}</g><path d="M3 21.5L21 2.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`);
}
const num = (v, d) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const idToKey = new Map(); // our id for a camera's settings -> the dashboard computer's key for that camera
const statuses = new Map(); // camera key -> latest state
const urls = new Map(); // camera key -> object URL of the latest picture
const blobs = new Map(); // camera key -> the latest picture itself (for the histogram)
let container = null;

/** The camera settings a tracking widget sends to the dashboard computer. */
export function camOf(w) {
  const t = w.track || {};
  return { proto: t.proto || 'canon', host: String(t.host || '').trim(), port: t.port || '', video: t.video || 'auto', ndi: t.ndi || '' };
}
const idOf = (cam) => JSON.stringify([cam.proto, cam.host, String(cam.port), cam.video, cam.ndi]);
const keyOf = (el) => el._trackId && idToKey.get(el._trackId);
/** Latest state for a widget's camera (the inspector shows it). */
export function trackStatusOf(w) {
  const k = idToKey.get(idOf(camOf(w)));
  return k ? statuses.get(k) : null;
}

onTrack((m) => {
  if (m.type === 'track-keys') {
    idToKey.clear();
    for (const [id, k] of Object.entries(m.map || {})) idToKey.set(id, k);
    for (const el of allEls()) { const u = urls.get(keyOf(el)); if (u) showFrame(el, u); update(el); }
  } else if (m.type === 'track-status') {
    statuses.set(m.cam, m);
    for (const el of elsFor(m.cam)) update(el);
  }
}, (key, blob) => {
  const url = URL.createObjectURL(blob);
  blobs.set(key, blob);
  const old = urls.get(key);
  urls.set(key, url);
  for (const el of elsFor(key)) showFrame(el, url);
  if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
});

const allEls = () => (container ? [...container.querySelectorAll('.w-track, .w-trackbtns')] : []);
const elsFor = (key) => allEls().filter((el) => keyOf(el) === key);

/** Call after the canvas is (re)rendered: watch exactly the cameras on screen. */
export function syncTrack(canvasEl) {
  container = canvasEl;
  const list = new Map();
  for (const el of allEls()) {
    const cam = camOf(el._w);
    const id = idOf(cam);
    el._trackId = id;
    if (!cam.host && !cam.ndi) continue;
    const frames = el._w.type === 'track' || !!list.get(id)?.frames;
    list.set(id, { id, ...cam, frames });
  }
  setTrackWatch([...list.values()]);
}

// ---------------------------------------------------------------- painting
export function paintTrack(el, face, e, st) {
  const w = el._w, t = w.track || {};
  const video = w.type === 'track';
  const accent = st.fill || '#22c55e';
  const sizes = true; // which ones: the framing checkboxes (none ticked: no framing buttons)
  const shown = Object.keys(SHORT).filter((k) => !t.btn || t.btn[k] !== false); // framing buttons this widget shows
  const label = e.label && t.showLabel !== false ? esc(e.label) : '';
  face.innerHTML = `<div class="trk${video ? '' : ' trk-novideo'}" style="font-size:${num(st.fontSize, 14)}px;--trk-accent:${accent}">
    ${video
      ? `<div class="trk-video"><img class="trk-img ndi-img" alt=""><canvas class="ndi-ov"></canvas><canvas class="ndi-hist"></canvas><div class="trk-boxes"><div class="trk-outlines"></div></div><div class="trk-msg"></div>${t.showLabel !== false ? '<div class="trk-label" style="display:none"></div>' : ''}</div>`
      : label ? `<div class="trk-title">${label}</div>` : ''}
    <div class="trk-bar">
      <button class="trk-go" type="button"><span class="material-icons">center_focus_weak</span><span class="trk-go-t trk-t">Track</span></button>
      ${video && t.showOverlay !== false ? `<button class="trk-ovb${overlayOf(el) !== OVERLAYS[0] ? ' on' : ''}${overlayOf(el).thirds && overlayOf(el).hist ? ' both' : ''}" type="button" title="Overlay: ${overlayOf(el).label}">${overlayIcon(overlayOf(el))}</button>` : ''}
      ${sizes && shown.length ? `<div class="trk-sizes">${shown.map((k) => `<button type="button" data-size="${k}" title="${SHORT[k]}">${SHOT_ICON[k]}<span class="trk-t">${SHORT[k]}</span></button>`).join('')}</div>` : ''}
    </div>
    <div class="trk-status"></div>
  </div>`;
  el._trackId = idOf(camOf(w));
  const img = face.querySelector('.trk-img');
  if (img) img.addEventListener('load', () => { drawBoxes(el); refreshOverlay(el); });
  el._ovBlob = () => blobs.get(keyOf(el));
  const url = urls.get(keyOf(el));
  if (url) showFrame(el, url);
  update(el);
}

function showFrame(el, url) {
  const img = el.querySelector('.trk-img');
  if (img && img.src !== url) img.src = url;
}

function update(el) {
  const go = el.querySelector('.trk-go');
  if (!go) return;
  const w = el._w, cam = camOf(w);
  const s = statuses.get(keyOf(el));
  const tracking = !!s?.tracking;
  go.classList.toggle('on', tracking);
  go.querySelector('.material-icons').textContent = tracking ? 'stop_circle' : 'center_focus_weak';
  go.querySelector('.trk-go-t').textContent = tracking ? 'Stop' : 'Track';
  for (const b of el.querySelectorAll('.trk-sizes button')) b.classList.toggle('on', tracking && s.size === b.dataset.size);

  let text, warn = false;
  if (!cam.host && !cam.ndi) { text = 'Set the camera in the Function tab'; warn = true; }
  else if (!s) text = 'Connecting…';
  else if (s.helper === false) { text = 'The tracking helper is missing — rebuild the app'; warn = true; }
  else {
    text = s.text || (tracking ? '' : w.type === 'track' ? 'Tap a person to follow them, or press Track' : 'Ready');
    warn = (tracking && s.phase !== 'following') || (s.camera && s.camera.ok === false) || (!tracking && !!s.text && s.text !== 'Stopped.');
  }
  const st = el.querySelector('.trk-status');
  st.textContent = text;
  st.classList.toggle('warn', warn);
  st.classList.toggle('ok', tracking && !warn);

  // camera name in the corner of the picture: from its NDI source, or its address for a Canon's own preview
  const nameEl = el.querySelector('.trk-label');
  if (nameEl) {
    const name = cameraName(s, cam);
    nameEl.textContent = name;
    nameEl.style.display = name ? '' : 'none';
  }
  const msg = el.querySelector('.trk-msg');
  if (msg) {
    const v = s?.video;
    const m = !cam.host && !cam.ndi ? 'No camera set yet' : !v ? 'Connecting…' : v.status === 'live' ? '' : v.detail || (v.status === 'off' ? 'Starting the picture…' : 'No picture');
    msg.textContent = m;
    msg.style.display = m ? '' : 'none';
  }
  drawBoxes(el);
}

/** A camera's name for the picture: its NDI stream name ("CR-N500 (Center)" → "Center"), else its address. */
function cameraName(s, cam) {
  const p = s?.picture;
  if (p?.kind === 'ndi' && p.name) { const m = /\(([^)]+)\)\s*$/.exec(p.name); return (m ? m[1] : p.name).trim(); }
  if (cam.ndi) { const m = /\(([^)]+)\)\s*$/.exec(cam.ndi); return (m ? m[1] : cam.ndi).trim(); }
  return cam.host || '';
}

/** Outlines everyone tracking can see; the person being followed in the accent colour. */
function drawBoxes(el) {
  const layer = el.querySelector('.trk-boxes');
  const img = el.querySelector('.trk-img');
  const vid = el.querySelector('.trk-video');
  if (!layer || !img || !vid) return;
  const cw = vid.offsetWidth, ch = vid.offsetHeight;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!cw || !ch || !iw || !ih) { layer.style.display = 'none'; return; }
  const k = Math.min(cw / iw, ch / ih);
  const dw = iw * k, dh = ih * k;
  Object.assign(layer.style, { display: '', left: (cw - dw) / 2 + 'px', top: (ch - dh) / 2 + 'px', width: dw + 'px', height: dh + 'px' });
  const s = statuses.get(keyOf(el));
  const rect = (b) => `left:${b[0] * 100}%;top:${b[1] * 100}%;width:${b[2] * 100}%;height:${b[3] * 100}%`;
  const overlap = (a, b) => {
    const x = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
    const y = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
    return (x * y) / Math.min(a[2] * a[3] || 1, b[2] * b[3] || 1);
  };
  let html = '';
  const target = s?.target;
  for (const p of s?.people || []) {
    if (target && overlap(p.b, target) > 0.6) continue;
    html += `<div class="trk-box${p.o ? ' faint' : ''}" style="${rect(p.b)}"></div>`;
  }
  if (target) html += `<div class="trk-box target" style="${rect(target)}"><span>${s.size ? SHORT[s.size] : 'Following'}</span></div>`;
  const out = layer.firstChild;
  if (out._html !== html) { out.innerHTML = html; out._html = html; }
}

// ---------------------------------------------------------------- Operate mode
function send(m) {
  if (!trackSend(m)) toast('Not connected to the dashboard computer', 'error');
}

export function trackDown(el, ev) {
  const w = el._w, t = w.track || {};
  const cam = camOf(w);
  const s = statuses.get(keyOf(el));
  const opts = { speed: num(t.speed, 1), tilt: t.tilt !== false, zoom: t.zoom !== false };
  const start = (extra = {}) => {
    if (!cam.host) return toast('Set the camera’s address in this widget’s Function tab first', 'error');
    send({ cmd: 'start', cam, ...opts, size: t.shot && t.shot !== 'auto' ? t.shot : null, ...extra });
  };
  const ovb = ev.target.closest('.trk-ovb');
  if (ovb) { // same overlays as tapping an NDI video: off, rule of thirds, histogram, both
    ev.preventDefault();
    cycleOverlay(el);
    const o = overlayOf(el);
    ovb.classList.toggle('on', o !== OVERLAYS[0]);
    ovb.classList.toggle('both', o.thirds && o.hist);
    ovb.innerHTML = overlayIcon(o);
    ovb.title = 'Overlay: ' + o.label;
    return;
  }
  const btn = ev.target.closest('.trk-go, .trk-sizes button');
  if (btn) {
    ev.preventDefault();
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 160);
    if (btn.classList.contains('trk-go')) { if (s?.tracking) send({ cmd: 'stop', cam }); else start(); }
    else if (s?.tracking) send({ cmd: 'size', cam, size: btn.dataset.size, ...opts });
    else start({ size: btn.dataset.size });
    return;
  }
  // tap on the picture: follow the person there (or the one nearest it)
  if (!ev.target.closest('.trk-video')) return;
  const layer = el.querySelector('.trk-boxes');
  const r = layer && layer.style.display !== 'none' ? layer.getBoundingClientRect() : null;
  if (!r || !r.width) return;
  const p = { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height };
  if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
  ev.preventDefault();
  const ring = document.createElement('div');
  ring.className = 'trk-tap';
  ring.style.cssText = `left:${p.x * 100}%;top:${p.y * 100}%`;
  layer.append(ring);
  setTimeout(() => ring.remove(), 600);
  start({ point: p });
}

// keep outlines lined up when the window or canvas changes size
window.addEventListener('resize', () => { for (const el of allEls()) { drawBoxes(el); refreshOverlay(el); } });
