// Reads the full list of Companion variables (every connection's variables, with descriptions)
// and their current values, the same way Companion's own Variables page does. Read-only.
//
// Companion's HTTP API can only read one variable at a time by name, so the list comes from the
// web socket Companion's own web interface uses (/trpc): the "variables.definitions.watch"
// subscription and the "variables.values.connection" query. If a future Companion changes this,
// the Variables tab simply falls back to the variables you've added yourself.
'use strict';

class CompanionCatalog {
  /** opts: { target(): { host, port } | null, log(msg) } */
  constructor(opts) {
    this.o = opts;
    this.defs = new Map(); // label -> Map(name -> description)
    this.pages = []; // [{ page, name, count }] in Companion's page order
    this.grid = null; // { minRow, maxRow, minColumn, maxColumn }
    this.ws = null;
    this.connected = false;
    this.ready = false;
    this.error = '';
    this.updated = 0;
    this.nextId = 10;
    this.pending = new Map(); // id -> { resolve, reject, timer }
    this.wantRefresh = null;
    setInterval(() => this.ensure(), 5000);
    setTimeout(() => this.ensure(), 1500);
  }

  ensure() {
    if (this.ws || typeof WebSocket === 'undefined') return;
    const t = this.o.target();
    if (!t?.host) return;
    let ws;
    try { ws = new WebSocket(`ws://${t.host}:${t.port}/trpc`); } catch (e) { this.error = e.message; return; }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.error = '';
      ws.send(JSON.stringify({ id: 1, method: 'subscription', params: { path: 'variables.definitions.watch' } }));
      ws.send(JSON.stringify({ id: 2, method: 'subscription', params: { path: 'pages.watch' } }));
      ws.send(JSON.stringify({ id: 3, method: 'subscription', params: { path: 'userConfig.watchConfig' } }));
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.id === 1) return this.onDefs(m);
      if (m.id === 2) return this.onPages(m);
      if (m.id === 3) return this.onConfig(m);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message || 'Companion error'));
      else p.resolve(m.result?.data);
    };
    const gone = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Companion connection closed')); }
      this.pending.clear();
    };
    ws.onclose = gone;
    ws.onerror = () => { this.error = 'Could not read the variable list from Companion'; gone(); try { ws.close(); } catch {} };
  }

  onDefs(m) {
    const d = m.result?.data;
    if (m.error) { this.error = m.error.message || 'Companion refused the variable list'; return; }
    if (!d || !d.type) return;
    if (d.type === 'init') {
      this.defs.clear();
      for (const [label, vars] of Object.entries(d.variables || {})) this.setGroup(label, vars);
    } else if (d.type === 'set') {
      const cur = this.defs.get(d.label) || new Map();
      for (const [name, def] of Object.entries(d.variables || {})) if (def) cur.set(name, def.description || '');
      this.defs.set(d.label, cur);
    } else if (d.type === 'remove') {
      this.defs.delete(d.label);
    } else if (d.type === 'patch') {
      // partial update: easiest to fetch the whole list again shortly
      clearTimeout(this.wantRefresh);
      this.wantRefresh = setTimeout(() => this.restart(), 3000);
    }
    this.ready = true;
    this.updated = Date.now();
  }
  /** Page names (and how many buttons each page has) — the same list as Companion's Buttons page. */
  onPages(m) {
    const d = m.result?.data;
    if (!d || !d.type) return;
    if (d.type !== 'init') {
      // a page was renamed / added / moved: re-read the whole list shortly
      clearTimeout(this.wantRefresh);
      this.wantRefresh = setTimeout(() => this.restart(), 2000);
      return;
    }
    this.pages = (d.order || []).map((id, i) => {
      const pg = d.pages?.[id] || {};
      let count = 0;
      for (const row of Object.values(pg.controls || {})) count += Object.keys(row || {}).length;
      return { page: i + 1, name: pg.name || '', count };
    });
  }
  onConfig(m) {
    const d = m.result?.data;
    const g = d?.gridSize || d?.config?.gridSize;
    if (g && Number.isFinite(g.maxRow)) this.grid = { minRow: g.minRow ?? 0, maxRow: g.maxRow, minColumn: g.minColumn ?? 0, maxColumn: g.maxColumn };
  }
  pageList() {
    if (!this.ws) this.ensure();
    return { ok: this.pages.length > 0, pages: this.pages, grid: this.grid };
  }

  setGroup(label, vars) {
    const map = new Map();
    for (const [name, def] of Object.entries(vars || {})) if (def) map.set(name, def.description || '');
    this.defs.set(label, map);
  }
  restart() {
    const ws = this.ws;
    this.ws = null;
    this.connected = false;
    try { ws?.close(); } catch {}
    this.ensure();
  }

  query(path, input) {
    return new Promise((resolve, reject) => {
      if (!this.ws || !this.connected) { this.ensure(); return reject(new Error('Not connected to Companion')); }
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Companion did not answer')); }, 4000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method: 'query', params: { path, input } }));
    });
  }

  /** Current values of every variable of one connection ("internal", "custom", or a connection label). */
  async values(label) {
    const v = await this.query('variables.values.connection', { label });
    const out = {};
    for (const [k, x] of Object.entries(v || {})) out[k] = x == null ? null : typeof x === 'object' ? JSON.stringify(x) : String(x);
    return out;
  }

  /** The whole list, grouped by connection: internal first, then custom, then connections A–Z. */
  async catalog() {
    let custom = [];
    try { custom = Object.keys(await this.values('custom')).sort(); } catch {}
    const labels = [...this.defs.keys()].filter((l) => l !== 'image').sort((a, b) => (a === 'internal' ? -1 : b === 'internal' ? 1 : a.localeCompare(b)));
    const groups = labels.map((label) => ({ label, vars: [...this.defs.get(label)].sort((a, b) => a[0].localeCompare(b[0])) }));
    if (custom.length) groups.splice(labels[0] === 'internal' ? 1 : 0, 0, { label: 'custom', vars: custom.map((n) => [n, 'Custom variable']) });
    return { ok: this.ready, error: this.ready ? '' : this.error || (this.connected ? 'Loading…' : 'Not connected to Companion'), updated: this.updated, groups };
  }
}

module.exports = { CompanionCatalog };
