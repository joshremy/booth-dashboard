// Check for Updates: the Updates topic in Settings, and the "Update available" pop-up.
// The server looks at the latest GitHub release (once a day if "Check automatically" is on, or when
// asked) and tells every screen with an 'update' message. The pop-up only appears on the dashboard
// computer in Edit mode, so it never covers a dashboard someone is operating.
import { S, bus, api, toast, ls } from './state.js';
import { h, modal } from './ui.js';

const icon = (n) => h('span', { class: 'material-icons' }, n);
const shownThisTime = new Set(); // versions already offered since this page loaded ("Later")
let popup = null; // the open pop-up: { draw() }

export const updateInfo = () => S.update || {};

function when(t) {
  if (!t) return 'never';
  const d = new Date(t), today = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === today.toDateString() ? `today at ${time}` : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`;
}

function phaseText(i) {
  if (!i) return '';
  if (i.phase === 'download') return i.progress != null ? `Downloading… ${i.progress}%` : 'Downloading…';
  if (i.phase === 'prepare') return 'Checking and preparing the new version…';
  if (i.phase === 'restart') return 'Installing and restarting… This page reconnects by itself.';
  if (i.phase === 'error') return 'The update didn’t install: ' + (i.error || 'unknown error');
  return '';
}

export async function checkNow() {
  try { S.update = await api('/api/update/check', { method: 'POST' }); bus.emit('update'); }
  catch (e) { toast(e.message, 'error'); }
  return updateInfo();
}

export async function installNow() {
  try { S.update = await api('/api/update/install', { method: 'POST' }); bus.emit('update'); return true; }
  catch (e) { toast(e.message, 'error'); return false; }
}

const openReleases = (u) => window.open(u.url || 'https://github.com/joshremy/booth-dashboard/releases', '_blank', 'noopener');

function notesBox(u) {
  // GitHub release notes are Markdown: show them as plain text without the # and ** marks
  const t = (u.notes || '').replace(/\r/g, '').replace(/^#{1,6}\s*/gm, '').replace(/^\s*[-*]\s+/gm, '• ').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
  return t ? h('div', { class: 'upd-notes' }, t) : null;
}

/** The "Update available" pop-up (also used for "Install & Restart" from Settings, to show progress). */
export function showUpdatePopup({ installing = false } = {}) {
  if (popup) { popup.draw(); return popup; }
  const body = h('div', { class: 'upd-pop' });
  const foot = h('div', { class: 'modal-foot upd-foot' });
  let started = installing;
  const m = modal({ title: 'Software Update', body: h('div', {}, body), cls: 'upd-modal', onClose: () => { bus.off('update', draw); popup = null; } });
  m.el.append(foot);
  function draw() {
    const u = updateInfo();
    shownThisTime.add(u.latest);
    const i = u.install;
    if (started && !i) {
      body.replaceChildren(h('div', { class: 'upd-title' }, icon('downloading'), h('b', {}, `Updating to ${u.latest}`)), h('div', { class: 'hint keep' }, 'Starting…'));
      foot.replaceChildren(h('button', { type: 'button', disabled: true }, 'Please wait…'));
      return;
    }
    if (started && i) {
      body.replaceChildren(
        h('div', { class: 'upd-title' }, icon(i.phase === 'error' ? 'error' : 'downloading'), h('b', {}, i.phase === 'error' ? 'The update didn’t install' : `Updating to ${u.latest}`)),
        i.phase === 'download' ? h('progress', { class: 'upd-progress', max: 100, value: i.progress ?? 0 }) : null,
        h('div', { class: 'hint keep' + (i.phase === 'error' ? ' warn' : '') }, phaseText(i)));
      foot.replaceChildren(...(i.phase === 'error'
        ? [h('button', { type: 'button', onclick: () => openReleases(u) }, 'Open Download Page'), h('button', { type: 'button', class: 'primary', onclick: () => m.close() }, 'Close')]
        : [h('button', { type: 'button', disabled: true }, 'Please wait…')]));
      return;
    }
    if (!u.available) { m.close(); return; }
    body.replaceChildren(
      h('div', { class: 'upd-title' }, icon('system_update_alt'), h('b', {}, `Booth Dashboard ${u.latest} is available`)),
      h('div', { class: 'muted small' }, `You have ${u.current}.`),
      notesBox(u),
      u.canInstall
        ? h('div', { class: 'hint keep' }, 'Install & Restart downloads it, replaces this copy and reopens Booth Dashboard. Screens reconnect by themselves within a few seconds.')
        : h('div', { class: 'hint keep warn' }, u.whyNot));
    foot.replaceChildren(
      h('button', { type: 'button', onclick: async () => { await api('/api/update/skip', { method: 'POST', body: { version: u.latest } }).catch(() => {}); m.close(); } }, 'Skip This Version'),
      h('span', { style: { flex: 1 } }),
      h('button', { type: 'button', onclick: () => m.close() }, 'Later'),
      u.canInstall
        ? h('button', { type: 'button', class: 'primary', onclick: async () => { started = true; draw(); if (!(await installNow())) { started = false; draw(); } } }, 'Install & Restart')
        : h('button', { type: 'button', class: 'primary', onclick: () => { openReleases(u); m.close(); } }, 'Open Download Page'));
  }
  bus.on('update', draw);
  popup = { draw, close: () => m.close() };
  draw();
  return popup;
}

/** Show the pop-up by itself when a check finds a version this computer hasn't been offered yet. */
function maybePopUp() {
  const u = updateInfo();
  if (popup || !S.settings.isLocal || S.mode !== 'edit') return;
  if (!u.available || u.install || u.skip === u.latest || shownThisTime.has(u.latest)) return;
  if (document.querySelector('.modal-back')) { setTimeout(maybePopUp, 5000); return; } // wait for other pop-ups to close
  showUpdatePopup();
}

/** After an "Install & Restart": say how it went, once. */
function reportResult() {
  const r = updateInfo().lastResult;
  if (!r || ls.get('updateResultSeen', 0) === r.at) return;
  ls.set('updateResultSeen', r.at);
  if (r.ok) toast(`Booth Dashboard was updated to ${r.version}`);
  else toast('The update didn’t install: ' + r.error, 'error');
}

export function initUpdates() {
  // a moment's wait, so a window opening as the page loads (e.g. Settings) is open before the pop-up decides
  bus.on('update', () => { reportResult(); setTimeout(maybePopUp, 1500); });
  bus.on('mode', () => setTimeout(maybePopUp, 600));
}

/** Settings → Updates. */
export function updatesPanel({ group, hint, local, cleanup }) {
  const box = h('div', { class: 'upd-panel' });
  let busy = false;
  const draw = () => {
    const u = updateInfo();
    const i = u.install;
    if (u.available) shownThisTime.add(u.latest); // seen here: no need to pop up about it as well
    const auto = h('input', { type: 'checkbox', checked: u.auto !== false, disabled: !local });
    auto.addEventListener('change', async () => {
      try { S.update = await api('/api/update/auto', { method: 'POST', body: { on: auto.checked } }); bus.emit('update'); toast(auto.checked ? 'Booth Dashboard will check for updates once a day' : 'Automatic update checks are off'); }
      catch (e) { toast(e.message, 'error'); auto.checked = !auto.checked; }
    });
    const checkBtn = h('button', { type: 'button', class: 'ib', disabled: busy || u.checking || (i && i.phase !== 'error'), onclick: async () => {
      busy = true; draw();
      const r = await checkNow();
      busy = false; draw();
      if (!r.error && !r.available) toast(`You’re up to date (${r.current})`);
      else if (r.available && local && S.mode === 'edit') showUpdatePopup();
    } }, icon('refresh'), busy || u.checking ? 'Checking…' : 'Check for Updates');

    let status;
    if (i && i.phase !== 'error') status = h('div', { class: 'set-status ok' }, icon('downloading'), h('div', {}, h('b', {}, `Updating to ${u.latest}`), h('div', { class: 'small muted' }, phaseText(i))));
    else if (u.available) status = h('div', { class: 'set-status upd-new' }, icon('system_update_alt'),
      h('div', {}, h('b', {}, `Version ${u.latest} is available`), h('div', { class: 'small muted' }, u.skip === u.latest ? 'You chose to skip this version. It won’t pop up again, but you can still install it here.' : `Released on GitHub. You have ${u.current}.`)));
    else if (u.error) status = h('div', { class: 'set-status' }, icon('cloud_off'), h('div', {}, h('b', {}, 'Couldn’t check for updates'), h('div', { class: 'small muted' }, u.error)));
    else status = h('div', { class: 'set-status ok' }, icon('check_circle'), h('div', {}, h('b', {}, u.checkedAt ? 'Booth Dashboard is up to date' : 'Not checked yet'), h('div', { class: 'small muted' }, u.checkedAt ? `Latest on GitHub: ${u.latest || u.current}` : 'Press Check for Updates.')));

    const actions = [checkBtn];
    if (u.available && !(i && i.phase !== 'error')) {
      if (u.canInstall && local) actions.push(h('button', { type: 'button', class: 'ib primary', onclick: async () => { const p = showUpdatePopup({ installing: true }); if (!(await installNow())) p.close(); } }, icon('system_update_alt'), 'Install & Restart'));
      actions.push(h('button', { type: 'button', class: 'ib', onclick: () => openReleases(u) }, icon('open_in_new'), 'Open Download Page'));
    }

    box.replaceChildren(
      group('Version',
        h('div', { class: 'upd-version' }, h('span', { class: 'muted' }, 'Booth Dashboard'), h('b', {}, u.current || S.settings.appVersion || '?')),
        status,
        i && i.phase === 'error' ? h('div', { class: 'hint keep warn' }, phaseText(i)) : null,
        u.available && notesBox(u),
        h('div', { class: 'row set-actions' }, ...actions),
        h('div', { class: 'hint keep' }, `Last checked ${when(u.checkedAt)}.`)),
      group('Automatic checks',
        h('label', { class: 'inline-check' }, auto, 'Check for updates automatically once a day'),
        hint(local ? 'When a new version comes out, a pop-up offers to install it the next time you’re editing on this computer. Screens being operated are never interrupted.' : 'Only the dashboard computer can change this.')),
      group('How updates install',
        hint(u.canInstall
          ? 'Booth Dashboard downloads the new version from its GitHub Releases page, checks it, replaces the app and reopens itself. There’s nothing to drag and no Terminal command to run. Your dashboard and settings stay as they are.'
          : (u.whyNot || 'Updates install themselves in the Mac app.')),
        hint('If an update changes the Companion module, save the new one from the menu bar (Save Companion Module…) and import it in Companion.')));
  };
  draw();
  bus.on('update', draw);
  cleanup.push(() => bus.off('update', draw));
  api('/api/update').then((u) => { S.update = u; draw(); }).catch(() => {});
  return box;
}
