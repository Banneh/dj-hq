/* The Set builder page (group sbl): what /api/sets… and /api/peaks… answer in each state. Made up, never read
 * from a file: the sets, the collection they are built of, the beat grids, cues, suggested places and waveforms
 * of the transition preview. The `typical` set is small; the `big` one (layer stress) has 400 tracks in its
 * Bank, 60 slots and long names. */
"use strict";
const { cover, hasPic } = require("../covers");

const TITLES = ["Daybreak", "Night Drive", "Low Tide", "Glass Hours", "Afterglow", "Northern Lights", "Slow Fire", "Paper Moon", "Blue Hour", "Static", "Harbour Lights", "Second Sun"];
const ARTISTS = ["Nova Pulse", "Mara Vale", "The Quiet Engine", "Juno Reyes", "Kite & Wire"];
const KEYS = ["8A", "9A", "8B", "7A", "10A", "3B", "8A", "9B", "1A", "8A", "11A", "7B"];
const BPMS = [138, 137, 140, 136, 138.5, 132, 139, 138, 130, 137.5, 142, 134];
const LONG = " (extended mix of a track whose title goes on and on past the width of the column)";
const DIR = "/Users/you/Music/Trance/";

/** `n` files of the collection. The 6th has no key and no BPM (no analysis) unless `plain` */
function files(n, o = {}) {
  return Array.from({ length: n }, (_, i) => {
    const num = i >= TITLES.length ? " " + (Math.floor(i / TITLES.length) + 1) : "";
    const artist = ARTISTS[i % ARTISTS.length] + (o.long ? " and a second artist with a very long name" : "");
    const title = TITLES[i % TITLES.length] + num + (o.long ? LONG : "");
    const base = `${ARTISTS[i % ARTISTS.length]} - ${TITLES[i % TITLES.length]}${num}.wav`;
    const none = i === 5 && !o.plain;
    return { path: DIR + base, base, disp: (o.long ? "Trance/Deep folder/Another long folder name/" : "Trance/") + base, title, artist,
      key: none ? "" : KEYS[i % KEYS.length], cam: none ? "" : KEYS[i % KEYS.length], bpm: none ? null : BPMS[i % BPMS.length], dur: 300 + (i * 37) % 160, pic: hasPic(i) };
  });
}
/** the energy of each asked file, the same every time */
const loudness = (p) => { let h = 7; for (const c of p) h = (h * 31 + c.charCodeAt(0)) % 9973; return { rms: -18 + (h % 100) / 10, bass: -22 + ((h >> 3) % 100) / 10 }; };

/** the small set: 9 tracks in the Bank, 5 slots (one still empty), alternatives, a saved transition; `gone` is a
 *  file that is not in the collection any more */
function typical() {
  const all = files(24), p = (i) => all[i].path, gone = DIR + "Mara Vale - Lost Signal.wav";
  const set = { id: "s1", name: "Friday warm up", at: 1, rev: 9, bpm: null,
    bank: [p(0), p(1), p(2), p(3), p(4), p(5), p(6), p(7), p(9), p(11), gone],
    slots: [
      { id: "l1", main: p(0), alts: [] },
      { id: "l2", main: p(1), alts: [p(3), p(6)] },
      { id: "l3", main: p(2), alts: [] },
      { id: "l4", main: null, alts: [] },
      { id: "l5", main: p(4), alts: [gone] },
    ],
    trans: [{ a: p(0), b: p(1), out_ms: 222608, in_ms: 27826, note: "Cut the bass at the break" }] };
  const other = { id: "s2", name: "Open air sunrise", at: 2, rev: 1, bpm: 128, bank: [], slots: [], trans: [] };
  return { files: all, sets: [set, other] };
}
/** the built-in club plan (web/pages/setmath.js) as a set holds it, names as the Polish app writes them */
const CLUB = { len: 60, phases: [["Rozbieg", 10, -3, -2], ["Rozgrzewka", 10, -2, -1], ["Wypłaszczenie", 8, -1, -1], ["Bangery", 20, 1, 2], ["Wyhamowanie", 6, -1, -1], ["Hymny", 6, 0, 1]]
  .map(([name, min, lo, hi], i) => ({ id: "ph" + (i + 1), name, min, rel: [lo, hi] })) };
/** `lib` with a set plan of 60 minutes on its first set: eight tracks and an empty slot, one track far from the plan
 *  (the fifth), phases that tracks run past, one slot with a target of its own, and two saved templates. `energy` is
 *  what the measurement answers for them (the fixed scale; their median, the guessed base level, is 7). `more` goes
 *  into the plan: a base level set by hand, other phases */
function planned(lib, more = {}) {
  const p = (i) => lib.files[i].path;
  const at = [0, 1, 2, 3, 4, 6, 7, 8], heard = [3, 5, 6, 7, 4, 9, 9, 8];
  const slots = [...at.map((f, i) => ({ id: "l" + (i + 1), main: p(f), alts: i === 1 ? [p(9), p(11)] : [], ...(i === 2 ? { aim: 6 } : {}) })), { id: "l9", main: null, alts: [] }];
  const sets = lib.sets.map((set, k) => k ? set : { ...set, bank: at.map(p), slots, trans: [], plan: { ...CLUB, ...more } });
  const templates = [{ name: "Piątek w klubie", plan: CLUB }, { name: "Plener o świcie, długie wejście", plan: { len: 120, phases: CLUB.phases } }];
  return { ...lib, sets, templates, energy: Object.fromEntries(at.map((f, i) => [named(p(f)), heard[i]])) };
}
/** the `big` set with a plan of 20 phases with long names over six hours */
function bigPlanned() {
  const lib = big();
  const phases = Array.from({ length: 20 }, (_, i) => ({ id: "ph" + (i + 1), name: ("Faza " + (i + 1) + ": długi rozbieg przed szczytem nocy").slice(0, 40),
    min: i % 4 === 3 ? 6 : 22, ...(i % 3 ? { rel: [-4 + (i * 3) % 7, -3 + (i * 3) % 7 + i % 2] } : { abs: [1 + (i * 7) % 8, 3 + (i * 7) % 8] }) }));
  return { ...lib, sets: [{ ...lib.sets[0], plan: { len: 360, phases } }], templates: [] };
}
/** 400 tracks in the Bank, 60 slots, long names */
function big() {
  const all = files(420, { long: true }), p = (i) => all[i].path;
  const set = { id: "s1", name: "A very long set name that goes on past the width of the picker and of the page, all night", at: 1, rev: 200, bpm: 138,
    bank: all.slice(0, 400).map((f) => f.path),
    slots: Array.from({ length: 60 }, (_, i) => ({ id: "l" + (i + 1), main: i === 2 ? null : p(i), alts: i % 3 === 1 ? [p(100 + i), p(200 + i), p(300 + i)] : [] })),
    trans: [{ a: p(0), b: p(1), out_ms: 222608, in_ms: 27826, note: "A note about this transition that is long ".repeat(8) }] };
  return { files: all, sets: [set] };
}

// ---------------- one track of a transition ----------------

const beats = (bpm, sec, at) => Array.from({ length: Math.floor((sec * 1000 - at) * bpm / 60000) }, (_, i) => at + i * 60000 / bpm);
/** POST /api/sets/mix: `cues` (hot, memory and a loop), `points` (suggested places), `src` of the grid or null for none */
function mix(file, o = {}) {
  const bpm = file.bpm || 128, sec = file.dur, at = 120;
  const bar = (n) => Math.round(at + n * 4 * 60000 / bpm);
  const grid = o.src === null ? null : { src: o.src || "hand", bpm, beats: beats(bpm, sec, at), first: 0 };
  const cues = o.cues ? [
    { kind: "hot", slot: 0, ms: bar(16), comment: "Intro beat" },
    { kind: "hot", slot: 1, ms: bar(48), comment: "Drop", color: "#45acdb" },
    { kind: "mem", ms: bar(80), comment: "Break" },
    { kind: "hot", slot: 4, ms: bar(128), comment: "Outro", color: "#e0641b" },
    { kind: "hot", slot: 5, ms: bar(96), out: bar(100), color: "#7dc13d" },
  ] : [];
  const points = o.points ? [{ kind: "break", ms: bar(48), bar: 49 }, { kind: "drop", ms: bar(64), bar: 65 }, { kind: "outro", ms: bar(128), bar: 129 }] : [];
  return { path: file.path, dur: sec, grid, phrase_bar: 1, cues, cues_from: "djhq", points, groove: grid ? bar(32) : null };
}

/** the loudness along a made-up track (0 to 1): intro, build, drop, break, drop, outro */
function section(u) {
  if (u < 0.1) return [0.55, 0.25, 0.2];
  if (u < 0.22) return [0.55 + (u - 0.1) * 3, 0.3 + (u - 0.1) * 3, 0.3 + (u - 0.1) * 4];
  if (u < 0.48) return [1, 0.8, 0.7];
  if (u < 0.6) return [0.08, 0.55, 0.35];
  if (u < 0.88) return [1, 0.85, 0.75];
  return [0.5, 0.3, 0.25];
}
/** n bins of three bands (low, mid, high; one byte each), a kick on every beat and a hat between */
function bands(n, secPerBin, totalSec, bpm) {
  const out = Buffer.alloc(n * 3), beat = 60 / bpm;
  for (let i = 0; i < n; i++) {
    const t = i * secPerBin, x = (t - 0.12) / beat, ph = x - Math.floor(x), [low, mid, high] = section(Math.min(1, t / totalSec));
    const kick = Math.exp(-ph * 7), hat = Math.exp(-((ph + 0.5) % 1) * 16), wob = 0.92 + 0.08 * Math.sin(i * 0.37);
    const q = (v) => Math.max(0, Math.min(255, Math.round(255 * v)));
    out[i * 3] = q(low * (0.3 + 0.7 * kick) * wob);
    out[i * 3 + 1] = q(mid * (0.35 + 0.35 * kick + 0.3 * Math.abs(Math.sin(t * 5.1))) * wob);
    out[i * 3 + 2] = q(high * (0.15 + 0.85 * hat) * wob);
  }
  return out.toString("base64");
}
/** POST /api/peaks of a file */
const peaks = (file) => ({ n: 1200, dur: file.dur, bands: bands(1200, file.dur / 1200, file.dur, file.bpm || 128), auto: null });
/** POST /api/peaks/fine of a file: a value every 5 ms */
const peaksFine = (file) => ({ n: file.dur * 200, step: 5, bands: bands(file.dur * 200, 0.005, file.dur, file.bpm || 128) });

/** a request names a file by the path the run's server would see, so files are told apart by their names */
const named = (p) => String(p).split(/[\\/]/).pop();
/** the routes of a state: the library `lib`, the mix answers by file (`mixes`: path -> the options of mix) and
 *  an export answer */
function routes(lib, o = {}) {
  const by = new Map(lib.files.map((f) => [named(f.path), f]));
  const mixes = new Map(Object.entries(o.mixes || {}).map(([p, v]) => [named(p), v]));
  const file = (req) => by.get(named(req.body.path)) || lib.files[0];
  // a saved or removed transition is kept in the state's own copy of the sets, until the page reads the list again
  let sets = lib.sets;
  const trans = ({ op, id, a, b, ...values }) => sets.map((set) => set.id !== id ? set : { ...set,
    trans: [...set.trans.filter((x) => named(x.a) !== named(a) || named(x.b) !== named(b)),
      ...(op === "trans_set" ? [{ a: by.get(named(a)).path, b: by.get(named(b)).path, ...values }] : [])] });
  return {
    "POST /api/sets": (req) => {
      const { op } = req.body, saves = op === "trans_set" || op === "trans_remove";
      if (op === "list") sets = lib.sets;
      if (saves) sets = trans(req.body);
      return { json: { sets, templates: lib.templates || [], ...(op === "list" || saves ? {} : { unchanged: true }) } };
    },
    "POST /api/sets/library": (req) => req.body.lib ? { json: { files: lib.files.slice(0, 14).map((f) => f.path), away: 3 } } : { json: { files: lib.files } },
    "POST /api/sets/energy": (req) => ({ json: { energy: Object.fromEntries(req.body.paths.map((p) => [p, lib.energy && named(p) in lib.energy ? { e: lib.energy[named(p)] } : loudness(p)])), left: 0 } }),
    "POST /api/sets/mix": (req) => ({ json: mix(file(req), mixes.get(named(req.body.path)) || { cues: true, points: true }) }),
    "POST /api/peaks": (req) => ({ json: peaks(file(req)) }),
    "POST /api/peaks/fine": (req) => ({ json: peaksFine(file(req)) }),
    "GET /api/cover": cover,
    // what Play fetches: the decoder is a stub (prelude.js), so a few bytes are enough
    "GET /api/file": () => ({ body: Buffer.alloc(64), headers: { "content-type": "audio/wav" } }),
    // no rekordbox playlists unless a state gives its own
    "POST /api/rblib": () => ({ json: { nodes: [] } }),
    ...(o.export ? { "POST /api/sets/export": o.export } : {}),
  };
}

module.exports = { files, typical, big, planned, bigPlanned, mix, routes, CLUB };
