// Automation: on a schedule, do one or more things — switch screens to a page, show a message on them,
// lock / unlock them. Events live in the dashboard (dashboard.automations); the server runs them, so they
// fire even when no editor is open. Two kinds: recurring (days of the week + time) and one-time (date + time).
// Each event has a list of actions (event.steps); they all run at the event's time, top to bottom.
import { S, bus, mutate, uid, api, toast, pagesInOrder, pageLabel, ls } from './state.js';
import { h, modal, confirmDialog, timeField, dateField } from './ui.js';
import { lockPinDialog } from './lock.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const rules = () => S.dashboard.automations || (S.dashboard.automations = []);
const find = (id) => rules().find((r) => r.id === id);
const KINDS = [['page', 'web', 'Switch page'], ['message', 'campaign', 'Show a message'], ['lock', 'lock', 'Lock screens']];
const KIND_COLOR = { page: '#3b82f6', message: '#f59e0b', lock: '#a78bfa' };
const STYLES = [['info', 'Info (blue)'], ['warn', 'Warning (amber)'], ['alert', 'Alert (red, pulsing)']];
let knownScreens = []; // [{ device, name, connected }] for "which screens"

// ---------------------------------------------------------------- an event's actions
const kindOf = (st) => (st?.action === 'message' || st?.action === 'lock' ? st.action : 'page');
const LEGACY = ['action', 'screen', 'pageId', 'text', 'style', 'seconds', 'untilDismissed', 'lockMode'];
/** Events made before events could do several things kept their one action on the event itself. */
function toSteps(r) {
  if (Array.isArray(r.steps)) return;
  const st = { id: uid('s'), action: kindOf(r) };
  for (const k of LEGACY.slice(1)) if (r[k] !== undefined) st[k] = r[k];
  r.steps = [st];
  for (const k of LEGACY) delete r[k];
}
const stepsOf = (r) => (Array.isArray(r?.steps) ? r.steps : []);
function newStep(kind) {
  const st = { id: uid('s'), action: kind, screen: 'all' };
  if (kind === 'page') st.pageId = pagesInOrder()[0]?.id || '';
  if (kind === 'message') Object.assign(st, { text: '', style: 'info', seconds: 10 });
  if (kind === 'lock') st.lockMode = 'lock';
  return st;
}
/** What's missing before this action can run, or ''. */
function stepProblem(st) {
  const k = kindOf(st);
  if (k === 'page') return S.dashboard.pages.some((p) => p.id === st.pageId) ? '' : 'choose a page';
  if (k === 'message') return String(st.text || '').trim() ? '' : 'type a message';
  return st.lockMode !== 'unlock' && !(S.locks?.pinLength > 0) ? 'set a lock PIN' : '';
}
const screenName = (id) => {
  if (!id || id === 'all') return '';
  return knownScreens.find((x) => x.device === id)?.name || 'one screen';
};
/** A small coloured chip for the collapsed card: “Main”, “Service starts…”, “Lock all”. */
function stepChip(st) {
  const k = kindOf(st);
  const where = screenName(st.screen);
  let text, title;
  if (k === 'page') {
    const page = S.dashboard.pages.find((p) => p.id === st.pageId);
    text = page ? pageLabel(page) : 'Choose a page';
    title = `Switches ${where ? `“${where}”` : 'all screens'} to ${page ? `“${pageLabel(page)}”` : 'a page'}`;
  } else if (k === 'message') {
    const t = String(st.text || '').trim();
    text = t ? `“${t.length > 26 ? t.slice(0, 24) + '…' : t}”` : 'Message';
    title = `Shows ${t ? `“${t}”` : 'a message'} on ${where ? `“${where}”` : 'all screens'}`;
  } else {
    text = `${st.lockMode === 'unlock' ? 'Unlock' : 'Lock'} ${where ? '' : 'all'}`.trim();
    title = `${st.lockMode === 'unlock' ? 'Unlocks' : 'Locks'} ${where ? `“${where}”` : 'all screens'}`;
  }
  return h('span', { class: `auto-chip t-${k}` + (stepProblem(st) ? ' bad' : ''), title },
    h('span', { class: 'material-icons' }, KINDS.find(([v]) => v === k)[1]), text, where ? h('span', { class: 'auto-chip-where' }, where) : null);
}

// ---------------------------------------------------------------- schedule text
function fmtWhen(d) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 86400000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (diff === 0) return `today at ${time}`;
  if (diff === 1) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined })} at ${time}`;
}
/** "Every day · 9:00 AM", "Sun, Wed · 9:00 PM", "Sat, Nov 14 · 12:23 PM" */
function scheduleText(r) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(r.time || '');
  const t = m ? new Date(2000, 0, 1, +m[1], +m[2]).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  if (r.kind === 'once') {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date || '');
    const ds = d ? new Date(+d[1], +d[2] - 1, +d[3]).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : '';
    return [ds, t].filter(Boolean).join(' · ');
  }
  const days = [...new Set((r.days || []).map(Number))].sort();
  const key = days.join('');
  const ds = key === '0123456' ? 'Every day' : key === '12345' ? 'Weekdays' : key === '06' ? 'Weekends' : days.map((i) => DAYS[i]).join(', ');
  return [ds, t].filter(Boolean).join(' · ');
}
/** Status for an event: what's missing, or when it runs next / that it already ran. */
function statusOf(r) {
  const steps = stepsOf(r);
  if (!steps.length) return { text: 'Add something to happen', kind: 'warn' };
  const bad = steps.findIndex((st) => stepProblem(st));
  if (bad >= 0) {
    const p = stepProblem(steps[bad]);
    return { text: steps.length > 1 ? `Action ${bad + 1}: ${p}` : p[0].toUpperCase() + p.slice(1), kind: 'warn' };
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(r.time || '');
  if (!m) return { text: 'Choose a time', kind: 'warn' };
  const last = S.shared['auto:' + r.id];
  const now = new Date();
  if (r.kind === 'once') {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date || '');
    if (!d) return { text: 'Choose a date', kind: 'warn' };
    const at = new Date(+d[1], +d[2] - 1, +d[3], +m[1], +m[2]);
    if (at > now) return { text: r.enabled === false ? 'Off' : `Runs ${fmtWhen(at)}`, kind: r.enabled === false ? 'off' : 'ok' };
    return last && new Date(last.last).getTime() === at.getTime() ? { text: `Done — ran ${fmtWhen(at)}`, kind: 'done' } : { text: 'This date has passed', kind: 'off' };
  }
  const days = (r.days || []).map(Number);
  if (!days.length) return { text: 'Choose at least one day', kind: 'warn' };
  if (r.enabled === false) return { text: 'Off', kind: 'off' };
  for (let i = 0; i < 8; i++) {
    const at = new Date(now); at.setDate(at.getDate() + i); at.setHours(+m[1], +m[2], 0, 0);
    if (at > now && days.includes(at.getDay())) return { text: `Next: ${fmtWhen(at)}`, kind: 'ok' };
  }
  return { text: '', kind: 'off' };
}

/** Which screens an action affects: all, or one named screen. */
function screenSelect(value, onChange) {
  const sel = h('select', {}, h('option', { value: 'all' }, 'All screens'),
    ...knownScreens.map((d) => h('option', { value: d.device }, d.connected ? d.name : `${d.name} (not connected now)`)));
  if (value && value !== 'all' && !knownScreens.some((d) => d.device === value)) sel.append(h('option', { value }, 'A screen that isn’t connected'));
  sel.value = value || 'all';
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

// which events are expanded (per editor; new events start open, the rest start tidy)
const openSet = new Set(ls.get('autoOpen', []));
const saveOpen = () => ls.set('autoOpen', [...openSet].filter((id) => find(id)));

export function openAutomation() {
  // older single-action events become one-action lists
  if (rules().some((r) => !Array.isArray(r.steps))) mutate((d) => (d.automations || []).forEach(toSteps), { source: 'automation' });

  const lists = { recurring: h('div', { class: 'auto-list' }), once: h('div', { class: 'auto-list' }) };
  let refreshers = [];
  const render = () => {
    refreshers = [];
    for (const k of Object.keys(lists)) {
      lists[k].innerHTML = '';
      const mine = rules().filter((r) => (r.kind === 'once' ? 'once' : 'recurring') === k);
      if (!mine.length) lists[k].append(h('div', { class: 'auto-empty' }, k === 'once' ? 'No one-time events yet.' : 'No recurring events yet.'));
      for (const r of mine) lists[k].append(card(r));
    }
    updToggleAll();
  };
  const change = (id, fn, coalesce) => { mutate(() => { const r = find(id); if (r) fn(r); }, { coalesce: coalesce ? 'auto' + id + coalesce : null, source: 'automation' }); };

  // ---- one action inside an event
  const stepCard = (r, st, i, n, refresh) => {
    const k = kindOf(st);
    const ch = (fn, coalesce) => { change(r.id, (x) => { const y = stepsOf(x).find((z) => z.id === st.id); if (y) fn(y); }, coalesce ? st.id + coalesce : null); refresh(); };
    const kindSeg = h('div', { class: 'seg auto-kind' },
      ...KINDS.map(([v, icon, label]) => h('button', {
        class: k === v ? 'active' : '', title: label,
        onclick: (e) => {
          e.preventDefault();
          if (v === k) return;
          ch((y) => {
            y.action = v;
            if (v === 'page') y.pageId ??= pagesInOrder()[0]?.id || '';
            if (v === 'message') { y.seconds ??= 10; y.style ??= 'info'; }
            if (v === 'lock') y.lockMode ??= 'lock';
          });
          render();
        },
      }, h('span', { class: 'material-icons' }, icon), h('span', { class: 'auto-kind-label' }, label))));
    const where = screenSelect(st.screen, (v) => ch((y) => (y.screen = v)));
    const remove = h('button', { class: 'icon-btn auto-step-del', title: n > 1 ? 'Remove this action' : 'An event needs at least one action', disabled: n <= 1, onclick: (e) => {
      e.preventDefault();
      change(r.id, (x) => { x.steps = stepsOf(x).filter((z) => z.id !== st.id); });
      render();
    } }, h('span', { class: 'material-icons' }, 'close'));
    let fields;
    if (k === 'page') {
      const page = h('select', {}, h('option', { value: '' }, 'Choose a page…'), ...pagesInOrder().map((p) => h('option', { value: p.id }, pageLabel(p))));
      page.value = st.pageId || '';
      page.addEventListener('change', () => ch((y) => (y.pageId = page.value)));
      fields = h('label', { class: 'field' }, h('span', {}, 'Switch to page'), page);
    } else if (k === 'message') {
      const text = h('textarea', { class: 'auto-msg-text', rows: 2, placeholder: 'e.g. Service starts in 5 minutes', value: st.text || '' });
      text.addEventListener('input', () => ch((y) => (y.text = text.value), 'text'));
      const style = h('select', {}, ...STYLES.map(([v, l]) => h('option', { value: v }, l)));
      style.value = st.style || 'info';
      style.addEventListener('change', () => ch((y) => (y.style = style.value)));
      const secs = h('input', { type: 'number', min: 1, max: 600, value: st.seconds ?? 10 });
      secs.addEventListener('input', () => ch((y) => (y.seconds = Math.max(1, Math.min(600, +secs.value || 10))), 'secs'));
      const sticky = h('input', { type: 'checkbox', checked: !!st.untilDismissed });
      sticky.addEventListener('change', () => { ch((y) => (y.untilDismissed = sticky.checked)); secs.disabled = sticky.checked; });
      secs.disabled = !!st.untilDismissed;
      const preview = h('button', { class: 'ib', title: 'See it on this screen (nothing is sent)', onclick: (e) => { e.preventDefault(); bus.emit('remote', { command: 'message', screen: 'all', text: text.value || 'Your message', seconds: sticky.checked ? 0 : Math.min(8, +secs.value || 8), style: style.value }); } },
        h('span', { class: 'material-icons' }, 'visibility'), 'Preview');
      fields = h('div', { class: 'auto-msg' },
        h('label', { class: 'field' }, h('span', {}, 'Message'), text),
        h('div', { class: 'auto-msg-row' },
          h('label', { class: 'field' }, h('span', {}, 'Style'), style),
          h('div', { class: 'field' }, h('span', {}, 'Show for (seconds)'), h('div', { class: 'auto-secs' }, secs, h('label', { class: 'inline-check auto-sticky' }, sticky, 'Until dismissed'))),
          h('div', { class: 'field auto-prev-field' }, h('span', {}, ' '), preview)));
    } else {
      const modeSeg = h('div', { class: 'seg auto-lockmode' },
        ...[['lock', 'lock', 'Lock'], ['unlock', 'lock_open', 'Unlock']].map(([v, icon, label]) => h('button', {
          class: (st.lockMode === 'unlock' ? 'unlock' : 'lock') === v ? 'active' : '',
          onclick: (e) => { e.preventDefault(); ch((y) => (y.lockMode = v)); render(); },
        }, h('span', { class: 'material-icons' }, icon), label)));
      const pinLen = S.locks?.pinLength || 0;
      const note = pinLen
        ? h('div', { class: 'auto-lock-note' }, h('span', { class: 'material-icons' }, 'dialpad'),
          h('span', {}, st.lockMode === 'unlock' ? 'Unlocks without anyone typing the PIN.' : `Locked screens ask for the ${pinLen}-digit lock PIN.`),
          h('button', { class: 'auto-link', onclick: async (e) => { e.preventDefault(); await lockPinDialog(); render(); } }, 'Change PIN'))
        : h('div', { class: 'auto-lock-note warn' }, h('span', { class: 'material-icons' }, 'warning'),
          h('span', {}, 'No lock PIN yet, so screens can’t be locked.'),
          h('button', { class: 'auto-link', onclick: async (e) => { e.preventDefault(); if (await lockPinDialog()) render(); } }, 'Set a lock PIN…'));
      fields = h('div', { class: 'auto-lock' }, modeSeg, note);
    }
    return h('div', { class: `auto-step t-${k}` },
      h('div', { class: 'auto-step-head' },
        h('span', { class: 'auto-step-num' }, String(i + 1)),
        kindSeg,
        h('label', { class: 'auto-step-where' }, h('span', {}, 'On'), where),
        remove),
      fields);
  };

  // ---- one event
  const card = (r) => {
    const status = h('span', { class: 'auto-status' });
    const sched = h('span', { class: 'auto-sched' });
    const chips = h('span', { class: 'auto-chips' });
    const icons = h('span', { class: 'auto-type-icons' });
    const refresh = () => {
      const cur = find(r.id) || r;
      const st = statusOf(cur);
      status.textContent = st.text;
      status.className = 'auto-status ' + st.kind;
      sched.textContent = scheduleText(cur);
      chips.replaceChildren(...stepsOf(cur).map(stepChip));
      const kinds = [...new Set(stepsOf(cur).map(kindOf))];
      icons.replaceChildren(...kinds.map((k) => h('span', { class: `material-icons t-${k}` }, KINDS.find(([v]) => v === k)[1])));
      const cols = stepsOf(cur).map((s) => KIND_COLOR[kindOf(s)]);
      el.style.setProperty('--bar', cols.length > 1 ? `linear-gradient(${cols.join(', ')})` : cols[0] || 'var(--line)');
    };
    // header: open / close, on / off, name, run, delete
    const chev = h('button', { class: 'icon-btn auto-chev', title: 'Show / hide the details' }, h('span', { class: 'material-icons' }, 'expand_more'));
    const sw = h('input', { type: 'checkbox', checked: r.enabled !== false, title: 'On / off' });
    sw.addEventListener('change', () => { change(r.id, (x) => (x.enabled = sw.checked)); el.classList.toggle('disabled', !sw.checked); refresh(); });
    const name = h('input', { class: 'auto-name', value: r.name || '', placeholder: r.kind === 'once' ? 'Name it, e.g. Christmas Eve service' : 'Name it, e.g. Sunday service' });
    name.addEventListener('input', () => change(r.id, (x) => (x.name = name.value), 'name'));
    const run = h('button', { class: 'ib auto-run', title: 'Do it now (to test it): every action in this event', onclick: async () => {
      const cur = find(r.id);
      const steps = stepsOf(cur);
      if (!steps.some((s) => !stepProblem(s))) return toast(statusOf(cur).text || 'Fill in an action first');
      if (steps.some((s) => kindOf(s) === 'lock' && s.lockMode !== 'unlock') && !(S.locks?.pinLength > 0)) { if (!(await lockPinDialog())) return; render(); }
      try {
        await api(`/api/automation/${r.id}/run`, { method: 'POST' });
        toast(steps.length > 1 ? `Ran all ${steps.length} actions` : 'Done');
      } catch (e) { toast(e.message, 'error'); }
    } }, h('span', { class: 'material-icons' }, 'play_arrow'), h('span', { class: 'auto-run-label' }, 'Run now'));
    const del = h('button', { class: 'icon-btn danger', title: 'Delete', onclick: async () => {
      if (!(await confirmDialog(`Delete “${find(r.id)?.name || 'this event'}”?`, 'Delete', true))) return;
      mutate((d) => { d.automations = d.automations.filter((x) => x.id !== r.id); }, { source: 'automation' });
      openSet.delete(r.id); saveOpen();
      render();
    } }, h('span', { class: 'material-icons' }, 'delete'));

    // when
    const time = timeField({ value: r.time || '09:00', onChange: (v) => { change(r.id, (x) => (x.time = v), 'time'); refresh(); } });
    let when;
    if (r.kind === 'once') {
      const today = new Date(), max = new Date(); max.setFullYear(max.getFullYear() + 1);
      const date = dateField({ value: r.date || ymd(today), min: ymd(today), max: ymd(max), onChange: (v) => { change(r.id, (x) => (x.date = v), 'date'); refresh(); } });
      when = h('div', { class: 'auto-when-row' }, h('label', { class: 'field' }, h('span', {}, 'Date'), date), h('label', { class: 'field' }, h('span', {}, 'Time'), time));
    } else {
      const dayChips = h('div', { class: 'day-chips' });
      const drawChips = () => {
        dayChips.innerHTML = '';
        const on = new Set((find(r.id)?.days || []).map(Number));
        DAYS.forEach((d, i) => dayChips.append(h('button', { class: on.has(i) ? 'on' : '', title: d, onclick: () => {
          change(r.id, (x) => { const s = new Set((x.days || []).map(Number)); if (s.has(i)) s.delete(i); else s.add(i); x.days = [...s].sort(); });
          drawChips(); refresh();
        } }, d)));
      };
      drawChips();
      const preset = (label, days) => h('button', { class: 'auto-preset', onclick: () => { change(r.id, (x) => (x.days = days)); drawChips(); refresh(); } }, label);
      when = h('div', { class: 'auto-when-row' },
        h('div', { class: 'field' }, h('span', {}, 'Days'), dayChips, h('div', { class: 'auto-presets' }, preset('Every day', [0, 1, 2, 3, 4, 5, 6]), preset('Weekdays', [1, 2, 3, 4, 5]), preset('Weekends', [0, 6]))),
        h('label', { class: 'field' }, h('span', {}, 'Time'), time));
    }

    // what happens: the list of actions, then buttons to add another
    const steps = stepsOf(r);
    const list = h('div', { class: 'auto-steps' }, ...steps.map((st, i) => stepCard(r, st, i, steps.length, refresh)));
    const addRow = h('div', { class: 'auto-add-row' },
      h('span', { class: 'muted small' }, steps.length ? 'Also:' : 'Add:'),
      ...KINDS.map(([k, icon, label]) => h('button', { class: `auto-add t-${k}`, onclick: (e) => {
        e.preventDefault();
        change(r.id, (x) => { x.steps = [...stepsOf(x), newStep(k)]; });
        render();
      } }, h('span', { class: 'material-icons' }, 'add'), label)));

    const body = h('div', { class: 'auto-body-wrap' }, h('div', { class: 'auto-body-inner' },
      h('div', { class: 'auto-sec2' }, h('div', { class: 'auto-sec2-title' }, h('span', { class: 'material-icons' }, 'schedule'), 'When'), when),
      h('div', { class: 'auto-sec2' },
        h('div', { class: 'auto-sec2-title' }, h('span', { class: 'material-icons' }, 'bolt'), 'What happens',
          h('span', { class: 'auto-sec2-hint' }, steps.length > 1 ? `${steps.length} actions, all at that time, top to bottom` : '')),
        list, addRow)));

    const el = h('div', { class: 'auto-card' + (r.enabled === false ? ' disabled' : '') + (openSet.has(r.id) ? ' open' : '') },
      h('div', { class: 'auto-top' }, chev, h('label', { class: 'switch' }, sw, h('span', { class: 'switch-ui' })), icons, name, run, del),
      h('div', { class: 'auto-meta' }, status, h('span', { class: 'auto-sep' }, '·'), sched, chips),
      body);
    // open / close: the arrow, or a tap on the card's header away from its controls
    const toggle = () => {
      const open = el.classList.toggle('open');
      if (open) openSet.add(r.id); else openSet.delete(r.id);
      saveOpen();
      updToggleAll();
    };
    chev.addEventListener('click', (e) => { e.preventDefault(); toggle(); });
    el.querySelector('.auto-top').addEventListener('click', (e) => { if (!e.target.closest('input, button, label, select, textarea')) toggle(); });
    el.querySelector('.auto-meta').addEventListener('click', toggle);
    refresh();
    refreshers.push(refresh);
    return el;
  };

  const add = (kind) => {
    const r = kind === 'once'
      ? { id: uid('a'), kind: 'once', name: '', enabled: true, date: ymd(new Date(Date.now() + 86400000)), time: '09:00', steps: [newStep('page')] }
      : { id: uid('a'), kind: 'recurring', name: '', enabled: true, days: [0], time: '09:00', steps: [newStep('page')] };
    mutate((d) => { (d.automations ||= []).push(r); }, { source: 'automation' });
    openSet.add(r.id); saveOpen();
    render();
    setTimeout(() => {
      const c = lists[kind === 'once' ? 'once' : 'recurring'].querySelector('.auto-card:last-child');
      c?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      c?.querySelector('.auto-name')?.focus();
    }, 30);
  };

  // expand / collapse every event at once
  const toggleAll = h('button', { class: 'ib auto-toggle-all', onclick: () => {
    const anyClosed = rules().some((r) => !openSet.has(r.id));
    for (const r of rules()) { if (anyClosed) openSet.add(r.id); else openSet.delete(r.id); }
    saveOpen();
    document.querySelectorAll('.auto-modal .auto-card').forEach((c) => c.classList.toggle('open', anyClosed));
    updToggleAll();
  } });
  function updToggleAll() {
    const anyClosed = rules().some((r) => !openSet.has(r.id));
    toggleAll.replaceChildren(h('span', { class: 'material-icons' }, anyClosed ? 'unfold_more' : 'unfold_less'), anyClosed ? 'Expand all' : 'Collapse all');
    toggleAll.hidden = !rules().length;
  }

  render();
  // the screens an action can target (named and connected ones)
  api('/api/screens').then((x) => { knownScreens = x.devices || []; if (rules().length) render(); }).catch(() => {});
  const timer = setInterval(() => refreshers.forEach((f) => f()), 20000); // keep "Next: …" fresh without disturbing typing
  const onLocks = () => refreshers.forEach((f) => f());
  bus.on('locks', onLocks);
  modal({
    title: 'Automation',
    wide: true,
    cls: 'auto-modal',
    body: h('div', { class: 'auto-body' },
      h('div', { class: 'auto-intro' },
        h('div', { class: 'hint keep' }, 'At a set time, do one or more things: switch screens to a page, show a message (like “Service starts in 5 minutes”), or lock / unlock screens — each for every screen or just one. It all runs on this computer, so the dashboard just needs to be running.'),
        toggleAll),
      h('section', { class: 'auto-sec' },
        h('div', { class: 'auto-sec-head' }, h('span', { class: 'material-icons' }, 'event_repeat'), h('b', {}, 'Recurring'), h('span', { class: 'muted small' }, 'on chosen days every week'),
          h('button', { class: 'primary ib', onclick: () => add('recurring') }, h('span', { class: 'material-icons' }, 'add'), 'Add recurring')),
        lists.recurring),
      h('section', { class: 'auto-sec' },
        h('div', { class: 'auto-sec-head' }, h('span', { class: 'material-icons' }, 'event'), h('b', {}, 'One-time'), h('span', { class: 'muted small' }, 'on one date in the next 12 months'),
          h('button', { class: 'primary ib', onclick: () => add('once') }, h('span', { class: 'material-icons' }, 'add'), 'Add one-time')),
        lists.once)),
    buttons: [{ label: 'Done', cls: 'primary' }],
    onClose: () => { clearInterval(timer); bus.off('locks', onLocks); },
  });
}
