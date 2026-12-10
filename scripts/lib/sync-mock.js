/* A stand-in for DJ HQ's cloud-folder sync routes (the HTTP contract, docs/arch/sync/api.md on the
 * engine branch; the UI's view of it: docs/arch/sync/ui.md), for the UI's own checks only:
 * scripts/test-sync-ui.js (node) and the screens tool's group syn (in the page, as a fetch layer,
 * scripts/screens/fixtures/syn/support.js).
 *
 * A named fixture puts it in a state (off, synced, conflicts, locked, dormant, …); every route then
 * answers the way the contract says, from made-up computers, folders and files, and changes its
 * state the way the real one would (enable, join, resolve, stop …). Nothing here touches a file.
 *
 *   const SyncMock = require('./lib/sync-mock');            // node
 *   const m = SyncMock.create('synced', { home: '/Users/you', version: '3.6.0' });   // version: this DJ HQ's
 *   m.handle('GET', '/api/sync/status')                      // → { status: 200, json: {...} }
 *   SyncMock.install(window, m, { uids: [...] })             // in a page: window.fetch answers from it
 *
 * In a page the file is evaluated as a plain script (window.SyncMock). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SyncMock = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  // the music folders' uids: the two the sample home has (Trance, Bandcamp purchases), two only on Studio PC
  const R1 = 'a1a1a1a1a1a1a1a1', R2 = 'b2b2b2b2b2b2b2b2', R3 = 'c3c3c3c3c3c3c3c3', R4 = 'd4d4d4d4d4d4d4d4';
  const SELF = { id: '6f1c2a4e-9b3d-4c5e-8f7a-1b2c3d4e5f60', name: 'MacBook Air', platform: 'darwin' };
  const STUDIO = { id: '0a9b8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d', name: 'Studio PC', platform: 'win32' };
  const LAPTOP = { id: '5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716', name: 'Laptop', platform: 'linux' };
  const clone = v => v === undefined ? v : JSON.parse(JSON.stringify(v));

  /** the fixture's world: where the cloud drives are on this computer, what the folder holds */
  function world(home) {
    const gdrive = home + '/Library/CloudStorage/GoogleDrive-you@example.com/My Drive';
    const dropbox = home + '/Dropbox';
    return {
      gdrive, dropbox,
      det: { candidates: [{ provider: 'gdrive', label: 'Google Drive (you@example.com)', path: gdrive }, { provider: 'dropbox', label: 'Dropbox', path: dropbox }],
             data_dir_in_cloud: false, roots_in_cloud: [] },
      plan: {
        roots: [
          { uid: R1, label: 'Trance', others: [{ machine_name: 'Studio PC', path: 'D:\\Music\\Trance' }], proposed_path: home + '/Music/Trance', match_count: 9 },
          { uid: R3, label: 'Techno', others: [{ machine_name: 'Studio PC', path: 'D:\\Music\\Techno' }, { machine_name: 'Laptop', path: '/home/dj/Music/Techno' }], proposed_path: null, match_count: 0 },
          { uid: R4, label: 'Vinyl rips', others: [{ machine_name: 'Studio PC', path: 'G:\\My Drive\\Vinyl rips', cloud: { provider: 'gdrive', rel: 'Vinyl rips' } }],
            proposed_path: gdrive + '/Vinyl rips', match_count: 41 },
        ],
        files_ambiguous: [{ key: '@' + R1 + '/Nova Pulse - Daybreak.wav',
                            candidates: [home + '/Music/Trance/Nova Pulse - Daybreak.wav', home + '/Music/Trance/old/Nova Pulse - Daybreak.wav'] }],
        conflicts_preview: 12,
        machine: { machine_name: 'Studio PC', inbox_dir: 'D:\\Downloads', rekordbox: true, do_all: true },
      },
      // the engine's kinds for records are track_<field> / file_<field> (the contract's bare pin, cues … too)
      conflicts: [
        // settings as the engine sends them: its internal label, and label_key for the page's words
        { id: 'c1', doc: 'shared/settings', key: '["prefs","theme"]', kind: 'pref', label: 'theme', label_key: 'pref.theme',
          local: { value: 'dark', at: Date.now() - 5 * MIN, machine_name: SELF.name }, remote: { value: 'light', at: Date.now() - 22 * MIN, machine_name: STUDIO.name } },
        { id: 'c2', doc: 'shared/settings', key: '["settings","key_format"]', kind: 'setting', label: 'key_format', label_key: 'setting.key_format',
          local: { value: 'camelot', at: Date.now() - 3 * HOUR, machine_name: SELF.name }, remote: { value: 'openkey', at: Date.now() - 2 * HOUR, machine_name: STUDIO.name } },
        { id: 'c3', doc: 'shared/tracks', key: '["t","900004","pin"]', kind: 'track_pin', label: 'Kessler & Monroe — Half Light',
          local: { value: { file: '@' + R1 + '/Kessler & Monroe - Half Light.wav' }, at: Date.now() - DAY, machine_name: SELF.name },
          remote: { value: { file: '@' + R2 + '/Kessler & Monroe - Half Light (2).wav', by_hand: true }, at: Date.now() - 4 * HOUR, machine_name: STUDIO.name } },
        { id: 'c4', doc: 'shared/files', key: '["f","@' + R2 + '/Ida Lennox - Second Sun (Extended Mix).wav","cues"]', kind: 'file_cues', label: 'Ida Lennox - Second Sun (Extended Mix).wav',
          local: { value: [{ kind: 'hot', slot: 0, ms: 32100 }, { kind: 'hot', slot: 1, ms: 64500 }, { kind: 'memory', ms: 96200, comment: 'break' }], at: Date.now() - 40 * MIN, machine_name: SELF.name },
          remote: { value: [{ kind: 'hot', slot: 0, ms: 32100 }, { kind: 'hot', slot: 1, ms: 65000 }], at: Date.now() - 35 * MIN, machine_name: STUDIO.name } },
        { id: 'c5', doc: 'shared/tracks', key: '["t","900007","edit"]', kind: 'track_edit', label: 'Faye Idris — Paper Lanterns',
          local: { value: { artist: 'Faye Idris', title: 'Paper Lanterns' }, at: Date.now() - 2 * DAY, machine_name: SELF.name },
          remote: { value: { artist: 'Faye Idris', title: 'Paper Lanterns (Original Mix)' }, at: Date.now() - DAY, machine_name: STUDIO.name } },
      ],
      // GET /api/sync/audio-conflicts items (docs/arch/sync/music.md on the music branch); times in seconds
      audio: [
        { root_uid: R1, path: home + "/Music/Trance/Castellan - Orbital Drift (Club Mix) (Studio PC's conflicted copy 2026-12-03).wav",
          original: home + '/Music/Trance/Castellan - Orbital Drift (Club Mix).wav', machine_hint: 'Studio PC', pattern: 'conflicted_copy',
          original_exists: true, size: 61834112, mtime: 1796280300, original_size: 61833984, original_mtime: 1796236200 },
        { root_uid: R1, path: home + '/Music/Trance/Aurelia Kane - Glasshouse-Laptop.wav', original: home + '/Music/Trance/Aurelia Kane - Glasshouse.wav',
          machine_hint: 'Laptop', pattern: 'machine_suffix', original_exists: true, size: 48211968, mtime: 1796290000, original_size: 48211968, original_mtime: 1796100000 },
        { root_uid: R1, path: home + '/Music/Trance/Noor Vale - Tidewater (1).wav', original: home + '/Music/Trance/Noor Vale - Tidewater.wav',
          machine_hint: '', pattern: 'numbered', original_exists: false, size: 52428800, mtime: 1796300000, original_size: null, original_mtime: null },
      ],
    };
  }

  const OFF = () => ({
    enabled: false, folder: null, provider: null, state: 'off', last_sync: null, machine: clone(SELF), new_computer: false,
    machines: [], conflicts: 0, scope: { settings: true, playlists: true, files: true }, private_links: 'unset',
    dormant: { roots: [], files: 0 }, locks: [], cloud_only: {},
    data_gen: 1, private_links_count: 1,   // the engine's additions the page reads
  });
  // the Laptop runs an older DJ HQ; this computer and Studio PC the same one (w.version)
  const ON = (w, now) => Object.assign(OFF(), {
    enabled: true, folder: w.gdrive + '/DJ HQ Sync', provider: 'gdrive', state: 'synced', last_sync: now - 2 * MIN,
    private_links: 'accepted',
    machines: [Object.assign(clone(SELF), { app_version: w.version, last_seen: now, self: true }),
               Object.assign(clone(STUDIO), { app_version: w.version, last_seen: now - 3 * MIN, self: false }),
               Object.assign(clone(LAPTOP), { app_version: '3.5.2', last_seen: now - 2 * DAY, self: false })],
  });

  /** the fixtures: (world, now) → { status, and what else the routes answer } */
  const FIXTURES = {
    off: (w) => ({ status: OFF() }),
    // the welcome screen's join: the folder holds a setup
    join: (w) => ({ status: OFF(), profile: true }),
    // a set-up with private links here (the what-to-sync step asks)
    'off-private': (w) => ({ status: OFF(), exportInfo: { libraries: [{ name: 'Trance Selection', private_link: true }, { name: 'Warm-up', private_link: false }] } }),
    // a set-up whose folder got a setup meanwhile (409 on enable)
    race: (w) => ({ status: OFF(), raceProfile: true }),
    synced: (w, now) => ({ status: ON(w, now) }),
    alone: (w, now) => ({ status: Object.assign(ON(w, now), { machines: [Object.assign(clone(SELF), { app_version: w.version, last_seen: now, self: true })] }) }),
    syncing: (w, now) => ({ status: Object.assign(ON(w, now), { state: 'syncing' }) }),
    conflicts: (w, now) => ({ status: Object.assign(ON(w, now), { state: 'conflicts', conflicts: w.conflicts.length }), conflicts: w.conflicts }),
    locked: (w, now) => ({ status: Object.assign(ON(w, now), { locks: [{ root_uid: R1, label: 'Trance', machine: STUDIO.id, machine_name: STUDIO.name, op: 'tags', since: now - MIN, expires: now + 4 * MIN, self: false }] }),
                           locked: { paths: ['/api/tag', '/api/rename', '/api/aiff', '/api/convert', '/api/collection/delete'], machine: STUDIO.id, machine_name: STUDIO.name, op: 'tags', since: now - MIN } }),
    dormant: (w, now) => ({
      status: Object.assign(ON(w, now), {
        dormant: { roots: [{ uid: R3, label: 'Techno', hint: { machine: 'Studio PC', path: 'D:\\Music\\Techno' } },
                           { uid: R4, label: 'Vinyl rips', hint: { machine: 'Studio PC', path: 'G:\\My Drive\\Vinyl rips', cloud: { provider: 'gdrive', rel: 'Vinyl rips' } } }],
                   files: 37 },
        cloud_only: { [R1]: 12 },
      }),
      availability: { roots: { [R1]: { local: 9, online_only: 12, unknown: 0, label: 'Trance', cloud: { provider: 'gdrive', label: 'Google Drive' }, lease: true },
                               [R2]: { local: 2, online_only: 0, unknown: 0, label: 'Bandcamp purchases', cloud: null, lease: false } },
                      scanning: false, unsynced_cloud: [] },
      audio: w.audio,
    }),
    // sync off, a music folder in Dropbox (availability's unsynced_cloud), some of its files only online
    unsynced: (w) => ({
      status: Object.assign(OFF(), { cloud_only: { [R1]: 3 } }),
      availability: { roots: { [R1]: { local: 6, online_only: 3, unknown: 0, label: 'Trance', cloud: { provider: 'dropbox', label: 'Dropbox' }, lease: false },
                               [R2]: { local: 2, online_only: 0, unknown: 0, label: 'Bandcamp purchases', cloud: null, lease: false } },
                      scanning: false, unsynced_cloud: [R1] },
    }),
    // the engine stops with error sync_new_computer until the question is answered
    'new-computer': (w, now) => ({ status: Object.assign(ON(w, now), { new_computer: true, new_computer_names: { was: 'Old MacBook', now: SELF.name }, state: 'error', error: 'sync_new_computer' }) }),
    'private-unset': (w, now) => ({ status: Object.assign(ON(w, now), { private_links: 'unset', private_links_count: 2 }) }),
    waiting: (w, now) => ({ status: Object.assign(ON(w, now), { state: 'waiting_drive', error: 'offline' }) }),
    'not-downloaded': (w, now) => ({ status: Object.assign(ON(w, now), { state: 'not_downloaded' }) }),
    paused: (w, now) => ({ status: Object.assign(ON(w, now), { state: 'paused_update', error: 'update_needed' }) }),
    'read-only': (w, now) => ({ status: Object.assign(ON(w, now), { state: 'read_only' }) }),
    error: (w, now) => ({ status: Object.assign(ON(w, now), { state: 'error', error: 'sync_timeout' }) }),
  };

  const SUB = 'DJ HQ Sync';
  const subOf = p => { const s = String(p || '').replace(/[\\/]+$/, ''); return /(^|[\\/])DJ HQ Sync$/i.test(s) ? s : s + (s.includes('\\') && !s.includes('/') ? '\\' : '/') + SUB; };

  function create(name = 'off', o = {}) {
    if (!FIXTURES[name]) throw new Error('no sync fixture ' + name);
    const home = o.home || '/Users/you', now = o.now || Date.now();
    const w = Object.assign(world(home), { version: o.version || '3.6.0' });
    const fx = FIXTURES[name](w, now);
    const S = {
      name, home, w, st: fx.status, profile: !!fx.profile, raceProfile: !!fx.raceProfile,
      conflicts: clone(fx.conflicts || []), audio: clone(fx.audio || []),
      availability: clone(fx.availability || { roots: { [R1]: { local: 9, online_only: 0, unknown: 0, label: 'Trance', cloud: null, lease: false },
                                                         [R2]: { local: 2, online_only: 0, unknown: 0, label: 'Bandcamp purchases', cloud: null, lease: false } },
                                               scanning: false, unsynced_cloud: [] }),
      exportInfo: fx.exportInfo || null, locked: fx.locked || null,
      calls: [],   // [method, path, body]: what the page asked
    };
    const status = () => clone(S.st);
    const bump = () => { S.st.data_gen = (Number(S.st.data_gen) || 0) + 1; };
    const ok = json => ({ status: 200, json });
    // the sync routes' errors as the engine sends them: {…details, error: code, code, vars?, message}
    const fail = (status, code, extra) => ({ status, json: Object.assign({}, extra || {}, { error: code, code, message: 'sync: ' + code }) });
    const hasProfile = folder => S.profile && String(folder || '').startsWith(w.gdrive);

    const routes = {
      'GET /api/sync/status': () => ok(status()),
      // the engine adds has_profile (its DJ HQ Sync holds a setup) and, for some drives, account
      'POST /api/sync/detect': () => ok(Object.assign(clone(w.det), { candidates: w.det.candidates.map(c => Object.assign(clone(c), { has_profile: !!hasProfile(c.path) })) })),
      'POST /api/sync/check': b => {
        const f = String(b && b.folder || '');
        if (!f || !/^(\/|[A-Za-z]:\\)/.test(f)) return ok({ ok: false, error: 'sync_folder_none' });
        if (f === '/' || /^[A-Za-z]:\\?$/.test(f)) return ok({ ok: false, error: 'sync_folder_root' });
        if (f.startsWith(home + '/Music')) return ok({ ok: false, error: 'sync_folder_in_collection' });
        // the engine's additions: the sync folder itself, the drive, warnings (not_cloud: a folder no known drive holds)
        const provider = f.startsWith(w.gdrive) ? 'gdrive' : f.startsWith(w.dropbox) ? 'dropbox' : null;
        const base = { folder: subOf(f), provider, warnings: provider ? [] : ['not_cloud'] };
        if (hasProfile(f)) return ok({ ok: true, ...base, profile: { machines: [{ id: STUDIO.id, name: STUDIO.name, platform: STUDIO.platform }, { id: LAPTOP.id, name: LAPTOP.name, platform: LAPTOP.platform }],
                                                          format_version: 1, readable: true, writable: true } });
        return ok({ ok: true, ...base, profile: null });
      },
      'POST /api/sync/enable': b => {
        if (hasProfile(b.folder) || S.raceProfile) { S.profile = true; S.raceProfile = false; return fail(409, 'sync_has_profile'); }
        Object.assign(S.st, { enabled: true, folder: subOf(b.folder), provider: b.folder.startsWith(w.dropbox) ? 'dropbox' : 'gdrive', state: 'synced',
                              last_sync: Date.now(), scope: clone(b.scope), private_links: b.private_links,
                              machines: [Object.assign(clone(SELF), { app_version: w.version, last_seen: Date.now(), self: true })] });
        return ok(status());
      },
      'POST /api/sync/join/plan': b => hasProfile(b.folder) ? ok(clone(w.plan)) : fail(404, 'sync_folder_none'),
      'POST /api/sync/join/probe': b => {
        const r = w.plan.roots.find(x => x.uid === b.uid), p = String(b.path || '');
        if (!r) return fail(404, 'root_not_found');
        return ok({ match_count: p === r.proposed_path ? r.match_count : /techno/i.test(p) ? 23 : 0 });
      },
      'POST /api/sync/join/apply': b => {
        const away = w.plan.roots.filter(r => !b.roots || b.roots[r.uid] == null);
        const n = b.bulk === 'ask' ? w.plan.conflicts_preview : 0;
        Object.assign(S.st, {
          enabled: true, folder: subOf(b.folder), provider: 'gdrive', state: n ? 'conflicts' : 'synced', last_sync: Date.now(),
          scope: clone(b.scope), private_links: b.private_links, conflicts: n,
          machines: ON(w, Date.now()).machines,
          dormant: { roots: away.map(r => ({ uid: r.uid, label: r.label, hint: { machine: r.others[0].machine_name, path: r.others[0].path, cloud: r.others[0].cloud } })), files: away.length ? 14 : 0 },
        });
        if (n) S.conflicts = clone(w.conflicts);
        bump();
        return ok(status());
      },
      'POST /api/sync/now': () => { S.st.last_sync = Date.now(); if (S.st.state === 'syncing') S.st.state = S.st.conflicts ? 'conflicts' : 'synced'; return ok(status()); },
      'POST /api/sync/disable': b => {
        if (!['none', 'machine', 'all'].includes(b && b.remove)) return fail(400, 'sync_invalid', { vars: { doc: 'disable', what: 'remove' } });
        S.st = Object.assign(OFF(), { data_gen: S.st.data_gen });
        return ok(status());
      },
      'GET /api/sync/conflicts': () => ok({ items: clone(S.conflicts) }),
      'POST /api/sync/conflicts/resolve': b => {
        const ids = new Set(((b && b.items) || []).map(x => x.id));
        const picked = S.conflicts.filter(x => ids.has(x.id));
        S.conflicts = S.conflicts.filter(x => !ids.has(x.id));
        S.st.conflicts = S.conflicts.length;
        if (!S.conflicts.length && S.st.state === 'conflicts') S.st.state = 'synced';
        if (picked.some(x => (b.items.find(i => i.id === x.id) || {}).pick === 'remote')) bump();
        return ok({ left: S.conflicts.length });
      },
      'POST /api/sync/private-links': b => { S.st.private_links = b.accept ? 'accepted' : 'declined'; return ok(status()); },
      'POST /api/sync/new-computer': () => {
        S.st.new_computer = false;
        delete S.st.new_computer_names;
        if (S.st.error === 'sync_new_computer') { delete S.st.error; S.st.state = 'synced'; }
        return ok(status());
      },
      'POST /api/sync/roots/map': b => {
        S.st.dormant.roots = S.st.dormant.roots.filter(r => r.uid !== b.uid);
        if (!S.st.dormant.roots.length) S.st.dormant.files = 0;
        return ok(status());
      },
      'GET /api/collection/availability': () => ok(clone(S.availability)),
      'GET /api/sync/audio-conflicts': () => ok({ items: clone(S.audio) }),
      // {items: the copies left, report: {done, errors, error_items, undo}}; a copy no longer listed: conflict_gone
      'POST /api/sync/audio-conflicts/resolve': b => {
        const asked = ((b && b.items) || []).filter(x => x && x.path);
        const known = new Set(S.audio.map(x => x.path));
        const done = asked.filter(x => known.has(x.path)), gone = asked.filter(x => !known.has(x.path));
        S.audio = S.audio.filter(x => !done.some(d => d.path === x.path));
        const base = p => String(p).split(/[\\/]/).pop();
        return ok({ items: clone(S.audio), report: {
          done: done.map(x => ({ path: x.path, action: x.action })),
          errors: gone.map(x => base(x.path) + ' is no longer a conflict copy in the collection'),
          // core.errItem: named only when the text starts with "<name>:"
          error_items: gone.map(x => ({ name: base(x.path), code: 'conflict_gone', vars: { name: base(x.path) }, text: base(x.path) + ' is no longer a conflict copy in the collection' })),
          undo: done.filter(x => x.action !== 'keep_both').map((x, i) => ({ key: 'f:' + x.path, at: 1796300000000 + i })),
        } });
      },
    };

    /** does the mock answer this path (else the real server does) */
    function handles(method, path, body) {
      if (routes[method + ' ' + path]) return true;
      if (path === '/api/config/export-info' && S.exportInfo) return true;
      if (path === '/api/reveal' && body && S.st.folder && body.path === S.st.folder) return true;
      return !!(S.locked && method === 'POST' && S.locked.paths.includes(path));
    }
    function handle(method, path, body) {
      S.calls.push([method, path, clone(body)]);
      // a file action in a folder another computer holds: the music side's answer (server.ts errBody,
      // the default), or (S.locked.shape 'contract') the bare one of docs/arch/sync/api.md
      if (S.locked && method === 'POST' && S.locked.paths.includes(path)) {
        const L = S.locked;
        return L.shape === 'contract'
          ? { status: 423, json: { error: 'sync_locked', machine_name: L.machine_name, op: L.op, since: L.since } }
          : { status: 423, json: { error: 'sync_locked', code: 'sync_locked', machine_name: L.machine_name, op: L.op, since: L.since,
                                   vars: { machine_name: L.machine_name, machine: L.machine, op: L.op, since: L.since, root_uid: R1, label: 'Trance' } } };
      }
      if (path === '/api/config/export-info' && S.exportInfo) return ok(clone(S.exportInfo));
      if (path === '/api/reveal') return ok({ ok: true });
      const r = routes[method + ' ' + path];
      return r ? r(body || {}) : { status: 404, json: null, text: 'not found' };
    }
    return { S, handles, handle, uids: { R1, R2, R3, R4 }, machines: { SELF, STUDIO, LAPTOP } };
  }

  /** the view's music folders get uids (the server's view has none yet: docs/arch/sync/ui.md) */
  function addUids(j, uids) {
    let changed = false;
    const put = roots => (Array.isArray(roots) ? roots : []).forEach((r, i) => { if (r && !r.uid && uids[i]) { r.uid = uids[i]; changed = true; } });
    if (j && j.collection && j.collection.roots) put(j.collection.roots);
    if (j && Array.isArray(j.roots) && j.files) put(j.roots);   // /api/collection/view
    return changed;
  }

  /** In a page: window.fetch answers the sync routes from `mock` (after `delay` ms), the rest goes to
   *  the real server; views coming back get `uids` on their music folders. */
  function install(win, mock, o = {}) {
    const orig = win.__syncMockFetch || win.fetch.bind(win);
    win.__syncMockFetch = orig;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    win.fetch = async (input, init = {}) => {
      const u = new URL(typeof input === 'string' ? input : input.url, win.location.href);
      const method = String(init.method || 'GET').toUpperCase();
      let body;
      try { body = init.body ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
      if (mock.handles(method, u.pathname, body)) {
        if (o.delay) await sleep(typeof o.delay === 'function' ? o.delay(u.pathname) : o.delay);
        const r = mock.handle(method, u.pathname, body);
        return r.json === null
          ? new win.Response(r.text || '', { status: r.status, headers: { 'Content-Type': 'text/plain' } })
          : new win.Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } });
      }
      const res = await orig(input, init);
      if (!o.uids || !(res.headers.get('content-type') || '').includes('json')) return res;
      const j = await res.clone().json().catch(() => null);
      if (!j || typeof j !== 'object' || !addUids(j, o.uids)) return res;
      return new win.Response(JSON.stringify(j), { status: res.status, headers: { 'Content-Type': 'application/json' } });
    };
    return mock;
  }

  return { create, install, addUids, FIXTURES: Object.keys(FIXTURES), subOf };
});
