/* Discover and Your Likes (group dsc). The soundcloud.com view is native and needs a sign-in: the frames
 * show the app's bar over a stand-in, and /api/sc/* is answered here as a signed-in account (a fake
 * route, never the network). The boot `sc` answers GET /api/app as the desktop app would (a SoundCloud
 * view is there); the default boot has no view, as the app run in a browser. */
"use strict";
const { closeAll, clickJs, shows, both, settled, WHOLE_COLLECTION, OWN_VIEW } = require("../scenario-lib");
const D = require("../fixtures/dsc/data");

/** the state of a Likes list on the profile in use: the cases of a stress profile are picked from here */
let CASES = {};

/** the frame under the native view: a stand-in (the app takes the view away while a menu is open) */
const STAND_IN = `const f = document.getElementById('dc-frame');
  if (f) f.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-3);font-size:15px"><b>soundcloud.com</b></div>';
  return true;`;
const press = (id) => `document.getElementById('${id}').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); return true;`;

/** assert: a visible element matching `sel` holds the text a key makes in the page's language now
 *  (`html`: th, the key holds markup; `vars`: its values) */
const hasKey = (sel, key, { html = false, vars = {} } = {}) => async (win) => {
  const r = await win.js(`const els = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length);
    if (!els.length) return { none: true };
    let want;
    if (${html}) { const d = document.createElement('div'); d.innerHTML = th(${JSON.stringify(key)}, ${JSON.stringify(vars)}); want = d.textContent; }
    else want = t(${JSON.stringify(key)}, ${JSON.stringify(vars)});
    const norm = s => String(s).replace(/\\s+/g, ' ').trim();
    return { want, ok: els.some(e => norm(e.textContent).includes(norm(want))) };`);
  if (r.none) return `${sel} is not on screen`;
  return r.ok || `${sel} does not hold ${key} ("${r.want}")`;
};
/** assert: a value of the page's state */
const pageIs = (expr, why) => async (win) => (await win.js(`return !!(${expr})`)) || why;

/** where the frame under the native view stands, kept before a message and compared after it: the SoundCloud
 *  page must neither move nor change size while a message comes and goes */
const FRAMES = new WeakMap();
const frameBox = (win) => win.js(`const r = document.getElementById('dc-frame').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)].join(' x ');`);
const keepFrame = async (win) => { FRAMES.set(win, await frameBox(win)); };
const sameFrame = async (win) => { const was = FRAMES.get(win), is = await frameBox(win); return was === is || `the frame moved or changed size (top x height ${was}, then ${is})`; };
const BUY_LINK = { kind: "buy", url: "https://rook-finch.bandcamp.com/track/velvet-hours", host: "rook-finch.bandcamp.com", title: "Buy" };

/** back to a quiet page and a clock past every toast (2.6 s, 5 s for an error, 7 s with an action) */
async function leave(win) {
  await closeAll(win);
  await win.tick(8000);
  await win.js(`go('missing'); LIKES = null; LK_BUSY = false; LK_SHOW.set(null); SC_OUT = null; return true;`);
  await win.idle();
}

/** Discover with the answer of the status route `st`: the page polls it on its ticker */
const discover = (st) => async (win) => {
  win.route("POST /api/sc/status", () => ({ json: st }));
  // the status first: the page's head is drawn when the page opens, and a poll on Discover leaves it as it was
  await win.js(`await dcPoll(); go('discover'); return true;`);
  await win.tick(3000);
  await win.js(STAND_IN);
};
const playing = (t, inPl, o) => D.status({ now: D.now(t, inPl), ...o });
const SC_ON = ["core", "min", "large"];

/** Settings, the account card: scroll to its Sign out button and press it */
async function signOutClick(win) {
  await win.js(`const b = document.querySelector('button[onclick="scSignOut()"]'); if (!b) throw new Error('no sign-out button'); b.scrollIntoView({ block: 'center' }); return true;`);
  // the scroll event (Settings lights the section read and moves its index) arrives with the next frame:
  // before the click, not at a moment that depends on how fast the sign-out answers
  await win.idle();
  await win.js(clickJs('button[onclick="scSignOut()"]') + "; return true;");
}

/** Likes: the account of `st`, the answer of the likes route (a function of the page's rows), then the page */
const HOLDS = new WeakMap();
async function likesRows(win) {
  return win.js(`const ids = new Set(${JSON.stringify(Object.entries(CASES).filter(([k]) => /^(links:|art:|name:|track:)/.test(k)).flatMap(([, v]) => v).filter((v) => typeof v === "number" || /^\d+$/.test(String(v))).map(String))});
    return { playlist: DATA.playlist, rows: DATA.tracks.filter((r, i) => i < 150 || ids.has(String(r.id))).map(r => ({ id: r.id, title: r.title, artist: r.artist, user: r.user, dur: r.dur,
      url: r.url, art: r.art, links: r.links, have: r.have, na: r.na, path: r.path, file_disp: r.file_disp, lossy: r.lossy, score: r.score })), ids: [...ids] };`);
}
const likesOf = (mode) => async (win) => {
  const p = await likesRows(win);
  return D.likesAnswer({ rows: p.rows, playlist: p.playlist, extraIds: p.ids.slice(0, 8), mode });
};
/** open Your Likes as the account of `st`; the likes route answers `answer` (a value, or a function of the win
 *  that makes one), or `handler`; `hold` keeps the request pending */
async function openLikes(win, { st = D.status(), answer, handler, hold = false }) {
  win.route("POST /api/sc/status", () => ({ json: st }));
  const res = typeof answer === "function" ? await answer(win) : answer;
  if (hold) HOLDS.set(win, win.hold("POST /api/sc/likes"));
  else win.route("POST /api/sc/likes", handler || (() => ({ json: res })));
  await win.js(`await dcPoll(); LIKES = null; LK_BUSY = false; LK_SHOW.set(null); go('likes'); return true;`);
  if (hold) await HOLDS.get(win).waitFor(1);
}
const likesList = (extra = {}) => async (win) => {
  await openLikes(win, { answer: likesOf(extra.mode || "mixed") });
  await win.idle();
  // what the Show menu has checked ([]: everything)
  if (extra.show) { await win.js(`LK_SHOW.set(${JSON.stringify(extra.show)}); renderTop(); return true;`); await win.idle(); }
};
/** the Show button says what is checked */
const showSays = (ids) => pageIs(`PAGE === 'likes' && LK_SHOW.ids().join() === '${ids.join()}' && !!document.querySelector('.show-tx')`, `the Show menu does not have ${ids.join() || 'all'}`);
const rowsShown = (n) => pageIs(`PAGE === 'likes' && document.querySelectorAll('#page-body .lk-tr:not(.thead)').length ${n}`, "the Likes list has no rows");
/** the account changes in the SoundCloud view: the next status names `me` (the page's poll takes it) */
async function switchAccount(win, me = D.OTHER) {
  win.route("POST /api/sc/status", () => ({ json: D.status({ me }) }));
  await win.js(`await dcPoll(); return true;`);
}
/** the page's own state, for a check in the middle of a state */
const likesNow = (win) => win.js(`return { who: LIKES && LIKES.who || '', busy: LK_BUSY ? LK_BUSY.who : '', err: !!(LIKES && (LIKES.error || LIKES.refresh_err)),
  rows: document.querySelectorAll('#page-body .lk-tr:not(.thead)').length }`);
const OTHER_WHO = String(D.OTHER.id);
/** assert: Your Likes shows the second account's own list, and nothing of the first one */
const otherList = both(pageIs(`PAGE === 'likes' && scWho() === '${OTHER_WHO}' && LIKES && LIKES.who === '${OTHER_WHO}' && !LIKES.error && !LIKES.refresh_err && !LK_BUSY`,
  "the list is not the second account's own"), rowsShown(`=== ${D.OTHER_LIKES.tracks.length}`), shows("#page-body", D.OTHER_LIKES.tracks[0].title));
const LIKES_502 = { status: 502, json: { error: "sc_status", code: "sc_status", vars: { status: 502, where: "likes" } } };

/** the stress layers for a state that shows tracks */
const TRACKS = ["core", "min", "large", "stress", "stress-min"];

// ---------- without a playlist ----------
/** a track no playlist has, as the status gives it: its id, its links and the file the collection has */
const OUTSIDE_ID = 424242;
const FREE_LINK = { kind: "free", url: "https://drive.google.com/uc?id=outside", host: "drive.google.com", title: "Free download", direct: "drive" };
const outside = () => {
  const s = playing(D.OUTSIDE, false);
  return { ...s, now: { ...s.now, id: OUTSIDE_ID, links: [FREE_LINK, { kind: "buy", url: "https://example.bandcamp.com/track/outside", host: "example.bandcamp.com", title: "Buy" }],
    have: { file: "outside.aif", path: "/music/outside.aif", lossy: false } } };
};
const wholeDiscover = async (win) => { await win.js(`${WHOLE_COLLECTION} return true;`); await discover(outside())(win); };
/** Your Likes with no playlist at all; the first missing track has a direct Free DL */
const wholeLikes = async (win) => {
  let row = null;
  await openLikes(win, { answer: async (w) => {
    const a = await likesOf("mixed")(w);
    for (const x of a.tracks) Object.assign(x, { in_playlist: [], in_active: false });   // no playlist has any of them
    // a row with a waiting file offers Move in, not its links
    const waiting = await w.js(`return ((INBOX && INBOX.items) || []).map((i) => String(i.id))`);
    row = a.tracks.find((x) => !x.have && !waiting.includes(String(x.id)));
    row.links = [{ ...FREE_LINK, url: "https://drive.google.com/uc?id=liked" }];
    return a;
  } });
  await win.idle();
  // with no playlist the app would show its first-run wizard: this computer has been through it
  await win.js(`${WHOLE_COLLECTION} DATA.libraries = []; window.__setupDone = { was: PREFS.setupDone }; PREFS.setupDone = true; render(); return true;`);
  return row;
};
async function leaveWhole(win) {
  await win.js(`if (window.__setupDone) PREFS.setupDone = window.__setupDone.was; delete window.__setupDone; return true;`);
  await win.js(OWN_VIEW);
  await leave(win);
}
/** press the first Free DL the app fetches itself in `sel` and keep what it asks the server for */
const FETCHED = new WeakMap();
async function pressFreeDl(win, sel, said = "#toast.show") {
  const sent = [];
  FETCHED.set(win, sent);
  win.route("POST /api/fetch-link", (req) => { sent.push(req.body || {}); return { json: { file: "/music/Downloads/outside.wav" } }; });
  await win.js(`document.querySelector(${JSON.stringify(sel + " a[data-freedl]")}).click(); return true;`);
  await win.waitFor(said);
}

module.exports = {
  contract: 1,
  group: { id: "dsc", title: "Discover and Likes" },
  boots: {
    sc: {
      routes: {
        "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), sc: true } }) },
        "POST /api/sc/status": () => ({ json: D.status() }),
        "POST /api/sc/*": () => ({ json: { ok: true } }),
      },
    },
  },
  // leaving Discover tells the native side to hide its view, with or without one (the default boot has none)
  routes: { "POST /api/sc/hide": () => ({ json: { ok: true } }) },
  setupDocument: settled,
  async setupRun(run) { CASES = (run.sandbox && run.sandbox.cases) || {}; },
  states: [
    // ---- no SoundCloud view (the app run without the desktop shell)
    { id: "DSC-01a", kind: "page", profile: "typical", layers: SC_ON, covers: [],
      async enter(win) { await win.js(`go('discover'); return true;`); },
      assert: both(pageIs(`PAGE === 'discover' && !APP.sc`, "the page has a view"), hasKey("#page-body", "discover.noApp.title", { html: true })), leave },
    { id: "LIK-01a", kind: "page", profile: "typical", layers: SC_ON, covers: ["page:likes"],
      async enter(win) { await win.js(`go('likes'); return true;`); },
      assert: both(pageIs(`PAGE === 'likes' && !APP.sc`, "the page has a view"), hasKey("#page-body", "likes.empty.appTitle", { html: true })), leave },

    // ---- the Discover bar
    { id: "DSC-02a", kind: "page", profile: "typical", layers: [...SC_ON, "plain-titlebar"], boot: "sc", covers: [],
      enter: discover(D.signedOut()),
      assert: both(hasKey("#dc-bar", "discover.bar.nothing"), hasKey("#dc-bar", "discover.bar.signIn")), leave },
    { id: "DSC-02b", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: discover(D.status()),
      assert: both(hasKey("#dc-bar", "discover.bar.nothing"), pageIs(`SC.signed_in && !SC.now && !document.querySelector('#dc-bar .btn-primary')`, "the bar offers a sign-in or a track")), leave },
    { id: "DSC-03a", kind: "page", profile: "typical", layers: [...SC_ON, "palettes", "focus", "plain-titlebar"], boot: "sc", covers: ["page:discover", "dcRenderBar"],
      enter: discover(playing(D.OUTSIDE, false)),
      assert: both(shows("#dc-bar", "Velvet Hours"), hasKey("#dc-bar .btn-primary", "discover.bar.addPlaylist")), leave },
    { id: "DSC-03b", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: discover(playing(D.OUTSIDE, false, { can: { ok: true, likes: true } })),
      assert: both(shows("#dc-bar", "Velvet Hours"), hasKey("#dc-bar .btn-primary", "discover.bar.addLikes")), leave },
    { id: "DSC-04a", kind: "menu", profile: "typical", layers: ["core", "min", "focus"], boot: "sc", covers: ["dcMore"],
      async enter(win) { await discover(playing(D.OWN, true))(win); await win.js(press("dc-more")); await win.js(STAND_IN); },
      assert: both(shows("#dc-bar", "Sirens Over Lisbon"), hasKey(".menu", "discover.bar.removeHintPlaylist")), leave },
    { id: "DSC-05a", kind: "popover", profile: "typical", layers: ["core", "min"], boot: "sc", covers: ["dcKeysPop"],
      async enter(win) { await discover(playing(D.OUTSIDE, false))(win); await win.js(press("dc-keys")); },
      assert: both(shows(".menu, .popover, .pop"), hasKey(".dc-keys-pop", "discover.bar.keysTitle")), leave },
    // a set saved before Remove existed, with Shift+A for Like: Remove has no key, so the list leaves it out
    { id: "DSC-05b", kind: "popover", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await win.js(`window.__dsc05bKeys = PREFS.keys; PREFS.keys = { $v: 2, 'dc.like': 'Shift+KeyA' }; KB.map = null; return true;`);
        await discover(playing(D.OUTSIDE, false))(win); await win.js(press("dc-keys"));
      },
      assert: both(hasKey(".dc-keys-pop", "discover.bar.keysTitle"),
        pageIs("kbGet('dc.remove') === '' && !document.querySelector('.dc-keys-pop').textContent.includes(t('discover.bar.removeHintPlaylist'))", "the list names Remove")),
      async leave(win) {
        await win.js(`if (window.__dsc05bKeys === undefined) delete PREFS.keys; else PREFS.keys = window.__dsc05bKeys; delete window.__dsc05bKeys; KB.map = null; return true;`);
        await leave(win);
      } },
    { id: "DSC-06a", kind: "page", profile: "typical", layers: [...SC_ON, "palettes"], boot: "sc", covers: [],
      enter: discover(playing(D.OUTSIDE, false, { captcha: true })),
      assert: hasKey("#dc-bar .dc-note", "discover.bar.captcha", { html: true }), leave },
    { id: "DSC-06b", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: discover(playing(D.OUTSIDE, false, { can: { ok: false, why_code: "can_not_owner", why_vars: { owner: "Nova Pulse" }, likes: false } })),
      assert: both(pageIs(`SC.can && !SC.can.ok`, "the account can add"), async (win) => (await win.js(`const n = document.querySelector('#dc-bar .dc-note'); return !!n && n.textContent.includes(scCanWhy()) && scCanWhy().length > 0`)) || "the note does not give the reason"), leave },
    { id: "DSC-06c", kind: "page", profile: "typical", layers: [...TRACKS], boot: "sc", covers: [],
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: playing(D.OUTSIDE, false, { captcha: true }) }));
        await win.js(`go('missing'); await dcPoll(); render(); return true;`);
      },
      assert: both(pageIs(`PAGE === 'missing'`, "not on a playlist page"), hasKey("#sc-captcha", "discover.captcha.note", { html: true })), leave },

    // on the playlist and in the collection: the bar says both
    { id: "DSC-06d", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: discover(D.status({ now: D.now(D.OWN, true, { have: { file: "Velour Static - Sirens Over Lisbon.aiff", path: "/music/Velour Static - Sirens Over Lisbon.aiff", lossy: false } }) })),
      assert: both(hasKey("#dc-bar .dc-sub .tag", "discover.bar.have"), hasKey("#dc-bar .dc-in .tag", "discover.bar.inPlaylist"),
        pageIs(`!document.querySelector('#dc-bar a[data-freedl]') && !document.querySelector('#dc-bar .dc-row.dc-loose')`, "the bar offers where to get a track that is owned")), leave },
    // on the playlist and not owned: Free DL and Buy stand before the state
    { id: "DSC-06e", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: discover(D.status({ now: D.now(D.OUTSIDE, true, { id: OUTSIDE_ID, have: null, links: [FREE_LINK, BUY_LINK] }) })),
      assert: both(hasKey("#dc-bar .dc-in .tag", "discover.bar.inPlaylist"),
        pageIs(`(() => { const free = document.querySelector('#dc-bar .dc-acts a[data-freedl]'), state = document.querySelector('#dc-bar .dc-acts .dc-in');
          return !!free && !!state && document.querySelectorAll('#dc-bar .dc-acts a').length === 2 && !!(free.compareDocumentPosition(state) & Node.DOCUMENT_POSITION_FOLLOWING); })()`, "Free DL and Buy are not before the state")), leave },

    // ---- a track row's ⋯ menu, signed in: Remove from the playlist is its last item (the menu scrolled to it)
    { id: "DSC-20a", kind: "menu", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        await win.js(`await dcPoll(); go('missing'); return true;`);
        await win.idle();
        await win.js(clickJs("#page-body .tr .more") + "; return true;");
        await win.idle();
        await win.js(`const l = document.querySelector('.menu .menu-list'); if (l) l.scrollTop = l.scrollHeight; return true;`);
      },
      assert: both(pageIs(`PAGE === 'missing'`, "not on Missing"), hasKey(".menu", "discover.bar.removeHintPlaylist"),
        pageIs(`(() => { const l = document.querySelector('.menu .menu-list'), its = l ? l.querySelectorAll('.menu-item') : [];
          if (!its.length) return false; const r = its[its.length - 1].getBoundingClientRect(), v = l.getBoundingClientRect();
          return r.top >= v.top - 0.5 && r.bottom <= v.bottom + 0.5; })()`, "Remove, the menu's last item, is not shown")), leave },

    // ---- the page's toast (it shows in the bar: a toast cannot be seen under the native view)
    { id: "DSC-08a", kind: "toast", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await discover(playing(D.OUTSIDE, false))(win);
        const view = await win.js(`return DATA`);
        win.route("POST /api/sc/add", () => ({ json: { ...view, sc_result: { title: "Velvet Hours" } } }));
        await keepFrame(win);
        await win.js(clickJs("#dc-bar .btn-primary") + "; return true;");
        await win.idle();
        await win.js(STAND_IN);
      },
      assert: both(hasKey("#dc-bar .dc-msgline", "discover.toast.added", { vars: { title: "Velvet Hours" } }), sameFrame), leave },
    { id: "DSC-08b", kind: "toast", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await discover(playing(D.OUTSIDE, false))(win);
        win.route("POST /api/sc/add", () => ({ status: 400, json: { error: "sc_partial_playlist", code: "sc_partial_playlist", vars: { n: 40, seen: 12 } } }));
        await keepFrame(win);
        await win.js(clickJs("#dc-bar .btn-primary") + "; return true;");
        await win.idle();
        await win.js(STAND_IN);
      },
      assert: both(pageIs(`document.querySelector('#dc-bar .dc-msgline.err')`, "no error line in the bar"), shows("#dc-bar .dc-msgline"), sameFrame), leave },
    // an Add that fails on another page is said as a toast (the bottom bar's Add)
    { id: "DSC-08c", kind: "toast", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: playing(D.OUTSIDE, false) }));
        win.route("POST /api/sc/add", () => ({ status: 400, json: { error: "sc_partial_playlist", code: "sc_partial_playlist", vars: { n: 40, seen: 12 } } }));
        await win.js(`go('missing'); await dcPoll(); render(); return true;`);
        await win.idle();
        await win.js(clickJs('#player button[onclick*="dcSet("]') + "; return true;");
        await win.idle();
        await win.waitFor("#toast.show");
      },
      assert: both(pageIs(`PAGE === 'missing' && document.querySelector('#toast.show.err')`, "no error toast"), shows("#toast.show")), leave },

    // ---- signing out (Settings, the account card)
    { id: "DSC-07a", kind: "dialog", profile: "typical", layers: ["core", "min", "focus"], boot: "sc", covers: ["scSignOut"],
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        await win.js(`await dcPoll(); go('settings'); return true;`);
        await win.idle();
        await signOutClick(win);
      },
      assert: both(shows(".dialog"), hasKey(".dialog", "discover.signOut.title")), leave },
    { id: "DSC-07b", kind: "toast", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        win.route("POST /api/sc/signout", () => ({ json: { ok: true } }));
        await win.js(`await dcPoll(); go('settings'); return true;`);
        await win.idle();
        await signOutClick(win);
        await win.waitFor(".dialog [data-a=ok]");
        await win.js(clickJs(".dialog [data-a=ok]") + "; return true;");
        await win.idle();
        await win.tick(300);   // the dialog's own close (180 ms) runs on the page clock
      },
      assert: both(pageIs(`!SC.signed_in`, "still signed in"), hasKey("#toast.show", "discover.toast.signedOut")), leave },
    { id: "DSC-07c", kind: "part", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [], crop: "#page-body",
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        // the native side does not answer: the request fails, as it does when the view is gone
        const h = win.hold("POST /api/sc/signout");
        await win.js(`await dcPoll(); go('settings'); return true;`);
        await win.idle();
        await signOutClick(win);
        await win.waitFor(".dialog [data-a=ok]");
        await win.js(clickJs(".dialog [data-a=ok]") + "; return true;");
        await h.waitFor(1);
        h.fail();
        await win.idle();
        await win.tick(300);   // the dialog's own close (180 ms) runs on the page clock
        await win.waitFor("#sc-out-act");
      },
      // no answer: nothing is said about the session, the next step is to check it, and it has the focus
      assert: both(pageIs(`SC.signed_in && SC_OUT === 'unconfirmed'`, "the failed sign-out is not left unconfirmed"),
        hasKey(".sc-out-err", "discover.signOut.unconfirmed"), hasKey("#sc-out-act", "discover.signOut.check"),
        pageIs(`document.activeElement && document.activeElement.id === 'sc-out-act'`, "Check account status does not have the focus")), leave },
    { id: "DSC-07d", kind: "part", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [], crop: "#page-body",
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        // the side answers with an error, and the session it reports next is still there
        win.route("POST /api/sc/signout", () => ({ status: 500, json: { error: "sc_view_gone" } }));
        await win.js(`await dcPoll(); go('settings'); return true;`);
        await win.idle();
        await signOutClick(win);
        await win.waitFor(".dialog [data-a=ok]");
        await win.js(clickJs(".dialog [data-a=ok]") + "; return true;");
        await win.idle();
        await win.tick(300);
        await win.waitFor("#sc-out-act");
      },
      assert: both(pageIs(`SC.signed_in && SC_OUT === 'still'`, "the session that is still there is not said"),
        hasKey(".sc-out-err", "discover.signOut.still"), hasKey("#sc-out-act", "discover.signOut.retry")), leave },
    { id: "DSC-07e", kind: "part", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [], crop: "#page-body",
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        await win.js(`await dcPoll(); go('settings'); return true;`);
        await win.idle();
        // the SoundCloud side is not there: the server answers every SoundCloud route with {available: false}
        win.route("POST /api/sc/signout", () => ({ json: { available: false } }));
        win.route("POST /api/sc/status", () => ({ json: { available: false } }));
        await signOutClick(win);
        await win.waitFor(".dialog [data-a=ok]");
        await win.js(clickJs(".dialog [data-a=ok]") + "; return true;");
        await win.idle();
        await win.tick(300);
        await win.waitFor("#sc-out-act");
        if (!(await win.js(`return SC.signed_in && SC_OUT === 'unconfirmed'`))) throw new Error("{available: false} was taken as a sign-out");
        // Check account status: a status that is valid JSON and says nothing ({}) confirms nothing either
        win.route("POST /api/sc/status", () => ({ json: {} }));
        await win.js(clickJs("#sc-out-act") + "; return true;");
        await win.idle();
        await win.waitFor("#sc-out-act");
      },
      // nothing is said about the session: Check account status stays, with the focus, and no "Signed out"
      assert: both(pageIs(`SC.signed_in && scWho() && SC_OUT === 'unconfirmed'`, "an unclear status was taken as a sign-out"),
        hasKey(".sc-out-err", "discover.signOut.unconfirmed"), hasKey("#sc-out-act", "discover.signOut.check"),
        pageIs(`document.activeElement && document.activeElement.id === 'sc-out-act'`, "Check account status does not have the focus"),
        pageIs(`![...document.querySelectorAll('#toast.show')].some(e => e.textContent.includes(t('discover.toast.signedOut')))`, "the page says it signed out")), leave },
    { id: "DSC-07f", kind: "part", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [], crop: "#page-body",
      async enter(win) {
        win.route("POST /api/sc/status", () => ({ json: D.status() }));
        win.route("POST /api/sc/signout", () => ({ json: { ok: true } }));
        await win.js(`await dcPoll(); go('settings'); return true;`);
        await win.idle();
        // a poll asked for before the sign-out is on its way: its answer still has the account
        const h = win.hold("POST /api/sc/status");
        await win.js(`dcPoll(); return true;`);
        await h.waitFor(1);
        await signOutClick(win);
        await win.waitFor(".dialog [data-a=ok]");
        await win.js(clickJs(".dialog [data-a=ok]") + "; return true;");
        await win.idle();
        await win.tick(300);
        // the old poll answers after the confirmed sign-out: it must not bring the account back
        h.releaseAll({ json: D.status() });
        await win.idle();
      },
      assert: both(pageIs(`!SC.signed_in && !scWho() && SC_OUT === null`, "the old poll brought the account back"),
        pageIs(`document.querySelector('.st-list button[onclick^="dcOpen"]')`, "the account card does not offer to sign in"),
        hasKey("#toast.show", "discover.toast.signedOut")), leave },

    // ---- Your Likes
    { id: "LIK-01b", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      async enter(win) { await openLikes(win, { st: D.signedOut(), answer: { signed_in: false } }); await win.idle(); },
      assert: both(pageIs(`PAGE === 'likes' && !SC.signed_in`, "signed in"), hasKey("#page-body", "likes.empty.signInTitle", { html: true })), leave },
    { id: "LIK-01c", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      async enter(win) { await openLikes(win, { hold: true }); await win.idle(); },
      assert: both(pageIs(`PAGE === 'likes' && LK_BUSY && !LIKES`, "the likes are not being read"), hasKey("#page-body", "likes.sub.reading", { html: true })),
      async leave(win) { const h = HOLDS.get(win); if (h) await h.releaseAll({ json: D.EMPTY_LIKES }); await win.idle(); await leave(win); } },
    { id: "LIK-01d", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      async enter(win) {
        await openLikes(win, { handler: () => ({ status: 502, json: { error: "sc_status", code: "sc_status", vars: { status: 502, where: "likes" } } }) });
        await win.idle();
      },
      // the title and Try again; SoundCloud's HTTP code is no instruction, so it isn't shown
      assert: both(pageIs(`PAGE === 'likes' && LIKES && LIKES.error`, "no error was read"), hasKey("#page-body", "likes.sub.failed", { html: true }),
        pageIs(`!/502/.test(document.getElementById('page-body').textContent)`, "the raw HTTP code is on the page")), leave },
    { id: "LIK-01j", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      async enter(win) {
        await likesList()(win);
        win.route("POST /api/sc/likes", () => ({ status: 502, json: { error: "sc_status", code: "sc_status", vars: { status: 502, where: "likes" } } }));
        await win.js(`await loadLikes({ force: true }); return true;`);
        await win.idle();
      },
      // a refresh that fails keeps the list of the same account, with a line above it
      assert: both(pageIs(`PAGE === 'likes' && LIKES && LIKES.refresh_err && LIKES.tracks.length`, "the earlier list is gone"),
        hasKey("#page-body .note", "likes.refreshFailed"), rowsShown("> 0")), leave },
    // ---- a change of account while a read is on its way: every read belongs to the account it was asked for
    { id: "LIK-01k", kind: "page", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await openLikes(win, { hold: true });   // the first account's read is on its way
        const h = HOLDS.get(win);
        await switchAccount(win);
        await h.waitFor(2);   // the second account's own read started: the first one's does not hold it back
        // the first account's list answers late, while the second one's read is still on its way: nothing is written
        h.release({ json: await likesOf("mixed")(win) });
        await win.idle();
        const mid = await likesNow(win);
        if (mid.who || mid.rows || mid.busy !== OTHER_WHO) throw new Error("the first account's late list reached the page: " + JSON.stringify(mid));
        h.release({ json: D.OTHER_LIKES });
        await win.idle();
      },
      assert: otherList, leave },
    { id: "LIK-01l", kind: "page", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await openLikes(win, { hold: true });
        const h = HOLDS.get(win);
        await switchAccount(win);
        await h.waitFor(2);
        h.releaseLast({ json: D.OTHER_LIKES });   // the second account's list first
        await win.idle();
        h.release(LIKES_502);   // then the first account's read fails, late: no error line over the second one's list
        await win.idle();
      },
      assert: both(otherList, pageIs(`!document.querySelector('#page-body .note')`, "an error line stands over the list")), leave },
    { id: "LIK-01m", kind: "page", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await openLikes(win, { hold: true });
        const h = HOLDS.get(win);
        // the session changed in the view before the read reached it: the answer is the second account's list
        win.route("POST /api/sc/status", () => ({ json: D.status({ me: D.OTHER }) }));
        h.release({ json: D.OTHER_LIKES });
        // not written as the first account's: the status is read, names the second account, and its own read starts
        await h.waitFor(1);
        const mid = await likesNow(win);
        if (mid.who || mid.rows || mid.busy !== OTHER_WHO) throw new Error("a list of another account was taken for this one: " + JSON.stringify(mid));
        h.release({ json: D.OTHER_LIKES });
        await win.idle();
      },
      assert: otherList, leave },
    { id: "LIK-01e", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      async enter(win) { await openLikes(win, { answer: D.EMPTY_LIKES }); await win.idle(); },
      assert: both(pageIs(`PAGE === 'likes' && LIKES && LIKES.tracks && !LIKES.tracks.length`, "the account has likes"), hasKey("#page-body", "likes.empty.noneTitle", { html: true })), leave },
    { id: "LIK-01f", kind: "page", profile: "typical", layers: [...TRACKS, "palettes", "plain-titlebar"], boot: "sc", covers: [],
      enter: likesList(),
      assert: both(rowsShown("> 3"), showSays(['missing']), pageIs(`document.querySelector('#page-body .lk-miss')`, "the missing filter shows no missing track")), leave },
    { id: "LIK-01g", kind: "page", profile: "typical", layers: TRACKS, boot: "sc", covers: [],
      enter: likesList({ show: [] }),
      assert: both(rowsShown("> 6"), showSays([]), pageIs(`document.querySelector('#page-body .pill-have')`, "no row that is in a library")), leave },
    { id: "LIK-01h", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: likesList({ mode: "noneHave", show: ["have"] }),
      assert: both(showSays(["have"]), rowsShown("=== 0"), hasKey("#page-body", "tags.empty.noTracks", { html: true })), leave },
    { id: "LIK-01i", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      enter: likesList({ mode: "allHave" }),
      assert: both(showSays(['missing']), pageIs(`LIKES.tracks.length && !LIKES.missing`, "a like is missing"), rowsShown("=== 0"), hasKey("#page-body", "likes.empty.allTitle", { html: true })), leave },
    // every like: Add on the tracks the playlist lacks, ⋯ on every row
    { id: "LIK-01n", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], boot: "sc", covers: [],
      enter: likesList({ show: [] }),
      assert: both(rowsShown("> 6"), hasKey('#page-body .lk-add button[onclick^="lkAdd"]', "likes.add"),
        pageIs(`document.querySelectorAll('#page-body .lk-tr:not(.thead) .more').length === document.querySelectorAll('#page-body .lk-tr:not(.thead)').length`, "a row has no ⋯")), leave },
    // a row's ⋯ menu: the track on SoundCloud, its links, Remove
    { id: "LIK-03a", kind: "menu", profile: "typical", layers: ["core", "min", "stress", "stress-min"], boot: "sc", covers: ["lkMenu"],
      async enter(win) {
        await likesList()(win);
        await win.js(clickJs("#page-body .lk-tr:not(.thead) .more") + "; return true;");
        await win.idle();
      },
      assert: both(hasKey(".menu", "discover.bar.removeHintPlaylist"), hasKey(".menu", "common.copyScLink")), leave },
    // a file that waits in the downloads folder, a missing track with no link, one to add
    { id: "LIK-03b", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], boot: "sc", covers: [],
      async enter(win) {
        await likesList()(win);
        await win.js(`const rows = LIKES.tracks.filter(r => !r.have);
          INBOX = { ...INBOX, items: [{ id: rows[0].id, name: rows[0].artist + ' - ' + rows[0].title + '.aiff', action: 'move', score: 1, dur_diff: 0 }] };
          rows[1].links = []; render(); return true;`);
        await win.idle();
      },
      assert: both(hasKey("#page-body .pill-wait", "likes.waiting"), hasKey("#page-body .get .nolink", "tags.link.none"),
        pageIs(`document.querySelector('#page-body .get button.wait') && document.querySelector('#page-body .lk-add button')`, "no Move in or no Add")), leave },
    // Add from a row: the list stays, the toast names the playlist and has Undo
    { id: "LIK-03c", kind: "toast", profile: "typical", layers: ["core", "min", "stress"], boot: "sc", covers: [],
      async enter(win) {
        await likesList()(win);
        const view = await win.js(`return DATA`);
        win.route("POST /api/sc/add", () => ({ json: { ...view, sc_result: { title: "Low Tide Signal" } } }));
        await win.js(`window.__rows = document.querySelectorAll('#page-body .lk-tr:not(.thead)').length; return true;`);
        await win.js(`const b = [...document.querySelectorAll('#page-body .lk-add button')].pop(); b.click(); return true;`);
        await win.idle();
        await win.waitFor("#toast.show .toast-act");
      },
      assert: both(pageIs(`PAGE === 'likes' && document.querySelectorAll('#page-body .lk-tr:not(.thead)').length === window.__rows`, "the list lost rows"),
        hasKey("#toast.show .toast-act", "common.undo"), shows("#toast.show", "Low Tide Signal")), leave },
    // more likes than are read: the subtitle says how many were checked
    { id: "LIK-03d", kind: "page", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await openLikes(win, { answer: async (w) => ({ ...await likesOf("mixed")(w), capped: 1000 }) });
        await win.idle();
      },
      assert: pageIs(`[...document.querySelectorAll('.sub')].some(e => e.textContent.includes(t('likes.sub.capped', { n: I18N.num(1000) })))`, "the subtitle does not say how many likes were checked"), leave },
    // ---- without a playlist: no Add; Free DL, Buy and "In your collection" for the playing track
    { id: "DSC-09a", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [], enter: wholeDiscover,
      assert: both(pageIs(`PAGE === 'discover' && !document.querySelector('#dc-bar [onclick*="dcSet("]') && !document.querySelector('#dc-bar [onclick*="\\'playlist\\'"]') && !!document.querySelector('#dc-bar .dc-heart') && !!document.querySelector('#dc-bar a[data-freedl][data-id="424242"]')`,
        "the bar is not the one without a playlist"), hasKey("#dc-bar .dc-sub .tag", "discover.bar.have")), leave: leaveWhole },
    { id: "DSC-09b", kind: "toast", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) { await wholeDiscover(win); await pressFreeDl(win, "#dc-bar", "#dc-bar .dc-msgline"); },
      assert: async (win) => { const s = FETCHED.get(win); return (s.length === 1 && s[0].id === String(OUTSIDE_ID)) || `Free DL sent ${JSON.stringify(s)}`; },
      leave: leaveWhole },
    { id: "LIK-02a", kind: "page", profile: "typical", layers: SC_ON, boot: "sc", covers: [],
      async enter(win) { await wholeLikes(win); },
      assert: both(rowsShown("> 0"), pageIs(`!document.querySelector('.lk-add button') && !LK_SHOW.items().includes('data-show="notin"') && !!document.querySelector('.lk-tr a[data-freedl][data-id]')`,
        "a row offers Add, the Show menu speaks of a playlist, or its Free DL names no track")), leave: leaveWhole },
    { id: "LIK-02b", kind: "toast", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) { const row = await wholeLikes(win); await pressFreeDl(win, ".lk-tr"); FETCHED.get(win).want = String(row.id); },
      assert: async (win) => { const s = FETCHED.get(win); return (s.length === 1 && s[0].id === s.want) || `Free DL sent ${JSON.stringify(s)}, want the track ${s.want}`; },
      leave: leaveWhole },
  ],
  missing: [],
};
