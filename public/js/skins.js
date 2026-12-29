// Widget style presets ("skins"): one click restyles buttons, faders, dials, meters, strips and the
// rest to a matching look. Applying a preset does two things:
//   1. sets the widget's colours, shape, border and typeface (normal style settings — so everything
//      can still be fine-tuned afterwards in the Appearance tab), and
//   2. tags the widget with w.skin, which switches on the preset's extra details that plain
//      colours can't express (fader caps, knurled knobs, LED-segment meters, glows…).
import { S, mutate, findWidget, currentPage } from './state.js';
import { DEFAULTS } from './widgets.js';

// The order every style menu shows them in. Liquid Glass comes first: it's what new dashboards start with.
export const SKINS = [
  ['glass', 'Liquid Glass', 'After Apple’s Liquid Glass: glass that blurs and brightens whatever is behind it, catches light on its rim, bends light at its edges, and lights up from your fingertip when pressed.'],
  ['simple', 'Simple', 'The standard clean, dark look.'],
  ['analog', 'Analog', 'A vintage mixing console: brushed metal, black fader caps, cream keycaps and amber lights.'],
  ['neon', 'Neon', 'Dark glass with glowing cyan and magenta outlines.'],
  ['light', 'Studio Light', 'Bright, clean and flat: white keys on soft grey.'],
];

// style keys a preset owns (anything else — text size, icon, image, alignment… — is left alone)
const OWNED = ['shape', 'radius', 'bg', 'bg2', 'gradient', 'bgNone', 'fillMode', 'fg', 'border', 'borderWidth', 'track', 'fill', 'thumb', 'shadow', 'font', 'meterFill', 'warn', 'peak', 'ok'];
const FRAME_ONLY = ['shape', 'radius', 'border', 'borderWidth', 'shadow']; // video / webpage / picture: just the frame

const PALETTES = {
  analog: {
    panel: { bg: '#3a3e44', bg2: '#25282c', gradient: true, bgNone: false, fg: '#ece3cc', border: '#121417', borderWidth: 1, shape: 'rounded', radius: 6, shadow: true, font: 'condensed' },
    key: { bg: '#e6dfcf', bg2: '#bdb4a0', gradient: true, bgNone: false, fg: '#24211b', border: '#7a7262', borderWidth: 1, shape: 'rounded', radius: 5, shadow: true, font: 'condensed' },
    controls: { track: '#0b0c0e', fill: '#e0a03a', thumb: '#2a2b2f', meterFill: '#7fcf5a', warn: '#f2b233', peak: '#e2442c', ok: '#7fcf5a' },
    label: { bgNone: true, fg: '#f3b54a', font: 'mono', borderWidth: 0 },
    frame: { border: '#121417', borderWidth: 2, shape: 'rounded', radius: 6, shadow: true },
    name: { bg: '#e9dfc2', textColor: '#2b261d' }, // channel names on a strip of console tape
  },
  neon: {
    panel: { bg: '#07080e', bg2: '#0d1020', gradient: true, bgNone: false, fg: '#dff9ff', border: '#22d3ee', borderWidth: 2, shape: 'rounded', radius: 14, shadow: false, font: 'rounded' },
    key: { bg: '#0a0d18', bg2: '#141634', gradient: true, bgNone: false, fg: '#f5d0fe', border: '#e879f9', borderWidth: 2, shape: 'rounded', radius: 14, shadow: false, font: 'rounded' },
    controls: { track: '#151b30', fill: '#22d3ee', thumb: '#f0abfc', meterFill: '#22d3ee', warn: '#facc15', peak: '#fb7185', ok: '#34d399' },
    label: { bgNone: true, fg: '#67e8f9', font: 'rounded', borderWidth: 0 },
    frame: { border: '#22d3ee', borderWidth: 2, shape: 'rounded', radius: 14, shadow: false },
    name: { bg: 'rgba(34,211,238,.12)', textColor: '#a5f3fc' },
  },
  light: {
    panel: { bg: '#f5f6f8', bg2: '#e3e6eb', gradient: true, bgNone: false, fg: '#1e293b', border: '#c9d0da', borderWidth: 1, shape: 'rounded', radius: 14, shadow: true, font: 'system' },
    key: { bg: '#ffffff', bg2: '#e8ebf0', gradient: true, bgNone: false, fg: '#0f172a', border: '#c3cad5', borderWidth: 1, shape: 'rounded', radius: 14, shadow: true, font: 'system' },
    controls: { track: '#d3d9e1', fill: '#2563eb', thumb: '#ffffff', meterFill: '#16a34a', warn: '#d97706', peak: '#dc2626', ok: '#16a34a' },
    // the canvas behind is dark, so text widgets become light chips
    label: { bgNone: false, bg: '#f5f6f8', bg2: '#e3e6eb', gradient: true, fg: '#0f172a', borderWidth: 1, border: '#c9d0da', shape: 'rounded', radius: 10, shadow: true },
    frame: { border: '#e2e6ec', borderWidth: 3, shape: 'rounded', radius: 14, shadow: true },
    name: { bg: '#ffffff', textColor: '#0f172a' },
    dialThumb: '#334155', // a dark pointer on a light knob
    switchFill: '#34c759', // a classic green “on”
  },
  glass: {
    // no colour of its own by default: the glass takes its colour from whatever is behind it (see the
    // skin-glass rules in app.css). The see-through tints below are kept, so choosing Solid or
    // Gradient in Widget Style tints the glass, the way Apple tints a prominent button.
    panel: { bg: '#ffffff1f', bg2: '#ffffff12', gradient: true, bgNone: true, fg: '#f8fafc', border: '#ffffff59', borderWidth: 1, shape: 'rounded', radius: 26, shadow: false, font: 'rounded' },
    key: { bg: '#ffffff29', bg2: '#ffffff17', gradient: true, bgNone: true, fg: '#ffffff', border: '#ffffff73', borderWidth: 1, shape: 'rounded', radius: 30, shadow: false, font: 'rounded' },
    controls: { track: '#ffffff24', fill: '#ffffffe6', thumb: '#ffffff', meterFill: '#86efac', warn: '#fde68a', peak: '#fda4af', ok: '#86efac' },
    label: { bgNone: true, fg: '#ffffff', font: 'rounded', borderWidth: 0 },
    frame: { border: '#ffffff66', borderWidth: 1, shape: 'rounded', radius: 26, shadow: false },
    name: { bg: '#ffffff24', textColor: '#ffffff' },
    switchFill: '#34c759cc', // green, still a little see-through
  },
};

/** What a preset sets on one widget type: { style: {...}, strip?: { name: {...} } }. undefined = remove. */
export function presetFor(key, type) {
  const own = (keys, src) => Object.fromEntries(keys.map((k) => [k, src[k]]));
  if (key === 'simple' || !PALETTES[key]) {
    const def = DEFAULTS[type]?.style || {};
    const out = { style: own(['ndi', 'web', 'image'].includes(type) ? FRAME_ONLY : OWNED, def) };
    if (type === 'strip') out.strip = { name: { bg: undefined, textColor: undefined } };
    return out;
  }
  const p = PALETTES[key];
  let style;
  if (type === 'button') style = { ...p.key };
  else if (type === 'label') style = { ...p.label };
  else if (['ndi', 'web', 'image'].includes(type)) style = { ...p.frame };
  else style = { ...p.panel, ...p.controls };
  // only keep what this widget type actually uses
  const def = DEFAULTS[type]?.style || {};
  for (const k of ['track', 'fill', 'thumb', 'meterFill', 'warn', 'peak', 'ok']) if (!(k in def)) delete style[k];
  if (type === 'dial' && p.dialThumb) style.thumb = p.dialThumb;
  if (type === 'switch' && p.switchFill) style.fill = p.switchFill;
  if (!['ndi', 'web', 'image'].includes(type)) style.fillMode = undefined; // a skin sets its own fill (Color Fade off)
  const out = { style };
  if (type === 'strip') out.strip = { name: { ...p.name } };
  return out;
}

function merge(target, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete target[k];
    else if (v && typeof v === 'object' && !Array.isArray(v)) merge(target[k] && typeof target[k] === 'object' ? target[k] : (target[k] = {}), v);
    else target[k] = v;
  }
}

/** Restyle these widgets (ids) with a preset. One undo step. */
export function applySkin(ids, key) {
  mutate(() => {
    for (const id of ids) {
      const w = findWidget(id);
      if (!w) continue;
      w.style ||= {};
      merge(w, presetFor(key, w.type));
      if (key === 'simple') delete w.skin; else w.skin = key;
      if (key !== 'glass') delete w.glass;
    }
  }, { source: 'inspector' });
}

export const skinOf = (w) => (w.skin && PALETTES[w.skin] ? w.skin : 'simple');

// ---- the skin new widgets start with (one choice for the whole dashboard; Simple when unset)
export const newWidgetSkin = () => (PALETTES[S.dashboard?.newSkin] ? S.dashboard.newSkin : 'simple');
export const newWidgetGlass = () => (S.dashboard?.newGlass === 'clear' ? 'clear' : 'regular');

/** Choose the skin (and, for Liquid Glass, the kind of glass) that new widgets start with. One undo step. */
export function setNewWidgetSkin(key, glass = 'regular') {
  mutate((d) => {
    if (key === 'simple' || !PALETTES[key]) delete d.newSkin; else d.newSkin = key;
    if (key === 'glass' && glass === 'clear') d.newGlass = 'clear'; else delete d.newGlass;
  }, { source: 'inspector' });
}

/**
 * Dress a widget that isn't on a page yet (a new widget, or one on a page being created) in a skin.
 * A widget already in that skin keeps its own colours (only the kind of glass follows), so a layout's
 * red and green buttons survive; round widgets such as the joystick stay round.
 */
export function dressWidget(w, key, glass = 'regular') {
  if (key !== 'simple' && !PALETTES[key]) return;
  if (skinOf(w) !== key) {
    const round = w.style?.shape === 'circle';
    w.style ||= {};
    merge(w, presetFor(key, w.type));
    if (round) w.style.shape = 'circle';
    if (key === 'simple') delete w.skin; else w.skin = key;
  }
  if (key === 'glass' && glass === 'clear') w.glass = 'clear'; else delete w.glass;
}

/** Dress a widget that's being created (before it goes on the page) in the skin for new widgets. */
export function dressNewWidget(w) {
  const key = newWidgetSkin();
  if (key !== 'simple') dressWidget(w, key, newWidgetGlass());
}

/** Liquid Glass comes in Apple's two kinds: 'regular' (frosted) or 'clear'. One undo step. */
export function setGlassVariant(ids, variant) {
  mutate(() => {
    for (const id of ids) {
      const w = findWidget(id);
      if (!w) continue;
      if (variant === 'clear') w.glass = 'clear'; else delete w.glass;
    }
  }, { source: 'inspector' });
}
export const pageWidgetIds = () => (currentPage()?.widgets || []).map((w) => w.id);

// ---- the skin Operate mode's own menus and pop-ups wear: the ☰ and home buttons, the ☰ menu, the
// page tabs, safety and option pop-ups, the lock screen and PIN pad, messages and notices. One choice
// for the whole dashboard (every screen shows it); Simple (the standard look) when unset.
export const menuSkin = () => (PALETTES[S.dashboard?.menuSkin] ? S.dashboard.menuSkin : 'simple');
export const menuGlass = () => (S.dashboard?.menuGlass === 'clear' ? 'clear' : 'regular');

/** Choose the menus' skin (and, for Liquid Glass, the kind of glass). One undo step. */
export function setMenuSkin(key, glass = 'regular') {
  mutate((d) => {
    if (key === 'simple' || !PALETTES[key]) delete d.menuSkin; else d.menuSkin = key;
    if (key === 'glass' && glass === 'clear') d.menuGlass = 'clear'; else delete d.menuGlass;
  }, { source: 'inspector' });
}

/** One style for everything: new widgets and the menus together. One undo step. (Settings → Style) */
export function setDashboardStyle(key, glass = 'regular') {
  mutate((d) => {
    for (const [skin, kind] of [['newSkin', 'newGlass'], ['menuSkin', 'menuGlass']]) {
      if (key === 'simple' || !PALETTES[key]) delete d[skin]; else d[skin] = key;
      if (key === 'glass' && glass === 'clear') d[kind] = 'clear'; else delete d[kind];
    }
  }, { source: 'inspector' });
}
const GLASSLESS = ['label', 'ndi', 'web', 'image'];
const wears = (w, key, glass) => skinOf(w) === key && (key !== 'glass' || GLASSLESS.includes(w.type) || (w.glass === 'clear') === (glass === 'clear'));
/** How many widgets, on every page, aren't in this style. */
export const countOtherStyles = (key, glass) => S.dashboard.pages.reduce((n, p) => n + p.widgets.filter((w) => !wears(w, key, glass)).length, 0);
/** Restyle every widget on every page that isn't in this style already. One undo step. */
export function restyleEverything(key, glass = 'regular') {
  mutate((d) => {
    for (const p of d.pages) for (const w of p.widgets) {
      if (!wears(w, key, glass)) dressWidget(w, key, glass);
    }
  });
}

const MENU_CLASSES = ['ui-skinned', ...Object.keys(PALETTES).map((k) => 'ui-' + k), 'ui-glass-clear'];
/** The classes that dress menus and pop-ups (inside the element that has them) in a skin; none for Simple. */
export function menuSkinClasses(key = menuSkin(), glass = menuGlass()) {
  if (!PALETTES[key]) return [];
  return ['ui-skinned', 'ui-' + key, ...(key === 'glass' && glass === 'clear' ? ['ui-glass-clear'] : [])];
}
/** Put a menu skin on an element (the page in Operate mode, or a preview); 'simple' takes it off. */
export function dressMenus(el, key = menuSkin(), glass = menuGlass()) {
  el.classList.remove(...MENU_CLASSES);
  const add = menuSkinClasses(key, glass);
  if (add.length) el.classList.add(...add);
}
