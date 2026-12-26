/* Track analysis (group key): the made-up answers its states give the page. Every number here is
 * deterministic and every name generic: a made-up tempo and beat grid, a waveform of kicks and hats drawn
 * from them, the keys a list shows beside its files, and what a rekordbox analysis of a file holds
 * (cues, grid, phrases). Nothing here reads the sandbox: a state asks for what it needs by the file's
 * length, which the list answer carries. */
"use strict";
const { hasPic } = require("../covers");

const BPM = 128;
const OFFSET_MS = 230;
const BEAT_MS = 60000 / BPM;

/** the length in seconds of every file the list showed, by path (read from the list's own answer) */
const LENGTHS = Object.create(null);
const lengthOf = (p) => LENGTHS[p] || 240;
/** the files the list showed, by path, in the order of the list (the rekordbox playlists' tracks are made from them) */
const SEEN = new Map();

// ---------------- the list ----------------

/** the key each file's tag holds (null: none), and the one rekordbox found; tags in Camelot, as the page writes them by default */
const TAG_KEYS = ["8A", null, "11A", "2B", null, "10A", "7B", "1A", "12B", "6A", null, "3B"];
const RB_KEYS = ["8A", "5B", "12A", "2B", "4A", "10A", "6B", "1A", "12B", "6A", "9B", "3A"];
/** how many cues rekordbox has for each file (the toggle "Only without cues" keeps the 0s, and the files rekordbox does not have) */
const RB_CUES = [0, 3, 5, 0, 2, 0, 4, 1, 0, 6, 2, 0];
const RB_BPM = [128, 126, 124, 130, 122, 128, 132, 125, 127, 129, 123, 131];

/** the answer of POST /api/keys with keys beside the files: `rb` true means rekordbox's analysis can be read */
function listWithKeys(res, { rb = false, target = 0 } = {}) {
  const j = res.json;
  if (!j || !Array.isArray(j.files)) return res;
  let files = j.files.map((f, i) => {
    LENGTHS[f.path] = f.dur || LENGTHS[f.path] || 240;
    SEEN.set(f.path, f);
    const key = TAG_KEYS[i % TAG_KEYS.length];
    const r = rb && i % 5 !== 4 ? { key: RB_KEYS[i % RB_KEYS.length], cam: RB_KEYS[i % RB_KEYS.length], bpm: RB_BPM[i % RB_BPM.length], cues: RB_CUES[i % RB_CUES.length] } : null;
    return { ...f, pic: hasPic(i), key, cam: key, rb: r, differ: !!key && !!r && key !== r.key };
  });
  if (target > files.length && files.length) {   // a collection longer than the list draws: the same files again
    const base = files, copies = Math.ceil(target / base.length);
    files = [];
    for (let c = 0; c < copies; c++) for (const f of base) files.push(c === 0 ? f : { ...f, path: f.path + "#" + c, base: f.base, disp: f.disp });
  }
  return { ...res, json: { ...j, rb: rb ? { on: true, n: files.filter((f) => f.rb).length } : { on: false, error: "rb_db_missing" }, files } };
}
const emptyList = (res) => ({ ...res, json: { ...res.json, rb: { on: false, error: "rb_db_missing" }, files: [] } });

// ---------------- the rekordbox playlists (the filter menu's group) ----------------

/** the tree POST /api/rblib answers: a folder with two playlists, an intelligent one (the filter leaves it out), a loose playlist */
const rbTree = (o = {}) => ({ source: "live", at: 0, cloud: false, missing: [], tags: [], ver: "0".repeat(40),
  collection: o.collection || { n: 40, orphans: 6 }, edit: { on: true, cloud: false, schema: true }, nodes: o.nodes || [
  { id: "f1", parent: "root", seq: 1, name: "Sets", kind: "folder", n: null },
  { id: "p-warm", parent: "f1", seq: 1, name: "Warm up", kind: "playlist", n: 8 },
  { id: "p-peak", parent: "f1", seq: 2, name: "Peak time", kind: "playlist", n: 7 },
  { id: "s-fast", parent: "root", seq: 2, name: "Fast and green", kind: "smart", n: null, smart: null },
  { id: "p-fav", parent: "root", seq: 3, name: "Favourites", kind: "playlist", n: 6 },
] });
/** the tracks of a playlist, made from the files the list showed: the files from `from` on (all but the ones at
 *  `miss`, which rekordbox has but the collection has not: one row with no file, one whose file is gone) */
function rbRows(from = 0, n = 8) {
  const files = [...SEEN.values()].filter((f) => !String(f.path).includes("#"));
  const rows = [];
  for (let i = 0; i < n && files.length; i++) {
    const f = files[(from + i) % files.length], k = f.base.replace(/\.[a-z0-9]{2,5}$/i, ""), m = /^(.+?) - (.+)$/.exec(k);
    const kind = i === 2 ? "none" : i === 5 ? "gone" : "file";
    rows.push({ no: i + 1, content_id: String(100 + i), path: f.path, title: f.title || (m ? m[2] : k), artist: f.artist || (m ? m[1] : ""),
      bpm: RB_BPM[(from + i) % RB_BPM.length], key: RB_KEYS[(from + i) % RB_KEYS.length], key_show: RB_KEYS[(from + i) % RB_KEYS.length],
      file: kind === "file" ? { path: f.path, disp: f.disp } : null, exists: kind !== "gone" });
  }
  return rows;
}
/** POST /api/rblib as a computer with rekordbox answers it: the tree and, by playlist, its tracks; `tree` and `lists` replace them */
const rbLib = (o = {}) => (req) => {
  const b = req.body || {};
  if (b.op === "tree") return { json: o.tree || rbTree() };
  // the collection's tracks that are in no playlist: six of the list's files from the 10th on (one is not in the collection, one is missing)
  if (b.op === "collection") return { json: { id: b.only === "orphans" ? "*none" : "*all", rows: o.orphans || rbRows(9, 6).map((r) => ({ ...r, in_pl: 0 })) } };
  if (b.op === "list") return { json: { id: b.id, ver: "1".repeat(40), rows: o.lists && b.id in o.lists ? o.lists[b.id] : rbRows(b.id === "p-peak" ? 3 : b.id === "p-fav" ? 6 : 0, b.id === "p-peak" ? 7 : b.id === "p-fav" ? 6 : 8) } };
  return { status: 400, json: { error: "bad_request", code: "bad_request" } };
};
/** the answer when the library can't be read: the code the server gives and its English words */
const rbFail = (code, text) => () => ({ status: 500, json: { error: text, code } });

// ---------------- the waveform ----------------

/** the loudness profile of a made-up track along its length (0 to 1): intro, build, drop, break, drop, outro */
function section(u) {
  if (u < 0.1) return { low: 0.55, mid: 0.25, high: 0.2 };
  if (u < 0.22) return { low: 0.55 + (u - 0.1) * 3, mid: 0.3 + (u - 0.1) * 3, high: 0.3 + (u - 0.1) * 4 };
  if (u < 0.48) return { low: 1, mid: 0.8, high: 0.7 };
  if (u < 0.6) return { low: 0.08, mid: 0.55, high: 0.35 };
  if (u < 0.88) return { low: 1, mid: 0.85, high: 0.75 };
  return { low: 0.5, mid: 0.3, high: 0.25 };
}
/** n bins of three bands (low, mid, high; one byte each, as the page reads them), a kick on every beat and a hat between */
function waveBands(n, secPerBin, totalSec) {
  const out = Buffer.alloc(n * 3);
  const beat = 60 / BPM;
  for (let i = 0; i < n; i++) {
    const t = i * secPerBin;
    const x = (t - OFFSET_MS / 1000) / beat;
    const ph = x - Math.floor(x);
    const s = section(Math.min(1, t / totalSec));
    const kick = Math.exp(-ph * 7);
    const hat = Math.exp(-(((ph + 0.5) % 1)) * 16);
    const wob = 0.92 + 0.08 * Math.sin(i * 0.37);
    const q = (v) => Math.max(0, Math.min(255, Math.round(255 * v)));
    out[i * 3] = q(s.low * (0.3 + 0.7 * kick) * wob);
    out[i * 3 + 1] = q(s.mid * (0.35 + 0.35 * kick + 0.3 * Math.abs(Math.sin(t * 5.1))) * wob);
    out[i * 3 + 2] = q(s.high * (0.15 + 0.85 * hat) * wob);
  }
  return out.toString("base64");
}
/** POST /api/peaks: the file's real length and bin count, a made-up waveform, and the grid DJ HQ finds (or none) */
const peaks = (auto) => ({ transform(_req, res) {
  const j = res.json;
  if (!j || !j.bands) return res;
  return { ...res, json: { ...j, bands: waveBands(j.n, j.dur / j.n, j.dur), auto: auto ? { bpm: BPM, ms: OFFSET_MS } : null } };
} });
/** POST /api/peaks/fine: the same waveform, a value every half millisecond */
const peaksFine = () => ({ transform(_req, res) {
  const j = res.json;
  if (!j || !j.bands) return res;
  return { ...res, json: { ...j, bands: waveBands(j.n, j.step / 1000, (j.n * j.step) / 1000) } };
} });

// ---------------- what rekordbox holds for a file ----------------

/** rekordbox's beat grid over `sec` seconds: one tempo, a beat every 60/BPM s, numbered 1 to 4 */
function beats(sec) {
  const n = Math.max(8, Math.floor((sec * 1000 - OFFSET_MS) / BEAT_MS));
  return Array.from({ length: n }, (_, i) => ({ ms: Math.round((OFFSET_MS + i * BEAT_MS) * 10) / 10, n: (i % 4) + 1, bpm: BPM }));
}
/** the beat nearest a fraction of the track, as a time (no two the same: a later one moves on by a beat) */
function cueTimes(sec, fractions) {
  const total = Math.max(8, Math.floor((sec * 1000 - OFFSET_MS) / BEAT_MS)), used = new Set(), out = [];
  for (const f of fractions) {
    let b = Math.min(total - 1, Math.round(f * total));
    while (used.has(b) && b < total - 1) b++;
    used.add(b);
    out.push(Math.round((OFFSET_MS + b * BEAT_MS) * 10) / 10);
  }
  return out;
}
const KC_DEF = ["#ff376f", "#45acdb", "#7dc13d", "#aa72ff", "#30d26e", "#e0641b", "#305aff", "#c3af04"];
/** hot cues and memory cues as rekordbox keeps them: pads A to D, three memory cues, one a loop that turns on by itself */
function cues(sec) {
  const [a, b, c, d, m1, m2, m3, l0, l1] = cueTimes(sec, [0.1, 0.22, 0.5, 0.62, 0.05, 0.3, 0.7, 0.4, 0.405]);
  const hot = (slot, ms, comment = "") => ({ kind: "hot", slot, ms, out: null, comment, color: KC_DEF[slot], rb_color: [255, slot + 1] });
  return [
    hot(0, a, "Build"), hot(1, b), hot(2, c, "Drop"), hot(3, d),
    { kind: "memory", ms: m1, out: null, comment: "", rb_color: [-1, 0] },
    { kind: "memory", ms: m2, out: null, comment: "Vocal in", rb_color: [-1, 0] },
    { kind: "memory", ms: m3, out: null, comment: "", rb_color: [-1, 0] },
    { kind: "memory", ms: l0, out: Math.max(l0 + 1, l1 > l0 ? l1 : l0 + 2 * BEAT_MS), comment: "", active: true, rb_color: [-1, 0] },
  ].sort((x, y) => x.ms - y.ms);
}
/** rekordbox's phrase analysis of a made-up track: high mood, parts of 4 bars where the file is long enough */
function phrases(sec) {
  const total = Math.max(8, Math.floor((sec * 1000 - OFFSET_MS) / BEAT_MS));
  const kinds = [1, 2, 3, 5, 3, 5, 6], at = [0, 0.1, 0.22, 0.34, 0.5, 0.7, 0.88];
  const list = [];
  let last = 0;
  at.forEach((u, i) => {
    let b = i === 0 ? 1 : 1 + Math.max(last, Math.round(u * total / 16) * 16);
    if (i > 0 && b <= list[list.length - 1].beat) b = list[list.length - 1].beat + 4;
    if (i > 0 && b >= total) return;
    list.push({ beat: b, kind: kinds[i] });
    last = b - 1;
  });
  return { mood: 1, end_beat: Math.max(list[list.length - 1].beat + 4, total + 1), list, editable: true, sha: "0".repeat(8) };
}

/** the cues without the hot cues of the first `n` pads (the suggestions go on pads A to C: a state that adds them needs those free) */
const free = (list, n = 0) => list.filter((c) => !(c.kind === "hot" && c.slot < n));

/** the answer of POST /api/track: what DJ HQ keeps (a draft of cues, a grid by hand, phrases) and what rekordbox has;
 *  `noAuto`: its memory loop does not turn on by itself; `state`, `wait`, `prev`, `phr`, `phrState`: where the drafts stand */
function track(p, o = {}) {
  const sec = lengthOf(p);
  const rb = o.rb === "none" ? { in_rb: false, cues: [], grid: null }
    : o.rb === "error" ? { in_rb: false, cues: [], grid: null, error: o.error || "rb_db_missing" }
    : { in_rb: true, cues: free(cues(sec), o.free).map((c) => o.noAuto ? { ...c, active: undefined } : c), grid: beats(sec), phrases: o.phrases === false ? null : phrases(sec) };
  return { path: p, cues: o.draft ? o.draft(rb.cues || []) : null, state: o.state || (o.draft ? "unsaved" : "none"), prev: !!o.prev,
    wait: o.wait || null, phr_draft: o.phr ? o.phr(rb.phrases) : null, phr_state: o.phrState || (o.phr ? "unsaved" : "none"), grid: o.hand || null, rb };
}

/** a cue rule (src/cuesuggest.ts CueRule) with the fields a state does not care about filled in */
const rule = (id, place, extra = {}) => ({ id, place, bars: 0, loop: 0, hot: null, memory: false, auto: false, color: null, name: "", ...extra });
/** the built-in template's rules */
const DEFAULT_RULES = [rule("intro", { at: "intro_loop" }, { loop: 16, hot: 0 }), rule("in", { at: "entry" }, { hot: 1 }),
  rule("out", { at: "end_loop" }, { loop: 32, hot: 2, memory: true, auto: true })];

/** the answer of POST /api/track/suggest: with the built-in template a loop of 4 bars, a point and a loop of 8 bars
 *  (shorter in a short file), on whole beats inside the track and clear of the cues rekordbox has (a place on a
 *  cue its rule would set moves on by a beat: the page takes it for set already and draws no row). o: { alt: the point has an
 *  earlier place too, omit: ids the search found none for, template: { id, name, rules } another template, where: { rule
 *  id: how far into the track (0 to 1) its place is; a rule with none has no place }, lib: { uid, name } the playlist whose
 *  template it is } */
function suggestions(p, o = {}) {
  const total = Math.max(8, Math.floor((lengthOf(p) * 1000 - OFFSET_MS) / BEAT_MS));
  const at = (b) => Math.round(OFFSET_MS + Math.min(total, b) * BEAT_MS);
  const template = { id: "default", name: "", rules: DEFAULT_RULES, ...(o.template || {}), lib: o.lib || null };
  const a = Math.round(0.16 * total);
  const where = o.where || { intro: 0.16, in: 0.26, out: 0.74 };
  // as the page's ksugPlan tells a cue that is set already (KSUG_SAME, 30 ms): the same kind, pad or memory, and shape
  const rb = cues(lengthOf(p)), near = (a, b) => Math.abs(a - b) <= 30;
  const isSet = (r, ms, out) => rb.some((c) => (c.kind === "hot" ? r.hot != null : r.memory) && !!c.out === (out != null) && near(c.ms, ms) && (out == null || near(c.out, out)));
  const list = template.rules.filter((r) => where[r.id] != null && !(o.omit || []).includes(r.id)).map((r) => {
    const end = (b) => r.loop ? at(b + r.loop) : null;
    let from = Math.round(where[r.id] * total);
    while (from < total - 1 && isSet(r, at(from), end(from))) from++;
    return { id: r.id, ms: at(from), out: end(from), rule: r,
             ...(o.alt && r.id === "in" && !o.template ? { alt: at(Math.max(0, a - 24)) } : {}) };
  });
  return { suggestions: list, fixes: [], template };
}

/** the answer of POST /api/rekordbox (op status) of a computer that has rekordbox: a copy of its database every 15 minutes */
const rbStatus = (sync) => ({ on: false, driver: true, db_found: true, running: false, pending: 0, renames: 0, backup: null, last: null,
  sync: { min: 0, at: null, n: 0, error: null, copy: false, ...sync } });

module.exports = { rbTree, rbRows, rbLib, rbFail, BPM, OFFSET_MS, BEAT_MS, lengthOf, listWithKeys, emptyList, peaks, peaksFine, beats, cues, phrases, track, suggestions, rule, DEFAULT_RULES, rbStatus };
