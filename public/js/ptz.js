// PTZ widgets: a pan/tilt joystick and a zoom/focus rocker.
// Each can drive an NDI camera directly, set Companion custom variables, or hold Companion buttons.
import { sendAction, setLocalValue } from './state.js';
import { ptzSend, ptzStatus } from './ndi.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Deadzone + response curve + max speed applied to a -1..1 input. */
function shape(v, p) {
  const dz = clamp(num(p.deadzone, 0.08), 0, 0.9);
  const a = Math.abs(v);
  if (a <= dz) return 0;
  const n = (a - dz) / (1 - dz);
  return Math.sign(v) * Math.pow(n, clamp(num(p.curve, 1.6), 0.5, 4)) * clamp(num(p.maxSpeed, 0.8), 0.05, 1);
}

// ---------------------------------------------------------------- painting
export function paintJoystick(el, face, e, st) {
  const w = el._w, p = w.ptz || {};
  // single-axis joystick = a slot, like the zoom rocker
  if (p.axes === 'pan') return paintRocker(el, face, e, st, { vert: false, plus: '▶', minus: '◀' });
  if (p.axes === 'tilt') return paintRocker(el, face, e, st, { vert: true, plus: '▲', minus: '▼' });
  const size = Math.min(w.w, w.h);
  const knob = Math.round(size * 0.34);
  const travel = Math.max(10, (size - knob) / 2 - 8);
  el._joyTravel = travel;
  const pos = el._joy || { x: 0, y: 0 };
  const axes = p.axes || 'both';
  const arrow = (dir, txt, style) => (axes === 'both' || (axes === 'pan') === (dir === 'l' || dir === 'r')) ? `<span class="joy-arrow" style="${style}">${txt}</span>` : '';
  face.innerHTML = `<div class="joy">
    <div class="joy-ring" style="width:${size - 10}px;height:${size - 10}px;border-color:${st.track || '#2a3242'}">
      ${arrow('u', '▲', 'top:6%;left:50%;transform:translateX(-50%)')}${arrow('d', '▼', `bottom:${e.label ? 17 : 6}%;left:50%;transform:translateX(-50%)`)}
      ${arrow('l', '◀', 'left:6%;top:50%;transform:translateY(-50%)')}${arrow('r', '▶', 'right:6%;top:50%;transform:translateY(-50%)')}
    </div>
    <div class="joy-knob" style="width:${knob}px;height:${knob}px;margin:${-knob / 2}px 0 0 ${-knob / 2}px;background:${st.thumb || '#e5e7eb'};transform:translate(${pos.x * travel}px,${pos.y * travel}px)"></div>
    ${e.label ? `<div class="joy-label" style="font-size:${num(st.fontSize, 13)}px">${esc(e.label)}</div>` : ''}
    <div class="ptz-state"></div>
  </div>`;
  updatePtzBadge(el);
}

export function paintRocker(el, face, e, st, force) {
  const w = el._w, p = w.ptz || {};
  const vert = force ? force.vert : (p.orientation === 'vertical') || (p.orientation !== 'horizontal' && w.h >= w.w);
  const v = el._rock || 0;
  const focus = p.function === 'focus';
  const [plus, minus] = force ? [force.plus, force.minus] : focus ? ['Near', 'Far'] : ['T', 'W'];
  const fill = st.fill || '#3b82f6';
  const pct = (v / 2) * 100; // -50..50 %
  const knobStyle = vert ? `top:${50 - pct}%` : `left:${50 + pct}%`;
  const fillStyle = vert
    ? (v >= 0 ? `bottom:50%;height:${pct}%` : `top:50%;height:${-pct}%`)
    : (v >= 0 ? `left:50%;width:${pct}%` : `right:50%;width:${-pct}%`);
  face.innerHTML = `<div class="rock ${vert ? 'vertical' : 'horizontal'}" style="font-size:${num(st.fontSize, 13)}px">
    ${e.label ? `<div class="rock-label">${esc(e.label)}</div>` : ''}
    <div class="rock-end">${vert ? plus : minus}</div>
    <div class="rock-track" style="background:${st.track || '#2a3242'}">
      <div class="rock-center"></div>
      <div class="rock-fill" style="${fillStyle};background:${fill}"></div>
      <div class="rock-knob" style="${knobStyle};background:${st.thumb || '#e5e7eb'}"></div>
    </div>
    <div class="rock-end">${vert ? minus : plus}</div>
    <div class="ptz-state"></div>
  </div>`;
  updatePtzBadge(el);
}

/** Small status text when an NDI camera isn't ready for control. */
export function updatePtzBadge(el) {
  const b = el.querySelector('.ptz-state');
  if (!b) return;
  const p = el._w.ptz || {};
  let t = '';
  if ((p.target || 'ndi') === 'ndi') {
    const s = p.source ? ptzStatus.get(p.source) : null;
    if (!p.source) t = 'Choose a camera';
    else if (s === 'ptz-unsupported') t = 'No PTZ over NDI';
    else if (s === 'nolib') t = 'NDI not installed';
    else if (s !== 'ptz-ready') t = 'Connecting…';
  }
  b.textContent = t;
  b.style.display = t ? '' : 'none';
}

// ---------------------------------------------------------------- outputs
/** Builds the output for a widget: set(x, y) with -1..1 speeds (x: right +, y: up +), stop(), keepalive(). */
function makeOutput(w) {
  const p = w.ptz || {};
  const target = p.target || 'ndi';
  const isRocker = w.type === 'zoom';
  let last = null, lastSent = 0, timer = null;

  if (target === 'ndi') {
    const send = (x, y) => {
      if (isRocker) {
        const s = (p.invert ? -1 : 1) * y;
        ptzSend({ source: p.source, cmd: p.function === 'focus' ? 'focus' : 'zoom', speed: s });
      } else {
        // NDI: pan +1 = left, tilt +1 = up
        ptzSend({ source: p.source, cmd: 'move', pan: (p.invertPan ? 1 : -1) * x, tilt: (p.invertTilt ? -1 : 1) * y });
      }
    };
    return {
      set(x, y) {
        last = [x, y];
        const now = performance.now();
        clearTimeout(timer);
        if (now - lastSent >= 50) { lastSent = now; send(x, y); }
        else timer = setTimeout(() => { lastSent = performance.now(); send(...last); }, 50 - (now - lastSent));
      },
      keepalive() { if (last && (last[0] || last[1])) { lastSent = performance.now(); send(...last); } },
      stop() { clearTimeout(timer); last = [0, 0]; send(0, 0); setTimeout(() => send(0, 0), 120); },
    };
  }

  if (target === 'vars') {
    const scale = num(p.varScale, isRocker ? 7 : 24);
    let sent = {};
    const push = (vals, force) => {
      const actions = [];
      for (const [name, v] of Object.entries(vals)) {
        if (!name) continue;
        const val = String(Math.round(v * scale));
        if (!force && sent[name] === val) continue;
        sent[name] = val;
        setLocalValue('custom:' + name, val);
        actions.push({ type: 'setVar', name, value: val });
      }
      if (actions.length) sendAction({ actions });
    };
    const vals = (x, y) => (isRocker ? { [(p.varName || '').replace(/^custom:/, '')]: (p.invert ? -1 : 1) * y } : {
      [(p.panVar || '').replace(/^custom:/, '')]: (p.invertPan ? -1 : 1) * x,
      [(p.tiltVar || '').replace(/^custom:/, '')]: (p.invertTilt ? -1 : 1) * y,
    });
    return {
      set(x, y) {
        last = [x, y];
        const now = performance.now();
        clearTimeout(timer);
        if (now - lastSent >= 100) { lastSent = now; push(vals(x, y)); }
        else timer = setTimeout(() => { lastSent = performance.now(); push(vals(...last)); }, 100 - (now - lastSent));
      },
      keepalive() {},
      stop() { clearTimeout(timer); push(vals(0, 0), true); },
    };
  }

  // target === 'buttons': hold the Companion button for the current direction
  let held = null; // loc key currently held
  let heldLoc = null;
  const locKey = (l) => (l ? `${l.page}/${l.row}/${l.col}` : null);
  const pick = (x, y) => {
    if (isRocker) {
      const v = (p.invert ? -1 : 1) * y;
      return v > 0 ? p.posLoc : v < 0 ? p.negLoc : null;
    }
    if (!x && !y) return null;
    const ang = (Math.atan2(y, x) * 180) / Math.PI; // 0 = right, 90 = up
    const dirs = [['right', 0], ['upright', 45], ['up', 90], ['upleft', 135], ['left', 180], ['downleft', -135], ['down', -90], ['downright', -45], ['left', -180]];
    let best = dirs[0], bd = 999;
    for (const d of dirs) { const dd = Math.abs(ang - d[1]); if (dd < bd) { bd = dd; best = d; } }
    let name = best[0];
    if (!p[name + 'Loc'] && name.length > 5) {
      // no diagonal button configured: use the stronger axis
      name = Math.abs(x) >= Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'up' : 'down');
    }
    return p[name + 'Loc'] || null;
  };
  let chainP = Promise.resolve();
  const q = (fn) => (chainP = chainP.then(fn, fn));
  return {
    set(x, y) {
      const loc = pick(x, y);
      const k = locKey(loc);
      if (k === held) return;
      const prev = heldLoc;
      held = k; heldLoc = loc;
      if (prev) q(() => sendAction({ type: 'up', loc: prev }));
      if (loc) q(() => sendAction({ type: 'down', loc }));
    },
    keepalive() {},
    stop() { const prev = heldLoc; held = heldLoc = null; if (prev) q(() => sendAction({ type: 'up', loc: prev })); },
  };
}

// ---------------------------------------------------------------- interaction
export function ptzDown(el, ev) {
  if (el._ptzActive) return;
  ev.preventDefault();
  const w = el._w, p = w.ptz || {};
  try { el.setPointerCapture(ev.pointerId); } catch {}
  el._ptzActive = true;
  el.classList.add('dragging');
  const out = makeOutput(w);
  const isRocker = w.type === 'zoom' || p.axes === 'pan' || p.axes === 'tilt'; // slot-style controls
  const keep = setInterval(() => out.keepalive(), 350);

  const move = (e) => {
    if (isRocker) {
      const track = el.querySelector('.rock-track');
      if (!track) return;
      const r = track.getBoundingClientRect();
      const vert = r.height >= r.width;
      const raw = vert ? -(e.clientY - (r.top + r.height / 2)) / (r.height / 2) : (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const v = clamp(raw, -1, 1);
      el._rock = v;
      const knob = el.querySelector('.rock-knob');
      const fill = el.querySelector('.rock-fill');
      const pct = (v / 2) * 100;
      knob.classList.add('moving');
      if (vert) {
        knob.style.top = 50 - pct + '%';
        Object.assign(fill.style, v >= 0 ? { bottom: '50%', top: '', height: pct + '%' } : { top: '50%', bottom: '', height: -pct + '%' });
      } else {
        knob.style.left = 50 + pct + '%';
        Object.assign(fill.style, v >= 0 ? { left: '50%', right: '', width: pct + '%' } : { right: '50%', left: '', width: -pct + '%' });
      }
      const sv = shape(v, p);
      if (w.type === 'joystick') out.set(p.axes === 'pan' ? sv : 0, p.axes === 'tilt' ? sv : 0);
      else out.set(0, sv);
    } else {
      const r = el.getBoundingClientRect();
      const k = r.width / w.w; // canvas scale
      const travel = (el._joyTravel || 60) * k;
      let x = (e.clientX - (r.left + r.width / 2)) / travel;
      let y = (e.clientY - (r.top + r.height / 2)) / travel;
      const m = Math.hypot(x, y);
      if (m > 1) { x /= m; y /= m; }
      if (p.axes === 'pan') y = 0;
      if (p.axes === 'tilt') x = 0;
      el._joy = { x, y };
      const knob = el.querySelector('.joy-knob');
      if (knob) { knob.classList.add('moving'); knob.style.transform = `translate(${x * (el._joyTravel || 60)}px,${y * (el._joyTravel || 60)}px)`; }
      // radial deadzone/curve, then split into axes (screen y down -> tilt up positive)
      const mag = Math.hypot(x, y);
      const s = mag ? shape(mag, p) / mag : 0;
      out.set(x * s, -y * s);
    }
  };
  const up = (e) => {
    if (e && e.pointerId !== undefined && e.pointerId !== ev.pointerId) return;
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', up, true);
    el.removeEventListener('pointermove', move);
    clearInterval(keep);
    out.stop();
    el._ptzActive = false;
    el.classList.remove('dragging');
    el._joy = { x: 0, y: 0 };
    el._rock = 0;
    const jk = el.querySelector('.joy-knob');
    if (jk) { jk.classList.remove('moving'); jk.style.transform = 'translate(0px,0px)'; }
    const rk = el.querySelector('.rock-knob');
    if (rk) {
      rk.classList.remove('moving');
      const f = el.querySelector('.rock-fill');
      if (rk.parentElement.parentElement.classList.contains('vertical')) { rk.style.top = '50%'; f.style.height = '0%'; }
      else { rk.style.left = '50%'; f.style.width = '0%'; }
    }
  };
  el.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', () => up(), { once: true });
  move(ev);
}

// ---------------------------------------------------------------- PTZ button actions
const MOVES = {
  up: ['move', 0, 1], down: ['move', 0, -1], left: ['move', 1, 0], right: ['move', -1, 0],
  upleft: ['move', 1, 1], upright: ['move', -1, 1], downleft: ['move', 1, -1], downright: ['move', -1, -1],
  zoomIn: ['zoom', 1], zoomOut: ['zoom', -1], focusNear: ['focus', 1], focusFar: ['focus', -1],
};
/** Start a held PTZ move from a button; returns {keepalive, stop}. */
export function ptzHoldStart(a) {
  const m = MOVES[a.move] || MOVES.up;
  const sp = clamp(num(a.speed, 0.5), 0.05, 1);
  const send = (on) => {
    if (m[0] === 'move') ptzSend({ source: a.source, cmd: 'move', pan: on ? m[1] * sp : 0, tilt: on ? m[2] * sp : 0 });
    else ptzSend({ source: a.source, cmd: m[0], speed: on ? m[1] * sp : 0 });
  };
  send(true);
  return { keepalive: () => send(true), stop: () => { send(false); setTimeout(() => send(false), 120); } };
}

export function ptzOneShot(a) {
  if (a.type === 'ptzRecall') ptzSend({ source: a.source, cmd: 'recall', preset: parseInt(a.preset, 10) || 0, speed: clamp(num(a.speed, 1), 0, 1) });
  if (a.type === 'ptzStore') ptzSend({ source: a.source, cmd: 'store', preset: parseInt(a.preset, 10) || 0 });
  if (a.type === 'ptzAutoFocus') ptzSend({ source: a.source, cmd: 'autofocus' });
}
