// "Add to Home Screen" on iPad and iPhone. A dashboard opened from the Home Screen runs full screen, with
// no Safari bars, under the Booth Dashboard icon. iOS has no button a page can press for this, so this shows
// the steps: once by itself (Operate mode, in Safari, not already a Home Screen app), and whenever the ☰
// menu's Full screen is tapped on iOS (where a page can't go full screen any other way).
import { S, ls, isLocked } from './state.js';
import { h, modal } from './ui.js';

const LATER_DAYS = 3; // "Not now" asks again after this many days

/** An iPad or iPhone. iPadOS Safari says it's a Mac, so a Mac with a touch screen counts as an iPad. */
export function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
/** Already opened from the Home Screen (or otherwise running as an app). */
export function isHomeScreenApp() {
  return !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches);
}

// Apple's Share symbol, redrawn: a box with an arrow coming up out of it
const SHARE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 9.5H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1.5"/><path d="M12 14V3.5M8.5 7 12 3.5 15.5 7"/></svg>';
const ADD_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/></svg>';

let open = null;

/** Show the steps. auto: the pop-up that comes up by itself (it offers "Not now"). */
export function showAddToHomeScreen({ auto = false } = {}) {
  if (open) return open;
  const step = (n, ...kids) => h('li', { class: 'a2hs-step' }, h('span', { class: 'a2hs-n' }, String(n)), h('span', {}, ...kids));
  const body = h('div', { class: 'a2hs' },
    h('div', { class: 'a2hs-top' },
      h('img', { class: 'a2hs-icon', src: '/apple-touch-icon.png?v=3', alt: '' }),
      h('div', {},
        h('b', { class: 'a2hs-title' }, 'Add Booth Dashboard to your Home Screen'),
        h('div', { class: 'a2hs-sub' }, 'It opens full screen with no browser bars, straight to this dashboard.'))),
    h('ol', { class: 'a2hs-steps' },
      step(1, 'Tap ', h('span', { class: 'a2hs-glyph', html: SHARE_ICON }), h('b', {}, ' Share'), ' in Safari’s toolbar (top right on iPad).'),
      step(2, 'Scroll down and tap ', h('span', { class: 'a2hs-glyph', html: ADD_ICON }), h('b', {}, ' Add to Home Screen'), ', then ', h('b', {}, 'Add'), '.'),
      step(3, 'Open ', h('b', {}, 'Booth'), ' from the Home Screen. It remembers this screen’s name and settings.')),
    !isIOS() ? h('div', { class: 'hint keep' }, 'This is for iPads and iPhones. On other devices, use the browser’s own “Install” or “Add to Home screen” option.') : null);
  const done = () => ls.set('a2hsDone', true);
  const buttons = auto
    ? [{ label: 'Not now', onClick: () => ls.set('a2hsLater', Date.now()) }, { label: 'Got it', cls: 'primary', onClick: done }]
    : [{ label: 'Got it', cls: 'primary', onClick: done }];
  open = modal({ title: auto ? null : 'Add to Home Screen', body, buttons, cls: 'a2hs-modal', onClose: () => { open = null; if (auto && !ls.get('a2hsDone', false)) ls.set('a2hsLater', Math.max(ls.get('a2hsLater', 0), Date.now() - 1000)); } });
  return open;
}

/** Offer the steps once, by itself: an iPad or iPhone, in Operate mode, not already a Home Screen app. */
export function maybeOfferAddToHomeScreen() {
  if (!isIOS() || isHomeScreenApp() || ls.get('a2hsDone', false)) return;
  if (Date.now() - ls.get('a2hsLater', 0) < LATER_DAYS * 86400000) return;
  setTimeout(() => {
    // not over a locked screen, in Edit mode, or on top of another pop-up
    if (S.mode !== 'operate' || isLocked() || document.querySelector('.modal-back')) return;
    showAddToHomeScreen({ auto: true });
  }, 2500);
}
