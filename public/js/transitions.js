// Page transitions (Operate mode): the outgoing page is lifted into a "ghost" layer, the new page is
// drawn into the real canvas, and both are animated with the Web Animations API (GPU transforms /
// opacity), so nothing is re-rendered mid-animation.

export const TRANSITIONS = [
  ['none', 'None', 'block'],
  ['fade', 'Fade', 'gradient'],
  ['slide', 'Slide', 'east'],
  ['push', 'Push', 'compare_arrows'],
  ['zoom', 'Zoom', 'zoom_out_map'],
  ['blur', 'Blur', 'blur_on'],
  ['flip', 'Flip', 'flip'],
];
export const EASINGS = {
  smooth: ['Smooth', 'cubic-bezier(.22,.8,.2,1)'],
  snappy: ['Snappy', 'cubic-bezier(.4,0,.2,1)'],
  gentle: ['Gentle', 'cubic-bezier(.45,0,.25,1)'],
  springy: ['Springy', 'cubic-bezier(.3,1.35,.45,1)'],
};
export const DEFAULT_TRANSITION = { type: 'fade', duration: 320, direction: 'auto', easing: 'smooth' };
/** Even ease-in-out for opacity, so a fade spends its whole duration changing (no faint tail at the end). */
const CROSSFADE = 'cubic-bezier(.45,.05,.55,.95)';
export const usesDirection = (type) => type === 'slide' || type === 'push' || type === 'flip';

let running = [];
// While a transition plays, live updates (meters, feedbacks) wait so the moving layers never
// have to be redrawn mid-animation; they catch up the moment it ends.
let endHooks = [];
export const isTransitioning = () => running.length > 0;
export function afterTransition(fn) { if (running.length) endHooks.push(fn); else fn(); }
function flushEndHooks() {
  if (running.length) return;
  const hooks = endHooks;
  endHooks = [];
  for (const f of hooks) { try { f(); } catch (e) { console.warn(e); } }
}
/** Stop any transition still playing (e.g. pages changed again quickly). */
export function finishTransitions() {
  for (const r of running) r.finish();
  running = [];
}

/**
 * Lift the canvas's current content into a ghost layer that sits exactly on top of it.
 * copy = true clones the content instead of moving it (used for the edit-mode preview).
 */
export function liftPage(canvas, copy = false) {
  finishTransitions();
  const ghost = canvas.cloneNode(false);
  ghost.removeAttribute('id');
  ghost.classList.add('canvas-ghost');
  if (copy) ghost.innerHTML = canvas.innerHTML;
  else while (canvas.firstChild) ghost.append(canvas.firstChild);
  ghost.querySelectorAll('iframe').forEach((f) => f.replaceWith(Object.assign(document.createElement('div'), { className: 'ghost-frame' })));
  // the button that was just tapped shouldn't stay stuck "pressed" on the page that's leaving
  ghost.querySelectorAll('.pressed, .holding, .dragging').forEach((n) => n.classList.remove('pressed', 'holding', 'dragging'));
  canvas.parentElement.append(ghost);
  return ghost;
}

/** dir: 1 = forward (new page comes from the right), -1 = back. */
export function playTransition(canvas, ghost, cfg = {}, dir = 1) {
  const t = { ...DEFAULT_TRANSITION, ...cfg };
  if (!TRANSITIONS.some(([v]) => v === t.type)) t.type = 'fade'; // a style that no longer exists plays as Fade
  const base = canvas.style.transform || '';
  const done = () => ghost.remove();
  if (t.type === 'none') { done(); return; }
  const duration = Math.max(80, Math.min(2000, Number(t.duration) || 320));
  const easing = (EASINGS[t.easing] || EASINGS.smooth)[1];
  // direction: which way the NEW page travels as it comes in
  let dx = 0, dy = 0;
  const d = t.direction || 'auto';
  if (d === 'auto') dx = dir >= 0 ? 1 : -1; // forward: enters from the right
  else if (d === 'left') dx = 1;
  else if (d === 'right') dx = -1;
  else if (d === 'up') dy = 1;
  else if (d === 'down') dy = -1;
  const mv = (fx, fy) => `${base} translate(${fx * 100}%, ${fy * 100}%)`;
  const around = (inner) => `${base} translate(50%, 50%) ${inner} translate(-50%, -50%)`;
  const opts = { duration, easing, fill: 'both' };
  let outKf, inKf, outOpts = opts, inOpts = opts, shadeTo = 0;
  switch (t.type) {
    case 'slide': // new page glides over; the old one eases back a little and dims (iOS-style parallax)
      inKf = [{ transform: mv(dx, dy) }, { transform: mv(0, 0) }];
      outKf = [{ transform: mv(0, 0) }, { transform: mv(-dx * 0.28, -dy * 0.28) }];
      shadeTo = 1; // the old page dims via a dark layer (cheap) rather than a filter
      break;
    case 'push': // both pages move together
      inKf = [{ transform: mv(dx, dy) }, { transform: mv(0, 0) }];
      outKf = [{ transform: mv(0, 0) }, { transform: mv(-dx, -dy) }];
      break;
    case 'zoom': // old page grows and fades; new page settles in from slightly smaller
      inKf = [{ transform: around('scale(.92)'), opacity: 0 }, { transform: around('scale(1)'), opacity: 1 }];
      outKf = [{ transform: around('scale(1)'), opacity: 1 }, { transform: around('scale(1.08)'), opacity: 0 }];
      break;
    case 'blur': // the old page (a still snapshot) blurs and fades away on top of the new one —
      // only the snapshot is filtered, so live widgets on the new page never get re-blurred
      inKf = null;
      outKf = [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(10px)' }];
      outOpts = { ...opts, easing: CROSSFADE };
      break;
    case 'flip': { // card flip: the old page turns away, then the new one turns in
      const axis = dy ? 'X' : 'Y';
      const sgn = dy ? dy : dx;
      const half = { ...opts, duration: duration / 2 };
      outKf = [{ transform: around(`perspective(2200px) rotate${axis}(0deg)`), opacity: 1 }, { transform: around(`perspective(2200px) rotate${axis}(${axis === 'Y' ? -90 * sgn : 90 * sgn}deg)`), opacity: 0.6 }];
      inKf = [{ transform: around(`perspective(2200px) rotate${axis}(${axis === 'Y' ? 90 * sgn : -90 * sgn}deg)`), opacity: 0.6 }, { transform: around(`perspective(2200px) rotate${axis}(0deg)`), opacity: 1 }];
      outOpts = { ...half, easing: 'cubic-bezier(.5,0,.75,0)' };
      inOpts = { ...half, delay: duration / 2, easing: 'cubic-bezier(.25,1,.5,1)' };
      break;
    }
    default: // fade: a true crossfade — the new page sits fully visible underneath and the old one
      // fades away on top with an even curve, so it finishes cleanly instead of lingering
      inKf = null;
      outKf = [{ opacity: 1 }, { opacity: 0 }];
      outOpts = { ...opts, easing: CROSSFADE };
  }
  // the ghost sits above for fades/zoom/flip; for slides the new page comes in on top
  ghost.style.zIndex = t.type === 'slide' ? '0' : '2';
  canvas.style.zIndex = t.type === 'slide' ? '2' : '1';
  // put both layers on the graphics chip before the first frame
  const props = t.type === 'blur' ? 'opacity, filter' : 'transform, opacity';
  ghost.style.willChange = props;
  if (inKf) canvas.style.willChange = props;
  const a = inKf ? canvas.animate(inKf, inOpts) : null;
  const b = ghost.animate(outKf, outOpts);
  let shade = null, sh = null;
  if (shadeTo) {
    shade = document.createElement('div');
    shade.className = 'lg-shade';
    shade.style.zIndex = '1';
    canvas.parentElement.append(shade);
    sh = shade.animate([{ opacity: 0 }, { opacity: shadeTo }], opts);
  }
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    a?.cancel();
    shade?.remove();
    canvas.style.zIndex = '';
    canvas.style.willChange = '';
    done();
    running = running.filter((x) => x !== handle);
    flushEndHooks();
  };
  const handle = { finish: clean };
  running.push(handle);
  Promise.all([a ? a.finished : null, b.finished]).then(clean, clean);
}
