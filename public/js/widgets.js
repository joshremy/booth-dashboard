// Widget rendering + Operate-mode interaction (buttons, faders, dials, meters...)
import { S, effective, varValue, resolveTemplate, sendAction, setLocalValue, setPage, bus, feedbackLoc, actionHasLoc, toast, testRule, liveOp } from './state.js';
import { confirmDialog, choiceDialog } from './ui.js';
import { restoreNdi, requestFor, cycleOverlay } from './ndi.js';
import { paintJoystick, paintRocker, ptzDown, ptzHoldStart, ptzOneShot } from './ptz.js';
import { paintTrack, trackDown } from './track.js';
import { liquidSupported, setLiquid } from './liquid.js';
import { runLockAction } from './lock.js';

/** One consistent icon (Google Material Icons) per widget type — used in the toolbar, Layers and Properties. */
export const WIDGET_ICONS = { button: 'smart_button', fader: 'tune', dial: 'speed', label: 'title', meter: 'equalizer', panel: 'web_asset', ndi: 'videocam', joystick: 'control_camera', zoom: 'zoom_in', strip: 'view_week', status: 'monitor_heart', checklist: 'checklist', web: 'language', image: 'image', switch: 'toggle_on', track: 'center_focus_weak', trackbtns: 'person_search' };

export const TYPES = {
  button: 'Button',
  fader: 'Fader',
  dial: 'Dial',
  switch: 'Switch',
  label: 'Text / Display',
  meter: 'Meter',
  panel: 'Panel',
  ndi: 'NDI Video',
  joystick: 'PTZ Joystick',
  zoom: 'Zoom / Focus Rocker',
  strip: 'Channel Strip',
  status: 'Status Board',
  checklist: 'Checklist / Notes',
  web: 'Webpage',
  image: 'Image',
  track: 'Auto Tracking',
  trackbtns: 'Auto Tracking Buttons',
};

/** Booth helpers, grouped under one "Tools" menu when adding widgets. */
export const TOOL_ITEMS = [
  { key: 'label', label: 'Text / live value', icon: 'title', type: 'label', group: 'Display' },
  { key: 'image', label: 'Image', icon: 'image', type: 'image', group: 'Display' },
  { key: 'panel', label: 'Panel (group box)', icon: 'web_asset', type: 'panel', group: 'Display' },
  { key: 'status', label: 'Status board', icon: 'monitor_heart', type: 'status', group: 'Booth tools' },
  { key: 'checklist', label: 'Checklist', icon: 'checklist', type: 'checklist', group: 'Booth tools' },
  { key: 'notes', label: 'Notes', icon: 'sticky_note_2', type: 'checklist', group: 'Booth tools', tweak: (w) => Object.assign(w, { label: 'Notes', w: 380, h: 300, list: { ...w.list, mode: 'notes' } }) },
];
/** Tools menu items with a small heading before each group. */
export function toolMenu(onPick) {
  const out = [];
  let group = null;
  for (const t of TOOL_ITEMS) {
    if (t.group !== group) { if (group) out.push('-'); out.push({ header: t.group }); group = t.group; }
    out.push({ label: t.label, icon: t.icon, onClick: () => onPick(t) });
  }
  return out;
}

/** PTZ camera controls, grouped under one "Camera" menu when adding widgets. */
export const CAMERA_TOOLS = [
  { key: 'joystick', label: 'Pan / tilt joystick', icon: 'control_camera', type: 'joystick' },
  { key: 'pan', label: 'Pan-only slider', icon: 'swap_horiz', type: 'joystick', tweak: (w) => Object.assign(w, { w: 280, h: 96, label: 'Pan', ptz: { ...w.ptz, axes: 'pan' }, style: { ...w.style, shape: 'rounded', radius: 16 } }) },
  { key: 'tilt', label: 'Tilt-only slider', icon: 'swap_vert', type: 'joystick', tweak: (w) => Object.assign(w, { w: 96, h: 280, label: 'Tilt', ptz: { ...w.ptz, axes: 'tilt' }, style: { ...w.style, shape: 'rounded', radius: 16 } }) },
  { key: 'zoom', label: 'Zoom rocker', icon: 'zoom_in', type: 'zoom' },
  { key: 'focus', label: 'Focus rocker', icon: 'center_focus_strong', type: 'zoom', tweak: (w) => Object.assign(w, { label: 'Focus', ptz: { ...w.ptz, function: 'focus', varName: 'ptz_focus' } }) },
  { key: 'track', label: 'Auto tracking (video + controls)', icon: 'center_focus_weak', type: 'track', group: 'Auto tracking' },
  { key: 'trackbtns', label: 'Auto tracking buttons', icon: 'person_search', type: 'trackbtns', group: 'Auto tracking' },
];

export const DEFAULTS = {
  button: {
    w: 160, h: 110, label: 'Button', icon: '',
    style: { shape: 'rounded', radius: 16, bg: '#2b3445', bg2: '#1b212c', gradient: true, fg: '#ffffff', fontSize: 20, bold: true, align: 'center', valign: 'middle', border: '#ffffff', borderWidth: 0, shadow: true, iconSize: 34, font: 'system' },
    actions: [{ type: 'press', loc: { page: 1, row: 0, col: 0 } }],
    companion: { mode: 'off', sameAsAction: true, fit: 'cover' },
  },
  fader: {
    w: 110, h: 380, label: 'Fader',
    style: { shape: 'rounded', radius: 16, bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#cbd5e1', fontSize: 15, bold: true, border: '#2a3242', borderWidth: 1, track: '#2a3242', fill: '#3b82f6', thumb: '#e5e7eb', shadow: true, font: 'system' },
    control: { orientation: 'auto', min: 0, max: 100, step: 1, decimals: 0, unit: '', output: 'setVar', varName: 'Dashboard_Fader_1', loc: { page: 1, row: 0, col: 0 }, rotateStep: 1, feedbackVar: '', touchMode: 'relative', showValue: true, pressAfter: 'none', springBack: false, springTo: 0 },
  },
  dial: {
    w: 170, h: 200, label: 'Dial',
    style: { shape: 'rounded', radius: 20, bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#cbd5e1', fontSize: 15, bold: true, border: '#2a3242', borderWidth: 1, track: '#2a3242', fill: '#f59e0b', thumb: '#e5e7eb', shadow: true, font: 'system' },
    control: { min: 0, max: 100, step: 1, decimals: 0, unit: '', output: 'setVar', varName: 'Dashboard_Dial_1', loc: { page: 1, row: 0, col: 0 }, pxPerTick: 14, dragRange: 220, feedbackVar: '', showValue: true, pressAfter: 'none', tapPress: false, tapLoc: { page: 1, row: 0, col: 0 } },
  },
  switch: {
    w: 220, h: 130, label: 'Switch',
    style: { shape: 'rounded', radius: 18, bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#cbd5e1', fontSize: 15, bold: true, border: '#2a3242', borderWidth: 1, track: '#2a3242', fill: '#22c55e', thumb: '#f1f5f9', shadow: true, font: 'system' },
    // which side it's on comes from a Companion variable (or, with none, this screen remembers it)
    switch: { var: '', onValue: '1', onLabel: 'ON', offLabel: 'OFF', showLabels: true, orientation: 'auto', confirm: false },
    onActions: [],
    offActions: [],
  },
  label: {
    w: 260, h: 64, label: '$(internal:time_hms)',
    style: { shape: 'rounded', radius: 10, bgNone: true, bg: '#151a22', fg: '#e6e9ef', fontSize: 32, bold: true, align: 'center', valign: 'middle', border: '#2a3242', borderWidth: 0, font: 'mono' },
  },
  meter: {
    w: 70, h: 260, label: 'Level',
    style: { shape: 'rounded', radius: 12, bg: '#151a22', fg: '#cbd5e1', fontSize: 13, bold: true, border: '#2a3242', borderWidth: 1, track: '#0b0e13', fill: '#22c55e', warn: '#f59e0b', peak: '#ef4444', font: 'system' },
    control: { var: '', min: -99, max: 100, warnAt: 70, peakAt: 90, decimals: 0, unit: '', orientation: 'auto', showValue: true },
  },
  ndi: {
    w: 480, h: 290, label: 'Camera',
    style: { shape: 'rounded', radius: 12, bg: '#000000', fg: '#ffffff', fontSize: 15, bold: true, border: '#2a3242', borderWidth: 2, shadow: true, font: 'system' },
    ndi: { source: '', preset: 'medium', fit: 'contain', showLabel: true, labelPos: 'bottom-left' },
    actions: [],
    companion: { mode: 'off', sameAsAction: true, colorTarget: 'border' },
  },
  joystick: {
    w: 260, h: 260, label: 'Pan / Tilt',
    style: { shape: 'circle', bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#94a3b8', fontSize: 13, bold: true, border: '#2a3242', borderWidth: 2, track: '#2a3242', thumb: '#e5e7eb', shadow: true, font: 'system' },
    ptz: { target: 'ndi', source: '', maxSpeed: 0.8, deadzone: 0.08, curve: 1.6, axes: 'both', panVar: 'ptz_pan', tiltVar: 'ptz_tilt', varScale: 24 },
  },
  zoom: {
    w: 100, h: 300, label: 'Zoom',
    style: { shape: 'rounded', radius: 16, bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#cbd5e1', fontSize: 13, bold: true, border: '#2a3242', borderWidth: 1, track: '#2a3242', fill: '#3b82f6', thumb: '#e5e7eb', shadow: true, font: 'system' },
    ptz: { target: 'ndi', source: '', function: 'zoom', maxSpeed: 1, deadzone: 0.08, curve: 1.4, orientation: 'auto', varName: 'ptz_zoom', varScale: 7 },
  },
  strip: {
    w: 120, h: 540, label: 'CH 1',
    style: { shape: 'rounded', radius: 14, bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#e2e8f0', fontSize: 14, bold: true, border: '#2a3242', borderWidth: 1, track: '#2a3242', fill: '#3b82f6', thumb: '#e5e7eb', shadow: true, font: 'system', meterFill: '#22c55e', warn: '#f59e0b', peak: '#ef4444' },
    control: { orientation: 'vertical', min: -90, max: 10, step: 0.5, decimals: 1, unit: ' dB', taper: 'console', output: 'setVar', varName: 'Dashboard_Strip_1', loc: { page: 1, row: 0, col: 0 }, rotateStep: 1, feedbackVar: '', touchMode: 'relative', showValue: true, pressAfter: 'none', springBack: false, springTo: 0 },
    strip: {
      color: '#3b82f6',
      meter: { enabled: true, var: '', min: -99, max: 100, warnAt: 70, peakAt: 90 },
      // 'on' = lit while the channel is ON (like a console's ON key); 'mute' = lit while MUTED
      mute: { enabled: true, meaning: 'on', label: 'ON', action: 'press', loc: { page: 1, row: 0, col: 0 }, stateFrom: 'button', var: '', onValue: '1', color: '#16a34a' },
      solo: { enabled: false, label: 'SOLO', action: 'press', loc: { page: 1, row: 0, col: 1 }, stateFrom: 'button', var: '', onValue: '1', color: '#eab308' },
    },
  },
  status: {
    w: 420, h: 240, label: 'System status',
    style: { shape: 'rounded', radius: 16, bg: '#121821', bg2: '#0c1017', gradient: true, fg: '#e2e8f0', fontSize: 15, bold: true, border: '#253043', borderWidth: 1, shadow: true, font: 'system', ok: '#22c55e', warn: '#f59e0b', peak: '#ef4444' },
    status: {
      layout: 'grid', pingEvery: 10, showSummary: true,
      items: [
        { id: 'i1', name: 'Companion', kind: 'companion' },
        { id: 'i2', name: 'Companion connections', kind: 'var', var: 'internal:instance_errors', op: 'eq', value: '0', showValue: false, severity: 'warn' },
      ],
    },
  },
  checklist: {
    w: 360, h: 380, label: 'Pre-service checklist',
    style: { shape: 'rounded', radius: 16, bg: '#121821', bg2: '#0c1017', gradient: true, fg: '#e2e8f0', fontSize: 16, bold: true, border: '#253043', borderWidth: 1, shadow: true, font: 'system', fill: '#22c55e' },
    list: {
      mode: 'checklist', reset: 'weekly', resetDay: 0, resetTime: '06:00', showProgress: true,
      items: [
        { id: 'c1', text: 'Fresh batteries in wireless mics' },
        { id: 'c2', text: 'Projector and screens on' },
        { id: 'c3', text: 'Cameras powered and framed' },
        { id: 'c4', text: 'Stream key and title set' },
        { id: 'c5', text: 'Sound check done' },
      ],
    },
  },
  web: {
    w: 520, h: 340, label: 'Webpage',
    style: { shape: 'rounded', radius: 12, bg: '#0b0e13', fg: '#e2e8f0', fontSize: 14, bold: true, border: '#2a3242', borderWidth: 1, shadow: true, font: 'system' },
    web: { url: '', zoom: 1, interactive: true, refresh: 0, showReload: true },
  },
  image: {
    w: 320, h: 200, label: '',
    style: { shape: 'rounded', radius: 12, bgNone: true, bg: '#151a22', fg: '#e2e8f0', fontSize: 14, border: '#2a3242', borderWidth: 0, shadow: false, font: 'system', imageFit: 'contain' },
  },
  // auto tracking: the camera settings live in `track` (tracker.js on the dashboard computer does the work)
  track: {
    w: 520, h: 380, label: 'Auto tracking',
    style: { shape: 'rounded', radius: 14, bg: '#0b0e13', fg: '#e2e8f0', fontSize: 14, bold: true, border: '#2a3242', borderWidth: 1, shadow: true, font: 'system', fill: '#22c55e' },
    track: { proto: 'canon', host: '', port: '', video: 'auto', ndi: '', shot: 'auto', speed: 1, tilt: true, zoom: true, showSizes: true, showLabel: true },
  },
  trackbtns: {
    w: 380, h: 150, label: 'Auto tracking',
    style: { shape: 'rounded', radius: 16, bg: '#151a22', bg2: '#0f131a', gradient: true, fg: '#e2e8f0', fontSize: 14, bold: true, border: '#2a3242', borderWidth: 1, shadow: true, font: 'system', fill: '#22c55e' },
    track: { proto: 'canon', host: '', port: '', video: 'auto', ndi: '', shot: 'auto', speed: 1, tilt: true, zoom: true, showSizes: true, showLabel: true },
  },
  panel: {
    w: 400, h: 300, label: 'Cameras',
    style: { shape: 'rounded', radius: 18, bg: '#121821', fg: '#94a3b8', fontSize: 13, border: '#253043', borderWidth: 1, font: 'system' },
  },
};

const CLIP = {
  hexagon: 'polygon(22% 0,78% 0,100% 50%,78% 100%,22% 100%,0 50%)',
  octagon: 'polygon(30% 0,70% 0,100% 30%,100% 70%,70% 100%,30% 100%,0 70%,0 30%)',
  diamond: 'polygon(50% 0,100% 50%,50% 100%,0 50%)',
  chevron: 'polygon(0 0,82% 0,100% 50%,82% 100%,0 100%,18% 50%)',
};
export const SHAPES = ['rect', 'rounded', 'pill', 'circle', 'hexagon', 'octagon', 'diamond', 'chevron'];
export const SHAPE_CSS = (shape) => CLIP[shape] ? { clipPath: CLIP[shape] } : { borderRadius: shape === 'circle' ? '50%' : shape === 'pill' ? '999px' : shape === 'rect' ? '0' : '5px' };

const FONTS = {
  system: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", -apple-system, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  condensed: '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", sans-serif',
  serif: 'ui-serif, Georgia, serif',
};
export const FONT_NAMES = Object.keys(FONTS);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d = 0) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);

// --------------------------------------------------------------- dependencies
const REF_RE = /\$\(([^:()\s]+:[^()\s]+)\)/g;
function depsOf(w) {
  const deps = new Set();
  const json = JSON.stringify({ ...w, style: { ...w.style, image: undefined } });
  for (const m of json.matchAll(REF_RE)) deps.add(m[1]);
  for (const r of w.rules || []) if (r.var) deps.add(r.var.trim());
  const fb = feedbackRef(w);
  if (fb) deps.add(fb);
  const bl = feedbackLoc(w);
  if (bl) deps.add('btn:' + bl);
  if (w.type === 'meter' && w.control?.var) deps.add(w.control.var.trim());
  if (w.type === 'switch' && w.switch?.var) deps.add(w.switch.var.trim());
  if (w.type === 'strip') {
    const sp = w.strip || {};
    if (sp.meter?.enabled !== false && sp.meter?.var) deps.add(sp.meter.var.trim());
    for (const k of ['mute', 'solo']) {
      const b = sp[k];
      if (!b?.enabled) continue;
      if (b.stateFrom === 'var' && b.var) deps.add(b.var.trim());
      const fl = b.stateFrom === 'button' && feedbackBtnLoc(b);
      if (fl) deps.add('btn:' + locKey(fl));
    }
  }
  if (w.type === 'status') for (const it of w.status?.items || []) {
    if ((it.kind === 'var' || it.kind === 'connection') && it.var) deps.add(it.var.trim());
    if (it.kind === 'button' && it.loc) deps.add('btn:' + locKey(it.loc));
  }
  return deps;
}
const locKey = (l) => `${parseInt(l.page, 10)}/${parseInt(l.row, 10)}/${parseInt(l.col, 10)}`;

// ---- reading Companion feedbacks through a button's live look
const rgbOf = (c) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim());
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const r = /rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(String(c || ''));
  return r ? [+r[1], +r[2], +r[3]] : null;
};
export function colorsClose(a, b, tol = 48) {
  const x = rgbOf(a), y = rgbOf(b);
  if (!x || !y) return false;
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) <= tol;
}
/** The Companion button whose look shows a mute/solo feedback. */
export function feedbackBtnLoc(b) {
  if (!b) return null;
  return b.fbOther || (b.action === 'toggleVar') ? b.fbLoc || null : b.loc || null;
}
/**
 * Is a Companion feedback "on", judged from the button's live look (Companion applies feedbacks to
 * the button and streams the result). cfg.litWhen: 'lit' (background isn't black) | 'color'
 * (background matches litColor) | 'notColor' (background differs from offColor) | 'text' (text contains litText).
 */
export function feedbackOn(cfg, st) {
  if (!st) return null;
  const mode = cfg.litWhen || 'lit';
  if (mode === 'color') return colorsClose(st.color, cfg.litColor || '#ff0000');
  if (mode === 'notColor') return !colorsClose(st.color, cfg.offColor || '#000000');
  if (mode === 'text') { const t = String(cfg.litText || '').trim().toLowerCase(); return !!t && String(st.text || '').toLowerCase().includes(t); }
  return !isBlackColor(st.color);
}
const isBlackColor = (c) => !c || /^#0{6}$/i.test(c) || /^rgb\(0,\s*0,\s*0\)$/i.test(c);
export function feedbackRef(w) {
  const c = w.control || {};
  if (c.feedbackVar) return c.feedbackVar.trim().replace(/^\$\((.*)\)$/, '$1');
  if (c.output === 'setVar' && c.varName) return 'custom:' + c.varName.replace(/^custom:/, '');
  return '';
}

// --------------------------------------------------------------- render
export function createWidgetEl(w) {
  const el = document.createElement('div');
  el.className = 'w w-' + w.type + (w.type === 'label' ? ' w-label-type' : '');
  el.dataset.id = w.id;
  el._w = w;
  el._deps = depsOf(w);
  el.innerHTML = '<div class="w-body"><div class="w-face"></div></div>';
  if (w.type === 'fader' || w.type === 'dial' || w.type === 'strip') {
    el._value = initialValue(w);
  }
  attachOperate(el);
  paint(el);
  return el;
}

function initialValue(w) {
  const c = w.control;
  const fb = feedbackRef(w);
  const v = parseFloat(varValue(fb));
  if (Number.isFinite(v)) return v;
  return w.type === 'dial' && c.output === 'rotate' ? 0 : num(c.min, 0);
}

export function updateGeometry(el) {
  const w = el._w;
  Object.assign(el.style, { left: w.x + 'px', top: w.y + 'px', width: w.w + 'px', height: w.h + 'px', zIndex: Math.max(0, (w.z || 0) + 10) });
}

/** Repaint a widget from its config + current variable values. */
export function paint(el) {
  const w = el._w;
  const e = effective(w);
  const st = e.style;
  el._eff = e;
  updateGeometry(el);
  el.classList.toggle('hidden-by-rule', e.hidden || !!w.hidden);
  el.classList.toggle('locked', !!w.locked);
  el.classList.toggle('disabled', e.disabled);
  el.classList.toggle('blink', e.blink);
  el.style.fontFamily = FONTS[st.font] || FONTS.system;
  // style preset ("skin"): extra details beyond plain colours, see the skin-* rules in app.css
  const skin = ['analog', 'neon', 'light', 'glass'].includes(w.skin) ? w.skin : '';
  if (el._skin !== skin) { if (el._skin) el.classList.remove('skin-' + el._skin); if (skin) el.classList.add('skin-' + skin); el._skin = skin; }
  if (skin) {
    el.style.setProperty('--skin-accent', st.border || '#22d3ee');
    el.style.setProperty('--skin-glow', st.fill || st.border || '#22d3ee');
    el.style.setProperty('--skin-thumb', st.thumb || '#ffffff');
    el.style.setProperty('--skin-radius', CLIP[st.shape] ? '0' : st.shape === 'circle' ? '50%' : st.shape === 'pill' ? '9999px' : st.shape === 'rect' ? '0' : num(st.radius, 12) + 'px');
  }

  const body = el.firstChild;
  const face = body.firstChild;
  const bw = num(st.borderWidth, 0);
  const clip = CLIP[st.shape];
  // Liquid Glass: the widget's body is real glass that blurs and brightens whatever is behind it.
  // A filter or fade on the whole widget would cut the glass off from what's behind, so glass draws
  // its own shadow and fades just the glass. Its rim is drawn in the border colour.
  const glass = skin === 'glass' && !['label', 'ndi', 'web', 'image', 'track'].includes(w.type);
  const opacity = st.opacity != null && st.opacity !== '' ? st.opacity : '';
  el.style.opacity = glass ? '' : opacity;
  el.style.filter = st.shadow && !glass ? 'drop-shadow(0 6px 14px rgba(0,0,0,.45))' : '';
  el.classList.toggle('glass', glass);
  el.classList.toggle('glass-clear', glass && w.glass === 'clear');
  el.classList.toggle('glass-clip', glass && !!clip);
  if (glass) {
    el.style.setProperty('--glass-rim', /^#[0-9a-f]{6}/i.test(st.border || '') ? st.border.slice(0, 7) : '#ffffff');
    el.style.setProperty('--glass-rim-w', Math.min(3, Math.max(1, bw)) + 'px');
  }
  const fade = !st.bgNone && (st.fillMode === 'fade' || st.fillMode === 'liquid');
  const bg = st.bgNone || fade ? 'transparent' : st.gradient && st.bg2 ? `linear-gradient(180deg, ${st.bg}, ${st.bg2})` : st.bg || '#2b3445';
  if (clip) {
    body.style.cssText = `clip-path:${clip};-webkit-clip-path:${clip};background:${bw ? st.border : 'transparent'};border-radius:0;border:0${glass && opacity !== '' ? ';opacity:' + opacity : ''}`;
    face.style.cssText = `inset:${bw}px;clip-path:${clip};-webkit-clip-path:${clip};background:${bg}`;
  } else {
    const radius = st.shape === 'circle' ? '50%' : st.shape === 'pill' ? '9999px' : st.shape === 'rect' ? '0' : num(st.radius, 12) + 'px';
    body.style.cssText = glass
      ? `border-radius:${radius};border:0;clip-path:inset(0 round ${radius});-webkit-clip-path:inset(0 round ${radius})${opacity !== '' ? ';opacity:' + opacity : ''}` // the glass rim stands in for the border
      : `border-radius:${radius};border:${bw}px solid ${bw ? st.border : 'transparent'};clip-path:none`;
    face.style.cssText = `inset:0;background:${bg}`;
  }
  paintAnimatedFill(body, fade ? st : null, clip, bw, w);
  face.style.color = st.fg || '#fff';

  const imgTf = `translate(${num(st.imageX, 0)}%, ${num(st.imageY, 0)}%) rotate(${num(st.imageRotate, 0)}deg) scale(${num(st.imageScale, 1)})`;
  const img = st.image ? `<img class="w-img" src="${st.image}" style="object-fit:${st.imageFit || 'cover'};opacity:${st.imageOpacity ?? 1};transform:${imgTf}">` : '';
  if (w.type === 'button' && e.companionImage) {
    // Show Companion's own rendered button (with its feedbacks) as the face
    const cm = w.companion || {};
    face.style.background = '#000';
    face.innerHTML = `<img class="w-img" src="${e.companionImage}" style="object-fit:${cm.fit || 'cover'};image-rendering:auto">` + (cm.showLabel ? buttonContent(e, st, w) : '');
    return;
  }
  switch (w.type) {
    case 'button':
    case 'label':
      face.innerHTML = img + buttonContent(e, st, w);
      if (w.type === 'button' && w.holdToRun?.enabled && w.holdToRun.tag !== false) {
        face.insertAdjacentHTML('beforeend', `<div class="hold-tag"><span class="material-icons">touch_app</span>${(clamp(num(w.holdToRun.ms, 1000), 150, 10000) / 1000).toFixed(1).replace(/\.0$/, '')}s</div>`);
      }
      break;
    case 'panel':
      face.innerHTML = img + (e.label ? `<div class="w-panel-title" style="font-size:${num(st.fontSize, 13)}px;text-align:${st.align || 'left'}">${esc(e.label)}</div>` : '');
      break;
    case 'image':
      // a picture: uploaded file or web address; an optional caption sits at the bottom
      face.innerHTML = (img || (S.mode === 'edit' ? '<div class="img-empty"><span class="material-icons">add_photo_alternate</span><div>Choose a picture in Appearance → Image</div></div>' : ''))
        + (e.label ? `<div class="img-caption" style="font-size:${num(st.fontSize, 14)}px;text-align:${st.align || 'center'};color:${st.fg || '#fff'}">${esc(e.label)}</div>` : '');
      break;
    case 'fader':
      paintFader(el, face, e, st, img);
      addStepButtons(el, face, st);
      break;
    case 'dial':
      paintDial(el, face, e, st, img);
      addStepButtons(el, face, st);
      break;
    case 'meter':
      paintMeter(el, face, e, st, img);
      break;
    case 'switch':
      paintSwitch(el, face, e, st, img);
      break;
    case 'ndi':
      paintNdi(el, face, e, st);
      break;
    case 'joystick':
      paintJoystick(el, face, e, st);
      break;
    case 'zoom':
      paintRocker(el, face, e, st);
      break;
    case 'strip':
      paintStrip(el, face, e, st, img);
      break;
    case 'status':
      paintStatus(el, face, e, st, img);
      break;
    case 'checklist':
      paintChecklist(el, face, e, st, img);
      break;
    case 'web':
      paintWeb(el, face, e, st);
      break;
    case 'track':
    case 'trackbtns':
      paintTrack(el, face, e, st);
      break;
  }
}

/** Offset (as % of the widget), rotation and scale for a label or icon. */
function placeCss(x, y, rot, scale, W, H) {
  const dx = (num(x, 0) / 100) * W, dy = (num(y, 0) / 100) * H;
  const r = num(rot, 0), s = num(scale, 1);
  let css = '';
  if (dx || dy) css += `position:relative;left:${dx}px;top:${dy}px;`;
  if (r || s !== 1) css += `transform:rotate(${r}deg) scale(${s});`;
  return css;
}

function buttonContent(e, st, w) {
  const W = w?.w || 100, H = w?.h || 100;
  const jc = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[st.valign || 'middle'];
  const ai = { left: 'flex-start', center: 'center', right: 'flex-end' }[st.align || 'center'];
  const pos = st.iconPos || 'above';
  const dir = { above: 'column', below: 'column-reverse', left: 'row', right: 'row-reverse', behind: 'column' }[pos] || 'column';
  const row = pos === 'left' || pos === 'right';

  let icon = '';
  if (e.icon) {
    const glyph = iconGlyph(e.icon, num(st.iconSize, 34), st.iconColor);
    const place = placeCss(st.iconX, st.iconY, st.iconRotate, 1, W, H);
    const op = st.iconOpacity != null && st.iconOpacity !== '' ? `opacity:${st.iconOpacity};` : '';
    icon = pos === 'behind'
      ? `<div class="w-icon behind" style="${op}"><div style="${place}">${glyph}</div></div>`
      : `<div class="w-icon" style="${place}${op}">${glyph}</div>`;
  }

  let label = '';
  if (e.label !== '') {
    const css = [
      `font-size:${num(st.fontSize, 18)}px`,
      `font-weight:${st.bold ? 700 : 400}`,
      `text-align:${st.align || 'center'}`,
    ];
    if (st.italic) css.push('font-style:italic');
    if (st.uppercase) css.push('text-transform:uppercase');
    if (num(st.letterSpacing, 0)) css.push(`letter-spacing:${num(st.letterSpacing, 0)}px`);
    if (num(st.lineHeight, 0)) css.push(`line-height:${num(st.lineHeight, 1.12)}`);
    if (num(st.textOutline, 0) > 0) css.push(`-webkit-text-stroke:${num(st.textOutline, 0)}px ${st.textOutlineColor || '#000000'}`, 'paint-order:stroke fill');
    if (st.textShadow) css.push('text-shadow:0 2px 6px rgba(0,0,0,.75), 0 0 2px rgba(0,0,0,.6)');
    if (st.labelBg) css.push(`background:${st.labelBgColor || '#000000'}${hexAlpha(st.labelBgOpacity ?? 0.55)}`, 'padding:2px 10px', 'border-radius:8px');
    if (st.labelOpacity != null && st.labelOpacity !== '') css.push(`opacity:${st.labelOpacity}`);
    label = `<div class="w-label" style="${css.join(';')};${placeCss(st.labelX, st.labelY, st.labelRotate, st.labelScale, W, H)}">${esc(e.label)}</div>`;
  }
  const gap = num(st.iconGap, row ? 8 : 2);
  return `<div class="w-btn-content" style="flex-direction:${dir};gap:${gap}px;justify-content:${row ? ai : jc};align-items:${row ? jc : ai}">${icon}${label}</div>`;
}

const hexAlpha = (a) => Math.round(clamp(num(a, 0.55), 0, 1) * 255).toString(16).padStart(2, '0');

/** Just the glyph (no wrapper) for an icon value. */
function iconGlyph(icon, size, color) {
  const col = color ? `;color:${color}` : '';
  if (icon.startsWith('mi:')) return `<span class="material-icons" style="font-size:${size}px${col}">${esc(icon.slice(3))}</span>`;
  return `<span style="font-size:${size}px;line-height:1${col}">${esc(icon)}</span>`;
}

/** Icons: "mi:name" = Google Material icon, anything else = emoji / text. */
export function iconHtml(icon, size, color) {
  if (!icon) return '';
  const col = color ? `;color:${color}` : '';
  if (icon.startsWith('mi:')) return `<div class="w-icon"><span class="material-icons" style="font-size:${size}px${col}">${esc(icon.slice(3))}</span></div>`;
  return `<div class="w-icon" style="font-size:${size}px${col}">${esc(icon)}</div>`;
}

// ---- fader / dial tapers: map knob position (0..1) <-> value
// "console" follows a mixing-desk fader scale (0 dB at 3/4 travel); meant for dB ranges like -90..+10.
const CONSOLE = [[0, -90], [0.0625, -60], [0.25, -30], [0.5, -10], [0.75, 0], [1, 10]];
export function valueFromPos(c, p) {
  p = clamp(p, 0, 1);
  const min = num(c.min, 0), max = num(c.max, 100);
  if (c.taper === 'log') {
    const k = clamp(num(c.taperStrength, 2), 0.5, 4);
    return min + ((Math.pow(10, k * p) - 1) / (Math.pow(10, k) - 1)) * (max - min);
  }
  if (c.taper === 'console') {
    for (let i = 1; i < CONSOLE.length; i++) {
      const [p0, d0] = CONSOLE[i - 1], [p1, d1] = CONSOLE[i];
      if (p <= p1) return clamp(d0 + ((p - p0) / (p1 - p0)) * (d1 - d0), Math.min(min, max), Math.max(min, max));
    }
    return clamp(10, Math.min(min, max), Math.max(min, max));
  }
  return min + p * (max - min);
}
export function posFromValue(c, v) {
  const min = num(c.min, 0), max = num(c.max, 100);
  if (!Number.isFinite(v) || max === min) return 0;
  if (c.taper === 'log') {
    const k = clamp(num(c.taperStrength, 2), 0.5, 4);
    const f = clamp((v - min) / (max - min), 0, 1);
    return Math.log10(1 + f * (Math.pow(10, k) - 1)) / k;
  }
  if (c.taper === 'console') {
    if (v <= CONSOLE[0][1]) return 0;
    for (let i = 1; i < CONSOLE.length; i++) {
      const [p0, d0] = CONSOLE[i - 1], [p1, d1] = CONSOLE[i];
      if (v <= d1) return p0 + ((v - d0) / (d1 - d0)) * (p1 - p0);
    }
    return 1;
  }
  return clamp((v - min) / (max - min), 0, 1);
}

function fmt(c, v) {
  if (!Number.isFinite(v)) return '—';
  return v.toFixed(clamp(num(c.decimals, 0), 0, 6)) + (c.unit || '');
}

function orientationOf(w) {
  if (w.type === 'strip') return 'vertical';
  const o = w.control?.orientation;
  if (o === 'vertical' || o === 'horizontal') return o;
  return w.h >= w.w ? 'vertical' : 'horizontal';
}

function syncValueFromFeedback(el) {
  const w = el._w;
  if (el._dragging || performance.now() < (el._holdUntil || 0)) return;
  if (w.type === 'dial' && w.control.output === 'rotate' && !w.control.feedbackVar) return;
  const v = parseFloat(varValue(feedbackRef(w)));
  if (Number.isFinite(v)) el._value = v;
}

/** Scale markings along the track (dB marks for the console taper, quarter marks otherwise). */
function faderTicks(c, vert) {
  if (c.ticks === false) return '';
  const min = num(c.min, 0), max = num(c.max, 100);
  const marks = c.taper === 'console'
    ? [10, 5, 0, -5, -10, -20, -30, -40, -60].filter((d) => d >= Math.min(min, max) && d <= Math.max(min, max))
    : [0, 0.25, 0.5, 0.75, 1].map((p) => valueFromPos(c, p));
  return marks.map((v) => {
    const p = posFromValue(c, v) * 100;
    const txt = c.taper === 'console' ? (v > 0 ? '+' + v : String(v)) : fmt({ ...c, unit: '' }, v);
    return `<div class="fader-tick ${vert ? 'v' : 'h'}" style="${vert ? 'bottom' : 'left'}:${p}%"><span>${esc(txt)}</span></div>`;
  }).join('');
}

function paintFader(el, face, e, st, img) {
  const w = el._w, c = w.control;
  syncValueFromFeedback(el);
  const vert = orientationOf(w) === 'vertical';
  const min = num(c.min, 0), max = num(c.max, 100);
  const pct = posFromValue(c, el._value);
  const cross = vert ? w.w : w.h;
  const thumbA = clamp(cross * 0.62, 28, 96); // across the track
  const thumbB = clamp(thumbA * 0.48, 20, 46); // along the track
  const track = clamp(cross * 0.12, 8, 20);
  const fs = num(st.fontSize, 15);
  const tcss = textStyle(st);
  const title = e.label ? `<div class="fader-title" style="font-size:${fs}px;${tcss}">${esc(e.label)}</div>` : '';
  const value = c.showValue !== false ? `<div class="fader-value" style="font-size:${fs}px;${tcss}">${esc(fmt(c, el._value))}</div>` : '';
  const thumbPos = vert ? `bottom:${pct * 100}%;width:${thumbA}px;height:${thumbB}px` : `left:${pct * 100}%;width:${thumbB}px;height:${thumbA}px`;
  const fillPos = vert ? `height:${pct * 100}%` : `width:${pct * 100}%`;
  const margin = vert ? `margin:${thumbB / 2}px 0` : `margin:0 ${thumbB / 2}px`;
  const fill = st.fill || '#3b82f6';
  face.innerHTML = img + `<div class="fader ${vert ? 'vertical' : 'horizontal'}">
    ${vert ? title + value : title}
    <div class="fader-track" style="--track:${track}px;background:${st.track || '#2a3242'};${margin}">
      <div class="fader-fill" style="${fillPos};background:${fill}"></div>
      ${faderTicks(c, vert)}
      <div class="fader-thumb" style="${thumbPos};background:${st.thumb || '#e5e7eb'}"></div>
    </div>
    ${vert ? '' : value}
  </div>`;
  el._track = face.querySelector('.fader-track');
}

function paintDial(el, face, e, st, img) {
  const w = el._w, c = w.control;
  syncValueFromFeedback(el);
  const encoder = c.output === 'rotate';
  const min = num(c.min, 0), max = num(c.max, 100);
  const pct = encoder && !c.feedbackVar ? null : posFromValue(c, el._value);
  const fs = num(st.fontSize, 15);
  const R = 40, SW = 8, start = 135, sweep = 270;
  const pt = (deg, r = R) => [50 + r * Math.cos((deg * Math.PI) / 180), 50 + r * Math.sin((deg * Math.PI) / 180)];
  const arc = (a0, a1, r = R) => {
    const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  let ind, valueArc = '', textVal;
  if (pct == null) {
    // endless encoder: indicator spins with ticks
    ind = (el._encAngle || 0) - 90;
    textVal = el._encTicks ? (el._encTicks > 0 ? '+' : '') + el._encTicks : '◀ ▶';
  } else {
    ind = start + sweep * pct;
    if (pct > 0.001) valueArc = `<path d="${arc(start, ind)}" stroke="${st.fill || '#f59e0b'}" stroke-width="${SW}" fill="none" stroke-linecap="round"/>`;
    textVal = fmt(c, el._value);
  }
  const [ix0, iy0] = pt(ind, 12), [ix1, iy1] = pt(ind, 27);
  const trackArc = pct == null
    ? `<circle cx="50" cy="50" r="${R}" stroke="${st.track || '#2a3242'}" stroke-width="${SW}" fill="none"/>`
    : `<path d="${arc(start, start + sweep)}" stroke="${st.track || '#2a3242'}" stroke-width="${SW}" fill="none" stroke-linecap="round"/>`;
  let knob = `<circle cx="50" cy="50" r="30" fill="${st.thumb || '#e5e7eb'}" opacity=".14"/><circle cx="50" cy="50" r="30" fill="none" stroke="${st.thumb || '#e5e7eb'}" stroke-opacity=".35" stroke-width="1.5"/>`;
  let indicator = `<line x1="${ix0}" y1="${iy0}" x2="${ix1}" y2="${iy1}" stroke="${st.thumb || '#e5e7eb'}" stroke-width="4" stroke-linecap="round"/>`;
  let ring = trackArc + valueArc;
  if (el._skin === 'analog') {
    // a console knob: printed scale around a ridged black skirt, a metal cap and a white pointer line
    const gid = 'kg-' + w.id;
    const scale = Array.from({ length: 11 }, (_, i) => {
      const a = start + (sweep * i) / 10, [x0, y0] = pt(a, 41), [x1, y1] = pt(a, i % 5 ? 45 : 47);
      return `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}" stroke="currentColor" stroke-opacity="${i % 5 ? '.55' : '.9'}" stroke-width="${i % 5 ? 1.4 : 2.2}" stroke-linecap="round"/>`;
    }).join('');
    const ridges = Array.from({ length: 36 }, (_, i) => {
      const [x0, y0] = pt(i * 10, 31), [x1, y1] = pt(i * 10, 35.5);
      return `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}" stroke="#000" stroke-opacity=".45" stroke-width="1.2"/>`;
    }).join('');
    ring = pct == null ? '' : scale;
    knob = `<defs><radialGradient id="${gid}" cx="40%" cy="32%" r="75%"><stop offset="0" stop-color="#ffffff" stop-opacity=".55"/><stop offset=".45" stop-color="#ffffff" stop-opacity=".08"/><stop offset="1" stop-color="#000000" stop-opacity=".45"/></radialGradient></defs>
      <circle cx="50" cy="52" r="36" fill="#000" opacity=".35"/>
      <circle cx="50" cy="50" r="36" fill="#161719"/>${ridges}
      <circle cx="50" cy="50" r="27" fill="${st.thumb || '#2a2b2f'}"/><circle cx="50" cy="50" r="27" fill="url(#${gid})"/>`;
    const [p0x, p0y] = pt(ind, 6), [p1x, p1y] = pt(ind, 33);
    indicator = `<line x1="${p0x}" y1="${p0y}" x2="${p1x}" y2="${p1y}" stroke="#f3ecd9" stroke-width="3.5" stroke-linecap="round"/>`;
  }
  if (el._skin === 'glass') {
    // a glass bead: a frosted sphere with a bright rim; a thin light arc shows the value
    const gid = 'gg-' + w.id;
    ring = pct == null
      ? `<circle cx="50" cy="50" r="${R}" stroke="${st.track || '#ffffff24'}" stroke-width="4" fill="none"/>`
      : `<path d="${arc(start, start + sweep)}" stroke="${st.track || '#ffffff24'}" stroke-width="4" fill="none" stroke-linecap="round"/>`
        + (pct > 0.001 ? `<path d="${arc(start, ind)}" stroke="${st.fill || '#ffffffe6'}" stroke-width="4" fill="none" stroke-linecap="round"/>` : '');
    knob = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset=".55" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient></defs>
      <circle cx="50" cy="53" r="30" fill="#000" opacity=".18"/>
      <circle cx="50" cy="50" r="30" fill="url(#${gid})" stroke="#fff" stroke-opacity=".6" stroke-width="1"/>`;
    const [dx, dy] = pt(ind, 21);
    indicator = `<circle cx="${dx}" cy="${dy}" r="4" fill="${st.thumb || '#ffffff'}"/>`;
  }
  const valText = c.showValue !== false ? `<text x="50" y="${pct == null ? 92 : 90}" text-anchor="middle" fill="currentColor" font-size="11" style="${textStyle(st)}">${esc(textVal)}</text>` : '';
  face.innerHTML = img + `<div class="dial">
    <svg class="dial-svg" viewBox="0 0 100 100">${ring}${knob}${indicator}${valText}</svg>
    ${e.label ? `<div class="dial-title" style="font-size:${fs}px;${textStyle(st)}">${esc(e.label)}</div>` : ''}
  </div>`;
}

function paintNdi(el, face, e, st) {
  const c = el._w.ndi || {};
  el._ndiReq = requestFor(el._w);
  face.innerHTML = `<img class="ndi-img" alt="" style="object-fit:${c.fit || 'contain'}"><div class="ndi-msg"></div><canvas class="ndi-ov"></canvas><canvas class="ndi-hist"></canvas>`;
  if (c.showLabel !== false && e.label) {
    const pos = c.labelPos || 'bottom-left';
    const [v, hz] = pos.split('-');
    face.insertAdjacentHTML('beforeend', `<div class="ndi-label" style="${v}:8px;${hz === 'center' ? 'left:50%;transform:translateX(-50%)' : hz + ':8px'};font-size:${num(st.fontSize, 15)}px;font-weight:${st.bold ? 700 : 400};color:${st.fg || '#fff'}">${esc(e.label)}</div>`);
  }
  restoreNdi(el);
}

function paintMeter(el, face, e, st, img) {
  const w = el._w, c = w.control || {};
  const vert = orientationOf(w) === 'vertical';
  const v = parseFloat(varValue(c.var));
  const min = num(c.min, -99), max = num(c.max, 100);
  const pct = Number.isFinite(v) && max !== min ? clamp((v - min) / (max - min), 0, 1) : 0;
  const color = Number.isFinite(v) && v >= num(c.peakAt, Infinity) ? st.peak || '#ef4444' : Number.isFinite(v) && v >= num(c.warnAt, Infinity) ? st.warn || '#f59e0b' : st.fill || '#22c55e';
  const fs = num(st.fontSize, 13);
  face.innerHTML = img + `<div class="meter ${vert ? 'vertical' : 'horizontal'}">
    ${e.label ? `<div class="meter-title" style="font-size:${fs}px;${textStyle(st)}">${esc(e.label)}</div>` : ''}
    <div class="meter-bar" style="background:${st.track || '#0b0e13'}"><div class="meter-fill" style="${vert ? 'height' : 'width'}:${pct * 100}%;background:${color};transition-duration:${Math.min(150, num(c.pollMs, 120))}ms"></div></div>
    ${c.showValue !== false ? `<div class="meter-value" style="font-size:${fs}px;${textStyle(st)}">${esc(Number.isFinite(v) ? fmt(c, v) : varValue(c.var) ?? '—')}</div>` : ''}
  </div>`;
}

/**
 * Animated fills — Color Fade and Liquid Color. Both live in a layer behind the widget's face that
 * survives repaints (so live updates never restart them) and only move or fade layers on the
 * graphics chip, so nothing is redrawn while they play. Every widget keeps time with the clock, so
 * page changes don't jolt them.
 *   Color Fade:   solid colour sheets cross-fading 1 → 2 → 3 → 1.
 *   Liquid Color: soft pools of the colours drifting and blending, with embossed "liquid glass"
 *                 contour ridges flowing over them.
 */
// ---------------------------------------------------------------- page backgrounds
// A page's background: page.background is colour 1 (unset = the canvas colour); page.bgMode picks
// Solid (default), Gradient (to page.bg2, direction page.bgAngle), Color Fade or Liquid Color
// (through page.bg2 and optional page.bg3, one round every page.bgSpeed seconds).
export const PAGE_BG_DIRS = [['180deg', 'Top → bottom'], ['90deg', 'Left → right'], ['135deg', 'Diagonal'], ['radial', 'Glow from the middle']];
export function pageBgCss(page, c = S.dashboard?.canvas || {}) {
  const base = page?.background || c.background || '#0b0e13';
  if (page?.bgMode !== 'gradient') return base;
  const b2 = page.bg2 || '#000000';
  return page.bgAngle === 'radial' ? `radial-gradient(ellipse at 50% 40%, ${base}, ${b2})` : `linear-gradient(${page.bgAngle || '180deg'}, ${base}, ${b2})`;
}
/** Draw (or remove) a page's moving background — Color Fade / Liquid Color — inside el (the canvas or a preview). */
export function paintPageFill(el, page, c = S.dashboard?.canvas || {}) {
  const mode = page?.bgMode;
  const st = mode === 'fade' || mode === 'liquid'
    ? { fillMode: mode, bg: page.background || c.background || '#0b0e13', fade2: page.bg2 || '#2a1458', fade3: page.bg3, fadeSpeed: page.bgSpeed ?? (mode === 'liquid' ? 12 : 6) }
    : null;
  paintAnimatedFill(el, st, null, 0, { w: c.width || 1180, id: page?.id || 'page', page: true });
  el.querySelector(':scope > .w-fade')?.classList.add('page-fill');
}

function paintAnimatedFill(body, st, clip, bw, w) {
  let layer = body.querySelector(':scope > .w-fade');
  if (!st) { layer?.remove(); return; }
  const mode = st.fillMode;
  const cols = [st.bg || '#3b82f6', st.fade2 || '#a855f7', st.fade3].filter(Boolean);
  const n = cols.length;
  const secs = clamp(num(st.fadeSpeed, mode === 'liquid' ? 12 : 6), 1, 60);
  const key = mode + '|' + cols.join() + '|' + secs;
  if (!layer) { layer = document.createElement('div'); layer.className = 'w-fade'; body.append(layer); }
  layer.style.cssText = clip ? `inset:${bw}px;clip-path:${clip};-webkit-clip-path:${clip}` : 'inset:0';
  const live = mode === 'liquid' && liquidSupported();
  if (live) layer.style.background = cols[0];
  // live Liquid Color: keep the widget's size and seed current (resizing doesn't need a rebuild)
  const liveCfg = () => ({ cols, secs, ww: w?.w || 200, page: !!w?.page, seed: [...String(w?.id || '')].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 997, 7) / 9.7 });
  if (layer._key === key) { if (live && layer.firstChild?.tagName === 'CANVAS') setLiquid(layer.firstChild, liveCfg()); return; }
  layer._key = key;
  const t = performance.now() / 1000;
  const run = (name, dur) => `animation:${name} ${dur}s ${-(t % dur)}s infinite`;
  if (live) {
    // the lines are drawn live, so they really morph, merge and split (see liquid.js)
    layer.className = 'w-fade w-liquid';
    layer.innerHTML = '<canvas class="lq-canvas"></canvas>';
    setLiquid(layer.firstChild, liveCfg());
  } else if (mode === 'liquid') {
    // fallback where WebGL isn't available: drifting colour pools and gliding ridges
    layer.className = 'w-fade w-liquid';
    layer.style.background = cols[0];
    // pools of colour: every colour after the first, plus the first again so it keeps flowing back in
    const pools = [cols[1], cols[2] || cols[0], cols[1], cols[0]].map((c, i) =>
      `<i class="lq-pool lq-p${i + 1}" style="background:radial-gradient(closest-side, ${c} 0%, ${c} 35%, transparent 100%);${run('lq-drift' + (i + 1), +(secs * [1, 1.37, 0.83, 1.18][i]).toFixed(2))}"></i>`).join('');
    const ridges = `<i class="lq-ridges" style="background-image:url('${contourTexture()}');${run('lq-flow1', +(secs * 1.6).toFixed(2))}"></i>`
      + `<i class="lq-ridges lq-r2" style="background-image:url('${contourTexture()}');${run('lq-flow2', +(secs * 2.3).toFixed(2))}"></i>`;
    layer.innerHTML = pools + ridges;
  } else {
    layer.className = 'w-fade';
    layer.style.background = '';
    layer.innerHTML = cols.map((c, i) => `<i style="background:${c}${i ? `;${run(`w-fade${n}-${i}`, secs)}` : ''}"></i>`).join('');
  }
}

/** Topographic "liquid glass" ridges: wobbly concentric rings, each a bright edge with a soft shadow. Drawn once. */
let contourURL = null;
function contourTexture() {
  if (contourURL) return contourURL;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const S = 640;
  const islands = [[150, 170], [470, 120], [330, 360], [110, 500], [520, 470], [300, 600], [600, 300]];
  let paths = '';
  for (const [cx, cy] of islands) {
    const a = 0.12 + rnd() * 0.1, b = 0.06 + rnd() * 0.08, p1 = rnd() * 6.3, p2 = rnd() * 6.3, rot = rnd() * 6.3;
    const rings = 5 + Math.floor(rnd() * 3);
    for (let k = 1; k <= rings; k++) {
      const r0 = 14 + k * (16 + rnd() * 6);
      let d = '';
      for (let j = 0; j <= 72; j++) {
        const th = (j / 72) * Math.PI * 2;
        const r = r0 * (1 + a * Math.sin(2 * th + p1 + k * 0.25) + b * Math.sin(3 * th + p2 - k * 0.2));
        const x = cx + r * Math.cos(th + rot), y = cy + r * Math.sin(th + rot) * 0.82;
        d += (j ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }
      paths += d + 'Z';
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">`
    + `<path d="${paths}" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="4.5" transform="translate(2.2 3)"/>`
    + `<path d="${paths}" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="2.4"/>`
    + `<path d="${paths}" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="10" transform="translate(-1.5 -2)"/></svg>`;
  contourURL = 'data:image/svg+xml,' + encodeURIComponent(svg).replace(/'/g, '%27');
  return contourURL;
}

/** The Text section's Bold / Italic / ALL CAPS, letter spacing, outline and drop shadow, as inline CSS. */
function textStyle(st) {
  return [
    `font-weight:${st.bold === false ? 400 : 700}`,
    st.italic ? 'font-style:italic' : '',
    st.uppercase ? 'text-transform:uppercase' : '',
    num(st.letterSpacing, 0) ? `letter-spacing:${num(st.letterSpacing, 0)}px` : '',
    num(st.textOutline, 0) > 0 ? `-webkit-text-stroke:${num(st.textOutline, 0)}px ${st.textOutlineColor || '#000000'};paint-order:stroke fill` : '',
    st.textShadow ? 'text-shadow:0 1px 4px #000, 0 0 2px #000' : '',
  ].filter(Boolean).join(';');
}

// ---- switch: two sides, each with its own actions; which side it's on comes from a Companion variable
/** true = ON. A tap shows the new side straight away; the variable confirms it (or it settles back after 3 s). */
export function switchState(el) {
  const w = el._w, sw = w.switch || {};
  let fromVar = null;
  if (sw.var) {
    const v = varValue(sw.var);
    if (v != null && v !== '') {
      const on = String(sw.onValue ?? '').trim();
      fromVar = on === '' ? !!testRule({ var: sw.var, op: 'truthy' }) : String(v).trim().toLowerCase() === on.toLowerCase();
    }
  }
  const p = el._swPending;
  if (p) {
    if (fromVar === p.on || performance.now() > p.until) el._swPending = null;
    else return p.on;
  }
  if (fromVar != null) return fromVar;
  if (el._swLocal == null) { try { el._swLocal = localStorage.getItem('sw:' + w.id) === '1'; } catch { el._swLocal = false; } }
  return el._swLocal;
}

function paintSwitch(el, face, e, st, img) {
  const w = el._w, sw = w.switch || {};
  const on = switchState(el);
  const W = w.w, H = w.h;
  const fs = num(st.fontSize, 15);
  const titleH = e.label ? Math.round(fs * 1.35) + 6 : 0;
  const orient = sw.orientation || 'auto';
  const vert = orient === 'vertical' || (orient === 'auto' && H - titleH > W * 1.1);
  const labels = sw.showLabels !== false;
  const labFs = Math.round(clamp(fs * 0.85, 9, 40));
  const labW = labels && !vert ? Math.max(labFs * 2.6, Math.max(String(sw.onLabel ?? 'ON').length, String(sw.offLabel ?? 'OFF').length) * labFs * 0.68) : 0;
  const labH = labels && vert ? labFs * 1.5 : 0;
  const availW = Math.max(20, W - 20 - (labW ? 2 * labW + 16 : 0));
  const availH = Math.max(20, H - 20 - titleH - (labH ? 2 * labH + 12 : 0));
  const R = 1.85; // track length : thickness
  let short = vert ? Math.min(availW, availH / R) : Math.min(availH, availW / R);
  short = Math.max(14, short);
  const long = short * R;
  const tw = vert ? short : long, th = vert ? long : short;
  const pad = Math.max(2, Math.round(short * 0.09));
  const ts = short - pad * 2;
  const travel = long - short;
  const skin = el._skin;
  const textCss = textStyle(st); // Bold / Italic / ALL CAPS etc. for the title and the side names
  const lab = (k, txt) => labels ? `<span class="sw-lab sw-lab-${k}" style="font-size:${labFs}px;${textCss}">${esc(txt)}</span>` : '';
  const inner = skin === 'analog'
    // a chrome bat-handle toggle in a hex nut on a little plate, with an indicator lamp
    ? `<div class="sw-nut"></div><div class="sw-lever"><b></b></div><div class="sw-led"></div>`
    : `<div class="sw-fill" style="background:${st.fill || '#22c55e'}"></div><div class="sw-thumb" style="background:${st.thumb || '#f1f5f9'}"><i></i></div>`;
  const html = img + `<div class="sw ${vert ? 'vertical' : 'horizontal'}${skin === 'analog' ? ' sw-toggle' : ''}">
    ${e.label ? `<div class="sw-title" style="font-size:${fs}px;${textCss}">${esc(e.label)}</div>` : ''}
    <div class="sw-row">${lab('off', sw.offLabel ?? 'OFF')}
      <div class="sw-track" style="width:${tw}px;height:${th}px;--pad:${pad}px;--ts:${ts}px;--travel:${travel}px;--short:${short}px;${skin === 'analog' ? '' : `background:${st.track || '#2a3242'};`}--sw-on:${st.fill || '#22c55e'}">${inner}</div>
      ${lab('on', sw.onLabel ?? 'ON')}</div>
  </div>`;
  // only rebuild when the layout changes, so flipping sides can animate
  if (el._swHtml !== html || !face.querySelector('.sw')) { face.innerHTML = html; el._swHtml = html; el._swShown = null; }
  const box = face.querySelector('.sw');
  if (el._swShown !== on) {
    // first draw: no animation; afterwards each change plays the skin's animation
    const first = el._swShown == null;
    if (first) box.classList.add('no-anim');
    if (!first) box.classList.add('flipped'); // one-off effects (flashes, wobbles) only play on a real change, not on load
    box.classList.toggle('on', on);
    box.classList.toggle('off', !on);
    if (first) { box.offsetWidth; requestAnimationFrame(() => requestAnimationFrame(() => box.classList.remove('no-anim'))); }
    el._swShown = on;
  }
}

function switchDown(el, ev) {
  ev.preventDefault();
  const pid = ev.pointerId;
  el.classList.add('sw-press');
  const done = (e, go) => {
    if (e.pointerId !== pid) return;
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onCancel, true);
    el.classList.remove('sw-press');
    if (!go) return;
    // sliding a finger right off the switch before lifting cancels
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left - 24 || e.clientX > r.right + 24 || e.clientY < r.top - 24 || e.clientY > r.bottom + 24) return;
    toggleSwitch(el);
  };
  const onUp = (e) => done(e, true);
  const onCancel = (e) => done(e, false);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onCancel, true);
}

async function toggleSwitch(el) {
  const w = el._w, sw = w.switch || {};
  const next = !switchState(el);
  if (sw.confirm) {
    const side = next ? sw.onLabel || 'ON' : sw.offLabel || 'OFF';
    if (!(await confirmDialog(`Switch “${el._eff?.label || 'this switch'}” to ${side}?`, 'Switch'))) return;
  }
  if (sw.var) {
    el._swPending = { on: next, until: performance.now() + 3000 };
    setTimeout(() => el.isConnected && paint(el), 3050);
  } else {
    el._swLocal = next;
    try { localStorage.setItem('sw:' + w.id, next ? '1' : '0'); } catch {}
  }
  paint(el);
  const acts = ((next ? w.onActions : w.offActions) || []).map((a) => ({ ...a }));
  if (acts.length) chain(el, () => runActions(acts, true)); // "true": a hold is sent as a single press
}

// ---- optional step buttons on faders / dials
const STEP_GLYPHS = {
  arrows: ['keyboard_arrow_down', 'keyboard_arrow_up'],
  plusminus: ['remove', 'add'],
  rotate: ['rotate_left', 'rotate_right'],
  chevrons: ['chevron_left', 'chevron_right'],
};
/** Wrap the fader/dial in a layout with two step buttons on the chosen side. */
function addStepButtons(el, face, st) {
  const w = el._w, s = w.control?.steps;
  if (!s?.enabled) return;
  const main = face.querySelector('.fader, .dial');
  if (!main) return;
  const pos = s.position || 'bottom';
  const edge = pos === 'top' || pos === 'bottom';
  // ⟲ ⟳ and ‹ › read naturally side by side; ▲▼ and + − stack (up on top) — except on a left/right edge, where everything stacks
  const sideBySide = edge && (s.icons === 'rotate' || s.icons === 'chevrons');
  const stacked = !sideBySide;
  const style = stacked && s.icons === 'chevrons' ? 'arrows' : s.icons || 'arrows'; // ‹ › read wrong when stacked
  const [down, up] = STEP_GLYPHS[style] || STEP_GLYPHS.arrows;
  const thick = Math.round(clamp(Math.min(w.w, w.h) * (edge && stacked ? 0.22 : 0.3), edge && stacked ? 34 : 38, 70));
  const btn = (dir, glyph) => `<div class="ctl-step" data-dir="${dir}" style="background:${st.stepBg || 'rgba(255,255,255,.08)'};color:${st.fg || '#fff'}"><span class="material-icons" style="font-size:${Math.round(thick * 0.62)}px">${glyph}</span></div>`;
  // stacked: + on top, − below. side by side: − left, + right.
  const pair = stacked ? btn(1, up) + btn(-1, down) : btn(-1, down) + btn(1, up);
  const size = edge ? `height:${stacked ? thick * 2 + 6 : thick}px` : `width:${thick}px`;
  const wrap = document.createElement('div');
  wrap.className = 'ctl-wrap pos-' + pos;
  wrap.innerHTML = `<div class="ctl-steps ${stacked ? 'stacked' : 'row'}" style="${size}">${pair}</div><div class="ctl-main"></div>`;
  wrap.querySelector('.ctl-main').append(main);
  face.append(wrap);
}

/** One step: rotate the Companion button left/right, or nudge this control's own value. Holding repeats. */
function stepDown(el, ev, btnEl) {
  ev.preventDefault();
  ev.stopPropagation();
  const w = el._w, c = w.control, s = c.steps || {};
  const dir = Number(btnEl.dataset.dir) || 1;
  btnEl.classList.add('pressed');
  const once = () => {
    if ((s.mode || 'nudge') === 'rotate') {
      // never guess: without a chosen button (and the control isn't itself a rotate control) do nothing
      const loc = s.useOwnLoc ? s.loc : c.output === 'rotate' ? locOf(el, c.loc) : null;
      if (!loc) return toast('Choose a Companion button for the step buttons (Function tab)');
      chain(el, () => sendAction({ type: dir > 0 ? 'rotate-right' : 'rotate-left', loc }));
    } else {
      const amt = num(s.amount, num(c.step, 1) || 1);
      const min = num(c.min, 0), max = num(c.max, 100);
      el._value = parseFloat(clamp((Number.isFinite(el._value) ? el._value : min) + dir * amt, Math.min(min, max), Math.max(min, max)).toFixed(6));
      el._holdUntil = performance.now() + 900;
      paint(el);
      output(el, true);
    }
  };
  once();
  let rep = null;
  const delay = s.repeat === false ? null : setTimeout(() => (rep = setInterval(once, 140)), 450);
  const up = (e) => {
    if (e.pointerId !== undefined && e.pointerId !== ev.pointerId) return;
    clearTimeout(delay);
    clearInterval(rep);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', up, true);
    el.querySelectorAll('.ctl-step.pressed').forEach((b) => b.classList.remove('pressed'));
  };
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
}

/** Repaint widgets that mirror any of the changed Companion buttons (or all, if changed == null). */
export function repaintForButtons(container, changed) {
  for (const el of container.querySelectorAll('.w')) {
    if (!changed) { if ([...el._deps].some((d) => d.startsWith('btn:'))) paint(el); continue; }
    for (const k in changed) if (el._deps.has('btn:' + k)) { paint(el); break; }
  }
}

/** Repaint widgets that depend on any of the changed variables (or all, if changed == null). */
export function repaintForVars(container, changed) {
  for (const el of container.querySelectorAll('.w')) {
    if (!changed) { paint(el); continue; }
    for (const k in changed) if (el._deps.has(k)) { paint(el); break; }
  }
}

// --------------------------------------------------------------- operate interaction
function locOf(el, base) {
  return el._eff?.loc || base;
}

function chain(el, fn) {
  el._chain = (el._chain || Promise.resolve()).then(fn, fn);
  return el._chain;
}

function attachOperate(el) {
  // Tapping a video (with no tap actions of its own) cycles its picture overlay: off, thirds, histogram, both.
  el.addEventListener('click', () => {
    if (S.mode !== 'operate' || el._w.type !== 'ndi' || el._w.actions?.length) return;
    if (el.classList.contains('disabled') || el.classList.contains('hidden-by-rule')) return;
    cycleOverlay(el);
  });
  el.addEventListener('pointerdown', (ev) => {
    if (S.mode !== 'operate') return;
    const w = el._w;
    if (el.classList.contains('disabled') || el.classList.contains('hidden-by-rule')) return;
    if (w.type === 'button' || (w.type === 'ndi' && w.actions?.length)) buttonDown(el, ev);
    else if (w.type === 'joystick' || w.type === 'zoom') ptzDown(el, ev);
    else if ((w.type === 'fader' || w.type === 'dial') && ev.target.closest('.ctl-step')) stepDown(el, ev, ev.target.closest('.ctl-step'));
    else if (w.type === 'fader' || w.type === 'dial') controlDown(el, ev);
    else if (w.type === 'strip') {
      const b = ev.target.closest('.strip-btn');
      const step = ev.target.closest('.ctl-step');
      if (b) stripButtonDown(el, ev, b.dataset.k);
      else if (step) stepDown(el, ev, step);
      else if (ev.target.closest('.strip-fader')) controlDown(el, ev);
    } else if (w.type === 'switch') switchDown(el, ev);
    else if (w.type === 'checklist') checklistDown(el, ev);
    else if (w.type === 'track' || w.type === 'trackbtns') trackDown(el, ev);
    else if (w.type === 'web' && ev.target.closest('.web-reload')) { ev.preventDefault(); reloadWeb(el); }
    else if (w.type === 'web' && ev.target.closest('.web-open')) { ev.preventDefault(); const u = webUrl(w); if (u) window.open(u, '_blank', 'noopener'); }
  });
}

// ---- buttons
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The button's actions, with a rule's "other button" override applied to the first Companion action. */
function resolvedActions(el) {
  const acts = (el._w.actions || []).map((a) => ({ ...a }));
  const ov = el._eff?.loc;
  if (ov) {
    const first = acts.find(actionHasLoc);
    if (first) first.loc = ov;
  }
  return acts;
}

async function buttonDown(el, ev) {
  ev.preventDefault();
  const w = el._w;
  const acts = resolvedActions(el);
  const pid = ev.pointerId;
  try { el.setPointerCapture(pid); } catch {}
  if (el._skin === 'glass') {
    // Liquid Glass lights up from the fingertip
    const r = el.getBoundingClientRect();
    el.style.setProperty('--tx', (((ev.clientX - r.left) / Math.max(1, r.width)) * 100).toFixed(1) + '%');
    el.style.setProperty('--ty', (((ev.clientY - r.top) / Math.max(1, r.height)) * 100).toFixed(1) + '%');
  }
  el.classList.add('pressed');
  const t0 = performance.now();
  const hold = w.holdToRun?.enabled ? w.holdToRun : null;
  let released = false;
  let fired = false; // actions have started (immediately, or once a hold completes)
  let resolveUp;
  const upPromise = new Promise((r) => (resolveUp = r));
  let ptzMoves = [];
  let ptzKeep = 0;
  let anim = null;

  const release = (e) => {
    if (released || (e && e.pointerId !== undefined && e.pointerId !== pid)) return;
    released = true;
    document.removeEventListener('pointerup', release, true);
    document.removeEventListener('pointercancel', release, true);
    resolveUp();
    if (hold && !fired) {
      // let go too early: nothing runs
      anim?.cancel();
      el.classList.remove('pressed');
      return;
    }
    const wait = Math.max(0, 110 - (performance.now() - t0));
    setTimeout(() => el.classList.remove('pressed'), wait);
    // "hold" actions release when the finger lifts (even if a page change re-rendered the button)
    if (!w.confirm && !choicesOn(w)) for (const a of acts) if (a.type === 'hold') chain(el, () => sendAction({ type: 'up', loc: a.loc }));
    clearInterval(ptzKeep);
    for (const m of ptzMoves) m.stop();
  };
  // listen on the document so a release is never missed
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);

  const fire = async () => {
    fired = true;
    if (choicesOn(w)) {
      // Option pop-up: after the finger lifts, ask which option; that option's actions run
      await upPromise;
      const opts = w.choices.options;
      const nameOf = (i) => opts[i].label || `Option ${i + 1}`;
      // Safety still applies: "Are you sure?" comes up over the pop-up for the tapped option, before its pick animation
      const confirm = w.confirm ? (i) => confirmDialog(w.confirmText || `Run “${nameOf(i)}”?`, `Run ${nameOf(i)}`) : null;
      const i = await choiceDialog(w.choices.title || `${el._eff.label || 'Choose'}`, opts.map((o) => ({ label: o.label, color: o.color })), { confirm });
      if (i == null) return;
      chain(el, () => runActions((opts[i].actions || []).map((a) => ({ ...a })), true)); // "true": a hold is sent as a single press
      return;
    }
    if (w.confirm) {
      await upPromise; // confirmation happens after the finger lifts
      const ok = await confirmDialog(w.confirmText || `Run “${el._eff.label || 'this button'}”?`, 'Run');
      if (ok) chain(el, () => runActions(acts, true));
      return;
    }
    // PTZ moves start immediately and keep refreshing while held (the server stops the camera if refreshes stop)
    ptzMoves = acts.filter((a) => a.type === 'ptzMove' && a.source).map(ptzHoldStart);
    if (ptzMoves.length) ptzKeep = setInterval(() => ptzMoves.forEach((m) => m.keepalive()), 350);
    chain(el, () => runActions(acts, false));
  };

  if (hold) {
    anim = startHoldAnim(el, hold, () => { if (!released) fire(); });
    return;
  }
  fire();
}

/** Is the Option Pop-Up on (and has at least one option)? */
export const choicesOn = (w) => !!(w.choices?.enabled && w.choices.options?.length);

// ---- hold-to-run progress animations (ring, fill, bar, border)
export const HOLD_STYLES = [['ring', 'Ring', 'donut_large'], ['fill', 'Fill up', 'format_color_fill'], ['bar', 'Bar', 'linear_scale'], ['border', 'Border', 'crop_free']];

/** Plays the hold animation on a widget. Calls onDone when the hold completes; returns { cancel }. */
export function startHoldAnim(el, hold, onDone) {
  const w = el._w;
  const ms = clamp(num(hold.ms, 1000), 150, 10000);
  const style = hold.style || 'ring';
  const color = hold.color || '#ffffff';
  const countdown = hold.countdown !== false;
  const body = el.querySelector('.w-body');
  if (!body) return { cancel() {} };
  body.querySelectorAll('.hold-ov').forEach((n) => n.remove());
  const ov = document.createElement('div');
  ov.className = 'hold-ov hs-' + style;
  const W = w.w, H = w.h;
  const st = w.style || {};
  const r = st.shape === 'circle' || st.shape === 'pill' ? Math.min(W, H) / 2 : st.shape === 'rect' ? 0 : num(st.radius, 12);
  const ringSize = Math.round(Math.min(W, H) * 0.62);
  if (style === 'fill') ov.innerHTML = `<div class="hold-fill" style="background:${color}"></div>`;
  if (style === 'bar') ov.innerHTML = `<div class="hold-bar"><div style="background:${color}"></div></div>`;
  if (style === 'ring') ov.innerHTML = `<svg class="hold-ring" viewBox="0 0 100 100" style="width:${ringSize}px;height:${ringSize}px"><circle cx="50" cy="50" r="42" class="hold-track"/><circle cx="50" cy="50" r="42" class="hold-prog" pathLength="100" stroke="${color}" transform="rotate(-90 50 50)"/></svg>`;
  if (style === 'border') ov.innerHTML = `<svg class="hold-border" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="${Math.max(0, r - 3)}" pathLength="100" class="hold-prog" stroke="${color}"/></svg>`;
  const count = countdown ? `<div class="hold-count" style="font-size:${Math.round(clamp(Math.min(W, H) * (style === 'ring' ? 0.16 : 0.13), 11, 40))}px">${(ms / 1000).toFixed(1)}s</div>` : '';
  ov.insertAdjacentHTML('beforeend', count);
  body.append(ov);
  el.classList.add('holding'); // dims the label so the countdown is readable
  const fillEl = ov.querySelector('.hold-fill');
  const barEl = ov.querySelector('.hold-bar > div');
  const progEl = ov.querySelector('.hold-prog');
  const countEl = ov.querySelector('.hold-count');
  const set = (p) => {
    if (fillEl) fillEl.style.height = p * 100 + '%';
    if (barEl) barEl.style.width = p * 100 + '%';
    if (progEl) progEl.style.strokeDashoffset = String(100 - p * 100);
    if (countEl) countEl.textContent = Math.max(0, (ms * (1 - p)) / 1000).toFixed(1) + 's';
  };
  set(0);
  const start = performance.now();
  let raf = 0, done = false, cancelled = false;
  const tick = () => {
    if (cancelled) return;
    const p = Math.min(1, (performance.now() - start) / ms);
    set(p);
    if (p >= 1) {
      done = true;
      el.classList.remove('holding');
      ov.classList.add('done');
      if (countEl) countEl.textContent = '✓';
      onDone();
      setTimeout(() => ov.remove(), 450);
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    cancel() {
      if (done || cancelled) return;
      cancelled = true;
      el.classList.remove('holding');
      cancelAnimationFrame(raf);
      ov.classList.add('cancel');
      requestAnimationFrame(() => set(0));
      setTimeout(() => ov.remove(), 260);
    },
  };
}

/** Edit-mode preview of a button's hold animation. */
export function previewHold(id) {
  const el = document.querySelector(`#canvas .w[data-id="${id}"]`);
  if (el && el._w.holdToRun) startHoldAnim(el, { ...el._w.holdToRun }, () => {});
}

async function runActions(acts, fromConfirm) {
  for (const a of acts) {
    try { await runOne(a, fromConfirm); } catch (e) { console.warn(e); }
  }
}

async function runOne(a, fromConfirm) {
  const loc = a.loc;
  switch (a.type) {
    case 'press': return sendAction({ type: 'press', loc });
    case 'hold': return sendAction({ type: fromConfirm ? 'press' : 'down', loc });
    case 'rotate-left':
    case 'rotate-right':
      return sendAction({ type: a.type, loc });
    case 'step': return sendAction({ type: 'step', loc, step: a.step || 1 });
    case 'setVar': {
      const name = (a.varName || '').replace(/^custom:/, '');
      const value = resolveTemplate(a.value ?? '');
      setLocalValue('custom:' + name, value);
      bus.emit('vars', { ['custom:' + name]: value });
      return sendAction({ actions: [{ type: 'setVar', name, value }, ...(a.thenPress ? [{ type: 'press', loc }] : [])] });
    }
    case 'toggleVar': {
      const name = (a.varName || '').replace(/^custom:/, '');
      const A = resolveTemplate(a.value ?? '1'), B = resolveTemplate(a.value2 ?? '0');
      const cur = varValue('custom:' + name);
      const next = String(cur) === String(A) ? B : A;
      setLocalValue('custom:' + name, next);
      bus.emit('vars', { ['custom:' + name]: next });
      return sendAction({ actions: [{ type: 'setVar', name, value: next }, ...(a.thenPress ? [{ type: 'press', loc }] : [])] });
    }
    case 'page':
      if (a.targetPage) setPage(a.targetPage);
      else toast('No page chosen for this button yet: pick one in Edit mode (Function tab → Go to dashboard page)');
      return;
    case 'lock':
      return runLockAction(a);
    case 'delay':
      return sleep(Math.min(60000, Math.max(0, parseInt(a.ms, 10) || 0)));
    case 'ptzRecall':
    case 'ptzStore':
    case 'ptzAutoFocus':
      return ptzOneShot(a);
    case 'ptzMove':
      return; // handled while the button is held
  }
}

// ---- faders & dials
function controlDown(el, ev) {
  ev.preventDefault();
  const w = el._w, c = w.control;
  if (el._dragging) return; // one finger per control
  try { el.setPointerCapture(ev.pointerId); } catch {}
  el._dragging = true;
  el.classList.add('dragging');
  const min = num(c.min, 0), max = num(c.max, 100);
  const startValue = el._value;
  const startPos = posFromValue(c, startValue); // drags work in knob-position space so tapers feel right
  const sx = ev.clientX, sy = ev.clientY;
  const t0 = performance.now();
  let moved = false;
  let encAcc = 0;
  const vert = orientationOf(w) === 'vertical';
  const encoder = w.type === 'dial' && c.output === 'rotate';
  let lastSentValue = el._value;

  const setValue = (v) => {
    const stepv = num(c.step, 0);
    if (stepv > 0) v = Math.round((v - min) / stepv) * stepv + min;
    v = clamp(v, Math.min(min, max), Math.max(min, max));
    v = parseFloat(v.toFixed(6));
    if (v === el._value) return;
    el._value = v;
    paint(el);
    output(el, false);
  };

  const faderLike = w.type === 'fader' || w.type === 'strip';
  if (faderLike && c.touchMode === 'jump' && el._track) {
    setValue(valueFromPointer(el, ev, vert, c));
  }

  const onMove = (e) => {
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    if (faderLike) {
      if (c.touchMode === 'jump') return setValue(valueFromPointer(el, e, vert, c));
      const r = el._track.getBoundingClientRect();
      const len = vert ? r.height : r.width;
      const delta = vert ? -dy : dx;
      setValue(valueFromPos(c, startPos + delta / Math.max(len, 1)));
    } else if (encoder) {
      const px = num(c.pxPerTick, 14);
      const total = dx - dy;
      const ticks = Math.trunc(total / px) - encAcc;
      if (ticks) {
        encAcc += ticks;
        el._encTicks = (el._encTicks || 0) + ticks;
        el._encAngle = (el._encAngle || 0) + ticks * 15;
        el._pendingTicks = (el._pendingTicks || 0) + ticks;
        paint(el);
        output(el, false);
      }
    } else {
      const range = num(c.dragRange, 220);
      setValue(valueFromPos(c, startPos + (dx - dy) / range));
    }
  };
  const onUp = () => {
    el.removeEventListener('pointermove', onMove);
    el._dragging = false;
    el.classList.remove('dragging');
    el._holdUntil = performance.now() + 900;
    // tap on a dial => press
    if (w.type === 'dial' && c.tapPress && !moved && performance.now() - t0 < 400) {
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 150);
      chain(el, () => sendAction({ type: 'press', loc: c.tapLoc }));
    }
    if (encoder) {
      setTimeout(() => { el._encTicks = 0; paint(el); }, 700);
    }
    if (c.springBack && faderLike) {
      el._value = num(c.springTo, min);
      paint(el);
    }
    output(el, true);
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp, { once: true });
  el.addEventListener('pointercancel', onUp, { once: true });
  void lastSentValue;
}

function valueFromPointer(el, e, vert, c) {
  const r = el._track.getBoundingClientRect();
  const p = vert ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
  return valueFromPos(c, p);
}

/** Send the control's current value to Companion (throttled). */
function output(el, final) {
  const w = el._w, c = w.control;
  if (c.output === 'none' && c.pressAfter === 'none') return;
  const now = performance.now();
  clearTimeout(el._outTimer);
  const minGap = 70;
  if (!final && now - (el._lastOut || 0) < minGap) {
    el._outTimer = setTimeout(() => output(el, false), minGap - (now - (el._lastOut || 0)));
    if (!final) return;
  }
  el._lastOut = now;
  const loc = locOf(el, c.loc);
  const actions = [];
  if (c.output === 'setVar' && c.varName) {
    if (!(c.sendOnRelease && !final)) {
      const name = c.varName.replace(/^custom:/, '');
      const value = el._value.toFixed(clamp(num(c.decimals, 0), 0, 6));
      if (value !== el._lastSentStr || final) {
        el._lastSentStr = value;
        setLocalValue('custom:' + name, value);
        actions.push({ type: 'setVar', name, value });
      }
    }
  } else if (c.output === 'rotate') {
    let ticks = 0;
    if (w.type === 'dial') {
      ticks = el._pendingTicks || 0;
      el._pendingTicks = 0;
    } else {
      const stepSize = Math.max(1e-9, num(c.rotateStep, 1));
      if (el._rotBase == null) el._rotBase = el._value;
      ticks = Math.trunc((el._value - el._rotBase) / stepSize);
      el._rotBase += ticks * stepSize;
      if (final) el._rotBase = null;
    }
    if (ticks) actions.push({ type: ticks > 0 ? 'rotate-right' : 'rotate-left', loc, times: Math.abs(ticks) });
  }
  if (c.pressAfter === 'change' && actions.length) actions.push({ type: 'press', loc: c.pressLoc || loc });
  if (c.pressAfter === 'release' && final) actions.push({ type: 'press', loc: c.pressLoc || loc });
  if (actions.length) chain(el, () => sendAction({ actions }));
}

// =============================================================== booth helper widgets
function flashPress(b) {
  b.classList.add('pressed');
  setTimeout(() => b.classList.remove('pressed'), 140);
}

// ---------------------------------------------------------------- channel strip
/** Is a mute / solo button on? From a variable, or from whether its Companion button is lit. */
function stripBtnOn(b) {
  if (!b) return null;
  if (b.stateFrom === 'var' && b.var) {
    const v = varValue(b.var);
    if (v == null) return null;
    const on = String(b.onValue ?? '').trim();
    return on === '' ? testRule({ var: b.var, op: 'truthy' }) : String(v).trim().toLowerCase() === on.toLowerCase();
  }
  if (b.stateFrom === 'button') {
    const l = feedbackBtnLoc(b);
    return l ? feedbackOn(b, S.buttons[locKey(l)]) : null;
  }
  return null;
}

const SHAPE_RADIUS = (shape, radius) => (shape === 'rect' ? '0' : shape === 'pill' ? '999px' : num(radius, 8) + 'px');

function paintStrip(el, face, e, st, img) {
  const w = el._w, sp = w.strip || {};
  const fs = num(st.fontSize, 14);
  const stripCol = sp.color || '#3b82f6';

  // ---- name box
  const nb = sp.name || {};
  const bar = nb.bar || 'top';
  const barSize = num(nb.barSize, 4);
  const nameCss = [
    `font-size:${num(nb.fontSize, fs)}px`,
    `border-radius:${SHAPE_RADIUS(nb.shape || 'rounded', nb.radius)}`,
    `text-align:${nb.align || 'center'}`,
    `justify-content:${{ left: 'flex-start', center: 'center', right: 'flex-end' }[nb.align || 'center']}`,
    `background:${bar === 'full' ? stripCol : nb.bg || 'rgba(255,255,255,.06)'}`,
    nb.textColor ? `color:${nb.textColor}` : '',
    num(nb.height, 0) > 0 ? `height:${num(nb.height, 0)}px` : '',
    bar === 'top' ? `border-top:${barSize}px solid ${stripCol}` : '',
    bar === 'bottom' ? `border-bottom:${barSize}px solid ${stripCol}` : '',
    bar === 'left' ? `border-left:${barSize}px solid ${stripCol}` : '',
    nb.border ? `outline:${num(nb.borderWidth, 1)}px solid ${nb.border};outline-offset:-${num(nb.borderWidth, 1)}px` : '',
  ].filter(Boolean).join(';');
  const nameImg = nb.image ? `<img class="strip-name-img" src="${nb.image}" style="object-fit:${nb.imageFit || 'cover'};opacity:${nb.imageOpacity ?? 1}">` : '';
  // the Text section's font options (bold / italic / ALL CAPS / spacing / outline / shadow) style the channel name
  const textCss = [
    `font-weight:${st.bold === false ? 400 : 700}`,
    st.italic ? 'font-style:italic' : '',
    st.uppercase ? 'text-transform:uppercase' : '',
    num(st.letterSpacing, 0) ? `letter-spacing:${num(st.letterSpacing, 0)}px` : '',
    num(st.textOutline, 0) > 0 ? `-webkit-text-stroke:${num(st.textOutline, 0)}px ${st.textOutlineColor || '#000000'};paint-order:stroke fill` : '',
    (st.textShadow || (nb.textShadow !== false && nb.image)) ? 'text-shadow:0 1px 4px #000, 0 0 2px #000' : '',
  ].filter(Boolean).join(';');
  const nameText = nb.showText === false ? '' : `<span class="strip-name-text${nb.wrap ? ' wrap' : ''}" style="${textCss}">${esc(e.label || '')}</span>`;
  const nameBox = nb.hidden ? '' : `<div class="strip-name" style="${nameCss}">${nameImg}${nameText}</div>`;

  // ---- mute / solo
  const btn = (k, def) => {
    const b = sp[k];
    if (!b?.enabled) return '';
    const on = stripBtnOn(b);
    const col = b.color || def;
    const css = [
      `--on:${col}`,
      `font-size:${num(b.fontSize, Math.round(fs * 0.9))}px`,
      `border-radius:${SHAPE_RADIUS(b.shape || 'rounded', b.radius)}`,
      num(b.height, 0) > 0 ? `height:${num(b.height, 0)}px;padding-top:0;padding-bottom:0` : '',
      b.offBg ? `--off:${b.offBg}` : '',
      b.offText ? `--offText:${b.offText}` : '',
      b.onText ? `--onText:${b.onText}` : '',
    ].filter(Boolean).join(';');
    const icon = b.icon ? `<span class="material-icons">${esc(b.icon)}</span>` : '';
    return `<div class="strip-btn${on ? ' on' : ''}" data-k="${k}" style="${css}">${icon}${b.showText === false ? '' : `<span>${esc(b.label || k.toUpperCase())}</span>`}</div>`;
  };
  const bl = sp.buttons || {};
  const muteDef = sp.mute?.meaning === 'on' ? '#16a34a' : '#dc2626';
  const order = bl.soloFirst === false ? btn('mute', muteDef) + btn('solo', '#eab308') : btn('solo', '#eab308') + btn('mute', muteDef);
  const btns = order ? `<div class="strip-btns ${bl.layout === 'row' ? 'row' : 'stack'}">${order}</div>` : '';

  // ---- meter
  const m = sp.meter || {};
  let meter = '';
  if (m.enabled !== false) {
    const v = parseFloat(varValue(m.var));
    const min = num(m.min, -99), max = num(m.max, 100);
    const pct = Number.isFinite(v) && max !== min ? clamp((v - min) / (max - min), 0, 1) : 0;
    const color = Number.isFinite(v) && v >= num(m.peakAt, Infinity) ? st.peak || '#ef4444' : Number.isFinite(v) && v >= num(m.warnAt, Infinity) ? st.warn || '#f59e0b' : st.meterFill || '#22c55e';
    meter = `<div class="strip-meter" style="background:${st.track || '#2a3242'}"><div style="height:${pct * 100}%;background:${color}"></div></div>`;
  }
  // the fader dims while the channel is silent: ON button dark, or MUTE button lit
  const lit = sp.mute?.enabled ? stripBtnOn(sp.mute) : null;
  const muted = lit != null && (sp.mute.meaning === 'on' ? !lit : lit);
  const top = (nb.position || 'top') === 'top' ? nameBox : '';
  const bottom = nb.position === 'bottom' ? nameBox : '';
  face.innerHTML = img + `<div class="strip${muted ? ' is-muted' : ''}">
    ${top}${bl.position === 'bottom' ? '' : btns}
    <div class="strip-main">${meter}<div class="strip-fader"></div></div>
    ${bl.position === 'bottom' ? btns : ''}${bottom}
  </div>`;
  const slot = face.querySelector('.strip-fader');
  paintFader(el, slot, { ...e, label: '' }, st, '');
  addStepButtons(el, slot, st);
}

function stripButtonDown(el, ev, k) {
  ev.preventDefault();
  ev.stopPropagation();
  const b = el._w.strip?.[k];
  if (!b) return;
  const node = ev.target.closest('.strip-btn');
  flashPress(node);
  if (b.action === 'toggleVar' && b.varName) {
    const name = b.varName.replace(/^custom:/, '');
    const on = String(b.onValue ?? '1'), off = String(b.offValue ?? '0');
    const next = String(varValue('custom:' + name)) === on ? off : on;
    setLocalValue('custom:' + name, next);
    bus.emit('vars', { ['custom:' + name]: next });
    chain(el, () => sendAction({ actions: [{ type: 'setVar', name, value: next }] }));
    return;
  }
  if (!b.loc) return toast('Choose a Companion button for ' + (b.label || k));
  chain(el, () => sendAction({ type: 'press', loc: b.loc }));
}

// ---------------------------------------------------------------- status board
/** 'ok' | 'bad' | 'unknown' and a short value for one status item. */
export function statusOf(it) {
  switch (it.kind) {
    case 'companion':
      return { state: S.status?.ok ? 'ok' : 'bad', text: S.status?.ok ? '' : 'offline' };
    case 'connection': {
      if (!it.var) return { state: 'unknown', text: '' };
      const v = String(varValue(it.var) ?? '').toLowerCase();
      if (!v) return { state: 'unknown', text: S.status?.ok ? 'not found' : '' };
      if (v === 'good' || v === 'ok') return { state: 'ok', text: '' };
      if (v === 'disabled') return { state: 'unknown', text: 'disabled' };
      if (v.startsWith('warn')) return { state: 'warnOnly', text: 'warning' };
      return { state: 'bad', text: v };
    }
    case 'var': {
      if (!it.var) return { state: 'unknown', text: '' };
      const v = varValue(it.var);
      if (v == null) return { state: 'unknown', text: 'no value' };
      return { state: testRule({ var: it.var, op: it.op || 'truthy', value: it.value ?? '' }) ? 'ok' : 'bad', text: it.showValue === false ? '' : String(v) };
    }
    case 'ping': {
      const host = String(it.host || '').trim();
      const port = parseInt(it.port, 10);
      if (!host) return { state: 'unknown', text: '' };
      const r = S.pings[port > 0 ? `${host}:${port}` : host];
      if (!r) return { state: 'unknown', text: 'checking…' };
      return { state: r.ok ? 'ok' : 'bad', text: r.ok ? (r.ms != null ? `${r.ms} ms` : '') : 'no reply' };
    }
    case 'button': {
      if (!it.loc) return { state: 'unknown', text: '' };
      const st = S.buttons[locKey(it.loc)];
      if (!st) return { state: 'unknown', text: '' };
      const lit = feedbackOn(it, st);
      return { state: (it.invert ? !lit : lit) ? 'ok' : 'bad', text: it.showValue ? st.text || '' : '' };
    }
  }
  return { state: 'unknown', text: '' };
}

function paintStatus(el, face, e, st, img) {
  const w = el._w, c = w.status || {};
  const items = c.items || [];
  const fs = num(st.fontSize, 15);
  const col = { ok: st.ok || '#22c55e', warn: st.warn || '#f59e0b', bad: st.peak || '#ef4444', unknown: '#64748b' };
  let bad = 0, warn = 0;
  const rows = items.map((it) => {
    const r = statusOf(it);
    let state = r.state;
    if (state === 'warnOnly') { state = 'warn'; warn++; } else if (state === 'bad' && it.severity === 'warn') { state = 'warn'; warn++; } else if (state === 'bad') bad++;
    return `<div class="st-item st-${state}" style="--c:${col[state]}"><span class="st-dot"></span><span class="st-name">${esc(it.name || '')}</span>${r.text ? `<span class="st-val">${esc(r.text)}</span>` : ''}</div>`;
  }).join('');
  const sum = c.showSummary === false || !items.length ? ''
    : bad ? `<span class="st-sum" style="color:${col.bad}">${bad} problem${bad > 1 ? 's' : ''}</span>`
      : warn ? `<span class="st-sum" style="color:${col.warn}">${warn} warning${warn > 1 ? 's' : ''}</span>`
        : `<span class="st-sum" style="color:${col.ok}">All good</span>`;
  // tile size: width / height in px (0 = automatic), optional fixed number of columns
  const tw = num(c.tileW, 0), th = num(c.tileH, 0), cols = Math.round(num(c.columns, 0));
  const stretch = c.stretch !== false;
  const minW = tw > 0 ? tw : Math.max(120, fs * 11);
  const gridCols = cols > 0 ? `repeat(${cols}, ${tw > 0 && !stretch ? tw + 'px' : 'minmax(0, 1fr)'})`
    : tw > 0 && !stretch ? `repeat(auto-fill, ${tw}px)` : `repeat(auto-fill, minmax(${minW}px, 1fr))`;
  const gap = num(c.gap, 8);
  const itemsCss = c.layout === 'list'
    ? `gap:${gap}px;${th > 0 ? `--tileH:${th}px;` : ''}${tw > 0 && !stretch ? `--tileW:${tw}px;` : ''}`
    : `grid-template-columns:${gridCols};gap:${gap}px;${th > 0 ? `grid-auto-rows:${th}px;--tileH:${th}px;` : ''}`;
  face.innerHTML = img + `<div class="status" style="font-size:${fs}px">
    ${e.label || sum ? `<div class="status-head"><span>${esc(e.label || '')}</span>${sum}</div>` : ''}
    <div class="status-items ${c.layout === 'list' ? 'list' : 'grid'}${th > 0 ? ' fixed-h' : ''}" style="${itemsCss}">${rows || '<div class="st-empty">Add items in the Function tab</div>'}</div>
  </div>`;
}

// ---------------------------------------------------------------- checklist / notes
function paintChecklist(el, face, e, st, img) {
  const w = el._w, c = w.list || {};
  const fs = num(st.fontSize, 16);
  const s = S.shared[w.id] || {};
  if (c.mode === 'notes') {
    const ta = face.querySelector('textarea.notes');
    if (ta && document.activeElement === ta) return; // don't disturb someone typing
    face.innerHTML = img + `<div class="checklist notes-mode" style="font-size:${fs}px">
      ${e.label ? `<div class="cl-head"><span>${esc(e.label)}</span></div>` : ''}
      <textarea class="notes" placeholder="${S.mode === 'operate' ? 'Type notes for the team…' : 'Notes are typed in Operate mode'}" ${S.mode === 'operate' ? '' : 'readonly'} style="font-size:${fs}px;color:inherit"></textarea>
    </div>`;
    const area = face.querySelector('textarea');
    area.value = s.text ?? c.text ?? '';
    area.addEventListener('input', () => {
      clearTimeout(el._noteTimer);
      el._noteTimer = setTimeout(() => liveOp(w.id, { op: 'text', text: area.value }), 500);
    });
    area.addEventListener('blur', () => { clearTimeout(el._noteTimer); if (area.value !== (S.shared[w.id]?.text ?? '')) liveOp(w.id, { op: 'text', text: area.value }); });
    return;
  }
  const items = c.items || [];
  const checked = s.checked || {};
  const done = items.filter((i) => checked[i.id]).length;
  const scroll = face.querySelector('.cl-items')?.scrollTop || 0;
  const accent = st.fill || '#22c55e';
  face.innerHTML = img + `<div class="checklist" style="font-size:${fs}px;--accent:${accent}">
    <div class="cl-head"><span>${esc(e.label || '')}</span><span class="cl-count">${done}/${items.length}</span><span class="cl-reset" title="Untick everything"><span class="material-icons">restart_alt</span></span></div>
    ${c.showProgress !== false ? `<div class="cl-bar"><div style="width:${items.length ? (done / items.length) * 100 : 0}%"></div></div>` : ''}
    <div class="cl-items">${items.map((i) => `<div class="cl-item${checked[i.id] ? ' done' : ''}" data-item="${esc(i.id)}"><span class="cl-box"><span class="material-icons">check</span></span><span class="cl-text">${esc(i.text || '')}</span></div>`).join('') || '<div class="st-empty">Add items in the Function tab</div>'}</div>
    ${done === items.length && items.length ? '<div class="cl-done">All done ✓</div>' : ''}
  </div>`;
  face.querySelector('.cl-items').scrollTop = scroll;
}

function checklistDown(el, ev) {
  const w = el._w;
  if (w.list?.mode === 'notes') return; // the textarea handles itself
  const reset = ev.target.closest('.cl-reset');
  if (reset) {
    ev.preventDefault();
    confirmDialog('Untick every item on this checklist?', 'Untick all').then((ok) => ok && liveOp(w.id, { op: 'reset' }));
    return;
  }
  const row = ev.target.closest('.cl-item');
  if (!row) return;
  // a tap (not a scroll) toggles the item
  const sx = ev.clientX, sy = ev.clientY;
  const up = (e) => {
    row.removeEventListener('pointerup', up);
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > 10) return;
    const id = row.dataset.item;
    const s = S.shared[w.id] ||= { checked: {} };
    s.checked = { ...(s.checked || {}) };
    if (s.checked[id]) delete s.checked[id]; else s.checked[id] = true;
    paint(el); // instant feedback; the server confirms to every screen
    liveOp(w.id, { op: 'toggle', item: id, value: !!s.checked[id] });
  };
  row.addEventListener('pointerup', up);
}

// ---------------------------------------------------------------- webpage
function webUrl(w) {
  const u = resolveTemplate(String(w.web?.url || '').trim());
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : 'http://' + u;
}
function paintWeb(el, face, e, st) {
  const w = el._w, c = w.web || {};
  const url = webUrl(w);
  const zoom = clamp(num(c.zoom, 1), 0.25, 3);
  const frameCss = `width:${100 / zoom}%;height:${100 / zoom}%;transform:scale(${zoom});pointer-events:${c.interactive === false ? 'none' : 'auto'}`;
  const old = face.querySelector('iframe');
  if (old && old.dataset.src === url) {
    old.style.cssText = frameCss; // same page: don't reload it
  } else if (url) {
    // No referrerpolicy="no-referrer" and no lazy loading: pages with a "verify you're human" check
    // (Cloudflare, reCAPTCHA) and YouTube embeds refuse or loop when the page doesn't say where it's
    // shown, and a lazy frame on a page that isn't showing yet may never load.
    face.innerHTML = `<iframe data-src="${esc(url)}" src="${esc(url)}" style="${frameCss}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture; clipboard-read; clipboard-write; storage-access" allowfullscreen></iframe>`;
  } else {
    face.innerHTML = `<div class="web-empty"><span class="material-icons">language</span><div>Set the web address in the Function tab</div></div>`;
  }
  face.querySelector('.web-reload')?.remove();
  face.querySelector('.web-open')?.remove();
  if (url && c.showReload !== false) face.insertAdjacentHTML('beforeend', '<div class="web-reload" title="Reload"><span class="material-icons">refresh</span></div>');
  // Some sites refuse to be shown inside another page, or keep asking "are you human?" there
  // (the browser hides their cookies from embedded pages). This opens the page in its own tab.
  if (url && c.showOpen) face.insertAdjacentHTML('beforeend', `<div class="web-open${c.showReload !== false ? ' web-open-2' : ''}" title="Open in its own tab"><span class="material-icons">open_in_new</span></div>`);
}
function reloadWeb(el) {
  const f = el.querySelector('iframe');
  if (f) f.src = f.dataset.src;
}
// automatic refresh
setInterval(() => {
  const now = Date.now();
  for (const el of document.querySelectorAll('#canvas .w-web')) {
    const every = num(el._w.web?.refresh, 0) * 1000;
    if (!every) continue;
    if (!el._lastReload) el._lastReload = now;
    else if (now - el._lastReload >= every) { el._lastReload = now; reloadWeb(el); }
  }
}, 1000);
