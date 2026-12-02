// A screen that's locked and inactive: the inactivity screen and the lock screen morph into each other
// instead of one fading over the other. What both have (clock, date, logo, title) flies to where it is
// on the other screen, resizing and cross-fading on the way; the wake-up message turns into the lock
// screen's message and the little "Locked" padlock into the big one (and back); the keypad pops in from
// its middle key outwards (and pops away when the screen dims). Web Animations only; idle.js decides
// when (never for previews, or when the iPad is set to Reduce Motion).

const WAKE = 560; // inactive → lock screen: quick, someone's waiting to type
const SLEEP = 900; // lock screen → inactive: calm
const EASE = 'cubic-bezier(.25, .9, .25, 1)'; // waking: quick off the mark, settling gently
const CALM = 'cubic-bezier(.45, .05, .2, 1)'; // dimming: eases out and in

/** Where el is on screen, and how much its parents scale it (so a move can be undone in its own units). */
function box(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, a: el.offsetWidth ? r.width / el.offsetWidth : 1 };
}
const shown = (el) => !!el && el.getBoundingClientRect().width > 0;
/** The transform that puts an element at box b over box t (centres matched, scaled by height). */
function over(b, t) {
  const s = Math.max(0.15, Math.min(6, t.h / b.h));
  return `translate(${(t.x - b.x) / b.a}px, ${(t.y - b.y) / b.a}px) scale(${s})`;
}
const blur = (on, text) => (text ? { filter: on ? 'blur(5px)' : 'blur(0px)' } : {});
/**
 * Keep an element's own transform under the animation's. The wake-up pill, for one, is centred by its CSS
 * (translate(-50%, 0)); an animation that set just "translateY(8px)" would throw that away and slide it half
 * its width to the right until the animation ended, then snap it back to the middle.
 */
function keep(el, frames) {
  const t = getComputedStyle(el).transform;
  if (!t || t === 'none') return frames;
  return frames.map((f) => ('transform' in f ? { ...f, transform: f.transform === 'none' ? t : `${t} ${f.transform}` } : f));
}

function lockParts(el) {
  const q = (s) => el.querySelector(s);
  return {
    logo: q('.lk-logo'), clock: q('.lk-clock'), date: q('.lk-date'), icon: q('.lk-icon'), title: q('.lk-title'), sub: q('.lk-sub'),
    at: q('.lk-at'), dots: q('.pp-dots'), msg: q('.pp-msg'), keys: [...el.querySelectorAll('.pp-key, .pp-gap')],
  };
}
function idleParts(el) {
  const q = (s) => el.querySelector(s);
  return {
    logo: q('.id-logo'), clock: q('.id-clock'), date: q('.id-date'), title: q('.id-title'), status: q('.id-status'),
    hint: q('.id-hint'), hintText: q('.id-hint-text'), badge: q('.id-locked'), badgeIcon: q('.id-locked .material-icons'),
  };
}

/** The keypad, ordered from its middle out (5 first, the corners last), with how far out each key is (0–1). */
function ripple(keys) {
  if (!keys.length) return [];
  const bs = keys.map(box);
  const cx = bs.reduce((s, b) => s + b.x, 0) / bs.length, cy = bs.reduce((s, b) => s + b.y, 0) / bs.length;
  const d = bs.map((b) => Math.hypot(b.x - cx, b.y - cy));
  const max = Math.max(1, ...d);
  return keys.map((k, i) => ({ k, f: d[i] / max }));
}

/**
 * Inactive → lock screen. Call with the lock screen still hidden under the inactivity screen (body.is-idle);
 * this shows it and runs the morph. The caller then fades the inactivity screen's veil and removes it.
 */
export function morphToLock(idleEl, lockEl) {
  const I = idleParts(idleEl), L = lockParts(lockEl);
  // where everything is now, on both screens
  const from = {};
  for (const k of ['logo', 'clock', 'date', 'title', 'hintText', 'badge', 'badgeIcon', 'status']) if (shown(I[k])) from[k] = box(I[k]);
  lockEl.classList.add('lk-morph');
  idleEl.classList.add('morph');
  const anims = [];
  const run = (el, frames, opts) => { if (el) anims.push(el.animate(keep(el, frames), { easing: EASE, ...opts })); };
  const pairText = new Set(['clock', 'date', 'title']);

  // what both screens have: each flies to the other's place, the two cross-fading on the way
  const paired = new Set();
  const pair = (key, lockKey = key) => {
    const s = I[key], t = L[lockKey];
    if (!from[key] || !t) return false;
    const b1 = box(t), text = pairText.has(key);
    run(s, [{ transform: 'none', opacity: 1, ...blur(false, text) }, { opacity: 0, offset: 0.6 }, { transform: over(from[key], b1), opacity: 0, ...blur(true, text) }], { duration: WAKE, fill: 'forwards' });
    run(t, [{ transform: over(b1, from[key]), opacity: 0, ...blur(true, text) }, { opacity: 0, offset: 0.25 }, { transform: 'none', opacity: 1, ...blur(false, text) }], { duration: WAKE, fill: 'backwards' });
    paired.add(key);
    return true;
  };
  pair('logo'); pair('clock'); pair('date'); pair('title');
  // the lock screen's own pieces grow out of the wake-up pill: its message from the pill's words, the
  // padlock from the little padlock, and (when there's no title on the inactivity screen) the title from "Locked"
  const grow = (t, b, text, delay = 0) => {
    if (!t) return;
    const b1 = box(t);
    run(t, [{ transform: over(b1, b), opacity: 0, ...blur(true, text) }, { opacity: 0, offset: 0.2 }, { transform: 'none', opacity: 1, ...blur(false, text) }], { duration: WAKE, delay, fill: 'backwards' });
  };
  const fadeUp = (t, delay = 0, dur = WAKE * 0.7) => run(t, [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: dur, delay, fill: 'backwards' });
  if (L.sub) from.hintText ? grow(L.sub, from.hintText, true) : fadeUp(L.sub, 120);
  if (L.icon) from.badgeIcon ? grow(L.icon, from.badgeIcon, false) : run(L.icon, [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.08)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }], { duration: WAKE, delay: 80, fill: 'backwards' });
  if (L.title && !paired.has('title')) from.badge ? grow(L.title, from.badge, true) : fadeUp(L.title, 100);
  for (const k of ['logo', 'clock', 'date']) if (L[k] && !paired.has(k)) fadeUp(L[k], 60);
  fadeUp(L.at, 260, 360);
  fadeUp(L.msg, 0, 200);
  run(L.dots, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, delay: 140, fill: 'backwards' });
  // the padlock lands with a little thunk
  const body = L.icon?.querySelector('.lk-body');
  if (body && from.badgeIcon) run(body, [{ transform: 'none' }, { transform: 'scale(1.08, .92)', offset: 0.4 }, { transform: 'none' }], { duration: 300, delay: WAKE - 140, easing: 'ease-out' });
  // the keypad pops in from its middle key outwards
  for (const { k, f } of ripple(L.keys)) {
    run(k, [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.07)', opacity: 1, offset: 0.65 }, { transform: 'none', opacity: 1 }],
      { duration: 380, delay: 150 + f * 170, easing: 'cubic-bezier(.3, .7, .4, 1)', fill: 'backwards' });
  }
  // the inactivity screen's leftovers fade where they are
  for (const k of ['logo', 'clock', 'date', 'title']) if (I[k] && !paired.has(k)) run(I[k], [{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
  run(I.status, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: 220, fill: 'forwards' });
  run(I.hint, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' });

  // show the lock screen (everything on it starts hidden by its animation) and tidy up afterwards
  document.body.classList.remove('is-idle');
  setTimeout(() => lockEl.classList.remove('lk-morph'), WAKE + 450);
  return { duration: WAKE, anims };
}

/**
 * Lock screen → inactive. Call right after the inactivity screen is put on top (with its "morph" class, before
 * "show"). Hides the lock screen's clock and keypad (body.is-idle) once the morph is done.
 * Returns { cancel } for when the screen wakes up halfway through.
 */
export function morphToIdle(idleEl, lockEl, done) {
  const L = lockParts(lockEl);
  const from = {};
  for (const k of ['logo', 'clock', 'date', 'title', 'sub', 'icon']) if (shown(L[k])) from[k] = box(L[k]);
  lockEl.classList.add('lk-morph');
  idleEl.classList.add('morph');
  void idleEl.offsetWidth;
  idleEl.classList.add('show');
  const I = idleParts(idleEl);
  const lockAnims = [], idleAnims = [];
  const run = (list, el, frames, opts) => { if (el) list.push(el.animate(keep(el, frames), { easing: CALM, ...opts })); };
  const pairText = new Set(['clock', 'date', 'title']);
  const paired = new Set();
  const pair = (key) => {
    const s = L[key], t = I[key];
    if (!from[key] || !shown(t)) return;
    const b1 = box(t), text = pairText.has(key);
    run(lockAnims, s, [{ transform: 'none', opacity: 1, ...blur(false, text) }, { opacity: 0, offset: 0.65 }, { transform: over(from[key], b1), opacity: 0, ...blur(true, text) }], { duration: SLEEP, fill: 'forwards' });
    run(idleAnims, t, [{ transform: over(b1, from[key]), opacity: 0, ...blur(true, text) }, { opacity: 0, offset: 0.3 }, { transform: 'none', opacity: 1, ...blur(false, text) }], { duration: SLEEP, fill: 'backwards' });
    paired.add(key);
  };
  pair('logo'); pair('clock'); pair('date'); pair('title');
  // the lock screen's own pieces shrink into the wake-up pill as it appears
  const sink = (s, t, text) => {
    if (!s) return;
    const b0 = box(s);
    run(lockAnims, s, [{ transform: 'none', opacity: 1, ...blur(false, text) }, { opacity: 0, offset: 0.7 }, { transform: over(b0, box(t)), opacity: 0, ...blur(true, text) }], { duration: SLEEP * 0.8, fill: 'forwards' });
  };
  const fadeOut = (s, dur = 300, delay = 0) => run(lockAnims, s, [{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: dur, delay, fill: 'forwards' });
  const badgeOn = shown(I.badge);
  if (L.sub) shown(I.hintText) ? sink(L.sub, I.hintText, true) : fadeOut(L.sub);
  if (L.icon) badgeOn ? sink(L.icon, I.badgeIcon, false) : fadeOut(L.icon);
  if (L.title && !paired.has('title')) badgeOn ? sink(L.title, I.badge, true) : fadeOut(L.title);
  for (const k of ['logo', 'clock', 'date']) if (L[k] && !paired.has(k)) fadeOut(L[k], 360);
  fadeOut(L.at, 220); fadeOut(L.msg, 200); fadeOut(L.dots, 260, 60);
  // the keypad pops away, corners first, the middle key last
  for (const { k, f } of ripple(L.keys)) {
    run(lockAnims, k, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.4)', opacity: 0 }], { duration: 300, delay: (1 - f) * 140, easing: 'cubic-bezier(.5, 0, .75, .4)', fill: 'forwards' });
  }
  // the inactivity screen's own pieces settle in
  const fadeIn = (t, delay, dur = 600) => run(idleAnims, t, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: dur, delay, fill: 'backwards' });
  for (const k of ['logo', 'clock', 'date', 'title']) if (I[k] && !paired.has(k)) fadeIn(I[k], SLEEP * 0.35);
  fadeIn(I.status, SLEEP * 0.45);
  fadeIn(I.hint, SLEEP * 0.3, 700);

  let over_ = false;
  const finish = () => {
    if (over_) return;
    over_ = true;
    clearTimeout(timer);
    document.body.classList.add('is-idle'); // the lock screen's clock and keypad stay hidden underneath (lk-morph: at once)
    for (const a of lockAnims) a.cancel();
    idleEl.classList.remove('morph');
    done?.();
  };
  const timer = setTimeout(finish, SLEEP + 60);
  return {
    finish,
    /** Woken halfway: put the lock screen straight back (the inactivity screen fades away as usual). */
    cancel() {
      if (over_) return;
      over_ = true;
      clearTimeout(timer);
      for (const a of [...lockAnims, ...idleAnims]) a.cancel();
      lockEl.classList.remove('lk-morph');
      idleEl.classList.remove('morph');
    },
  };
}
