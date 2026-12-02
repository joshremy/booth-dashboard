// Receives NDI video frames (JPEG) from the dashboard computer over one WebSocket
// and paints them into every NDI widget on the current page.
import { bus } from './state.js';

let ws = null;
let open = false;
let requests = []; // what we last asked for
const idToKey = new Map();
const status = new Map(); // key -> { status, detail }
const urls = new Map(); // key -> object URL of the latest frame
let container = null;
export const ndiInfo = { status: null }; // server's NDI status (library, sources) from the hello message

export function requestFor(w) {
  const c = w.ndi || {};
  const r = { source: c.source || '', preset: c.preset || 'medium', fps: c.fps || '', width: c.width || '', bandwidth: c.bandwidth || '' };
  r.id = JSON.stringify([r.source, r.preset, r.fps, r.width, r.bandwidth]);
  return r;
}

function connect() {
  if (ws) return;
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ndi-ws');
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { open = true; send(); };
  ws.onclose = () => { open = false; ws = null; setTimeout(connect, 1500); };
  ws.onerror = () => {};
  ws.onmessage = (ev) => {
    if (typeof ev.data === 'string') {
      const m = JSON.parse(ev.data);
      if (m.type === 'hello') { ndiInfo.status = m.ndi; bus.emit('ndi-info'); }
      if (m.type === 'keys') { idToKey.clear(); for (const [id, k] of Object.entries(m.map)) idToKey.set(id, k); paintAll(); }
      if (m.type === 'status') { status.set(m.key, { status: m.status, detail: m.detail }); paintAll(); }
      if (m.type === 'ptz-status') { ptzStatus.set(m.source, m.status); bus.emit('ptz'); }
      return;
    }
    const buf = ev.data;
    const dv = new DataView(buf);
    const kl = dv.getUint16(0);
    const key = new TextDecoder().decode(new Uint8Array(buf, 2, kl));
    const blob = new Blob([new Uint8Array(buf, 2 + kl)], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    const old = urls.get(key);
    urls.set(key, url);
    if (status.get(key)?.status !== 'live') status.set(key, { status: 'live', detail: '' });
    for (const el of elsFor(key)) showFrame(el, url);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
  };
}

function send() {
  if (!open) return;
  const streams = document.visibilityState === 'hidden' ? [] : requests;
  ws.send(JSON.stringify({ type: 'subscribe', streams }));
  ws.send(JSON.stringify({ type: 'ptz-watch', sources: ptzSources }));
}

// ---------------------------------------------------------------- PTZ
export const ptzStatus = new Map(); // NDI source -> 'ptz-ready' | 'ptz-unsupported' | 'connecting' | 'nolib'
let ptzSources = [];

/** NDI sources that PTZ widgets/actions on a page control. */
export function ptzSourcesOf(widgets) {
  const set = new Set();
  for (const w of widgets) {
    if ((w.type === 'joystick' || w.type === 'zoom') && (w.ptz?.target || 'ndi') === 'ndi' && w.ptz?.source) set.add(w.ptz.source);
    for (const a of w.actions || []) if (a.type?.startsWith('ptz') && a.source) set.add(a.source);
  }
  return [...set];
}

/** Send a PTZ command for an NDI camera: {source, cmd: move|zoom|focus|stop|autofocus|recall|store, ...} */
export function ptzSend(m) {
  connect();
  if (open) ws.send(JSON.stringify({ type: 'ptz', ...m }));
}

function elsFor(key) {
  if (!container) return [];
  return [...container.querySelectorAll('.w-ndi')].filter((el) => el._ndiReq && idToKey.get(el._ndiReq.id) === key);
}

function showFrame(el, url) {
  const img = el.querySelector('.ndi-img');
  if (img && img.src !== url) img.src = url;
  el._ndiSrc = url;
  overlay(el);
}

/** Text shown over a tile when there's no picture. */
function overlay(el) {
  const msg = el.querySelector('.ndi-msg');
  if (!msg) return;
  const req = el._ndiReq;
  let text = '';
  if (!req || !req.source) text = 'Choose an NDI source in Properties';
  else {
    const key = idToKey.get(req.id);
    const st = key && status.get(key);
    const live = st?.status === 'live' && urls.get(key);
    if (!live) {
      if (!open) text = 'Connecting to the dashboard computer…';
      else if (!st) text = 'Starting…';
      else if (st.status === 'nolib') text = 'NDI isn’t installed on the dashboard computer';
      else if (st.status === 'nosignal') text = `${req.source}\nconnected — no video yet`;
      else if (st.status === 'error') text = `NDI error: ${st.detail}`;
      else text = `Connecting to ${req.source}…`;
    }
  }
  msg.textContent = text;
  msg.style.display = text ? '' : 'none';
}

function paintAll() {
  if (!container) return;
  for (const el of container.querySelectorAll('.w-ndi')) {
    const key = el._ndiReq && idToKey.get(el._ndiReq.id);
    const url = key && urls.get(key);
    if (url) showFrame(el, url); else overlay(el);
  }
}

/** Call after the canvas is (re)rendered: subscribe to exactly the streams on screen. */
export function syncNdi(canvasEl) {
  container = canvasEl;
  const seen = new Map();
  for (const el of canvasEl.querySelectorAll('.w-ndi')) {
    const r = requestFor(el._w);
    el._ndiReq = r;
    if (r.source) seen.set(r.id, r);
  }
  const next = [...seen.values()];
  const nextPtz = ptzSourcesOf([...canvasEl.querySelectorAll('.w')].map((el) => el._w));
  const changed = JSON.stringify(next) !== JSON.stringify(requests) || JSON.stringify(nextPtz) !== JSON.stringify(ptzSources);
  requests = next;
  ptzSources = nextPtz;
  connect();
  if (changed) send();
  paintAll();
}

/** Re-attach the latest frame after a widget repaint. */
export function restoreNdi(el) {
  const key = el._ndiReq && idToKey.get(el._ndiReq.id);
  const url = key && urls.get(key);
  if (url) showFrame(el, url); else overlay(el);
}

document.addEventListener('visibilitychange', send);
