// Screen lock: a locked screen is covered (in Operate mode) by a lock screen with a clock and a PIN
// keypad until someone types the lock PIN. The server keeps which screens are locked (S.locks) and
// checks the PIN, so reloading the page doesn't get round it. Also: the "Set / change lock PIN" flow,
// and the helpers the editor, the ☰ menu and dashboard buttons use to lock / unlock screens.
import { S, bus, api, toast, device, isLocked, ls } from './state.js';
import { h, modal, confirmDialog } from './ui.js';

const LETTERS = ['', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ'];
const svg = (tag, attrs, ...kids) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};

/** The padlock: the shackle is its own group so it can drop shut and spring open. */
export function padlock(cls = '') {
  return svg('svg', { viewBox: '0 0 64 64', class: 'lk-lock ' + cls, 'aria-hidden': 'true' },
    svg('g', { class: 'lk-shackle' }, svg('path', { d: 'M21 31 V21 a11 11 0 0 1 22 0 V31', fill: 'none', stroke: 'currentColor', 'stroke-width': '6', 'stroke-linecap': 'round' })),
    svg('g', { class: 'lk-body' },
      svg('rect', { x: '11', y: '28', width: '42', height: '31', rx: '9', fill: 'currentColor' }),
      svg('circle', { cx: '32', cy: '41.5', r: '4.2', class: 'lk-keyhole' }),
      svg('rect', { x: '30.4', y: '42', width: '3.2', height: '8.5', rx: '1.6', class: 'lk-keyhole' })));
}

// ---------------------------------------------------------------- PIN keypad
/**
 * A phone-style number pad with dots. length: a fixed PIN length (submits by itself when full);
 * 0 = 4–8 digits with an OK key. onSubmit(pin) is awaited; it calls pad.fail(err) / pad.ok().
 */
function pinPad({ length = 0, min = 4, max = 8, onSubmit }) {
  let val = '', busy = false, waitTimer = null, waitUntil = 0;
  const cap = () => length || max;
  const dots = h('div', { class: 'pp-dots' });
  const msg = h('div', { class: 'pp-msg' });
  const drawDots = () => {
    const n = length || Math.max(min, val.length);
    while (dots.children.length < n) dots.append(h('span', { class: 'pp-dot' }));
    while (dots.children.length > n) dots.lastChild.remove();
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < val.length));
    if (okKey) okKey.disabled = val.length < min;
  };
  // Keys react the moment a finger touches them (not on "click"): iPads swallow the second of two quick
  // taps as a double-tap, and a clicked button keeps focus and shows an outline. No focus is taken here.
  const tap = (btn, fn) => {
    btn.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || btn.disabled) return;
      e.preventDefault();
      btn.classList.remove('down');
      void btn.offsetWidth;
      btn.classList.add('down');
      clearTimeout(btn._t);
      btn._t = setTimeout(() => btn.classList.remove('down'), 140);
      fn();
    });
    btn.addEventListener('click', (e) => { if (e.detail === 0) fn(); }); // keyboard (Space / Enter on a focused key)
    return btn;
  };
  const key = (d, i) => tap(h('button', { class: 'pp-key', type: 'button', tabindex: -1, style: `--i:${i}`, 'aria-label': d },
    h('span', { class: 'pp-num' }, d), h('span', { class: 'pp-abc' }, LETTERS[+d - 1] || '')), () => press(d));
  const okKey = length ? null : tap(h('button', { class: 'pp-key pp-fn pp-ok', type: 'button', tabindex: -1, style: '--i:9', title: 'OK' }, h('span', { class: 'material-icons' }, 'check')), () => submit());
  const back = tap(h('button', { class: 'pp-key pp-fn', type: 'button', tabindex: -1, style: '--i:11', title: 'Delete' }, h('span', { class: 'material-icons' }, 'backspace')), () => del());
  const keys = h('div', { class: 'pp-keys' },
    ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(key),
    okKey || h('span', { class: 'pp-gap' }), key('0', 10), back);
  const el = h('div', { class: 'pp' }, dots, msg, keys);
  const setDisabled = (on) => keys.querySelectorAll('button').forEach((b) => (b.disabled = on || (b === okKey && val.length < min)));

  function press(d) {
    if (busy || waitUntil > Date.now() || val.length >= cap()) return;
    msg.textContent = '';
    dots.classList.remove('bad');
    val += d;
    drawDots();
    dots.lastElementChild && dots.children[val.length - 1]?.animate([{ transform: 'scale(.6)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
    if (length && val.length === length) setTimeout(submit, 120); // let the last dot fill first
  }
  function del() {
    if (busy || !val) return;
    val = val.slice(0, -1);
    drawDots();
  }
  async function submit() {
    if (busy || waitUntil > Date.now() || val.length < (length || min)) return;
    busy = true;
    try { await onSubmit(val); } finally { busy = false; }
  }
  const pad = {
    el,
    fail(err) {
      msg.textContent = err?.message || 'Wrong PIN';
      dots.classList.remove('shake');
      void dots.offsetWidth; // restart the shake
      dots.classList.add('shake', 'bad');
      setTimeout(() => { val = ''; drawDots(); dots.classList.remove('shake'); }, 520);
      const wait = +err?.data?.wait || 0;
      if (wait > 0) pad.wait(wait);
    },
    ok() { dots.classList.add('good'); },
    wait(sec) {
      waitUntil = Date.now() + sec * 1000;
      setDisabled(true);
      clearInterval(waitTimer);
      const tick = () => {
        const left = Math.ceil((waitUntil - Date.now()) / 1000);
        if (left <= 0) { clearInterval(waitTimer); setDisabled(false); msg.textContent = ''; dots.classList.remove('bad'); return; }
        msg.textContent = `Too many tries — try again in ${left} s`;
      };
      tick();
      waitTimer = setInterval(tick, 500);
    },
    /** Keyboard: digits, Backspace, Enter. Returns true if it used the key. */
    handleKey(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (/^[0-9]$/.test(e.key)) { press(e.key); return true; }
      if (e.key === 'Backspace') { del(); return true; }
      if (e.key === 'Enter') { submit(); return true; }
      return false;
    },
    setLength(n) { if (n && n !== length) { length = n; val = ''; drawDots(); } },
    destroy() { clearInterval(waitTimer); },
  };
  drawDots();
  return pad;
}

// ---------------------------------------------------------------- the lock screen
let overlay = null, pad = null, clockTimer = null, overlayKey = '';
const bootedAt = performance.now();

function localUnlock() {
  // the server has unlocked us; mirror it now so nothing re-covers the screen before its update arrives
  const l = S.locks;
  l.devices = l.devices.filter((d) => d !== device.id);
  if (l.all && !l.except.includes(device.id)) l.except = [...l.except, device.id];
  ls.set('locks', l);
}

// ---------------------------------------------------------------- how it looks (Settings → Lock screen)
const localUses24h = (() => {
  try { return /^h2[34]$/.test(new Intl.DateTimeFormat([], { hour: 'numeric' }).resolvedOptions().hourCycle || ''); } catch { return false; }
})();
export const LOCK_DEFAULTS = {
  bg: 'blur', dark: 0.6, bgImage: '', // blur (the Menus & pop-ups style's own) / dim / black / image; how dark (dim, image)
  clock: true, clockSize: 'm', hour24: localUses24h, date: true,
  padlock: true, logo: '', logoSize: 12,
  title: '', message: '', lockedAt: true, // blank title / message: the standard words
  letters: true, keypad: 'right', // ABC under the digits; where the keypad goes (right / left / below)
};
/** The dashboard's lock screen look with the defaults filled in. */
export function lockCfg(raw = S.dashboard?.lockScreen) {
  const c = { ...LOCK_DEFAULTS, ...(raw || {}) };
  if (!['blur', 'dim', 'black', 'image'].includes(c.bg)) c.bg = 'blur';
  if (!['right', 'left', 'below'].includes(c.keypad)) c.keypad = 'right';
  if (!['s', 'm', 'l'].includes(c.clockSize)) c.clockSize = 'm';
  return c;
}

/**
 * The lock screen itself: clock, padlock and keypad, as the settings c say. mini: Settings' miniature;
 * preview: shows a sample "Locked at". Returns { el, pad, tick } (tick refreshes the clock).
 */
export function lockView({ animate, pinLength, onSubmit, sub = null, preview = false, mini = false, cfg = lockCfg() }) {
  const c = cfg;
  const time = c.clock ? h('div', { class: 'lk-clock' }) : null;
  const date = c.date ? h('div', { class: 'lk-date' }) : null;
  const at = c.lockedAt ? h('div', { class: 'lk-at' }) : null;
  const hm = { hour: 'numeric', minute: '2-digit', hour12: !c.hour24 };
  const fmt = new Intl.DateTimeFormat([], hm);
  const tick = () => {
    const d = new Date();
    if (time) time.textContent = fmt.formatToParts(d).filter((x) => x.type !== 'dayPeriod').map((x) => x.value).join('').trim(); // no AM / PM, like an iPad
    if (date) date.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    if (at) at.textContent = preview || mini ? `Locked at ${d.toLocaleTimeString([], hm)}` : S.locks.at ? `Locked at ${new Date(S.locks.at).toLocaleTimeString([], hm)}` : '';
  };
  tick();
  const p = pinPad({ length: pinLength, onSubmit });
  const dark = Math.max(0.1, Math.min(0.95, +c.dark || LOCK_DEFAULTS.dark));
  const bg = c.bg === 'image' && !c.bgImage ? 'dim' : c.bg; // a picture background with no picture yet: dimmed page
  const lkBg = h('div', { class: 'lk-bg' });
  if (bg === 'image') lkBg.style.backgroundImage = `linear-gradient(rgba(0,0,0,${dark}), rgba(0,0,0,${dark})), url("${c.bgImage}")`;
  const content = h('div', { class: 'lk-content' },
    h('div', { class: 'lk-side' },
      c.logo ? h('img', { class: 'lk-logo', src: c.logo, alt: '', draggable: false, style: `--logo:${+c.logoSize || LOCK_DEFAULTS.logoSize}` }) : null,
      time, date,
      c.padlock ? h('div', { class: 'lk-icon' }, padlock()) : null,
      h('div', { class: 'lk-title' + (c.padlock ? '' : ' no-icon') }, (c.title || '').trim() || 'Screen locked'),
      h('div', { class: 'lk-sub' }, sub || (c.message || '').trim() || (pinLength ? 'Enter the PIN to use the dashboard' : 'Tap OK to unlock')),
      at),
    p.el);
  const el = h('div', {
    class: `lock-screen bg-${bg} clock-${c.clockSize} keys-${c.keypad}` + (c.letters ? '' : ' no-letters') + (animate ? '' : ' instant') + (mini ? ' lk-mini' : ''),
    style: `--lk-dark:${dark}`,
    role: mini ? null : 'dialog', 'aria-modal': mini ? null : 'true', 'aria-label': preview ? 'Lock screen preview' : 'Screen locked',
  },
  lkBg,
  content);
  // too much to fit (a big clock and logo, the keypad underneath on a short screen): shrink it to fit
  const fit = () => {
    const W = el.clientWidth, H = el.clientHeight;
    if (W < 50 || H < 50) return; // not on screen (yet, or any more)
    const cw = content.offsetWidth, ch = content.offsetHeight;
    const k = Math.min(1, (H - 12) / ch, (W - 12) / cw);
    el.style.setProperty('--lk-fit', k < 0.995 ? k.toFixed(3) : '1');
    // something too big for the screen gets lined up from its top: move it back to the middle
    el.style.setProperty('--lk-dx', `${Math.round(W / 2 - (content.offsetLeft + cw / 2))}px`);
    el.style.setProperty('--lk-dy', `${Math.round(H / 2 - (content.offsetTop + ch / 2))}px`);
  };
  const ro = new ResizeObserver(fit);
  ro.observe(el);
  ro.observe(content);
  return { el, pad: p, tick };
}


function showLock(animate) {
  overlay?.remove();
  document.getElementById('op-menu')?.classList.add('hidden');
  document.activeElement?.blur?.();
  const cfg = lockCfg();
  overlayKey = JSON.stringify(cfg);
  const view = lockView({
    animate,
    cfg,
    pinLength: S.locks.pinLength || 0,
    onSubmit: async (pin) => {
      try {
        await api('/api/screens/unlock', { method: 'POST', body: { device: device.id, client: S.clientId, pin } });
        pad.ok();
        localUnlock();
        playUnlock();
      } catch (e) {
        pad.fail(e);
        overlay?.classList.remove('denied');
        void overlay?.offsetWidth;
        overlay?.classList.add('denied');
      }
    },
  });
  pad = view.pad;
  clearInterval(clockTimer);
  clockTimer = setInterval(view.tick, 5000);
  overlay = view.el;
  document.body.append(overlay);
  void overlay.offsetWidth; // start the transitions from the hidden state
  overlay.classList.add('show');
}

function playUnlock() {
  if (!overlay || overlay.classList.contains('unlocking')) return;
  const el = overlay;
  el.classList.add('unlocking');
  setTimeout(() => el.classList.add('leaving'), 430);
  setTimeout(() => { el.remove(); if (overlay === el) { overlay = null; pad?.destroy(); pad = null; clearInterval(clockTimer); } }, 1000);
}

/**
 * Show the lock screen in a menu skin (classes from menuSkinClasses) without locking anything, so the
 * style can be judged from Edit mode. Any PIN opens it (with the real unlock animation); so do Esc and ✕.
 */
export function previewLockScreen(classes = [], cfg = lockCfg()) {
  if (overlay || document.querySelector('.lk-preview')) return;
  const holder = h('div', { class: ['lk-preview', ...classes].join(' ') });
  let done = false, timer = null;
  const close = (opened) => {
    if (done) return;
    done = true;
    clearInterval(timer);
    window.removeEventListener('keydown', onKey, true);
    const el = view.el;
    if (opened) { el.classList.add('unlocking'); setTimeout(() => el.classList.add('leaving'), 430); } else el.classList.add('leaving');
    setTimeout(() => { holder.remove(); view.pad.destroy(); }, opened ? 1000 : 600);
  };
  const view = lockView({
    animate: true, preview: true, pinLength: S.locks.pinLength || 4, cfg,
    onSubmit: async () => { view.pad.ok(); close(true); },
  });
  timer = setInterval(view.tick, 5000);
  view.el.append(h('div', { class: 'lk-preview-tag' }, 'Preview: type any PIN to see it open'));
  view.el.append(h('button', { class: 'lk-preview-close', type: 'button', onclick: () => close(false) }, h('span', { class: 'material-icons' }, 'close'), 'Close preview'));
  const onKey = (e) => {
    if (e.key === 'Escape') close(false); else view.pad.handleKey(e);
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);
  holder.append(view.el);
  document.body.append(holder);
  void view.el.offsetWidth;
  view.el.classList.add('show');
}

/** The lock screen showing on this screen now (not a preview, and not on its way out), or null. */
export function lockOverlay() {
  return overlay && !overlay.classList.contains('leaving') && !overlay.classList.contains('unlocking') ? overlay : null;
}

/** Cover or uncover this screen to match the lock state and mode. */
export function syncLock() {
  const want = S.mode === 'operate' && isLocked();
  const leaving = overlay && (overlay.classList.contains('unlocking') || overlay.classList.contains('leaving'));
  if (want && (!overlay || leaving)) showLock(performance.now() - bootedAt > 1500);
  else if (!want && overlay && !leaving) {
    if (!isLocked()) playUnlock(); // unlocked from somewhere else: show it opening
    else { overlay.remove(); overlay = null; pad?.destroy(); pad = null; } // switched to Edit mode
  } else if (want && overlay && pad && !leaving) {
    if (JSON.stringify(lockCfg()) !== overlayKey) showLock(false); // Settings → Lock screen changed: redraw it
    else pad.setLength(S.locks.pinLength || 0);
  }
}
bus.on('locks', syncLock);

// while locked, the keyboard only types the PIN (no shortcuts round the lock)
window.addEventListener('keydown', (e) => {
  if (!overlay || overlay.classList.contains('leaving') || S.idle) return; // (the inactivity screen takes the key that wakes it)
  pad?.handleKey(e);
  e.preventDefault();
  e.stopPropagation();
}, true);

// ---------------------------------------------------------------- set / change the lock PIN
/** Step-by-step: current PIN (if there is one), new PIN, again. Resolves true if it changed. */
export function lockPinDialog() {
  return new Promise((resolve) => {
    const has = (S.locks.pinLength || 0) > 0;
    const local = !!S.settings?.isLocal;
    let current = '', first = '', changed = false, p = null;
    const title = h('div', { class: 'lkd-title' }), sub = h('div', { class: 'lkd-sub' });
    const holder = h('div', { class: 'lkd-pad' });
    const extra = h('div', { class: 'lkd-extra' });
    const icon = h('div', { class: 'lkd-icon' }, padlock());
    const finish = (ok) => { changed = ok; m.close(); };
    const step = (name) => {
      p?.destroy();
      extra.innerHTML = '';
      if (name === 'current') {
        title.textContent = 'Enter the current lock PIN';
        sub.textContent = 'Before you change it';
        p = pinPad({ length: S.locks.pinLength, onSubmit: async (pin) => {
          try { await api('/api/lockpin', { method: 'POST', body: { current: pin, check: true } }); current = pin; step('new'); } catch (e) { p.fail(e); }
        } });
      } else if (name === 'new') {
        title.textContent = has ? 'Choose a new lock PIN' : 'Choose a lock PIN';
        sub.textContent = '4 to 8 digits — a locked screen asks for it';
        p = pinPad({ onSubmit: async (pin) => { first = pin; step('again'); } });
        if (has) extra.append(h('button', { class: 'lkd-off', onclick: async () => {
          if (!(await confirmDialog('Turn off screen lock? Any locked screens unlock straight away.', 'Turn off', true))) return;
          try { await api('/api/lockpin', { method: 'POST', body: { current, pin: '' } }); toast('Screen lock turned off'); finish(true); } catch (e) { toast(e.message, 'error'); }
        } }, h('span', { class: 'material-icons' }, 'lock_open'), 'Turn off screen lock'));
      } else {
        title.textContent = 'Type it again';
        sub.textContent = 'To make sure';
        p = pinPad({ length: first.length, onSubmit: async (pin) => {
          if (pin !== first) { p.fail({ message: 'Those didn’t match — start again' }); setTimeout(() => step('new'), 950); return; }
          try {
            await api('/api/lockpin', { method: 'POST', body: { current, pin } });
            p.ok();
            icon.classList.add('saved');
            toast(has ? 'Lock PIN changed' : 'Lock PIN set');
            setTimeout(() => finish(true), 450);
          } catch (e) { p.fail(e); }
        } });
      }
      holder.replaceChildren(p.el);
      holder.animate([{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
    };
    const onKey = (e) => {
      if (e.target.closest?.('input, textarea, select')) return;
      if (p?.handleKey(e)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    const m = modal({
      title: has ? 'Change the lock PIN' : 'Set a lock PIN',
      body: h('div', { class: 'lkd' }, icon, title, sub, holder, extra),
      cls: 'lk-modal',
      onClose: () => { p?.destroy(); window.removeEventListener('keydown', onKey, true); resolve(changed); },
    });
    step(has && !local ? 'current' : 'new');
  });
}

// ---------------------------------------------------------------- lock / unlock
/**
 * Lock or unlock screens from the editor or the ☰ menu. target: 'all', 'others' or a device id;
 * on: true, false or 'toggle'. Offers to set a lock PIN first if there isn't one.
 */
export async function lockScreens(target, on) {
  if (on !== false && !(S.locks.pinLength > 0)) {
    if (!(await lockPinDialog())) return false;
  }
  try {
    return await api('/api/screens/lock', { method: 'POST', body: { screen: target, lock: on, client: S.clientId, device: device.id } });
  } catch (e) { toast(e.message, 'error'); return false; }
}

/** A dashboard button's "Lock / unlock screens" action. */
export async function runLockAction(a) {
  const target = !a.screen || a.screen === 'this' ? device.id : a.screen;
  const on = a.lockMode === 'unlock' ? false : a.lockMode === 'toggle' ? 'toggle' : true;
  try {
    await api('/api/screens/lock', { method: 'POST', body: { screen: target, lock: on, client: S.clientId, device: device.id } });
  } catch (e) { toast(e.message, 'error'); }
}
