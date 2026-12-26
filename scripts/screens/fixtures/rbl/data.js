/* The rekordbox page (group rbl): what POST /api/rblib answers in each state. Made up, never read from a
 * database: the screens tool refuses any rekordbox open, so every state answers the route itself. The
 * `typical` library is small and plain; the `deep` one (layers stress) has three folder levels, long names
 * and a playlist of 400 tracks. */
"use strict";
const { hasPic } = require("../covers");

const SMART_RULES = {
  match: "all",
  rules: [
    { prop: "bpm", op: 5, unit: "", left: "12400", right: "13200" },
    { prop: "myTag", op: 1, unit: "", left: "-2147482880", right: "", tag: "Peak" },
    { prop: "myTag", op: 2, unit: "", left: "-2147482000", right: "", tag: null },
    { prop: "grouping", op: 1, unit: "", left: "3", right: "", color: "Green" },
    { prop: "rating", op: 3, unit: "", left: "3", right: "" },
    { prop: "duration", op: 4, unit: "", left: "420", right: "" },
    { prop: "stockDate", op: 6, unit: "day", left: "30", right: "" },
    { prop: "genre", op: 8, unit: "", left: "Piątek & Co", right: "" },
    { prop: "lastPlayedWeek", op: 7, unit: "month", left: "2", right: "" },
  ],
};

const TAGS = [
  { id: "c1", name: "Genre", seq: 1, values: [{ id: "v1", name: "Peak", seq: 1, n: 24 }, { id: "v2", name: "Warm", seq: 2, n: 12 }, { id: "v3", name: "Closing", seq: 3, n: 0 }] },
  { id: "c2", name: "Components", seq: 2, values: [{ id: "v4", name: "Vocal", seq: 1, n: 7 }, { id: "v5", name: "Percussive", seq: 2, n: 3 }] },
  { id: "c3", name: "Situation", seq: 3, values: [{ id: "v6", name: "Open air", seq: 1, n: 5 }] },
  { id: "c4", name: "Mood", seq: 4, values: [] },
];

const node = (id, parent, seq, name, kind, n, extra = {}) => ({ id, parent, seq, name, kind, n, ...extra });

/** the small library: a folder in a folder, an intelligent playlist, a special one, an odd one */
function plainNodes(o = {}) {
  return [
    node("f1", "root", 1, "Sets", "folder", null),
    node("f2", "f1", 1, "Club nights", "folder", null),
    node("p-warm", "f2", 1, "Warm up", "playlist", 12),
    node("p-peak", "f2", 2, "Peak time", "playlist", 8),
    node("p-open", "f1", 2, "Open air", "playlist", 0),
    node("p-fav", "root", 2, "Favourites", "playlist", 24),
    node("s-fast", "root", 3, "Fast and green", "smart", null, { smart: o.smart === undefined ? SMART_RULES : o.smart }),
    node("s-gone", "root", 4, "Not readable", "smart", null, { smart: null }),
    node("o-odd", "root", 5, "Odd list", "other", 3),
    node("100000", "root", 9, "Trending", "playlist", 5, { special: true }),
  ];
}
/** three levels of folders, long names, many playlists */
function deepNodes() {
  const long = " with a very long name that goes on past the width of the tree and of the page";
  const out = [];
  let seq = 0;
  const f = (id, parent, name) => { out.push(node(id, parent, ++seq, name + long, "folder", null)); };
  f("d1", "root", "Sets and shows"); f("d2", "d1", "Club nights"); f("d3", "d2", "Warm up rooms");
  out.push(node("big", "d3", ++seq, "Warm up and peak time all night long" + long, "playlist", 400));
  for (let i = 1; i <= 6; i++) out.push(node("dp" + i, "d3", ++seq, "Playlist number " + i + long, "playlist", 10 + i));
  for (let i = 1; i <= 4; i++) out.push(node("dq" + i, "d2", ++seq, "Another one " + i, "playlist", 5 * i));
  f("d4", "d1", "Festival season" + " and more");
  for (let i = 1; i <= 5; i++) out.push(node("dr" + i, "d4", ++seq, "Festival list " + i + long, "playlist", 30 + i));
  for (let i = 1; i <= 6; i++) out.push(node("dt" + i, "root", ++seq, "Top level " + i, i % 3 === 0 ? "smart" : "playlist", i % 3 === 0 ? null : 7 * i, i % 3 === 0 ? { smart: SMART_RULES } : {}));
  return out;
}

/** the answer of {op: "tree"}; `at`: the page clock's instant, so a copy's time is the same in every run.
 *  `ver`: what an edit names to say which tree it was made on; `collection`: the tracks rekordbox has and those in no
 *  playlist; `edit`: whether the page may change playlists (`on`: the connection switch; `schema`: the write tables are there) */
function tree(o = {}) {
  return { source: o.source || "live", at: o.at || 0, cloud: !!o.cloud, missing: o.missing || [], nodes: o.nodes || plainNodes(o), tags: o.tags || TAGS,
    ver: o.ver || "t1", collection: o.collection || { n: 40, orphans: 6 }, edit: o.edit || { on: true, cloud: !!o.cloud, schema: true }, last_undo: o.lastUndo || null };
}
/** the page's last change, as the tree names it for the header's Undo */
const UNDO = { key: "rb:lib", at: 1, kind: "rb_pl_add", vars: { n: 1, name: "Warm up", title: "Low Tide" } };

const TITLES = ["Daybreak", "Night Drive", "Low Tide", "Glass Hours", "Afterglow", "Northern Lights", "Slow Fire", "Paper Moon", "Blue Hour", "Static"];
const ARTISTS = ["Nova Pulse", "Mara Vale", "The Quiet Engine", "Juno Reyes", "Kite & Wire"];
const KEYS = ["8A", "9A", "3B", "11A", "5B", "12A"];
/** how many hot and memory cues rekordbox has for each row in turn (the chip "Without cues" keeps the 0s) */
const CUES = [0, 3, 0, 5, 2, 0, 1, 4];
/** the rows of {op: "list"}: most are files in the collection, one is not, one is missing; `long` makes names long */
function rows(n, o = {}) {
  const long = o.long ? " (extended mix of a track whose title goes on and on past the width of the column)" : "";
  return Array.from({ length: n }, (_, i) => {
    const title = TITLES[i % TITLES.length] + (i >= TITLES.length ? " " + (Math.floor(i / TITLES.length) + 1) : "") + long;
    const artist = ARTISTS[i % ARTISTS.length] + (o.long ? " and a second artist with a long name" : "");
    const kind = i === 3 ? "none" : i === 5 ? "gone" : "file";
    const disp = (o.long ? "Trance/Deep folder/Another long folder name/" : "Trance/") + `${ARTISTS[i % ARTISTS.length]} - ${TITLES[i % TITLES.length]}${i >= TITLES.length ? " " + (Math.floor(i / TITLES.length) + 1) : ""}.wav`;
    const key = KEYS[i % KEYS.length];
    return { no: i + 1, content_id: String(1000 + i), in_pl: i % 7 === 0 ? 0 : 1 + (i % 3), path: "/Users/you/Music/" + disp, title, artist, bpm: i === 7 ? 0 : 120 + (i % 9) * 2 + (i % 2 ? 0.5 : 0),
      key: i === 6 ? "" : key, key_show: i === 6 ? "" : key, cues: CUES[i % CUES.length],
      file: kind === "file" ? { path: "/Users/you/Music/" + disp, disp, pic: hasPic(i) } : null, exists: kind !== "gone" };
  });
}

/** a route handler that answers the tree and, by playlist, its rows (each with the id of its row in the playlist and the
 *  version of the list); {op: "collection"} answers the rows of the list "*all", or only those in no playlist */
const route = (answer, lists = {}) => (req) => {
  const b = req.body || {};
  if (b.op === "tree") return typeof answer === "function" ? answer() : { json: answer };
  if (b.op === "list") return { json: { id: b.id, ver: "v-" + b.id, rows: (lists[b.id] || []).map((r, i) => ({ ...r, sid: "s-" + b.id + "-" + i })) } };
  if (b.op === "collection") {
    const all = lists["*all"] || rows(40);
    return { json: { id: b.only === "orphans" ? "*none" : "*all", rows: (b.only === "orphans" ? all.filter((r) => r.in_pl === 0) : all).map((r) => ({ ...r, sid: "" })) } };
  }
  return { status: 400, json: { error: "bad_request", code: "bad_request", vars: { text: String(b.op) } } };
};
/** POST /api/rblib/edit: the change succeeds and the tree comes back as it was, with one Undo (a state that shows a change shows it before it is sent) */
const edit = (answer, lists = {}) => (req) => ({ json: { ...(typeof answer === "function" ? answer() : answer), undo: ["u1"], added: (req.body.content_ids || []).length,
  list: { id: req.body.id, ver: "v-" + req.body.id + "-2", rows: (lists[req.body.id] || []).map((r, i) => ({ ...r, sid: "s-" + req.body.id + "-" + i })) } } });
/** POST /api/rekordbox {op: "status"}: only whether rekordbox is open matters to the page */
const status = (running) => () => ({ json: { on: true, driver: true, db_found: true, running: !!running, pending: 0, renames: 0, backup: null, last: null, sync: { min: 0, at: null, n: 0, error: null, copy: false } } });
/** the answer when the tree can't be read: the code the server gives and its English words */
const failure = (code, text) => () => ({ status: 500, json: { error: text, code } });

module.exports = { SMART_RULES, TAGS, UNDO, plainNodes, deepNodes, tree, rows, route, edit, status, failure };
