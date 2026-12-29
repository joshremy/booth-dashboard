// Settings: everything that applies to the whole dashboard, in one window with its topics down the left
// (Edit mode → Settings, or ⌘,). What's kept in the dashboard (canvas, styles, screens, inactivity
// screen) is saved as you change it, like the panel on the right. What's kept on the dashboard computer
// (Companion connection, edit PIN, NDI, port) can only be changed there, and waits for "Save changes".
// That panel is for the selected widget, or (with nothing selected) the page you're on.
import { S, bus, api, mutate, undo, toast, ls, setPage, pagesInOrder, pageLabel, topPages, currentPage, OP_MENU, opMenu } from './state.js';
import { h, modal, confirmDialog, fileToDataURL } from './ui.js';
import { newWidgetStylePicker, menuStylePicker, skinPreview } from './inspector.js';
import { inactivityPanel, idleCfg, timeLabel } from './idle.js';
import { lockPinDialog, lockCfg, LOCK_DEFAULTS, lockView, previewLockScreen } from './lock.js';
import { openScreens, pagePreview } from './screens.js';
import { updatesPanel } from './updates.js';
import { SKINS, newWidgetSkin, newWidgetGlass, menuSkin, menuGlass, menuSkinClasses, setDashboardStyle, countOtherStyles, restyleEverything } from './skins.js';

const CANVAS_PRESETS = [
  ['iPad mini (landscape)', 1133, 744],
  ['iPad 10th gen / iPad Air 11" (landscape)', 1180, 820],
  ['iPad Pro 11" (landscape)', 1210, 834],
  ['iPad Air / Pro 13" (landscape)', 1366, 1024],
  ['iPad 11" (portrait)', 820, 1180],
  ['iPad Pro 13" (portrait)', 1024, 1366],
  ['1080p display', 1920, 1080],
];

// [key, title, icon, what's in it, extra words people might search for]
const TOPICS = [
  ['styles', 'Style', 'palette', 'How everything looks', 'style skin theme look new widgets menus pop-ups popups analog neon studio light liquid glass simple colour color restyle all'],
  ['canvas', 'Canvas', 'aspect_ratio', 'Size, background and grid', 'size width height ipad resolution background colour color grid snap guides status bar scale'],
  ['companion', 'Companion', 'hub', 'Connection and module', 'address host ip port http api refresh poll rate variables module remote control connected download import version tgz'],
  ['ndi', 'NDI video', 'videocam', 'The NDI runtime', 'ndi video runtime library sdk camera'],
  ['screens', 'Screens', 'tablet_mac', 'Home page, tabs, ☰ menu', 'ipad open address url link home page button tabs add to home screen devices connected menu lock down operators wall mounted edit dashboard hide options'],
  ['idle', 'Inactivity screen', 'bedtime', 'Dim screens nobody is using', 'inactivity idle dim sleep screensaver clock logo wake timeout animation drift'],
  ['lock', 'Lock screen', 'lock', 'How a locked screen looks', 'lock screen locked look clock date logo title message words background picture photo wallpaper keypad padlock letters'],
  ['pins', 'PINs', 'password', 'Lock PIN and edit PIN', 'pin password code lock edit security unlock turn off'],
  ['backup', 'Network and backup', 'save', 'Port, export and import', 'network port backup export import restore file save'],
  ['updates', 'Updates', 'system_update_alt', 'Version and new releases', 'update updates version check new release download install upgrade github automatic daily about'],
];
const TOPIC_GROUPS = { styles: 'Your dashboard', companion: 'Connections', screens: 'On the screens', backup: 'This app' }; // a heading before these

/** Every settings topic, for the command palette (⌘K). */
export const settingsIndex = () => TOPICS.map(([topic, label, icon, hint, words]) => ({ topic, label, icon, hint, words }));

/** Compare two versions like 1.3.0 and 1.10.2: negative if a is older. */
function cmpVersion(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0), pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

let win = null; // the open Settings window: { show(topic, opts) }

/** A photo as a JPEG data URL no bigger than max px (a background picture: no see-through parts, so JPEG keeps it small). */
function toJpeg(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k);
      cv.height = Math.round(img.height * k);
      const g = cv.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a picture')); };
    img.src = url;
  });
}

/** Open Settings at a topic (or the last one used). opts.pre: a canvas size to suggest (from the Screens panel). */
export function openSettings(topic = null, opts = {}) {
  if (win) { win.show(topic, opts); return; }
  const local = !!S.settings.isLocal;
  let cur = TOPICS.some(([k]) => k === topic) ? topic : ls.get('settingsTopic', 'styles');
  if (!TOPICS.some(([k]) => k === cur)) cur = 'styles';
  let curOpts = opts;
  let cleanup = [];

  // ---- settings kept on the dashboard computer: changed here, sent on "Save changes"
  const draft = {};
  const computerVal = (k) => (k in draft ? draft[k] : S.settings[k]);
  const setDraft = (k, v) => {
    if (String(v ?? '') === String(S.settings[k] ?? '')) delete draft[k]; else draft[k] = v;
    drawBar();
  };
  const dirty = () => Object.keys(draft).length > 0;
  const bodyOf = (dr) => {
    const body = { ...dr };
    for (const k of ['companionHost', 'ndiLibrary', 'editPin']) if (k in body) body[k] = String(body[k] ?? '').trim();
    return body;
  };
  async function saveComputer() {
    const body = bodyOf(draft);
    try {
      const r = await api('/api/settings', { method: 'PUT', body });
      S.settings = r.settings;
      for (const k of Object.keys(draft)) delete draft[k];
      drawBar();
      toast(r.restartRequired ? 'Saved. Restart Booth Dashboard to use the new port' : 'Settings saved');
      renderPane();
      return true;
    } catch (e) { toast(e.message, 'error'); return false; }
  }
  const compInput = (key, attrs = {}) => {
    const i = h('input', { ...attrs, value: computerVal(key) ?? '', disabled: !local });
    i.addEventListener('input', () => setDraft(key, i.value));
    return i;
  };
  const compCheck = (key, label, def = true) => {
    const v = computerVal(key);
    const i = h('input', { type: 'checkbox', checked: v == null ? def : v !== false, disabled: !local });
    i.addEventListener('change', () => setDraft(key, i.checked));
    return h('label', { class: 'inline-check' }, i, label);
  };

  // ---- building blocks
  const icon = (n) => h('span', { class: 'material-icons' }, n);
  const field = (label, ...inputs) => h('label', { class: 'field' }, h('span', {}, label), ...inputs);
  const hint = (...t) => h('div', { class: 'hint keep' }, ...t);
  const group = (title, ...kids) => h('section', { class: 'set-group' }, title ? h('h3', {}, title) : null, ...kids);
  const computerNote = () => local ? h('div', { class: 'set-note' }, icon('computer'), 'Kept on this computer. Press “Save changes” when you’re done.')
    : h('div', { class: 'set-note warn' }, icon('computer'), 'These can only be changed on the dashboard computer itself.');
  const goto = (topic, label) => h('button', { type: 'button', class: 'linkish', onclick: () => show(topic) }, label);
  const canvasMut = (fn, coalesce) => mutate((d) => fn(d.canvas), { coalesce, source: 'settings' });

  // ---- Settings → Companion: the Booth Dashboard module that comes with this version, as a download
  function moduleGroup() {
    const box = h('div', { class: 'mod-box' }, h('div', { class: 'muted small' }, 'Looking for the module…'));
    const draw = (m) => {
      const v = m.version;
      const conns = m.connections || [];
      const known = conns.filter((c) => c.version);
      const older = known.filter((c) => cmpVersion(c.version, v) < 0);
      let kind = '', msg;
      if (!m.remoteControl) msg = 'Turn on “Let Companion control the screens” above to see which module Companion is using.';
      else if (!conns.length) msg = 'Companion’s Booth Dashboard connection isn’t connected right now, so its module version can’t be checked.';
      else if (older.length || known.length < conns.length) {
        kind = 'warn';
        const vs = [...new Set(conns.map((c) => c.version || 'an older module (1.3.0 or earlier)'))];
        msg = h('span', {}, 'Companion is using ', h('b', {}, vs.join(', ')), v ? `. Download ${v} and import it to update.` : '.');
      } else { kind = 'ok'; msg = h('span', {}, 'Companion is using ', h('b', {}, known[0].version), ' — up to date.'); }
      const upToDate = kind === 'ok';
      box.replaceChildren(
        h('div', { class: 'mod-row' },
          h('div', { class: 'mod-ver' }, h('span', { class: 'muted small' }, 'Module in this version'), h('b', {}, v ? v : 'unknown')),
          m.available
            ? h('button', { type: 'button', class: 'ib' + (upToDate ? '' : ' primary'), onclick: () => { const l = h('a', { href: '/api/companion-module/download', download: '' }); document.body.append(l); l.click(); l.remove(); } }, icon('download'), `Download module ${v}`)
            : h('span', { class: 'muted small' }, 'Not included in this copy. Build it with: cd companion-module && npm run package')),
        h('div', { class: 'mod-state' + (kind ? ' ' + kind : '') }, icon(kind === 'ok' ? 'check_circle' : kind === 'warn' ? 'warning' : conns.length || !m.remoteControl ? 'info' : 'link_off'), h('span', {}, msg)),
        hint('To install it: in Companion, go to Modules → Import module package and choose the downloaded file. Then open your Booth Dashboard connection and set it to use the new version.'));
    };
    const load = () => api('/api/companion-module').then(draw).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    cleanup.push(() => clearInterval(t));
    return group('Companion module', box);
  }

  const BUILD = {
    companion() {
      const card = h('div', { class: 'set-status' });
      const draw = () => {
        const ok = S.serverConnected && S.status.ok;
        card.classList.toggle('ok', ok);
        card.replaceChildren(h('span', { class: 'status-dot' + (ok ? ' ok' : '') }),
          h('div', {}, h('b', {}, ok ? `Connected to Companion at ${S.status.host}:${S.status.port}` : !S.serverConnected ? 'Reconnecting to the dashboard computer…' : 'Companion isn’t connected'),
            !ok && S.status.error ? h('div', { class: 'small muted' }, S.status.error) : null));
      };
      draw();
      bus.on('status', draw);
      cleanup.push(() => bus.off('status', draw));
      return [
        card,
        group('Connection', computerNote(),
          h('div', { class: 'grid2' },
            field('Companion address', compInput('companionHost', { placeholder: 'auto-detect (this computer)' })),
            field('Port (Companion’s web / HTTP port)', compInput('companionPort', { type: 'number' }))),
          field('Variable refresh (ms)', compInput('pollInterval', { type: 'number', min: 100, step: 50 })),
          hint('Companion’s HTTP API must be on: in Companion, Settings → Protocols → HTTP API. Faders, dials and meters can refresh faster or slower in their own settings.')),
        group('Companion controlling the dashboard',
          compCheck('remoteControl', 'Let Companion control the screens (Booth Dashboard module: change pages, show messages, lock screens…)'),
          hint(`In Companion, add the “Booth Dashboard” connection and point it at this computer (127.0.0.1 if Companion runs here, port ${S.settings.port}). If an edit PIN is set and Companion runs on another computer, enter the PIN in the connection too.`)),
        moduleGroup(),
      ];
    },

    canvas() {
      const c = S.dashboard.canvas;
      const pre = curOpts.pre;
      const wIn = h('input', { type: 'number', value: pre?.w || c.width, min: 200 });
      const hIn = h('input', { type: 'number', value: pre?.h || c.height, min: 200 });
      const preset = h('select', {}, h('option', { value: '' }, 'Choose an iPad or screen…'), ...CANVAS_PRESETS.map(([n, w, hh], i) => h('option', { value: i }, `${n} — ${w}×${hh}`)));
      const scaleW = h('input', { type: 'checkbox', checked: !!pre });
      const apply = h('button', { class: 'primary', type: 'button' }, 'Use this size');
      const changed = () => { apply.disabled = (+wIn.value || 0) === c.width && (+hIn.value || 0) === c.height; };
      preset.onchange = () => { const p = CANVAS_PRESETS[preset.value]; if (p) { wIn.value = p[1]; hIn.value = p[2]; } changed(); };
      wIn.oninput = hIn.oninput = changed;
      changed();
      apply.onclick = () => {
        const nw = Math.max(200, parseInt(wIn.value, 10) || c.width), nh = Math.max(200, parseInt(hIn.value, 10) || c.height);
        mutate((d) => {
          if (scaleW.checked) {
            const kx = nw / d.canvas.width, ky = nh / d.canvas.height;
            for (const p of d.pages) for (const w of p.widgets) { w.x = Math.round(w.x * kx); w.y = Math.round(w.y * ky); w.w = Math.round(w.w * kx); w.h = Math.round(w.h * ky); }
          }
          Object.assign(d.canvas, { width: nw, height: nh });
        }, { source: 'settings' });
        curOpts = {};
        toast(`The canvas is now ${nw} × ${nh}`);
        renderPane();
      };
      const bg = h('input', { type: 'color', value: c.background });
      bg.addEventListener('input', () => canvasMut((cv) => (cv.background = bg.value), 'canvas-bg'));
      const grid = h('input', { type: 'number', value: c.grid, min: 2, max: 100 });
      grid.addEventListener('change', () => canvasMut((cv) => (cv.grid = Math.max(2, Math.min(100, parseInt(grid.value, 10) || 10))), 'canvas-grid'));
      const aid = (key, label) => {
        const i = h('input', { type: 'checkbox', checked: !!c[key] });
        i.addEventListener('change', () => { canvasMut((cv) => (cv[key] = i.checked)); });
        return h('label', { class: 'inline-check' }, i, label);
      };
      return [
        group('Size',
          pre?.note ? h('div', { class: 'canvas-from-screen' }, icon('devices'), h('span', {}, pre.note)) : null,
          h('div', { class: 'set-now' }, `Now ${c.width} × ${c.height}`),
          field('Match an iPad or screen', preset),
          h('div', { class: 'grid2' }, field('Width', wIn), field('Height', hIn)),
          h('label', { class: 'inline-check' }, scaleW, 'Scale the widgets on every page to the new size'),
          h('div', { class: 'row set-actions' }, apply),
          hint('The canvas is scaled to fit whatever screen opens the dashboard; pick the size that matches your iPad so it fills the screen exactly. Page tabs take about 64px at the bottom in Operate mode: turn them off (', goto('screens', 'Screens'), ') and use “Go to dashboard page” buttons for an edge-to-edge layout.')),
        group('Background and grid',
          h('div', { class: 'grid2' }, field('Canvas colour', bg), field('Grid size (px)', grid)),
          hint('Each page can have its own background instead: click an empty spot on the canvas, then Background on the right.')),
        group('While editing',
          aid('snap', 'Snap widgets to the grid'),
          aid('guides', 'Guides: snap to the middle, thirds and quarters, and line up with other widgets'),
          aid('statusBar', 'Show where the iPad’s status bar (time, Wi-Fi, battery) sits over the dashboard'),
          hint('These are also under View in the toolbar.')),
      ];
    },

    styles() {
      const name = (k, g) => SKINS.find((x) => x[0] === k)[1] + (k === 'glass' && g === 'clear' ? ' (Clear)' : '');
      const ws = newWidgetSkin(), wg = newWidgetGlass(), ms = menuSkin(), mg = menuGlass();
      const same = ws === ms && (ws !== 'glass' || wg === mg);
      const grid = h('div', { class: 'skin-grid style-main', role: 'radiogroup', 'aria-label': 'Dashboard style' }, ...SKINS.map(([k, label, desc]) => {
        const on = same && k === ws;
        return h('button', { type: 'button', role: 'radio', 'aria-checked': String(on), class: 'skin-card' + (on ? ' active' : ''), title: desc, onclick: () => { setDashboardStyle(k, wg); renderPane(); } },
          skinPreview(k), h('b', {}, on ? icon('check_circle') : null, label));
      }));
      const glass = same && ws === 'glass' ? field('Glass', h('div', { class: 'seg' }, ...[['regular', 'Regular'], ['clear', 'Clear']].map(([k, l]) => h('button', { type: 'button', class: k === wg ? 'active' : '', onclick: () => { setDashboardStyle('glass', k); renderPane(); } }, l)))) : null;
      const others = countOtherStyles(ws, wg), them = `${others} widget${others === 1 ? '' : 's'}`;
      const restyle = others ? h('div', { class: 'style-restyle' }, icon('format_paint'),
        h('span', {}, h('b', {}, `${them} on your pages ${others === 1 ? 'has' : 'have'} a different style`), h('small', {}, `Bring ${others === 1 ? 'it' : 'them'} in line with ${name(ws, wg)}. Colours you picked yourself on ${others === 1 ? 'it' : 'them'} are replaced; undo puts them back.`)),
        h('button', { type: 'button', onclick: async () => {
          if (!(await confirmDialog(`Restyle ${them} to ${name(ws, wg)}?`, 'Restyle'))) return;
          restyleEverything(ws, wg);
          renderPane();
          toast(`${them} restyled`, 'ok', { action: { label: 'Undo', onClick: () => { undo(); if (win) renderPane(); } } });
        } }, 'Restyle')) : null;
      const apart = h('details', { class: 'style-apart', open: !same || curOpts.apart },
        h('summary', {}, icon('chevron_right'), 'Set widgets and menus separately'),
        h('div', { class: 'style-apart-body' },
          group(`New widgets: ${name(ws, wg)}`, newWidgetStylePicker(() => { curOpts.apart = true; renderPane(); })),
          group(`Menus and pop-ups: ${name(ms, mg)}`, menuStylePicker(() => { curOpts.apart = true; renderPane(); }))));
      apart.addEventListener('toggle', () => { curOpts.apart = apart.open; });
      return [
        group('Pick a style', hint(same ? 'New widgets, menus, pop-ups and the lock screen all follow it.' : 'Widgets and menus have different styles right now. Pick one here to use it for both.'), grid, glass),
        restyle,
        apart,
      ];
    },

    screens() {
      const urls = (S.settings.lanAddresses || []).map((ip) => h('div', { class: 'url-big' }, `http://${ip}:${S.settings.port}`));
      const pages = S.dashboard.pages;
      const homeId = pages.some((p) => p.id === S.dashboard.homePage) ? S.dashboard.homePage : (topPages()[0] || pages[0])?.id;
      const home = h('select', {}, ...pagesInOrder().map((p) => h('option', { value: p.id }, pageLabel(p))));
      home.value = homeId;
      home.addEventListener('change', () => { mutate((d) => (d.homePage = home.value), { source: 'settings' }); toast(`“${pageLabel(pages.find((p) => p.id === home.value))}” is now the home page`); });
      const tabs = h('input', { type: 'checkbox', checked: !!S.dashboard.canvas.showTabs });
      tabs.addEventListener('change', () => canvasMut((cv) => (cv.showTabs = tabs.checked)));
      const idle = idleCfg();
      const homeBtn = h('input', { type: 'checkbox', checked: S.dashboard.homeButton !== false });
      homeBtn.addEventListener('change', () => mutate((d) => { if (homeBtn.checked) delete d.homeButton; else d.homeButton = false; }, { source: 'settings' }));
      // what the ☰ menu offers on the screens
      const menuItems = h('div', { class: 'set-menu-items' }, ...OP_MENU.map(([k, label, what]) => {
        const i = h('input', { type: 'checkbox', checked: opMenu(k) });
        i.addEventListener('change', () => mutate((d) => { d.operateMenu = { ...(d.operateMenu || {}), [k]: i.checked }; }, { source: 'settings' }));
        return h('label', { class: 'set-menu-item' }, i, h('span', {}, h('b', {}, label), h('small', {}, what)));
      }));
      const lockDown = () => {
        mutate((d) => { d.operateMenu = Object.fromEntries(OP_MENU.map(([k, , , def]) => [k, def])); }, { source: 'settings' });
        renderPane();
        toast('The ☰ menu is back to the standard lock-down');
      };
      return [
        group('Open the dashboard on a screen',
          urls.length ? h('div', { class: 'set-urls' }, ...urls) : hint('No network address found: is this computer on a network?'),
          hint('On an iPad: open that address in Safari → Share → “Add to Home Screen”, then open it from the home screen for a full-screen dashboard.'),
          h('div', { class: 'row set-actions' }, h('button', { class: 'ib', type: 'button', onclick: () => openScreens() }, icon('devices'), 'See every connected screen'))),
        group('Home page',
          field('Every screen’s home page', home),
          h('label', { class: 'inline-check' }, homeBtn, 'Show the home button on every screen (under ☰)'),
          hint('The home button goes to the home page. You can also right-click a page tab → Make it the home page. If the ☰ menu below offers “Home button switch and home page”, each screen can change both for itself.')),
        group('Page tabs',
          h('label', { class: 'inline-check' }, tabs, 'Show page tabs in Operate mode'),
          hint('They sit along the bottom. If the ☰ menu below offers “Page tab position”, each screen can move them (top, left, right) or hide them for itself.')),
        group('☰ menu on the screens',
          hint('Choose what people using a screen in Operate mode can find in its ☰ menu, e.g. to lock down a wall-mounted iPad. Anything left out follows the settings here: page tabs and the home button as set above, dimming as set in Inactivity screen.'),
          menuItems,
          h('div', { class: 'row set-actions' }, h('button', { type: 'button', onclick: lockDown }, icon('restart_alt'), ' Back to the standard choices')),
          hint('With “Edit dashboard” left out, edit from the dashboard computer (or open the address with ?mode=edit on the end; the edit PIN still applies). Screens already open pick up changes straight away.')),
        group('More for screens',
          h('div', { class: 'set-links' },
            h('button', { class: 'set-link', type: 'button', onclick: () => show('idle') }, icon('bedtime'), h('span', {}, h('b', {}, 'Inactivity screen'), h('small', {}, idle.on ? `On: dims after ${timeLabel(idle.after)}` : 'Off'))),
            h('button', { class: 'set-link', type: 'button', onclick: () => show('lock') }, icon('lock'), h('span', {}, h('b', {}, 'Lock screen'), h('small', {}, 'How a locked screen looks'))),
            h('button', { class: 'set-link', type: 'button', onclick: () => show('pins') }, icon('password'), h('span', {}, h('b', {}, 'PINs'), h('small', {}, (S.locks.pinLength || 0) > 0 ? 'A lock PIN is set' : 'No lock PIN yet'))),
            h('button', { class: 'set-link', type: 'button', onclick: () => show('styles') }, icon('palette'), h('span', {}, h('b', {}, 'Style'), h('small', {}, (SKINS.find((x) => x[0] === menuSkin()) || SKINS.find((x) => x[0] === 'simple'))[1]))))),
      ];
    },

    idle() {
      const p = inactivityPanel({ width: 330 });
      cleanup.push(p.destroy);
      return [p.el];
    },

    lock() {
      const d = lockCfg();
      const clean = () => {
        const out = {};
        for (const k of Object.keys(LOCK_DEFAULTS)) out[k] = d[k];
        out.title = (out.title || '').trim();
        out.message = (out.message || '').trim();
        if (!out.logo) delete out.logo;
        if (!out.bgImage) delete out.bgImage;
        return out;
      };
      let saved = JSON.stringify(clean());
      const persist = () => {
        const out = clean(), j = JSON.stringify(out);
        if (j === saved) return;
        saved = j;
        mutate((dash) => { dash.lockScreen = out; }, { coalesce: 'lock-look', render: false, source: 'settings' });
      };
      // controls: each change shows in the preview and is saved straight away
      const sw = (key, label) => {
        const i = h('input', { type: 'checkbox', checked: !!d[key] });
        i.addEventListener('change', () => { d[key] = i.checked; refresh(); });
        return h('label', { class: 'inline-check' }, i, label);
      };
      const seg = (key, options) => {
        const box = h('div', { class: 'seg' });
        for (const [v, l] of options) {
          box.append(h('button', { type: 'button', class: d[key] === v ? 'active' : '', onclick: (e) => {
            d[key] = v;
            [...box.children].forEach((b) => b.classList.toggle('active', b === e.currentTarget));
            refresh();
          } }, l));
        }
        return box;
      };
      const range = (key, min, max, step, fmt) => {
        const val = h('span', { class: 'slider-val' }, fmt(d[key]));
        const r = h('input', { type: 'range', min, max, step, value: d[key] });
        r.addEventListener('input', () => { d[key] = parseFloat(r.value); val.textContent = fmt(d[key]); refresh(); });
        return h('div', { class: 'row' }, r, val);
      };
      const textIn = (key, placeholder, maxlength) => {
        const i = h('input', { value: d[key] || '', placeholder, maxlength });
        i.addEventListener('input', () => { d[key] = i.value; refresh(); });
        return i;
      };
      // a picture (logo: kept as PNG for see-through edges; background: a JPEG, so it stays small)
      const picture = (key, { label, replace, max, photo }) => {
        const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
        const row = h('div', { class: 'row idd-logo-btns' });
        const draw = () => row.replaceChildren(...[
          d[key] ? h('img', { class: 'idd-logo-thumb' + (photo ? ' photo' : ''), src: d[key], alt: '' }) : null,
          h('button', { type: 'button', class: 'ib', onclick: () => file.click() }, icon('image'), d[key] ? replace : label),
          d[key] ? h('button', { type: 'button', class: 'danger', onclick: () => { d[key] = ''; draw(); refresh(); } }, 'Remove') : null,
          file].filter(Boolean));
        file.addEventListener('change', async () => {
          const f = file.files[0];
          if (!f) return;
          try { d[key] = photo ? await toJpeg(f, max) : await fileToDataURL(f, max); draw(); refresh(); } catch { toast('Could not read that picture', 'error'); }
          file.value = '';
        });
        draw();
        return row;
      };
      const dark = h('div', { class: 'field' }, h('span', {}, 'How dark'), range('dark', 0.1, 0.95, 0.05, (v) => `${Math.round(v * 100)}%`));
      const photo = h('div', { class: 'field' }, h('span', {}, 'Picture'), picture('bgImage', { label: 'Choose a picture…', replace: 'Replace picture…', max: 1600, photo: true }));
      const clockOpts = h('div', { class: 'row idd-clock-opts' },
        seg('hour24', [[false, '12-hour'], [true, '24-hour']]),
        seg('clockSize', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]));
      const logoSize = h('div', { class: 'field' }, h('span', {}, 'Logo size'), range('logoSize', 5, 40, 1, (v) => `${Math.round(v)}%`));
      const sec = (title, ...kids) => h('div', { class: 'idd-sec' }, h('div', { class: 'idd-sub' }, title), ...kids);
      const opts = h('div', { class: 'idd-opts' },
        sec('Background',
          seg('bg', [['blur', 'Blurred page'], ['dim', 'Dimmed page'], ['black', 'Black'], ['image', 'Picture']]),
          dark, photo),
        sec('Show',
          h('div', { class: 'idd-line' }, sw('clock', 'Clock'), clockOpts),
          sw('date', 'Date'),
          sw('padlock', 'Padlock'),
          sw('lockedAt', 'When it was locked (“Locked at 9:41 PM”)'),
          h('div', { class: 'field' }, h('span', {}, 'Logo'), picture('logo', { label: 'Add a logo…', replace: 'Replace logo…', max: 800 })), logoSize),
        sec('Words',
          field('Title', textIn('title', 'Screen locked', 60)),
          field('Message', textIn('message', 'Enter the PIN to use the dashboard', 120)),
          hint('Leave them blank for the standard words. The message is a good place for who to ask, e.g. “Ask the tech director for the code”.')),
        sec('Keypad',
          seg('keypad', [['right', 'On the right'], ['left', 'On the left'], ['below', 'Underneath']]),
          sw('letters', 'Letters under the numbers (ABC, DEF…)'),
          hint('On a screen held upright the keypad always goes underneath.')),
        h('div', { class: 'row set-actions' }, h('button', { type: 'button', onclick: () => {
          for (const k of Object.keys(LOCK_DEFAULTS)) d[k] = LOCK_DEFAULTS[k];
          persist();
          renderPane();
          toast('The lock screen is back to the standard look');
        } }, icon('restart_alt'), ' Back to the standard look')));

      // the preview: this page with the real lock screen on top, at the canvas's size, scaled down
      const c = S.dashboard.canvas;
      const W = 330;
      const { box } = pagePreview(currentPage().id, c.width, c.height, W);
      box.classList.add('idd-screen');
      const H = parseFloat(box.style.height) || W * c.height / c.width;
      const k = Math.min(W / c.width, H / c.height);
      const stage = h('div', { class: 'lk-mini-stage', style: { width: c.width + 'px', height: c.height + 'px', transform: `translate(${(W - c.width * k) / 2}px, ${(H - c.height * k) / 2}px) scale(${k})` } });
      box.append(h('div', { class: ['id-holder', 'in-prev', ...menuSkinClasses()].join(' ') }, stage));
      let view = null;
      const drawView = () => {
        view = lockView({ animate: false, mini: true, pinLength: S.locks.pinLength || 4, onSubmit: () => {}, cfg: { ...d } });
        view.el.classList.add('show');
        stage.replaceChildren(view.el);
      };
      function refresh() {
        dark.classList.toggle('hidden', !['dim', 'image'].includes(d.bg));
        photo.classList.toggle('hidden', d.bg !== 'image');
        clockOpts.classList.toggle('off', !d.clock);
        logoSize.classList.toggle('hidden', !d.logo);
        drawView();
        persist();
      }
      refresh();
      const timer = setInterval(() => view?.tick(), 5000);
      cleanup.push(() => clearInterval(timer));
      const n = S.locks.pinLength || 0;
      const skinName = (SKINS.find((x) => x[0] === menuSkin()) || SKINS.find((x) => x[0] === 'simple'))[1] + (menuSkin() === 'glass' ? ` (${menuGlass() === 'clear' ? 'Clear' : 'Regular'})` : '');
      const left = h('div', { class: 'idd-left', style: { width: W + 'px' } }, box,
        h('button', { type: 'button', class: 'ib idd-try', onclick: () => previewLockScreen(menuSkinClasses(), { ...d }) }, icon('fullscreen'), 'Preview full screen'),
        hint(`It wears your style (${skinName}). `, goto('styles', 'Change the style')));
      return [
        n ? null : h('div', { class: 'set-note warn' }, icon('lock_open'), h('span', {}, 'Screens can’t be locked until there’s a lock PIN: ', goto('pins', 'set one in PINs'), '.')),
        h('div', { class: 'idd' }, h('div', { class: 'idd-cols' }, left, opts)),
        hint('Lock screens from a screen’s ☰ menu, the Screens panel, a button’s “Lock / unlock screens” action, Automation or Companion. Locked screens that are showing update straight away when you change this.'),
      ];
    },

    pins() {
      const n = S.locks.pinLength || 0;
      return [
        group('Lock PIN',
          h('div', { class: 'set-status' + (n ? ' ok' : '') }, icon(n ? 'lock' : 'lock_open'),
            h('div', {}, h('b', {}, n ? `A ${n}-digit lock PIN is set` : 'No lock PIN yet'), h('div', { class: 'small muted' }, n ? 'Locked screens ask for it before anyone can use them.' : 'Screens can’t be locked until there is one.'))),
          h('div', { class: 'row set-actions' }, h('button', { class: 'ib', type: 'button', onclick: async () => { await lockPinDialog(); renderPane(); } }, icon('dialpad'), n ? 'Change or turn off the lock PIN…' : 'Set a lock PIN…')),
          hint('4 to 8 digits. You can set or change it from any device (changing it asks for the current one first), or from a screen’s ☰ menu → Screen lock. How the lock screen looks is in ', goto('lock', 'Lock screen'), '.')),
        group('Edit PIN', computerNote(),
          field('Edit PIN for other devices', compInput('editPin', { placeholder: !local && S.settings.hasPin ? 'A PIN is set' : 'No PIN: anyone on the network can edit', autocomplete: 'off' })),
          hint('Other devices on the network must type it before they can switch to Edit mode. The dashboard computer itself never needs it.')),
      ];
    },

    ndi() {
      const state = h('div', { class: 'set-status' }, h('span', { class: 'status-dot' }), h('div', {}, h('b', {}, 'Checking NDI…')));
      api('/api/ndi/status').then((n) => {
        state.classList.toggle('ok', !!n.library);
        state.replaceChildren(h('span', { class: 'status-dot' + (n.library ? ' ok' : '') }),
          h('div', {}, h('b', {}, n.library ? `NDI is ready: ${n.sources.length - 1} source${n.sources.length - 1 === 1 ? '' : 's'} found` : 'The NDI runtime wasn’t found'),
            h('div', { class: 'small muted' }, n.library || 'Install the free “NDI SDK for Apple” (or NDI Tools) from ndi.video, then reopen Settings.')));
      }).catch(() => state.replaceChildren(h('span', { class: 'status-dot' }), h('div', {}, h('b', {}, 'Couldn’t check NDI'))));
      return [
        state,
        group('NDI runtime', computerNote(),
          field('NDI library (libndi.dylib)', compInput('ndiLibrary', { placeholder: 'find it automatically' })),
          hint('Leave it blank to find it automatically. NDI video widgets show a source’s picture; pick the source on the widget itself.')),
      ];
    },

    backup() {
      const importFile = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
      importFile.onchange = async () => {
        const f = importFile.files[0];
        if (!f) return;
        try {
          const d = JSON.parse(await f.text());
          if (!Array.isArray(d.pages)) throw new Error('Not a Booth Dashboard file');
          if (!(await confirmDialog('Replace the whole dashboard with this file? (Export first if you might want it back.)', 'Replace', true))) return;
          mutate((cur) => { Object.keys(cur).forEach((k) => delete cur[k]); Object.assign(cur, d); });
          setPage(S.dashboard.pages[0].id);
          toast('Dashboard imported');
        } catch (e) { toast('Import failed: ' + e.message, 'error'); }
        importFile.value = '';
      };
      return [
        group('Back up and restore',
          h('div', { class: 'row set-actions' },
            h('button', { class: 'ib', type: 'button', onclick: () => {
              const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(S.dashboard, null, 2)], { type: 'application/json' })), download: `booth-dashboard-${new Date().toISOString().slice(0, 10)}.json` });
              a.click();
            } }, icon('download'), 'Export dashboard'),
            h('button', { class: 'ib', type: 'button', onclick: () => importFile.click() }, icon('upload'), 'Import dashboard'), importFile),
          hint('Your dashboard is saved automatically in the “data” folder, with rolling backups in data/backups. Export saves a copy you can keep or move to another computer.')),
        group('Network', computerNote(),
          field('Dashboard port (needs a restart)', compInput('port', { type: 'number' })),
          hint(`The port screens use to open the dashboard (now ${S.settings.port}). After changing it, restart Booth Dashboard and open the new address on each iPad.`)),
      ];
    },
    updates() {
      return [updatesPanel({ group, hint, local, cleanup })];
    },
  };

  // ---- the window
  const nav = h('nav', { class: 'set-nav' });
  const search = h('input', { type: 'search', class: 'set-search', placeholder: 'Search settings', 'aria-label': 'Search settings' });
  const list = h('div', { class: 'set-topics' });
  const pane = h('div', { class: 'set-pane' });
  nav.append(h('div', { class: 'set-search-wrap' }, icon('search'), search), list);
  for (const [key, title, ic, sub] of TOPICS) {
    if (TOPIC_GROUPS[key]) list.append(h('div', { class: 'set-nav-label' }, TOPIC_GROUPS[key]));
    list.append(h('button', { type: 'button', class: 'set-topic', 'data-key': key, onclick: () => show(key) },
      icon(ic), h('span', {}, h('b', {}, title), h('small', {}, sub))));
  }
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    let first = null;
    for (const b of list.querySelectorAll('.set-nav-label')) b.classList.toggle('hidden', !!q);
    for (const b of list.querySelectorAll('.set-topic')) {
      const t = TOPICS.find(([k]) => k === b.dataset.key);
      const hit = !q || q.split(/\s+/).every((w) => `${t[1]} ${t[3]} ${t[4]}`.toLowerCase().includes(w));
      b.classList.toggle('hidden', !hit);
      if (hit && !first) first = t[0];
    }
    if (first && list.querySelector(`[data-key="${cur}"]`).classList.contains('hidden')) show(first);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const b = [...list.querySelectorAll('.set-topic')].find((x) => !x.classList.contains('hidden')); if (b) show(b.dataset.key); }
  });

  function renderPane() {
    for (const f of cleanup) f();
    cleanup = [];
    const t = TOPICS.find(([k]) => k === cur);
    const top = pane.scrollTop;
    pane.replaceChildren(h('div', { class: 'set-head' }, icon(t[2]), h('div', {}, h('h2', {}, t[1]), h('div', { class: 'muted small' }, t[3]))), ...BUILD[cur]().filter(Boolean));
    pane.scrollTop = pane._topic === cur ? top : 0;
    pane._topic = cur;
    for (const b of list.querySelectorAll('.set-topic')) b.classList.toggle('active', b.dataset.key === cur);
  }
  function show(topic, opts = {}) {
    if (topic && TOPICS.some(([k]) => k === topic)) cur = topic;
    curOpts = opts || {};
    ls.set('settingsTopic', cur);
    renderPane();
  }

  // the footer: Close, and (for the computer's settings) Undo / Save changes
  const unsaved = h('span', { class: 'set-unsaved' }, icon('edit_note'), 'Unsaved changes to this computer’s settings');
  const undoBtn = h('button', { type: 'button', onclick: () => { for (const k of Object.keys(draft)) delete draft[k]; drawBar(); renderPane(); } }, 'Undo changes');
  const saveBtn = h('button', { type: 'button', class: 'primary', onclick: () => saveComputer() }, 'Save changes');
  function drawBar() { for (const el of [unsaved, undoBtn, saveBtn]) el.classList.toggle('hidden', !dirty()); }

  const redrawLock = () => { if (cur === 'pins' || cur === 'screens') renderPane(); };
  bus.on('locks', redrawLock);
  const m = modal({
    title: 'Settings',
    wide: true,
    cls: 'settings-modal',
    body: h('div', { class: 'set-wrap' }, nav, pane),
    buttons: [{ label: 'Close' }],
    onClose: () => {
      for (const f of cleanup) f();
      bus.off('locks', redrawLock);
      win = null;
      if (dirty()) {
        const keep = bodyOf(draft);
        confirmDialog('You changed some of this computer’s settings without saving. Save them now?', 'Save').then(async (ok) => {
          if (!ok) return;
          try { const r = await api('/api/settings', { method: 'PUT', body: keep }); S.settings = r.settings; toast('Settings saved'); } catch (e) { toast(e.message, 'error'); }
        });
      }
    },
  });
  const foot = m.el.querySelector('.modal-foot');
  foot.prepend(unsaved, undoBtn, saveBtn);
  drawBar();
  win = { show };
  show(cur, opts);
}
