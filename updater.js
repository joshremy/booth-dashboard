// Check for Updates: looks at the latest release on GitHub and, in the standalone Mac app, downloads it,
// swaps it in for the installed app and restarts. Downloaded by Node (not a browser), so macOS doesn't
// mark it as quarantined and nobody has to run the xattr command.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const REPO = 'joshremy/booth-dashboard';
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const DAY = 24 * 60 * 60 * 1000;

const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) =>
      err ? reject(new Error(`${path.basename(cmd)}: ${(stderr || err.message).trim()}`)) : resolve(String(stdout))));

/** "v1.2.10" → [1, 2, 10]; compares numerically, part by part. */
function cmpVersions(a, b) {
  const pa = String(a).replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

class Updater {
  /** opts: { root, dataDir, version, autoCheck: () => bool, broadcast(state), log(msg) } */
  constructor(opts) {
    this.o = opts;
    this.file = path.join(opts.dataDir, 'update.json');
    this.resultFile = path.join(opts.dataDir, 'update-result.txt');
    this.logFile = path.join(opts.dataDir, 'update.log');
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch {}
    this.saved = saved; // { checkedAt, latest: { version, notes, url, dmg }, skip }
    this.checking = false;
    this.install = null; // { phase: 'download' | 'prepare' | 'restart', progress, error }
    this.lastResult = null; // what the last "Install & Restart" ended with (read once after restarting)
    try {
      const r = fs.readFileSync(this.resultFile, 'utf8').trim();
      fs.unlinkSync(this.resultFile);
      if (r) this.lastResult = r.startsWith('ok') ? { ok: true, version: opts.version, at: Date.now() } : { ok: false, error: r.replace(/^failed:\s*/, ''), at: Date.now() };
    } catch {}
    this.error = '';
  }

  // ---------------------------------------------------------------- where the app is
  /** The standalone app runs the server from "<App>.app/Contents/Resources/app". */
  get appPath() {
    const r = path.resolve(this.o.root);
    return /\.app\/Contents\/Resources\/app$/.test(r) ? path.resolve(r, '../../..') : null;
  }
  /** Why this copy can't install updates itself ('' = it can). */
  get whyNot() {
    if (process.platform !== 'darwin') return 'Updates install themselves only in the Mac app.';
    const app = this.appPath;
    if (!app) return 'This copy runs from the source folder: update it with git pull.';
    if (app.includes('/AppTranslocation/')) return 'Move Booth Dashboard to your Applications folder first, then open it from there.';
    try { fs.accessSync(path.dirname(app), fs.constants.W_OK); fs.accessSync(app, fs.constants.W_OK); }
    catch { return `This Mac user can’t change ${path.dirname(app)}. Download the update from GitHub instead.`; }
    return '';
  }

  // ---------------------------------------------------------------- state for the web app
  state() {
    const latest = this.saved.latest || null;
    const available = !!latest && cmpVersions(latest.version, this.o.version) > 0;
    return {
      current: this.o.version,
      latest: latest ? latest.version : null,
      notes: latest ? latest.notes : '',
      url: latest ? latest.url : RELEASES_PAGE,
      available,
      hasDownload: available && !!latest.dmg,
      skip: this.saved.skip || '',
      checkedAt: this.saved.checkedAt || 0,
      checking: this.checking,
      error: this.error,
      auto: this.o.autoCheck(),
      canInstall: !this.whyNot,
      whyNot: this.whyNot,
      install: this.install,
      lastResult: this.lastResult,
    };
  }
  changed() { this.o.broadcast(this.state()); }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.saved, null, 2));
    fs.renameSync(tmp, this.file);
  }
  skip(version) { this.saved.skip = String(version || ''); this.save(); this.changed(); }

  // ---------------------------------------------------------------- checking
  async check() {
    if (this.checking) return this.state();
    this.checking = true;
    this.error = '';
    this.changed();
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      let res;
      try {
        res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': `BoothDashboard/${this.o.version}` },
          signal: ctrl.signal,
        });
      } finally { clearTimeout(t); }
      if (res.status === 404) throw new Error('No releases on GitHub yet');
      if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. Try again in an hour.');
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const rel = await res.json();
      const dmg = (rel.assets || []).find((a) => /^Booth-Dashboard-.*\.dmg$/i.test(a.name));
      this.saved.latest = {
        version: String(rel.tag_name || '').replace(/^v/i, ''),
        // the release's "Download" section is for people installing by hand: not shown in the app
        notes: String(rel.body || '').split(/^##\s*(?:Download|Installing)\b/im)[0].trim().slice(0, 8000),
        url: rel.html_url || RELEASES_PAGE,
        dmg: dmg ? { name: dmg.name, url: dmg.browser_download_url, size: dmg.size, digest: dmg.digest || '' } : null,
      };
      this.saved.checkedAt = Date.now();
      this.save();
      const s = this.state();
      this.o.log(`[update] checked GitHub: latest ${s.latest}, this is ${s.current}${s.available ? ' (update available)' : ''}`);
    } catch (e) {
      this.error = e.name === 'AbortError' ? 'GitHub didn’t answer. Is this computer online?' : e.cause?.code === 'ENOTFOUND' ? 'Can’t reach GitHub. Is this computer online?' : e.message;
      this.saved.checkedAt = Date.now(); // a failed automatic check waits a day too, rather than retrying every hour
      this.save();
      this.o.log('[update] check failed: ' + this.error);
    } finally {
      this.checking = false;
      this.changed();
    }
    return this.state();
  }

  /** Checks once a day while "Check automatically" is on (looked at every hour, and shortly after starting). */
  startAuto() {
    const tick = () => {
      if (this.o.autoCheck() && Date.now() - (this.saved.checkedAt || 0) >= DAY) this.check();
    };
    setTimeout(tick, 20 * 1000);
    setInterval(tick, 60 * 60 * 1000).unref();
  }

  // ---------------------------------------------------------------- installing
  setInstall(phase, progress = null, error = '') {
    this.install = phase ? { phase, progress, error } : null;
    this.changed();
  }

  /** Download the new app, check it, then hand over to a small script that quits this app, swaps it and reopens it. */
  async installUpdate() {
    if (this.install && !this.install.error) throw new Error('An update is already being installed');
    const why = this.whyNot;
    if (why) throw new Error(why);
    const s = this.state();
    if (!s.available) throw new Error('Booth Dashboard is up to date');
    if (!s.hasDownload) throw new Error('The latest release has no .dmg to download');
    const latest = this.saved.latest;
    this.setInstall('download', 0);
    this.run(latest).catch((e) => {
      this.o.log('[update] install failed: ' + e.message);
      this.setInstall('error', null, e.message);
    });
    return this.state();
  }

  async run(latest) {
    const app = this.appPath;
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'booth-dashboard-update-'));
    const dmg = path.join(work, latest.dmg.name);
    const mnt = path.join(work, 'mnt');
    const fresh = path.join(work, 'Booth Dashboard.app');

    // 1. download, showing progress
    const res = await fetch(latest.dmg.url, { headers: { 'User-Agent': `BoothDashboard/${this.o.version}` }, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
    const total = +res.headers.get('content-length') || latest.dmg.size || 0;
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(dmg);
    let got = 0, shown = 0;
    for await (const chunk of res.body) {
      hash.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      const pct = total ? Math.floor((got / total) * 100) : null;
      if (pct !== null && pct !== shown) { shown = pct; this.setInstall('download', pct); }
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
    const want = String(latest.dmg.digest || '').replace(/^sha256:/i, '').toLowerCase();
    if (want && hash.digest('hex') !== want) throw new Error('The download didn’t match GitHub’s checksum. Try again.');

    // 2. open the disk image and copy the app out of it
    this.setInstall('prepare');
    fs.mkdirSync(mnt);
    await run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mnt]);
    try {
      const inside = path.join(mnt, 'Booth Dashboard.app');
      if (!fs.existsSync(inside)) throw new Error('The disk image has no Booth Dashboard.app');
      await run('/usr/bin/ditto', [inside, fresh]);
    } finally {
      await run('/usr/bin/hdiutil', ['detach', mnt, '-force']).catch(() => {});
    }
    fs.rmSync(dmg, { force: true });

    // 3. check it's a whole, working copy of the version we expect
    const v = (await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(fresh, 'Contents/Info.plist')])).trim();
    if (cmpVersions(v, latest.version) !== 0) throw new Error(`The download is version ${v}, not ${latest.version}`);
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', fresh]);
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh]).catch(() => {});

    // 4. the menu bar app that started this server: it's quit so the app can be replaced
    let appPid = 0;
    try {
      const comm = (await run('/bin/ps', ['-o', 'comm=', '-p', String(process.ppid)])).trim();
      if (comm.endsWith('/Contents/MacOS/BoothDashboard')) appPid = process.ppid;
    } catch {}

    // 5. hand over to the script (it keeps going after this server stops)
    this.setInstall('restart');
    const script = path.join(work, 'install.sh');
    fs.writeFileSync(script, INSTALL_SCRIPT);
    this.o.log(`[update] installing ${latest.version} over ${app}`);
    const log = fs.openSync(this.logFile, 'a');
    const child = spawn('/bin/zsh', [script, String(appPid), String(process.pid), fresh, app, this.resultFile, work], {
      detached: true,
      stdio: ['ignore', log, log],
    });
    child.unref();
  }
}

// $1 menu bar app pid (0 = none)  $2 server pid  $3 new app  $4 installed app  $5 result file  $6 work folder
const INSTALL_SCRIPT = `#!/bin/zsh
APP_PID=$1; SERVER_PID=$2; NEW=$3; DEST=$4; RESULT=$5; WORK=$6
echo "=== $(date) installing $NEW over $DEST"
# Quit Booth Dashboard (the menu bar app stops its server as it quits)
PID=$APP_PID; [ "$PID" = 0 ] && PID=$SERVER_PID
kill -TERM $PID 2>/dev/null
for i in {1..75}; do kill -0 $PID 2>/dev/null || break; sleep 0.2; done
kill -0 $PID 2>/dev/null && kill -KILL $PID 2>/dev/null
sleep 0.5
# Swap the apps, putting the old one back if anything goes wrong
OLD="$DEST.old-$$"
if mv "$DEST" "$OLD"; then
  if mv "$NEW" "$DEST"; then
    rm -rf "$OLD"
    xattr -dr com.apple.quarantine "$DEST" 2>/dev/null
    echo ok > "$RESULT"; echo "installed"
  else
    rm -rf "$DEST"; mv "$OLD" "$DEST"
    echo "failed: couldn't put the new app in place (see update.log in the data folder)" > "$RESULT"; echo "move failed, restored"
  fi
else
  echo "failed: couldn't move the old app aside (see update.log in the data folder)" > "$RESULT"; echo "couldn't move old app"
fi
open -a "$DEST" --args --background
rm -rf "$WORK"
`;

module.exports = { Updater, cmpVersions, RELEASES_PAGE };
