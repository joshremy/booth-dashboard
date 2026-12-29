// Right-click menus for the editor (computer only): widgets, the empty canvas, and page tabs.
import { S, bus, mutate, currentPage, setPage, toast, ls, undo, redo, canUndo, canRedo, findWidget, uid, topPages, subpagesOf, pageParent, pageLabel, pagesInOrder, movePage, setPageParent, deletePage } from './state.js';
import { contextMenu, confirmDialog, promptDialog } from './ui.js';
import { TYPES, WIDGET_ICONS, CAMERA_TOOLS, TOOL_ITEMS, toolMenu } from './widgets.js';
import {
  addWidget, addCameraTool, paste, hasClipboard, copySelected, deleteSelected, duplicateSelected, zOrder, align,
  selectOnly, canvasPoint, copyStyle, styleClipboard, pasteStyle, sendSelectedToPage,
} from './editor.js';
import { layerName } from './layers.js';
import { savePresetDialog, chooseImage, showTab, restylePage } from './inspector.js';
import { buildPreset } from './templates.js';
import { nextVarName } from './editor.js';

const MAC = /Mac/.test(navigator.platform);
const K = (k) => (MAC ? '⌘' : 'Ctrl+') + k;
let deps = {};

/** deps: { renderSide, addPageDialog, openSettings } from main.js */
export function initMenus(d) {
  deps = d;
  // Canvas (widgets + empty space)
  document.getElementById('stage').addEventListener('contextmenu', (e) => {
    if (S.mode !== 'edit') return;
    e.preventDefault();
    const wEl = e.target.closest('#canvas .w');
    if (wEl) return widgetMenu(e, wEl.dataset.id);
    if (e.target.closest('.handle, .sel-box') && S.selection.size) return widgetMenu(e, [...S.selection][0]);
    canvasMenu(e);
  });
  // Page tabs
  for (const id of ['page-tabs', 'subpage-tabs']) document.getElementById(id).addEventListener('contextmenu', (e) => {
    if (S.mode !== 'edit') return;
    const tab = e.target.closest('.page-tab');
    if (!tab) return;
    e.preventDefault();
    pageMenu(e, tab.dataset.page);
  });
  // Layers panel rows act like the widgets themselves
  document.getElementById('side-layers').addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.layer');
    if (!row || S.mode !== 'edit') return;
    e.preventDefault();
    widgetMenu(e, row.dataset.id);
  });
}

const showProperties = () => deps.renderSide();
const otherPages = () => pagesInOrder().filter((p) => p !== currentPage());

// ---------------------------------------------------------------- widget
function widgetMenu(e, id) {
  const w = findWidget(id);
  if (!w) return;
  if (!S.selection.has(id)) selectOnly(id);
  const sel = currentPage().widgets.filter((x) => S.selection.has(x.id));
  const many = sel.length > 1;
  const all = (k) => sel.every((x) => x[k]);
  const setAll = (k, v) => mutate(() => { for (const x of sel) { if (v) x[k] = true; else delete x[k]; } });
  const sc = styleClipboard();
  const pages = otherPages();

  contextMenu(e.clientX, e.clientY, [
    { header: many ? `${sel.length} widgets selected` : `${layerName(w)} · ${TYPES[w.type]}` },
    !many ? { label: 'What it does', icon: 'bolt', onClick: () => showTab('function') } : null,
    !many ? { label: 'Appearance', icon: 'palette', onClick: () => showTab('look') } : null,
    !many ? { label: 'Feedback', icon: 'sensors', onClick: () => showTab('feedback') } : null,
    !many ? { label: 'Rename…', icon: 'drive_file_rename_outline', onClick: async () => {
      const v = await promptDialog('Layer name', w.name || layerName(w));
      if (v != null) mutate(() => { const t = findWidget(id); if (t) t.name = v.trim() || undefined; });
    } } : null,
    '-',
    { label: 'Cut', icon: 'content_cut', shortcut: K('X'), onClick: () => { if (copySelected()) deleteSelected(); } },
    { label: 'Copy', icon: 'content_copy', shortcut: K('C'), onClick: () => { copySelected(); toast(many ? `Copied ${sel.length} widgets` : 'Copied'); } },
    { label: 'Paste', icon: 'content_paste', shortcut: K('V'), disabled: !hasClipboard(), onClick: () => paste() },
    { label: 'Duplicate', icon: 'library_add', shortcut: K('D'), onClick: duplicateSelected },
    '-',
    !many ? { label: 'Copy style', icon: 'format_paint', onClick: () => { copyStyle(w); toast(`Copied the look of “${layerName(w)}”. Right-click another ${TYPES[w.type].toLowerCase()} → Paste style`); } } : null,
    { label: sc ? `Paste style (${TYPES[sc.type]})` : 'Paste style', icon: 'format_color_fill', disabled: !sc || !sel.some((x) => x.type === sc.type), onClick: () => {
      const n = pasteStyle();
      if (n < sel.length) toast(`Style applied to ${n} of ${sel.length} — it only fits the same widget type`);
    } },
    '-',
    { label: 'Arrange', icon: 'layers', submenu: [
      { label: 'Bring to front', icon: 'flip_to_front', shortcut: MAC ? '⇧⌘]' : 'Ctrl+Shift+]', onClick: () => zOrder('front') },
      { label: 'Bring forward', icon: 'arrow_upward', shortcut: K(']'), onClick: () => zOrder('forward') },
      { label: 'Send backward', icon: 'arrow_downward', shortcut: K('['), onClick: () => zOrder('backward') },
      { label: 'Send to back', icon: 'flip_to_back', shortcut: MAC ? '⇧⌘[' : 'Ctrl+Shift+[', onClick: () => zOrder('back') },
    ] },
    many ? { label: 'Align', icon: 'align_horizontal_left', submenu: [
      { label: 'Left edges', icon: 'align_horizontal_left', onClick: () => align('left') },
      { label: 'Centers (horizontal)', icon: 'align_horizontal_center', onClick: () => align('hcenter') },
      { label: 'Right edges', icon: 'align_horizontal_right', onClick: () => align('right') },
      '-',
      { label: 'Top edges', icon: 'align_vertical_top', onClick: () => align('top') },
      { label: 'Middles (vertical)', icon: 'align_vertical_center', onClick: () => align('vcenter') },
      { label: 'Bottom edges', icon: 'align_vertical_bottom', onClick: () => align('bottom') },
      '-',
      { label: 'Space evenly across', icon: 'horizontal_distribute', disabled: sel.length < 3, onClick: () => align('dist-h') },
      { label: 'Space evenly down', icon: 'vertical_distribute', disabled: sel.length < 3, onClick: () => align('dist-v') },
      { label: 'Make same size', icon: 'aspect_ratio', onClick: () => align('same-size') },
    ] } : null,
    { label: 'Center on page', icon: 'filter_center_focus', submenu: [
      { label: 'Horizontally', icon: 'align_horizontal_center', onClick: () => centerOnPage(sel, 'h') },
      { label: 'Vertically', icon: 'align_vertical_center', onClick: () => centerOnPage(sel, 'v') },
      { label: 'Both', icon: 'center_focus_strong', onClick: () => centerOnPage(sel, 'hv') },
    ] },
    { label: 'Move to page', icon: 'drive_file_move', submenu: pages.map((p) => ({ label: pageLabel(p), onClick: () => {
      const n = sendSelectedToPage(p.id, false);
      toast(`Moved ${n === 1 ? 'it' : n + ' widgets'} to “${p.name}”`);
    } })) },
    { label: 'Copy to page', icon: 'file_copy', submenu: pages.map((p) => ({ label: pageLabel(p), onClick: () => {
      const n = sendSelectedToPage(p.id, true);
      toast(`Copied ${n === 1 ? 'it' : n + ' widgets'} to “${p.name}”`);
    } })) },
    '-',
    { label: all('locked') ? 'Unlock' : 'Lock', icon: all('locked') ? 'lock_open' : 'lock', onClick: () => { const v = !all('locked'); setAll('locked', v); if (v) selectOnly(null); } },
    { label: all('hidden') ? 'Show in Operate mode' : 'Hide in Operate mode', icon: all('hidden') ? 'visibility' : 'visibility_off', onClick: () => setAll('hidden', !all('hidden')) },
    '-',
    { label: many ? `Delete ${sel.length} widgets` : 'Delete', icon: 'delete', shortcut: '⌫', danger: true, onClick: deleteSelected },
  ]);
}

function centerOnPage(sel, how) {
  const c = S.dashboard.canvas;
  const L = Math.min(...sel.map((w) => w.x)), R = Math.max(...sel.map((w) => w.x + w.w));
  const T = Math.min(...sel.map((w) => w.y)), B = Math.max(...sel.map((w) => w.y + w.h));
  const dx = how.includes('h') ? Math.round(c.width / 2 - (L + R) / 2) : 0;
  const dy = how.includes('v') ? Math.round(c.height / 2 - (T + B) / 2) : 0;
  mutate(() => { for (const w of sel) if (!w.locked) { w.x += dx; w.y += dy; } });
}

// ---------------------------------------------------------------- empty canvas
function canvasMenu(e) {
  const at = canvasPoint(e);
  const page = currentPage();
  // Locked widgets ignore clicks, so offer to unlock whatever is under the pointer.
  const lockedHere = page.widgets.filter((w) => w.locked && at.x >= w.x && at.x <= w.x + w.w && at.y >= w.y && at.y <= w.y + w.h);
  const n = (ls.get('clipboard', []) || []).length;
  contextMenu(e.clientX, e.clientY, [
    { label: n > 1 ? `Paste ${n} widgets here` : 'Paste here', icon: 'content_paste', shortcut: K('V'), disabled: !n, onClick: () => paste(0, at) },
    { label: 'Add widget here', icon: 'add_box', submenu: [
      ...Object.keys(TYPES).filter((t) => !['joystick', 'zoom', 'status', 'checklist', 'label', 'panel', 'image', 'track', 'trackbtns'].includes(t)).map((t) => ({ label: TYPES[t], icon: WIDGET_ICONS[t], onClick: () => { addWidget(t, at); showProperties(); } })),
      '-',
      { label: 'Tools', icon: 'handyman', submenu: toolMenu((c) => { const w = addCameraTool(c.key, at); showProperties(); if (c.key === 'image') chooseImage(w); }) },
      { label: 'Camera controls', icon: 'control_camera', submenu: CAMERA_TOOLS.map((c) => ({ label: c.label, icon: c.icon, onClick: () => { addCameraTool(c.key, at); showProperties(); } })) },
    ] },
    '-',
    { label: 'Select all', icon: 'select_all', shortcut: K('A'), disabled: !page.widgets.some((w) => !w.locked), onClick: () => {
      S.selection = new Set(page.widgets.filter((w) => !w.locked).map((w) => w.id));
      bus.emit('selection');
    } },
    { label: 'Undo', icon: 'undo', shortcut: K('Z'), disabled: !canUndo(), onClick: undo },
    { label: 'Redo', icon: 'redo', shortcut: MAC ? '⇧⌘Z' : 'Ctrl+Y', disabled: !canRedo(), onClick: redo },
    ...lockedHere.length ? ['-', ...lockedHere.map((w) => ({ label: `Unlock “${layerName(w)}”`, icon: 'lock_open', onClick: () => {
      mutate(() => { delete findWidget(w.id).locked; });
      selectOnly(w.id);
    } }))] : [],
    '-',
    { label: 'Snap to grid', checked: !!S.dashboard.canvas.snap, icon: 'grid_4x4', onClick: () => mutate((d) => (d.canvas.snap = !d.canvas.snap)) },
    { label: 'Show the iPad status bar', checked: !!S.dashboard.canvas.statusBar, icon: 'signal_wifi_4_bar', onClick: () => mutate((d) => (d.canvas.statusBar = !d.canvas.statusBar)) },
    { label: 'Snap to guides (middle, thirds, quarters)', checked: !!S.dashboard.canvas.guides, icon: 'border_inner', onClick: () => mutate((d) => (d.canvas.guides = !d.canvas.guides)) },
    '-',
    { label: 'Page settings', icon: 'web', onClick: () => { selectOnly(null); showProperties(); } },
    { label: 'Restyle this page…', icon: 'palette', disabled: !page.widgets.length, onClick: restylePage },
    { label: 'Canvas size & grid…', icon: 'aspect_ratio', onClick: () => deps.openSettings('canvas') },
    { label: 'Settings…', icon: 'settings', shortcut: MAC ? '⌘,' : 'Ctrl+,', onClick: () => deps.openSettings() },
    { label: 'Save page as preset…', icon: 'bookmark_add', disabled: !page.widgets.length, onClick: () => savePresetDialog(page) },
  ]);
}

// ---------------------------------------------------------------- page tabs
function pageMenu(e, pageId) {
  const pages = S.dashboard.pages;
  const page = pages.find((p) => p.id === pageId);
  if (!page) return;
  const parent = pageParent(page);
  const kids = subpagesOf(page);
  const sibs = parent ? subpagesOf(parent) : topPages();
  const idx = sibs.indexOf(page);
  const homes = topPages().filter((p) => p !== page);
  const homeId = pages.some((p) => p.id === S.dashboard.homePage) ? S.dashboard.homePage : (topPages()[0] || pages[0])?.id;
  const isHome = page.id === homeId;
  contextMenu(e.clientX, e.clientY, [
    { header: (parent ? `${parent.name} › ${page.name}` : page.name + (kids.length ? ` · ${kids.length} subpage${kids.length === 1 ? '' : 's'}` : '')) + (isHome ? ' · Home' : '') },
    page !== currentPage() ? { label: 'Open', icon: 'open_in_browser', onClick: () => setPage(page.id) } : null,
    { label: 'Rename…', icon: 'drive_file_rename_outline', onClick: async () => {
      const name = await promptDialog('Rename page', page.name);
      if (name && name.trim()) mutate(() => (page.name = name.trim()));
    } },
    { label: 'Page settings', icon: 'web', onClick: () => { setPage(page.id); selectOnly(null); showProperties(); } },
    isHome ? { label: 'This is the home page', icon: 'home', checked: true, disabled: true }
      : { label: 'Make it the home page', icon: 'home', onClick: () => { mutate((d) => (d.homePage = page.id)); toast(`“${pageLabel(page)}” is now the home page`); } },
    '-',
    !parent ? { label: 'Add a subpage…', icon: 'subdirectory_arrow_right', onClick: () => deps.addPageDialog({ parent: page.id }) } : null,
    !parent && !kids.length ? { label: 'Make it a subpage of', icon: 'low_priority', submenu: homes.map((p) => ({ label: p.name, onClick: () => { setPageParent(page, p.id); toast(`“${page.name}” is now a subpage of “${p.name}”`); } })) } : null,
    parent ? { label: `Move out of “${parent.name}”`, icon: 'north_west', onClick: () => { setPageParent(page, null); toast(`“${page.name}” is its own page again`); } } : null,
    parent ? { label: 'Move to another page', icon: 'low_priority', submenu: homes.filter((p) => p !== parent).map((p) => ({ label: p.name, onClick: () => setPageParent(page, p.id) })) } : null,
    '-',
    { label: 'Duplicate page', icon: 'library_add', onClick: () => duplicatePage(page) },
    { label: 'Save as preset…', icon: 'bookmark_add', disabled: !page.widgets.length, onClick: () => savePresetDialog(page) },
    { label: 'Paste widgets onto this page', icon: 'content_paste', disabled: !hasClipboard(), onClick: () => { setPage(page.id); paste(0); } },
    '-',
    { label: 'Move left', icon: 'chevron_left', disabled: idx <= 0, onClick: () => movePage(page, -1) },
    { label: 'Move right', icon: 'chevron_right', disabled: idx < 0 || idx === sibs.length - 1, onClick: () => movePage(page, 1) },
    { label: 'Add a page…', icon: 'add', onClick: () => deps.addPageDialog() },
    '-',
    { label: 'Delete page', icon: 'delete', danger: true, disabled: pages.length < 2, onClick: async () => {
      const msg = kids.length ? `Delete page “${page.name}” and all its widgets? Its ${kids.length} subpage${kids.length === 1 ? '' : 's'} will become normal pages.` : `Delete page “${page.name}” and all its widgets?`;
      if (!(await confirmDialog(msg, 'Delete', true))) return;
      deletePage(page);
    } },
  ]);
}

function duplicatePage(page) {
  const c = S.dashboard.canvas;
  const copy = { id: uid('p'), name: page.name + ' copy', widgets: buildPreset({ widgets: page.widgets, canvas: { width: c.width, height: c.height } }, c, nextVarName) };
  if (page.background) copy.background = page.background;
  if (page.parent) copy.parent = page.parent;
  // after the page (and, for a page with subpages, after its whole group)
  let i = S.dashboard.pages.indexOf(page);
  if (!page.parent) while (i + 1 < S.dashboard.pages.length && S.dashboard.pages[i + 1].parent === page.id) i++;
  mutate((d) => d.pages.splice(i + 1, 0, copy));
  setPage(copy.id);
  toast(`Made “${copy.name}”`);
}
