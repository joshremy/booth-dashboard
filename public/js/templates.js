// Starter layouts offered when adding a page. Designed on a 1180×820 canvas and scaled to the real one.
import { uid, clone } from './state.js';
import { DEFAULTS } from './widgets.js';
import { presetFor } from './skins.js';

const BTN = { shape: 'rounded', radius: 14, bg: '#2b3445', bg2: '#1b212c', gradient: true, fg: '#ffffff', fontSize: 18, bold: true, align: 'center', valign: 'middle', border: '#ffffff', borderWidth: 0, shadow: true, iconSize: 30, font: 'system' };
const COLORS = { red: ['#b91c1c', '#7f1d1d'], green: ['#15803d', '#14532d'], blue: ['#1d4ed8', '#1e3a8a'], amber: ['#b45309', '#78350f'], purple: ['#6d28d9', '#4c1d95'], slate: ['#334155', '#1e293b'], teal: ['#0f766e', '#134e4a'] };

function button(x, y, w, h, label, o = {}) {
  const [bg, bg2] = COLORS[o.color] || [BTN.bg, BTN.bg2];
  return {
    type: 'button', x, y, w, h, label, icon: o.icon || '', confirm: o.confirm || undefined,
    style: { ...BTN, bg, bg2, ...(o.style || {}) },
    actions: o.actions || [], rules: o.rules || [], companion: { mode: 'off', sameAsAction: true },
    link: o.link, grid: o.grid,
  };
}
function panel(x, y, w, h, label) {
  return { type: 'panel', x, y, w, h, label, style: { ...clone(DEFAULTS.panel.style) }, rules: [] };
}
function text(x, y, w, h, label, size = 28, o = {}) {
  return { type: 'label', x, y, w, h, label, style: { ...clone(DEFAULTS.label.style), fontSize: size, align: o.align || 'left', font: o.font || 'system' }, rules: [] };
}
function fader(x, y, w, h, label, control = {}, style = {}) {
  const d = clone(DEFAULTS.fader);
  return { type: 'fader', x, y, w, h, label, style: { ...d.style, ...style }, control: { ...d.control, ...control }, rules: [] };
}
function ndi(x, y, w, h, label, source) {
  const d = clone(DEFAULTS.ndi);
  return { type: 'ndi', x, y, w, h, label, style: d.style, ndi: { ...d.ndi, source: source || '' }, actions: [], companion: d.companion, rules: [] };
}

// ---------------------------------------------------------------- Home screen
// A big glass power button (hold → On / Off → "Are you sure?"), an event picker, six page buttons and a
// clock, over a slow dark Liquid Color page background. Laid out on the real canvas, clear of the iPad's
// status bar (top) and the ☰ / home buttons (top right). The page buttons are generic ("Page 1"…): each
// has a "Go to dashboard page" action with no page chosen yet, and the Companion actions are left empty,
// for you to fill in.
function glassButton(x, y, w, h, label, o = {}) {
  return {
    type: 'button', x, y, w, h, label, icon: o.icon || '', skin: 'glass',
    style: { ...presetFor('glass', 'button').style, bold: true, align: 'center', valign: 'middle', iconPos: 'above', ...(o.style || {}) },
    actions: o.actions || [], rules: [], companion: { mode: 'off', sameAsAction: true, fit: 'cover' },
    ...(o.extra || {}),
  };
}
function glassText(x, y, w, h, label, size, o = {}) {
  const t = text(x, y, w, h, label, size, { align: o.align || 'left', font: o.font || 'rounded' });
  Object.assign(t.style, { bgNone: true, borderWidth: 0, fg: o.fg || '#ffffff', bold: o.bold !== false, valign: 'middle', shadow: true }); // a soft shadow keeps text clear over the moving background
  t.skin = 'glass';
  return t;
}
function buildHome(ctx) {
  const W = ctx.W, H = ctx.H;
  const T = Math.round(Math.max(64, H * 0.085)); // below the status bar
  const L = Math.round(W * 0.045), R = Math.round(Math.max(76, W * 0.07)); // R: room for ☰ / home
  const B = Math.round(H * 0.055);
  const out = [];
  // (the background is the page's own: a slow, dark Liquid Color — see the template's page settings)
  // header: title, a line under it, and the time (Companion's clock)
  out.push(glassText(L, T, Math.round(W * 0.5), 44, 'Auditorium Booth Dashboard', 36));
  out.push(glassText(L, T + 44, Math.round(W * 0.55), 26, 'Power up the system, then choose your event', 16, { bold: false }));
  out.push(glassText(W - R - 270, T + 4, 260, 44, '$(internal:time_hms)', 30, { align: 'right' }));
  const CT = T + 92, CB = H - B; // content area
  const option = (label, color) => ({ id: uid('o'), label, color, actions: [] });
  const power = (x, y, S) => glassButton(x, y, S, S, 'System Power', {
    icon: 'mi:power_settings_new',
    style: { shape: 'circle', iconSize: Math.round(S * 0.42), fontSize: Math.max(18, Math.round(S * 0.068)) },
    extra: {
      holdToRun: { enabled: true, ms: 1000, style: 'border' },
      confirm: true, confirmText: 'Are you sure?',
      choices: { enabled: true, title: 'What would you like to do?', options: [option('Power On', '#004d05'), option('Power Off', '#850000')] },
    },
  });
  const event = (x, y, w, h) => glassButton(x, y, w, h, 'Choose Event', {
    icon: 'mi:event_available',
    // icon and text nudged in from the left edge (5% of the button's width)
    style: { iconPos: 'left', align: 'left', iconSize: Math.round(h * 0.4), fontSize: Math.max(18, Math.round(h * 0.2)), iconX: 5, labelX: 5 },
    extra: { choices: { enabled: true, title: 'Which event are you doing tech for?', options: [option('Event 1', '#1d4ed8'), option('Event 2', '#7c3aed'), option('Event 3', '#0f766e'), option('Event 4', '#b45309')] } },
  });
  // six generic page buttons: rename them and pick each one's page (Function tab → Go to dashboard page)
  const pages = [1, 2, 3, 4, 5, 6].map((n) => ({ label: 'Page ' + n }));
  const tile = (x, y, s, p) => glassButton(x, y, s, s, p.label, {
    icon: 'mi:find_in_page',
    style: { iconSize: Math.round(s * 0.36), fontSize: Math.max(14, Math.round(s * 0.12)) },
    actions: [{ type: 'page', targetPage: '' }], // no page chosen yet
  });
  const caption = (x, y, w) => glassText(x, y, w, 28, 'Hold, then choose On or Off', 15, { align: 'center', bold: false });

  if (W >= H * 1.15) {
    // landscape: power on the left, event + pages on the right
    const colL = Math.round((W - L - R) * 0.46), gap = Math.round(W * 0.04);
    const rx = L + colL + gap, rw = W - R - rx;
    const S = Math.round(Math.min(colL * 0.92, CB - CT - 44));
    const py = Math.round(CT + (CB - CT - 44 - S) / 2);
    out.push(power(Math.round(L + (colL - S) / 2), py, S), caption(L, py + S + 10, colL));
    const g = 16, cols = 3, rows = Math.ceil(pages.length / cols);
    const eh = Math.round(Math.min(130, (CB - CT) * 0.2));
    let ts = Math.floor((rw - g * (cols - 1)) / cols);
    const blockH = (t) => 26 + eh + 30 + 26 + rows * t + (rows - 1) * g;
    while (ts > 60 && blockH(ts) > CB - CT) ts -= 4;
    let y = Math.round(CT + (CB - CT - blockH(ts)) / 2);
    out.push(glassText(rx, y, rw, 22, 'EVENT', 13)); y += 26;
    out.push(event(rx, y, rw, eh)); y += eh + 30;
    out.push(glassText(rx, y, rw, 22, 'PAGES', 13)); y += 26;
    pages.forEach((p, i) => out.push(tile(rx + (i % cols) * (ts + g), y + Math.floor(i / cols) * (ts + g), ts, p)));
  } else {
    // portrait: power on top, then event and pages underneath
    const cw = W - L - R, g = 16, cols = 3, rows = Math.ceil(pages.length / cols);
    const S = Math.round(Math.min(cw * 0.7, (CB - CT) * 0.4));
    let y = CT;
    out.push(power(Math.round(L + (cw - S) / 2), y, S), caption(L, y + S + 8, cw)); y += S + 50;
    const eh = Math.round(Math.min(120, (CB - CT) * 0.13));
    out.push(event(L, y, cw, eh)); y += eh + 24;
    const ts = Math.floor(Math.min((cw - g * (cols - 1)) / cols, (CB - y - g * (rows - 1)) / rows));
    pages.forEach((p, i) => out.push(tile(L + (i % cols) * (ts + g), y + Math.floor(i / cols) * (ts + g), ts, p)));
  }
  return out;
}

export const TEMPLATES = [
  {
    id: 'blank', name: 'Blank', icon: 'check_box_outline_blank', desc: 'An empty page.',
    build: () => [],
  },
  {
    id: 'home', name: 'Home screen', icon: 'home', absolute: true,
    page: { bgMode: 'liquid', background: '#0b0e13', bg2: '#2a1458', bg3: '#08333f', bgSpeed: 60 }, // page background: deep Liquid Color, at its slowest
    desc: 'A big power button (hold, pick On / Off, “Are you sure?”), an event picker, six page buttons to point at any pages, and a clock, on a slow liquid background.',
    build: (ctx) => buildHome(ctx),
  },
  {
    id: 'grid', name: 'Button Grid', icon: 'grid_view', desc: 'A Stream Deck–style grid of buttons. Link it to a Companion page to mirror that page exactly.',
    absolute: true, // laid out on the real canvas so the buttons stay square at any size
    build: (ctx) => {
      const out = [];
      const R = ctx.rows, C = ctx.cols;
      const margin = Math.round(Math.min(ctx.W, ctx.H) * 0.025);
      // square buttons as large as fit, with gaps ~9% of a button, centred on the page
      const size = Math.floor(Math.min((ctx.W - 2 * margin) / (C + 0.09 * (C - 1)), (ctx.H - 2 * margin) / (R + 0.09 * (R - 1))));
      const gap = Math.round(size * 0.09);
      const x0 = Math.round((ctx.W - (C * size + (C - 1) * gap)) / 2);
      const y0 = Math.round((ctx.H - (R * size + (R - 1) * gap)) / 2);
      const fs = Math.max(10, Math.round(size * 0.14));
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        out.push(button(x0 + c * (size + gap), y0 + r * (size + gap), size, size, `${r}/${c}`, { grid: [r, c], style: { fontSize: fs, radius: Math.round(size * 0.1) } }));
      }
      return out;
    },
  },
  {
    id: 'audio', name: 'Audio Mixer', icon: 'graphic_eq', desc: '8 channel strips with ON buttons and console-style faders, plus a main fader. Faders write custom variables ch1_level … ch8_level.',
    build: () => {
      const out = [text(20, 12, 400, 50, 'AUDIO', 30)];
      for (let i = 0; i < 8; i++) {
        const x = 20 + i * 122;
        const n = i + 1;
        out.push(panel(x, 70, 112, 730, `CH ${n}`));
        out.push(button(x + 10, 110, 92, 60, 'OFF', {
          actions: [{ type: 'toggleVar', varName: `ch${n}_on`, value: '1', value2: '0' }],
          rules: [{ var: `custom:ch${n}_on`, op: 'eq', value: '1', set: { bg: '#16a34a', label: 'ON' } }],
          style: { fontSize: 15 },
        }));
        out.push(fader(x + 10, 185, 92, 600, `Ch ${n}`, { taper: 'console', min: -90, max: 10, step: 0.5, decimals: 1, unit: ' dB', varName: `ch${n}_level` }, { fontSize: 13 }));
      }
      out.push(panel(1000, 70, 160, 730, 'MAIN'));
      out.push(button(1012, 110, 136, 60, 'OFF', {
        actions: [{ type: 'toggleVar', varName: 'main_on', value: '1', value2: '0' }],
        rules: [{ var: 'custom:main_on', op: 'eq', value: '1', set: { bg: '#16a34a', label: 'ON' } }],
        style: { fontSize: 15 },
      }));
      out.push(fader(1012, 185, 136, 600, 'Main', { taper: 'console', min: -90, max: 10, step: 0.5, decimals: 1, unit: ' dB', varName: 'main_level' }, { fill: '#ef4444', fontSize: 15 }));
      return out;
    },
  },
  {
    id: 'video', name: 'Video Switcher', icon: 'switch_video', desc: 'Preview and program monitors, preview / program bus rows, transition buttons and a T-bar.',
    build: (ctx) => {
      const out = [ndi(20, 20, 560, 315, 'PREVIEW', ctx.ndiSource), ndi(600, 20, 560, 315, 'PROGRAM', ctx.ndiSource)];
      out[0].style.border = '#16a34a';
      out[1].style.border = '#dc2626';
      out.push(text(20, 345, 200, 26, 'PREVIEW', 15), text(20, 465, 200, 26, 'PROGRAM', 15));
      for (let i = 0; i < 8; i++) out.push(button(20 + i * 130, 372, 120, 82, `CAM ${i + 1}`, { color: 'green', link: true, style: { fontSize: 17 } }));
      for (let i = 0; i < 8; i++) out.push(button(20 + i * 130, 492, 120, 82, `CAM ${i + 1}`, { color: 'red', link: true, style: { fontSize: 17 } }));
      const bottom = [['CUT', 'slate', 'mi:content_cut'], ['AUTO', 'blue', 'mi:auto_awesome_motion'], ['FTB', 'red', 'mi:visibility_off'], ['KEY 1', 'purple', 'mi:layers'], ['KEY 2', 'purple', 'mi:layers']];
      bottom.forEach(([l, col, icon], i) => out.push(button(20 + i * 208, 600, 198, 200, l, { color: col, icon, link: true, confirm: l === 'FTB' || undefined, style: { fontSize: 22 } })));
      out.push(fader(1080, 372, 80, 428, 'T-BAR', { varName: 'tbar', min: 0, max: 100 }, { fill: '#f59e0b' }));
      return out;
    },
  },
  {
    id: 'camera', name: 'PTZ Camera', icon: 'videocam', desc: 'Camera monitor, pan/tilt joystick, zoom and focus rockers, and 12 preset buttons — controls the camera directly over NDI.',
    build: (ctx) => {
      const src = ctx.ndiSource;
      const out = [ndi(20, 20, 760, 428, 'CAMERA', src)];
      const joy = clone(DEFAULTS.joystick);
      out.push({ type: 'joystick', x: 800, y: 20, w: 280, h: 280, label: 'Pan / Tilt', style: joy.style, ptz: { ...joy.ptz, source: src || '' }, rules: [] });
      const zm = clone(DEFAULTS.zoom);
      out.push({ type: 'zoom', x: 1090, y: 20, w: 70, h: 280, label: '', style: zm.style, ptz: { ...zm.ptz, source: src || '' }, rules: [] });
      out.push({ type: 'zoom', x: 950, y: 318, w: 210, h: 130, label: 'Focus', style: zm.style, ptz: { ...zm.ptz, function: 'focus', orientation: 'horizontal', maxSpeed: 0.6, source: src || '' }, rules: [] });
      out.push(button(800, 318, 130, 130, 'Auto focus', { icon: 'mi:center_focus_strong', actions: src ? [{ type: 'ptzAutoFocus', source: src }] : [], style: { fontSize: 15 } }));
      out.push(text(20, 462, 300, 30, 'PRESETS', 15));
      for (let i = 0; i < 12; i++) {
        const r = Math.floor(i / 6), c = i % 6;
        out.push(button(20 + c * 192, 498 + r * 156, 180, 144, `Preset ${i + 1}`, {
          icon: 'mi:my_location', color: 'slate',
          actions: src ? [{ type: 'ptzRecall', source: src, preset: i + 1, speed: 0.8 }] : [],
        }));
      }
      return out;
    },
  },
  {
    id: 'lighting', name: 'Lighting', icon: 'lightbulb', desc: '12 scene buttons, master and house-light faders, and a blackout button.',
    build: () => {
      const out = [text(20, 12, 400, 50, 'LIGHTING', 30)];
      for (let i = 0; i < 12; i++) {
        const r = Math.floor(i / 4), c = i % 4;
        out.push(button(20 + c * 196, 70 + r * 196, 184, 184, `Scene ${i + 1}`, { color: 'amber', icon: 'mi:lightbulb', link: true }));
      }
      out.push(fader(820, 70, 160, 560, 'Master', { taper: 'log', varName: 'light_master', unit: '%' }, { fill: '#f59e0b' }));
      out.push(fader(1000, 70, 160, 560, 'House', { taper: 'log', varName: 'house_lights', unit: '%' }, { fill: '#eab308' }));
      out.push(button(820, 660, 340, 140, 'BLACKOUT', { color: 'red', icon: 'mi:dark_mode', link: true, style: { fontSize: 24 } }));
      return out;
    },
  },
  {
    id: 'stream', name: 'Streaming & Recording', icon: 'sensors', desc: 'Big Go Live / End Stream / Record buttons with confirmations, a clock and a program monitor.',
    build: (ctx) => {
      const out = [text(20, 12, 560, 80, '$(internal:time_hms)', 56, { font: 'mono' })];
      const big = [['GO LIVE', 'green', 'mi:sensors', true], ['END STREAM', 'red', 'mi:stop_circle', true], ['START RECORD', 'blue', 'mi:fiber_manual_record', false], ['STOP RECORD', 'slate', 'mi:stop', true]];
      big.forEach(([l, col, icon, conf], i) => out.push(button(20 + (i % 2) * 290, 110 + Math.floor(i / 2) * 230, 280, 220, l, { color: col, icon, link: true, confirm: conf || undefined, style: { fontSize: 24, iconSize: 44 } })));
      out.push(ndi(620, 20, 540, 304, 'PROGRAM', ctx.ndiSource));
      const scenes = ['Pre-show', 'Service', 'Post-show'];
      scenes.forEach((l, i) => out.push(button(620 + i * 184, 344, 172, 110, l, { color: 'purple', link: true })));
      out.push(button(620, 474, 540, 110, 'Chapter marker', { color: 'teal', icon: 'mi:bookmark_add', link: true }));
      out.push(text(20, 580, 1140, 220, 'Tip: link these buttons to your Companion page when adding the page, or set each one’s actions in Edit mode.', 16));
      return out;
    },
  },
  {
    id: 'slides', name: 'Presentation', icon: 'slideshow', desc: 'Huge Previous / Next buttons plus Clear, Logo and Black — ideal for ProPresenter or slides.',
    build: () => [
      button(20, 20, 560, 560, 'PREVIOUS', { icon: 'mi:arrow_back_ios_new', link: true, color: 'slate', style: { fontSize: 32, iconSize: 120 } }),
      button(600, 20, 560, 560, 'NEXT', { icon: 'mi:arrow_forward_ios', link: true, color: 'blue', style: { fontSize: 32, iconSize: 120 } }),
      ...[['Clear all', 'red', 'mi:clear_all'], ['Clear slide', 'amber', 'mi:text_fields'], ['Logo', 'purple', 'mi:image'], ['Black', 'slate', 'mi:visibility_off']]
        .map(([l, col, icon], i) => button(20 + i * 288, 600, 276, 200, l, { color: col, icon, link: true, style: { fontSize: 22, iconSize: 44 } })),
    ],
  },
];

/**
 * Build a page's widgets from a template, scaled to the canvas.
 * ctx: { W, H, rows, cols, ndiSource, link: { page, texts: Map("r/c" -> text), mirror } | null }
 */
export function buildTemplate(id, ctx) {
  const t = TEMPLATES.find((x) => x.id === id) || TEMPLATES[0];
  const list = t.build(ctx);
  const sx = t.absolute ? 1 : ctx.W / 1180, sy = t.absolute ? 1 : ctx.H / 820, sf = Math.min(sx, sy);
  let seq = 0, z = 1;
  for (const w of list) {
    w.id = uid(w.type[0]);
    w.x = Math.round(w.x * sx); w.y = Math.round(w.y * sy);
    w.w = Math.round(w.w * sx); w.h = Math.round(w.h * sy);
    if (w.type === 'joystick' || w.style?.shape === 'circle') { const s = Math.min(w.w, w.h); w.w = w.h = s; }
    if (w.style?.fontSize) w.style.fontSize = Math.max(9, Math.round(w.style.fontSize * sf));
    if (w.style?.iconSize) w.style.iconSize = Math.max(12, Math.round(w.style.iconSize * sf));
    w.z = w.type === 'panel' ? 0 : ++z;
    // link buttons to Companion: grid buttons by their own row/col, others in reading order
    if (ctx.link && (w.link || w.grid)) {
      const [r, c] = w.grid || [Math.floor(seq / ctx.cols), seq % ctx.cols];
      seq++;
      const loc = { page: ctx.link.page, row: r, col: c };
      w.actions = [{ type: 'press', loc }, ...(w.actions || [])];
      const txt = ctx.link.texts.get(`${r}/${c}`);
      if (txt) w.label = txt.replace(/\\n/g, '\n');
      if (ctx.link.mirror) w.companion = { mode: 'image', sameAsAction: true, fit: 'cover' };
    }
    delete w.link;
    delete w.grid;
  }
  return list;
}

/** A tiny SVG sketch of a template for the picker. */
export function templatePreview(id) {
  const t = TEMPLATES.find((x) => x.id === id);
  const bg = t?.page?.background ? (t.page.bg2 ? `url(#tplbg)` : t.page.background) : undefined;
  let svg = widgetsPreview(buildTemplate(id, { W: 1180, H: 820, rows: 4, cols: 8, ndiSource: '', link: null, pages: [{ label: 'Audio' }, { label: 'Cameras' }, { label: 'Lighting' }] }), 1180, 820, bg);
  if (t?.page?.bg2) svg = svg.replace('>', `><defs><linearGradient id="tplbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.page.background}"/><stop offset=".6" stop-color="${t.page.bg2}"/><stop offset="1" stop-color="${t.page.bg3 || t.page.bg2}"/></linearGradient></defs>`);
  return svg;
}

/** A tiny SVG sketch of any list of widgets (used for templates and saved presets). */
export function widgetsPreview(list, W = 1180, H = 820, bgColor = '#0b0e13') {
  const fill = { button: '#3b4a66', fader: '#1f2937', dial: '#1f2937', label: 'transparent', meter: '#14532d', panel: '#141b26', ndi: '#000', joystick: '#1f2937', zoom: '#1f2937', strip: '#1f2937', status: '#13261d', checklist: '#172033', web: '#0f172a', track: '#0b0e13', trackbtns: '#1f2937' };
  const k = Math.max(W, H) / 1180;
  const rects = [...list].sort((a, b) => (a.z || 0) - (b.z || 0)).filter((w) => !w.hidden).map((w) => {
    const round = w.type === 'joystick' || w.style?.shape === 'circle' || w.style?.shape === 'pill';
    const r = round ? Math.min(w.w, w.h) / 2 : 14 * k;
    const stroke = w.type === 'ndi' ? '#475569' : w.type === 'panel' ? '#253043' : 'none';
    const bg = (w.type === 'button' || w.type === 'panel') && /^#[0-9a-f]{3,8}$/i.test(w.style?.bg || '') ? w.style.bg : fill[w.type] || '#334155';
    let s = `<rect x="${w.x}" y="${w.y}" width="${w.w}" height="${w.h}" rx="${r}" fill="${bg}" stroke="${stroke}" stroke-width="${6 * k}"/>`;
    if (w.type === 'fader') s += `<rect x="${w.x + w.w / 2 - 6 * k}" y="${w.y + 30 * k}" width="${12 * k}" height="${Math.max(0, w.h - 60 * k)}" rx="${6 * k}" fill="#475569"/>`;
    if (w.type === 'dial') s += `<circle cx="${w.x + w.w / 2}" cy="${w.y + w.h / 2}" r="${Math.min(w.w, w.h) * 0.32}" fill="none" stroke="#475569" stroke-width="${10 * k}"/>`;
    if (w.type === 'label') s += `<rect x="${w.x}" y="${w.y + w.h / 3}" width="${Math.min(w.w, 260 * k)}" height="${w.h / 3}" rx="${6 * k}" fill="#475569"/>`;
    return s;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="${H}" fill="${bgColor}"/>${rects}</svg>`;
}

/**
 * A new page's widgets from a saved preset: fresh ids, scaled if the canvas size changed
 * since it was saved. Auto-named fader/dial variables get the next free name.
 */
export function buildPreset(preset, canvas, nextVarName) {
  const list = clone(preset.widgets || []);
  const sx = canvas.width / (preset.canvas?.width || canvas.width);
  const sy = canvas.height / (preset.canvas?.height || canvas.height);
  const sf = Math.min(sx, sy);
  const given = [];
  for (const w of list) {
    w.id = uid(w.type[0]);
    if (sx !== 1 || sy !== 1) {
      w.x = Math.round(w.x * sx); w.y = Math.round(w.y * sy);
      w.w = Math.round(w.w * sx); w.h = Math.round(w.h * sy);
      if (w.type === 'joystick' || w.style?.shape === 'circle') { const s = Math.min(w.w, w.h); w.w = w.h = s; }
      if (w.style?.fontSize) w.style.fontSize = Math.max(9, Math.round(w.style.fontSize * sf));
      if (w.style?.iconSize) w.style.iconSize = Math.max(12, Math.round(w.style.iconSize * sf));
    }
    if (/^Dashboard_(Fader|Dial|Strip)_\d+$/.test(w.control?.varName || '')) {
      given.push((w.control.varName = nextVarName({ fader: 'Dashboard_Fader_', dial: 'Dashboard_Dial_', strip: 'Dashboard_Strip_' }[w.type] || 'Dashboard_Fader_', given)));
    }
  }
  return list;
}
