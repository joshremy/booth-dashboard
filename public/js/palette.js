// ⌘K: find anything. Adds widgets, jumps to pages and widgets, opens any setting, runs editor commands.
// The behaviour follows cmdk (ranked matches in groups, arrow keys, Enter), written in plain JS.
import { h } from './ui.js';

/** How well `text` matches `q`: 0 = not at all. Whole words and word starts beat letters in the middle. */
export function score(q, text, words = '') {
  const t = text.toLowerCase(), all = `${t} ${words.toLowerCase()}`;
  let sum = 0;
  for (const part of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = t.indexOf(part);
    if (at === 0) sum += 100;
    else if (at > 0) sum += /[\s›(/-]/.test(t[at - 1]) ? 70 : 40;
    else if (all.includes(' ' + part)) sum += 30;
    else if (all.includes(part)) sum += 12;
    else return 0;
  }
  return sum - Math.min(10, t.length / 10);
}

let open = null;
export function closePalette() { open?.(); }

/** getItems() → [{ group, label, icon, hint, words, shortcut, run, quiet }]; quiet items only show once you type. */
export function openPalette(getItems) {
  if (open) return closePalette();
  const items = getItems();
  const before = document.activeElement;
  const input = h('input', { type: 'text', placeholder: 'Add a widget, find a setting, go to a page…', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cmdk-list', 'aria-label': 'Search everything', autocomplete: 'off', spellcheck: false });
  const list = h('div', { class: 'cmdk-list', id: 'cmdk-list', role: 'listbox' });
  const box = h('div', { class: 'cmdk', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search everything' },
    h('div', { class: 'cmdk-input' }, h('span', { class: 'material-icons' }, 'search'), input, h('kbd', {}, 'esc')), list,
    h('div', { class: 'cmdk-foot' }, h('span', {}, h('kbd', {}, '↑'), h('kbd', {}, '↓'), 'to move'), h('span', {}, h('kbd', {}, '↵'), 'to choose')));
  const back = h('div', { class: 'cmdk-back modal-back' }, box);
  let shown = [], cur = 0;
  const close = () => { back.remove(); open = null; before?.focus?.({ preventScroll: true }); };
  const run = (it) => { close(); it.run(); };
  const mark = (i, scroll = true) => {
    cur = Math.max(0, Math.min(shown.length - 1, i));
    list.querySelectorAll('.cmdk-item').forEach((el, n) => {
      el.classList.toggle('active', n === cur);
      el.setAttribute('aria-selected', n === cur);
      if (n === cur) { input.setAttribute('aria-activedescendant', el.id); if (scroll) el.scrollIntoView({ block: 'nearest' }); }
    });
  };
  const draw = () => {
    const q = input.value.trim();
    const groups = new Map();
    for (const it of items) {
      const s = q ? score(q, it.label, `${it.words || ''} ${it.group}`) : it.quiet ? 0 : 1;
      if (!s) continue;
      if (!groups.has(it.group)) groups.set(it.group, []);
      groups.get(it.group).push([s, it]);
    }
    const best = (g) => Math.max(...g.map((x) => x[0]));
    const order = [...groups.entries()];
    if (q) { for (const [, g] of order) g.sort((a, b) => b[0] - a[0]); order.sort((a, b) => best(b[1]) - best(a[1])); }
    shown = [];
    list.replaceChildren();
    for (const [name, g] of order) {
      list.append(h('div', { class: 'cmdk-group' }, name));
      for (const [, it] of g.slice(0, 12)) {
        const n = shown.push(it) - 1;
        list.append(h('div', { class: 'cmdk-item', id: 'cmdk-' + n, role: 'option', onclick: () => run(it), onpointermove: () => { if (cur !== n) mark(n, false); } },
          h('span', { class: 'material-icons' }, it.icon || 'chevron_right'), h('span', { class: 'cmdk-label' }, it.label), it.hint ? h('small', {}, it.hint) : null, it.shortcut ? h('kbd', {}, it.shortcut) : null));
      }
    }
    if (!shown.length) list.append(h('div', { class: 'side-empty' }, `Nothing matches “${q}”.`));
    list.scrollTop = 0;
    mark(0, false);
  };
  input.addEventListener('input', draw);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); mark((cur + 1) % shown.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark((cur - 1 + shown.length) % shown.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[cur]) run(shown[cur]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') e.preventDefault(); // the search box is the only thing to be in
  });
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  document.body.append(back);
  open = close;
  draw();
  input.focus();
}
