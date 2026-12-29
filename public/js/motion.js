// Small motion helpers for the editor, shared so everything moves the same way (see docs/DESIGN.md).
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A highlight that slides to the active tab (the idea is Animate UI's tabs, written from scratch here).
 * The bar is rebuilt on every render, so the last position is remembered by `key`.
 */
const lastPill = new Map();
export function slidePill(bar, key) {
  requestAnimationFrame(() => {
    const active = bar.querySelector('.active');
    if (!active || !bar.isConnected) return;
    const to = { left: active.offsetLeft, width: active.offsetWidth };
    const from = lastPill.get(key);
    lastPill.set(key, to);
    const pill = document.createElement('span');
    pill.className = 'tab-pill';
    pill.style.left = to.left + 'px';
    pill.style.width = to.width + 'px';
    bar.prepend(pill);
    bar.classList.add('has-pill');
    if (from && from.left !== to.left && !reducedMotion()) {
      pill.animate([{ left: from.left + 'px', width: from.width + 'px' }, { left: to.left + 'px', width: to.width + 'px' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  });
}

/** Show a whole number in `el`; when it changes, its digits roll to the new ones (after NumberFlow). */
export function flowNumber(el, n) {
  const next = String(n), prev = el.dataset.n;
  if (prev === next) return;
  el.dataset.n = next;
  el.setAttribute('aria-label', next);
  if (prev == null || reducedMotion()) { el.textContent = next; return; }
  const up = +next > +prev;
  el.replaceChildren(...[...next].map((d, i) => {
    const box = document.createElement('span');
    box.className = 'flow-digit';
    box.setAttribute('aria-hidden', 'true');
    box.textContent = d;
    if (prev[prev.length - next.length + i] !== d) {
      box.animate([{ transform: `translateY(${up ? 70 : -70}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    return box;
  }));
}
