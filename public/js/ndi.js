// Receives NDI video frames (JPEG) from the dashboard computer over one WebSocket
// and paints them into every NDI widget on the current page.
import { bus } from './state.js';

let ws = null;
let open = false;
let requests = []; // what we last asked for
const idToKey = new Map();
const status = new Map(); // key -> { status, detail }
const urls = new Map(); // key -> object URL of the latest frame
const frameBlobs = new Map(); // key -> the latest frame itself (for the histogram worker)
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
      if (m.type?.startsWith('track-')) trackHandlers.message?.(m);
      return;
    }
    const buf = ev.data;
    const dv = new DataView(buf);
    const kl = dv.getUint16(0);
    const key = new TextDecoder().decode(new Uint8Array(buf, 2, kl));
    const blob = new Blob([new Uint8Array(buf, 2 + kl)], { type: 'image/jpeg' });
    if (key.startsWith('track:')) { trackHandlers.frame?.(key.slice(6), blob); return; }
    frameBlobs.set(key, blob);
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
  const hidden = document.visibilityState === 'hidden';
  ws.send(JSON.stringify({ type: 'track-watch', cams: trackWatch.map((c) => (hidden ? { ...c, frames: false } : c)) }));
}

// ---------------------------------------------------------------- auto tracking (track.js)
// Tracking widgets share this WebSocket: track.js says which cameras are on screen and handles
// their state ("track-…" messages) and pictures (frames keyed "track:<camera>").
const trackHandlers = { message: null, frame: null };
let trackWatch = [];
export function onTrack(message, frame) { trackHandlers.message = message; trackHandlers.frame = frame; }
export function setTrackWatch(list) {
  const changed = JSON.stringify(list) !== JSON.stringify(trackWatch);
  trackWatch = list;
  connect();
  if (changed && open) ws.send(JSON.stringify({ type: 'track-watch', cams: document.visibilityState === 'hidden' ? list.map((c) => ({ ...c, frames: false })) : list }));
}
export function trackSend(m) {
  connect();
  if (open) { ws.send(JSON.stringify({ type: 'track', ...m })); return true; }
  return false;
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
  if (img && !img._ovHook) { // update the overlays once each new frame has finished loading
    img._ovHook = true;
    img.addEventListener('load', () => scheduleOverlay(el));
  }
  if (img && img.src !== url) img.src = url;
  el._ndiSrc = url;
  overlay(el);
}

// ---------------------------------------------------------------- picture overlays
// Tap a video widget in Operate mode to cycle: off -> rule of thirds -> histogram -> both.
// The choice is remembered per widget on this device only (localStorage).
export const OVERLAYS = [
  { label: 'Overlay off', thirds: false, hist: false },
  { label: 'Rule of thirds', thirds: true, hist: false },
  { label: 'Histogram', thirds: false, hist: true },
  { label: 'Thirds + histogram', thirds: true, hist: true },
];
const overlayIdx = new Map(); // widget id -> index into OVERLAYS
let histScratch = null; // small offscreen canvas the histogram is measured on

/** The overlay a widget shows now (auto tracking widgets use these overlays too). */
export function overlayOf(el) {
  const id = el._w && el._w.id;
  if (id == null) return OVERLAYS[0];
  if (!overlayIdx.has(id)) {
    let v = 0;
    try { v = parseInt(localStorage.getItem('ndiov:' + id) || '0', 10); } catch {}
    overlayIdx.set(id, v >= 0 && v < OVERLAYS.length ? v : 0);
  }
  return OVERLAYS[overlayIdx.get(id)];
}

/** Tap handler: go to the next overlay and say which one it is. */
export function cycleOverlay(el) {
  const id = el._w && el._w.id;
  if (id == null) return;
  overlayOf(el); // make sure the saved value is loaded first
  const next = (overlayIdx.get(id) + 1) % OVERLAYS.length;
  overlayIdx.set(id, next);
  try { localStorage.setItem('ndiov:' + id, String(next)); } catch {}
  toast(el, OVERLAYS[next].label);
  el._hist = null; // measure straight away
  scheduleOverlay(el);
}

function toast(el, text) {
  const face = el.querySelector('.w-face');
  if (!face) return;
  let t = face.querySelector('.ndi-ov-toast');
  if (!t) { t = document.createElement('div'); t.className = 'ndi-ov-toast'; face.appendChild(t); }
  t.textContent = text;
  clearTimeout(el._ovToastTimer);
  el._ovToastTimer = setTimeout(() => t.remove(), 1300);
}

/** How big the overlay canvases are drawn: sharp even when the whole canvas is scaled to fit the screen. */
function overlayScale(cv, bw) {
  return Math.min(3, Math.max(1, (cv.getBoundingClientRect().width / bw) * (window.devicePixelRatio || 1)));
}

function clearThirds(cv) {
  if (cv._ovKey != null) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  cv._ovKey = null;
}

function clearOverlay(el) {
  const cv = el.querySelector('.ndi-ov');
  if (cv) clearThirds(cv);
  const hc = el.querySelector('.ndi-hist');
  if (hc) hc.style.display = 'none';
  el._hist = null;
}

/** Refresh a widget's overlays (auto tracking widgets call this as their pictures arrive). */
export function refreshOverlay(el) { scheduleOverlay(el); }

/**
 * Keep the overlays up to date for the newest frame. This is deliberately light, because anything heavy here
 * showed up as flicker in the video: it only reads the picture that is already on screen (no extra decoding),
 * the thirds are redrawn only when the picture or widget size changes, and the histogram is a small canvas of
 * its own that is refreshed about 4 times a second.
 */
function scheduleOverlay(el) {
  const o = overlayOf(el);
  const cv = el.querySelector('.ndi-ov'), hc = el.querySelector('.ndi-hist'), img = el.querySelector('.ndi-img');
  if (!cv || !hc || !img) return;
  if (!o.thirds && !o.hist) { clearOverlay(el); return; }
  if (!img.complete || !img.naturalWidth) return; // the next frame will try again
  if (o.thirds) drawThirds(el, cv, img); else clearThirds(cv);
  if (o.hist) drawHist(el, cv, hc, img); else { hc.style.display = 'none'; el._hist = null; }
}

function drawThirds(el, cv, img) {
  const bw = cv.clientWidth, bh = cv.clientHeight;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!bw || !bh) return;
  const fit = (el._w.ndi && el._w.ndi.fit) || 'contain';
  const scale = overlayScale(cv, bw);
  const key = [bw, bh, iw, ih, fit, scale].join('|');
  if (cv._ovKey === key) return;
  cv._ovKey = key;
  const pw = Math.round(bw * scale), ph = Math.round(bh * scale);
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, bw, bh);

  // where the picture actually is inside the widget (letterbox bars when fit = contain)
  let x0 = 0, y0 = 0, w = bw, h = bh;
  if (fit === 'contain') {
    const k = Math.min(bw / iw, bh / ih);
    w = iw * k; h = ih * k; x0 = (bw - w) / 2; y0 = (bh - h) / 2;
  }
  const xs = [x0 + w / 3, x0 + (2 * w) / 3], ys = [y0 + h / 3, y0 + (2 * h) / 3];
  const lines = () => {
    ctx.beginPath();
    for (const x of xs) { ctx.moveTo(x, y0); ctx.lineTo(x, y0 + h); }
    for (const y of ys) { ctx.moveTo(x0, y); ctx.lineTo(x0 + w, y); }
    ctx.stroke();
  };
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.4)'; lines(); // dark edge so it shows on bright pictures
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,.85)'; lines();
}

function drawHist(el, cv, hc, img) {
  const now = performance.now();
  if (el._histBusy || (el._hist && now - (el._histAt || 0) < 250)) return;
  if (!cv.clientWidth || !cv.clientHeight) return;
  const wk = getHistWorker();
  if (!wk) { // very old browser: measure on the main thread instead
    const hst = measureHistogram(img, img.naturalWidth, img.naturalHeight);
    if (hst) { el._hist = hst; el._histAt = now; paintHist(el, hst); }
    return;
  }
  const key = el._ndiReq && idToKey.get(el._ndiReq.id);
  const blob = el._ovBlob ? el._ovBlob() : key && frameBlobs.get(key); // (tracking widgets hand over their own picture)
  if (!blob) return;
  // The measuring happens in a background thread; the screen thread only draws the little graph.
  el._histBusy = true;
  const id = ++histSeq;
  histWait.set(id, (res) => {
    el._histBusy = false;
    if (!res || !el.isConnected || !overlayOf(el).hist) return;
    el._hist = res; el._histAt = performance.now();
    paintHist(el, res);
  });
  setTimeout(() => { if (histWait.delete(id)) el._histBusy = false; }, 1500); // never get stuck waiting
  wk.postMessage({ id, blob });
}

function paintHist(el, hst) {
  const cv = el.querySelector('.ndi-ov'), hc = el.querySelector('.ndi-hist');
  if (!cv || !hc) return;
  const bw = cv.clientWidth, bh = cv.clientHeight;
  if (!bw || !bh) return;
  const bx = Math.round(Math.min(220, Math.max(90, bw * 0.32)));
  const by = Math.round(Math.min(110, Math.max(45, bx * 0.5)));
  // bottom-right corner, unless the name label is there
  const lab = el.querySelector('.ndi-label');
  const left = lab && lab.style.bottom && lab.style.right ? 8 : bw - bx - 8;
  const scale = overlayScale(cv, bw);
  const pw = Math.round(bx * scale), ph = Math.round(by * scale);
  const geo = [left, bh - by - 8, bx, by].join('|');
  if (hc._geo !== geo) {
    hc._geo = geo;
    hc.style.left = left + 'px'; hc.style.top = bh - by - 8 + 'px'; hc.style.width = bx + 'px'; hc.style.height = by + 'px';
  }
  if (hc.width !== pw || hc.height !== ph) { hc.width = pw; hc.height = ph; }
  hc.style.display = 'block';
  const ctx = hc.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, bx, by);
  paintHistogram(ctx, hst, 0, 0, bx, by);
}

// Background thread that counts brightness and colour levels. (Reading pixels back on the screen thread made
// the iPad's video flicker.) Its code is written as a function and sent over as text.
function histWorkerMain() {
  let cv = null;
  self.onmessage = async (e) => {
    const id = e.data.id;
    try {
      const bmp = await createImageBitmap(e.data.blob);
      const sw = 96, sh = Math.max(1, Math.round((96 * bmp.height) / bmp.width));
      if (!cv) cv = new OffscreenCanvas(sw, sh);
      cv.width = sw; cv.height = sh;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0, sw, sh);
      if (bmp.close) bmp.close();
      const px = g.getImageData(0, 0, sw, sh).data;
      const y = new Uint32Array(256), r = new Uint32Array(256), gr = new Uint32Array(256), b = new Uint32Array(256);
      for (let i = 0; i < px.length; i += 4) {
        const R = px[i], G = px[i + 1], B = px[i + 2];
        r[R]++; gr[G]++; b[B]++;
        y[Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B)]++;
      }
      self.postMessage({ id, y, r, g: gr, b }, [y.buffer, r.buffer, gr.buffer, b.buffer]);
    } catch (err) {
      self.postMessage({ id, error: true });
    }
  };
}

let histWorker = null; // null = not tried yet, false = not available
let histSeq = 0;
const histWait = new Map(); // request id -> callback

function getHistWorker() {
  if (histWorker !== null) return histWorker || null;
  histWorker = false;
  try {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
    const url = URL.createObjectURL(new Blob(['(' + histWorkerMain.toString() + ')()'], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = (e) => { const cb = histWait.get(e.data.id); histWait.delete(e.data.id); if (cb) cb(e.data.error ? null : e.data); };
    w.onerror = () => { histWorker = false; for (const cb of histWait.values()) cb(null); histWait.clear(); };
    histWorker = w;
  } catch { histWorker = false; }
  return histWorker || null;
}

/** Count R, G, B and brightness levels on a shrunken copy of the frame. */
function measureHistogram(img, iw, ih) {
  try {
    if (!histScratch) histScratch = document.createElement('canvas');
    const sw = 96, sh = Math.max(1, Math.round((96 * ih) / iw));
    histScratch.width = sw; histScratch.height = sh;
    const g = histScratch.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, sw, sh);
    const px = g.getImageData(0, 0, sw, sh).data;
    const r = new Uint32Array(256), gr = new Uint32Array(256), b = new Uint32Array(256), y = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) {
      const R = px[i], G = px[i + 1], B = px[i + 2];
      r[R]++; gr[G]++; b[B]++;
      y[Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B)]++; // Rec.709 brightness
    }
    return { y, r, g: gr, b };
  } catch { return null; }
}

function paintHistogram(ctx, hst, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.6)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, 6); else ctx.rect(x, y, w, h);
  ctx.fill();
  const pad = 5, gx = x + pad, gy = y + pad, gw = w - pad * 2, gh = h - pad * 2;
  // pure black / pure white pile up at the ends, so scale to the rest of the graph
  let max = 1;
  for (const arr of [hst.y, hst.r, hst.g, hst.b]) for (let i = 1; i < 255; i++) if (arr[i] > max) max = arr[i];
  const at = (arr, i) => gy + gh - Math.min(1, arr[i] / max) * gh;
  ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1; // quarter marks
  ctx.beginPath();
  for (let q = 1; q < 4; q++) { const qx = gx + (gw * q) / 4; ctx.moveTo(qx, gy); ctx.lineTo(qx, gy + gh); }
  ctx.stroke();
  ctx.beginPath(); // brightness, filled
  ctx.moveTo(gx, gy + gh);
  for (let i = 0; i < 256; i++) ctx.lineTo(gx + (gw * i) / 255, at(hst.y, i));
  ctx.lineTo(gx + gw, gy + gh); ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fill();
  ctx.lineWidth = 1;
  for (const [arr, col] of [[hst.r, 'rgba(255,90,90,.9)'], [hst.g, 'rgba(80,230,110,.9)'], [hst.b, 'rgba(100,150,255,.9)']]) {
    ctx.beginPath();
    for (let i = 0; i < 256; i++) { const px = gx + (gw * i) / 255, py = at(arr, i); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
    ctx.strokeStyle = col; ctx.stroke();
  }
  ctx.restore();
}

/** Text shown over a tile when there's no picture. */
function overlay(el) {
  const msg = el.querySelector('.ndi-msg');
  if (!msg) return;
  const req = el._ndiReq;
  let text = '';
  if (!req || !req.source) text = 'Choose an NDI source under Function';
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
