/* Helpers of the Downloads group (scenarios/inb.js): the view's shapes, the data of the stress layer,
 * the prepared SoundCloud results and the asserts. Nothing here touches a file or the network. */
"use strict";
const { until, closeAll } = require("../../scenario-lib");

/** the body of a page call: `fn` runs in the page with JSON arguments */
const inPage = (fn, ...args) => `return (${fn.toString()})(...${JSON.stringify(args)});`;

/** page text of a key, through the page's own functions (a plural key takes `n`) */
const say = (key, vars = {}) => `(() => { const k = ${JSON.stringify(key)}, v = ${JSON.stringify(vars)};
  return typeof I18N.lookup(k) === 'object' ? tn(k, Number(v.n) || 0, v) : t(k, v); })()`;
/** a value of vars that may be anything (a file name, a track) */
const ANY = "\u0001";

/** assert: a visible element matching `sel` holds the text of `key` (`ANY` in a variable matches any text) */
const hasKey = (sel, key, vars) => async (win) => win.js(`const want = ${say(key, vars)}, parts = want.split(${JSON.stringify(ANY)}).filter(Boolean);
  const es = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length);
  return es.some(e => parts.every(p => e.textContent.includes(p))) || ${JSON.stringify(sel)} + ' does not hold "' + want + '"';`);
/** assert: a page expression is true */
const holds = (expr, why) => async (win) => (await win.js(`try { return !!(${expr}); } catch { return false; }`)) || why || `not true: ${expr}`;

/** a toast is shown with the text of `key` */
const toastIs = (key, vars, { err = false } = {}) => async (win) => {
  const r = await hasKey("#toast.show", key, vars)(win);
  if (r !== true) return r;
  return (await win.js(`return document.getElementById('toast').classList.contains('err') === ${err}`)) || (err ? "the toast is not an error" : "the toast is an error");
};

/* ---------- the shapes of the answer of POST /api/inbox ---------- */

const SECONDS = (m, s) => `${m}:${String(s).padStart(2, "0")}`;
const hiddenRows = () => [
  { name: "Rough Edit - Warehouse Loop.wav", zip: null, dur: SECONDS(3, 12), lossy: false, artist: "Rough Edit", title: "Warehouse Loop", n: 1 },
  { name: "Mixtape Part 2 (rip).mp3", zip: null, dur: SECONDS(58, 41), lossy: true, artist: "", title: "Mixtape Part 2", n: 2 },
  { name: "Sunday Session - Opening.wav", zip: "Radio Rips.zip", dur: SECONDS(4, 30), lossy: false, artist: "Sunday Session", title: "Opening", n: 3 },
];
/** the downloads that are no track of the playlist, and hidden ones */
const withHidden = (view) => ({ ...view, hidden: hiddenRows() });
/** every kind of match label and the MP3 mark: the close ones (a length off, a name off), the track's own Free DL */
function matchKinds(view) {
  const items = view.items.map((it, k) => {
    const kind = k % 5;
    if (kind === 0) return { ...it, score: 0.82, dur_diff: 14, from_dl: false, exact: false, same_name: false };
    if (kind === 1) return { ...it, score: 0.9, dur_diff: 1, from_dl: false, exact: false, same_name: false };
    if (kind === 2) return { ...it, score: 1, dur_diff: 0, from_dl: true, exact: true, same_name: true };
    if (kind === 3) return { ...it, score: 1, dur_diff: -37, from_dl: false, exact: false, same_name: true };
    return { ...it, lossy: true, score: 1, dur_diff: 0, from_dl: false, exact: true, same_name: true };
  });
  const unmatched = view.unmatched.map((it, k) => (k === 0 ? { ...it, lossy: true } : it));
  return { ...view, items, unmatched };
}
const noMatches = (view) => ({ ...view, items: [] });
/** every match a close one: the lengths differ */
const closeOnly = (view) => ({ ...view, items: view.items.map((it, k) => ({ ...it, exact: false, same_name: k % 2 === 0, from_dl: false, dur_diff: k % 2 ? -9 : 14 })) });
const noUpgrades = (view) => ({ ...view, items: view.items.map((it) => ({ ...it, action: "move", cur_file: null })) });
const alreadyThere = (view) => ({ ...view, already: 3 });
/** a folder that is not there (what the server answers when it is gone) */
const noFolder = (view) => ({ ...view, exists: false, items: [], unmatched: [], hidden: [], others: 0, already: 0 });
/** two files for the first track, and another file of a track the collection has already (a spare) */
const rivalsAndSpare = (view) => {
  const items = view.items.map((it, k) => (k === 0 ? { ...it, rivals: 2 } : it));
  const of = view.items[view.items.length - 1];
  return { ...view, items, spares: of ? [{ ...of, name: of.name.replace(/\.[^.]+$/, "") + " (another copy).mp3", lossy: true, action: "spare",
    rivals: 1, best: false, cur_file: `C:\\Users\\you\\Music\\${of.name}`, from_dl: false }] : [] };
};
/** auto-move put three files into the library on this scan */
const autoMoved = (view) => ({ ...view, moved: ["Nova Pulse - Midnight Runner (Extended Mix).wav", "Luma District - Northern Sky.wav", "Oriel - Tidal.wav"],
  moved_undo: [{ key: "a", at: 1 }, { key: "b", at: 2 }, { key: "c", at: 3 }] });

/* ---------- the stress layer: the awkward names of the profile in the list ---------- */

/** (in the page) tracks of the playlist picked by property: the longest title and one each of the scripts */
function pickTracks() {
  const trs = DATA.tracks || [];
  const find = (re) => trs.find((x) => re.test((x.artist || "") + " " + (x.title || "")));
  const longest = trs.reduce((a, x) => (!a || (x.title || "").length > (a.title || "").length ? x : a), null);
  const list = [longest, find(/[\u0400-\u04FF]/), find(/[\u3040-\u30FF\u4E00-\u9FFF]/), find(/[\u{1F300}-\u{1FAFF}]/u), find(/[\u0590-\u06FF]/), find(/[ąćęłńóśźż]/i), find(/\S{60,}/)];
  const seen = new Set();
  return list.filter((x) => x && !seen.has(x.id) && seen.add(x.id)).map((x) => ({ id: x.id, n: x.n, artist: x.artist || "", title: x.title || "" }));
}
const fit = (s) => (s.length > 200 ? s.slice(0, 200).trim() : s);
const LONG = "Northern Lights Over The Old Harbour ".repeat(6).slice(0, 220).trim();
/** the profile has no downloads that match a track: add matched rows from the tracks picked, and awkward ones that match nothing */
function addStress(view, picks) {
  const DIFF = [0, 1, -37, 12, 0, 3, 0], SCORE = [1, 0.93, 0.78, 1, 0.64, 1, 1];
  const items = picks.map((p, k) => ({ name: fit(`${p.artist} - ${p.title}`) + (k === 3 ? ".mp3" : ".wav"), zip: null, dur: SECONDS(6 + k, 5 + k), dur_diff: DIFF[k % 7],
    lossy: k === 3, id: p.id, n: p.n, artist: p.artist, title: p.title, score: SCORE[k % 7], action: k % 2 ? "upgrade" : "move",
    exact: DIFF[k % 7] === 0 && SCORE[k % 7] === 1, same_name: SCORE[k % 7] === 1, best: true, rivals: 1, added: Date.now() - k * 3600000,
    cur_file: k % 2 ? `C:\\Users\\you\\Music\\${fit(p.artist + " - " + p.title)}.mp3` : null, from_dl: k === 4 }));
  const other = (name, o = {}) => ({ name, zip: null, dur: SECONDS(5, 9), lossy: false, artist: name.split(" - ")[0], title: name.replace(/\.[^.]+$/, "").split(" - ").slice(1).join(" - "), ...o });
  const extra = [
    other("Kessler & Monroe - " + LONG + ".wav", { dur: "11:23:45" }),
    other("Мария Солнцева - Северное сияние (Ночной микс).mp3", { lossy: true }),
    other("夜明けのリズム - 東京の夜 (Extended Mix).wav"),
    other("Rook & Finch - #1 Hits & 'Rarities' 100%.wav", { zip: "A Very Long Archive Name With Many Words - Deluxe Edition (Bandcamp download).zip" }),
  ].map((o, k) => ({ ...o, n: k + 1 }));
  const unmatched = [...extra, ...view.unmatched].map((o, k) => ({ ...o, n: k + 1 }));
  return { ...view, items: [...view.items, ...items], unmatched, others: unmatched.length };
}

/** open the Downloads page on a new scan; `shape` changes the server's answer (stress adds its rows first) */
async function openInbox(win, shape = (v) => v) {
  const stress = win.profile === "stress";
  const picks = stress ? await win.js(inPage(pickTracks)) : [];
  win.route("POST /api/inbox", { transform: (_req, res) => {
    const base = stress ? addStress(res.json, picks) : res.json;
    return { ...res, json: shape({ ...base, others: (base.unmatched || []).length }) };
  } });
  await win.js(`INBOX = null; if (typeof IB_PICK !== 'undefined') { IB_PICK.clear(); IB_FAIL.clear(); IB_REP.close(); } go('inbox'); return true;`);
  await until(win, "INBOX && !IB_BUSY");
}

/* ---------- SoundCloud's results for the Find dialog ---------- */

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "track";
/** three results for a file: the one it is, a longer cut of it, something else; `inPlaylist` marks the second as a track of the playlist */
function candidatesFor(file, inPlaylist = 4) {
  const stem = String(file || "").replace(/\.[^.]+$/, "");
  const [artist, ...rest] = stem.split(" - ");
  const title = rest.join(" - ") || stem;
  const url = (a, t) => `https://soundcloud.com/${slug(a)}/${slug(t)}`;
  return [
    { id: 910001, url: url(artist, title), title, user: artist, dur: 108, score: 0.94, name: 0.97, dur_diff: 0, in_playlist: null },
    { id: 910002, url: url(artist, title + " extended"), title: title + " (Extended Mix)", user: artist, dur: 262, score: 0.71, name: 0.8, dur_diff: 154, in_playlist: inPlaylist },
    { id: 910003, url: url("Various", "Interlude Live"), title: "Interlude (Live at the Warehouse)", user: "Various", dur: 99, score: 0.52, name: 0.5, dur_diff: -9, in_playlist: null },
  ];
}

/* ---------- answers of the state routes ---------- */

const REF = [{ key: "undo-1", at: 1 }];

/* ---------- leaving ---------- */

/** a toast has to be gone, and what the answers left in the view */
async function leaveToast(win) {
  await win.tick(8000);
  await win.js(`if (DATA) { delete DATA.move_report; delete DATA.inbox_report; }
    if (typeof qClear === 'function') { qClear(); Q_UNSEEN = 0; Q_BAD = false; qRender(); }
    return true;`);
  return closeAll(win);
}

module.exports = { inPage, say, ANY, hasKey, holds, toastIs, withHidden, matchKinds, noMatches, noUpgrades, alreadyThere, noFolder, autoMoved, rivalsAndSpare, closeOnly,
  openInbox, candidatesFor, REF, leaveToast };
