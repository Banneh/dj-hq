/* The header and the parts that stay over a page: the Tasks panel (SHL-07), the guide (SHL-08), the search
 * field (SHL-09), the player (SHL-10), the toasts (SHL-11) and the Notifications panel (SHL-19). */
"use strict";
const { clickJs, until } = require("../../scenario-lib");
const KEY = require("../key/lib");
const RB = require("../rbl/data");
const { CM, ST, VIEW, ask, home, calm, closeAll, shows, both } = require("./lib");

// ---- SHL-07: the Tasks panel ----
/** one Download all with `n` tracks of the playlist's own list (every other one brought no file) */
const bulkItems = (n) => `DATA.tracks.slice(0, ${n}).map((r, i) => {
    const name = [r.artist, r.title].filter(Boolean).join(' - '), bad = i % 3 === 1;
    return { id: 9100 + i, label: name, status: bad ? 'failed' : 'done', msg: bad ? t('app.queue.noFileBulk') : name + '.wav',
             dl: { url: 'https://www.dropbox.com/s/sample/' + i + '.wav?dl=0', id: '', name } };
  })`;
const OPEN = `qToggle(document.getElementById('btn-queue')); return true;`;
/** the typical data: a Download all that is running with a failure, and a finished Bandcamp run (as ported) */
const RUNNING_TYPICAL = `
  QUEUE = []; Q_OPEN.clear();
  const now = Date.now();
  QUEUE.push({ id: 9001, label: tn('playlist.missing.dlAllTask', 4), status: 'running', started: now - 40000, done: 3, total: 4, msg: '', items: [
    { id: 9011, label: 'Nova Pulse - Daybreak', status: 'done', msg: 'Nova Pulse - Daybreak.wav', dl: { url: 'https://www.dropbox.com/s/sample/daybreak.wav?dl=0', id: '', name: 'Nova Pulse - Daybreak' } },
    { id: 9012, label: 'Perihelion - Wavelength', status: 'failed', msg: t('app.queue.noFileBulk'), dl: { url: 'https://www.dropbox.com/s/sample/wavelength.wav?dl=0', id: '', name: 'Perihelion - Wavelength' } },
    { id: 9013, label: 'Marrow & Vane - Cold Fusion', status: 'done', msg: 'Marrow & Vane - Cold Fusion.wav', dl: { url: 'https://www.dropbox.com/s/sample/cold-fusion.wav?dl=0', id: '', name: 'Marrow & Vane - Cold Fusion' } },
    { id: 9014, label: 'Oriel - Tidal (Original Mix)', status: 'running', msg: '', dl: { url: 'https://www.dropbox.com/s/sample/tidal.wav?dl=0', id: '', name: 'Oriel - Tidal (Original Mix)' } } ] });
  QUEUE.push({ id: 9002, label: t('app.queue.bandcamp'), status: 'done', started: now - 600000, ended: now - 540000, done: 3, total: 3, msg: tn('app.queue.bandcampFound', 1), items: [
    { label: 'Faye Idris - Paper Lanterns', status: 'miss', msg: t('app.queue.linkMiss') },
    { label: 'Kessler & Monroe - Half Light', status: 'done', msg: 'Half Light (Original Mix)' },
    { label: 'Solenne - Afterglow (Dub)', status: 'miss', msg: t('app.queue.linkMiss') } ] });
  QUEUE.push({ id: 9003, label: t('app.queue.tags', { lib: qLib() }), status: 'done', started: now - 900000, ended: now - 880000, done: 0, total: 0, msg: '' });
  Q_OPEN.add(9001);`;
/** the stress data: thirty tasks, a run with a dozen tracks, one error as long as a message gets */
const RUNNING_STRESS = `
  QUEUE = []; Q_OPEN.clear();
  const now = Date.now();
  const items = ${bulkItems(12)}.map((i, k) => k === 11 ? { ...i, status: 'running', msg: '' } : i);
  QUEUE.push({ id: 9001, label: tn('playlist.missing.dlAllTask', items.length), status: 'running', started: now - 40000, done: 11, total: 12, msg: '', items });
  const long = DATA.tracks.reduce((a, b) => (a.title || '').length >= (b.title || '').length ? a : b);
  for (let i = 0; i < 29; i++) {
    const r = DATA.tracks[(i * 7) % DATA.tracks.length], name = [r.artist, r.title].filter(Boolean).join(' - ');
    const bad = i % 6 === 2;
    QUEUE.push({ id: 9200 + i, label: bad ? t('app.queue.tags', { lib: qLib() }) + ' · ' + name : t('app.queue.download', { name }), status: bad ? 'failed' : 'done',
      started: now - (i + 2) * 60000, ended: now - (i + 1) * 60000, done: 0, total: 0,
      msg: bad ? t('common.error', { msg: 'Could not write ' + [long.artist, long.title].filter(Boolean).join(' - ') + '.wav: the file is read-only, its drive is full or another program holds it open' }) : name + '.wav' });
  }
  Q_OPEN.add(9001);`;
const DONE_BULK = (n) => `
  QUEUE = []; Q_OPEN.clear();
  const now = Date.now(), items = ${bulkItems(n)};
  const ok = items.filter(i => i.status === 'done').length;
  QUEUE.push({ id: 9101, label: tn('playlist.missing.dlAllTask', items.length), status: 'done', started: now - 420000, ended: now - 60000, done: items.length, total: items.length,
    msg: t('playlist.missing.dlAllResult', { ok, bad: items.length - ok }), items });
  Q_OPEN.add(9101);`;
const tasksLeave = async (win) => { await closeAll(win); await win.js(`QUEUE = []; Q_OPEN.clear(); Q_UNSEEN = 0; Q_BAD = false; qRender(); return true;`); await home(win); };
const tasks = (id, build, o = {}) => ({ id, kind: "popover", profile: "typical", layers: CM, covers: ["qToggle"], leave: tasksLeave,
  async enter(win) { await win.js(`go('missing'); ${await build(win)} ${OPEN}`); },
  assert: shows(".qpanel"), ...o });

// ---- SHL-08: the guide of each page ----
const GUIDE_PAGES = [["SHL-08a", "missing"], ["SHL-08b", "all"], ["SHL-08c", "have"], ["SHL-08d", "new"], ["SHL-08e", "inbox"], ["SHL-08f", "collection"],
  ["SHL-08g", "prepare"], ["SHL-08h", "settings"], ["SHL-08i", "discover", "sc"], ["SHL-08j", "likes", "sc"],
  // Track analysis and the rekordbox page read routes of their own, so they answer with their groups' made-up data
  ["SHL-08k", "keys", null, { routes: KEY.routes(), open: (win) => KEY.open(win, { file: false }), leave: KEY.leave }],
  ["SHL-08l", "rblib", null, { routes: { "POST /api/rblib": RB.route(RB.tree(), { "p-warm": RB.rows(12) }), "POST /api/rekordbox": RB.status(false) },
    async open(win) {
      await win.js(`go('rblib'); return true;`);
      await until(win, "RBL && !RBL_BUSY");
      await win.js(`rblPick('p-warm'); return true;`);
      await until(win, "RBL_LIST && !RBL_LIST.busy && RBL_SLIST && !RBL_SLIST.busy");
    } }],
  ["SHL-08m", "setbuilder"], ["SHL-08n", "proposals"]];
const guide = ([id, page, boot, own]) => ({ id, kind: "dialog", profile: "typical", layers: CM, covers: ["openGuide"], ...(boot ? { boot } : {}),
  ...(own ? { fresh: true, routes: own.routes } : {}),
  async enter(win) {
    if (own) await own.open(win); else await win.js(`go(${JSON.stringify(page)}); return true;`);
    await win.tick(500); await win.js(`openGuide(); return true;`); await win.tick(500);
  },
  async assert(win) {
    const r = await win.js(`const h = document.querySelector('.guide .guide-head h3'); return { page: PAGE, title: h && h.textContent, want: GUIDES[PAGE] && GUIDES[PAGE].title };`);
    return (r.page === page && r.title && r.title === r.want) || `the guide of ${page} is not open (page ${r.page}, title ${r.title})`;
  },
  async leave(win) { if (own && own.leave) await own.leave(win); await home(win); } });

// ---- SHL-09: the search field with a query ----
const SEARCH_WORD = `((DATA.tracks.map(r => (r.artist || '').match(/\\S{3,}/)).find(Boolean) || [''])[0])`;

// ---- SHL-10: the player bar ----
/** a track with a file that plays (the longest title on the stress data, the first on the others) */
const PLAYABLE = `(() => { const l = DATA.tracks.filter(x => x.file && x.path && !x.lossy);
  return profileIsStress() ? l.reduce((a, b) => (a.title || '').length >= (b.title || '').length ? a : b) : l[0]; })()`;
const STRESS_FN = `const profileIsStress = () => DATA.tracks.length > 100;`;
const pauseAtStart = `if (PLAYER.audio) { PLAYER.audio.pause(); PLAYER.audio.currentTime = 0; } return true;`;
const playerLeave = async (win) => { await win.js(`PLAYER.queue = null; if (typeof stopPlayer === 'function') stopPlayer(); return true;`); await home(win); };

const SC_NOW = (tr) => ({ available: true, signed_in: true, me: { username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false, url: "https://soundcloud.com/discover",
  now: { playing: true, url: tr.url, title: tr.title, artist: tr.user, in_playlist: true, liked: false, pos: 84, track: { id: 1, url: tr.url, title: tr.title, user: tr.user, dur: tr.dur, art: tr.art } }, start: null });

// ---- SHL-11: the toasts ----
const toastState = (id, code, expr, o = {}) => ({ id, kind: "toast", profile: "typical", layers: CM, covers: ["toast"],
  async enter(win) { await win.js(`go('missing'); ${code} return true;`); },
  async assert(win) {
    const want = await ask(win, expr);
    return both(shows("#toast.show", want), o.action ? shows("#toast .toast-act") : async () => true)(win);
  },
  async leave(win) { await calm(win); await home(win); }, ...o });

// ---- SHL-19: the Notifications panel ----
/** the panel's entries from the page's own names and clock, newest first: tracks gone from SoundCloud (new,
 *  its list unfolded), a playlist that changed, downloads moved in (yesterday) and a task that failed */
const NOTICES = `(() => {
  const now = Date.now(), stress = DATA.tracks.length > 100;
  const rows = stress ? [...DATA.tracks].sort((a, b) => (b.artist + b.title).length - (a.artist + a.title).length) : DATA.tracks;
  const name = (r) => [r.artist, r.title].filter(Boolean).join(' - ');
  const lib = (DATA.libraries.find((l) => l.id === DATA.active) || {}).uid;
  const item = (r, o) => ({ text: name(r), find: r.title, lib, ...o });
  const gone = rows.slice(0, stress ? 24 : 2).map((r) => item(r)), playlist = qLib();
  return [
    { id: 4, at: now - 120000, read: false, kind: 'sc_gone', tone: 'warn', vars: { n: gone.length, playlist }, items: gone },
    { id: 3, at: now - 300000, read: true, kind: 'pl_changed', tone: 'info', vars: { playlist, added: 3, removed: 1 },
      items: [...rows.slice(2, 5).map((r) => item(r, { mark: 'add' })), { text: name(rows[5]), mark: 'remove' }] },
    { id: 2, at: now - 90000000, read: true, kind: 'moved_in', tone: 'ok', vars: { n: 2 }, items: rows.slice(6, 8).map((r) => ({ text: name(r) + '.wav' })) },
    { id: 1, at: now - 93600000, read: true, kind: 'task', tone: 'fail',
      vars: { label: t('app.queue.tags', { lib: playlist }), result: t('app.queue.failed', { msg: 'Could not write ' + name(rows[0]) + '.wav: the file is read-only' }) } },
  ];
})()`;
/** the panel opened by the bell on a list of the state's own: GET answers it, POST (mark as read) the same, read */
const noticesState = (id, items, o) => ({ id, kind: "popover", profile: "typical", layers: CM, covers: ["ntToggle"],
  async enter(win) {
    const list = await win.js(`go('missing'); return ${items};`);
    const unread = list.filter((n) => !n.read).length;
    win.route("GET /api/notices", () => ({ json: { rev: 1000, unread, items: list } }));
    win.route("POST /api/notices", () => ({ json: { rev: 1001, unread: 0, items: list.map((n) => ({ ...n, read: true })) } }));
    await win.js(`NT_OPEN.clear(); ${unread ? "NT_OPEN.add(4);" : ""} ntKnow({ rev: 999, unread: ${unread} }); ${clickJs("#btn-notices")} return true;`);
    if (o.steps) { await win.idle(); await o.steps(win); }
  },
  async leave(win) { await closeAll(win); await win.js(`NT_OPEN.clear(); NT = { rev: -1, unread: 0 }; ntSync(); return true;`); await home(win); },
  ...o });
/** the panel opened by the bell while its read brings no list: SHL-19d the read failed, SHL-19e it still runs */
const unreadState = (id, o) => ({ id, kind: "popover", profile: "typical", layers: CM, covers: ["ntToggle"],
  async leave(win) { await closeAll(win); await home(win); },
  ...o });
/** Esc and a real mouse click outside close the panel and give the focus back to the bell; then it is open again */
async function closesBack(win) {
  const step = async (what, expr) => { if (!(await win.js(`return !!(${expr});`))) throw new Error(what); };
  const closed = `!MENU && document.activeElement && document.activeElement.id === 'btn-notices' && document.activeElement.getAttribute('aria-expanded') === 'false'`;
  await win.press("Escape");
  await step("Esc did not close the panel and give the focus back to the bell", closed);
  await win.click("#btn-notices");
  const at = await win.js(`document.activeElement.blur(); const r = document.getElementById('ph-title').getBoundingClientRect(); return { x: Math.round(r.left + 4), y: Math.round(r.top + r.height / 2) };`);
  for (const type of ["mouseDown", "mouseUp"]) win.wc.sendInputEvent({ type, x: at.x, y: at.y, button: "left", clickCount: 1 });
  await win.idle();
  await win.tick(50);
  await step("a click outside did not close the panel and give the focus back to the bell", closed);
  await win.click("#btn-notices");
}
/** assert: the badge went when the panel opened */
const noBadge = async (win) => (await win.js(`return !document.querySelector('#btn-notices .q-badge.on');`)) || "the bell still has its badge";

const states = [
  // SHL-07: the Tasks panel. SHL-07a is ported
  { ...tasks("SHL-07a", (win) => (win.profile === "stress" ? RUNNING_STRESS : RUNNING_TYPICAL), { layers: ST }) },
  tasks("SHL-07b", () => `QUEUE = []; Q_OPEN.clear();`, { assert: both(shows(".qpanel"), shows(".qpanel .q-empty")) }),
  tasks("SHL-07c", (win) => DONE_BULK(win.profile === "stress" ? 200 : 5), { layers: ST, assert: both(shows(".qpanel .q-items .q-item.failed"), shows(".qpanel .q-acts .btn")) }),

  // SHL-07d: a task that failed while the panel was closed: the head's dot is red and the button says so
  { id: "SHL-07d", kind: "part", profile: "typical", layers: CM, covers: [], crop: ".page-head", leave: tasksLeave,
    async enter(win) {
      await win.js(`go('missing'); QUEUE = [{ id: 9102, label: t('app.queue.convert'), status: 'failed', started: Date.now(), ended: Date.now(), done: 0, total: 0, msg: 'HTTP 503' }];
        Q_UNSEEN = 1; Q_BAD = true; qRender(); return true;`);
    },
    async assert(win) {
      const r = await win.js(`const b = document.getElementById('btn-queue'), d = b.querySelector('.q-badge');
        return { cls: d.className, seen: d.getClientRects().length > 0, title: b.title, want: t('app.queue.someFailed') };`);
      return (r.cls === "q-badge dot bad" && r.seen && r.title === r.want) || `no red dot that says so (${JSON.stringify(r)})`;
    } },

  // SHL-08: the guide, one state per page (the ported SHL-08a is the Missing page)
  ...GUIDE_PAGES.filter((g) => !g[2]).map(guide),

  // SHL-09: a query in the search field
  { id: "SHL-09a", kind: "page", profile: "typical", layers: [...ST, "large", "plain-titlebar"], covers: [],
    async enter(win) {
      await win.js(`go('all'); const q = document.getElementById('q'); q.value = ${SEARCH_WORD}; q.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
    },
    async assert(win) {
      const r = await win.js(`return { q: document.getElementById('q').value, shown: document.getElementById('q').getClientRects().length > 0, rows: document.querySelectorAll('#page-body .tr').length, Q };`);
      return (r.q && r.q === r.Q && r.shown && r.rows > 0) || `the search is not on screen with a query and rows (${JSON.stringify(r)})`;
    },
    async leave(win) { await win.js(`Q = ''; document.getElementById('q').value = ''; renderTop(); return true;`); await home(win); } },

  // SHL-10: the player. SHL-10a is ported (a file in the bar)
  { id: "SHL-10a", kind: "part", profile: "typical", layers: ST, covers: ["playFile"], crop: "#player",
    volatile: "the playback position comes from the audio element, which runs on real time",
    async enter(win) {
      await win.js(`${STRESS_FN} go('have'); const t = ${PLAYABLE}; playFile(t.path, t.title, t.artist); return true;`);
      await win.waitFor("#player:not([hidden])");
      // paused at once: the bar stops moving, so the page can be idle (the position stays volatile)
      await win.js(pauseAtStart);
    },
    assert: shows("#player"), leave: playerLeave },
  { id: "SHL-10b", kind: "popover", profile: "typical", layers: ST, covers: ["plQueueMenu"],
    volatile: "the playback position comes from the audio element, which runs on real time",
    async enter(win) {
      await win.js(`go('have');
        const rows = DATA.tracks.filter(x => x.file && x.path);
        const info = Object.fromEntries(rows.map(r => [r.path, { label: r.title, sub: r.artist }]));
        const play = p => playFile(p, info[p].label, info[p].sub);
        plSetQueue({ paths: rows.map(r => r.path), info: p => info[p], open: play });
        play(rows[Math.min(1, rows.length - 1)].path); return true;`);
      await win.waitFor("#player:not([hidden])");
      await win.js(pauseAtStart);
      await win.js(`${clickJs("#pl-queue")} return true;`);
    },
    async assert(win) { return both(shows(".pl-qmenu .pl-qrow.on"), shows(".pl-qmenu .menu-label"))(win); },
    leave: playerLeave },
  // SHL-11: the toasts
  toastState("SHL-11a", `toast(t('app.status.refreshed'));`, `t('app.status.refreshed')`),
  toastState("SHL-11b", `toast(t('app.status.fetchFailed', { msg: 'SoundCloud did not answer (HTTP 503)' }), true);`, `t('app.status.fetchFailed', { msg: 'SoundCloud did not answer (HTTP 503)' })`),
  toastState("SHL-11c", `toast(t('common.tagOne.done'), false, 0, undoAction({ key: 'f:sample', at: Date.now() }));`, `t('common.tagOne.done')`, { action: true }),
  toastState("SHL-11d", `const r = DATA.tracks.reduce((a, b) => (a.title || '').length >= (b.title || '').length ? a : b);
    window.__shlLong = t('common.error', { msg: 'Could not write the tags to ' + [r.artist, r.title].filter(Boolean).join(' - ') + '.wav: the file is read-only, its drive is full or another program holds it open, so nothing was changed.' });
    toast(window.__shlLong, true);`, `window.__shlLong`, { layers: ST }),

  // SHL-19: notifications. 19a the list, 19b nothing yet, 19c the toast of a refresh that lost tracks
  noticesState("SHL-19a", NOTICES, { layers: [...ST, "palettes"],
    assert: both(shows(".ntpanel .q-row.nt-warn .nt-new"), shows(".ntpanel .q-items .q-item button.q-iline"), shows(".ntpanel .q-row.nt-fail"), noBadge) }),
  noticesState("SHL-19b", "[]", { steps: closesBack, async assert(win) { return both(shows(".ntpanel .q-empty", await ask(win, `t('notices.empty')`)), noBadge)(win); } }),
  unreadState("SHL-19d", {
    async enter(win) {
      win.route("GET /api/notices", () => ({ status: 500, json: { error: "sample failure" } }));
      await win.js(`go('missing'); ${clickJs("#btn-notices")} return true;`);
    },
    async assert(win) {
      const [failed, again] = await ask(win, `[t('notices.failed'), t('common.tryAgain')]`);
      return both(shows(".ntpanel .q-empty", failed), shows(".ntpanel .q-empty button", again))(win);
    } }),
  unreadState("SHL-19e", { hold: ["GET /api/notices"],
    async enter(win) { await win.js(`go('missing'); ${clickJs("#btn-notices")} return true;`); },
    async assert(win) { return both(shows(".ntpanel .q-empty[role=status] .spin"), shows(".ntpanel .q-empty", await ask(win, `t('notices.loading')`)))(win); } }),
  { id: "SHL-19c", kind: "toast", profile: "typical", layers: CM, covers: ["toast", "ntSync"],
    async enter(win) {
      const view = await win.js(`go('missing'); return ${VIEW};`);
      win.route("POST /api/refresh", () => ({ json: { ...view, fetch_report: { unreadable: 0, gone: 2 }, notices: { rev: 1000, unread: 1 } } }));
      await win.js(`await refreshPlaylist(true); return true;`);
    },
    async assert(win) {
      const [title, show] = await ask(win, `[tn('notices.kind.sc_gone.title', 2), t('notices.show')]`);
      return both(shows("#toast.show", title), shows("#toast .toast-act", show), shows("#btn-notices .q-badge.on", "1"))(win);
    },
    async leave(win) { await win.tick(10000); await win.js(`NT = { rev: -1, unread: 0 }; ntSync(); return true;`); await home(win); } },
];

/** the states that need the boot with a SoundCloud view (the sidebar then lists Discover and Likes) */
const scStates = [
  { id: "SHL-10c", kind: "part", profile: "typical", layers: CM, covers: ["scBarRender"], crop: "#player", boot: "sc",
    async enter(win) {
      const tr = await win.js(`const r = DATA.tracks.find(x => x.url && x.art) || DATA.tracks[0]; return { url: r.url, title: r.title, user: r.user, dur: r.dur, art: r.art };`);
      win.route("POST /api/sc/status", () => ({ json: SC_NOW(tr) }));
      await win.js(`go('missing'); await dcPoll(); scBarRender(); return true;`);
      await win.waitFor("#player:not([hidden])");
    },
    async assert(win) {
      const r = await win.js(`const p = document.getElementById('player'); return { src: p.dataset.src, shown: p.getClientRects().length > 0, title: (document.getElementById('pl-title') || {}).textContent };`);
      return (r.src === "sc" && r.shown && !!r.title) || `the SoundCloud track is not in the bar (${JSON.stringify(r)})`;
    },
    async leave(win) { await win.js(`SC.now = null; DC.dismissed = false; scBarRender(); return true;`); await home(win); } },  ...GUIDE_PAGES.filter((g) => g[2]).map(guide),
];

module.exports = { states, scStates };

