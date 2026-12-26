/* Playlist pages and their dialogs (group pls): New, Missing, Have, All, and the dialogs they open.
 * Views that the sample data does not hold (an empty list, a track with a Check name flag, a file
 * match in doubt, every kind of download button) are put into the page's DATA, INBOX and BC and taken
 * out again in `leave` (fixtures/pls/page-helpers.js); no state writes through the server. */
"use strict";
const { closeAll, clickJs, onPage, shows, both, settled, page, NO_MARKS_JS } = require("../scenario-lib");
const { PAGE_HELPERS } = require("../fixtures/pls/page-helpers");

/** the awkward cases of the profile (setupRun runs in the worker of each profile) */
let CASES = {};

// ---- layers ----
const LIST = ["core", "min", "stress", "stress-min", "large"];          // a page that lists tracks
const LIST_EMPTY = ["core", "min", "large"];                            // a page without tracks (no stress)
const DLG = ["core", "min", "stress", "stress-min"];                    // a dialog, menu or popover that shows tracks or files
const DLG_EMPTY = ["core", "min"];

// ---- asserts ----
/** an element shows the text of a dictionary key (as the page's own `th` makes it) */
const key = (sel, k, vars) => async (win) => {
  const txt = await win.js(`const d = document.createElement('div'); d.innerHTML = th(${JSON.stringify(k)}, ${JSON.stringify(vars || {})}); return d.textContent`);
  return shows(sel, txt)(win);
};
/** the Show button names these filters (their label keys), as the filter itself words them */
const showing = (...keys) => async (win) => {
  const txt = await win.js(`return t('common.show.btn', { names: ${JSON.stringify(keys)}.map((k) => kitLower(t(k))).join(', ') })`);
  return shows(".show-tx", txt)(win);
};
const toastShows = (k) => async (win) =>
  (await win.js(`const e = document.getElementById('toast'); return e.classList.contains('show') && e.textContent.includes(t(${JSON.stringify(k)}))`)) || `the toast does not say ${k}`;

/** leave: close what is open, put the injected view back, filters and search to their start */
async function reset(win) {
  await closeAll(win);
  await win.js(`__pls.back(); return true;`);
  await win.idle();
}
/** the same, and the toast is gone (the page clock moves past its time) */
async function resetToast(win) { await reset(win); await win.tick(8000); }

/** a state on a playlist page: `enter` is the page code, then the layers and asserts of the state */
const st = (id, kind, layers, covers, enter, assert, extra = {}) => ({
  id, kind, profile: "typical", layers, covers,
  async enter(win) { await win.js(enter); },
  assert, leave: reset, ...extra,
});

// ---- Playlists ----
/** three playlists in the view and what GET /api/libraries says about them: the active one, a private share link
 *  and a second library of that same playlist; under stress with long names and links. `one` leaves the active one */
async function plmEnter(win, { one = false, open = false, yt = false, td = false, am = false } = {}) {
  const long = /^stress/.test(win.layer);
  const { active, dest } = await win.js(`return { active: DATA.active, dest: (DATA.libraries.find((l) => l.id === DATA.active) || {}).dest || '' }`);
  const tail = long ? " and a very long name that goes on past the width of the card, with every edit and dub" : "";
  const share = "https://soundcloud.com/sample-user/sets/warm-up" + (long ? "-" + "x".repeat(90) : "") + "/s-SyNtH3t1c?si=0000";
  const libs = [
    { id: active, name: "Peak time" + tail, url: "https://soundcloud.com/sample-user/sets/peak-time", target: "", dest },
    { id: "plm-private", name: "Warm up" + tail, url: share, target: "", dest },
    am ? { id: "plm-am", name: "Warm up from Apple Music" + tail, url: "https://music.apple.com/us/playlist/pl.u-sample", source: "apple", cut: 300, target: "", dest }
    : td ? { id: "plm-td", name: "Warm up from TIDAL" + tail, url: "https://tidal.com/browse/playlist/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", source: "tidal", target: "", dest }
    : yt ? { id: "plm-yt", name: "Warm up from YouTube" + tail, url: "https://www.youtube.com/playlist?list=PLsample", source: "youtube", target: "", dest }
       : { id: "plm-copy", name: "Warm up copy" + tail, url: share, target: "", dest },
  ].slice(0, one ? 1 : 3);
  const same = (id) => [{ id, how: "link" }];
  const info = [
    { id: active, tracks: 128, have: 96, missing: 32, snap_at: "2026-01-05T18:20:00.000Z", same: [] },
    { id: "plm-private", tracks: 42, have: 30, missing: 12, snap_at: "2026-01-02T09:00:00.000Z", same: same("plm-copy") },
    yt || td || am ? { id: am ? "plm-am" : td ? "plm-td" : "plm-yt", tracks: am ? 300 : 64, have: 40, missing: 24, snap_at: "2026-01-04T12:00:00.000Z", same: [] }
       : { id: "plm-copy", tracks: null, have: null, missing: null, snap_at: null, same: same("plm-private") },
  ].slice(0, libs.length);
  win.route("GET /api/libraries", () => ({ json: { libraries: info } }));
  await win.js(`window.__plm = DATA.libraries; DATA.libraries = ${JSON.stringify(libs)};
    PLM = null; PLM_SIG = ''; PLM_BUSY = ''; PLM_OPEN.clear(); go('playlists'); return true;`);
  await win.idle();
  if (open) await win.js(`plmToggle(${JSON.stringify(active)}); return true;`);
}
async function plmLeave(win) {
  await closeAll(win);
  await win.js(`go('missing'); DATA.libraries = window.__plm; PLM = null; PLM_SIG = ''; PLM_BUSY = ''; PLM_OPEN.clear(); render(); return true;`);
  await win.idle();
}
const plm = (id, layers, opts, assert) => ({ id, kind: "page", profile: "typical", layers, covers: ["page:playlists"],
  enter: (win) => plmEnter(win, opts), assert, leave: plmLeave });

// ---- Missing and Have: filters ----
const MV_SHOW_ENTER = {
  free: `go('missing'); MV_SHOW.set(['free']); renderTop(); return true;`,
  buy: `go('missing'); MV_SHOW.set(['buy']); renderTop(); return true;`,
  none: `go('missing'); MV_SHOW.set(['none']); renderTop(); return true;`,
  names: `go('missing'); __pls.put(__pls.names(DATA.tracks, (r) => !r.have && !r.na, 3)); MV_SHOW.set(['names']); renderTop(); return true;`,
};
const HV_SHOW_ENTER = {
  upgrade: `go('have'); HV_SHOW.set(['upgrade']); renderTop(); return true;`,
  tags: `go('have'); HV_SHOW.set(['tags']); renderTop(); return true;`,
  convert: `go('have'); HV_SHOW.set(['convert']); renderTop(); return true;`,
  names: `go('have'); __pls.put(__pls.names(DATA.tracks, (r) => r.have && r.file, 3)); HV_SHOW.set(['names']); renderTop(); return true;`,
  match: `go('have'); __pls.put(__pls.matches(DATA.tracks, (r) => r.have && r.file, 3)); HV_SHOW.set(['match']); renderTop(); return true;`,
};
/** Have with a filter that has no rows: the tracks without what the filter looks for */
const haveEmpty = (f) => `go('have');
  __pls.put(${f === "all" ? `DATA.tracks.map((r) => ({ ...r, have: false, file: null, upgrade: false, incompat: null, tagged: null, check_match: false }))`
    : `DATA.tracks.map((r) => ({ ...r, upgrade: false, incompat: null, check_name: false, check_match: false, tagged: r.file ? true : r.tagged }))`});
  HV_SHOW.set(${JSON.stringify(f === "all" ? [] : [f])}); renderTop(); return true;`;

// ---- Missing: download buttons ----
const LINK = `const L = (kind, host, o) => ({ kind, url: 'https://' + host + '/sample/' + kind, host, title: kind === 'free' ? 'FREE DOWNLOAD' : 'Buy the WAV', ...o });
  const pool = DATA.tracks.filter((r) => !r.have && !r.na && !r.file);
  if (pool.length < 5) throw new Error('fewer than five missing tracks without a file');
  const plain = { dead_links: [], bc_at: 0, sc_at: 0 };`;
const BUTTONS_A = `go('missing'); ${LINK}
  const rows = [
    { ...pool[0], ...plain, links: [L('buy', 'label.bandcamp.com', { fmt: 'FLAC' }), L('free', 'hypeddit.com')] },
    { ...pool[1], ...plain, links: [L('free', 'toneden.io', { badge: 'Direct', tone: 'own' })] },
    { ...pool[2], ...plain, links: [L('free', 'dropbox.com')] },
    { ...pool[3], ...plain, links: [] },
    { ...pool[4], ...plain, links: [], dead_links: [{ url: 'https://hypeddit.com/track/dead', host: 'hypeddit.com' }] }];
  __pls.inbox = INBOX;
  INBOX = { ...(INBOX || {}), items: [{ id: rows[2].id, name: 'Waiting Download.wav', zip: null, dur: rows[2].dur, dur_diff: 0, lossy: false, score: 1, action: 'move', title: '', artist: '' }] };
  FREEDL_GOT.set(String(rows[3].id), { name: 'Free Download.wav', at: Date.now() }); __pls.got.push(String(rows[3].id));
  __pls.put(rows); return true;`;
const BUTTONS_B = `go('missing'); ${LINK}
  const rows = [
    { ...pool[0], ...plain, links: [] }, { ...pool[1], ...plain, links: [] },
    { ...pool[2], ...plain, links: [], bc_at: Date.now() - 3 * 86400000 }, { ...pool[3], ...plain, links: [] }];
  __pls.inbox = INBOX; INBOX = { ...(INBOX || {}), items: [] };
  __pls.bc = BC;
  BC = { running: true, pending: [rows[0].id, rows[1].id], now_id: rows[0].id };
  __pls.put(rows); return true;`;

/** one row for each thing the Get column and the file line offer */
const BUTTONS_C = `go('missing'); ${LINK}
  const prp = (i) => ({ url: 'https://soundcloud.com/sample-user/near-' + i, src: 'soundcloud', by: 'Sample Uploader', title: 'Near miss ' + i, why: 'version', score: 0.6, link: null, dur: 300 });
  Object.assign(plain, { in_inbox: null, proposals: [], is_new: false, is_new_file: false });
  const rows = [
    { ...pool[0], ...plain, links: [] },
    { ...pool[1], ...plain, links: [], proposals: [prp(1), prp(2)] },
    { ...pool[2], ...plain, links: [], in_inbox: { name: 'another name.wav' } },
    { ...pool[3], ...plain, links: [L('free', 'dropbox.com', { direct: 'dropbox' })] },
    { ...pool[4], ...plain, links: [L('free', 'hypeddit.com')] }];
  __pls.inbox = INBOX;
  INBOX = { ...(INBOX || {}), items: [{ id: rows[2].id, name: 'another name.wav', zip: null, dur: rows[2].dur, dur_diff: 0, lossy: false, score: 0.8, action: 'move', title: '', artist: '' }] };
  __pls.put(rows); return true;`;
const GET = "#page-body .tr .get";

/** the row with the longest ⋯ menu: a Buy link found on Bandcamp, a Free DL and one marked as not working */
const longestMenu = (five) => `go('missing');
  const base = ${five ? `DATA.tracks.find((r) => r.id === ${five})` : `null`} || DATA.tracks.find((r) => !r.have && !r.na && !r.file);
  const row = { ...base, links: [
    { kind: 'buy', url: 'https://label.bandcamp.com/track/sample', host: 'label.bandcamp.com', title: 'Buy lossless', fmt: 'FLAC', found: true },
    { kind: 'free', url: 'https://hypeddit.com/track/sample', host: 'hypeddit.com', title: 'FREE DOWNLOAD' }],
    dead_links: [{ url: 'https://www.dropbox.com/s/sample/dead.wav?dl=0', host: 'dropbox.com' }], bc_at: 0 };
  __pls.put([row, ...DATA.tracks.filter((r) => r.id !== base.id)]);
  ${clickJs("#page-body .tr .more")} return true;`;

// ---- Suggestions ----
/** three missing tracks (the ones with the longest names) with near misses of both sources: every word
 *  for why it is not sure, each with the link it adds (the view never has one without), one without a length */
const SUGGESTIONS = `go('proposals');
  const P = (src, i, why, o) => ({ src, why, score: 1 - i / 10, url: 'https://' + (src === 'bandcamp' ? 'label.bandcamp.com/track/near-' : 'soundcloud.com/sample-artist/near-') + i, ...o });
  const link = (kind) => ({ kind, url: 'https://label.bandcamp.com/track/near', title: 'Buy the WAV' });
  const secs = (r) => String(r.dur).split(':').reduce((n, x) => n * 60 + Number(x), 0);
  __pls.put(__pls.flag(DATA.tracks, (r) => !r.have && !r.na && !r.file, 3, (r, i) => ({ links: [], dead_links: [], proposals: [
    [P('soundcloud', 1, 'version', { title: r.title + ' (VIP Mix)', by: r.artist, dur: secs(r) + 41, link: link('buy') }),
     P('bandcamp', 2, 'uploader', { title: r.title, by: 'Another Page Entirely With A Long Name', dur: secs(r), embed: 1234567, link: link('buy') }),
     P('soundcloud', 3, 'length', { title: r.artist + ' - ' + r.title + ' (Radio Edit)', by: 'Sample Uploader', dur: Math.max(1, secs(r) - 90), link: link('buy') })],
    [P('bandcamp', 4, 'name', { title: r.title + ' pt. 2', by: r.artist || 'Sample Artist', dur: 0, link: link('buy') })],
    [P('soundcloud', 5, 'uploader', { title: r.title, by: 'Sample Uploader', dur: secs(r), link: link('free') })]][i] })),
    { settings: { ...DATA.settings, bandcamp: true } });   // the profiles switch the search off; with it on the header has Search now
  return true;`;

/** three missing tracks, the first with six near misses (three are shown, the rest folded), the second with two, the third with one */
const SUGGESTIONS_LONG = `go('proposals');
  const title = 'Northern Lights Over The Old Harbour (Sunrise Session Rework) [Unreleased Dubplate Version] featuring Ida Lennox and The Orbit Choir (Extended Mix)';
  const P = (i, o) => ({ src: 'soundcloud', why: 'version', score: 1 - i / 10, url: 'https://soundcloud.com/sample-artist/long-' + i, dur: 402, by: 'A Sample Uploader With A Very Long Display Name That Has To Be Cut', title, ...o });
  __pls.put(__pls.flag(DATA.tracks, (r) => !r.have && !r.na && !r.file, 1, () => ({ links: [], dead_links: [],
    proposals: [P(1, { link: { kind: 'buy', url: 'https://label.bandcamp.com/track/long', title: 'Buy the WAV' } }), P(2, { link: null, why: 'length' })] })));`;
const SUGGESTIONS_MANY = `go('proposals');
  const P = (i, o) => ({ src: i % 2 ? 'soundcloud' : 'bandcamp', why: ['version', 'uploader', 'length', 'name'][i % 4], score: 1 - i / 10,
    url: 'https://' + (i % 2 ? 'soundcloud.com/sample-artist/near-' : 'label.bandcamp.com/track/near-') + i, title: 'Near miss ' + i, by: 'Sample Uploader ' + i, dur: 300 + i * 7,
    link: { kind: 'buy', url: 'https://label.bandcamp.com/track/near-' + i, title: 'Buy the WAV' }, ...o });
  const count = [6, 2, 1];
  __pls.put(__pls.flag(DATA.tracks, (r) => !r.have && !r.na && !r.file, 3, (r, i) => ({ links: [], dead_links: [],
    proposals: Array.from({ length: count[i] }, (_, n) => P(n + 1)) })), { settings: { ...DATA.settings, bandcamp: true } });`;
/** leave of the Suggestions states that fold or unfold: the page's own memory of it goes too */
async function resetFold(win) {
  await win.js(`PRP_ALL.clear(); PREFS.prpFolded = []; return true;`);
  await reset(win);
}
/** a YouTube playlist: the active library says so and its tracks carry text ids and watch links */
const YOUTUBE_LIST = `go('missing');
  window.__ytlibs = DATA.libraries;
  DATA.libraries = DATA.libraries.map((l) => l.id === DATA.active ? { ...l, source: 'youtube', url: 'https://www.youtube.com/playlist?list=PLsample', name: 'Warm up from YouTube' } : l);
  __pls.put(DATA.tracks.map((r, i) => ({ ...r, id: 'youtube:' + String(i).padStart(11, 'a'), url: 'https://www.youtube.com/watch?v=' + String(i).padStart(11, 'a'),
    art: '' })), { source: 'youtube' });
  return true;`;

/** a TIDAL playlist's page: the same with TIDAL's text ids and track links */
const TIDAL_LIST = `go('missing');
  window.__ytlibs = DATA.libraries;
  DATA.libraries = DATA.libraries.map((l) => l.id === DATA.active ? { ...l, source: 'tidal', url: 'https://tidal.com/browse/playlist/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0', name: 'Warm up from TIDAL' } : l);
  __pls.put(DATA.tracks.map((r, i) => ({ ...r, id: 'tidal:' + (100000 + i), url: 'https://tidal.com/browse/track/' + (100000 + i),
    art: '' })), { source: 'tidal' });
  return true;`;

// ---- dialogs ----
/** Work through: the first track with a link; the downloads folder answers with its file, or with nothing */
const WT = new WeakMap();
async function openWorkThrough(win, found) {
  await win.js(`go('missing'); return true;`);
  const t = await win.js(`const r = LAST_ROWS.find((x) => x.links && x.links.length); return r ? { id: r.id, name: [r.artist, r.title].filter(Boolean).join(' - ') + '.wav', dur: r.dur } : null`);
  if (!t) throw new Error("no missing track with a link");
  const s = { live: true, track: t };
  WT.set(win, s);
  win.route("POST /api/inbox", { transform(_req, res) {
    if (!s.live || !res.json) return res;
    return { ...res, json: { ...res.json, moved: [], items: found ? [{ id: t.id, name: t.name, zip: null, dur: t.dur, dur_diff: 0, lossy: false, score: 1, action: "move", title: "", artist: "" }] : [] } };
  } });
  await win.js(`openWorkThrough(); return true;`);
  await win.idle();
  return s;
}
/** Work through with nothing matched: after the first look a new file is there, \`off\` seconds away in length */
async function openWorkThroughNew(win, name, off) {
  const s = await openWorkThrough(win, false);
  win.route("POST /api/inbox", { transform(_req, res) {
    if (!s.live || !res.json) return res;
    const [m, sec] = String(s.track.dur).split(":").map(Number), len = m * 60 + sec + off;
    return { ...res, json: { ...res.json, moved: [], items: [], unmatched: [{ name, zip: null, dur: `${Math.floor(len / 60)}:${String(len % 60).padStart(2, "0")}`, lossy: false, artist: "", title: "", n: 1, dl_track: null }] } };
  } });
  await win.js(`wtPoll(); return true;`);
  await win.waitFor('.dialog #wt-use');
}
async function leaveWorkThrough(win) {
  const s = WT.get(win);
  if (s) s.live = false;
  await reset(win);
}

const wtDialog = (id, covers, enter, assert, layers = DLG, extra = {}) => ({ id, kind: "dialog", profile: "typical", layers, covers, enter, assert, leave: leaveWorkThrough, ...extra });

/** assert: every edge of the top element matching `sel` is inside the window with `margin` px to spare */
const inWindow = (sel, margin = 8) => async (win) => {
  const r = await win.js(`const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length).pop(); if (!e) return null;
    const b = e.getBoundingClientRect(), W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    return { l: b.left, t: b.top, r: W - b.right, b: H - b.bottom };`);
  if (!r) return `${sel} is not on screen`;
  const bad = Object.entries(r).filter(([, v]) => v < margin - 0.5);
  return bad.length ? `${sel} is ${bad.map(([k, v]) => `${Math.round(v)} px from the ${({ l: "left", t: "top", r: "right", b: "bottom" })[k]} edge`).join(", ")}` : true;
};
/** assert: page code `expr` holds; `why` when it does not */
const holds = (expr, why) => async (win) => (await win.js(`return !!(${expr})`)) || why;
/** Missing or All tracks with one or two of its first rows marked as gone from SoundCloud */
const goneRows = (page, n) => `go('${page}');
  const ids = DATA.tracks.filter((r) => ${page === "missing" ? "!r.have && !r.na" : "true"}).slice(0, ${n}).map((r) => r.id);
  __pls.put(DATA.tracks.map((r) => ids.includes(r.id) ? { ...r, gone: Date.now() - 86400000, is_new: false } : r));`;
/** assert: a gone row has its mark, no link behind the title and a cover that opens nothing */
const goneRow = holds(`(() => { const tag = document.querySelector('#page-body .t-title .tag-warn');
  if (!tag || !tag.textContent.includes(t('tags.gone'))) return false;
  const row = tag.closest('.tr');
  return !!row.querySelector('span.art') && !row.querySelector('button.art, .art .ov, .t-title a, .t-title button'); })()`, "the row does not look gone");
/** assert: the focused menu item is the menu's last command and shows whole inside the menu's list */
const lastItemShown = holds(`(() => { const m = MENU; if (!m) return false; const its = [...m.querySelectorAll('.menu-item:not(:disabled)')];
  const a = document.activeElement, l = m.querySelector('.menu-list'); if (a !== its[its.length - 1]) return false;
  const r = a.getBoundingClientRect(), v = l.getBoundingClientRect(); return r.top >= v.top - 0.5 && r.bottom <= v.bottom + 0.5; })()`,
"the last command of the menu does not have the focus or is not shown whole");
/** assert: the focused menu item's ring, as drawn in this frame's palette and mode, is 3:1 or more against the
 *  item's background inside it and the menu's background outside it (computed colours; a translucent one laid
 *  over the menu's). Every palette and mode from the tokens: npm run test:screens */
const ringContrast = async (win) => {
  // the ring and the focused background are read from the page's own rules and resolved on the focused item, so
  // the check does not depend on whether the hidden window draws :focus-visible
  const r = await win.js(`const a = document.activeElement, m = MENU && MENU.querySelector('.menu-list');
    if (!a || !a.classList.contains('menu-item') || !m) return null;
    const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch (e) { return []; } });
    const decl = (sel, prop) => { const x = rules.find((y) => y.selectorText === sel); return x ? x.style.getPropertyValue(prop) : ''; };
    const probe = (prop, v) => { const d = document.createElement('i'); d.style.outlineStyle = 'solid'; d.style[prop] = v; a.appendChild(d); const c = getComputedStyle(d); const o = { outline: c.outlineColor, width: c.outlineWidth, background: c.backgroundColor }; d.remove(); return o; };
    const rgb = (s) => (s.match(/[\\d.]+/g) || []).map(Number), over = (c, u) => c.length > 3 ? c.slice(0, 3).map((x, i) => x * c[3] + u[i] * (1 - c[3])) : c;
    const lum = (c) => { const l = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
    const cr = (x, y) => { const p = lum(x), q = lum(y); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); };
    const ringDecl = decl('.menu-item:focus-visible', 'outline'), bgDecl = decl('.menu-item:hover, .menu-item:focus-visible', 'background');
    if (!ringDecl || !bgDecl) return { missing: true };
    const ring = probe('outline', ringDecl), menuBg = rgb(getComputedStyle(MENU).backgroundColor);
    const item = over(rgb(probe('background', bgDecl).background), menuBg), list = over(rgb(getComputedStyle(m).backgroundColor), menuBg), rc = over(rgb(ring.outline), menuBg);
    return { item: cr(rc, item), menu: cr(rc, list), width: parseFloat(ring.width) };`);
  if (!r) return "no menu item has the focus";
  if (r.missing) return "the menu item's focus rules are not in the page's styles";
  if (r.width < 2) return `the focus ring is ${r.width} px, not 2`;
  return (r.item >= 3 && r.menu >= 3) || `the focus ring is ${r.item.toFixed(2)}:1 against the item and ${r.menu.toFixed(2)}:1 against the menu, under 3:1`;
};
/** Write tags with names in every shape a file value takes: Polish, CJK and right-to-left names, a name without an
 *  extension and a hidden one, a Windows drive, a network share, a macOS volume, the same name in two folders */
const ASK_PATHS = `const keys = ['D:\\\\Muzyka\\\\Sety z klubu\\\\Archiwum 2026\\\\Nagrania na żywo z klubu Pod Ziemią w Łodzi\\\\Sobota, sala główna, od północy do rana\\\\Wersje przygotowane do grania\\\\Set 02\\\\Zażółć gęślą jaźń (Łódź Extended Mix) przygotowane do grania na sali głównej od północy.wav',
  '\\\\\\\\NAS\\\\music\\\\Promos\\\\Labels\\\\2026\\\\東京の夜 (Extended Mix) 夜明けのリズム.aiff',
  '/Volumes/DJ Drive/Promos/Labels/Set 02/فرقة الليل - ضوء القمر.flac',
  '/Volumes/DJ Drive/Promos/Labels/Set 02/Midnight Runner (Club Mix) final master',
  '/Volumes/DJ Drive/Promos/Labels/Set 01/Midnight Runner (Club Mix) final master',
  '/Volumes/DJ Drive/Promos/.demo'];
  const list = keys.map((key, i) => ({ key, file_artist: 'Artist ' + i + ' (file)', file_title: 'Title ' + i + ' [tags]', artist: 'Artist ' + i, title: 'Title ' + i, sig: 'p' + i, hand: false }));`;
/** the first file of the Write tags question whose name or folder is cut, its whole value shown */
const OPEN_PATH = `const b = [...document.querySelectorAll('.dialog .fp-tog')].find((x) => !x.hidden); if (!b) throw new Error('no file value is cut');
  b.click(); b.focus(); return true;`;
const ASK_FILES = `const rows = DATA.tracks.filter((r) => r.file).sort((a, b) => b.file.length - a.file.length).slice(0, 5);
  const list = rows.map((r, i) => ({ key: r.file, file_artist: i === 1 ? '' : (r.artist || 'Unknown') + ' (file)', file_title: r.title + ' [tags]', artist: r.artist, title: r.title, sig: 's' + i, hand: i === 4 }));`;

module.exports = {
  contract: 1,
  group: { id: "pls", title: "Playlist pages" },
  async setupRun(run) { CASES = (run.sandbox && run.sandbox.cases) || {}; },
  async setupDocument(win) { await win.js(PAGE_HELPERS); await settled(win); },
  states: [
    // every playlist with its link: the active one, a private link (its secret is not shown) and a duplicate
    plm("PLM-01a", [...DLG, "palettes"], {}, both(onPage("playlists"), shows("#page-body .plm-card .plm-same"),
      async (win) => (await win.js(`const x = document.getElementById('page-body').textContent; return x.includes('/s-…') && !x.includes('SyNtH3t1c')`)) || "the share link's secret is shown")),
    plm("PLM-01b", DLG_EMPTY, { open: true }, both(onPage("playlists"), shows("#page-body .plm-more dl dd"), shows("#page-body .plm-btns .btn"))),
    // a YouTube playlist: its tag, the line that says it stays on this computer, one Open on YouTube button
    plm("PLM-01d", [...DLG_EMPTY, "stress"], { yt: true, open: false }, both(onPage("playlists"), key("#page-body .plm-card .plm-link", "playlists.localOnly"), shows("#page-body .plm-card .tag", "YouTube"))),
    // a TIDAL playlist: the same, with its own tag
    plm("PLM-01e", [...DLG_EMPTY, "stress"], { td: true, open: false }, both(onPage("playlists"), key("#page-body .plm-card .plm-link", "playlists.localOnly"), shows("#page-body .plm-card .tag", "TIDAL"))),
    // an Apple Music playlist cut at 300 tracks: its tag and the line that says so
    plm("PLM-01f", [...DLG_EMPTY, "stress"], { am: true, open: false }, both(onPage("playlists"), key("#page-body .plm-card .plm-link", "playlists.localOnly"), shows("#page-body .plm-card .tag", "Apple Music"),
      async (win) => (await win.js(`return document.querySelector('#page-body .plm-card[data-id="plm-am"] .plm-same').textContent.trim() === t('playlists.cut', { text: tn('app.status.cut', 300, { service: 'Apple Music' }) })`)) || "the card does not say that the playlist is cut")),
    plm("PLM-01c", DLG_EMPTY, { one: true }, both(onPage("playlists"), shows("#page-body .plm-acts .plm-rm:disabled"))),
    // ---- New ----
    page("NEW-01a", "new", { layers: [...LIST, "plain-titlebar"], leave: reset }),
    st("NEW-01b", "page", LIST_EMPTY, ["page:new"],
      `go('new'); __pls.put(DATA.tracks.map((r) => ({ ...r, is_new: false, is_new_file: false }))); return true;`,
      both(onPage("new"), key("#page-body .empty h4", "playlist.new.upToDate"))),
    st("NEW-01c", "page", LIST_EMPTY, ["page:new"], `go('new'); __pls.search('zzzqx'); return true;`,
      both(onPage("new"), key("#page-body .empty h4", "tags.empty.noTracks"))),

    // Mark all as seen says how many and offers Undo
    { id: "NEW-02a", kind: "toast", profile: "typical", layers: DLG_EMPTY, covers: ["markSeen"],
      async enter(win) {
        await win.js(`go('new'); __pls.saved = DATA; return true;`);
        const view = await win.js(`return __pls.view(DATA.tracks.map((r) => ({ ...r, is_new: false, is_new_file: false })))`);
        win.route("POST /api/seen", () => ({ json: { ...view, seen_was: { lib: "sample", was: 0, mark: 1 } } }));
        await win.js(`markSeen(); return true;`);
        await win.waitFor('.toast .toast-act');
      },
      assert: both(shows(".toast .toast-act"), async (win) => (await win.js(`return document.querySelector('.toast span').textContent === tn('playlist.new.markedSeen', __pls.saved.tracks.filter((r) => r.is_new || r.is_new_file).length)`)) || "the toast does not say how many were marked"),
      leave: reset },

    // ---- Missing ----
    page("MIS-01a", "missing", { layers: [...LIST, "palettes", "focus", "plain-titlebar"], leave: reset }),
    st("MIS-10a", "page", LIST, ["page:missing"], `go('missing'); MV_SHOW.set(['free', 'buy']); MV_SORT.set('title'); return true;`,
      both(onPage("missing"), showing("playlist.missing.chip.free", "playlist.missing.chip.buy"), shows(".list-n b"), shows(".thead .sorted #sort-missing-title"))),
    ...Object.entries(MV_SHOW_ENTER).map(([f, code], i) => st("MIS-01" + "bcde"[i], "page", LIST, ["page:missing"], code,
      both(onPage("missing"), showing({ free: "playlist.missing.chip.free", buy: "playlist.missing.chip.buy", none: "playlist.missing.chip.none", names: "playlist.missing.chip.names" }[f])))),
    st("MIS-02a", "page", LIST_EMPTY, ["page:missing"],
      `go('missing'); __pls.put(DATA.tracks.map((r) => ({ ...r, have: true, na: false }))); return true;`,
      both(onPage("missing"), key("#page-body .empty h4", "playlist.missing.nothingTitle"))),
    st("MIS-02b", "page", LIST_EMPTY, ["page:missing"],
      `go('missing'); __pls.put(DATA.tracks.map((r) => ({ ...r, check_name: false }))); MV_SHOW.set(['names']); renderTop(); return true;`,
      both(onPage("missing"), key("#page-body .empty p", "playlist.missing.noNamesLeft"))),
    st("MIS-02c", "page", LIST_EMPTY, ["page:missing"], `go('missing'); __pls.search('zzzqx'); return true;`,
      both(onPage("missing"), key("#page-body .empty p", "common.tryOtherSearch"))),
    { id: "MIS-03a", kind: "part", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["page:missing#na"], crop: "#page-body",
      async enter(win) { await win.js(`go('missing'); const b = document.getElementById('page-body'); b.scrollTop = b.scrollHeight; return true;`); },
      assert: both(onPage("missing"), key("#page-body .section", "playlist.missing.naSection")),
      leave: reset },
    { id: "MIS-04a", kind: "menu", profile: "typical", layers: [...DLG, "focus"], covers: ["statusMenu"],
      async enter(win) { await win.js(`go('missing'); const p = document.querySelector('#page-body .tr .pill'); p.scrollIntoView({ block: 'center' }); ${clickJs("#page-body .tr .pill")} return true;`); },
      assert: both(shows(".menu"), key(".menu .menu-label", "common.status")), leave: reset },
    { id: "MIS-05a", kind: "menu", profile: "typical", layers: DLG, covers: ["rowMenu"],
      async enter(win) { await win.js(`go('missing'); ${clickJs("#page-body .tr .more")} return true;`); },
      assert: shows(".menu"), leave: reset },
    { id: "MIS-05b", kind: "menu", profile: "typical", layers: DLG, covers: ["rowMenu"],
      async enter(win) { await win.js(longestMenu(win.profile === "stress" && CASES["links:five"] ? CASES["links:five"][0] : null)); },
      assert: both(shows(".menu"), key(".menu", "playlist.menu.bandcampNo"), inWindow(".menu")), leave: reset },
    // the same menu from the keyboard: End reaches its last command, which shows whole; the menu stays in the window
    { id: "MIS-05c", kind: "menu", profile: "typical", layers: DLG, covers: ["rowMenu"],
      async enter(win) {
        await win.js(longestMenu(win.profile === "stress" && CASES["links:five"] ? CASES["links:five"][0] : null));
        await win.js(`document.querySelector('.menu .menu-item:not(:disabled)').focus(); return true;`);
        await win.press("End");
      },
      assert: both(shows(".menu"), inWindow(".menu"), lastItemShown, ringContrast), leave: reset },
    // the menu keys, each step checked on its own: Enter opens with the first command focused, Esc closes and gives the
    // focus back to ⋯, ↑ opens with the last one, Tab closes and goes on to the control after ⋯, and after a redraw
    // Esc finds the new ⋯ of the same row. The picture: ↑ once more, the last command focused
    { id: "MIS-05d", kind: "menu", profile: "typical", layers: ["core", "min"], covers: ["rowMenu"],
      async enter(win) {
        const step = async (what, expr) => { if (!(await win.js(`return !!(${expr})`))) throw new Error(what); };
        const ITEMS = `[...document.querySelectorAll('.menu .menu-item:not(:disabled)')]`;
        await win.js(`go('missing'); const b = document.querySelector('#page-body .tr .more'); b.focus(); window.__mb = b.getAttribute('onclick');
          const all = tabStops(); window.__next = all[all.indexOf(b) + 1] || null; return true;`);
        await win.press("Enter");
        await step("Enter did not open the menu on its first command", `MENU && document.activeElement === ${ITEMS}[0] && MENU._anchor.getAttribute('aria-expanded') === 'true'`);
        await win.press("Escape");
        await step("Esc did not give the focus back to the menu button", `!MENU && document.activeElement && document.activeElement.getAttribute('onclick') === window.__mb && document.activeElement.getAttribute('aria-expanded') === 'false'`);
        await win.press("ArrowUp");
        await step("↑ did not open the menu on its last command", `MENU && document.activeElement === ${ITEMS}.pop()`);
        await win.press("Tab");
        // the list is one Tab stop plus the current row's own controls, so ⋯ can be the page's last stop: Tab then stays on it
        await step("Tab did not close the menu and go on to the control after its button", `!MENU && document.activeElement === (window.__next || [...document.querySelectorAll('[onclick]')].find((x) => x.getAttribute('onclick') === window.__mb))`);
        await win.js(`const b = [...document.querySelectorAll('[onclick]')].find((x) => x.getAttribute('onclick') === window.__mb); b.focus(); return true;`);
        await win.press("ArrowDown");
        await win.js(`render(); return true;`);   // the list drawn again under the open menu: its button is a new element
        await win.press("Escape");
        await step("after a redraw Esc did not find the row's new menu button", `!MENU && document.activeElement && document.activeElement.isConnected && document.activeElement.getAttribute('onclick') === window.__mb`);
        await win.press("ArrowUp");
      },
      assert: both(shows(".menu"), inWindow(".menu"), lastItemShown), leave: reset },
    // the menu of a track gone from SoundCloud: its link to copy and Forget, nothing that opens SoundCloud
    { id: "MIS-05e", kind: "menu", profile: "typical", layers: ["core", "min"], covers: ["rowMenu"],
      async enter(win) { await win.js(`${goneRows("missing", 1)} ${clickJs("#page-body .tr .more")} return true;`); },
      assert: both(shows(".menu"), key(".menu", "playlist.menu.forget"), key(".menu", "common.copyScLink"), goneRow, inWindow(".menu")), leave: reset },
    st("MIS-06a", "page", LIST, ["page:missing"], `go('missing'); EDIT_ID = LAST_ROWS[0].id; render(); return true;`,
      both(onPage("missing"), shows("#page-body .tr-edit #e-artist"))),
    { id: "MIS-07a", kind: "popover", profile: "typical", layers: DLG, covers: ["issuePop"],
      async enter(win) {
        await win.js(`go('have'); __pls.put(__pls.flag(DATA.tracks, (r) => r.have && r.file, 1, () => ({ check_match: true, match_ok: false, match_why: { why: 'name' }, tagged: false, upgrade: true, key: '8A', lossy: true, score: 0.9 })));
          const b = [...document.querySelectorAll('#page-body .itag-more')].find((e) => e.getClientRects().length);
          b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`);
      },
      assert: shows(".pop-notes .pop-note"), leave: reset },
    // a YouTube playlist's page: rows with a text id, the cover and the ⋯ menu open YouTube
    st("MIS-09a", "page", LIST_EMPTY, ["page:missing"], YOUTUBE_LIST,
      both(onPage("missing"), async (win) => (await win.js(`const b = document.querySelector('#page-body .tr .art'); return !!b && b.getAttribute('title') === t('common.openOnYouTube')`)) || "the cover does not open YouTube",
        // Settings' playlist card and the library menu open YouTube in the browser, never through SoundCloud
        async (win) => (await win.js(`const h = stPlaylistControls(DATA.libraries.find((l) => l.id === DATA.active), false);
          return h.includes(t('common.openOnYouTube')) && !h.includes('scOpen(') && !h.includes(t('common.openPlaylistSc'))`)) || "the playlist card offers SoundCloud for a YouTube playlist",
        async (win) => (await win.js(`libraryMenu(document.getElementById('btn-addlib') || document.body);
          const items = [...document.querySelectorAll('.menu [role=menuitem], .menu button')].map((e) => e.textContent);
          closeMenu && closeMenu(); return items.some((x) => x.includes(t('common.openOnYouTube'))) && !items.some((x) => x.includes(t('common.openPlaylistSc')))`)) || "the library menu offers SoundCloud for a YouTube playlist",
        async (win) => (await win.js(`document.querySelector('#page-body .tr .pill').click();
          const items = [...document.querySelectorAll('.menu [role=menuitem], .menu [role=menuitemradio], .menu button')].map((e) => e.textContent);
          closeMenu && closeMenu(); return items.some((x) => x.includes(t('playlist.status.na'))) && !items.some((x) => x.includes('SoundCloud'))`)) || "the status menu names SoundCloud for a YouTube playlist"),
      { async leave(win) { await win.js(`DATA.libraries = window.__ytlibs; return true;`); await reset(win); } }),
    // a TIDAL playlist's page asserts as a YouTube one does, with TIDAL's words
    st("MIS-09b", "page", LIST_EMPTY, ["page:missing"], TIDAL_LIST,
      both(onPage("missing"), async (win) => (await win.js(`const b = document.querySelector('#page-body .tr .art'); return !!b && b.getAttribute('title') === t('common.openOnTidal')`)) || "the cover does not open TIDAL",
        async (win) => (await win.js(`const h = stPlaylistControls(DATA.libraries.find((l) => l.id === DATA.active), false);
          return h.includes(t('common.openOnTidal')) && h.includes(t('common.copyTidalLink')) && !h.includes('scOpen(') && !h.includes(t('common.openPlaylistSc'))`)) || "the playlist card offers SoundCloud for a TIDAL playlist",
        async (win) => (await win.js(`libraryMenu(document.getElementById('btn-addlib') || document.body);
          const items = [...document.querySelectorAll('.menu [role=menuitem], .menu button')].map((e) => e.textContent);
          closeMenu && closeMenu(); return items.some((x) => x.includes(t('common.openOnTidal'))) && items.some((x) => x.includes(t('common.copyTidalLink'))) && !items.some((x) => x.includes(t('common.openPlaylistSc')))`)) || "the library menu offers SoundCloud for a TIDAL playlist",
        // Copy TIDAL link copies the whole link, also a collection's, whose part after # is what DJ HQ reads when it is pasted back;
        // Open uses the address without it
        async (win) => (await win.js(`const url = 'https://tidal.com/my-collection/tracks#u-1', was = DATA.playlist_url, copy = window.copyText, open = window.open, got = [], opened = [];
          const lib = DATA.libraries.find((l) => l.id === DATA.active), wasUrl = lib.url;
          window.copyText = (x) => got.push(x); window.open = (x) => opened.push(x);
          try {
            DATA.playlist_url = url; lib.url = url;
            const press = (root, label) => [...root.querySelectorAll('button')].find((b) => b.textContent.includes(label)).click();
            const card = document.createElement('div'); card.innerHTML = stPlaylistControls(lib, false);
            press(card, t('common.copyTidalLink')); press(card, t('common.openOnTidal'));
            plmCopy(lib.id);
            libraryMenu(document.getElementById('btn-addlib') || document.body);
            [...document.querySelectorAll('.menu [role=menuitem], .menu button')].find((e) => e.textContent.includes(t('common.copyTidalLink'))).click();
            closeMenu && closeMenu();
            return got.length === 3 && got.every((x) => x === url) && opened.length === 1 && opened[0] === 'https://tidal.com/my-collection/tracks';
          } finally { window.copyText = copy; window.open = open; DATA.playlist_url = was; lib.url = wasUrl; }`)) || "a copied TIDAL collection link lost its part after #, or Open kept it",
        // the row's menu: Open on TIDAL and Copy TIDAL link, nothing of SoundCloud's
        async (win) => (await win.js(`rowMenu(document.querySelector('#page-body .tr .more'), DATA.tracks[0].id);
          const items = [...document.querySelectorAll('.menu [role=menuitem], .menu button')].map((e) => e.textContent);
          closeMenu && closeMenu(); return items.some((x) => x.includes(t('common.openOnTidal'))) && items.some((x) => x.includes(t('common.copyTidalLink'))) && !items.some((x) => x.includes(t('common.openOnSoundCloud')) || x.includes(t('common.copyScLink')))`)) || "the row menu is not TIDAL's"),
      { async leave(win) { await win.js(`DATA.libraries = window.__ytlibs; return true;`); await reset(win); } }),
    st("MIS-08a", "page", LIST, ["page:missing"], BUTTONS_A,
      both(onPage("missing"), shows("#page-body .tr .btn-get.wait"), shows(`${GET} button[onclick^="bandcampFind"]`))),
    st("MIS-08b", "page", LIST, ["page:missing"], BUTTONS_B,
      both(onPage("missing"), shows("#page-body .bc-row .spin"), shows(`${GET} button[onclick^="bandcampFind"]`))),
    st("MIS-08c", "page", LIST, ["page:missing"], BUTTONS_C,
      both(onPage("missing"), shows(`${GET} button[onclick^="bandcampFind"]`), shows(`${GET} button[onclick^="prpShow"]`),
        shows("#page-body .ib-pending .tags .tag"), shows(`${GET} .btn-own`), shows(`${GET} .btn-get`))),

    // Suggestions (2) on a row: that track's group unfolded, the focus on its header
    st("MIS-08d", "page", DLG_EMPTY, ["page:proposals"], BUTTONS_C,
      async (win) => (await win.js(`const id = DATA.tracks.find((r) => (r.proposals || []).length).id;
        PREFS.prpFolded = [String(id)];
        document.querySelector('#page-body .get button[onclick^="prpShow"]').click();
        const g = document.querySelector('.prp-track[data-track="' + id + '"]');
        return PAGE === 'proposals' && !!g && !g.classList.contains('folded') && document.activeElement === g.querySelector('.prp-fold');`)) || "Suggestions did not open the track's group"),

    // ---- Have ----
    page("PRP-01a", "proposals", { layers: ["core", "min", "stress"], async enter(win) { await win.js(SUGGESTIONS); },
      assert: both(onPage("proposals"), key("#page-body .table", "proposals.why.version")), leave: reset }),
    // six near misses on one track: three shown and "Show 3 more"; the same unfolded; a track's group folded
    page("PRP-01c", "proposals", { layers: DLG, async enter(win) { await win.js(SUGGESTIONS_MANY + ` return true;`); },
      assert: both(onPage("proposals"), async (win) => (await win.js(`const g = document.querySelector('#page-body .prp-track'); return !!g && g.querySelectorAll('.prp-item').length === 3 && !!g.querySelector('.prp-rest .btn')`)) || "the first track does not show 3 of its 6 suggestions and a Show more button"), leave: resetFold }),
    page("PRP-01d", "proposals", { layers: DLG_EMPTY, async enter(win) { await win.js(SUGGESTIONS_MANY + ` PRP_ALL.add(String(DATA.tracks[0].id)); render(); return true;`); },
      assert: both(onPage("proposals"), async (win) => (await win.js(`const g = document.querySelector('#page-body .prp-track'); return !!g && g.querySelectorAll('.prp-item').length === 6`)) || "the unfolded track does not show all 6 suggestions"), leave: resetFold }),
    page("PRP-01e", "proposals", { layers: DLG_EMPTY, async enter(win) { await win.js(SUGGESTIONS_MANY + ` PREFS.prpFolded = [String(DATA.tracks[0].id)]; render(); return true;`); },
      assert: both(onPage("proposals"), async (win) => (await win.js(`const g = document.querySelector('#page-body .prp-track'); return !!g && g.classList.contains('folded') && g.querySelectorAll('.prp-item').length === 0 && !!g.querySelector('.prp-count')`)) || "the folded group shows suggestions or no count"), leave: resetFold }),
    // a title of two lines; one suggestion with all three buttons, one without "Use this link"
    page("PRP-01g", "proposals", { layers: ["core", "min", "stress"], async enter(win) { await win.js(SUGGESTIONS_LONG + ` return true;`); },
      assert: both(onPage("proposals"), async (win) => (await win.js(`const rows = [...document.querySelectorAll('#page-body .prp-item')].slice(0, 2), title = rows[0].querySelector('.prp-title');
        const shown = rows.map((row) => [...row.querySelectorAll('.prp-acts .btn')].filter((x) => x.offsetParent));
        return Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)) === 2 && shown[0].length === 3 && shown[1].length === 2
          && shown.every((b) => new Set(b.map((x) => Math.round(x.getBoundingClientRect().top))).size === 1)`))
        || "the title is not on two lines, or the buttons are not on one line"), leave: reset }),
    // a narrow window (below the window's minimum): Open on … and Not this track are in the row's ⋯ menu
    { id: "PRP-01f", kind: "menu", profile: "typical", layers: ["zoom"], covers: ["prpMenu"],
      async enter(win) { await win.js(SUGGESTIONS.replace(/return true;$/, "") + clickJs("#page-body .prp-compact") + " return true;"); },
      assert: both(onPage("proposals"), shows(".menu"), key(".menu", "proposals.no"), inWindow(".menu")), leave: reset },
    st("PRP-01b", "page", DLG_EMPTY, ["page:proposals"],
      `go('proposals'); __pls.put(DATA.tracks.map((r) => ({ ...r, proposals: undefined }))); return true;`,
      key("#page-body .empty h4 span", "proposals.emptyTitle")),

    page("HAV-01a", "have", { layers: [...LIST, "palettes", "plain-titlebar"], leave: reset }),
    ...Object.entries(HV_SHOW_ENTER).map(([f, code], i) => st("HAV-01" + "bcdef"[i], "page", LIST, ["page:have"], code,
      both(onPage("have"), showing({ upgrade: "tags.lossless", tags: "tags.needsTags", convert: "playlist.have.chip.convert", names: "playlist.missing.chip.names", match: "playlist.have.chip.match" }[f])))),
    ...[["all", "playlist.have.noneTitle"], ["upgrade", "playlist.have.noUpgradesTitle"], ["tags", "playlist.have.taggedTitle"],
        ["convert", "playlist.have.playsTitle"], ["names", "names.none"], ["match", "playlist.check.noneLeft"]]
      .map(([f, k], i) => st("HAV-02" + "abcdef"[i], "page", LIST_EMPTY, ["page:have"], haveEmpty(f),
        both(onPage("have"), key("#page-body .empty h4", k)))),
    st("HAV-03a", "page", LIST, ["page:have"],
      `go('have'); let T = __pls.matches(DATA.tracks, (r) => r.have && r.file, 3);
        T = __pls.flag(T, (r) => r.have && r.file && r.tagged !== false, 2, () => ({ tagged: false }));
        __pls.put(T); HV_SHOW.set(['match']); renderTop(); return true;`,
      both(onPage("have"), shows("#page-body .note.note-amber"), shows("#page-body .note-line"))),

    // ---- All ----
    page("ALL-01a", "all", { layers: [...LIST, "plain-titlebar"], leave: reset }),
    // the arrow keys walk the sorted list: one row is in the Tab order, with its own controls
    { id: "ALL-02b", kind: "page", profile: "typical", layers: LIST, covers: ["page:all"],
      async enter(win) {
        await win.js(`go('all'); AL_SORT.set('title'); document.querySelector('#page-body .tr[data-key]').focus(); return true;`);
        const at = async (key, index) => {
          await win.press(key);
          const got = await win.js(`return { key: document.activeElement.getAttribute('data-key'), want: AL_LIST.keys[${index} < 0 ? AL_LIST.keys.length + ${index} : ${index}] }`);
          if (got.key !== got.want) throw new Error(`${key} went to ${got.key}, not to ${got.want}`);
        };
        await at("ArrowDown", 1); await at("End", -1); await at("ArrowUp", -2); await at("Home", 0);
        await at("PageDown", await win.js(`return Math.min(kitScreenful(document.activeElement), AL_LIST.keys.length - 1)`));
        await at("PageUp", 0); await at("ArrowDown", 1);
      },
      assert: holds(`[...document.querySelectorAll('#page-body .tr[data-key]')].filter((r) => r.tabIndex === 0).length === 1
        && [...document.querySelectorAll('#page-body .tr[data-key]:not([tabindex="0"]) button')].every((b) => b.tabIndex === -1)`, "more than one row is in the Tab order"),
      leave: reset },
    st("ALL-02a", "page", LIST, ["page:all"], `go('all'); AL_SORT.set('added'); return true;`,
      both(onPage("all"), holds(`document.getElementById('sort-all').value === 'added:desc'`, "the list is not sorted by the date added"))),
    st("ALL-01b", "page", LIST_EMPTY, ["page:all"], `go('all'); __pls.search('zzzqx'); return true;`,
      both(onPage("all"), key("#page-body .empty h4", "tags.empty.noTracks"))),
    st("ALL-01c", "page", LIST, ["page:all"], `${goneRows("all", 2)} return true;`, both(onPage("all"), goneRow)),

    // ---- Match a file ----
    { id: "DLG-01a", kind: "dialog", profile: "typical", layers: [...DLG, "focus"], covers: ["openAssign"],
      async enter(win) { await win.js(`go('have'); openAssign(DATA.tracks.find(x => x.file).id); return true;`); },
      assert: both(shows(".dialog"), shows(".dialog #af-list .opt")), leave: reset },
    { id: "DLG-01b", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["openAssign"],
      async enter(win) { await win.js(`go('have'); const id = DATA.tracks.find(x => x.file).id; __pls.put(DATA.tracks, { local_files: [] }); openAssign(id); return true;`); },
      assert: both(shows(".dialog"), key(".dialog #af-list .empty h4", "tags.empty.noFiles")), leave: reset },

    // ---- Work through ----
    wtDialog("DLG-02a", ["openWorkThrough"], (win) => openWorkThrough(win, true),
      both(shows(".dialog .wt-card"), shows(".dialog .wt-found")), [...DLG, "palettes"]),
    wtDialog("DLG-02b", ["openWorkThrough"],
      async (win) => { await win.js(`go('missing'); __pls.put(DATA.tracks.map((r) => ({ ...r, links: [] }))); openWorkThrough(); return true;`); },
      both(shows(".dialog"), key(".dialog .empty h4", "workthrough.nothingTitle")), DLG_EMPTY),
    wtDialog("DLG-02c", ["openWorkThrough"],
      async (win) => {
        const s = await openWorkThrough(win, true);
        // Move into collection answers from here: the view after the move, as the server would send it
        const view = await win.js(`const id = ${s.track.id}; __pls.saved = DATA;
          return { ...__pls.view(DATA.tracks.map((r) => r.id === id ? { ...r, have: true, na: false, file: ${JSON.stringify(s.track.name)}, file_disp: ${JSON.stringify(s.track.name)} } : r)), move_report: { undo: 'sample-undo' } };`);
        win.route("POST /api/inbox-move", () => ({ json: view }));
        await win.js(`document.getElementById('wt-move').click(); return true;`);
        await win.idle();
      },
      both(shows(".dialog .wt-ok"), shows("#toast.show .toast-act")), DLG, { leave: async (win) => { await leaveWorkThrough(win); await win.tick(8000); } }),
    wtDialog("DLG-02d", ["openWorkThrough"],
      async (win) => { await win.js(`go('missing'); openWorkThrough(); wtGoto(WT.ids.length); return true;`); },
      both(shows(".dialog"), key(".dialog .empty h4", "tags.endOfList")), DLG_EMPTY),
    wtDialog("DLG-02e", ["openWorkThrough"], (win) => openWorkThrough(win, false),
      both(shows(".dialog .wt-card"), shows(".dialog .wt-watch"))),
    // a new file under another name: offered with "Use this file", nothing lit, Enter left alone
    wtDialog("DLG-02f", ["openWorkThrough"], (win) => openWorkThroughNew(win, "release_master_final.wav", 0),
      both(shows(".dialog .wt-found #wt-use"), shows(".dialog #wt-move:disabled"),
        async (win) => (await win.js(`return !document.querySelector('.dialog .dlg-foot .btn-primary:not(:disabled)')`)) || "a footer button is lit")),
    wtDialog("DLG-02g", ["openWorkThrough"], (win) => openWorkThroughNew(win, "Various Artists - Summer Compilation Vol. 3 - 07 - unreleased_master_v2_final_FINAL.wav", 95),
      both(shows(".dialog .wt-found #wt-use"), shows(".dialog #wt-move:disabled"))),
    // Not available, then its Undo: the track comes back to its place
    wtDialog("DLG-02h", ["openWorkThrough"],
      async (win) => {
        const s = await openWorkThrough(win, false);
        await win.js(`__pls.saved = DATA; return true;`);
        const view = await win.js(`return __pls.view(DATA.tracks.map((r) => (r.id === ${JSON.stringify(s.track.id)} ? { ...r, na: true } : r)))`);
        const back = await win.js(`return DATA`);
        win.route("POST /api/override", () => ({ json: { ...view, undo_ref: { key: "sample", at: 1 } } }));
        win.route("POST /api/undo", () => ({ json: { ...back, undo_report: { done: 1 } } }));
        await win.js(`wtNotAvailable(); return true;`);
        await win.waitFor(`document.querySelector('.toast .toast-act') && !WT.ids.includes(${JSON.stringify(s.track.id)})`);
      },
      both(shows(".toast .toast-act"), async (win) => {
        const id = JSON.stringify(WT.get(win).track.id);
        await win.js(`document.querySelector('.toast .toast-act').click(); return true;`);
        await win.waitFor(`WT.ids[WT.i] === ${id} && document.querySelector('.dialog .wt-title').textContent === wtTrack(${id}).title`);
        // the toast as it stood, for the frame
        await win.js(`toast(t('workthrough.parked', { title: wtTrack(${id}).title }), false, 0, { label: t('common.undo'), onclick: () => {} }); return true;`);
        return true;
      })),

    // ---- Check names ----
    { id: "DLG-03a", kind: "dialog", profile: "typical", layers: DLG, covers: ["openCheckNames"],
      async enter(win) { await win.js(`go('have'); __pls.put(__pls.names(DATA.tracks, (r) => r.have && r.file, 4)); openCheckNames('check'); return true;`); },
      // the keys are read without the pointer, all of their box above the buttons' box, and the frame stays in the window
      assert: both(shows(".dialog .nc-name"), shows(".dialog .nc-usefile"), shows(".dialog .nc-foot .nc-keys kbd"), inWindow(".dialog", 15.5),
        holds(`document.querySelector('.dialog .nc-keys').getBoundingClientRect().bottom <= document.querySelector('.dialog .nc-btns').getBoundingClientRect().top`, "the keys are not above the buttons")),
      leave: reset },
    // the same with Show full names pressed: every name whole, the button says Collapse names, the focus on it
    { id: "DLG-03d", kind: "dialog", profile: "typical", layers: DLG, covers: ["openCheckNames"],
      async enter(win) {
        await win.js(`go('have'); __pls.put(__pls.names(DATA.tracks, (r) => r.have && r.file, 4)); openCheckNames('check');
          ncFull(); return true;`);
      },
      assert: both(shows(".dialog .nc-full .nc-name"), key(".dialog #nc-full", "names.collapse"), inWindow(".dialog", 15.5),
        holds(`document.activeElement && document.activeElement.id === 'nc-full' && document.activeElement.getAttribute('aria-expanded') === 'true'`, "Collapse names does not have the focus")),
      leave: reset },
    { id: "DLG-03b", kind: "dialog", profile: "typical", layers: DLG, covers: ["openCheckNames"],
      async enter(win) { await win.js(`go('have'); __pls.put(__pls.names(DATA.tracks, (r) => r.have && r.file, 4)); openCheckNames('check'); ncEdit(); return true;`); },
      assert: both(shows(".dialog .nc-edit #nc-artist"), key(".dialog .nc-keys", "names.legend.cancelEdit")), leave: reset },
    // the end of the list with every name skipped: plain (no green mark, no "All done"), the count of decided names
    { id: "DLG-03c", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["openCheckNames"],
      async enter(win) { await win.js(`go('have'); __pls.put(__pls.names(DATA.tracks, (r) => r.have && r.file, 4)); openCheckNames('check'); ncGoto(NC.keys.length); return true;`); },
      assert: both(shows(".dialog"), key(".dialog .empty h4", "tags.endOfList"),
        holds(`(() => { ${NO_MARKS_JS} const v = { n: I18N.num(0), total: I18N.num(NC.keys.length) };
          return NC.keys.length > 0 && noMarks(document.querySelector('.dialog .empty p').textContent).includes(noMarks(t('names.endCount', v)))
            && noMarks(document.querySelector('.dialog .wt-step').textContent) === noMarks(t('names.decidedOf', v)); })()`, "the end does not say how many names were decided"),
        holds(`!document.querySelector('.dialog .em-ok')`, "a list of skipped names ends with the green mark")),
      leave: reset },
    // no names to check: plain too, no step that says done
    { id: "DLG-03g", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["openCheckNames"],
      async enter(win) { await win.js(`go('have'); __pls.put(DATA.tracks.map((r) => ({ ...r, check_name: false }))); openCheckNames('check'); return true;`); },
      assert: both(key(".dialog .empty h4", "names.none"),
        holds(`!document.querySelector('.dialog .em-ok') && !document.querySelector('.dialog .wt-step').textContent.trim() && !document.querySelector('.dialog .wt-bar')`, "an empty list ends as done")),
      leave: reset },
    // a confirmation over Check names, each step checked on its own: Enter on its Cancel and Esc close only the
    // confirmation, send nothing (no /api/edit), keep the edit form and its track, and the focus goes back to the
    // control under it; → does not move the list under it. The picture: the confirmation over the dialog
    { id: "DLG-03e", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["openCheckNames"],
      async enter(win) {
        const step = async (what, expr) => { if (!(await win.js(`return !!(${expr})`))) throw new Error(what); };
        const edits = () => win.requests().filter((r) => r.method === "POST" && r.path === "/api/edit").length;
        const confirm = `window.__c = 'open'; uiConfirm({ title: t('names.title'), body: '' }).then((v) => { window.__c = v; });
          topOverlay().querySelector('[data-close]').focus(); return true;`;
        await win.js(`go('have'); __pls.put(__pls.names(DATA.tracks, (r) => r.have && r.file, 4)); openCheckNames('check'); return true;`);
        await win.js(`document.getElementById('nc-keep').focus(); window.__i = NC.i; return true;`);
        const before = edits();
        await win.js(confirm);
        await step("the confirmation did not open over Check names with the focus on its Cancel", `MODALS.length === 2 && document.activeElement.hasAttribute('data-close')`);
        await win.press("Enter");   // a real key press on Cancel
        await win.tick(50);
        if (edits() !== before) throw new Error(`Enter on Cancel sent ${edits() - before} name edit(s) from the dialog under it`);
        await step("Enter on Cancel did not cancel the confirmation alone", `window.__c === false && MODALS.length === 1 && !!NC && NC.i === window.__i`);
        await step("the focus did not go back to Keep under it", `document.activeElement && document.activeElement.id === 'nc-keep'`);
        await win.js(confirm);
        await win.press("ArrowRight");
        await step("→ in the confirmation moved the list under it", `NC && NC.i === window.__i && MODALS.length === 2`);
        await win.press("Enter");
        await win.tick(50);
        await win.js(`ncEdit(); document.getElementById('nc-title').focus(); return true;`);
        await win.js(confirm);
        await win.press("Escape");
        await win.tick(50);
        await step("Esc did not close the confirmation alone", `window.__c === false && MODALS.length === 1 && !!NC && !!NC.editing && !!document.getElementById('nc-title')`);
        await step("the focus did not go back to the title field", `document.activeElement && document.activeElement.id === 'nc-title'`);
        if (edits() !== before) throw new Error(`Esc in the confirmation sent ${edits() - before} name edit(s)`);
        await win.js(`ncCancelEdit(); return true;`);
        await win.js(confirm);
      },
      assert: both(holds(`MODALS.length === 2 && !!NC && document.activeElement.hasAttribute('data-close')`, "the confirmation is not open over Check names")),
      leave: reset },
    // Show full names while names are typed in the edit form, by the keyboard: open and closed again, both typed
    // values and the title's caret stay, the focus stays on the button; a redraw of the form keeps them too.
    // The picture: the form with the typed names, the names shown whole
    { id: "DLG-03f", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["openCheckNames"],
      async enter(win) {
        const step = async (what, expr) => { if (!(await win.js(`return !!(${expr})`))) throw new Error(what); };
        const KEPT = `document.getElementById('nc-artist').value === 'Typed Artist' && document.getElementById('nc-title').value === 'Typed Title (Own Edit)'
          && document.getElementById('nc-title').selectionStart === 5 && document.getElementById('nc-title').selectionEnd === 5`;
        await win.js(`go('have'); const T = __pls.names(DATA.tracks, (r) => r.have && r.file, 4);
          T[0] = { ...T[0], sc_title: T[0].sc_title + ' (' + 'Extended Club Mix With A Very Long Name '.repeat(4).trim() + ')' };
          __pls.put(T); openCheckNames('check', { id: T[0].id }); ncEdit(); return true;`);
        await step("the edit form did not open on the track asked for", `NC && ncCurrent().sc_title.includes('Extended Club Mix With A Very Long Name') && document.getElementById('nc-title')`);
        await win.js(`const a = document.getElementById('nc-artist'), ti = document.getElementById('nc-title');
          a.value = 'Typed Artist'; ti.value = 'Typed Title (Own Edit)'; ti.setSelectionRange(5, 5);
          document.getElementById('nc-full').focus(); return true;`);
        await step("Show full names is not there in the edit form", `document.activeElement && document.activeElement.id === 'nc-full'`);
        await win.press("Enter");
        await step("Enter did not show the names whole", `NC.full && document.querySelector('.dialog .dlg-body').classList.contains('nc-full')`);
        await step("showing the names whole lost the typed values or the caret", KEPT);
        await step("the focus left Show full names", `document.activeElement.id === 'nc-full' && document.activeElement.getAttribute('aria-expanded') === 'true'`);
        await win.press("Enter");
        await step("cutting the names again lost the typed values or the caret", `!NC.full && ${KEPT}`);
        await step("the focus left Collapse names", `document.activeElement.id === 'nc-full' && document.activeElement.getAttribute('aria-expanded') === 'false'`);
        await win.js(`document.getElementById('nc-title').focus(); document.getElementById('nc-title').setSelectionRange(5, 5); ncRender(); return true;`);
        await step("a redraw of the form lost the typed values, the caret or the focus", `${KEPT} && document.activeElement.id === 'nc-title'`);
        await win.js(`document.getElementById('nc-full').focus(); return true;`);
        await win.press("Enter");
      },
      assert: both(shows(".dialog .nc-full .nc-edit #nc-title"), key(".dialog #nc-full", "names.collapse"),
        holds(`document.getElementById('nc-artist').value === 'Typed Artist' && document.getElementById('nc-title').value === 'Typed Title (Own Edit)'`, "the typed names are gone")),
      leave: reset },

    // asked to start at a file this playlist doesn't have (a Collection row of another playlist): no dialog
    // on some other name, a toast says where to check it
    { id: "DLG-03h", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["openCheckNames#elsewhere"],
      async enter(win) { await win.js(`go('have'); openCheckNames('check', { name: 'elsewhere.wav' }); return true;`); },
      assert: both(key("#toast.show", "names.elsewhere"), holds(`!NC && !document.querySelector('.dialog')`, "a dialog opened")),
      leave: reset },

    // ---- Check file ----
    { id: "DLG-04a", kind: "dialog", profile: "typical", layers: DLG, covers: ["openCheckMatch#modal"],
      async enter(win) { await win.js(`go('have'); __pls.put(__pls.matches(DATA.tracks, (r) => r.have && r.file, 3)); openCheckMatch(); return true;`); },
      assert: both(shows(".dialog .wt-card"), shows(".dialog .cf-file")), leave: reset },
    { id: "DLG-04b", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["openCheckMatch#modal"],
      async enter(win) { await win.js(`go('have'); __pls.put(__pls.matches(DATA.tracks, (r) => r.have && r.file, 3)); openCheckMatch(); cfGoto(CF.ids.length); return true;`); },
      assert: both(shows(".dialog"), key(".dialog .empty h4", "tags.endOfList")), leave: reset },
    { id: "DLG-04c", kind: "toast", profile: "typical", layers: DLG_EMPTY, covers: ["openCheckMatch#noneLeft"],
      async enter(win) { await win.js(`go('have'); __pls.put(DATA.tracks.map((r) => ({ ...r, check_match: false }))); openCheckMatch(); return true;`); },
      assert: toastShows("playlist.check.noneLeft"), leave: resetToast },

    // a long file name in a folder two levels deep: whole, the folder under it
    { id: "DLG-04d", kind: "dialog", profile: "typical", layers: DLG, covers: ["openCheckMatch#modal"],
      async enter(win) { await win.js(`go('have'); __pls.put(__pls.matches(DATA.tracks, (r) => r.have && r.file, 1).map((r) => r.check_match
        ? { ...r, file_disp: 'Bought tracks/Summer compilations 2026/Various Artists - Northern Lights Over The Old Harbour (Sunrise Session Rework) [Unreleased Dubplate Version] (Extended Mix).wav' } : r));
        openCheckMatch(); return true;`); },
      assert: both(shows(".dialog .cf-dir"), async (win) => (await win.js(`return [...document.querySelectorAll('.dialog .cf-val, .dialog .cf-name, .dialog .cf-dir')].every((e) => e.scrollWidth <= e.clientWidth + 1)`)) || "a name or a folder is cut"), leave: reset },
    // Not this file, then its Undo: the queue goes back to that track
    { id: "DLG-04e", kind: "dialog", profile: "typical", layers: DLG, covers: ["openCheckMatch#modal"],
      async enter(win) {
        await win.js(`go('have'); __pls.put(__pls.matches(DATA.tracks, (r) => r.have && r.file, 3)); return true;`);
        const back = await win.js(`return DATA`);
        const first = back.tracks.find((r) => r.check_match);
        const view = await win.js(`return __pls.view(DATA.tracks.map((r) => (r.id === ${JSON.stringify(first.id)} ? { ...r, have: false, file: null, check_match: false } : r)))`);
        win.route("POST /api/assign", () => ({ json: { ...view, undo_ref: { key: "sample", at: 1 } } }));
        win.route("POST /api/undo", () => ({ json: { ...back, undo_report: { done: 1 } } }));
        await win.js(`openCheckMatch(); cfNo(); return true;`);
        await win.waitFor(`document.querySelector('.toast .toast-act') && CF.i === 1`);
      },
      assert: both(shows(".toast .toast-act"), async (win) => {
        await win.js(`window.__said = document.querySelector('.toast span').textContent; document.querySelector('.toast .toast-act').click(); return true;`);
        await win.waitFor(`CF.i === 0 && !!cfRow(CF.ids[0]).check_match`);
        // the toast as it stood, for the frame
        await win.js(`toast(window.__said, false, 0, { label: t('common.undo'), onclick: () => {} }); return true;`);
        return true;
      }), leave: reset },

    // ---- Questions before a write ----
    { id: "DLG-05a", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["tagAllAsk"],
      async enter(win) { await win.js(`go('have'); tagAllAsk(DATA.tracks.filter((r) => r.file).length, 2, 1, 3, 2); return true;`); },
      assert: both(shows(".dialog"), shows(".dialog [data-a=ok]")), leave: reset },
    { id: "DLG-05b", kind: "dialog", profile: "typical", layers: DLG, covers: ["tagReplaceAsk"],
      async enter(win) { await win.js(`go('have'); ${ASK_FILES} tagReplaceAsk(list); return true;`); },
      // the choice comes before Write tags: two radios, Keep names from files checked and focused; each file with its extension
      assert: both(shows(".dialog .tr-list .tr-row"), shows(".dialog .tr-head"), shows(".dialog .tr-row .fn-ext"), shows(".dialog .tr-choice input[type=radio][value=replace]"),
        async (win) => (await win.js(`const k = document.querySelector('.dialog input[name=tr-how][value=keep]');
          return !!k && k.checked && document.activeElement === k && !!document.querySelector('.dialog [data-a=write]')`)) || "Keep names from files is not the checked, focused default"),
      leave: reset },
    // file values of every shape, the first cut one shown whole: its text is the value itself, the foot stays in the window
    { id: "DLG-05d", kind: "dialog", profile: "typical", layers: DLG, covers: ["tagReplaceAsk"],
      async enter(win) {
        await win.js(`go('have'); ${ASK_PATHS} tagReplaceAsk(list); return true;`);
        await win.js(OPEN_PATH);
      },
      assert: both(shows(".dialog .fp-full"), inWindow(".dialog .dlg-foot", 15.5),
        holds(`(() => { const b = document.activeElement, box = b && b.closest('.fp'); return !!box && b.getAttribute('aria-expanded') === 'true'
          && ['D:\\\\Muzyka', '\\\\\\\\NAS', '/Volumes/DJ Drive'].some((p) => box.querySelector('.fp-full').textContent.startsWith(p)); })()`, "the open value is not the file's whole path, or its button lost the focus"),
        holds(`[...document.querySelectorAll('.dialog .fp .fp-name')].every((e) => !e.querySelector('.fn-ext') || e.querySelector('.fn-ext').getClientRects().length)`, "an extension is not shown"),
        holds(`!document.querySelector('.dialog .tr-scroll')`, "the list scrolls in a box of its own")),
      leave: reset },
    // two dialogs, one over the other, each step checked on its own: Enter on Cancel of the top one cancels it (no OK,
    // nothing sent) and leaves the one under it open with the focus in it; Tab stays in the dialog; Esc closes only
    // the top one. The picture: the question again, as it opens
    { id: "DLG-05e", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["tagReplaceAsk"],
      async enter(win) {
        const step = async (what, expr) => { if (!(await win.js(`return !!(${expr})`))) throw new Error(what); };
        await win.js(`go('have'); ${ASK_FILES} window.__r = 'open'; tagReplaceAsk(list).then((v) => { window.__r = v; });
          window.__c = 'open'; uiConfirm({ title: t('tags.replaceAsk.replace'), body: '' }).then((v) => { window.__c = v; });
          document.querySelector('.overlay:last-of-type [data-close]').focus(); return true;`);
        await win.press("Enter");   // a real key press on Cancel: the button's own action, never the dialog's OK
        await win.tick(50);
        await step("Enter on Cancel did not cancel the top dialog", `window.__c === false && MODALS.length === 1 && window.__r === 'open'`);
        await step("the focus did not go back into the dialog under it", `topOverlay().contains(document.activeElement)`);
        for (let k = 0; k < 6; k++) await win.press("Tab");
        await step("Tab left the dialog", `topOverlay().contains(document.activeElement)`);
        await win.press("Escape");
        await step("Esc did not close the last dialog", `window.__r === null && MODALS.length === 0`);
        await win.tick(400);
        await win.js(`${ASK_FILES} tagReplaceAsk(list); return true;`);
      },
      assert: both(shows(".dialog .tr-list .tr-row"), holds(`document.querySelectorAll('.overlay').length === 1`, "a closed dialog is still on the page")), leave: reset },
    { id: "DLG-05f", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: [],
      async enter(win) { await win.js(`go('have'); ${ASK_FILES} tagReplaceAsk(list.filter((x) => x.hand)); return true;`); },
      // only names chosen earlier: nothing to decide, no radios
      assert: both(key(".dialog h3", "tags.replaceAsk.handTitle"), shows(".dialog .tr-list .tr-row"),
        async (win) => (await win.js(`return !document.querySelector('.dialog .tr-choice')`)) || "the names chosen earlier ask for a choice"),
      leave: reset },
    // files right in a root: the folder line keeps the root whole ("/", "D:\"), also when nothing is cut and the
    // whole value has no button; a file in a folder of the root shows that folder as before
    { id: "DLG-05g", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["tagReplaceAsk"],
      async enter(win) {
        await win.js(`go('have'); const keys = ['/mix.wav', 'D:\\\\mix.wav', 'D:\\\\Sets\\\\mix.wav', 'mix.wav'];
          const list = keys.map((key, i) => ({ key, file_artist: 'Artist ' + i + ' (file)', file_title: 'Title ' + i + ' [tags]', artist: 'Artist ' + i, title: 'Title ' + i, sig: 'r' + i, hand: false }));
          tagReplaceAsk(list); return true;`);
      },
      assert: holds(`(() => { const dirs = [...document.querySelectorAll('.dialog .fp')].map((b) => { const d = b.querySelector('.fp-dir'); return d ? d.textContent : null; });
        return JSON.stringify(dirs) === JSON.stringify(['/', 'D:\\\\', 'D:\\\\Sets', null]); })()`, "a file in a root does not show its root whole"),
      leave: reset },
    { id: "DLG-05c", kind: "dialog", profile: "typical", layers: DLG_EMPTY, covers: ["artAsk"],
      async enter(win) {
        await win.js(`go('have'); artAsk({ writes: DATA.tracks.filter((r) => r.file).length, wav: 2, left: { has_pic: 2, untagged: 1, format: 1, no_art: 3, extra: 1 }, cloud_only: 2 }); return true;`);
      },
      assert: both(shows(".dialog"), shows(".dialog .art-left li")), leave: reset },
  ],
  missing: [],
};
