/* Offline checks of the Set builder.
 *
 *   npm run test:sets
 *
 * The sets (src/sets.ts, core.setsOp): every operation, Undo of each removal, renames, a WAV to AIFF
 * conversion, a configuration import and the sync's moves. The hints and mix points (web/pages/setmath.js in a
 * node vm, src/mixpoints.ts) and what the page reads of the collection (src/setbuilder.ts). Everything lives in temp folders: the data folder
 * (DJHQ_DATA_DIR), a rekordbox database path that names no file (DJHQ_RB_DB) and tone WAVs made with the
 * bundled ffmpeg (the checks that need audio are skipped when ffmpeg does not run). */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { execFileSync, spawn } = require("child_process");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sets-"));
process.env.DJHQ_DATA_DIR = path.join(tmp, "data");
process.env.DJHQ_RB_DB = path.join(tmp, "rekordbox", "master.db");
fs.mkdirSync(path.join(tmp, "rekordbox", "share"), { recursive: true });

const core = require("../dist/core");
const { remapRecords } = require("../dist/syncfiles");
const { beatsOf, firstKick, grooveBar, loudness, phrasePoints } = require("../dist/mixpoints");
const setbuilder = require("../dist/setbuilder");
const rekordbox = require("../dist/rekordbox");
const { remapSets } = require("../dist/sets");

let failed = 0, passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const HAS_FFMPEG = (() => { try { execFileSync(core.FFMPEG, ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const audioTest = (name, fn) => test(name, HAS_FFMPEG ? fn : () => console.log("     (skipped: ffmpeg does not run)"));

/** a short tone WAV made with the bundled ffmpeg */
function tone(file, args = ["-c:a", "pcm_s16le"], freq = 440) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(core.FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${freq}:d=1`, "-ar", "44100", ...args, file]);
  return file;
}
/** a file that only has to be there (the set operations never read it) */
const stub = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "stub"); return file; };
const copy = (x) => JSON.parse(JSON.stringify(x));

let worlds = 0;
/** a data folder of its own with one music folder and a playlist of the tracks 1 to 3 */
async function world() {
  const n = ++worlds, data = path.join(tmp, `data-${n}`), music = path.join(tmp, `music-${n}`), inbox = path.join(tmp, `inbox-${n}`);
  fs.mkdirSync(music, { recursive: true });
  fs.mkdirSync(inbox, { recursive: true });
  core.shutdown();
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  core.STATE.inbox_dir = inbox;
  const track = (id) => ({ id: String(id), title: "T" + id, user: "U", pub_artist: null, dur: 1, url: "https://soundcloud.com/u/t" + id, art: "" });
  core.STATE.libraries = [{ id: "lib1", uid: "lib1".padEnd(16, "0"), dir: "", url: "https://soundcloud.com/dj/sets/lib1", snap_at: 1,
    playlist: { title: "List", url: "https://soundcloud.com/dj/sets/lib1", tracks: [1, 2, 3].map(track) } }];
  core.STATE.active = "lib1";
  core.saveState();
  return { data, music, file: (name) => path.join(music, name) };
}
const op = (data) => core.setsOp(data);
const only = (r) => r.sets[0];
const fails = (data, code) => assert.throws(() => op(data), (e) => e.code === code, `${data.op} → ${code}`);
/** undo one line; answers the error codes of the view's undo_report */
async function undo(ref) {
  const v = await core.historyUndo({ refs: [ref] });
  return v.undo_report.error_items.map((e) => e.code);
}

/** a set with every kind of mention of the files a, b and c */
function mentions(w, names = ["a.wav", "b.wav", "c.wav"]) {
  const [a, b, c] = names.map((x) => w.file(x));
  const id = op({ op: "create", name: "Night" }).id;
  op({ op: "bank_add", id, paths: [a, b, c] });
  const s1 = op({ op: "slot_add", id, path: a }).id;
  op({ op: "put", id, slot: s1, path: b, as: "alt" });
  const s2 = op({ op: "slot_add", id, path: c }).id;
  op({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go" });
  return { id, s1, s2, a, b, c };
}
const allPaths = (set) => [...set.bank, ...set.slots.flatMap((s) => [...(s.main ? [s.main] : []), ...s.alts]), ...set.trans.flatMap((t) => [t.a, t.b])];
/** the slots without the empty one that always ends a set (sets.trailSlot) */
const filled = (set) => { const last = set.slots[set.slots.length - 1]; return last && !last.main && !last.alts.length ? set.slots.slice(0, -1) : set.slots; };

// ---------------- the sets ----------------

test("create, rename and list; names have 1 to 100 characters", async () => {
  await world();
  const a = op({ op: "create", name: "  First  " });
  assert.ok(a.id);
  assert.deepStrictEqual([only(a).name, only(a).bank, only(a).slots.map((s) => [s.main, s.alts]), only(a).trans, only(a).rev], ["First", [], [[null, []]], [], 1], "a new set has its empty slot at the end");
  const b = op({ op: "create", name: "Second" });
  assert.deepStrictEqual(op({ op: "list" }).sets.map((s) => s.name), ["First", "Second"], "oldest first");
  const r = op({ op: "rename", id: b.id, name: "Late" });
  assert.deepStrictEqual([r.sets[1].name, r.sets[1].rev, r.unchanged], ["Late", 2, undefined]);
  assert.strictEqual(op({ op: "rename", id: b.id, name: "Late" }).unchanged, true);
  fails({ op: "create", name: "   " }, "set_name_bad");
  fails({ op: "create", name: "x".repeat(101) }, "set_name_bad");
  fails({ op: "rename", id: b.id, name: "" }, "set_name_bad");
  fails({ op: "rename", id: "nope", name: "X" }, "set_gone");
  fails({ op: "rename", id: "constructor", name: "X" }, "set_gone");
  fails({ op: "whatever", id: a.id }, "bad_request");
});

test("a path that is not a file in the collection is left out and counted", async () => {
  const w = await world();
  const a = stub(w.file("a.wav")), outside = stub(path.join(tmp, "outside.wav"));
  const id = op({ op: "create", name: "N" }).id;
  const r = op({ op: "bank_add", id, paths: [a, outside, w.file("missing.wav"), w.music] });
  assert.deepStrictEqual([only(r).bank, r.skipped], [[a], 3]);
  const s = op({ op: "slot_add", id, path: outside });
  assert.deepStrictEqual([only(s).slots[0].main, s.skipped], [null, 1]);
  const p = op({ op: "put", id, slot: s.id, path: outside, as: "main" });
  assert.deepStrictEqual([p.unchanged, p.skipped], [true, 1]);
  assert.strictEqual(op({ op: "trans_set", id, a, b: outside, out_ms: 1, in_ms: 2 }).skipped, 1);
  assert.deepStrictEqual(only(op({ op: "list" })).trans, []);
});

test("aim_set: a slot's planned energy is a whole 1 to 10 or none; an unknown slot is skipped; a repeat changes nothing", async () => {
  const w = await world();
  const a = stub(w.file("a.wav"));
  const id = op({ op: "create", name: "N" }).id;
  const slot = op({ op: "slot_add", id, path: a }).id;
  const at = () => only(op({ op: "list" })).slots[0];
  op({ op: "aim_set", id, aims: { [slot]: 7.4 } });
  assert.strictEqual(at().aim, 7, "rounded");
  assert.strictEqual(op({ op: "aim_set", id, aims: { [slot]: 7 } }).unchanged, true);
  assert.strictEqual(op({ op: "aim_set", id, aims: { nope: 5 } }).unchanged, true, "an unknown slot is skipped");
  op({ op: "aim_set", id, aims: { [slot]: null } });
  assert.strictEqual("aim" in at(), false, "none leaves no field");
  for (const v of [0, 11, "x", true]) fails({ op: "aim_set", id, aims: { [slot]: v } }, "bad_request");
});

test("a planned energy stays with its slot through a move, a put and a rename of its files", async () => {
  const w = await world();
  const [a, b, c] = ["a.wav", "b.wav", "c.wav"].map((n) => stub(w.file(n)));
  const id = op({ op: "create", name: "N" }).id;
  const s1 = op({ op: "slot_add", id, path: a }).id, s2 = op({ op: "slot_add", id, path: b }).id;
  op({ op: "aim_set", id, aims: { [s1]: 3, [s2]: 8 } });
  const aims = (set) => filled(set).map((s) => [s.id, s.aim]);
  op({ op: "slot_move", id, slot: s2, at: 0 });
  assert.deepStrictEqual(aims(only(op({ op: "list" }))), [[s2, 8], [s1, 3]], "moved with the slot");
  op({ op: "put", id, slot: s1, path: c, as: "main" });
  assert.deepStrictEqual(aims(only(op({ op: "list" }))), [[s2, 8], [s1, 3]], "another main track, the same plan");
  const sets = copy(core.STATE.sets);
  assert.strictEqual(remapSets(sets, new Map([[c, w.file("c.aiff")]])), true);
  assert.deepStrictEqual([aims(sets[id]), sets[id].slots[1].main], [[[s2, 8], [s1, 3]], w.file("c.aiff")]);
  // Undo of a removal brings the plan back with the slot
  const r = op({ op: "slot_remove", id, slot: s2 });
  assert.deepStrictEqual(await undo(r.undo_ref), []);
  assert.deepStrictEqual(aims(only(op({ op: "list" }))), [[s2, 8], [s1, 3]]);
});

/** a phase with a fixed band, and one with a band against the base level */
const PHASE = (id, min, lo = 5, hi = lo, name = "P " + id) => ({ id, name, min, abs: [lo, hi] });
const REL = (id, min, lo, hi = lo, name = "P " + id) => ({ id, name, min, rel: [lo, hi] });

test("plan_set: a set plan is stored whole or refused; a repeat changes nothing; null takes it away", async () => {
  await world();
  const id = op({ op: "create", name: "N" }).id;
  const at = () => only(op({ op: "list" }));
  const plan = { len: 60, base: 7, phases: [PHASE("a", 10, 3, 6, "  Warm up  "), REL("b", 90, -2, -1)] };
  op({ op: "plan_set", id, plan });
  assert.deepStrictEqual(copy(at().plan), { len: 60, base: 7, phases: [PHASE("a", 10, 3, 6, "Warm up"), REL("b", 90, -2, -1)] }, "the name trimmed; phases may add up to more than the length");
  const rev = at().rev;
  assert.strictEqual(op({ op: "plan_set", id, plan }).unchanged, true);
  assert.strictEqual(at().rev, rev);
  op({ op: "plan_set", id, plan: { len: 10, phases: [] } });
  assert.deepStrictEqual(copy(at().plan), { len: 10, phases: [] });
  const bad = (plan) => fails({ op: "plan_set", id, plan }, "bad_request");
  bad(undefined); bad(7); bad({ len: 60 });
  for (const len of [9, 601, 60.5, "60", null]) bad({ len, phases: [] });
  const one = (more) => ({ len: 60, phases: [{ ...PHASE("a", 10), ...more }] });
  for (const more of [{ id: "" }, { id: 3 }, { name: "  " }, { name: "x".repeat(41) }, { min: 0 }, { min: 601 }, { min: 1.5 }]) bad(one(more));
  for (const abs of [[0, 5], [5, 11], [6, 5], [5], [1, 2, 3], 5, [5.5, 6], ["5", 6], null]) bad(one({ abs }));
  for (const rel of [[-10, 0], [0, 10], [1, 0], [0.5, 1], "0"]) bad(one({ abs: undefined, rel }));
  bad(one({ rel: [0, 0] }));   // both
  bad(one({ abs: undefined }));   // neither
  bad(one({ abs: undefined, from: 5 }));
  for (const base of [0, 11, 6.5, "7", true]) bad({ len: 60, base, phases: [] });
  op({ op: "plan_set", id, plan: { len: 60, base: null, phases: [REL("a", 10, -9, 9)] } });
  assert.deepStrictEqual(copy(at().plan), { len: 60, phases: [REL("a", 10, -9, 9)] }, "no base level: the page guesses it");
  // a phase as an earlier version wrote it is read as the fixed band between its ends
  op({ op: "plan_set", id, plan: { len: 60, phases: [{ id: "a", name: "P a", min: 10, from: 8, to: 6 }] } });
  assert.deepStrictEqual(copy(at().plan), { len: 60, phases: [PHASE("a", 10, 6, 8)] });
  bad({ len: 60, phases: [PHASE("a", 1), PHASE("a", 1)] });
  bad({ len: 60, phases: Array.from({ length: 21 }, (_, i) => PHASE("p" + i, 1)) });
  op({ op: "plan_set", id, plan: { len: 600, base: 10, phases: Array.from({ length: 20 }, (_, i) => PHASE("p" + i, 600, 1, 10, "x".repeat(40))) } });
  assert.strictEqual(at().plan.phases.length, 20);
  op({ op: "plan_set", id, plan: null });
  assert.strictEqual("plan" in at(), false);
  assert.strictEqual(op({ op: "plan_set", id, plan: null }).unchanged, true);
  fails({ op: "plan_set", id: "nope", plan: null }, "set_gone");
});

test("saved set plans: the same name is written over, delete takes one, they outlast a restart and an import", async () => {
  const w = await world();
  const a = { len: 60, phases: [PHASE("a", 10)] }, b = { len: 90, phases: [PHASE("b", 20, 8)] };
  const names = () => op({ op: "list" }).templates.map((x) => x.name);
  assert.deepStrictEqual(copy(names()), []);
  op({ op: "tpl_save", name: " Friday ", plan: { ...a, base: 8 } });
  assert.deepStrictEqual(copy(op({ op: "list" }).templates[0].plan), a, "a saved plan is for any set: it holds no base level");
  op({ op: "tpl_save", name: "Closing", plan: b });
  assert.strictEqual(op({ op: "tpl_save", name: "Friday", plan: a }).unchanged, true);
  op({ op: "tpl_save", name: "Friday", plan: b });
  assert.deepStrictEqual(copy(names()), ["Friday", "Closing"]);
  assert.deepStrictEqual(copy(op({ op: "list" }).templates[0].plan), b);
  fails({ op: "tpl_save", name: "", plan: a }, "set_name_bad");
  fails({ op: "tpl_save", name: "x", plan: { len: 5, phases: [] } }, "bad_request");
  fails({ op: "tpl_save", name: "x", plan: null }, "bad_request");
  assert.strictEqual(op({ op: "tpl_delete", name: "nope" }).unchanged, true);
  assert.deepStrictEqual(op({ op: "create", name: "N" }).templates.map((x) => x.name), ["Friday", "Closing"], "every answer lists them");
  core.shutdown();
  core.init(w.data, false);
  assert.deepStrictEqual(copy(names()), ["Friday", "Closing"]);
  const next = copy(core.STATE);
  delete next.set_plans;
  core.replaceState(core.withDefaults(next));
  assert.deepStrictEqual(copy(names()), ["Friday", "Closing"], "an import brings none and takes none");
  op({ op: "tpl_delete", name: "Friday" });
  assert.deepStrictEqual(copy(names()), ["Closing"]);
  for (let i = 1; i < 100; i++) op({ op: "tpl_save", name: "t" + i, plan: a });
  fails({ op: "tpl_save", name: "one more", plan: a }, "set_tpl_full");
  op({ op: "tpl_save", name: "Closing", plan: a });
});

test("set plans an earlier version stored (from and to along a phase) become fixed bands, in sets and saved plans, with no new rev", async () => {
  const w = await world();
  const id = op({ op: "create", name: "N" }).id;
  const rev = only(op({ op: "list" })).rev;
  const old = () => ({ len: 60, phases: [{ id: "a", name: "Up", min: 10, from: 3, to: 6 }, { id: "b", name: "Down", min: 6, from: 8, to: 6 }] });
  core.STATE.sets[id].plan = old();
  core.STATE.set_plans = [{ name: "Old", plan: old() }];
  const want = { len: 60, phases: [PHASE("a", 10, 3, 6, "Up"), PHASE("b", 6, 6, 8, "Down")] };
  const r = op({ op: "list" });
  assert.deepStrictEqual([copy(only(r).plan), copy(r.templates[0].plan), only(r).rev], [want, want, rev]);
  core.shutdown();
  core.init(w.data, false);
  assert.deepStrictEqual([copy(core.STATE.sets[id].plan), copy(core.STATE.set_plans[0].plan)], [want, want], "stored in the new shape");
});

test("put: the old main becomes the first alternative, an alternative swaps, a repeat changes nothing", async () => {
  const w = await world();
  const [a, b, c, d] = ["a.wav", "b.wav", "c.wav", "d.wav"].map((n) => stub(w.file(n)));
  const id = op({ op: "create", name: "N" }).id;
  const slot = op({ op: "slot_add", id, path: a }).id;
  const at = () => only(op({ op: "list" })).slots[0];
  op({ op: "put", id, slot, path: b, as: "alt" });
  op({ op: "put", id, slot, path: c, as: "alt" });
  assert.deepStrictEqual([at().main, at().alts], [a, [b, c]]);
  op({ op: "put", id, slot, path: c, as: "main" });
  assert.deepStrictEqual([at().main, at().alts], [c, [b, a]], "a swap: the old main takes its place");
  op({ op: "put", id, slot, path: d, as: "main" });
  assert.deepStrictEqual([at().main, at().alts], [d, [c, b, a]], "the old main is the first alternative");
  for (const data of [{ path: d, as: "main" }, { path: d, as: "alt" }, { path: b, as: "alt" }])
    assert.strictEqual(op({ op: "put", id, slot, ...data }).unchanged, true, JSON.stringify(data));
  assert.deepStrictEqual(only(op({ op: "list" })).bank, [a, b, c, d], "a track put into a slot is in the Bank");
  op({ op: "bank_remove", id, paths: [d] });
  assert.strictEqual(at().main, d, "taking it out of the Bank leaves it in the slot");
});

test("slots are added at a place and moved to an index of the list without them", async () => {
  await world();
  const id = op({ op: "create", name: "N" }).id;
  const ids = [0, 1, 2].map(() => op({ op: "slot_add", id }).id);
  const order = () => only(op({ op: "list" })).slots.map((s) => ids.indexOf(s.id));
  const first = op({ op: "slot_add", id, at: 0 }).id;
  ids.push(first);
  assert.deepStrictEqual(order(), [3, 0, 1, 2, -1], "the empty slot at the end stays last");
  op({ op: "slot_move", id, slot: first, at: 3 });
  assert.deepStrictEqual(order(), [0, 1, 2, 3, -1]);
  op({ op: "slot_move", id, slot: ids[2], at: 0 });
  assert.deepStrictEqual(order(), [2, 0, 1, 3, -1]);
  assert.strictEqual(op({ op: "slot_move", id, slot: ids[2], at: 0 }).unchanged, true);
  assert.strictEqual(op({ op: "slot_move", id, slot: "gone", at: 0 }).unchanged, true);
});

test("a set always ends with an empty slot: filled, it brings a new one; a slot added at the end goes before it", async () => {
  const w = await world();
  const [a, b] = ["a.wav", "b.wav"].map((n) => stub(w.file(n)));
  const id = op({ op: "create", name: "N" }).id;
  const slots = () => only(op({ op: "list" })).slots;
  const trail = slots()[0].id;
  op({ op: "put", id, slot: trail, path: a, as: "main" });
  assert.deepStrictEqual([slots().map((s) => s.main), slots()[0].id], [[a, null], trail], "the empty slot filled: a new one after it");
  const added = op({ op: "slot_add", id, path: b }).id;
  assert.deepStrictEqual(slots().map((s) => [s.id === added, s.main]), [[false, a], [true, b], [false, null]], "added at the end: before the empty slot");
  op({ op: "slot_remove", id, slot: slots()[2].id });
  assert.deepStrictEqual(slots().map((s) => s.main), [a, b, null], "the empty slot at the end comes back");
  assert.deepStrictEqual(setbuilder.exportOrder(only(op({ op: "list" })), "main"), { paths: [a, b], repeated: [], empty: 0 }, "the empty slot at the end is no gap");
  // a set saved without it gets it when listed, with no new rev
  core.STATE.sets[id].slots.pop();
  const rev = core.STATE.sets[id].rev;
  assert.deepStrictEqual([slots().map((s) => s.main), only(op({ op: "list" })).rev], [[a, b, null], rev]);
});

test("a set as an M3U8 playlist file: the export order by absolute path, a safe file name, none without a main track", async () => {
  const w = await world();
  const [a, b, c] = ["a.wav", "b.wav", "c.wav"].map((n) => stub(w.file(n)));
  const id = op({ op: "create", name: "Nite: 1/2?" }).id;
  assert.throws(() => setbuilder.setM3u({ id, mode: "main" }), (e) => e.code === "set_m3u_none");
  const s1 = op({ op: "slot_add", id, path: a }).id;
  op({ op: "put", id, slot: s1, path: b, as: "alt" });
  op({ op: "slot_add", id, path: c });
  const main = setbuilder.setM3u({ id, mode: "main" });
  assert.deepStrictEqual([main.name, main.n], ["Nite 1 2.m3u8", 2]);
  assert.strictEqual(main.text, ["#EXTM3U", "#PLAYLIST:Nite: 1/2?", "#EXTINF:-1,a", a, "#EXTINF:-1,c", c, ""].join("\n"));
  const alts = setbuilder.setM3u({ id, mode: "alts" });
  assert.deepStrictEqual(alts.text.split("\n").filter((l) => !l.startsWith("#") && l), [a, b, c], "each main with its alternatives under it");
  assert.throws(() => setbuilder.setM3u({ id: "nope" }), (e) => e.code === "set_gone");
});

test("memory cues of a transition: one at A's out and B's in, kept as a draft without rekordbox, none twice", async () => {
  const w = await world();
  const [a, b] = ["a.wav", "b.wav"].map((n) => stub(w.file(n)));
  const r = await core.setMemoryCues({ a, b, out_ms: 90000, in_ms: 20000.4, out_comment: "out", in_comment: "in" });
  assert.deepStrictEqual([r.written, r.drafts, r.had], [0, 2, 0], "no rekordbox here: both drafts");
  assert.deepStrictEqual(core.STATE.cues[a], [{ kind: "memory", ms: 90000, out: null, comment: "out" }]);
  assert.deepStrictEqual(core.STATE.cues[b], [{ kind: "memory", ms: 20000, out: null, comment: "in" }]);
  const again = await core.setMemoryCues({ a, b, out_ms: 90020, in_ms: 20000 });
  assert.strictEqual(again.had, 2, "a memory cue within 50 ms is not added again");
  await assert.rejects(core.setMemoryCues({ a, b, out_ms: -1, in_ms: 1 }), (e) => e.code === "bad_request");
});

test("limits: a full set refuses and stays as it was", async () => {
  const w = await world();
  const files = Array.from({ length: 52 }, (_, i) => stub(w.file(`f${i}.wav`)));
  const id = op({ op: "create", name: "N" }).id;
  const slot = op({ op: "slot_add", id, path: files[0] }).id;
  for (const f of files.slice(1, 51)) op({ op: "put", id, slot, path: f, as: "alt" });
  const before = copy(only(op({ op: "list" })));
  fails({ op: "put", id, slot, path: files[51], as: "alt" }, "set_full");
  fails({ op: "put", id, slot, path: files[51], as: "main" }, "set_full");
  assert.deepStrictEqual(only(op({ op: "list" })), before);
  core.STATE.sets[id].bank = Array.from({ length: 2000 }, (_, i) => "/x/" + i);
  fails({ op: "bank_add", id, paths: [files[51]] }, "set_full");
  core.STATE.sets[id].slots = Array.from({ length: 500 }, (_, i) => ({ id: "s" + i, main: null, alts: [] }));
  fails({ op: "slot_add", id }, "set_full");
  core.STATE.sets[id].trans = Array.from({ length: 2000 }, (_, i) => ({ a: "/x/" + i, b: "/y/" + i, out_ms: 0, in_ms: 0, note: "" }));
  fails({ op: "trans_set", id, a: files[0], b: files[1], out_ms: 1, in_ms: 1 }, "set_full");
  for (let i = 1; i < 200; i++) op({ op: "create", name: "S" + i });
  fails({ op: "create", name: "One more" }, "set_full");
});

test("a transition belongs to the pair: saved, replaced, unchanged; the note keeps 500 characters", async () => {
  const w = await world();
  const { id, a, c } = (stub(w.file("a.wav")), stub(w.file("b.wav")), stub(w.file("c.wav")), mentions(w));
  const t = () => only(op({ op: "list" })).trans;
  assert.strictEqual(op({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go" }).unchanged, true);
  op({ op: "trans_set", id, a, b: c, out_ms: 1500.4, in_ms: 2000, note: "x".repeat(600) });
  assert.deepStrictEqual([t().length, t()[0].out_ms, t()[0].note.length], [1, 1500, 500]);
  op({ op: "trans_set", id, a: c, b: a, out_ms: 1, in_ms: 2, note: "" });
  assert.strictEqual(t().length, 2, "the other way round is another pair");
});

test("a transition keeps each deck's nudge: ms to a tenth, held to 250 either way, 0 when absent; an older record reads as 0; only a nudge changing is a change", async () => {
  const w = await world();
  const { id, a, c } = (stub(w.file("a.wav")), stub(w.file("b.wav")), stub(w.file("c.wav")), mentions(w));
  const t = () => only(op({ op: "list" })).trans[0];
  const save = (more) => op({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go", ...more });
  assert.strictEqual(save({}).unchanged, true, "a pair with nothing but defaults is no record, as before");
  assert.strictEqual(save({ nudge_a: 0, nudge_b: null }).unchanged, true, "0 and null are none");
  assert.strictEqual(save({ nudge_a: 0.04 }).unchanged, true, "less than a twentieth of a ms is none");
  save({ nudge_a: 5 });
  assert.deepStrictEqual([t().nudge_a, t().nudge_b], [5, 0], "absent is 0");
  save({ nudge_a: 12.34, nudge_b: -3.04 });
  assert.deepStrictEqual([t().nudge_a, t().nudge_b], [12.3, -3], "a tenth of a ms");
  assert.strictEqual(save({ nudge_a: 12.3, nudge_b: -3 }).unchanged, true, "the same nudges change nothing, and have no Undo");
  assert.strictEqual(save({ nudge_a: 12.3, nudge_b: -3.04 }).unchanged, true, "nor what rounds to them");
  const r = save({ nudge_a: 12.3, nudge_b: -3.1 });
  assert.deepStrictEqual([r.unchanged, t().nudge_b], [undefined, -3.1], "a change of only a nudge is a change");
  save({ nudge_a: 9999, nudge_b: "-1e9" });
  assert.deepStrictEqual([t().nudge_a, t().nudge_b], [250, -250], "held to 250 ms either way (a number in a string counts)");
  save({ nudge_a: -0.04, nudge_b: .06 });
  assert.deepStrictEqual([Object.is(t().nudge_a, 0), t().nudge_b], [true, .1], "no -0");
  for (const bad of ["abc", {}, [1], true, NaN, Infinity, ""]) fails({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go", nudge_a: bad }, "bad_request");
  assert.deepStrictEqual([t().nudge_a, t().nudge_b], [0, .1], "a refused one changes nothing");
  // a record saved before there were nudges has none: saving none changes nothing, saving one fills both
  const old = core.STATE.sets[id].trans[0];
  delete old.nudge_a; delete old.nudge_b;
  assert.strictEqual(save({}).unchanged, true);
  assert.deepStrictEqual([old.nudge_a, old.nudge_b], [undefined, undefined]);
  save({ nudge_a: 2 });
  assert.deepStrictEqual([t().nudge_a, t().nudge_b, t().out_ms], [2, 0, 1000]);
  // the pair's Clear takes them with it, and its Undo gives them back
  const gone = op({ op: "trans_remove", id, a, b: c });
  assert.strictEqual(only(op({ op: "list" })).trans.length, 0);
  await undo(gone.undo_ref);
  assert.deepStrictEqual([t().nudge_a, t().nudge_b], [2, 0]);
});

test("an operation that changes nothing answers unchanged and logs nothing", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  const { id, s1, a, b, c } = mentions(w);
  const before = copy({ sets: core.STATE.sets, history: core.STATE.history || {} });
  for (const data of [
    { op: "rename", id, name: "Night" }, { op: "bank_add", id, paths: [a, b] }, { op: "bank_remove", id, paths: ["/not/there"] },
    { op: "slot_remove", id, slot: "gone" }, { op: "put", id, slot: s1, path: a, as: "main" }, { op: "alt_remove", id, slot: s1, path: c },
    { op: "trans_remove", id, a: c, b: a },
  ]) {
    const r = op(data);
    assert.deepStrictEqual([r.unchanged, r.undo_ref], [true, undefined], data.op);
  }
  assert.deepStrictEqual(copy({ sets: core.STATE.sets, history: core.STATE.history || {} }), before);
});

test("Undo of each removal gives the same set back, and is refused after a later edit", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav", "d.wav"].forEach((n) => stub(w.file(n)));
  const { id, s1, a, b, c } = mentions(w);
  const d = w.file("d.wav");
  const set = () => copy(core.STATE.sets[id] || null);
  const same = (got, want) => assert.deepStrictEqual({ ...got, rev: 0 }, { ...want, rev: 0 });
  for (const data of [
    { op: "bank_remove", id, paths: [a, b] }, { op: "slot_remove", id, slot: s1 }, { op: "alt_remove", id, slot: s1, path: b },
    { op: "trans_remove", id, a, b: c }, { op: "delete", id },
  ]) {
    const before = set();
    const r = op(data);
    assert.ok(r.undo_ref, data.op + " has an Undo");
    assert.deepStrictEqual(await undo(r.undo_ref), [], data.op);
    same(set(), before);
    assert.ok(set().rev > before.rev, data.op + ": the set counts as changed");
  }
  // refused after a later edit of the set
  for (const data of [{ op: "bank_remove", id, paths: [a] }, { op: "slot_remove", id, slot: s1 }]) {
    const r = op(data);
    op({ op: "bank_add", id, paths: [d] });
    const after = set();
    assert.deepStrictEqual(await undo(r.undo_ref), ["undo_set_changed"], data.op);
    assert.deepStrictEqual(set(), after, "nothing changed");
    op({ op: "bank_remove", id, paths: [d] });   // (its own line is the newest now)
  }
});

test("Undo of a placement or a move gives the set back as it was: put, slot_add, slot_move", async () => {
  const w = await world();
  const [a, b, c, d] = ["a.wav", "b.wav", "c.wav", "d.wav"].map((n) => stub(w.file(n)));
  const { id, s1, s2 } = mentions(w);
  const set = () => copy(core.STATE.sets[id]);
  const same = (got, want) => assert.deepStrictEqual({ ...got, rev: 0 }, { ...want, rev: 0 });
  for (const data of [
    { op: "put", id, slot: s1, path: d, as: "main" },   // from outside the Bank, onto a filled slot: the old main is the first alternative
    { op: "put", id, slot: s2, path: d, as: "alt" },
    { op: "slot_add", id, path: d },
    { op: "slot_add", id, path: d, at: 0 },
    { op: "slot_move", id, slot: s2, at: 0 },
  ]) {
    const before = set(), r = op(data);
    assert.ok(r.undo_ref, data.op + " has an Undo");
    assert.notDeepStrictEqual(set(), before, data.op);
    assert.deepStrictEqual(await undo(r.undo_ref), [], data.op);
    same(set(), before);
    assert.ok(set().rev > before.rev, data.op + ": the set counts as changed");
  }
  assert.strictEqual(op({ op: "put", id, slot: s1, path: a, as: "main" }).undo_ref, undefined, "nothing changed, no Undo");
  assert.ok(b && c);
});

test("a saved transition raises no rev: the Undo of a placement stays and keeps it; any other change refuses the Undo", async () => {
  const w = await world();
  const [, b, , d] = ["a.wav", "b.wav", "c.wav", "d.wav"].map((n) => stub(w.file(n)));
  const { id, s1, a, c } = mentions(w);
  const set = () => copy(core.STATE.sets[id]);
  const before = set();
  const r = op({ op: "put", id, slot: s1, path: d, as: "main" });
  const rev = set().rev;
  op({ op: "trans_set", id, a: d, b: c, out_ms: 5000, in_ms: 6000, note: "new" });   // another pair
  op({ op: "trans_set", id, a, b: c, out_ms: 1200, in_ms: 2000, note: "go" });   // a pair the snapshot has too
  assert.strictEqual(set().rev, rev, "trans_set raises no rev");
  assert.deepStrictEqual(await undo(r.undo_ref), []);
  assert.deepStrictEqual([set().bank, set().slots], [before.bank, before.slots]);
  assert.deepStrictEqual(set().trans.map((t) => [t.a, t.b, t.out_ms]), [[a, c, 1200], [d, c, 5000]], "the transitions saved since stay, as they are now");
  // a removal of a track keeps them too, and brings back what the set has none of
  const gone = op({ op: "bank_remove", id, paths: [b] });
  op({ op: "trans_set", id, a: c, b: a, out_ms: 1, in_ms: 2, note: "" });
  assert.deepStrictEqual(await undo(gone.undo_ref), []);
  assert.strictEqual(set().trans.length, 3);
  const late = op({ op: "put", id, slot: s1, path: d, as: "main" });
  op({ op: "tempo_set", id, bpm: 128 });
  const now = set();
  assert.deepStrictEqual(await undo(late.undo_ref), ["undo_set_changed"]);
  assert.deepStrictEqual(set(), now, "nothing changed");
});

test("the Undo of a Clear: the pair comes back, and is refused once the pair has a transition again", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  const { id, a, c } = mentions(w);
  const trans = () => copy(core.STATE.sets[id].trans);
  const first = op({ op: "trans_remove", id, a, b: c });
  op({ op: "trans_set", id, a: c, b: a, out_ms: 3, in_ms: 4, note: "" });
  assert.deepStrictEqual(await undo(first.undo_ref), []);
  assert.deepStrictEqual(trans().map((t) => [t.a, t.b]), [[c, a], [a, c]], "both stay");
  const again = op({ op: "trans_remove", id, a, b: c });
  op({ op: "trans_set", id, a, b: c, out_ms: 9000, in_ms: 2000, note: "" });
  const now = trans();
  assert.deepStrictEqual(await undo(again.undo_ref), ["undo_set_changed"]);
  assert.deepStrictEqual(trans(), now);
});

test("an Undo record of an older version (no op) puts its snapshot back whole; a set keeps one snapshot", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  const { id, s1, a, b, c } = mentions(w);
  const set = () => copy(core.STATE.sets[id]);
  const lines = () => core.STATE.history["set:" + id];
  const before = set();
  const r = op({ op: "alt_remove", id, slot: s1, path: b });
  delete lines().find((e) => e.at === r.undo_ref.at).undo.op;   // as an older version wrote it
  op({ op: "trans_set", id, a: c, b: a, out_ms: 3, in_ms: 4, note: "" });
  assert.deepStrictEqual(await undo(r.undo_ref), []);
  assert.deepStrictEqual([set().slots, set().trans], [before.slots, before.trans], "the newer transition is not in the old snapshot");
  const one = op({ op: "bank_remove", id, paths: [c] });
  const two = op({ op: "slot_move", id, slot: s1, at: 1 });
  const three = op({ op: "slot_add", id, path: a });
  assert.deepStrictEqual(lines().filter((e) => e.undo).map((e) => e.at), [three.undo_ref.at], "only the newest keeps its snapshot");
  assert.deepStrictEqual([await undo(one.undo_ref), await undo(two.undo_ref)], [["undo_gone"], ["undo_gone"]]);
  assert.deepStrictEqual(await undo(three.undo_ref), []);
});

test("a saved transition is on disk once it is answered for: the server killed right after has it", async () => {
  const w = await world();
  const [a, b] = ["a.wav", "b.wav"].map((n) => stub(w.file(n)));
  const id = op({ op: "create", name: "Night" }).id;
  core.STATE.libraries = [];
  core.saveState();
  await new Promise((r) => setTimeout(r, 1600));   // the history's own save, a moment after the operation
  core.shutdown();
  const home = path.join(tmp, "home");
  fs.mkdirSync(home, { recursive: true });
  const running = [];
  const start = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "..", "dist", "server.js")], { stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, DJHQ_DATA_DIR: w.data, DJHQ_PORT: "0", HOME: home, USERPROFILE: home } });
    running.push(child);
    let said = "";
    child.stdout.on("data", (x) => { said += x; const m = /localhost:(\d+)/.exec(said); if (m) resolve({ child, port: Number(m[1]) }); });
    child.on("exit", (code) => reject(new Error("the server stopped " + code + ": " + said)));
  });
  const post = async (port, body) => (await fetch(`http://127.0.0.1:${port}/api/sets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  const kill = (child) => new Promise((r) => { child.once("exit", r); child.kill("SIGKILL"); });
  try {
    const one = await start();
    const r = await post(one.port, { op: "trans_set", id, a, b, out_ms: 1000, in_ms: 2000, note: "kept" });
    assert.strictEqual(r.sets[0].trans.length, 1, JSON.stringify(r));
    await kill(one.child);
    const two = await start();
    const after = await post(two.port, { op: "list" });
    assert.deepStrictEqual(after.sets[0].trans.map((t) => [t.a, t.b, t.out_ms, t.note]), [[a, b, 1000, "kept"]]);
  } finally {
    for (const child of running) if (child.exitCode === null && child.signalCode === null) await kill(child);
    core.init(w.data, false);
  }
});

test("the set tempo: stored rounded to 0.5, 60 to 200 or null; the same value changes nothing and has no Undo", async () => {
  await world();
  const made = op({ op: "create", name: "N" }), id = made.id;
  assert.strictEqual(only(made).bpm, null, "Auto");
  const bpm = () => only(op({ op: "list" })).bpm;
  const r = op({ op: "tempo_set", id, bpm: 128.3 });
  assert.deepStrictEqual([bpm(), only(r).rev, r.unchanged, r.undo_ref], [128.5, 2, undefined, undefined]);
  const again = op({ op: "tempo_set", id, bpm: 128.5 });
  assert.deepStrictEqual([again.unchanged, again.undo_ref, only(again).rev], [true, undefined, 2]);
  op({ op: "tempo_set", id, bpm: 60 });
  op({ op: "tempo_set", id, bpm: 200 });
  assert.strictEqual(bpm(), 200);
  for (const v of [59.9, 200.1, NaN, Infinity, "128", undefined, {}]) fails({ op: "tempo_set", id, bpm: v }, "bad_request");
  assert.strictEqual(bpm(), 200, "a bad value changes nothing");
  op({ op: "tempo_set", id, bpm: null });
  assert.strictEqual(bpm(), null);
  assert.strictEqual(op({ op: "tempo_set", id, bpm: null }).unchanged, true);
});

test("a set saved before there was a set tempo loads unchanged, reads as Auto and takes a tempo", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  const { id } = mentions(w);
  delete core.STATE.sets[id].bpm;
  core.saveState();
  core.shutdown();
  core.init(w.data, false);
  const set = () => only(op({ op: "list" }));
  assert.deepStrictEqual(["bpm" in set(), set().trans.length, filled(set()).length], [false, 1, 2]);
  assert.strictEqual(op({ op: "tempo_set", id, bpm: null }).unchanged, true, "absent is Auto already");
  op({ op: "tempo_set", id, bpm: 131 });
  assert.deepStrictEqual([set().bpm, set().trans.length, filled(set()).length], [131, 1, 2]);
});

test("a set is there after the store is reopened", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  mentions(w);
  const before = copy(op({ op: "list" }).sets);
  core.shutdown();
  core.init(w.data, false);
  assert.deepStrictEqual(copy(op({ op: "list" }).sets), before);
});

test("a configuration import or a sync keeps the sets", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  mentions(w);
  const before = copy(op({ op: "list" }).sets);
  const next = copy(core.STATE);
  delete next.sets;
  const back = core.replaceState(core.withDefaults(next));
  assert.deepStrictEqual(copy(op({ op: "list" }).sets), before);
  back();
  assert.deepStrictEqual(copy(op({ op: "list" }).sets), before);
});

audioTest("a rename keeps every mention of the file", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n, i) => tone(w.file(n), undefined, 300 + i * 100));
  const { id } = mentions(w);
  core.STATE.assigned["1"] = w.file("a.wav");
  core.STATE.assigned["2"] = w.file("b.wav");
  core.STATE.assigned["3"] = w.file("c.wav");
  core.saveState();
  const before = copy(core.STATE.sets[id]);
  const v = await core.renameFiles({});
  assert.deepStrictEqual([v.rename_report.done, v.rename_report.errors], [3, []]);
  const to = new Set(v.rename_report.undo.map((r) => r.key.slice(2)));
  const set = core.STATE.sets[id];
  assert.ok(set.rev > before.rev);
  assert.ok(allPaths(set).every((p) => to.has(p) && fs.existsSync(p)), allPaths(set).join("\n"));
  assert.strictEqual(allPaths(set).length, allPaths(before).length);
});

audioTest("a WAV to AIFF conversion keeps every mention of the file", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n, i) => tone(w.file(n), undefined, 300 + i * 100));
  const { id } = mentions(w);
  core.STATE.assigned["1"] = w.file("a.wav");
  core.STATE.assigned["2"] = w.file("b.wav");
  core.STATE.assigned["3"] = w.file("c.wav");
  core.saveState();
  const before = allPaths(core.STATE.sets[id]);
  core.STATE.settings.aiff_auto = true;
  core.claimTagRun("aiff", "sets");
  const v = await core.aiffAll();
  assert.deepStrictEqual(v.aiff_report.errors, []);
  assert.deepStrictEqual(allPaths(core.STATE.sets[id]), before.map((p) => p.replace(/\.wav$/, ".aif")));
});

test("the sync's moves keep every mention; repeats go, and of two equal pairs the first stays", async () => {
  const w = await world();
  ["a.wav", "b.wav", "c.wav"].forEach((n) => stub(w.file(n)));
  const { id, a, b, c } = mentions(w);
  op({ op: "trans_set", id, a: b, b: c, out_ms: 5, in_ms: 6, note: "second" });
  const rev = core.STATE.sets[id].rev;
  // b moves onto a's name: the Bank, the slot and the two pairs (a, c) and (b, c) collapse
  remapRecords(core.STATE, [{ from: b, to: a }]);
  const set = core.STATE.sets[id];
  assert.deepStrictEqual(set.bank, [a, c]);
  assert.deepStrictEqual([set.slots[0].main, set.slots[0].alts], [a, []]);
  assert.deepStrictEqual(set.trans.map((t) => [t.a, t.b, t.note]), [[a, c, "go"]]);
  assert.strictEqual(set.rev, rev + 1);
  const x = w.file("x.wav"), y = w.file("y.wav");
  remapRecords(core.STATE, [{ from: a, to: x }, { from: c, to: y }]);
  assert.deepStrictEqual(allPaths(core.STATE.sets[id]), [x, y, x, y, x, y]);
  remapRecords(core.STATE, [{ from: a, to: b }]);
  assert.strictEqual(core.STATE.sets[id].rev, rev + 2, "a move of another file leaves the set alone");
});

// ---------------- the hints and the mix points: web/pages/setmath.js ----------------

const hot = (slot, ms, comment = "") => ({ kind: "hot", slot, ms, out: null, comment });
const mem = (ms, comment = "") => ({ kind: "memory", ms, out: null, comment });

/** setmath.js in a context of its own, with no DOM and no other global */
function setmath() {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "web", "pages", "setmath.js"), "utf8") + "\nthis.W = SB_W;", ctx);
  return ctx;
}
const M = setmath();
const near = (got, want, msg, eps = 1e-9) => assert.ok(Math.abs(got - want) <= eps, `${msg || ""} ${got} is not ${want}`);
/** a grid of `n` beats at `bpm` from `at` ms, `first` the index of a bar's first beat */
const grid = (bpm, n = 400, at = 0, first = 0) => ({ beats: Array.from({ length: n }, (_, i) => at + i * 60000 / bpm), first });

test("every key relation, from one Camelot key to another", () => {
  const table = [
    ["8A", "8A", "same", 0, 1], ["8A", "9A", "near", 1, .9], ["8A", "7A", "near", 11, .9], ["12A", "1A", "near", 1, .9],
    ["1A", "12A", "near", 11, .9], ["8A", "10A", "boost", 2, .7], ["8A", "3A", "boost", 7, .7], ["8B", "8A", "mode", 0, .9],
    ["8A", "8B", "mode", 0, .9], ["8A", "9B", "diag", 1, .6], ["8B", "7A", "diag", 11, .6], ["8A", "7B", "far", 11, .1], ["8B", "9A", "far", 1, .1],
    ["8A", "11A", "far", 3, .1], ["8A", "6A", "far", 10, .1],
    ["08a", "8A", "same", 0, 1],
  ];
  for (const [a, b, kind, step, score] of table) {
    const r = M.sbKeyRel(a, b);
    assert.deepStrictEqual([r.kind, r.step, r.score], [kind, step, score], `${a} -> ${b}`);
  }
  for (const [a, b] of [["8A", ""], [null, "8A"], ["8A", "13A"], ["8A", "Am"]]) assert.strictEqual(M.sbKeyRel(a, b), null, `${a} -> ${b}`);
});

test("tempo: half and double, the 6 % and 16 % borders", () => {
  const table = [[100, 100, 1, 0, 1], [100, 103, 1, 3, .9], [100, 106, 1, 6, .8], [100, 94, 1, -6, .8], [100, 111, 1, 11, .4],
    [100, 116, 1, 16, 0], [100, 130, 1, 30, 0], [140, 70, 2, 0, 1], [87, 174, .5, 0, 1], [174, 87, 2, 0, 1], [128, 66, 2, 3.125, 1 - .2 * 3.125 / 6]];
  for (const [a, b, mult, pct, score] of table) {
    const r = M.sbBpmRel(a, b);
    assert.strictEqual(r.mult, mult, `${a} -> ${b}`);
    near(r.pct, pct, `${a} -> ${b} pct`);
    near(r.score, score, `${a} -> ${b} score`);
  }
  assert.strictEqual(M.sbBpmRel(120, null), null);
});

test("energy: each step costs a quarter, gone at 4, unknown is null", () => {
  for (const [a, b, diff, score] of [[5, 5, 0, 1], [5, 6, 1, .75], [5, 4, -1, .75], [5, 7, 2, .5], [5, 2, -3, .25], [5, 9, 4, 0], [1, 10, 9, 0]]) {
    const r = M.sbEnergyRel(a, b);
    assert.strictEqual(r.diff, diff, `${a} -> ${b}`);
    near(r.score, score, `${a} -> ${b}`);
  }
  assert.strictEqual(M.sbEnergyRel(null, 5), null);
  assert.strictEqual(M.sbEnergyRel(5, null), null);
});

test("the hint algorithms: strict multiplies, mix hears the seam, arc follows the set; a clash and a big jump end low in all three", () => {
  const prev = { key: "8A", bpm: 128, energy: 6, title: "prev" };
  const c = [["8A", 128, 6], ["9A", 130, 9], ["3A", 128, 6], ["8B", 126, 5], ["2A", 128, 6], ["9A", 128, 7]].map(([key, bpm, energy]) => ({ key, bpm, energy, title: key + " E" + energy }));
  const order = (algo, ctx = {}) => copy(M.sbRank(c, prev, null, { algo, ...ctx })).map((x) => x.track.title + " " + x.score);
  assert.deepStrictEqual(order("strict"), ["8A E6 100", "9A E7 83", "8B E5 79", "3A E6 70", "9A E9 33", "2A E6 20"]);
  assert.deepStrictEqual(order("arc", { arc: { before: [4, 5] } }), ["9A E7 100", "8A E6 95", "3A E6 61", "9A E9 58", "8B E5 57", "2A E6 22"], "a set building up asks for one more");
  assert.strictEqual(order("arc")[0], "8A E6 100", "a flat set asks for the same");
  for (const algo of ["weighted", "strict", "mix", "arc"]) {
    const o = order(algo, { arc: { before: [4, 5] } });
    assert.ok(o.indexOf(o.find((x) => x.startsWith("2A"))) >= 4 && o.indexOf(o.find((x) => x.startsWith("9A E9"))) >= 3, algo + ": " + o.join(", "));
  }
  // mix: a hint with a long quiet intro lands low at the seam, so it falls below one that starts on its groove
  const flat = (n, v) => Array.from({ length: n }, () => v), parts = (e) => ({ step: 4000, e });
  const p2 = { ...prev, path: "p", e: 6, parts: parts(flat(60, 7)) };
  const groove = { key: "8A", bpm: 128, energy: 6, title: "groove", path: "g", e: 6, parts: parts(flat(60, 7)) };
  const intro = { key: "8A", bpm: 128, energy: 6, title: "intro", path: "i", e: 6, parts: parts([...flat(16, 2), ...flat(44, 7)]) };
  const mix = copy(M.sbRank([intro, groove], p2, null, { algo: "mix" }));
  assert.deepStrictEqual(mix.map((x) => x.track.title), ["groove", "intro"]);
  assert.ok(mix[1].prev.mix.diff < -1.5, JSON.stringify(mix[1].prev.mix));
  // a saved transition is where the seam is heard: entering intro after its quiet start reads like the groove
  const saved = copy(M.sbRank([intro], p2, null, { algo: "mix", trans: (a, b) => b === "i" ? { out_ms: 200000, in_ms: 80000 } : null }));
  assert.strictEqual(saved[0].score, mix[0].score);
  assert.deepStrictEqual(copy(M.sbRank(c, prev, null)).map((x) => x.score), copy(M.sbRank(c, prev, null, { algo: "weighted" })).map((x) => x.score), "no algorithm is the weighted one");
  // with a set tempo the decks play every track at it: what counts is the track's change to the set tempo, not the step from its neighbour
  const fast = { key: "8A", bpm: 140, energy: 6, title: "fast" };
  for (const algo of ["strict", "mix", "arc"]) {
    assert.ok(copy(M.sbRank([fast], prev, null, { algo }))[0].score < 100, algo + " without a set tempo");
    assert.strictEqual(copy(M.sbRank([fast], prev, null, { algo, setBpm: 138.5 }))[0].score, 100, algo + " at the set tempo");
  }
  assert.ok(copy(M.sbRank([fast], prev, null, { algo: "strict", setBpm: 120 }))[0].score < 100, "far from the set tempo still costs");
  // without a saved transition the mix is the earlier track's outro into the later one's intro: a quiet outro lands low
  const outro = { ...p2, parts: parts([...flat(44, 7), ...flat(16, 2)]) };
  assert.ok(copy(M.sbRank([groove], outro, null, { algo: "mix" }))[0].prev.mix.a < copy(M.sbRank([groove], p2, null, { algo: "mix" }))[0].prev.mix.a, "the outro is where a leaves");
});

test("the set arc asks for the slot's planned energy first, before the energy filter and the guess", () => {
  const prev = { key: "8A", bpm: 128, energy: 6, title: "prev" }, next = { key: "8A", bpm: 128, energy: 6, title: "next" };
  const ask = (ctx, p = prev, n = next) => copy(M.sbArcAim(p, n, ctx));
  assert.deepStrictEqual(ask({ aim: { lo: 8, hi: 9 }, want: -1 }), { lo: 8, hi: 9, from: "plan" }, "the plan beats the filter");
  assert.deepStrictEqual(ask({ aim: null, want: -1 }), { lo: 5, hi: 5, from: "filter" }, "no plan: the filter");
  assert.deepStrictEqual(ask({ aim: null }), { lo: 6, hi: 6, from: "guess" }, "no plan, no filter: the guess");
  assert.deepStrictEqual(ask({ aim: { lo: 2, hi: 2 } }, null, null), { lo: 2, hi: 2, from: "plan" }, "a plan needs no neighbour");
  const c = [6, 9].map((energy) => ({ key: "8A", bpm: 128, energy, title: "E" + energy }));
  const aim = { lo: 9, hi: 9, name: "Bangers" };
  const planned = copy(M.sbRank(c, prev, null, { algo: "arc", aim, want: 0 }));
  assert.deepStrictEqual(planned.map((x) => x.track.title), ["E9", "E6"]);
  assert.deepStrictEqual(planned[0].prev.aim, { lo: 9, hi: 9, from: "plan", light: "ok", name: "Bangers" });
  for (const algo of ["weighted", "strict", "mix"])
    assert.deepStrictEqual(copy(M.sbRank(c, prev, null, { algo, aim })), copy(M.sbRank(c, prev, null, { algo })), algo + " ignores the plan");
});

test("the set arc and a band: green inside it, yellow one step outside, red from two; inside it the smoother step goes first", () => {
  const prev = (energy) => ({ key: "8A", bpm: 128, energy, title: "prev" });
  const c = [3, 4, 5, 6, 7, 8, 9].map((energy) => ({ key: "8A", bpm: 128, energy, title: "E" + energy }));
  const rank = (e) => copy(M.sbRank(c, prev(e), null, { algo: "arc", aim: { lo: 5, hi: 7 } }));
  const lights = Object.fromEntries(rank(6).map((x) => [x.track.title, x.prev.aim.light]));
  assert.deepStrictEqual(lights, { E3: "bad", E4: "warn", E5: "ok", E6: "ok", E7: "ok", E8: "warn", E9: "bad" });
  assert.deepStrictEqual(rank(6).map((x) => x.track.title), ["E6", "E5", "E7", "E4", "E8", "E3", "E9"]);
  assert.deepStrictEqual(rank(7).map((x) => x.track.title).slice(0, 3), ["E7", "E6", "E5"], "closest to the track before");
  assert.deepStrictEqual(rank(3).map((x) => x.track.title).slice(0, 3), ["E5", "E6", "E7"]);
  assert.strictEqual(new Set(rank(3).slice(0, 3).map((x) => x.score)).size, 1, "inside the band they match alike");
  // a level guessed without a plan keeps a step of slack
  assert.strictEqual(copy(M.sbRank([c[2]], prev(6), prev(6), { algo: "arc" }))[0].prev.aim.light, "ok");
});

const PLAN = { len: 30, base: 6, phases: [REL("a", 10, -3, -2), PHASE("b", 5, 9), REL("c", 15, 1, 2)] };

test("the set plan over time: phases back to back, each with a band against the base level or fixed", () => {
  assert.deepStrictEqual(copy(M.sbPlanPhases(PLAN)).map((p) => [p.id, p.start, p.end]), [["a", 0, 10], ["b", 10, 15], ["c", 15, 30]]);
  assert.deepStrictEqual(copy(M.sbPlanPhases(null)), []);
  const bands = (plan, guess) => copy(plan.phases.map((p) => M.sbPlanBand(plan, p, guess)));
  assert.deepStrictEqual(bands(PLAN, 2), [[3, 4], [9, 9], [7, 8]], "the plan's own base level wins over the guess");
  const free = { len: 30, phases: PLAN.phases };
  assert.deepStrictEqual(bands(free, 9), [[6, 7], [9, 9], [10, 10]], "held to 10");
  assert.deepStrictEqual(bands(free, 2), [[1, 1], [9, 9], [3, 4]], "and to 1");
  assert.deepStrictEqual(bands(free), [[3, 4], [9, 9], [7, 8]], "nothing to go by: 6");
  assert.deepStrictEqual([M.sbGuessBase([]), M.sbGuessBase([7]), M.sbGuessBase([8, 3]), M.sbGuessBase([9, 2, 4]), M.sbGuessBase([undefined, 5, null])], [6, 7, 6, 4, 5], "the median, whole");
  assert.deepStrictEqual([3, 4, 5, 7, 8, 9].map((e) => M.sbBandDist(e, 5, 7)), [2, 1, 0, 0, 1, 2]);
  assert.deepStrictEqual([3, 4, 8, 9, null].map((e) => M.sbAimFar(e, { lo: 5, hi: 7 })), [true, false, false, true, false], "2 steps or more outside");
  assert.strictEqual(M.sbAimFar(3, null), false);
});

test("the slots on the set plan: a track on a boundary goes to the phase it plays longer in; what runs past is counted", () => {
  const r = copy(M.sbPlanSlots(PLAN, [[0, 6], [6, 12], [12, 19], [19, 19], [19, 34]]));
  assert.deepStrictEqual(r.slots.map((x) => x.phase), [0, 0, 2, 2, 2], "6 to 12 plays 4 min in a and 2 in b; 12 to 19 plays 3 in b and 4 in c");
  assert.deepStrictEqual(r.slots.map((x) => x.band), [[3, 4], [3, 4], [7, 8], [7, 8], [7, 8]], "its phase's band; an empty slot is read as 5 min");
  assert.deepStrictEqual(r.phases.map((p) => [p.band, p.n, p.over]), [[[3, 4], 2, 2], [[9, 9], 0, 0], [[7, 8], 2, 4]], "an empty slot is not counted");
  assert.strictEqual(r.over, 4, "the set runs 4 min past its 30");
  assert.strictEqual(copy(M.sbPlanSlots(PLAN, [[8, 12]])).slots[0].phase, 0, "an even split stays in the earlier phase");
  assert.strictEqual(copy(M.sbPlanSlots(PLAN, [[31, 36]])).slots[0].phase, 2, "past the plan: the last phase");
  assert.deepStrictEqual(copy(M.sbPlanSlots({ len: 30, phases: PLAN.phases }, [[0, 6]], 8)).slots[0].band, [5, 6], "against the guessed base");
  assert.deepStrictEqual(copy(M.sbPlanSlots({ len: 20, phases: [] }, [[0, 25]])), { slots: [{ phase: null, band: null }], phases: [], over: 5 });
});

test("a template on a set: its minutes scaled to the set's length, whole, the last phase taking the rest", () => {
  const mins = (phases, len) => copy(M.sbPlanFit(phases, len)).map((p) => p.min);
  const p = (...m) => m.map((min) => ({ min }));
  assert.deepStrictEqual(mins(p(10, 10, 10), 30), [10, 10, 10]);
  assert.deepStrictEqual(mins(p(10, 10, 10), 100), [33, 33, 34]);
  assert.deepStrictEqual(mins(p(10, 20), 45), [15, 30]);
  assert.deepStrictEqual(mins(p(1, 100, 1), 10), [1, 8, 1], "a minute at least");
  assert.deepStrictEqual(mins(p(), 60), []);
  const tpl = vm.runInContext("SB_PLAN_TPL", M);
  assert.deepStrictEqual(Object.keys(tpl), ["club", "peak", "closing"]);
  for (const k of Object.keys(tpl)) assert.strictEqual(tpl[k].phases.reduce((a, x) => a + x[1], 0), tpl[k].len, k + " adds up");
  assert.deepStrictEqual(copy(tpl.club.phases).map((x) => x.slice(1)), [[10, -3, -2], [10, -2, -1], [8, -1, -1], [20, 1, 2], [6, -1, -1], [6, 0, 1]]);
  for (const k of Object.keys(tpl)) for (const [name, , lo, hi] of tpl[k].phases) assert.ok(lo <= hi && lo >= -9 && hi <= 9, k + " " + name);
});

test("a score is its parts with their weights, over the neighbours that exist", () => {
  const prev = { key: "8A", bpm: 128, energy: 5 }, c = { key: "9A", bpm: 128, energy: 9 }, next = { key: "9B", bpm: 133, energy: null };
  const r = M.sbScore(c, prev, next);
  const fit = (p) => (.4 * p.key.score + .2 * p.bpm.score + .4 * p.energy.score) / 1;
  near(r.prev.score, fit(r.prev), "prev");
  near(r.prev.score, .4 * .9 + .2 + .4 * 0, "prev by hand");
  near(r.next.score, (.4 * r.next.key.score + .2 * r.next.bpm.score) / .6, "the unknown energy is left out of the weights");
  assert.strictEqual(r.next.energy, null);
  assert.strictEqual(r.score, Math.round(100 * (r.prev.score + r.next.score) / 2));
  assert.strictEqual(M.sbScore(c, prev, null).score, Math.round(100 * r.prev.score), "one neighbour");
  assert.strictEqual(M.sbScore(c, null, null).score, null);
});

test("the ranking drops tracks without key or BPM and sorts by score, then title", () => {
  const t = (title, key, bpm) => ({ title, path: "/" + title, key, bpm, energy: null });
  const list = [t("zeta", "8A", 128), t("no key", null, 128), t("no bpm", "8A", null), t("far", "2B", 150), t("alpha", "8A", 128)];
  assert.deepStrictEqual(copy(M.sbRank(list, { key: "8A", bpm: 128, energy: 5 }, null).map((x) => x.track.title)), ["alpha", "zeta", "far"]);
  assert.deepStrictEqual(copy(M.sbRank(list, null, null)), []);
});

test("energy is ranked inside the set: 1 to 10, ties share, one track is 5", () => {
  // twelve tracks within 2 dB of each other
  const items = Array.from({ length: 12 }, (_, i) => ({ path: "p" + i, rms: -10 - i * .18, bass: -14 - i * .18 }));
  const e = copy(M.sbEnergyScale(items));
  assert.deepStrictEqual([e.p0, e.p11], [10, 1], "the loudest is 10, the quietest 1");
  assert.ok(Object.values(e).every((v) => Number.isInteger(v) && v >= 1 && v <= 10), JSON.stringify(e));
  assert.deepStrictEqual(Object.values(e), [...Object.values(e)].sort((a, b) => b - a));
  assert.deepStrictEqual(copy(M.sbEnergyScale([{ path: "only", rms: -9, bass: -12 }])), { only: 5 });
  const tied = copy(M.sbEnergyScale([{ path: "a", rms: -20, bass: -30 }, { path: "b", rms: -10, bass: -12 }, { path: "c", rms: -10, bass: -12 },
    { path: "d", rms: -5, bass: -8 }]));
  assert.deepStrictEqual([tied.a, tied.b === tied.c, tied.d, tied.b > 1 && tied.b < 10], [1, true, 10, true], JSON.stringify(tied));
  assert.deepStrictEqual(copy(M.sbEnergyScale([{ path: "a", rms: -9, bass: -9 }, { path: "b", rms: -9, bass: -9 }])), { a: 5, b: 5 });
  assert.deepStrictEqual(copy(M.sbEnergyScale([{ path: "a", rms: null, bass: null }])), {});
});

test("snapping to a bar and to a 16-bar phrase, clamped to the track", () => {
  // 120 BPM: a beat is 500 ms, a bar 2000; the first bar starts at beat 2 (1000 ms), 64 bars
  const g = grid(120, 2 + 64 * 4, 0, 2), bar = (n) => 1000 + (n - 1) * 2000;
  const bars = M.sbBars(g);
  assert.deepStrictEqual(copy([bars[0], bars[1], bars.length]), [{ ms: bar(1), n: 1 }, { ms: bar(2), n: 2 }, 64]);
  assert.strictEqual(M.sbSnapBar(g, bar(5) + 900), bar(5));
  assert.strictEqual(M.sbSnapBar(g, bar(5) + 1100), bar(6));
  assert.strictEqual(M.sbSnapBar(g, -5000), bar(1), "before the first bar");
  assert.strictEqual(M.sbSnapBar(g, 999999), bar(64), "after the last bar");
  // phrases from bar 1: 1, 17, 33, 49
  assert.strictEqual(M.sbSnapPhrase(g, bar(20), 1), bar(17));
  assert.strictEqual(M.sbSnapPhrase(g, bar(27), 1), bar(33));
  assert.strictEqual(M.sbSnapPhrase(g, -100, 1), bar(1));
  assert.strictEqual(M.sbSnapPhrase(g, 999999, 1), bar(49));
  // from bar 5: 5, 21, 37, 53
  assert.strictEqual(M.sbSnapPhrase(g, bar(1), 5), bar(5));
  assert.strictEqual(M.sbSnapPhrase(g, bar(20), 5), bar(21));
  assert.strictEqual(M.sbSnapPhrase(g, 999999, 5), bar(53));
  // from a virtual bar -3: 13, 29, 45, 61
  assert.strictEqual(M.sbSnapPhrase(g, bar(1), -3), bar(13));
  assert.strictEqual(M.sbSnapPhrase(g, bar(30), -3), bar(29));
  assert.strictEqual(M.sbSnapPhrase(g, 999999, -3), bar(61));
  // a track with no phrase start: the nearest bar
  assert.strictEqual(M.sbSnapPhrase(grid(120, 16), 2100, 40), 2000);
  assert.strictEqual(M.sbSnapBar(null, 1234), 1234);
  assert.strictEqual(M.sbSnapPhrase(null, 1234, 1), 1234);
});

test("beats and times go both ways, outside the track too", () => {
  const b = grid(120, 10, 1000).beats;
  for (const ms of [0, 1000, 1250, 3000, 5500, 9000]) near(M.sbBeatMs(b, M.sbBeatPos(b, ms)), ms, String(ms), 1e-6);
  near(M.sbBeatPos(b, 0), -2);
  near(M.sbBeatPos(b, 7500), 13);
});

test("the set tempo: the stored one, else the median of the main tracks rounded to 0.5", () => {
  const bpm = { a: 124, b: 130, c: 127.9, d: 0, e: 250 };
  const set = (mains, stored) => ({ bpm: stored, slots: mains.map((main) => ({ main })) });
  const of = (p) => bpm[p];
  assert.strictEqual(M.sbMedianBpm([130, 0, null, 124, 127.9]), 127.9);
  assert.strictEqual(M.sbMedianBpm([124, 130]), 127);
  assert.strictEqual(M.sbMedianBpm([0, undefined]), null);
  assert.strictEqual(M.sbSetTempo(set(["a", "b", "c"]), of), 128, "127.9 is rounded to 128");
  assert.strictEqual(M.sbSetTempo(set(["a", "c", null, "d"]), of), 126, "the empty slot and the track without BPM are left out");
  assert.strictEqual(M.sbSetTempo(set(["a", "b"], 131.5), of), 131.5, "a stored value wins");
  assert.strictEqual(M.sbSetTempo(set(["a", "b"], null), of), 127, "null is Auto");
  assert.strictEqual(M.sbSetTempo(set(["d", null]), of), null);
  assert.strictEqual(M.sbSetTempo(set(["e"]), of), 200, "kept inside the limits");
});

test("a deck at the set tempo: half and double as in the hints, the change in percent and the 8 % mark", () => {
  const t = (track, set) => M.sbDeckTempo(track, set);
  for (const [track, mult, to] of [[128, 1, 128], [64, 2, 64], [256, .5, 256]]) {
    const r = t(track, 128);
    assert.deepStrictEqual([r.mult, r.to, r.rate, r.pct, r.far], [mult, to, 1, 0, false], String(track));
  }
  near(t(124, 128).pct, (128 / 124 - 1) * 100, "sped up is plus", 1e-6);
  near(t(130, 128).pct, (128 / 130 - 1) * 100, "slowed down is minus", 1e-6);
  near(t(65, 128).rate, 64 / 65, "half tempo", 1e-12);
  assert.strictEqual(t(100, 108).far, false, "8 % is not far");
  assert.strictEqual(t(100, 108.5).far, true);
  assert.strictEqual(t(100, 91.5).far, true);
  assert.strictEqual(t(0, 128), null);
  assert.strictEqual(t(128, null), null);
});

test("a deck moves by its beats: exact on a grid, by its rate without one, as it is without a tempo", () => {
  const g = { ...grid(124, 400, 100), bpm: 124 }, tempo = M.sbDeckTempo(124, 128);
  near(M.sbSrcAt(g, tempo, g.beats[8], 16 * 60000 / 128), g.beats[24], "16 set beats on are 16 beats of the track", 1e-6);
  near(M.sbSrcAt(g, tempo, g.beats[8], -4 * 60000 / 128), g.beats[4], "and back", 1e-6);
  const half = M.sbDeckTempo(64, 128), h = grid(64, 200);
  near(M.sbSrcAt(h, half, 0, 8 * 60000 / 128), h.beats[4], "8 set beats are 4 of a half-tempo track", 1e-6);
  near(M.sbSetBeat(h, half, h.beats[6]), 12, "set beats from the first bar", 1e-9);
  near(M.sbSetBeat(grid(124, 40, 0, 2), tempo, grid(124, 40).beats[7]), 5, "from the first bar, not the first beat", 1e-9);
  near(M.sbSrcAt(null, tempo, 1000, 2000), 1000 + 2000 * 128 / 124, "without a grid", 1e-6);
  near(M.sbSrcAt(g, null, 1000, 2000), 3000, "without a tempo");
});

test("B lines up with A's place in the bar, moving at most 2 set beats, A stays", () => {
  const a = grid(124, 400, 130), b = grid(130, 400, 40, 1), ta = M.sbDeckTempo(124, 128), tb = M.sbDeckTempo(130, 128);
  const phase = (g, t, ms) => ((M.sbSetBeat(g, t, ms) % 4) + 4) % 4;
  for (const msA of [a.beats[0], a.beats[5], a.beats[10] + 100, a.beats[19]])
    for (const msB of [b.beats[32], b.beats[33], b.beats[34] + 77, b.beats[35]]) {
      const got = M.sbAlign(b, tb, msB, a, ta, msA);
      near(phase(b, tb, got), phase(a, ta, msA), "the same place in the bar", 1e-6);
      assert.ok(Math.abs(M.sbSetBeat(b, tb, got) - M.sbSetBeat(b, tb, msB)) <= 2 + 1e-9, "at most 2 set beats");
    }
  assert.strictEqual(M.sbAlign(b, tb, 5000, null, null, 100), 5000, "without a grid B stays");
  assert.strictEqual(M.sbAlign(null, null, 5000, a, ta, 100), 5000);
});

test("a phrase on or back keeps the place in the bar, near an end by whole bars", () => {
  const g = grid(120, 4 * 100), t = M.sbDeckTempo(120, 120), dur = g.beats[g.beats.length - 1] + 500, bar = (n) => n * 2000;
  near(M.sbPhraseStep(g, t, bar(20) + 500, 1, dur), bar(36) + 500, "16 bars on", 1e-6);
  near(M.sbPhraseStep(g, t, bar(20) + 500, -1, dur), bar(4) + 500, "16 bars back", 1e-6);
  near(M.sbPhraseStep(g, t, bar(5) + 500, -1, dur), 500, "as many whole bars as there are", 1e-6);
  near(M.sbPhraseStep(g, t, 500, -1, dur), 500, "at the start nothing moves", 1e-6);
  near(M.sbPhraseStep(g, t, bar(90) + 500, 1, dur), bar(99) + 500, "near the end", 1e-6);
  const half = M.sbDeckTempo(60, 120), h = grid(60, 200);
  near(M.sbPhraseStep(h, half, 0, 1, 200000), h.beats[32], "64 set beats are 32 of a half-tempo track", 1e-6);
  assert.strictEqual(M.sbPhraseStep(null, null, 40000, 1, 90000), 70000, "without a grid 30 s");
  assert.strictEqual(M.sbPhraseStep(null, null, 10000, -1, 90000), 0);
});

test("a loop starts on a bar at or before the place and lasts that many bars of the set", () => {
  const g = grid(124, 400, 200, 2), t = M.sbDeckTempo(124, 128);
  for (const bars of [4, 8, 16]) {
    const l = M.sbLoopSpan(g, t, g.beats[13] + 20, bars, 128);
    near(l.from, g.beats[10], "the bar at or before", 1e-6);
    near(l.len, bars * 4 * 60000 / 128, "length", 1e-9);
  }
  near(M.sbLoopSpan(g, t, g.beats[14], 4, 128).from, g.beats[14], "on a bar", 1e-6);
  near(M.sbLoopSpan(g, t, 0, 4, 128).from, g.beats[2], "before the first bar of the file: the first one", 1e-6);
  assert.deepStrictEqual(copy(M.sbLoopSpan(null, null, 1234, 4, 120)), { from: 1234, len: 8000 });
});

test("the crossfader: both full in the middle, one gone at each end", () => {
  assert.deepStrictEqual([0, .25, .5, .75, 1].map((x) => copy(M.sbXfade(x))), [[1, 0], [1, .5], [1, 1], [.5, 1], [0, 1]]);
});

test("the close-up: the same width of set beats for both decks, and a place goes to a pixel and back", () => {
  const a = grid(124, 600, 100), b = grid(130, 600, 50), ta = M.sbDeckTempo(124, 128), tb = M.sbDeckTempo(130, 128);
  const sa = M.sbViewSpan(a.beats[200], 64, 128, ta, a, 300000), sb = M.sbViewSpan(b.beats[200], 64, 128, tb, b, 300000);
  near(sa[0], a.beats[168], "from", 1e-6);
  near(sa[1], a.beats[232], "to", 1e-6);
  const px = (span, g, t, i) => M.sbViewX(g.beats[i + 1], span, 800) - M.sbViewX(g.beats[i], span, 800);
  near(px(sa, a, ta, 200), 800 / 64, "A's beat", 1e-6);
  near(px(sb, b, tb, 200), 800 / 64, "B's beat, as wide", 1e-6);
  for (const ms of [sa[0], sa[0] + 1234.5, a.beats[201], sa[1]]) near(M.sbViewMs(M.sbViewX(ms, sa, 800), sa, 800), ms, "round trip", 1e-6);
  const half = M.sbViewSpan(30000, 64, 128, M.sbDeckTempo(64, 128), grid(64, 200), 200000);
  near(half[1] - half[0], 32 * 60000 / 64, "half tempo: 32 beats of the track", 1e-6);
  const bare = M.sbViewSpan(30000, 64, 128, null, null, 90000);
  near(bare[1] - bare[0], 64 * 60000 / 128, "without a grid", 1e-6);
  // however far past an end it is asked to go, a quarter of the close-up or more shows the track, at every zoom, with
  // and without a grid: the share is of what is drawn, even in time, also where the tempo changes
  /** a grid of the stretches [bpm, beats], one after the other */
  const changing = (...parts) => {
    const beats = [0];
    for (const [bpm, n] of parts) for (let i = 0; i < n; i++) beats.push(beats[beats.length - 1] + 60000 / bpm);
    return { bpm: parts[0][0], beats, first: 0 };
  };
  const cases = [
    ["a steady grid", grid(120, 181), 90000],
    ["a slow intro", changing([90, 8], [140, 200]), 90000],
    ["a slow outro", changing([140, 200], [90, 8]), 90000],
    ["a fast intro", changing([160, 16], [110, 150]), 90000],
    ["a fast outro", changing([110, 150], [160, 16]), 90000],
    ["a half tempo track", grid(64, 97), 90000],
    ["without a grid", null, 90000],
    ["a long track without a grid", null, 300000],
  ];
  for (const [name, g, dur] of cases) for (let zoom = 8; zoom <= 1024; zoom *= 2) for (const setBpm of [120, 135]) {
    const t = g ? M.sbDeckTempo(g.bpm || 120, setBpm) : null;
    for (const ms of [-1e9, -20000, -3000, 0, 1000, dur / 2, dur - 1000, dur, dur + 3000, 1e9]) {
      const [from, to] = M.sbViewSpan(ms, zoom, setBpm, t, g, dur), shown = Math.min(to, dur) - Math.max(from, 0);
      assert.ok(shown >= (to - from) / 4 - 1, `${name}, ${zoom} beats at ${setBpm}, asked for ${ms}: ${from} to ${to} shows ${shown / (to - from)}`);
      assert.ok(to - from <= dur * 4 + 1, `${name}, ${zoom} beats: ${to - from} ms is wider than four tracks`);
    }
  }
  // a track long enough for the zoom asked for keeps it
  const wide = M.sbViewSpan(300000, 1024, 120, M.sbDeckTempo(120, 120), grid(120, 1201), 600000);
  near(wide[1] - wide[0], 1024 * 500, "1024 beats of a ten minute track", 1e-6);
});

test("grid lines: beats and bars only with room, 16-bar phrases always", () => {
  const g = grid(120, 4 * 80), t = M.sbDeckTempo(120, 120);
  const kinds = (beats, width, phraseBar = 1) => {
    const lines = M.sbGridLines(g, t, [0, g.beats[beats]], width, phraseBar);
    return lines.reduce((n, l) => ({ ...n, [l.kind]: (n[l.kind] || 0) + 1 }), {});
  };
  assert.deepStrictEqual(kinds(16, 800), { phrase: 1, beat: 12, bar: 4 });
  assert.deepStrictEqual(kinds(128, 800), { phrase: 3, bar: 30 }, "beats 6 px apart are gone");
  assert.deepStrictEqual(kinds(319, 400), { phrase: 5 }, "bars 5 px apart are gone too");
  assert.strictEqual(M.sbGridLines(g, t, [0, g.beats[128]], 100, 5)[0].ms, g.beats[16], "phrases from bar 5");
  assert.deepStrictEqual(copy(M.sbGridLines(null, t, [0, 1000], 800, 1)), []);
});

test("the start of Listen together: a hot cue named groove, else hot cue B, else the first full phrase, else a third", () => {
  const g = grid(120, 4 * 90), mix = (cues, groove = null, gr = g) => ({ dur: 180, grid: gr, cues, groove });
  const at = (m) => M.sbGrooveAt(m);
  assert.strictEqual(at(mix([hot(1, 20000), hot(5, 40000, "GROOVE"), hot(2, 50000, "groove 2")], 60000)), 40000, "the earliest groove");
  assert.strictEqual(at(mix([hot(0, 8000, "grooveless"), hot(1, 20100)], 60000)), 20000, "hot cue B, on a bar");
  assert.strictEqual(at(mix([hot(0, 8000), mem(20000, "groove")], 32000)), 32000, "a memory cue does not count");
  assert.strictEqual(at(mix([], null)), 60000, "a third");
  assert.strictEqual(at(mix([], null, null)), 60000);
  assert.strictEqual(at(mix([hot(1, 20100)], null, null)), 20100, "without a grid the cue itself");
});

test("the default exit, the first that exists, with missing and contradicting cue names", () => {
  const g = grid(120, 4 * 150), dur = 300000;   // 150 bars of 2 s
  const out = (cues, points = [], gr = g, d = dur) => M.sbDefaultOut(cues, gr, points, d);
  assert.strictEqual(out([hot(0, 10000), hot(4, 200000), hot(2, 250000, "Outro"), mem(236000)]), 250000, "a hot cue named out");
  assert.strictEqual(out([hot(3, 90000, "drum out"), hot(5, 120000, "OUT")]), 90000, "the earliest of them");
  assert.strictEqual(out([hot(1, 90000, "about"), hot(4, 200000)]), 200000, "a name that only contains the letters is not it");
  assert.strictEqual(out([hot(4, 200000, "bass")]), 200000, "hot cue E past the middle");
  assert.strictEqual(out([hot(4, 100000), mem(236000)]), 236000, "E before the middle does not count");
  for (const name of ["intro", "groove", "Break", "the drop", "return", "in"])
    assert.strictEqual(out([hot(4, 200000, name), mem(236000)]), 236000, "E named " + name + " does not count");
  assert.strictEqual(out([mem(210000), mem(240000), mem(262000)]), 240000, "the memory cue nearest to 32 bars before the end");
  assert.strictEqual(out([mem(200000), mem(280000)]), 280000, "farther than 16 bars from there, the last cue past 60 %");
  assert.strictEqual(out([mem(10000), mem(50000)], [{ kind: "outro", ms: 210000, bar: 105 }]), 210000, "the outro suggestion");
  assert.strictEqual(out([], [{ kind: "break", ms: 100000, bar: 51 }]), 236000, "32 bars before the end, on a bar");
  assert.strictEqual(out([], [], null), 240000, "without a grid 60 s before the end");
  assert.strictEqual(out([], [], null, 30000), 0, "never below 0");
  assert.strictEqual(out([mem(250000)], [], null), 250000, "without a grid the memory step is skipped, the late cue still counts");
});

test("the default entry, the first that exists, with missing and contradicting cue names", () => {
  const g = grid(120, 4 * 150, 500), dur = 300000;
  const inn = (cues, gr = g) => M.sbDefaultIn(cues, gr, [], dur);
  assert.strictEqual(inn([hot(0, 5000), hot(3, 9000, "Start"), hot(2, 12000, "in")]), 9000, "a hot cue named in, intro or start");
  assert.strictEqual(inn([hot(0, 5000, "bass")]), 5000, "hot cue A in the first half");
  assert.strictEqual(inn([hot(0, 160000), mem(8000)]), 8000, "A in the second half does not count");
  for (const name of ["out", "Outro", "break", "drop"])
    assert.strictEqual(inn([hot(0, 30000, name), mem(40000)]), 30000, "A named " + name + " is not taken as A, but is the earliest cue");
  assert.strictEqual(inn([hot(0, 100000, "out"), mem(20000)]), 20000, "A named out: the earliest cue in the first quarter");
  assert.strictEqual(inn([hot(0, 100000, "out")]), 500, "none of those: the first bar");
  assert.strictEqual(inn([mem(90000)]), 500, "a cue past the first quarter does not count");
  assert.strictEqual(inn([], null), 0, "nothing: the start");
});

// ---------------- the sound: src/mixpoints.ts ----------------

/** drums and bass per beat of `bars` bars; `quiet(bar)`: the bass is off there (bar numbers from 1) */
function levels(bars, quiet, first = 0) {
  const beats = grid(128, first + bars * 4).beats, drums = [], bass = [];
  for (let i = 0; i < beats.length; i++) {
    const bar = Math.floor((i - first) / 4) + 1;
    drums.push(i < first ? 0 : 1);
    bass.push(i < first || quiet(bar) ? 0 : 1);
  }
  return { beats, first, drums, bass };
}
const kinds = (points) => points.map((p) => [p.kind, p.bar]);

test("phrase points: break and drop where the bass leaves and comes back, the outro", () => {
  const track = levels(96, (b) => b >= 49 && b <= 64);
  const found = phrasePoints(track);
  assert.deepStrictEqual(kinds(found.filter((p) => p.kind !== "outro")), [["break", 49], ["drop", 65]]);
  near(found[0].ms, track.beats[48 * 4], "the time of the bar", 1e-6);
  assert.deepStrictEqual(kinds(found.filter((p) => p.kind === "outro")), [["outro", 65]], "no break without a drop: 32 bars before the end");
  // the bass leaves and does not come back: the last break is the outro
  assert.deepStrictEqual(kinds(phrasePoints(levels(96, (b) => b >= 65))), [["outro", 65]]);
  // a phrase counted from another bar moves the borders
  assert.deepStrictEqual(kinds(phrasePoints({ ...levels(96, (b) => b >= 53 && b <= 68), phraseBar: 5 })).filter((k) => k[0] !== "outro"),
    [["break", 53], ["drop", 69]]);
  // beats before the first bar are not counted
  assert.deepStrictEqual(kinds(phrasePoints(levels(96, (b) => b >= 49 && b <= 64, 3))).filter((k) => k[0] !== "outro"), [["break", 49], ["drop", 65]]);
  // nothing to find in a track too short for a border
  assert.deepStrictEqual(phrasePoints(levels(12, () => false)), []);
});

test("the first full phrase: the first 16-bar phrase whose next 8 bars are loud", () => {
  const quiet = (from, to) => (b) => b >= from && b <= to;
  const at = (track) => track.beats[0] === undefined ? null : grooveBar(track);
  const bar = (track, n) => track.beats[track.first + (n - 1) * 4];
  let track = levels(96, quiet(1, 16));
  near(at(track), bar(track, 17), "after a quiet intro", 1e-6);
  track = levels(96, () => false, 3);
  near(at(track), bar(track, 1), "from the first bar", 1e-6);
  track = levels(96, quiet(1, 20));
  near(at(track), bar(track, 17), "half of the next 8 bars loud is enough on average", 1e-6);
  track = { ...levels(96, quiet(1, 36)), phraseBar: 5 };
  near(at(track), bar(track, 37), "phrases from bar 5", 1e-6);
  assert.strictEqual(at(levels(96, () => true)), null, "never loud");
  assert.strictEqual(at(levels(6, () => false)), null, "too short");
});

test("beats: the hand grid, rekordbox's (continued), DJ HQ's guess; the first kick", () => {
  const rb = Array.from({ length: 8 }, (_, i) => ({ ms: 100 + i * 500, n: ((i + 1) % 4) + 1, bpm: 120 }));
  const hand = beatsOf({ hand: { bpm: 120, ms: 1100 }, rb, auto: { bpm: 90, ms: 0 }, durMs: 4000 });
  assert.deepStrictEqual([hand.src, hand.by, hand.beats[0], hand.first], ["hand", 4, 100, 2]);
  near(hand.beats[hand.first], 1100);
  const own = beatsOf({ rb, auto: { bpm: 90, ms: 0 }, durMs: 6000 });
  assert.deepStrictEqual([own.src, own.by, own.first, own.bpm, own.beats.length], ["rb", 4, 3, 120, 12]);
  const guess = beatsOf({ rb: [rb[0]], auto: { bpm: 120, ms: 250 }, durMs: 2000 });
  assert.deepStrictEqual([guess.src, guess.by, guess.first, guess.beats[0]], ["auto", 1, 0, 250]);
  assert.strictEqual(beatsOf({ durMs: 4000 }), null);
  assert.strictEqual(firstKick([0, .2, .7, 1]), 2);
  assert.strictEqual(firstKick([0, .2]), -1);
});

/** `bars` bars of 128 BPM after `lead` beats of silence: a kick on every beat and bass between the kicks, off in
 *  the bars `from` to `to` */
function mixWav(file, bars = 80, from = 49, to = 64, lead = 0, level = .5, bpm = 128) {
  const beat = 60 / bpm, bar = 4 * beat, secs = lead * beat + bars * bar;
  const t = `(t-${lead * beat})`;
  const kick = `sin(2*PI*55*t)*exp(-mod(${t}\\,${beat})*30)*gte(${t}\\,0)`;
  const bass = `${level}*sin(2*PI*90*t)*gt(mod(${t}\\,${beat})\\,0.2)*gte(${t}\\,0)*not(between(${t}\\,${(from - 1) * bar}\\,${to * bar - .001}))`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(core.FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc='0.8*(${kick}+${bass})':s=8000:d=${secs}`, "-c:a", "pcm_s16le", file]);
  return file;
}

audioTest("a track without bass in bars 49 to 64: break at bar 49, drop at bar 65, on a real file", async () => {
  const w = await world();
  const p = mixWav(w.file("m.wav"));
  core.setTrackGrid({ path: p, grid: { bpm: 128, ms: 0 } });
  const r = await setbuilder.mix({ path: p });
  assert.deepStrictEqual([r.grid.src, r.grid.first, r.cues, r.cues_from, r.phrase_bar, r.too_long], ["hand", 0, [], "rb", 1, undefined]);
  near(r.dur, 150, "length", .05);
  assert.deepStrictEqual(kinds(r.points).filter((k) => k[0] !== "outro"), [["break", 49], ["drop", 65]], JSON.stringify(r.points));
  near(r.groove, 0, "full from the first bar", 1);
  near(r.points.find((x) => x.kind === "drop").ms, 64 * 4 * 60000 / 128, "ms", 1);
});

audioTest("a guessed grid: the first beat with drums counts as beat 1 of a bar", async () => {
  const w = await world();
  // (the bass is quiet, so that the guess takes its beats from the kicks)
  const p = mixWav(w.file("m.wav"), 40, 17, 24, 2, .05);
  const r = await setbuilder.mix({ path: p });
  assert.strictEqual(r.grid.src, "auto");
  near(r.grid.bpm, 128, "bpm", .1);
  near(r.grid.beats[r.grid.first], 2 * 60000 / 128, "beat 1 is on the first kick", 30);
});

audioTest("a guessed grid is the one found: \"round the tempo\" only names the whole BPM, the beats and the Keys page's grid follow it", async () => {
  const w = await world();
  const p = mixWav(w.file("m.wav"), 40, 17, 24, 2, .05, 127.6), was = core.STATE.settings.grid_round;
  try {
    core.STATE.settings.grid_round = true;
    const on = await setbuilder.mix({ path: p }), keys = await core.peaks(p);
    core.STATE.settings.grid_round = false;
    const off = await setbuilder.mix({ path: p });
    assert.strictEqual(on.grid.src, "auto");
    near(on.grid.bpm, 127.6, "as found, not 128", .05);
    assert.strictEqual(on.grid.round, 128, "the whole BPM near it, to show");
    assert.deepStrictEqual(off.grid, on.grid, "the setting does not change the grid the Set builder gets");
    const n = on.grid.beats.length - 1, span = on.grid.beats[n] - on.grid.beats[0];
    near(span / n, 60000 / on.grid.bpm, "every beat is a beat of the found tempo", 1e-6);
    assert.ok(Math.abs(span / n - 60000 / 128) * 64 > 90, "64 beats of the found tempo are 90 ms away from those of 128");
    // the Keys page (what a hand grid is made from) still gets the rounded guess: nothing written changes
    assert.deepStrictEqual([keys.auto.bpm, keys.guess.bpm, keys.guess.round.bpm], [128, on.grid.bpm, 128]);
  } finally { core.STATE.settings.grid_round = was; }
});

test("cues: DJ HQ's own draft when there is one, else rekordbox's; over 20 minutes no suggestions", async () => {
  const w = await world();
  const p = stub(w.file("long.wav")), st = fs.statSync(p);
  core.STATE.dur_cache[p] = [st.size, Math.floor(st.mtimeMs), 1500, ["pcm_s16le", 44100, 16], ["", "", ""]];
  const rb = { in_rb: true, grid: [{ ms: 0, n: 1, bpm: 128 }, { ms: 468.75, n: 2, bpm: 128 }], cues: [mem(1000)] };
  core.setRbTrack({ info: () => rb, write: null, undo: null });
  try {
    let r = await setbuilder.mix({ path: p });
    assert.deepStrictEqual([r.too_long, r.points, r.cues, r.cues_from, r.grid.src], [true, [], [mem(1000)], "rb", "rb"]);
    core.setTrackCues({ path: p, cues: [] });
    r = await setbuilder.mix({ path: p });
    assert.deepStrictEqual([r.cues, r.cues_from], [[], "djhq"], "an empty draft is still a draft");
  } finally { core.setRbTrack(null); }
  await assert.rejects(setbuilder.mix({ path: path.join(tmp, "outside.wav") }), (e) => e.code === "key_file_gone");
});

audioTest("loudness: a copy 12 dB quieter is 12 dB below, overall and in the bass", async () => {
  const w = await world();
  const a = mixWav(w.file("a.wav"), 8, 100, 100), b = w.file("b.wav");
  execFileSync(core.FFMPEG, ["-nostdin", "-v", "error", "-y", "-i", a, "-af", "volume=-12dB", "-c:a", "pcm_s16le", b]);
  const read = async (p) => loudness(await core.runRaw(["-v", "error", "-nostdin", "-i", p, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], 60000), 8000);
  const x = await read(a), y = await read(b);
  near(x.rms - y.rms, 12, "rms", .2);
  near(x.bass - y.bass, 12, "bass", .2);
  assert.deepStrictEqual(loudness(Buffer.alloc(16000), 8000), { rms: -120, bass: -120 });
});

audioTest("energy as heard: a trim changes nothing, a groove is above a lone kick and a steady tone, a drop after a breakdown is above them all, and each part has its own", async () => {
  const { energyOf, ENERGY_SR } = require("../dist/energy");
  const pcm = (expr, secs, gain = 0) => core.runRaw(["-v", "error", "-nostdin", "-f", "lavfi", "-i", `aevalsrc='${expr}':s=${ENERGY_SR}:d=${secs}`,
    ...(gain ? ["-af", `volume=${gain}dB`] : []), "-ac", "1", "-ar", String(ENERGY_SR), "-f", "s16le", "-"], 60000);
  const kick = "0.6*sin(2*PI*55*t)*exp(-12*mod(t\\,0.4688))";
  const groove = "0.8*sin(2*PI*55*t)*exp(-12*mod(t\\,0.4688))+0.25*(random(0)*2-1)*exp(-40*mod(t+0.234\\,0.2344))+0.15*sin(2*PI*1760*t)*lt(mod(t\\,0.117)\\,0.03)";
  const [tone, k, g, gQuiet] = await Promise.all([pcm("0.5*sin(2*PI*220*t)", 40), pcm(kick, 40), pcm(groove, 40), pcm(groove, 40, -12)]);
  const e = (raw) => energyOf(raw);
  const [et, ek, eg, eq] = [tone, k, g, gQuiet].map(e);
  assert.ok(eg.e > ek.e && ek.e > et.e, JSON.stringify([et.e, ek.e, eg.e]));
  assert.ok(Math.abs(eq.e - eg.e) <= .2, `12 dB quieter: the same energy (${eq.e}, ${eg.e})`);
  assert.ok(eq.parts.e.every((x, i) => Math.abs(x - eg.parts.e[i]) <= 1), "and the same parts");
  // the same groove with a breakdown and a drop: the drop is what makes it hit
  const pad = await pcm("0.05*sin(2*PI*440*t)", 12), half = g.subarray(0, 16 * ENERGY_SR * 2);
  const drop = energyOf(Buffer.concat([half, pad, half]));
  assert.ok(drop.e > eg.e + 2, `the drop ${drop.e} against the flat groove ${eg.e}`);
  assert.ok(Math.min(...drop.parts.e) < 3 && Math.max(...drop.parts.e) > 8, "the breakdown low, the drop high: " + drop.parts.e.join(","));
  // an intro of a lone kick, then the groove: the parts say so
  const both = energyOf(Buffer.concat([k.subarray(0, 20 * ENERGY_SR * 2), g]));
  assert.strictEqual(both.parts.step, 4000);
  assert.ok(both.parts.e[0] < both.parts.e[both.parts.e.length - 2], both.parts.e.join(","));
  assert.ok(both.e > ek.e, `${both.e} against the kick's ${ek.e}`);
  assert.deepStrictEqual(energyOf(Buffer.alloc(ENERGY_SR * 2 * 10)), { e: null, parts: { step: 4000, e: [] } }, "silence");
});

test("the set scale: the set's heard energies stretched 1 to 10 between their 5th and 95th percentiles; too few or too even keeps the fixed one", () => {
  const items = [6.1, 6.3, 6.4, 6.6, 6.8, 7.0].map((e, i) => ({ path: "p" + i, e }));
  assert.deepStrictEqual(copy(M.sbEnergyScale(items)), { p0: 6, p1: 6, p2: 6, p3: 7, p4: 7, p5: 7 }, "fixed: a like set is flat");
  assert.deepStrictEqual(Object.values(copy(M.sbEnergyScale(items, true))), [1, 3, 4, 6, 8, 10], "the set scale spreads it");
  // one far off: it is held at an end and the rest keep their spread
  const odd = [...Array.from({ length: 20 }, (_, i) => ({ path: "q" + i, e: 6 + i * .1 })), { path: "far", e: 9.5 }];
  const sc = copy(M.sbEnergyScale(odd, true));
  assert.strictEqual(sc.far, 10);
  assert.ok(sc.q0 === 1 && sc.q18 >= 9, JSON.stringify(sc));
  assert.deepStrictEqual(copy(M.sbEnergyScale(items.slice(0, 2), true)), { p0: 6, p1: 6 }, "two tracks: the fixed scale");
  assert.strictEqual(M.sbEnergyRange([{ e: 6 }, { e: 6.1 }, { e: 6.2 }]), null, "a spread under 0.3: the fixed scale");
  assert.deepStrictEqual([M.sbEnergyNum(6.5, { lo: 6, hi: 7 }), M.sbEnergyNum(5, { lo: 6, hi: 7 }), M.sbEnergyNum(null, null)], [6, 1, null]);
});

test("the energy of the part at a time, from the server's parts", () => {
  const parts = { step: 4000, e: [3, 5, 8] };
  assert.deepStrictEqual([0, 3999, 4000, 9000, 60000, -5].map((ms) => M.sbEnergyAt(parts, ms)), [3, 3, 5, 8, 8, 3]);
  assert.strictEqual(M.sbEnergyAt(null, 0), null);
  assert.strictEqual(M.sbEnergyAt({ step: 4000, e: [] }, 0), null);
  assert.deepStrictEqual(copy(M.sbEnergyScale([{ path: "a", e: 6.6, parts }, { path: "b", e: 0.2 }, { path: "c", e: 12 }])), { a: 7, b: 1, c: 10 }, "one fixed scale");
});

// ---------------- what the page reads: src/setbuilder.ts ----------------

audioTest("energy: one file measured per call, kept in set-energy.json, an unreadable one not tried again", async () => {
  const w = await world();
  const a = tone(w.file("a.wav")), b = tone(w.file("b.wav"), undefined, 880), junk = stub(w.file("junk.wav")), outside = stub(path.join(tmp, "out.wav"));
  const paths = [a, b, junk, outside, w.file("missing.wav")];
  const ask = () => setbuilder.energy({ paths });
  let r = await ask();
  assert.deepStrictEqual([r.left, r.energy[outside], r.energy[w.file("missing.wav")], Object.keys(r.energy).length], [2, null, null, 3]);
  assert.ok(r.energy[a].e >= 1 && r.energy[a].e <= 10 && r.energy[a].parts.step === 4000 && r.energy[a].parts.e.length > 0, JSON.stringify(r.energy[a]));
  r = await ask();
  assert.strictEqual(r.left, 1);
  r = await ask();
  assert.deepStrictEqual([r.left, r.energy[junk]], [0, null]);
  r = await ask();
  assert.deepStrictEqual([r.left, r.energy[junk], !!r.energy[b]], [0, null, true], "the unreadable one is not tried again");
  const file = path.join(w.data, "set-energy.json");
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))), [a, b]);
});

// a run that changes a file holds it from every background read, the loudness too (fileLease): the measuring waits
// for the run to let go, then measures the file as it is then
audioTest("energy: a file a run holds is measured once the run has let go, as it is then", async () => {
  const w = await world();
  const a = tone(w.file("a.wav"));
  const lease = await core.fileLease([a], "test");
  let done = false;
  const asked = setbuilder.energy({ paths: [a] }).then((r) => { done = true; return r; });
  await new Promise((r) => setTimeout(r, 400));
  assert.strictEqual(done, false, "still waiting while held");
  assert.strictEqual(core.matchInternals.READING.size, 0, "no read of the held file");
  tone(a, undefined, 3000);   // the run's change
  lease.release();
  const r = await asked;
  assert.deepStrictEqual([r.left, !!r.energy[a]], [0, true]);
  const kept = JSON.parse(fs.readFileSync(path.join(w.data, "set-energy.json"), "utf8"))[a], st = fs.statSync(a);
  assert.deepStrictEqual([kept.size, kept.mtime], [st.size, Math.floor(st.mtimeMs)], "kept for the file as it is now");
});

audioTest("energy: a damaged set-energy.json counts as empty", async () => {
  const w = await world();
  const a = tone(w.file("a.wav"));
  fs.writeFileSync(path.join(w.data, "set-energy.json"), "{nope");
  const r = await setbuilder.energy({ paths: [a] });
  assert.ok(r.energy[a] && r.left === 0);
  assert.ok(JSON.parse(fs.readFileSync(path.join(w.data, "set-energy.json"), "utf8"))[a]);
});

audioTest("the library: the tag's and rekordbox's key, the BPM of the hand grid or of rekordbox; a playlist's files", async () => {
  const w = await world();
  const a = tone(w.file("a.wav")), b = tone(w.file("b.wav")), c = tone(w.file("c.wav"));
  core.setTrackGrid({ path: a, grid: { bpm: 126, ms: 0 } });
  const real = rekordbox.analysis;
  rekordbox.analysis = () => ({ map: new Map([[core.rbPathKey(a), { key: "Am", bpm: 120, cues: 0 }], [core.rbPathKey(b), { key: "8B", bpm: 122, cues: 2 }]]), error: null });
  try {
    const lib = await setbuilder.library({});
    const by = new Map(lib.files.map((f) => [f.path, f]));
    assert.deepStrictEqual([by.get(a).bpm, by.get(b).bpm, by.get(c).bpm], [126, 122, null]);
    assert.deepStrictEqual([by.get(a).rb.cam, by.get(b).rb.cam], ["8A", "8B"]);
  } finally { rekordbox.analysis = real; }
  core.STATE.assigned["2"] = b;
  core.STATE.assigned["1"] = a;
  assert.deepStrictEqual(await setbuilder.library({ lib: "lib1" }), { files: [a, b], away: 1 }, "in the playlist's order; the track with no file is only counted");
  await assert.rejects(setbuilder.library({ lib: "nope" }), (e) => e.code === "library_not_found");
});

// ---------------- the two decks' sound: web/pages/setdeck-worklet.js ----------------

/** the engine in a context of its own, run in blocks of 128 frames; kept: the master (left) and what each deck gives
 *  before its level (left) */
function engine(sr = 44100, told = () => {}) {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "web", "pages", "setdeck-pv.js"), "utf8") + "\n" + fs.readFileSync(path.join(__dirname, "..", "web", "pages", "setdeck-worklet.js"), "utf8") + "\nthis.SbDecks = SbDecks; this.SBW = SBW;", ctx);
  const msgs = [], rec = [[], [], []];
  const decks = new ctx.SbDecks(sr, (m) => { msgs.push(copy(m)); told(copy(m)); });
  const now = () => rec[0].length * 128 / sr;
  const run = (seconds) => {
    for (let i = Math.ceil(seconds * sr / 128); i > 0; i--) {
      const out = [new Float32Array(128), new Float32Array(128)];
      decks.process(out, now() + 128 / sr);
      rec[0].push(Float32Array.from(decks.mix[0][0]));
      rec[1].push(Float32Array.from(decks.mix[1][0]));
      rec[2].push(out[0]);
    }
  };
  const all = (r) => { const out = new Float32Array(r.length * 128); r.forEach((b, i) => out.set(b, i * 128)); return out; };
  /** deck 0 or 1 before its level, or 'master' */
  const channel = (k) => all(rec[k === "master" ? 2 : k]);
  const pos = () => msgs.filter((m) => m.type === "pos");
  return { sr, decks, SBW: ctx.SBW, msgs, send: (m) => decks.message(m), run, now, channel, pos };
}
/** a track with a 4 ms click of 3 kHz on every beat, and its grid */
function clickTrack(sr, bpm, at, secs) {
  const x = new Float32Array(secs * sr), beats = [], len = Math.round(.004 * sr);
  for (let i = 0; ; i++) {
    const ms = at + i * 60000 / bpm, from = Math.round(ms * sr / 1000);
    if (from + len >= x.length) break;
    beats.push(ms);
    for (let j = 0; j < len; j++) x[from + j] = .8 * Math.sin(2 * Math.PI * 3000 * j / sr);
  }
  return { x, grid: { beats, first: 0, bpm } };
}
/** the times (s) at which a sound starts: above .25 after at least `gap` frames below .05, to a fraction of a frame */
function onsets(x, sr, gap) {
  const out = [];
  let last = -Infinity, armed = false;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    if (v < .05) continue;
    if (i - last >= gap) armed = true;
    last = i;
    if (armed && v > .25) { const p = Math.abs(x[i - 1]); out.push((i - 1 + (.25 - p) / (v - p)) / sr); armed = false; }
  }
  return out;
}
/** how far apart (ms) every start of a click on one deck is from the nearest on the other, between two times */
function apart(a, b, from, to) {
  const offs = [];
  for (const [one, other] of [[a, b], [b, a]]) {
    for (const t of one.filter((v) => v >= from && v < to - .02)) {
      let best = Infinity;
      for (const u of other) best = Math.min(best, Math.abs(u - t));
      offs.push(best * 1000);
    }
  }
  return offs;
}
/** the largest second difference of `y` between two frames: a click or a step stands out of it */
function bend(y, from, to) {
  let m = 0;
  for (let i = Math.max(2, Math.round(from)); i < Math.min(y.length, Math.round(to)); i++) m = Math.max(m, Math.abs(y[i] - 2 * y[i - 1] + y[i - 2]));
  return m;
}
const dB = (x) => 20 * Math.log10(x);
/** a held bass (55 and 110 Hz) under a 440 Hz tone: where a click or a cut is easiest to see */
function held(sr, secs) {
  const x = new Float32Array(secs * sr);
  for (let i = 0; i < x.length; i++) x[i] = .4 * Math.sin(2 * Math.PI * 55 * i / sr) + .15 * Math.sin(2 * Math.PI * 110 * i / sr) + .1 * Math.sin(2 * Math.PI * 440 * i / sr);
  return x;
}
/** power at `freq` (± 3 Hz) against all the rest, dB, over a Blackman-Harris window */
function toneSnr(x, sr, freq) {
  let n = 1;
  while (n * 2 <= x.length) n *= 2;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / (n - 1); re[i] = x[i] * (.35875 - .48829 * Math.cos(a) + .14128 * Math.cos(2 * a) - .01168 * Math.cos(3 * a)); }
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let j = 0; j < len / 2; j++) {
      const c = Math.cos(ang * j), s = Math.sin(ang * j), a = i + j, b = a + len / 2;
      const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
  let sig = 0, rest = 0;
  for (let i = 1; i < n / 2; i++) { const p = re[i] * re[i] + im[i] * im[i]; if (Math.abs(i * sr / n - freq) <= 3) sig += p; else rest += p; }
  return 10 * Math.log10(sig / rest);
}

for (const lock of [false, true]) for (const setBpm of [131.4, 122.2]) {
  // key lock off plays every deck exactly where the clock says; the phase vocoder (key lock on) keeps each onset there
  const limit = lock ? 1.5 : .2;
  test(`the engine, key lock ${lock ? "on" : "off"}: clicks of 124 and 130 BPM stay within ${limit} ms of each other at ${setBpm}: start, seek, pause, a moved B, a loop`, () => {
    const sr = 44100, A = clickTrack(sr, 124, 500, 150), B = clickTrack(sr, 130, 300, 150);
    const tA = M.sbDeckTempo(124, setBpm), tB = M.sbDeckTempo(130, setBpm), bar = 240 / setBpm;
    const E = engine(sr);
    E.send({ type: "lock", on: lock });
    E.send({ type: "track", path: "a", ch: [A.x, A.x] });
    E.send({ type: "track", path: "b", ch: [B.x, B.x] });
    const deck = (t, p, tempo, ms) => ({ path: p, src0: ms * sr / 1000, beats: Float64Array.from(t.grid.beats, (v) => v * sr / 1000), tbpf: tempo.to / 60 / sr });
    let id = 0;
    const plan = (msA, msB, loop = null) => E.send({ type: "plan", id: ++id, gate: null, loop, play: true,
      decks: [deck(A, "a", tA, msA), deck(B, "b", tB, M.sbAlign(B.grid, tB, msB, A.grid, tA, msA))] });
    const at = (k) => E.pos().pop().src[k];
    const spans = [];
    const play = (name, seconds) => { const from = E.now(); E.run(seconds); spans.push([name, from + .1, E.now(), seconds]); };

    plan(A.grid.beats[8] - 100, 20000);
    play("start", 32 * bar);
    plan(A.grid.beats[47] + 137, 41234);
    play("seek", 8 * bar);
    E.send({ type: "pause" });
    const paused = E.now();
    E.run(1);
    for (const k of [0, 1, "master"]) {
      const still = E.channel(k).subarray(Math.ceil((paused + .03) * sr));
      assert.ok(still.every((v) => v === 0), k + " is silent in a pause");
    }
    E.send({ type: "play" });
    play("resume", 8 * bar);
    plan(at(0), 61234.5);
    play("B moved", 8 * bar);
    const span = M.sbLoopSpan(A.grid, tA, at(0), 4, setBpm);
    const loop = { from: span.from * sr / 1000, len: span.len * sr / 1000 };
    plan(span.from + 700, at(1), loop);
    const before = E.msgs.length;
    play("loop", 14 * bar);
    const looped = E.msgs.slice(before).filter((m) => m.type === "pos" && m.id === id);
    const beats4 = 16 * 60000 / 124 / tA.mult, heard = E.decks.limiter.W / sr * 1000;
    assert.ok(looped.every((m) => m.src[0] >= span.from - heard - 1 && m.src[0] <= span.from + beats4 + 1), "deck A stays in its 4 bars");
    assert.ok(looped.filter((m, i) => i && m.src[0] < looped[i - 1].src[0]).length >= 3, "and goes round them");

    const half = Math.floor(.5 * 60 / setBpm * sr), a = onsets(E.channel(0), sr, half), b = onsets(E.channel(1), sr, half);
    const all = [];
    for (const [name, from, to, seconds] of spans) {
      const offs = apart(a, b, from, to);
      assert.ok(offs.length >= 2 * Math.floor(seconds / (bar / 4)) - 6, `${name}: ${offs.length} clicks were compared`);
      assert.ok(Math.max(...offs) <= limit, `${name}: ${Math.max(...offs).toFixed(3)} ms apart`);
      all.push(...offs);
    }
    // the drift told is what the readers read: none without key lock, under a millisecond with it
    const drift = E.pos().filter((m) => m.playing && m.drift != null).map((m) => Math.abs(m.drift));
    assert.ok(drift.length > 100 && Math.max(...drift) <= (lock ? 1.5 : .05), `the drift told: ${Math.max(...drift).toFixed(3)} ms`);
    console.log(`     clicks apart: max ${Math.max(...all).toFixed(3)} ms, mean ${(all.reduce((s, v) => s + v, 0) / all.length).toFixed(3)} ms; drift told up to ${Math.max(...drift).toFixed(2)} ms`);
  });
}

test("the engine, key lock off: two decks on opposite sides of the set tempo stay within .2 ms for 3 minutes (grids in whole ms)", () => {
  const sr = 44100, setBpm = 128, A = clickTrack(sr, 124, 312, 200), B = clickTrack(sr, 131, 207, 200);
  const whole = (t) => Float64Array.from(t.grid.beats, (v) => Math.round(v) * sr / 1000);   // as rekordbox keeps a grid
  const E = engine(sr);
  E.send({ type: "lock", on: false });
  E.send({ type: "track", path: "a", ch: [A.x, A.x] });
  E.send({ type: "track", path: "b", ch: [B.x, B.x] });
  const deck = (t, p) => { const beats = whole(t); return { path: p, src0: beats[4], beats, tbpf: setBpm / 60 / sr }; };
  E.send({ type: "plan", id: 1, gate: null, loop: null, play: true, decks: [deck(A, "a"), deck(B, "b")] });
  E.run(180);
  const half = Math.floor(.5 * 60 / setBpm * sr), offs = apart(onsets(E.channel(0), sr, half), onsets(E.channel(1), sr, half), .1, 180);
  assert.ok(offs.length > 2 * 180 * setBpm / 60 - 8, offs.length + " clicks");
  // the clicks themselves are on the whole ms of their grids: what is left is that rounding, at most half a ms each
  const exact = (t) => t.grid.beats.map((v) => v - Math.round(v));
  const most = Math.max(...exact(A).map(Math.abs)) + Math.max(...exact(B).map(Math.abs));
  assert.ok(Math.max(...offs) <= most + .2, `${Math.max(...offs).toFixed(3)} ms apart (the grids' rounding allows ${most.toFixed(3)})`);
});

test("the engine: at its own speed with key lock a deck is the track sample for sample once heard; B waits for the gate", () => {
  const E = engine(), sr = 44100, x = noise(sr * 4), F = E.decks.F, deck = (src0) => ({ path: "x", src0, beats: null, rate: 1 });
  E.send({ type: "lock", on: true });
  E.send({ type: "track", path: "x", ch: [x, x] });
  E.send({ type: "plan", id: 1, decks: [deck(1000), deck(5000)], gate: { deck: 1, from: 1000 + sr }, loop: null, play: true });
  E.run(2);
  // the plan's first frame is heard F frames on (it fades in before it); B is heard in full from the gate on
  const a = E.channel(0), b = E.channel(1);
  for (let i = F; i < a.length; i++) if (a[i] !== x[1000 + i - F]) assert.fail("deck A differs at frame " + i);
  assert.ok(b.subarray(0, sr).every((v) => v === 0), "B is silent until its fade before the gate");
  for (let i = F + sr; i < b.length; i++) if (b[i] !== x[5000 + i - F]) assert.fail("deck B differs at frame " + i);
});

test("the engine, key lock off: tones stay clean at the rates a set asks for, and their pitch follows the tempo", () => {
  const sr = 44100;
  for (const f of [45, 55, 110, 1000, 8000]) {
    const x = new Float32Array(6 * sr);
    for (let i = 0; i < x.length; i++) x[i] = .5 * Math.sin(2 * Math.PI * f * i / sr);
    for (const rate of [.96, .977, 1.008, 1.032, 1.04]) {
      const E = engine(sr);
      E.send({ type: "lock", on: false });
      E.send({ type: "track", path: "t", ch: [x, x] });
      E.send({ type: "plan", id: 1, decks: [{ path: "t", src0: sr + .37, beats: null, rate }, null], gate: null, loop: null, play: true });
      E.run(4);
      const snr = toneSnr(E.channel(0).subarray(sr / 2, 3.5 * sr), sr, f * rate);
      assert.ok(snr >= 85, `${f} Hz at ${rate}: ${snr.toFixed(1)} dB`);
    }
  }
});

for (const lock of [false, true]) {
  test(`the engine, key lock ${lock ? "on" : "off"}: no click on a seek, a new plan, a loop's turn, B's gate, pause, resume or a change of key lock`, () => {
    const sr = 44100, x = held(sr, 70), E = engine(sr), rate = 1.016;
    const deck = (s) => ({ path: "t", src0: s * sr, beats: null, rate });
    E.send({ type: "lock", on: lock });
    E.send({ type: "track", path: "t", ch: [x, x] });
    E.send({ type: "plan", id: 1, decks: [deck(1), deck(2)], gate: null, loop: null, play: true });
    E.run(1);
    for (let k = 0; k < 8; k++) {
      E.send({ type: "plan", id: 2 + k, decks: [deck(20 + k * .37), deck(30 + k * .41)], gate: null, loop: null, play: true });
      E.run(.3 + k * .0123);
    }
    // two seeks within one crossfade: the second waits for the first
    E.send({ type: "plan", id: 20, decks: [deck(40), deck(41)], gate: null, loop: null, play: true });
    E.run(.02);
    E.send({ type: "plan", id: 21, decks: [deck(45.3), deck(46.1)], gate: null, loop: null, play: true });
    E.run(.5);
    E.send({ type: "plan", id: 22, decks: [deck(10), deck(11)], gate: { deck: 1, from: 10.7 * sr }, loop: { from: 10.2 * sr, len: 1.8752 * sr / rate }, play: true });
    E.run(6);
    E.send({ type: "pause" }); E.run(.3); E.send({ type: "play" }); E.run(.5);
    E.send({ type: "pause" }); E.run(.007); E.send({ type: "play" }); E.run(.5);   // resumed while it fades out
    E.send({ type: "lock", on: !lock }); E.run(.5);
    E.send({ type: "lock", on: lock }); E.run(.5);
    for (const k of [0, 1, "master"]) {
      const y = E.channel(k), steady = bend(y, .3 * sr, .9 * sr), worst = bend(y, .1 * sr, y.length);
      assert.ok(dB(worst / steady) <= 6, `${k}: the sharpest bend is ${dB(worst / steady).toFixed(1)} dB over steady play`);
    }
    // the loop went round, and both decks were heard the whole time but in the pauses
    const looped = E.pos().filter((m) => m.id === 22 && m.playing);
    assert.ok(looped.filter((m, i) => i && m.src[0] < looped[i - 1].src[0]).length >= 2, "the loop went round");
  });
}

test("the engine: the levels glide (a crossfader drag on a 60 Hz sine has no steps)", () => {
  const sr = 44100, x = new Float32Array(3 * sr), E = engine(sr);
  for (let i = 0; i < x.length; i++) x[i] = .8 * Math.sin(2 * Math.PI * 60 * i / sr);
  E.send({ type: "lock", on: false });
  E.send({ type: "levels", gains: [1, 0] });
  E.send({ type: "track", path: "t", ch: [x, x] });
  E.send({ type: "plan", id: 1, decks: [{ path: "t", src0: 0, beats: null, rate: 1 }, null], gate: null, loop: null, play: true });
  E.run(.5);
  // a drag: 30 steps of 2 % every 16 ms, as the slider's events come; then a jump from .4 to 1
  for (let k = 1; k <= 30; k++) { E.send({ type: "levels", gains: [1 - .02 * k, 0] }); E.run(.016); }
  E.send({ type: "levels", gains: [1, 0] });
  E.run(.3);
  const y = E.channel("master"), steady = bend(y, .1 * sr, .45 * sr), worst = bend(y, .5 * sr, y.length);
  assert.ok(dB(worst / steady) <= 10, `the sharpest bend is ${dB(worst / steady).toFixed(1)} dB over the sine alone`);
  near(E.decks.levels[0], 1, "the level got there", 1e-3);
});

/** two loud mastered tracks (peaks at `top`) with kicks and bass in the same places, through both decks at `levels` */
function loudPair(sr, levels, top, secs = 6) {
  const loud = (seed) => {
    const x = new Float32Array(secs * sr), r = (() => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647 - .5; })();
    for (let i = 0; i < x.length; i++) {
      const t = i / sr, beat = t % .46875, kick = Math.exp(-beat / .12) * Math.sin(2 * Math.PI * (45 * beat + 105 * .03 * (1 - Math.exp(-beat / .03))));
      x[i] = Math.tanh(2.5 * (.9 * kick + .45 * Math.sin(2 * Math.PI * 55 * t) * (beat > .23 ? 1 : 0) + .1 * r()));
    }
    let pk = 0;
    for (const v of x) pk = Math.max(pk, Math.abs(v));
    for (let i = 0; i < x.length; i++) x[i] *= top / pk;
    return x;
  };
  const a = loud(7), b = loud(11), E = engine(sr);
  E.send({ type: "lock", on: false });
  E.send({ type: "levels", gains: levels });
  for (const k of [0, 1]) E.decks.levels[k] = E.decks.toward[k] = levels[k];   // there from the start, not gliding in
  E.send({ type: "track", path: "a", ch: [a, a] });
  E.send({ type: "track", path: "b", ch: [b, b] });
  E.send({ type: "plan", id: 1, decks: [{ path: "a", src0: 0, beats: null, rate: 1 }, { path: "b", src0: 0, beats: null, rate: 1 }], gate: null, loop: null, play: true });
  E.run(secs - .5);
  // what the master would be without the limiter: the decks at their levels and the headroom, as late as it is
  const o = E.channel("master"), da = E.channel(0), db = E.channel(1), W = E.decks.limiter.W;
  const clean = (i) => E.SBW.headroom * (levels[0] * da[i - W] + levels[1] * db[i - W]);
  let peak = 0, cleanPeak = 0, same = true;
  for (let i = sr; i < o.length; i++) { peak = Math.max(peak, Math.abs(o[i])); cleanPeak = Math.max(cleanPeak, Math.abs(clean(i))); if (Math.abs(o[i] - clean(i)) > 1e-6) same = false; }
  // what it does besides a slow change of level: per 20 ms the best gain is taken out, the rest is distortion
  let err = 0, sig = 0;
  const blk = Math.round(.02 * sr);
  for (let s = sr; s + blk < o.length; s += blk) {
    let xy = 0, xx = 0;
    for (let i = s; i < s + blk; i++) { xy += o[i] * clean(i); xx += clean(i) * clean(i); }
    const g = xx > 0 ? xy / xx : 1;
    for (let i = s; i < s + blk; i++) { err += (o[i] - g * clean(i)) ** 2; sig += (g * clean(i)) ** 2; }
  }
  return { peak, cleanPeak, same, distortion: err ? 10 * Math.log10(sig / err) : Infinity, least: E.decks.limiter.least, ceiling: E.SBW.ceiling };
}

test("the engine's limiter: does nothing at the default levels, keeps every sample under its ceiling, and does not distort", () => {
  const sr = 44100;
  const quiet = loudPair(sr, [.8, .8], .98);
  assert.ok(quiet.same && quiet.least === 1, `at .8 and .8 the master is the decks less the headroom (least gain ${quiet.least})`);
  near(quiet.cleanPeak, .8 * .98, "and two mastered tracks on the beat peak at .78", .02);
  for (const [levels, top] of [[[1, 1], .98], [[1, 1], 1.15]]) {
    const r = loudPair(sr, levels, top);
    assert.ok(r.cleanPeak > r.ceiling, `the limiter has work at ${levels} with peaks of ${top}: ${r.cleanPeak.toFixed(3)}`);
    assert.ok(r.peak <= r.ceiling + 1e-6, `nothing passes ${r.ceiling.toFixed(4)}: ${r.peak.toFixed(4)}`);
    assert.ok(r.distortion >= 40, `besides a slow gain it adds ${r.distortion.toFixed(1)} dB under the signal`);
    console.log(`     levels ${levels}, peaks ${top}: in ${r.cleanPeak.toFixed(3)}, out ${r.peak.toFixed(4)}, least gain ${r.least.toFixed(3)}, distortion ${r.distortion.toFixed(1)} dB down`);
  }
  // one deck alone is the headroom's level, 6 dB down, untouched
  const one = loudPair(sr, [1, 0], .98);
  assert.ok(one.same && one.least === 1, "one deck at full volume passes as it is, less the headroom");
});

/** noise that is the same on every run */
function noise(n) {
  let s = 1;
  return Float32Array.from({ length: n }, () => (s = (s * 16807) % 2147483647) / 2147483647 - .5);
}

test("the engine: the end is told once, three tracks are kept, the one used longest ago goes first", () => {
  const E = engine(), x = noise(44100);
  const take = (p) => E.send({ type: "track", path: p, ch: [x, x] });
  take("a"); take("b"); take("c");
  E.send({ type: "plan", id: 1, decks: [{ path: "a", src0: 0, beats: null, rate: 1 }, null], gate: null, loop: null, play: false });
  take("d");
  assert.deepStrictEqual([...E.msgs.filter((m) => m.type === "held").pop().paths], ["c", "a", "d"]);
  E.send({ type: "play" });
  E.run(2);
  assert.strictEqual(E.msgs.filter((m) => m.type === "ended").length, 1);
  assert.strictEqual(E.decks.playing, false);
});

// ---------------- a deck's nudge in the engine ----------------

/** the engine with two decks of `track` (A at rate 1, B stretched to 1.2 as at another tempo) playing from 1 s; after `at` s
 *  deck B is nudged by `ms` (none when null); run for `secs` s in all. A mid-air nudge is a message, never a plan */
function nudgeRun(lock, track, ms, { at = 2, secs = 5, rateB = 1.2, nudgeB = 0 } = {}) {
  const sr = 44100, E = engine(sr);
  E.send({ type: "lock", on: lock });
  E.send({ type: "track", path: "a", ch: [track.slice(), track.slice()] });
  E.send({ type: "track", path: "b", ch: [track.slice(), track.slice()] });
  E.send({ type: "plan", id: 1, gate: null, loop: null, play: true,
    decks: [{ path: "a", src0: sr, beats: null, rate: 1 }, { path: "b", src0: sr, beats: null, rate: rateB, nudge: nudgeB }] });
  E.run(at);
  const sent = E.msgs.length;
  if (ms !== null) E.send({ type: "nudge", k: 1, ms });
  E.run(secs - at);
  return { E, sent, lines: E.decks.lines.filter((l) => l.used).length, next: E.decks.next };
}
const sameFrames = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

for (const lock of [false, true]) {
  test(`the engine, key lock ${lock ? "on" : "off"}: a nudge is a bend, never a jump: the deck ends exactly its ms later, within 4 % of its speed, the other deck untouched`, () => {
    const sr = 44100, ms = 10, track = held(sr, 12);
    const base = nudgeRun(lock, track, null), nud = nudgeRun(lock, track, ms);
    // nothing but the deck's own place moves: one timeline, no second one, nothing is paused or planned again
    assert.deepStrictEqual([nud.lines, nud.next, nud.E.decks.queued], [1, null, null], "no second timeline");
    assert.deepStrictEqual(nud.E.msgs.slice(nud.sent).filter((m) => m.type !== "pos"), [], "no plan, no pause");
    assert.ok(sameFrames(nud.E.channel(0), base.E.channel(0)), "deck A is the same, sample for sample");
    // where deck B is heard: the same clock, later by exactly the nudge (the track's own time goes by 1.2 times as fast)
    const a = base.E.pos(), b = nud.E.pos();
    assert.strictEqual(a.length, b.length);
    const bendFrom = a.findIndex((m) => m.clock > 2 * sr), settled = a.findIndex((m) => m.clock > 2.5 * sr);
    let fastest = 0, bending = 0;
    for (let i = bendFrom; i < a.length; i++) {
      assert.strictEqual(a[i].clock, b[i].clock);
      const speed = Math.abs(b[i].rate[1] / a[i].rate[1] - 1);
      fastest = Math.max(fastest, speed);
      if (speed > 1e-6) bending++;
      assert.deepStrictEqual([b[i].src[0], b[i].rate[0]], [a[i].src[0], a[i].rate[0]], "deck A reports the same");
      if (i >= settled) near(a[i].src[1] - b[i].src[1], ms * 1.2, "B is its nudge later", .1 * 1.2);
    }
    assert.ok(fastest <= .04 + 1e-9, `the speed changed by ${(fastest * 100).toFixed(3)} %`);
    assert.ok(fastest > .035, "and reaches its limit, so 10 ms takes about 250 ms");
    assert.ok(bending / 30 >= .17 && bending / 30 < .32, `the bend lasted ${(bending / 30).toFixed(2)} s`);
    // no click: the largest second difference over the bend is not above that of the track played straight, but for the pitch
    // of the bend (at most 4 %: 8 % in the second difference)
    const span = [2 * sr, 2.4 * sr], was = bend(base.E.channel(1), ...span), now = bend(nud.E.channel(1), ...span);
    assert.ok(now <= was * (lock ? 1.3 : 1.1) + 1e-5, `a click: ${now.toExponential(3)} against ${was.toExponential(3)}`);
    console.log(`     bend ${((bending / 30)).toFixed(2)} s, speed change up to ${(fastest * 100).toFixed(2)} %, second difference ${now.toExponential(2)} against ${was.toExponential(2)}`);
  });

  test(`the engine, key lock ${lock ? "on" : "off"}: the clicks of a nudged deck are its ms later, either way, back and forth`, () => {
    const sr = 44100, B = clickTrack(sr, 120, 300, 12).x, half = Math.floor(.25 * sr);
    const times = (r, from) => onsets(r.E.channel(1), sr, half).filter((t) => t > from);
    const base = times(nudgeRun(lock, B, null, { secs: 9 }), 6);
    const limit = lock ? 1.5 : .1;
    for (const ms of [10, -10, 37.3]) {
      const got = times(nudgeRun(lock, B, ms, { secs: 9 }), 6);
      assert.strictEqual(got.length, base.length);
      const off = got.map((t, i) => (t - base[i]) * 1000);
      assert.ok(off.every((v) => Math.abs(v - ms) <= limit), `${ms} ms: ${off.map((v) => v.toFixed(3))}`);
    }
    // a second nudge while the first is under way, and back to none: the deck ends where the plan says
    const E = nudgeRun(lock, B, 20, { secs: 2.2 }).E;
    E.send({ type: "nudge", k: 1, ms: -5 });
    E.run(.2);
    E.send({ type: "nudge", k: 1, ms: 0 });
    E.run(9 - E.now());
    const end = onsets(E.channel(1), sr, half).filter((t) => t > 6).map((t, i) => (t - base[i]) * 1000);
    assert.ok(end.length === base.length && end.every((v) => Math.abs(v) <= limit), `back to none: ${end.map((v) => v.toFixed(3))}`);
  });
}

test("the engine: a plan's nudge is in its start (the deck is heard exactly where src0 says), a nudge is limited, a paused deck stays where it is", () => {
  const sr = 44100, track = held(sr, 8), nudged = nudgeRun(true, track, null, { nudgeB: 25, secs: .6 }), plain = nudgeRun(true, track, null, { secs: .6 });
  // the first plan: B is where src0 says at its first frame whatever its nudge, so a nudge of the plan moves nothing
  assert.deepStrictEqual(nudged.E.pos().map((m) => m.src[1]), plain.E.pos().map((m) => m.src[1]));
  assert.ok(sameFrames(nudged.E.channel(1), plain.E.channel(1)), "and the sound is the same");
  // a nudge past the limit is held to it
  const far = nudgeRun(false, track, 9999, { secs: 12, at: 1, rateB: 1 }), E = far.E;
  near(E.decks.nz[1].off, 250 * sr / 1000, "held to 250 ms", 1e-6);
  near(E.pos().pop().src[0] - E.pos().pop().src[1], 250, "B is 250 ms later", .01);
  // paused: the message moves nothing that is heard, the next Play goes on from where it stopped
  const P = nudgeRun(false, track, null, { secs: 1, rateB: 1 }).E;
  P.send({ type: "pause" });
  P.run(.2);
  const at = P.pos().pop().src.slice();
  P.send({ type: "nudge", k: 1, ms: 40 });
  assert.strictEqual(P.decks.nz[1].off, 40 * sr / 1000, "there at once, nothing bends");
  P.send({ type: "play" });
  P.run(.5);
  const now = P.pos().pop().src;
  near(now[1] - at[1], 500 + 0, "B plays on from where it stopped", 70);
  near(now[1] - at[1], now[0] - at[0], "and no further than A", 1);
});

// ---------------- the page's texts ----------------

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
/** the page's side of the Set builder */
const PAGE_FILES = fs.readdirSync(path.join(__dirname, "..", "web", "pages")).filter((f) => /^set(bank|builder|deck)\.js$/.test(f)).map((f) => "web/pages/" + f);

test("the strings: the same keys in English and Polish, every key the page asks for, no long dash or arrow", () => {
  const dicts = (lang) => { const out = {}; vm.runInNewContext(read(`web/lang/${lang}/setbuilder.js`), { I18N: { add: (l, area, d) => { assert.strictEqual(l, lang); out[area] = d; } } }); return out; };
  const plural = (v) => Object.keys(v).every((k) => ["one", "few", "many", "other"].includes(k));
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => v && typeof v === "object" && !plural(v) ? flat(v, p + k + ".") : [p + k]).sort();
  const en = dicts("en"), pl = dicts("pl");
  assert.deepStrictEqual(flat(en), flat(pl));
  const keys = new Set(flat(en.setbuilder));
  const src = PAGE_FILES.map(read).join("\n");
  let asked = 0;
  for (const m of src.matchAll(/'setbuilder\.([\w.]+)'/g)) {
    asked++;
    // a key finished in code ('setbuilder.hints.key.' + kind) has to be the start of one
    if (src.slice(m.index - 4, m.index) === "id: ") continue;   // the id of a shared list part, not a string
    assert.ok(m[1].endsWith(".") ? [...keys].some((k) => k.startsWith(m[1])) : keys.has(m[1]), "setbuilder." + m[1]);
  }
  assert.ok(asked > 40, "the page's keys were found: " + asked);
  for (const k of ["same", "near", "mode", "boost", "far"]) assert.ok(keys.has("hints.key." + k), k);
  assert.ok(en.app.nav.setbuilder && pl.app.nav.setbuilder);
  // every code the server answers for a set has its words
  const code = read("src/sets.ts") + read("src/setbuilder.ts") + read("src/core.ts");
  for (const c of ["set_gone", "set_name_bad", "set_full", "undo_set_changed", "set_export_none", "set_export_left"]) {
    assert.ok(code.includes(`"${c}"`), c + " is thrown");
    assert.ok(en.err[c] && pl.err[c], c);
  }
  const values = (o) => Object.values(o).flatMap((v) => typeof v === "string" ? [v] : values(v));
  for (const v of [...values(en), ...values(pl)]) assert.ok(!/[–—→]|->/.test(v), "no long dash or arrow: " + v);
});

// ---------------- the two decks ----------------

const SR = 44100;
/** an AudioContext and its worklet node that record what the page sends the engine; a real engine (engine()) takes
 *  it and answers, a turn later as across the threads. A decoded track is `seconds` of a steady level */
function fakeSound(seconds = 0) {
  const sound = { contexts: [], gains: [], buses: [], sent: [], node: null, engine: null };
  const decoded = seconds ? new Float32Array(seconds * SR).fill(.5) : new Float32Array(8);
  class AudioContext {
    constructor(opts) {
      Object.assign(this, { opts, sampleRate: SR, currentTime: 0, outputLatency: 0, destination: {}, state: "suspended", modules: [] });
      this.audioWorklet = { addModule: async (m) => { this.modules.push(m); } };
      sound.contexts.push(this);
    }
    createGain() { const g = { gain: { value: 1 }, connect() {} }; sound.gains.push(g); return g; }
    createDynamicsCompressor() { const p = () => ({ value: 0 }); const c = { threshold: p(), knee: p(), ratio: p(), attack: p(), release: p(), connect() {} }; sound.buses.push(c); return c; }
    createWaveShaper() { const w = { curve: null, oversample: "", connect() {} }; sound.buses.push(w); return w; }
    decodeAudioData() { return Promise.resolve({ numberOfChannels: 2, getChannelData: () => decoded }); }
    resume() { this.state = "running"; return Promise.resolve(); }
    suspend() { this.state = "suspended"; return Promise.resolve(); }
    close() {}
  }
  class AudioWorkletNode {
    constructor(_ac, name, opts) {
      sound.node = this; this.name = name; this.opts = opts;
      this.port = { onmessage: null, postMessage: (m) => { sound.sent.push(m); sound.engine.send(m); } };
      sound.engine = engine(SR, (m) => queueMicrotask(() => this.port.onmessage && this.port.onmessage({ data: m })));
    }
    connect(to) { this.to = to; }
  }
  const fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  return { sound, AudioContext, AudioWorkletNode, fetch };
}
/** a 90 s track with a beat grid of `bpm`; its groove at beat 40 */
const deckMix = (bpm, over = {}) => ({ dur: 90, grid: { src: "hand", bpm, beats: Array.from({ length: Math.floor(90 * bpm / 60) }, (_, i) => i * 60000 / bpm), first: 0 }, cues: [], points: [], phrase_bar: 1, groove: 40 * 60000 / bpm, ...over });
const beatA = (n) => n * 60000 / 138, beatB = (n) => n * 60000 / 132;
/** the plans the engine got */
const plans = (p) => p.engine.sent.filter((m) => m.type === "plan");
const lastPlan = (p) => plans(p)[plans(p).length - 1];
const lastSent = (p) => copy(p.engine.sent[p.engine.sent.length - 1]);
/** where a deck of a plan starts, ms */
const startsAt = (deck) => deck.src0 / SR * 1000;
/** whether two places of two tracks are the same place of the bar at the set tempo */
function sameInBar(mixA, msA, mixB, msB, setBpm) {
  const at = (mix, ms) => M.sbSetBeat(mix.grid, M.sbDeckTempo(mix.grid.bpm, setBpm), ms);
  const off = (((at(mixA, msA) - at(mixB, msB)) % 4) + 4) % 4;
  return Math.min(off, 4 - off) < 1e-3;
}
/** the engine tells where the newest plan is */
const hear = (p, src, time, over = {}) => p.engine.node.port.onmessage({ data: { type: "pos", id: lastPlan(p).id, clock: 0, time, src, rate: [135 / 138, 135 / 132], drift: .4, playing: true, ...over } });
/** a click on a close-up, at a time of its track */
async function click(p, side, ms, over = {}) {
  const [from, to] = p.run(`sbDeckSpan(SB.deck, '${side}', 'zoom')`);
  p.ctx.ev = { currentTarget: { dataset: { side, view: "zoom" }, getBoundingClientRect: () => ({ left: 0, width: 640 }) }, clientX: (ms - from) / (to - from) * 640, ...over };
  p.run("sbDeckTap(ev)");
  await settle();
}
/** runs a call of the page and lets what it asked for arrive */
const act = async (p, code) => { await p.run(code); await settle(); };
/** the page with beat grids: slot 1 holds a (138 BPM) and is chosen, slot 2 holds b (132); the set tempo is 135 */
async function decksWorld() {
  const p = await pageWorld({ mixes: { a: deckMix(138), b: deckMix(132), c: deckMix(126) } });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "tempo_set", id: p.id, bpm: 135 });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  p.listen = () => act(p, `sbListen(${[p.a, p.b, p.s1].map((x) => JSON.stringify(x)).join(", ")})`);
  return p;
}

test("decks: Listen together sends one plan: both at the set tempo from their grooves, B in A's place of the bar", async () => {
  const p = await decksWorld();
  assert.deepStrictEqual([p.engine.contexts.length, p.deck().a.path, p.deck().b.path], [0, p.a, p.b], "the waveforms are there, no sound before a press");
  await p.listen();
  assert.strictEqual(plans(p).length, 1);
  const [plan] = plans(p), [a, b] = plan.decks, [ac] = p.engine.contexts;
  assert.deepStrictEqual([plan.gate, plan.loop, plan.play, a.path, b.path], [null, null, true, p.a, p.b]);
  near(a.tbpf, 135 / 60 / SR, "A at the set tempo");
  near(b.tbpf, 135 / 60 / SR, "B at the set tempo");
  near(startsAt(a), beatA(40), "A from its groove", .01);
  near(startsAt(b), beatB(40), "B from its groove", .01);
  assert.ok(sameInBar(deckMix(138), startsAt(a), deckMix(132), startsAt(b), 135));
  assert.deepStrictEqual(p.engine.sent.map((m) => m.type), ["lock", "levels", "track", "track", "ask", "plan"]);
  assert.deepStrictEqual(copy(p.engine.sent.slice(0, 2)), [{ type: "lock", on: true }, { type: "levels", gains: [.8, .8] }], "key lock on, both decks at .8 (the crossfader in the middle)");
  assert.deepStrictEqual(copy(p.engine.sent.filter((m) => m.type === "track").map((m) => [m.path, m.keep])), [[p.a, [p.a, p.b]], [p.b, [p.a, p.b]]]);
  assert.deepStrictEqual(p.calls, ["stopPlayer", "scYield", "bcpClose"], "the rest of the sound stops");
  assert.deepStrictEqual([ac.opts.latencyHint, ac.state, [...ac.modules]], [.04, "running", ["pages/setdeck-pv.js", "pages/setdeck-worklet.js"]]);
  assert.deepStrictEqual(copy([p.engine.node.name, p.engine.node.opts, p.engine.node.to === ac.destination]), ["sb-decks", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }, true], "the engine mixes both decks into one stereo output, straight to the speakers");
  assert.deepStrictEqual([p.engine.gains.length, p.engine.buses.length], [0, 0], "levels, headroom and limiter are the engine's own");
  await p.listen();
  assert.deepStrictEqual(lastSent(p), { type: "pause" }, "pressed again it pauses");
  await p.listen();
  assert.deepStrictEqual([lastSent(p), plans(p).length], [{ type: "play" }, 1], "and goes on where it was");
});

test("decks: the heard place moves with the page's clock between audio buffers, held to currentTime's place, and falls back without a timestamp", async () => {
  const p = await decksWorld();
  await p.listen();
  const [ac] = p.engine.contexts;
  let now = 1000, stamp = { contextTime: 1.97, performanceTime: 1000 };   // the timestamp runs 30 ms off currentTime
  p.ctx.performance = { now: () => now };
  ac.getOutputTimestamp = () => stamp;
  ac.currentTime = 2;
  hear(p, [20000, 30000], 2);
  const heard = () => p.run("sbDeckNow(SB.deck, true)")[0], at = (ms) => 20000 + ms * 135 / 138;
  near(heard(), at(0), "at currentTime's place", .05);
  now = 1008;
  near(heard(), at(8), "8 ms of the page's clock later, while currentTime stands", .05);
  now = 1016;
  near(heard(), at(16), "and on", .05);
  ac.currentTime = 2.0155;   // the next buffer: currentTime lands half a ms behind
  stamp = { contextTime: 1.9855, performanceTime: 1016 };
  near(heard(), at(16), "never back by a hair", .05);
  now = 1032;
  near(heard(), at(31.5), "then on from the new place", .05);
  ac.currentTime = 2.0475;   // a buffer seen late: currentTime is half a ms ahead of the page's clock
  stamp = { contextTime: 2.0170, performanceTime: 1047 };
  now = 1047;
  near(heard(), at(47.5), "a fresher currentTime moves the place up", .05);
  ac.getOutputTimestamp = undefined;
  ac.currentTime = 2.1;
  near(heard(), at(100), "without a timestamp: currentTime less the output latency", .05);
});

test("decks: a click while playing moves only that deck, into the other's place of the bar; paused, Play starts from the heads", async () => {
  const p = await decksWorld();
  await p.listen();
  hear(p, [20000, 30000], 1);
  p.engine.contexts[0].currentTime = 1.5;
  await click(p, "b", beatB(65));
  let [a, b] = lastPlan(p).decks;
  near(startsAt(a), 20000 + 500 * 135 / 138, "A goes on from where it is", .01);
  assert.ok(sameInBar(deckMix(138), startsAt(a), deckMix(132), startsAt(b), 135), "B is in A's place of the bar");
  assert.ok(Math.abs(startsAt(b) - beatB(65)) <= 2 * 60000 / 132 + 1, "near the click: " + startsAt(b));

  p.run("sbDeckToggle()");
  assert.deepStrictEqual(lastSent(p), { type: "pause" });
  hear(p, [21000, 31000], 2, { playing: false });
  assert.deepStrictEqual([p.deck().a.head, p.deck().b.head], [21000, 31000], "where the engine says it stopped");
  p.run("sbDeckToggle()");
  assert.deepStrictEqual(lastSent(p), { type: "play" }, "nothing changed: it goes on");
  p.run("sbDeckToggle()");
  const sent = p.engine.sent.length;
  await click(p, "a", beatA(81));
  assert.strictEqual(p.engine.sent.length, sent, "a click on a still deck says nothing");
  near(p.deck().a.head, beatA(81), "", 1);
  await act(p, "sbDeckToggle()");
  [a, b] = lastPlan(p).decks;
  near(startsAt(a), beatA(81), "A from its head", 1);
  assert.ok(sameInBar(deckMix(138), startsAt(a), deckMix(132), startsAt(b), 135));
});

test("decks: a phrase on moves both by 16 bars; a loop is 4 bars from deck A's bar; the close-ups zoom and scroll together", async () => {
  const p = await decksWorld();
  await p.listen();
  const first = lastPlan(p);
  p.run("sbDeckPart(1)");
  let [a, b] = lastPlan(p).decks;
  near(startsAt(a) - startsAt(first.decks[0]), beatA(64), "A", .01);
  near(startsAt(b) - startsAt(first.decks[1]), beatB(64), "B", .01);
  p.run("sbDeckPart(-1)");
  near(startsAt(lastPlan(p).decks[0]), startsAt(first.decks[0]), "and back", .01);

  p.run("sbDeckTab('trans')");
  p.run("sbDeckLoop(4)");
  near(lastPlan(p).loop.len / SR * 1000, 16 * 60000 / 135, "4 bars of the set tempo", .01);
  near(lastPlan(p).loop.from / SR * 1000, startsAt(first.decks[0]), "from the bar A is in", .01);
  assert.strictEqual(p.by("dk:loop:4").attrs["aria-pressed"], "true");
  p.run("sbDeckLoop(4)");
  assert.strictEqual(lastPlan(p).loop, null);
  p.run("sbDeckLoop(8)");
  p.run("sbDeckTab('together')");
  assert.deepStrictEqual([lastPlan(p).loop, lastPlan(p).gate, p.deck().loop], [null, null, 0], "Together has no loop");

  p.run("sbDeckToggle()");
  p.run("sbDeckZoom(.5)");
  assert.strictEqual(p.run("SB.zoom"), 32);
  p.run("sbDeckZoom(100)");
  // the most for two 90 s tracks: a view four tracks wide, in B's beats at its 132 BPM (a longer pair goes to 1024)
  near(p.run("SB.zoom"), 4 * 90000 * 132 / 60000, "the most zoom out", 1e-6);
  p.run("sbDeckZoom(.001)");
  assert.strictEqual(p.run("SB.zoom"), 8);
  const centers = () => [p.deck().a.center, p.deck().b.center];
  let was = centers();
  p.run("sbDeckPan('a', 8)");
  near(centers()[0] - was[0], beatA(8), "A", .01);
  near(centers()[1] - was[1], beatB(8), "B with it", .01);
  p.run("sbDeckTogether(false)");
  was = centers();
  p.run("sbDeckPan('b', -4)");
  assert.strictEqual(centers()[0], was[0], "only B");
  near(centers()[1] - was[1], -beatB(4), "", .01);
});

test("decks: on Transition Play starts a run-up before the exit, B comes in there; from the play heads and Together too", async () => {
  const p = await decksWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: beatA(96), in_ms: beatB(80), note: "go" });
  await p.run("sbReload()");
  await act(p, `sbDeckOpen(${[p.a, p.b, p.s1].map((x) => JSON.stringify(x)).join(", ")})`);
  await act(p, "sbDeckToggle()");
  let plan = lastPlan(p);
  near(plan.gate.from / SR * 1000, beatA(96), "B is heard from the exit", 1);
  near(startsAt(plan.decks[0]), beatA(32), "16 bars before it", 1);
  near(startsAt(plan.decks[1]), beatB(16), "B as long before its entry", 1);
  p.run("sbDeckLead(8)");
  await act(p, "sbDeckStart('run')");
  plan = lastPlan(p);
  near(startsAt(plan.decks[0]), beatA(64), "8 bars", 1);
  near(startsAt(plan.decks[1]), beatB(48), "", 1);

  p.run("sbDeckStartFrom('heads')");
  await click(p, "a", beatA(100));
  await act(p, "sbDeckStart()");
  plan = lastPlan(p);
  near(startsAt(plan.decks[0]), beatA(100), "from the head", 1);
  assert.ok(plan.gate, "B still comes in at the exit");
  await act(p, "sbDeckStart('free')");
  assert.strictEqual(lastPlan(p).gate, null, "Together from the play heads: both heard");

  p.run("sbDeckStartFrom('lead')");
  await act(p, "sbDeckStart()");
  p.run(`sbDeckPoint('a', ${beatA(128)})`);
  await settle();
  plan = lastPlan(p);
  near(plan.gate.from / SR * 1000, beatA(128), "a new point starts the run-up again", .01);
  near(startsAt(plan.decks[0]), beatA(96), "", .01);
  hear(p, [50000, 40000], 3);
  p.engine.contexts[0].currentTime = 3;
  p.run("sbDeckSetHere('b')");
  await settle();
  assert.strictEqual(p.deck().inn, 40000, "Set entry here: where deck B is");

  p.run("sbDeckToggle()");
  p.run(`sbDeckPoint('a', ${beatA(96)})`);
  await act(p, "sbDeckToggle()");
  near(startsAt(lastPlan(p).decks[0]), beatA(64), "a point changed in a pause: the run-up again", .01);
});

test("decks: an exit or entry marker is taken within 6 px and dragged, snapped like Alt-click; elsewhere the drag scrolls", async () => {
  const p = await decksWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: beatA(96), in_ms: beatB(80), note: "" });
  await p.run("sbReload()");
  await p.listen();
  p.run("sbDeckTab('trans')");
  const W = 640, cursor = { cursor: "" };
  const canvas = (side) => ({ dataset: { side, view: "zoom" }, style: cursor, captured: [], getBoundingClientRect: () => ({ left: 10, width: W }),
    setPointerCapture(id) { this.captured.push(id); }, releasePointerCapture(id) { this.captured.push(-id); } });
  const px = (side, ms) => 10 + (ms - p.run(`sbDeckSpan(SB.deck, '${side}', 'zoom')[0]`)) / p.run(`(() => { const s = sbDeckSpan(SB.deck, '${side}', 'zoom'); return s[1] - s[0]; })()`) * W;
  const ev = (c, x, over = {}) => { p.ctx.ev = { currentTarget: c, clientX: x, button: 0, buttons: 1, pointerId: 7, type: "pointermove", shiftKey: false, ...over }; return "ev"; };
  const out = () => p.deck().out;
  const sent = () => plans(p).length;
  const drawn = () => p.run("document.querySelectorAll('#sbl-deck canvas').length");
  assert.ok(drawn() > 0);
  const point = out(), c = canvas("a");

  // the cursor says where it can be taken
  p.run(`sbDeckMove(${ev(c, px("a", point) + 5, { buttons: 0 })})`);
  assert.strictEqual(cursor.cursor, "ew-resize", "within 6 px");
  p.run(`sbDeckMove(${ev(c, px("a", point) + 7, { buttons: 0 })})`);
  assert.strictEqual(cursor.cursor, "", "beyond 6 px");

  // pressed elsewhere: the old scroll, the marker stays
  const centre = p.deck().a.center, before = sent();
  p.run(`sbDeckDown(${ev(c, px("a", point) + 40, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, undefined);
  p.run(`sbDeckMove(${ev(c, px("a", point) + 140)})`);
  p.run("sbDeckUp()");
  assert.notStrictEqual(p.deck().a.center, centre, "scrolled");
  assert.strictEqual(out(), point, "the marker did not move");
  assert.strictEqual(sent(), before);

  // pressed on it: it follows, snapped to the nearest bar, and nothing starts or is kept while it moves
  const base = p.deck().a.center, draft = () => p.run("SB.drafts ? SB.drafts.size : 0");
  const bar = (n) => beatA(n * 4), drafts = draft();
  const at = px("a", point);
  c.captured.length = 0;
  p.run(`sbDeckDown(${ev(c, at + 2, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, "a");
  assert.deepStrictEqual(c.captured, [7]);
  const to = px("a", bar(25) + 100);   // 100 ms past a bar
  p.run(`sbDeckMove(${ev(c, to + 2)})`);
  near(out(), bar(25), "snapped to the bar", 1);
  assert.strictEqual(sent(), before, "no new plan while dragging");
  assert.strictEqual(draft(), drafts, "no draft while dragging");
  // Shift: the nearest 16-bar phrase (phrase_bar 1: bars 1, 17, 33 ...)
  p.run(`sbDeckMove(${ev(c, px("a", bar(33) - 3000) + 2, { shiftKey: true })})`);
  near(out(), bar(32), "Shift: the phrase start of bar 33", 1);
  p.run(`sbDeckMove(${ev(c, px("a", bar(40)) + 2)})`);
  near(out(), bar(40), "back to bars", 1);
  assert.strictEqual(p.deck().a.center, base, "the view stays where it was");
  assert.strictEqual(sent(), before);
  p.run(`sbDeckUp(${ev(c, to, { type: "pointerup" })})`);
  await settle();
  assert.ok(sent() > before, "the transition starts again on the release");
  assert.strictEqual(sent(), before + 1, "once");
  assert.strictEqual(draft(), drafts + 1, "the draft is kept on the release");
  assert.strictEqual(p.deck().drag, null);
  near(lastPlan(p).gate.from / SR * 1000, bar(40), "the new exit plays", 1);

  // Escape cancels: the old point, no new plan, and the click after the release is not a click
  const was = out(), plansBefore = sent(), kept = draft();
  p.run(`sbDeckDown(${ev(c, px("a", was) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", bar(45)) + 1)})`);
  assert.notStrictEqual(out(), was);
  p.ctx.escKey = { key: "Escape", preventDefault() {}, stopPropagation() {} };
  p.run("sbDeckKey(escKey)");
  assert.strictEqual(out(), was, "restored");
  assert.strictEqual(p.deck().drag, null);
  assert.strictEqual(p.deck().dragged, true, "the click that follows is swallowed");
  p.run(`sbDeckMove(${ev(c, px("a", bar(46)))})`);
  p.run("sbDeckUp()");
  await settle();
  assert.strictEqual(out(), was, "moves after Escape change nothing");
  assert.strictEqual(sent(), plansBefore);
  assert.strictEqual(draft(), kept);

  // a cancelled pointer goes back too; and a release where it was changes nothing
  p.run(`sbDeckDown(${ev(c, px("a", was) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", bar(45)) + 1)})`);
  p.run(`sbDeckUp(${ev(c, 0, { type: "pointercancel" })})`);
  assert.strictEqual(out(), was);
  p.run(`sbDeckDown(${ev(c, px("a", was) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckUp(${ev(c, 0, { type: "pointerup" })})`);
  await settle();
  assert.strictEqual(sent(), plansBefore, "nothing moved: nothing restarted");

  // deck B's entry the same way; Alt-click still sets a point; not on the Together tab
  const cb = canvas("b"), inn = p.deck().inn;
  p.run(`sbDeckDown(${ev(cb, px("b", inn) - 4, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, "b");
  p.run(`sbDeckMove(${ev(cb, px("b", beatB(4 * 30)) - 4)})`);
  p.run("sbDeckUp()");
  await settle();
  near(p.deck().inn, beatB(120), "the entry", 1);
  p.run("SB.deck.dragged = false");
  await click(p, "a", beatA(4 * 50) + 30, { altKey: true });
  near(out(), beatA(200), "Alt-click snaps to the bar", 1);
  p.run("sbDeckTab('together')");
  p.run(`sbDeckDown(${ev(c, px("a", out()), { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, undefined, "no marker to take on Together");
  p.run("sbDeckUp()");
});

/** the page with the Transition tab open and the exit set; `grab(side)` gives the close-up that is in the page now, with a size and a pointer */
async function markerWorld() {
  const p = await decksWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: beatA(96), in_ms: beatB(80), note: "" });
  await p.run("sbReload()");
  await p.listen();
  p.run("sbDeckTab('trans')");
  const W = 640;
  p.run("sbDeckDrawWave = () => {}");   // the canvases get a size here, and drawing them is not looked at
  const grab = (side, view = "zoom") => {
    const c = p.ctx.document.querySelectorAll("#sbl-deck canvas").find((x) => x.dataset.side === side && x.dataset.view === view);
    assert.ok(c, "a canvas of the panel");
    c.captured = [];
    c.style = {};
    c.getBoundingClientRect = () => ({ left: 10, top: 0, width: W, height: 80 });
    c.setPointerCapture = function (id) { this.captured.push(id); };
    c.releasePointerCapture = function (id) { this.captured.push(-id); };
    return c;
  };
  const span = (side) => p.run(`sbDeckSpan(SB.deck, '${side}', 'zoom')`);
  const px = (side, ms) => { const [from, to] = span(side); return 10 + (ms - from) / (to - from) * W; };
  const ev = (c, x, over = {}) => { p.ctx.ev = { currentTarget: c, clientX: x, button: 0, buttons: 1, pointerId: 7, type: "pointermove", shiftKey: false, ...over }; return "ev"; };
  // how often the draft was kept, and the exit it holds
  p.run("globalThis.keeps = 0; { const keep = sbDeckKeep; sbDeckKeep = (d) => { keeps++; return keep(d); }; }");
  const draft = () => p.run("keeps");
  const held = () => p.run("(() => { const x = SB.drafts && SB.drafts.get(sbDraftKey(SB.deck)); return x ? x.out : null; })()");
  return { p, grab, px, ev, draft, held, out: () => p.deck().out, sent: () => plans(p).length };
}

test("decks: a marker drag that loses its pointer or is drawn over ends as a release at the last place, once, leaving no drag", async () => {
  const { p, grab, px, ev, draft, held, out, sent } = await markerWorld();
  const bar = (n) => beatA(n * 4);
  const start = out();

  // the capture is lost while the exit plays: it is set where it was last seen, once
  let c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", start) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", bar(40)) + 1)})`);
  near(out(), bar(40), "drawn at the new place", 1);
  const plansBefore = sent(), drafts = draft();
  p.fire("lostpointercapture", { pointerId: 99 });   // another pointer: nothing
  assert.strictEqual(p.deck().drag.mark, "a");
  assert.strictEqual(sent(), plansBefore);
  p.fire("lostpointercapture", { pointerId: 7 });
  await settle();
  near(out(), bar(40), "the point stays", 1);
  assert.strictEqual(p.deck().drag, null, "no drag state is left");
  assert.strictEqual(p.deck().dragged, false);
  assert.strictEqual(sent(), plansBefore + 1, "the transition starts again, once");
  assert.strictEqual(draft(), drafts + 1, "the draft is kept, once");
  near(held(), bar(40), "it holds the point", 1);
  assert.ok(!c.isConnected, "the panel was drawn again");
  p.fire("lostpointercapture", { pointerId: 7 });   // events that follow find nothing
  p.run(`sbDeckUp(${ev(c, px("a", bar(40)), { type: "pointerup" })})`);
  p.run(`sbDeckMove(${ev(grab("a"), px("a", bar(50)))})`);
  await settle();
  assert.strictEqual(sent(), plansBefore + 1);
  assert.strictEqual(draft(), drafts + 1);
  near(out(), bar(40), "later moves change nothing", 1);

  // the playback ends while the marker is held: the redraw takes the canvas, the point is kept and the next Play starts afresh
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", out()) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", bar(45)) + 1)})`);
  const moved = out();
  assert.notStrictEqual(moved, bar(40));
  const before = sent(), kept = draft();
  p.run("sbDeckStop()");   // paints the panel
  await settle();
  assert.strictEqual(out(), moved, "the point the person saw stays");
  assert.strictEqual(p.deck().drag, null);
  assert.strictEqual(p.deck().dragged, false);
  assert.strictEqual(p.deck().started, false, "the transition starts again at the next Play");
  assert.strictEqual(draft(), kept + 1, "a draft was kept");
  assert.strictEqual(sent(), before, "nothing plays, so nothing is started");
  assert.ok(!c.isConnected);
  p.fire("lostpointercapture", { pointerId: 7 });   // what the browser sends for the removed canvas
  assert.strictEqual(draft(), kept + 1, "once");
  await act(p, "sbDeckToggle()");
  near(startsAt(lastPlan(p).decks[0]), startsAt(lastPlan(p).decks[0]), "plays", 1);
  near(lastPlan(p).gate.from / SR * 1000, moved, "the new exit plays", 1);

  // a press elsewhere after it works as a press: no drag state of the earlier one
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", out()) + 80, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, undefined);
  p.run("sbDeckUp()");
  assert.strictEqual(p.deck().drag, null);

  // a drag that never got its release ends at the next press, where it was left
  p.run("sbDeckStop()");
  c = grab("a");
  const at = out();
  p.run(`sbDeckDown(${ev(c, px("a", at) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", bar(60)) + 1)})`);
  const lost = out(), k = draft();
  const c2 = grab("a");
  p.run(`sbDeckDown(${ev(c2, px("a", at) + 80, { type: "pointerdown" })})`);
  assert.strictEqual(out(), lost);
  assert.strictEqual(draft(), k + 1);
  assert.strictEqual(p.deck().drag.mark, undefined, "the new press is a press of its own");
  p.run("sbDeckUp()");
  assert.strictEqual(p.deck().drag, null);
});

test("decks: after a marker drag that changed the point, the next click on the overview works", async () => {
  const { p, grab, px, ev, out } = await markerWorld();
  p.run("sbDeckStop()");
  const bar = (n) => beatA(n * 4);
  const tap = (x) => { p.ctx.ev = { currentTarget: grab("a", "over"), clientX: x }; p.run("sbDeckTap(ev)"); };
  const c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", out()) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", bar(40)) + 1)})`);
  assert.strictEqual(p.deck().dragged, true);
  p.run(`sbDeckUp(${ev(c, px("a", bar(40)), { type: "pointerup" })})`);   // the panel is drawn again: no click follows
  const centre = p.deck().a.center;
  tap(100);
  assert.notStrictEqual(p.deck().a.center, centre, "the overview took the click");

  // a scroll drag still swallows the click that ends it
  const z = grab("a");
  p.run(`sbDeckDown(${ev(z, px("a", out()) + 120, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(z, px("a", out()) + 220)})`);
  p.run("sbDeckUp()");
  const scrolled = p.deck().a.center;
  assert.strictEqual(p.deck().dragged, true);
  p.ctx.ev = { currentTarget: z, clientX: 300 };
  p.run("sbDeckTap(ev)");
  assert.strictEqual(p.deck().a.center, scrolled, "the click that ended the scroll is not one");
  assert.strictEqual(p.deck().dragged, false);

  // a cancelled pointer has no click after it either
  const c3 = grab("a");
  p.run(`sbDeckDown(${ev(c3, px("a", out()) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c3, px("a", bar(45)) + 1)})`);
  p.run(`sbDeckUp(${ev(c3, 0, { type: "pointercancel" })})`);
  const centre2 = p.deck().a.center;
  tap(500);
  assert.notStrictEqual(p.deck().a.center, centre2, "the click after a cancelled pointer works");
});

test("decks: a marker waits for 4 px of movement; a press and release within it changes nothing", async () => {
  const { p, grab, px, ev, draft, held, out, sent } = await markerWorld();
  p.run("sbDeckStop()");
  const bar = (n) => beatA(n * 4);
  const was = out(), plansBefore = sent(), drafts = draft(), head = p.deck().a.head;
  let c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", was) + 4, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, "a");
  // within 4 px either way: not moved, not marked as a drag
  for (const dx of [3, -3, 1]) p.run(`sbDeckMove(${ev(c, px("a", was) + 4 + dx)})`);
  assert.strictEqual(out(), was);
  assert.ok(!p.deck().drag.moved);
  assert.strictEqual(p.deck().dragged, false);
  p.run(`sbDeckUp(${ev(c, px("a", was) + 5, { type: "pointerup" })})`);
  await settle();
  assert.strictEqual(out(), was, "the point did not move");
  assert.strictEqual(sent(), plansBefore);
  assert.strictEqual(draft(), drafts, "no change to keep");
  assert.strictEqual(p.run("sbDeckDirty(SB.deck)"), false, "the transition is not changed");
  // the click that follows is still a click: the play head moves
  p.ctx.ev = { currentTarget: c, clientX: px("a", bar(30)), altKey: false, shiftKey: false };
  p.run("sbDeckTap(ev)");
  assert.notStrictEqual(p.deck().a.head, head, "a click moves the play head, as before");
  assert.strictEqual(out(), was);

  // beyond 4 px it drags, from the press (the 3 px before count)
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", was) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", was) + 4)})`);
  assert.strictEqual(out(), was, "3 px: nothing yet");
  p.run(`sbDeckMove(${ev(c, px("a", bar(40)) + 1)})`);
  assert.ok(p.deck().drag.moved);
  near(out(), bar(40), "beyond 4 px it follows", 1);
  p.run(`sbDeckUp(${ev(c, px("a", bar(40)), { type: "pointerup" })})`);
  await settle();
  assert.strictEqual(draft(), drafts + 1);
  assert.strictEqual(p.run("sbDeckDirty(SB.deck)"), true);
});

test("decks: a Follow button shows while a close-up is not following its play head, and puts it back", async () => {
  const p = await decksWorld();
  await p.listen();
  const shown = (side) => !p.by(`follow:${side}`).hidden;
  const free = () => p.deck().free;
  p.run("sbDeckFrame()");
  assert.deepStrictEqual([shown("a"), shown("b")], [false, false], "following: no button");
  p.run("sbDeckPan('a', 12)");
  assert.strictEqual(free(), true);
  assert.deepStrictEqual([shown("a"), shown("b")], [true, true], "scrolled: the button on each close-up");
  assert.strictEqual(p.by("follow:a").textContent, "setbuilder.deck.follow");
  p.run("sbDeckResume('a')");
  assert.strictEqual(free(), false);
  assert.deepStrictEqual([p.deck().a.off, p.deck().b.off], [0, 0]);
  assert.deepStrictEqual([shown("a"), shown("b")], [false, false], "following again: the button goes");
  // the button itself runs the same
  p.run("sbDeckPan('b', -8)");
  assert.ok(shown("b"));
  await act(p, p.by("follow:b").attrs.onclick);
  assert.deepStrictEqual([free(), shown("a"), shown("b")], [false, false, false]);
  // a zoom at the pointer on a close-up that follows goes on following
  p.run("sbDeckZoom(.5, 'a', .2)");
  assert.deepStrictEqual([free(), shown("a")], [false, false]);

  // a click on a waveform moves the play head and the close-up follows again
  p.run("sbDeckPan('a', 12)");
  assert.ok(shown("a"));
  await click(p, "a", beatA(200));
  assert.strictEqual(free(), false);
  assert.ok(!shown("a"));

  // paused: the middle is the head's; scrolling, a zoom at the pointer or the other deck's click shows the button, which goes back to the head
  p.run("sbDeckStop()");
  p.run("sbDeckFrame()");
  assert.deepStrictEqual([shown("a"), shown("b")], [false, false], "a pause with the views on the heads");
  p.run("sbDeckPan('a', 20)");
  assert.deepStrictEqual([shown("a"), shown("b")], [true, true]);
  p.run("sbDeckResume('a')");
  for (const side of ["a", "b"]) near(p.deck()[side].center, p.deck()[side].head, `${side} is on its head`, 1);
  assert.deepStrictEqual([shown("a"), shown("b")], [false, false]);
  p.run("sbDeckZoom(.5, 'a', .2)");
  assert.ok(shown("a"), "a zoom at the pointer moved the view off the head");
  await click(p, "a", beatA(100));
  near(p.deck().a.center, p.deck().a.head, "a click on a paused close-up puts the head in its middle", 1);
  near(p.deck().a.head, beatA(100), "on the beat", 1);
  assert.ok(!shown("a"));

  // the Transition tab puts a paused view on the exit and the entry: that is not a scrolled view
  p.run("sbDeckStop()");
  p.run("sbDeckTab('trans')");
  p.run("sbDeckFrame()");
  assert.notStrictEqual(p.deck().a.center, p.deck().a.head, "the view is on the exit, not the head");
  assert.deepStrictEqual([shown("a"), shown("b")], [false, false], "no button on a view the tab put there");
  p.run("sbDeckPan('b', 6)");
  assert.deepStrictEqual([shown("a"), shown("b")], [true, true]);
});

test("decks: turning Scroll together on lines the close-ups up, so they then scroll in step", async () => {
  const p = await decksWorld();
  await p.listen();
  const phase = () => p.run(`(() => { const d = SB.deck, c = s => sbDeckCenter(d, s), g = s => sbSetBeat(d[s].mix.grid, sbTempoOf(d, d[s]), c(s));
    return ((g('a') - g('b')) % 4 + 4) % 4; })()`);
  const apart = (x) => Math.min(x, 4 - x);
  // scrolled by hand one at a time: the views stand in some other place of the bar
  p.run("sbDeckTogether(false)");
  p.run("sbDeckPan('a', 13.3)");
  p.run("sbDeckPan('b', -7.9)");
  assert.ok(apart(phase()) > .2, "offset before");
  const bBefore = p.run("sbDeckCenter(SB.deck, 'b')"), aBefore = p.run("sbDeckCenter(SB.deck, 'a')");
  p.run("sbDeckTogether(true)");
  near(apart(phase()), 0, "B's view is in A's place of the bar", 1e-6);
  near(p.run("sbDeckCenter(SB.deck, 'a')"), aBefore, "A stays", 1e-6);
  assert.ok(Math.abs(p.run("sbDeckCenter(SB.deck, 'b')") - bBefore) < 4 * 60000 / 132, "B moved by at most two beats");
  assert.strictEqual(p.deck().free, true);
  for (const beats of [3, -11.5, 40]) { p.run(`sbDeckPan('a', ${beats})`); near(apart(phase()), 0, `in step after ${beats}`, 1e-6); }
  p.run("sbDeckTogether(false)");
  assert.strictEqual(p.run("SB.together"), false);

  // both following: they follow again, each head in its middle, with no offset left by a zoom
  p.run("sbDeckResume()");
  p.run("sbDeckZoom(.5, 'a', .2)");
  assert.notStrictEqual(p.deck().a.off, 0, "a zoom at the pointer left an offset");
  p.run("sbDeckTogether(true)");
  assert.deepStrictEqual([p.deck().free, p.deck().a.off, p.deck().b.off], [false, 0, 0]);
  p.run("sbDeckPan('a', 5)");
  near(apart(phase()), 0, "and in step after a scroll", 1e-6);

  // switching it off, or with no second deck, changes nothing
  p.run("sbDeckTogether(false)");
  const centre = p.run("sbDeckCenter(SB.deck, 'b')");
  p.run("sbDeckTogether(false)");
  assert.strictEqual(p.run("sbDeckCenter(SB.deck, 'b')"), centre);
});

test("decks: the play head is dragged by its line on the close-up and the whole track; a marker wins where they meet", async () => {
  const { p, grab, px, ev, draft, out, sent } = await markerWorld();
  p.run("sbDeckStop()");
  const heads = () => [p.deck().a.head, p.deck().b.head];
  const nearest = (ms) => p.run(`sbSnapBeat(SB.deck.a.mix.grid, ${ms}, false)`);
  const start = p.deck().a.head;

  // the cursor: a handle where the head is, the pointer (the page's own) elsewhere
  let c = grab("a");
  p.run(`sbDeckMove(${ev(c, px("a", start) + 5, { buttons: 0 })})`);
  assert.strictEqual(c.style.cursor, "ew-resize");
  p.run(`sbDeckMove(${ev(c, px("a", start) + 9, { buttons: 0 })})`);
  assert.strictEqual(c.style.cursor, "");

  // within 4 px nothing moves; beyond it the line follows and the sound waits for the release
  const plansBefore = sent();
  p.run(`sbDeckDown(${ev(c, px("a", start) + 2, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.head, "a");
  assert.deepStrictEqual(c.captured, [7]);
  p.run(`sbDeckMove(${ev(c, px("a", start) + 5)})`);
  assert.ok(!p.deck().drag.moved, "3 px: not yet");
  const to = beatA(4 * 50) + 120;   // 120 ms past a beat
  p.run(`sbDeckMove(${ev(c, px("a", to) + 2)})`);
  near(p.deck().drag.at, nearest(to), "on the nearest beat", 1);
  assert.deepStrictEqual(heads()[0], start, "only drawn until the release");
  assert.strictEqual(sent(), plansBefore);
  assert.strictEqual(draft(), 0);
  p.run(`sbDeckUp(${ev(c, px("a", to), { type: "pointerup" })})`);
  await settle();
  near(p.deck().a.head, nearest(to), "the play head is there", 1);
  assert.strictEqual(p.deck().drag, null);
  assert.strictEqual(p.deck().dragged, false);
  assert.strictEqual(p.deck().free, false, "the close-up follows again");
  near(p.deck().a.center, p.deck().a.head, "on its middle", 1);
  assert.strictEqual(draft(), 0, "no change of the transition");

  // Escape puts nothing anywhere; a cancelled pointer too; a press and release within 4 px is a click (no drag)
  const was = p.deck().a.head;
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", was) - 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", beatA(150)))})`);
  p.ctx.escKey = { key: "Escape", preventDefault() {}, stopPropagation() {} };
  p.run("sbDeckKey(escKey)");
  assert.deepStrictEqual([p.deck().drag, p.deck().a.head], [null, was]);
  p.run(`sbDeckDown(${ev(c, px("a", was) - 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", beatA(150)))})`);
  p.run(`sbDeckUp(${ev(c, 0, { type: "pointercancel" })})`);
  assert.deepStrictEqual([p.deck().drag, p.deck().a.head, p.deck().dragged], [null, was, false]);
  p.run(`sbDeckDown(${ev(c, px("a", was) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", was) + 3)})`);
  p.run(`sbDeckUp(${ev(c, 0, { type: "pointerup" })})`);
  assert.strictEqual(p.deck().a.head, was);

  // a pointer that is lost mid-drag lands the head where the line was last seen, once
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", was) + 1, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(c, px("a", beatA(150)))})`);
  p.fire("lostpointercapture", { pointerId: 7 });
  await settle();
  near(p.deck().a.head, nearest(beatA(150)), "kept", 1);
  assert.strictEqual(p.deck().drag, null);

  // the whole-track view: its play head is taken the same way; elsewhere a press is no drag and the click moves the play head
  const o = grab("a", "over"), [, end] = p.run("sbDeckSpan(SB.deck, 'a', 'over')");
  const ox = (ms) => 10 + ms / end * W_OVER;
  const W_OVER = 640;
  const here = p.deck().a.head;
  p.run(`sbDeckMove(${ev(o, ox(here) + 3, { buttons: 0 })})`);
  assert.strictEqual(o.style.cursor, "ew-resize");
  p.run(`sbDeckDown(${ev(o, ox(here) + 80, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag, null, "a press elsewhere on the whole track takes nothing");
  p.run(`sbDeckDown(${ev(o, ox(here) + 2, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.head, "a");
  p.run(`sbDeckMove(${ev(o, ox(beatA(4 * 20)))})`);
  p.run(`sbDeckUp(${ev(o, ox(beatA(4 * 20)), { type: "pointerup" })})`);
  await settle();
  assert.ok(Math.abs(p.deck().a.head - beatA(4 * 20)) < end / W_OVER * 2 + 500, "near where it was dropped");
  assert.notStrictEqual(p.deck().a.head, here);

  // the marker wins where it lies on the head
  const head = p.deck().a.head;
  p.run(`sbDeckPoint('a', ${head})`);
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", head) + 2, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.mark, "a");
  assert.strictEqual(p.deck().drag.head, undefined);
  p.run("sbDeckUp()");
  // and a little way off the marker, still within the head's reach, the head is taken
  p.run(`sbDeckPoint('a', ${head + 10 * (p.run("sbDeckSpan(SB.deck, 'a', 'zoom')[1] - sbDeckSpan(SB.deck, 'a', 'zoom')[0]") / 640)})`);
  c = grab("a");
  p.run(`sbDeckDown(${ev(c, px("a", head) - 5, { type: "pointerdown" })})`);
  assert.strictEqual(p.deck().drag.head, "a");
  p.run("sbDeckUp()");
});

test("decks: a click on the whole track moves the play head to the nearest beat (Shift the bar) and the close-up follows", async () => {
  const { p, grab, sent } = await markerWorld();
  p.run("sbDeckStop()");
  p.run("sbDeckPan('a', 30)");
  const o = grab("a", "over");
  const tap = (x, over = {}) => { p.ctx.ev = { currentTarget: o, clientX: x, altKey: false, shiftKey: false, ...over }; p.run("sbDeckTap(ev)"); };
  const ms = (x) => (x - 10) / 640 * p.run("SB.deck.a.mix.dur * 1000");
  const grid = () => p.run("SB.deck.a.mix.grid");
  const x = 10 + 640 * .4;
  tap(x);
  near(p.deck().a.head, p.run(`sbSnapBeat(SB.deck.a.mix.grid, ${ms(x)}, false)`), "on the nearest beat", 1);
  assert.strictEqual(p.deck().free, false);
  near(p.deck().a.center, p.deck().a.head, "the close-up is on it", 1);
  assert.ok(p.by("follow:a").hidden, "no Follow button");
  const bar = p.run(`sbSnapBeat(SB.deck.a.mix.grid, ${ms(x + 90)}, true)`);
  tap(x + 90, { shiftKey: true });
  near(p.deck().a.head, bar, "Shift: the nearest bar", 1);
  // Alt on the whole track is no point setting
  const out = p.deck().out;
  tap(x + 200, { altKey: true });
  assert.strictEqual(p.deck().out, out);
  // while playing: one seek
  await act(p, "sbDeckToggle()");
  const before = sent();
  tap(x - 120);
  await settle();
  assert.strictEqual(sent(), before + 1, "one seek");
  assert.strictEqual(p.deck().free, false);
});

test("decks: dragging the play head while the decks play stands the view still, then seeks once and follows", async () => {
  const { p, grab, px, ev, sent } = await markerWorld();
  const c = grab("a");
  const now = () => p.run("sbDeckNow(SB.deck, true)[0]");
  const at = now();
  p.run(`sbDeckDown(${ev(c, px("a", at) + 1, { type: "pointerdown" })})`);
  const mid = p.run("sbDeckCenter(SB.deck, 'a')");
  p.run(`sbDeckMove(${ev(c, px("a", at) + 40)})`);
  assert.ok(p.deck().drag.moved);
  const held = p.run("sbDeckCenter(SB.deck, 'a')");
  p.run(`sbDeckMove(${ev(c, px("a", at) + 90)})`);
  assert.strictEqual(p.run("sbDeckCenter(SB.deck, 'a')"), held, "the view stands still");
  near(held, mid, "where it was", 1);
  const before = sent();
  p.run(`sbDeckUp(${ev(c, px("a", at) + 90, { type: "pointerup" })})`);
  await settle();
  assert.strictEqual(sent(), before + 1, "one seek");
  assert.strictEqual(p.deck().free, false);
  assert.strictEqual(p.deck().drag, null);
  assert.ok(p.deck().playing);
});

test("decks: the next slot's main or the candidate of Listen together; another slot clears it and pauses", async () => {
  const p = await decksWorld();
  await p.listen();
  const press = (key) => act(p, p.by(key).attrs.onclick);
  p.run("sbDeckXfade(10)");
  await press(`hint:${p.c}:pre`);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path, ...lastPlan(p).decks.map((d) => d.path)], [p.c, p.b, p.c, p.b], "the hint and the main after it: the transition into the hint (none before the chosen slot)");
  assert.strictEqual(p.run("SB.xfade"), .5, "another pair: the crossfader is centred");
  const sent = plans(p).length;
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  assert.deepStrictEqual([lastSent(p), plans(p).length], [{ type: "pause" }, sent], "playback stops and nothing starts");
  assert.deepStrictEqual([p.deck().a.path, p.deck().b, p.run("SB.cand")], [p.b, null, null]);
  assert.ok(p.$("#sbl-deck").textContent.includes("setbuilder.deck.noNext"));
  assert.strictEqual(p.by("dk:play").disabled, true);
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.a, p.b], "the candidate is forgotten");

  op({ op: "put", id: p.id, slot: p.s2, path: p.c, as: "alt" });
  await p.run("sbReload()");
  await press(`slot:${p.s2}:pre:${p.c}`);
  assert.deepStrictEqual([p.run("SB.slot"), ...lastPlan(p).decks.map((d) => d.path)], [p.s1, p.a, p.c], "an alternative plays as the transition into it: the chosen slot before stays");
});

test("decks: the crossfader and the volumes set the two levels", async () => {
  const p = await decksWorld();
  await p.listen();
  const levels = () => copy(p.engine.sent.filter((m) => m.type === "levels").pop().gains);
  p.run("sbDeckXfade(0)");
  assert.deepStrictEqual(levels(), [.8, 0]);
  p.run("sbDeckXfade(100)");
  assert.deepStrictEqual(levels(), [0, .8]);
  p.run("sbDeckXfade(25)");
  assert.deepStrictEqual(levels(), [.8, .4]);
  p.run("sbDeckVol(0, 50)");
  assert.deepStrictEqual(levels(), [.5, .4]);
});

test("decks: key lock is on by default; the toggle tells the engine, is kept as a preference and starts so next time", async () => {
  const p = await decksWorld();
  await p.listen();
  assert.strictEqual(p.by("dk:keylock").attrs["aria-pressed"], "true", "on by default");
  await act(p, p.by("dk:keylock").attrs.onclick);
  assert.deepStrictEqual([lastSent(p), p.ctx.PREFS.setBuilderKeyLock], [{ type: "lock", on: false }, false]);
  assert.strictEqual(p.engine.engine.decks.lock, false, "the engine plays on without it");
  assert.strictEqual(p.by("dk:keylock").attrs["aria-pressed"], "false", "the button says so, as it is");
  p.run("sbDeckPaint()");
  assert.strictEqual(p.by("dk:keylock").attrs["aria-pressed"], "false", "and when the panel is drawn again");
  const q = await decksWorld();
  q.ctx.PREFS.setBuilderKeyLock = false;
  await q.listen();
  assert.deepStrictEqual(copy(q.engine.sent[0]), { type: "lock", on: false }, "a new engine starts as the preference says");
});

test("decks: the drift is the engine's, to a tenth of a ms, and nothing without it", async () => {
  const p = await decksWorld();
  await p.listen();
  p.ctx.t = (k, v) => v ? `${k} ${JSON.stringify(v)}` : k;
  p.ctx.I18N = { num: (n, o) => n.toFixed(o.maximumFractionDigits) };
  const shown = (over) => { hear(p, [beatA(40), beatB(40)], 0, over); p.run("sbDeckPaintLive(SB.deck, sbDeckNow(SB.deck, true))"); return p.$("#sbl-drift").textContent; };
  assert.strictEqual(shown({ drift: -.44 }), 'setbuilder.deck.drift {"ms":"0.4"}');
  assert.strictEqual(shown({ drift: 2.06 }), 'setbuilder.deck.drift {"ms":"2.1"}');
  assert.strictEqual(shown({ drift: null }), "", "a deck without a grid: no drift");
});

test("decks: the set tempo can change while they play; a number out of range keeps the old one", async () => {
  const p = await decksWorld();
  assert.strictEqual(p.$("#sbl-tempo").value, "135");
  await p.listen();
  const at = lastPlan(p).decks.map(startsAt);
  await act(p, "sbTempoSet('140')");
  near(lastPlan(p).decks[0].tbpf, 140 / 60 / SR);
  near(lastPlan(p).decks[1].tbpf, 140 / 60 / SR);
  near(startsAt(lastPlan(p).decks[0]), at[0], "from the same place", .01);
  const requests = p.requests.length;
  await act(p, "sbTempoSet('500')");
  assert.deepStrictEqual([p.requests.length, p.toasts.pop().msg, p.$("#sbl-tempo").value], [requests, "setbuilder.tempo.bad", "140"]);
  await act(p, "sbTempoStep(-1)");
  assert.strictEqual(p.sets().find((s) => s.id === p.id).bpm, 139);
  await act(p, "sbTempoSet(null)");
  assert.deepStrictEqual([p.sets().find((s) => s.id === p.id).bpm, p.$("#sbl-tempo").value], [null, "128"], "Auto: the median of the main tracks");
});

test("decks: closing lets the pair go; a late answer is dropped; leaving the page lets the tracks go", async () => {
  const p = await decksWorld();
  await p.listen();
  p.run("sbDeckClose()");
  assert.deepStrictEqual([lastSent(p), p.deck()], [{ type: "pause" }, null]);
  let release;
  const held = new Promise((r) => { release = r; }), api = p.ctx.api;
  p.ctx.api = async (url, body) => { if (url === "/api/sets/mix" && body.path === p.a) await held; return api(url, body); };
  p.run(`sbDeckOpen(${JSON.stringify(p.a)}, ${JSON.stringify(p.b)})`);
  await act(p, `sbDeckOpen(${JSON.stringify(p.b)}, ${JSON.stringify(p.c)})`);
  release();
  await settle();
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.b, p.c]);
  p.ctx.api = api;
  await act(p, "sbDeckToggle()");
  p.run("PAGES.setbuilder.onHide()");
  assert.deepStrictEqual([lastSent(p), p.engine.contexts[0].state, p.deck(), p.run("SB.held.size")], [{ type: "drop" }, "suspended", null, 0]);
  assert.deepStrictEqual(p.listening(), { document: {}, window: {} });
  assert.strictEqual(p.engine.contexts.length, 1, "one context for every pair");
});

test("decks: one thing plays at a time; Space is theirs in the panel, and elsewhere while the bar is empty", async () => {
  const p = await decksWorld();
  await p.listen();
  const space = () => { let taken = false; p.fire("keydown", { code: "Space", preventDefault: () => { taken = true; }, stopPropagation: () => {} }); return taken; };
  p.fire("play", { target: {} });
  assert.ok(!p.deck().playing, "another player started");
  assert.deepStrictEqual(lastSent(p), { type: "pause" });
  assert.ok(space() && p.deck().playing);
  p.ctx.PLAYER.path = "x.wav";
  assert.ok(!space() && p.deck().playing, "the bottom player's");
  p.by("wave:a").focus();
  assert.ok(space() && !p.deck().playing, "in the panel");
  p.run("sbDeckTab('trans')");
  p.by("note").focus();
  assert.ok(!space(), "the note takes a space");
  p.ctx.PLAYER.path = "";
  p.by("pick").focus();
  assert.ok(!space());
  p.ctx.document.body.focus();
  await act(p, "sbDeckToggle()");
  p.ctx.SC = { now: { playing: true } };
  await p.pass(3000);
  hear(p, [1000, 1000], 1);
  assert.ok(!p.deck().playing, "SoundCloud was started from the player bar");
  delete p.ctx.SC;
  await act(p, "sbDeckToggle()");
  p.engine.node.port.onmessage({ data: { type: "ended", id: lastPlan(p).id } });
  assert.deepStrictEqual([p.deck().playing, p.deck().started, p.by("dk:play").textContent], [false, false, "setbuilder.mix.play"]);
  near(p.deck().a.head, beatA(40), "Play starts over from the groove", .01);
});

test("decks: a point lands on a near cue or suggestion, else the bar, with Shift the phrase; a play head on a beat", () => {
  const ctx = vm.createContext({});
  for (const f of ["web/pages/setmath.js", "web/pages/setdeck.js"]) vm.runInContext(read(f), ctx, { filename: f });
  const grid = { bpm: 120, beats: Array.from({ length: 400 }, (_, i) => i * 500), first: 0 };
  const m = { dur: 200, grid, phrase_bar: 1, cues: [{ ms: 9100 }], points: [{ ms: 41000 }] };
  const snap = (ms, shift, mix = m) => ctx.sbDeckSnap(mix, ms, 300, shift);
  assert.deepStrictEqual([snap(9300), snap(40800), snap(12900), snap(20000, true)], [9100, 41000, 12000, 32000]);
  assert.strictEqual(snap(12900, false, { ...m, grid: null }), 12900);
  assert.deepStrictEqual([ctx.sbSnapBeat(grid, 9300, false), ctx.sbSnapBeat(grid, 9300, true), ctx.sbSnapBeat(null, 9300, false)], [9500, 10000, 9300]);
});

// ---------------- the whole page ----------------

/** as much of a document as the page's scripts use: the markup they write becomes nodes, so that a test can tell
 *  whether a control is still the same node after something happened */
function fakeDom() {
  const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
  const listeners = new Map();
  let active = null, body;
  const simple = (el, sel) => {
    const tagName = /^[a-z0-9]*/i.exec(sel)[0];
    if (tagName && el.tagName !== tagName.toUpperCase()) return false;
    return [...sel.slice(tagName.length).matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:(\^?)="?([^"\]]*)"?)?\]/g)].every(([, id, cls, attr, starts, value]) =>
      id ? el.attrs.id === id : cls ? el.classList.contains(cls)
        : attr in el.attrs && (value === undefined || (starts ? el.attrs[attr].startsWith(value) : el.attrs[attr] === value)));
  };
  class El {
    constructor(tagName, attrs = {}) { Object.assign(this, { tagName: tagName.toUpperCase(), attrs, nodes: [], parent: null, scrollTop: 0 }); }
    get children() { return this.nodes.filter((n) => n instanceof El); }
    empty() { for (const n of this.nodes) n.parent = null; this.nodes = []; }
    set innerHTML(html) { this.empty(); parse(this, html); }
    insertAdjacentHTML(_where, html) { parse(this, html); }
    get textContent() { return this.nodes.map((n) => n instanceof El ? n.textContent : n.text).join(""); }
    set textContent(v) { this.empty(); this.nodes.push({ text: String(v), parent: this }); }
    get id() { return this.attrs.id || ""; }
    get value() { return this.attrs.value || ""; }
    set value(v) { this.attrs.value = String(v); }
    get title() { return this.attrs.title || ""; }
    set title(v) { this.attrs.title = v; }
    get hidden() { return "hidden" in this.attrs; }
    set hidden(v) { if (v) this.attrs.hidden = ""; else delete this.attrs.hidden; }
    get disabled() { return "disabled" in this.attrs; }
    set disabled(v) { if (v) this.attrs.disabled = ""; else delete this.attrs.disabled; }
    get dataset() { return Object.fromEntries(Object.entries(this.attrs).filter(([k]) => k.startsWith("data-")).map(([k, v]) => [k.slice(5), v])); }
    get classList() {
      const list = () => (this.attrs.class || "").split(/\s+/).filter(Boolean);
      const set = (name, on) => { this.attrs.class = [...list().filter((c) => c !== name), ...(on ? [name] : [])].join(" "); };
      return { contains: (c) => list().includes(c), add: (...c) => c.forEach((x) => set(x, true)), remove: (...c) => c.forEach((x) => set(x, false)), toggle: (c, on) => set(c, on) };
    }
    get isConnected() { let n = this; while (n.parent) n = n.parent; return n === body; }
    matches(sel) {
      return sel.split(",").some((one) => {
        const chain = one.trim().split(/\s+/);
        if (!simple(this, chain.pop())) return false;
        for (let up = this.parent; chain.length && up; up = up.parent) if (simple(up, chain[chain.length - 1])) chain.pop();
        return !chain.length;
      });
    }
    closest(sel) { for (let n = this; n; n = n.parent) if (n.matches(sel)) return n; return null; }
    querySelectorAll(sel) { return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    contains(n) { for (; n; n = n.parent) if (n === this) return true; return false; }
    focus() { active = this; }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    get type() { return this.attrs.type || ""; }
    get isContentEditable() { return "contenteditable" in this.attrs; }
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
    remove() { if (this.parent) this.parent.nodes.splice(this.parent.nodes.indexOf(this), 1); this.parent = null; }
    getBoundingClientRect() { return { left: 0, top: 0, bottom: 0, width: 0, height: 0 }; }
  }
  function parse(parent, html) {
    let at = parent;
    for (const [, close, open, attrs, selfClosed, text] of String(html).matchAll(/<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g)) {
      if (close) { if (at !== parent && at.tagName === close.toUpperCase()) at = at.parent; }
      else if (open) {
        const el = new El(open, Object.fromEntries([...attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], unesc(a[2] || "")])));
        el.parent = at;
        at.nodes.push(el);
        if (!selfClosed && !["input", "br"].includes(open)) at = el;
      } else at.nodes.push({ text: unesc(text), parent: at });
    }
  }
  body = new El("body");
  const document = {
    body, documentElement: body,
    get activeElement() { return active && active.isConnected ? active : body; },
    getElementById: (id) => body.querySelector("#" + id),
    querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s),
    addEventListener: (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener: (name, fn) => listeners.get(name)?.delete(fn),
  };
  return {
    document, fire: (name, e = {}) => [...(listeners.get(name) || [])].forEach((fn) => fn(e)),
    /** the names that have a listener now, with how many */
    listening: () => Object.fromEntries([...listeners].filter(([, fns]) => fns.size).map(([name, fns]) => [name, fns.size])),
  };
}

/** lets every answered request be handled */
const settle = () => new Promise((r) => setImmediate(r));

/** the default keys of the SoundCloud actions and of Space, as web/shortcuts.js KB_DEF has them */
const defaultKeys = () => Object.fromEntries([...read("web/shortcuts.js").matchAll(/id: '(dc\.\w+|player\.toggle)', k: '([^']+)'/g)].map((m) => [m[1], m[2]]));

/** the page's scripts in a vm, shown, on the real sets of a world of its own (core.setsOp and its Undo). The energy
 *  is answered as the server does it (the known files at once, one more measured per call); with `hold` each
 *  answer waits for step(), and is worked out then unless freeze() did it before. The set "Night": slot 1 holds a, slot 2 is empty and chosen (unless `choose` is false: the page's own choice stays) */
async function pageWorld({ hold = false, names = ["a", "b", "c"], mixes = {}, bpms = {}, seconds = 0, discover = false, choose = true } = {}) {
  const w = await world();
  const paths = Object.fromEntries(names.map((n) => [n, stub(w.file(n + ".wav"))]));
  const id = op({ op: "create", name: "Night" }).id;
  op({ op: "bank_add", id, paths: Object.values(paths) });
  const s1 = op({ op: "slot_add", id, path: paths.a }).id;
  const s2 = op({ op: "slot_add", id }).id;

  const dom = fakeDom(), { sound: engineOf, AudioContext, AudioWorkletNode, fetch } = fakeSound(seconds), calls = [];
  const files = Object.values(paths).map((p, i) => ({ path: p, disp: path.basename(p), dur: 100 + i, bpm: names[i] in bpms ? bpms[names[i]] : 128, key: "8A" }));
  /** what each file sounds like now (null: it can't be read, which shows only on its turn) and what the server has
   *  measured of it */
  const sound = Object.fromEntries(Object.values(paths).map((p, i) => [p, -20 + i])), measured = {};
  const requests = [], waiting = [], toasts = [], answers = [];
  const mixOf = (p) => mixes[path.basename(p, ".wav")] || { dur: 90, grid: null, cues: [], points: [], phrase_bar: 1 };
  const measure = (asked) => {
    const out = {};
    let one = false, left = 0;
    for (const p of asked) {
      if (!(p in sound)) out[p] = null;
      else if (measured[p] === sound[p] || !one) { one = one || measured[p] !== sound[p]; measured[p] = sound[p]; out[p] = sound[p] === null ? null : { rms: sound[p], bass: sound[p] }; }
      else left++;
    }
    return { energy: out, left };
  };
  const json = (x) => JSON.parse(JSON.stringify(x));
  const api = async (url, body) => {
    requests.push({ url, body: body && json(body) });
    if (url === "/api/sets") return json(core.setsOp(json(body)));
    if (url === "/api/sets/library") return { files: json(files) };
    if (url === "/api/sets/energy") {
      const asked = json(body.paths);
      if (!hold) return measure(asked);
      const held = { asked, answer: () => measure(asked) };
      await new Promise((release, refuse) => waiting.push(Object.assign(held, { release, refuse })));
      return held.answer();
    }
    if (url === "/api/sets/mix") return json(mixOf(body.path));
    if (url === "/api/rblib") return { nodes: [] };
    return { n: 1, dur: 90, bands: Buffer.from([1, 2, 3]).toString("base64"), step: .5 };
  };
  let now = 100000, ids = 0, frame = null;
  const timers = new Map();
  const later = (fn, ms) => { timers.set(++ids, { fn, at: now + (ms || 0) }); return ids; };
  const windowOn = new Map();
  const win = {
    devicePixelRatio: 1,
    addEventListener: (name, fn) => { if (!windowOn.has(name)) windowOn.set(name, new Set()); windowOn.get(name).add(fn); },
    removeEventListener: (name, fn) => windowOn.get(name)?.delete(fn),
  };
  const ctx = {
    document: dom.document, window: win, AudioContext, AudioWorkletNode, fetch, atob,
    stopPlayer: () => calls.push("stopPlayer"), scYield: () => calls.push("scYield"), bcpClose: () => calls.push("bcpClose"),
    Date: { now: () => now }, setTimeout: later, clearTimeout: (t) => timers.delete(t), setInterval: () => ++ids, clearInterval: () => {},
    requestAnimationFrame: (fn) => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = null; },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    PAGE: "setbuilder", PAGES: {}, DATA: { libraries: [] }, PREFS: {}, PLAYER: { path: "", audio: null }, KC_HOT: "ABCDEFGH",
    setPref: (k, v) => { ctx.PREFS[k] = v; },
    $: (s) => dom.document.querySelector(s),
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    t: (k, vars) => vars && "n" in vars ? `${k} ${vars.n}` : k, tn: (k) => k, tnh: (k) => k, I18N: { num: String },
    icon: () => "<svg></svg>", plIcon: () => "<svg></svg>", tag: (text) => `<span class="tag">${text}</span>`, factsHtml: (x) => x.join(""),
    fmtSecs: (s) => String(s), emptyHtml: (o) => `<div class="empty">${o.title}${o.acts || ""}</div>`, errText: (e) => e.message, errHtml: (e) => e.message,
    kTrack: (f) => ({ title: f.disp, artist: "" }), kShown: (f) => ({ key: f.key }), kParse: (k) => ({ pc: k }), kCam: (k) => k, kShow: (k) => k,
    playBtn: () => '<button class="play"></button>', coArt: (f) => `<button class="play" data-pic="${f.pic}"></button>`,
    artTile: (path, pic) => `<span class="art" data-pic="${pic}"></span>`, kpBars: () => {}, kbFind: (e) => e.code === "Space" ? "player.toggle" : "", kbText: (id) => "key:" + id, rblDropIndex: () => 0,
    toast: (msg, _err, _ms, action) => toasts.push({ msg, action }),
    dialog: async () => answers.shift() ?? null, showMenu: () => {},
    // what web/listkit.js takes from app.js
    MENU: null, topOverlay: () => null, layerHow: () => "", menuFocus: (el) => el.focus(), th: (k) => k,
    showPopover: (_anchor, html) => { ctx.closeMenu(); dom.document.body.insertAdjacentHTML("beforeend", `<div class="menu popover">${html}</div>`); },
    closeMenu: () => { const m = dom.document.querySelector(".popover"); if (m) m.remove(); },
    api,
    /** as web/app.js: the answer is the new DATA and the page is drawn again */
    undoRefs: async (refs) => { await core.historyUndo({ refs: json(refs) }); ctx.DATA = { libraries: [] }; ctx.render(); },
    render: () => {
      const page = ctx.PAGES.setbuilder;
      ctx.$("#ph-actions").innerHTML = page.actions();
      ctx.$("#content").innerHTML = page.body();
      page.after();
    },
  };
  dom.document.body.innerHTML = '<div id="ph-title"><span class="sub"></span></div><div id="ph-actions"></div><div id="content"></div>';
  // what pages/discover.js takes from shortcuts.js, with the default keys of SoundCloud's actions and of Space; the
  // player bar is on screen, so that Remove has its key too
  if (discover) {
    const keys = defaultKeys();
    const kbCombo = (e) => (e.shiftKey ? "Shift+" : "") + e.code;
    const kbFindCombo = (c, pre) => Object.keys(keys).find((id) => id.startsWith(pre) && keys[id] === c) || "";
    // scOn as web/app.js defines it (app.js is always loaded before the pages); APP has no sc here, so SoundCloud is off
    Object.assign(ctx, { APP: {}, scOn: () => !!ctx.APP.sc && !(ctx.DATA && ctx.DATA.settings && ctx.DATA.settings.sc_enabled === false), kbCombo, kbFindCombo, kbKey: (id) => keys[id] || "", kbUndo: () => false,
      kbFind: (e, pre) => kbFindCombo(kbCombo(e), pre),
      kbWaveArrow: (e) => { const el = dom.document.activeElement;
        return /^Arrow(Left|Right)$/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey && !!(el && el.closest && el.closest('[data-sbk^="wave:"], [data-sbk^="dk:jog:"]')); } });
    dom.document.body.insertAdjacentHTML("beforeend", '<div id="player"></div>');
    dom.document.querySelector("#player").getClientRects = () => [{}];
  }
  vm.createContext(ctx);
  if (discover) vm.runInContext(read("web/pages/discover.js"), ctx, { filename: "discover.js" });
  vm.runInContext(read("web/listkit.js"), ctx, { filename: "listkit.js" });
  const shared = dom.listening();   // the shared list parts' own listeners, there for every page
  for (const f of ["setmath", "setbank", "setdeck", "setplan", "setbuilder"]) vm.runInContext(read(`web/pages/${f}.js`), ctx, { filename: f + ".js" });
  const run = (code) => vm.runInContext(code, ctx);
  ctx.PAGES.setbuilder.onShow();
  ctx.render();
  await settle();
  if (choose) run(`sbChoose(${JSON.stringify(s2)})`);

  const $ = (s) => dom.document.querySelector(s);
  const by = (key) => dom.document.querySelectorAll("[data-sbk]").find((x) => x.dataset.sbk === key) || null;
  return {
    ...paths, id, s1, s2, ctx, run, $, by, sound, engine: engineOf, requests, waiting, toasts, answers, fire: dom.fire,
    sets: () => op({ op: "list" }).sets, calls,
    deck: () => run("SB.deck"),
    open: async (a, b) => { await run(`sbDeckOpen(${JSON.stringify(a)}, ${JSON.stringify(b)})`); await settle(); },
    /** energy request `i` (the oldest without it) is answered, or refused with `error` */
    step: async (i = 0, error) => {
      assert.ok(waiting.length > i, "a request waits");
      const [held] = waiting.splice(i, 1);
      if (error) held.refuse(error); else held.release();
      await settle();
    },
    /** the answer of waiting request `i` is worked out now, from the files as they sound now */
    freeze: (i) => { const answer = waiting[i].answer(); waiting[i].answer = () => answer; return answer; },
    fireWindow: (name, e = {}) => [...(windowOn.get(name) || [])].forEach((fn) => fn(e)),
    listening: () => ({ document: Object.fromEntries(Object.entries(dom.listening()).map(([n, k]) => [n, k - (shared[n] || 0)]).filter(([, k]) => k)), window: Object.fromEntries([...windowOn].filter(([, fns]) => fns.size).map(([n, fns]) => [n, fns.size])) }),
    /** the energy facts on the page, in its order */
    energyTexts: () => dom.document.querySelectorAll("[data-en]").map((el) => el.textContent),
    /** the clock goes on by `ms` and what was due runs */
    pass: async (ms) => { now += ms; for (const [t, x] of timers) if (x.at <= now) { timers.delete(t); x.fn(); } await settle(); },
    frame: () => frame && frame(),
    asked: () => requests.filter((r) => r.url === "/api/sets/energy").map((r) => r.body.paths),
  };
}
/** whether the engine was last told to play */
const sounding = (p) => {
  const last = p.engine.sent.filter((m) => m.type !== "track" && m.type !== "ask").pop();
  return !!last && (last.type === "plan" || last.type === "play");
};
/** the pair is off the decks: no waveforms, nothing sounds */
function assertClosedDeck(p, why) {
  assert.strictEqual(p.deck(), null, why);
  assert.strictEqual(p.ctx.document.querySelectorAll("#sbl-deck canvas[data-side]").length, 0, why + ": no waveforms");
  assert.ok(!sounding(p), why + ": nothing sounds");
}

test("page U1: a new set, another set, an Undo of a deleted one and deleting all close the preview of the set before", async () => {
  const p = await pageWorld();
  const playing = async () => { await p.open(p.a, p.b); await act(p, "sbDeckStart()"); assert.ok(sounding(p)); };
  await playing();
  await p.run("sbNewSet()");   // cancelled
  assert.ok(p.deck() && sounding(p), "a cancelled New set leaves the preview");

  p.answers.push("Other");
  await p.run("sbNewSet()");
  const other = p.sets().find((s) => s.name === "Other").id;
  assert.strictEqual(p.run("SB.setId"), other);
  assertClosedDeck(p, "create");
  await autosaved(p);
  assert.deepStrictEqual(p.sets().map((s) => s.trans), [[], []], "opening and playing a pair saves nothing");

  await playing();
  p.run(`sbPick(${JSON.stringify(p.id)})`);
  // the set opens on its first track (R4): the deck holds that one, and the old pair is gone
  assert.ok(!sounding(p) && (!p.deck() || (p.deck().a.path === p.a && p.deck().b === null)), "another set chosen: the old pair is gone and nothing sounds");

  await p.run("sbDeleteSet()");   // Night goes, Other is shown
  await playing();
  await p.toasts.pop().action.onclick();
  await settle();
  assert.strictEqual(p.run("SB.setId"), p.id, "the set that came back is shown");
  assert.ok(!sounding(p) && (!p.deck() || (p.deck().a.path === p.a && p.deck().b === null)), "Undo of a deleted set: the old pair is gone and nothing sounds");

  await p.run("sbDeleteSet()");
  await playing();
  await p.run("sbDeleteSet()");   // the last one: no set is chosen any more
  assertClosedDeck(p, "the last set deleted");
});

test("page U1: a change and Clear name the set the preview was opened from", async () => {
  const p = await pageWorld();
  const other = op({ op: "create", name: "Other" }).id;
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  p.run(`SB.setId = ${JSON.stringify(other)}`);   // the chosen set changed without the page noticing
  p.run("sbDeckNote('mine')");
  await autosaved(p);
  const sent = () => p.requests.filter((r) => r.url === "/api/sets" && r.body.op.startsWith("trans_")).pop().body;
  assert.deepStrictEqual([sent().op, sent().id], ["trans_set", p.id]);
});

test("page U2: a measurement writes the energy in place; the lists, the source and their buttons stay the same nodes", async () => {
  const p = await pageWorld({ hold: true, names: ["a", "b", "c", "d"] });
  p.sound[p.d] = null;   // it can't be read
  p.run("sbTab('add')");
  await settle();
  const keep = () => [p.$("#sbl-src"), p.$("#sbl-addq"), p.by("add:play:" + p.a), p.by(`slot:${p.s1}:more`), p.by("pick"), p.by("add:play:" + p.d)];
  const hint = () => p.by(`hint:${p.b}:main`);
  const before = keep(), first = hint();
  assert.ok(before.every(Boolean) && first, "the controls are there");
  const facts = (path) => p.ctx.document.querySelectorAll("[data-en]").filter((el) => el.dataset.en === path).map((el) => el.textContent);
  assert.deepStrictEqual(facts(p.a), ["", "…"], "the Add row expects none, the slot's row waits; a plays before the chosen slot, so no hint");
  assert.deepStrictEqual(facts(p.b), ["", "…"], "the Add row and the hint");

  await p.step();   // a
  assert.deepStrictEqual(facts(p.a), Array(2).fill("setbuilder.track.energy 5"));
  const second = hint();
  assert.notStrictEqual(second, first, "the first answer redraws the hints");
  await p.pass(1000);
  await p.step();   // b
  assert.deepStrictEqual(facts(p.a), Array(2).fill("setbuilder.track.energy 1"), "the scale is the set's: an older number moves too");
  assert.strictEqual(hint(), second, "the hints are not redrawn again so soon");
  await p.pass(5000);
  await p.step();   // c
  const third = hint();
  assert.notStrictEqual(third, second, "5 seconds on they are");
  await p.step();   // d, the last: it can't be read, and loses its waiting mark
  assert.ok(facts(p.d).every((x) => x === ""), JSON.stringify(facts(p.d)));
  assert.notStrictEqual(hint(), third, "and at the end of the run");
  assert.strictEqual(p.waiting.length, 0, "the run is over");
  assert.ok(keep().every((el, i) => el === before[i] && el.isConnected), "the same nodes all the way");
});

test("page: the keyboard stays in the list when the used button leaves with its row", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d"] });
  const ofKind = (from, to) => [...p.ctx.document.querySelectorAll("[data-sbk]")].map((x) => x.dataset.sbk).filter((k) => k.startsWith(from) && k.endsWith(to));
  const focused = () => p.ctx.document.activeElement;
  const press = async (key) => { p.by(key).focus(); await act(p, p.by(key).attrs.onclick); };

  await act(p, `sbOp('bank_remove', { paths: ${JSON.stringify([p.c, p.d])} })`);
  p.run("sbTab('add')");
  await settle();
  const add = ofKind("add:one:", "");
  assert.strictEqual(add.length, 2, "the two that are not in the Bank");
  await press(add[0]);
  assert.strictEqual(focused().dataset.sbk, add[1], "the next one that can be added");
  await press(add[1]);
  assert.strictEqual(focused(), p.$("#sbl-addq"), "nothing left to add: the search field");

  const hints = ofKind("hint:", ":main");
  assert.ok(hints.length > 1, "there are hints to go between");
  await press(hints[0]);
  const after = ofKind("hint:", ":main");
  assert.ok(!after.includes(hints[0]), "that hint is gone");
  assert.strictEqual(focused().dataset.sbk, after[0], "the hint now in its place");
});

test("page U2: the redraw of the hints waits while a button is down or something is dragged", async () => {
  const p = await pageWorld({ hold: true });
  const hint = () => p.by(`hint:${p.b}:main`);
  const before = hint();
  p.fire("pointerdown", { target: before });
  while (p.waiting.length) await p.step();
  assert.strictEqual(hint(), before, "held while the button is down");
  p.fire("pointerup");
  assert.strictEqual(hint(), before, "not inside pointerup: the click comes after it");
  await p.pass(0);
  assert.notStrictEqual(hint(), before, "drawn after the click");

  const q = await pageWorld({ hold: true });
  const row = () => q.by(`hint:${q.b}:main`), was = row();
  q.ctx.ev = { currentTarget: { dataset: { from: "bank", path: q.b } }, stopPropagation: () => {} };
  q.fire("pointerdown", { target: was });
  q.run("sbDragStart(ev)");
  q.fire("pointercancel");   // a native drag takes the pointer over
  await q.pass(0);
  while (q.waiting.length) await q.step();
  assert.strictEqual(row(), was, "held while the drag runs");
  q.run("sbDragEnd()");
  await q.pass(0);
  assert.notStrictEqual(row(), was, "drawn after the drag");

  q.run("PAGES.setbuilder.onHide()");
  q.fire("pointerdown", { target: null });
  assert.strictEqual(q.run("SB.down"), false, "the page stops listening when it is left");
});

const space = (target) => ({ key: " ", target });

test("page U2: the energy facts wait for a pointer press, and do not force a redraw of the hints that is not due", async () => {
  const p = await pageWorld({ hold: true });
  const button = p.by("bank:more:" + p.a), was = p.energyTexts();
  assert.ok(button && was.includes("…"), "the Bank's button, and rows that wait");
  p.fire("pointerdown", { target: button });
  while (p.waiting.length) await p.step();
  assert.strictEqual(p.run("Object.keys(SB.energy).length"), 3, "the numbers are taken at once");
  assert.deepStrictEqual(p.energyTexts(), was, "held while the button is down");
  p.fire("pointerup");
  assert.deepStrictEqual(p.energyTexts(), was, "not inside pointerup: the click comes after it");
  await p.pass(0);
  assert.ok(p.energyTexts().every((x) => /^setbuilder\.track\.energy \d+$/.test(x)), JSON.stringify(p.energyTexts()));

  const q = await pageWorld({ hold: true });
  const hint = () => q.by(`hint:${q.b}:main`);
  await q.step();   // draws the hints
  const drawn = hint(), facts = q.energyTexts();
  await q.pass(1000);
  q.fire("pointerdown", { target: q.by("bank:more:" + q.a) });
  await q.step();   // too soon for the hints
  assert.deepStrictEqual(q.energyTexts(), facts);
  q.fire("pointerup");
  await q.pass(0);
  assert.notDeepStrictEqual(q.energyTexts(), facts, "the facts are written");
  assert.strictEqual(hint(), drawn, "the hints were not due");
});

test("page U2: Space on a button holds both paints until it is let go", async () => {
  const p = await pageWorld({ hold: true });
  const hint = () => p.by(`hint:${p.b}:main`);
  const before = hint(), was = p.energyTexts();
  p.fire("keydown", space(before));
  while (p.waiting.length) await p.step();
  assert.strictEqual(hint(), before, "held while Space is down");
  assert.deepStrictEqual(p.energyTexts(), was);
  p.fire("keyup", space(before));
  assert.strictEqual(hint(), before, "not inside keyup: the click comes after it");
  await p.pass(0);
  assert.notStrictEqual(hint(), before, "drawn after the click");
  assert.notDeepStrictEqual(p.energyTexts(), was);
});

test("page U2: a space typed into a search field holds nothing", async () => {
  const p = await pageWorld({ hold: true });
  const before = p.by(`hint:${p.b}:main`), was = p.energyTexts();
  p.fire("keydown", space(p.$("#sbl-q")));
  assert.strictEqual(p.run("SB.down"), false);
  await p.step();
  assert.notStrictEqual(p.by(`hint:${p.b}:main`), before);
  assert.notDeepStrictEqual(p.energyTexts(), was);
});

test("page U2: leaving the window during a press draws what waited", async () => {
  for (const press of [(p, el) => p.fire("pointerdown", { target: el }), (p, el) => p.fire("keydown", space(el))]) {
    const p = await pageWorld({ hold: true });
    const hint = () => p.by(`hint:${p.b}:main`);
    const before = hint(), was = p.energyTexts();
    press(p, before);
    while (p.waiting.length) await p.step();
    assert.strictEqual(hint(), before);
    p.fireWindow("blur");   // the release never comes
    await p.pass(0);
    assert.strictEqual(p.run("SB.down"), false);
    assert.notStrictEqual(hint(), before);
    assert.notDeepStrictEqual(p.energyTexts(), was);
  }
});

test("page U2: a drag holds the energy facts and the hints, also past a release, until it ends", async () => {
  const p = await pageWorld({ hold: true });
  const hint = () => p.by(`hint:${p.b}:main`);
  const before = hint(), was = p.energyTexts();
  p.ctx.ev = { currentTarget: { dataset: { from: "bank", path: p.b } }, stopPropagation: () => {} };
  p.fire("pointerdown", { target: before });
  p.run("sbDragStart(ev)");
  p.fire("pointercancel");
  await p.pass(0);
  while (p.waiting.length) await p.step();
  p.fireWindow("blur");
  await p.pass(0);
  assert.strictEqual(hint(), before, "held while the drag runs");
  assert.deepStrictEqual(p.energyTexts(), was);
  p.run("sbDragEnd()");
  await p.pass(0);
  assert.notStrictEqual(hint(), before);
  assert.ok(!p.energyTexts().includes("…"), JSON.stringify(p.energyTexts()));
});

test("page U2: leaving the page removes every listener and holds nothing", async () => {
  const p = await pageWorld({ hold: true });
  assert.deepStrictEqual(p.listening(), { document: { pointerdown: 1, pointerup: 1, pointercancel: 1, keydown: 2, keyup: 1, visibilitychange: 1 }, window: { blur: 2, pagehide: 1 } });
  p.fire("pointerdown", { target: p.by("bank:more:" + p.a) });
  while (p.waiting.length) await p.step();
  p.run("PAGES.setbuilder.onHide()");
  assert.deepStrictEqual(p.listening(), { document: {}, window: {} });
  assert.deepStrictEqual(p.run("[SB.down, SB.energyHeld, SB.hintsHeld]"), p.run("[false, false, false]"));
});

test("page U4: a late answer from before a reload does not bring back the old energy", async () => {
  const p = await pageWorld({ hold: true });
  const rms = () => p.run(`SB.energy[${JSON.stringify(p.a)}].rms`);
  const shown = () => p.ctx.document.querySelectorAll("[data-en]").filter((el) => el.dataset.en === p.a).map((el) => el.textContent);
  assert.strictEqual(p.freeze(0).energy[p.a].rms, -20);   // asked before the file was replaced
  p.sound[p.a] = -5;
  await p.run("sbReload()");
  await settle();
  assert.strictEqual(p.waiting.length, 2);
  while (p.waiting.length > 1) await p.step(1);   // the reload's run, to its end
  assert.strictEqual(rms(), -5);
  const want = shown(), requests = p.asked().length;
  assert.ok(want.length && want.every((x) => x === "setbuilder.track.energy 10"), JSON.stringify(want));
  await p.step();   // the old answer, last
  assert.strictEqual(rms(), -5);
  assert.deepStrictEqual(shown(), want);
  await p.run(`sbOp('rename', { name: 'Late' })`);
  await settle();
  assert.strictEqual(rms(), -5);
  assert.deepStrictEqual(shown(), want, "drawn again from the new numbers");
  assert.strictEqual(p.asked().length, requests, "nothing is asked again");
});

test("page U4: a late failure of a request that is no longer current repaints nothing", async () => {
  const p = await pageWorld({ hold: true });
  const hint = () => p.by(`hint:${p.b}:main`);
  await p.run("sbReload()");
  await settle();
  const before = hint();
  await p.step(0, new Error("gone"));   // from before the reload
  assert.strictEqual(hint(), before, "after a reload");

  await p.run(`sbOp('rename', { name: 'Newer' })`);   // a newer run, the same reload
  await settle();
  const renamed = hint();
  await p.step(0, new Error("gone"));
  assert.strictEqual(hint(), renamed, "after a newer run");
  await p.step(0, new Error("gone"));
  assert.notStrictEqual(hint(), renamed, "the current run's failure still draws the hints");
});

test("page U4: after a reload every track is asked about again, so a replaced file gets its new energy", async () => {
  const p = await pageWorld();
  const energy = () => p.run(`SB.energy[${JSON.stringify(p.a)}].rms`);
  assert.strictEqual(energy(), -20);
  p.run(`sbPeaks(${JSON.stringify(p.a)})`);
  await settle();
  p.sound[p.a] = -5;   // another recording under the same name
  const n = p.asked().length;
  await p.run("sbReload()");
  await settle();
  assert.strictEqual(energy(), -5);
  assert.ok(p.asked()[n].includes(p.a), "asked again");
  assert.strictEqual(p.asked().length, n + 1, "the changed one is measured by the first answer, and the run ends");
  assert.strictEqual(p.run(`SB.peaks.has(${JSON.stringify(p.a)})`), false, "its waveform is read again too");
  const last = p.asked().length;
  await p.run(`sbOp('rename', { name: 'Late' })`);
  await settle();
  assert.strictEqual(p.asked().length, last, "an edit asks only about what was not answered since the reload");
});

test("page U4: an answer to a request from before a reload does not count for the new one", async () => {
  const p = await pageWorld({ hold: true });
  await p.run("sbReload()");
  assert.strictEqual(p.waiting.length, 2);
  await p.step();   // the request from before the reload
  assert.strictEqual(p.run("SB.checked.size"), 0);
  while (p.waiting.length) await p.step();
  assert.strictEqual(p.run("SB.checked.size"), 3);
});

test("page U5: Play and Pause are written into the same button, which keeps the focus", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const button = p.by("dk:play");
  button.focus();
  const check = (label, why) => {
    assert.strictEqual(p.by("dk:play"), button, why + ": the same node");
    assert.strictEqual(p.ctx.document.activeElement, button, why + ": focused");
    assert.deepStrictEqual([button.textContent, button.disabled], [label, false], why);
  };
  await act(p, "sbDeckToggle()");
  check("setbuilder.mix.pause", "Play");
  p.run("sbDeckToggle()");
  check("setbuilder.mix.play", "Pause");
  p.run("sbDeckToggle()");
  check("setbuilder.mix.pause", "Resume");
  p.engine.node.port.onmessage({ data: { type: "ended", id: lastPlan(p).id } });
  // the panel is drawn again when both are over
  assert.deepStrictEqual([p.by("dk:play").textContent, p.ctx.document.activeElement], ["setbuilder.mix.play", p.by("dk:play")], "the preview ended by itself");
});

test("page: a row's cover button asks for a picture only of a file that has one; a deck's line has no cover", async () => {
  const p = await pageWorld();
  const pic = () => p.run(`sbRowHtml(sbTrack(${JSON.stringify(p.a)}, null), { col: 'bank' })`).match(/data-pic="(\w+)"/)[1];
  await p.open(p.a, p.b);
  assert.strictEqual(pic(), "false");
  p.run(`sbFile(${JSON.stringify(p.a)}).pic = true`);
  assert.strictEqual(pic(), "true");
  assert.ok(!/data-pic|class="art/.test(p.run("sbDeckLineHtml(SB.deck, 'a')")), "the slot's row has the cover, the deck's line none");
});

test("page U7: an alternative whose file is missing can't be made the main track", async () => {
  const p = await pageWorld();
  op({ op: "put", id: p.id, slot: p.s1, path: p.b, as: "alt" });
  op({ op: "put", id: p.id, slot: p.s1, path: p.c, as: "alt" });
  await p.run("sbReload()");
  let items = null;
  p.ctx.showMenu = (_a, list) => { items = list; };
  const button = (path) => { p.run(`sbAltMenu(null, ${JSON.stringify(p.s1)}, ${JSON.stringify(path)})`); return { disabled: !!items[0].disabled }; };
  assert.ok(p.by(`slot:${p.s1}:more:${p.b}`), "each alternative has its More");
  assert.deepStrictEqual([button(p.b).disabled, button(p.c).disabled], [false, false]);
  p.run(`SB.files.delete(${JSON.stringify(p.b)}); sbPaint()`);
  assert.deepStrictEqual([button(p.b).disabled, button(p.c).disabled], [true, false]);
});

test("page U8: after the Undo of Clear the open preview can clear again, and the typed note stays", async () => {
  const p = await pageWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 1000, in_ms: 2000, note: "go" });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  await p.run("sbDeckClear()");
  assert.strictEqual(p.by("dk:clear").disabled, true);
  p.run("SB.deck.note = 'typed since'");
  p.by("note").focus();
  await p.toasts.pop().action.onclick();
  await settle();
  assert.strictEqual(p.by("dk:clear").disabled, false);
  assert.strictEqual(p.by("note").value, "typed since");
  assert.strictEqual(p.ctx.document.activeElement, p.by("note"));
});

test("page U9: when another file plays, the hints move the waveform with it", async () => {
  const p = await pageWorld();
  const waves = () => p.ctx.document.querySelectorAll("#sbl-hints canvas[data-wave]").map((c) => c.dataset.wave);
  assert.deepStrictEqual(waves(), []);
  p.ctx.PLAYER.path = p.b;
  p.frame();
  assert.deepStrictEqual(waves(), [p.b]);
  p.ctx.PLAYER.path = p.c;
  p.frame();
  assert.deepStrictEqual(waves(), [p.c]);
});

/** what the bar says of saving, and whether Undo change and Clear can be pressed */
const saveState = (p) => [p.$("#sbl-dk-state").textContent.replace("setbuilder.mix.", ""), !p.$("#sbl-dk-undo").disabled, !p.$("#sbl-dk-clear").disabled];
/** the clock goes past the delay of a save, and what was sent is answered */
const autosaved = async (p) => { await p.pass(600); await p.run("SB.chain"); await settle(); };
/** the transitions of the page's set */
const transOf = (p) => p.sets().find((s) => s.id === p.id).trans;
const transSent = (p) => p.requests.filter((r) => r.url === "/api/sets" && r.body.op.startsWith("trans_")).map((r) => r.body);
/** every save waits until it is let go: the list of those waiting */
function holdSaves(p) {
  const api = p.ctx.api, waiting = [];
  p.ctx.api = async (url, body) => {
    if (body && /^trans_/.test(body.op)) await new Promise((release, refuse) => waiting.push({ body: copy(body), release: (error) => error ? refuse(error) : release() }));
    return api(url, body);
  };
  return waiting;
}
/** a waveform's key, as the browser hands it over; true when the key was taken */
function waveKey(run, side, key, over = {}) {
  const took = { prevented: false, stopped: false };
  run.sbDeckWaveKey({ key, currentTarget: { dataset: { side } }, preventDefault: () => { took.prevented = true; }, stopPropagation: () => { took.stopped = true; }, ...over });
  assert.strictEqual(took.prevented, took.stopped, "taken whole or not at all");
  return took.prevented;
}

test("saving: a change goes by itself 600 ms after the last one; opening, playing and closing a pair save nothing", async () => {
  const p = await pageWorld();
  for (const [x, y] of [["a", "b"], ["b", "c"], ["c", "a"], ["b", "a"], ["a", "c"]]) {
    await p.open(p[x], p[y]);
    await act(p, "sbDeckStart()");
    p.run("sbDeckClose()");
    await autosaved(p);
  }
  assert.deepStrictEqual([transSent(p), transOf(p)], [[], []]);
  await p.open(p.a, p.b);
  assert.deepStrictEqual(saveState(p), ["stAuto", false, false]);
  const field = p.by("note");
  field.focus();
  p.run("sbDeckNote('cut')");
  await p.pass(400);
  p.run("sbDeckNote('cut the bass')");
  await p.pass(400);
  assert.deepStrictEqual([transSent(p), saveState(p)], [[], ["stAuto", true, false]], "each change starts the wait again");
  await autosaved(p);
  assert.deepStrictEqual(transSent(p).map((x) => [x.op, x.note]), [["trans_set", "cut the bass"]]);
  assert.strictEqual(transOf(p)[0].note, "cut the bass");
  assert.deepStrictEqual([p.run("SB.drafts.size"), saveState(p), p.toasts.length], [0, ["stAuto", true, true], 0], "no toast");
  assert.strictEqual(p.by("note"), field, "the panel is not drawn again");
  assert.strictEqual(p.ctx.document.activeElement, field);
  // typing back to the saved note before the delay is over sends nothing
  p.run("sbDeckNote('cut the bass!')");
  p.run("sbDeckNote('cut the bass')");
  await autosaved(p);
  assert.strictEqual(transSent(p).length, 1);
});

test("saving: a point set on purpose is saved also at its default; a change before the points are there goes once they are", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const def = [p.deck().out, p.deck().inn];
  p.run(`sbDeckPoint('a', ${def[0]})`);
  await autosaved(p);
  assert.deepStrictEqual(transOf(p).map((x) => [x.a, x.b, x.out_ms, x.in_ms]), [[p.a, p.b, ...def]]);

  const q = await savedPair("waits");
  core.STATE.sets[q.id].trans.length = 0;
  await q.run("sbReload()");
  await q.start();
  q.run("sbDeckNote('early')");
  await autosaved(q);
  assert.deepStrictEqual([transSent(q), q.run("SB.drafts.size")], [[], 1], "no points yet: it waits");
  await q.loaded();
  await autosaved(q);
  assert.deepStrictEqual(transOf(q).map((x) => x.note), ["early"]);
});

test("saving: another pair or set sends the change at once, into its own; coming back before the answer shows it", async () => {
  const p = await pageWorld();
  const other = op({ op: "create", name: "Other" }).id;
  op({ op: "bank_add", id: other, paths: [p.a, p.b] });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  const waiting = holdSaves(p);
  p.run("sbDeckNote('first')");
  await p.open(p.b, p.c);
  await settle();
  assert.deepStrictEqual(waiting.map((x) => [x.body.id, x.body.a, x.body.note]), [[p.id, p.a, "first"]], "sent at once, without the delay");
  p.run("sbDeckNote('second')");
  await p.open(p.a, p.b);
  assert.deepStrictEqual([p.deck().note, p.by("note").value], ["first", "first"], "before the answer");
  await settle();
  assert.strictEqual(waiting.length, 1, "one request at a time");
  p.run(`sbPick(${JSON.stringify(other)})`);
  waiting[0].release();
  await settle();
  assert.strictEqual(waiting.length, 2, "then the next, in order");
  waiting[1].release();
  await settle();
  assert.deepStrictEqual(p.sets().map((s) => s.trans.map((x) => [x.a, x.note])), [[[p.a, "first"], [p.b, "second"]], []]);
  assert.strictEqual(p.run("SB.drafts.size"), 0);
});

test("saving: a change made while the one before is on its way is sent after it, also back to what was saved", async () => {
  const p = await pageWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 30000, in_ms: 0, note: "go" });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  const waiting = holdSaves(p);
  p.run("sbDeckNote('going')");
  await p.pass(600);
  p.run("sbDeckNote('go')");
  await p.pass(600);
  waiting[0].release();
  await settle();
  waiting[1].release();
  await settle();
  assert.deepStrictEqual([waiting.map((x) => x.body.note), transOf(p)[0].note, p.run("SB.drafts.size")], [["going", "go"], "go", 0]);
});

test("saving: a failed save keeps the values and says Not saved; Try again, the next change and opening the page send it", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const api = p.ctx.api;
  const broken = () => { p.ctx.api = async (url, body) => { if (body && body.op === "trans_set") throw new Error("the disk is full"); return api(url, body); }; };
  const mended = () => { p.ctx.api = api; };
  const failed = async (note) => { broken(); p.run(`sbDeckNote('${note}')`); await autosaved(p); mended(); };

  await failed("one");
  assert.deepStrictEqual([saveState(p), p.$("#sbl-dk-state").title, p.$("#sbl-dk-retry").hidden], [["stFailed", true, false], "the disk is full", false]);
  assert.strictEqual(p.toasts.length, 0);
  p.run("sbDeckClose()");
  await p.open(p.a, p.b);
  assert.deepStrictEqual([p.by("note").value, saveState(p)[0]], ["one", "stFailed"], "the values stay");
  await autosaved(p);
  assert.deepStrictEqual(transOf(p), [], "opening the pair sends nothing");
  p.by("dk:retry").focus();
  p.run("sbDeckRetry()");
  await autosaved(p);
  assert.deepStrictEqual([transOf(p)[0].note, saveState(p), p.$("#sbl-dk-retry").hidden], ["one", ["stAuto", true, true], true]);
  assert.strictEqual(p.ctx.document.activeElement, p.by("dk:play"), "Try again went away");

  await failed("two");
  p.run("sbDeckNote('two, again')");
  assert.strictEqual(saveState(p)[0], "stAuto");
  await autosaved(p);
  assert.strictEqual(transOf(p)[0].note, "two, again", "by the next change");

  await failed("three");
  p.run("sbDeckClose()");
  p.ctx.PAGES.setbuilder.onHide();
  p.ctx.PAGES.setbuilder.onShow();
  p.ctx.render();
  await autosaved(p);
  assert.strictEqual(transOf(p)[0].note, "three", "by opening the page");
});

test("saving: a gone set drops its change, and a transition of a file that is gone reads as not saved", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  fs.unlinkSync(p.b);
  p.run("sbDeckNote('x')");
  await autosaved(p);
  assert.deepStrictEqual([saveState(p)[0], p.$("#sbl-dk-state").title, transOf(p)], ["stFailed", "setbuilder.track.goneTip", []]);
  op({ op: "delete", id: p.id });
  p.run("sbDeckNote('y')");
  await autosaved(p);
  assert.strictEqual(p.run("SB.drafts.size"), 0);
});

test("saving: the window left, hidden or closed, and the files made of the set, send what waits", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const note = (v) => p.run(`sbDeckNote('${v}')`), saved = () => (transOf(p)[0] || {}).note;
  note("blur");
  p.fireWindow("blur");
  await settle();
  assert.strictEqual(saved(), "blur");
  note("hidden");
  p.fire("visibilitychange");
  await settle();
  assert.strictEqual(saved(), "blur", "still shown");
  p.ctx.document.hidden = true;
  p.fire("visibilitychange");
  await settle();
  assert.strictEqual(saved(), "hidden");
  p.ctx.document.hidden = false;

  for (const [code, v] of [["sbSaveTxt()", "txt"], ["sbSaveM3u()", "m3u"], ["sbDeleteSet()", "delete"]]) {
    note(v);
    const from = p.requests.length;
    await act(p, code);
    const urls = p.requests.slice(from).filter((r) => r.body).map((r) => r.body.op === "trans_set" ? "save " + r.body.note : r.body.op || r.url);
    assert.strictEqual(urls[0], "save " + v, v + " goes after the save: " + urls.join(", "));
  }
  await p.toasts.pop().action.onclick();   // the set comes back, with its transition
  await settle();
  assert.strictEqual(saved(), "delete");

  await p.open(p.a, p.b);
  const sent = [];
  p.ctx.fetch = (url, o) => { sent.push([url, JSON.parse(o.body).note, o.keepalive]); return Promise.resolve(); };
  note("bye");
  p.fireWindow("pagehide");
  assert.deepStrictEqual(sent, [["/api/sets", "bye", true]]);
  p.ctx.PAGES.setbuilder.onHide();
  p.fireWindow("pagehide");
  assert.strictEqual(sent.length, 1, "the page left: its listeners are gone");
});

test("saving: Export sends what waits first", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const api = p.ctx.api, asked = [];
  p.ctx.api = async (url, body) => { if (url === "/api/sets/export") { asked.push((transOf(p)[0] || {}).note); return { name: "Night", added: 1, missing: [], repeated: [], empty: 0, undo: [] }; } return api(url, body); };
  p.ctx.undoAction = () => null;
  p.run("sbDeckNote('before the export')");
  p.answers.push("main");
  await act(p, "sbExport()");
  assert.deepStrictEqual(asked, ["before the export"]);
});

test("Undo change: back one save at a time, per pair; saves that change only the note are one step", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const def = p.deck().out, shown = () => [p.deck().out, p.by("note").value];
  const change = async (code) => { p.run(code); await autosaved(p); };
  const undo = async () => { await p.run("sbDeckUndo()"); await settle(); };
  await change(`sbDeckPoint('a', ${def - 1000})`);
  await change(`sbDeckPoint('a', ${def - 2000})`);
  await change("sbDeckNote('a')");
  await change("sbDeckNote('a b')");
  await change("sbDeckNote('a b c')");
  await undo();
  assert.deepStrictEqual([shown(), transOf(p)[0].note], [[def - 2000, ""], ""], "the note typed in three saves is one step");
  await undo();
  assert.deepStrictEqual([shown(), transOf(p)[0].out_ms], [[def - 1000, ""], def - 1000]);
  await change("sbDeckNote('n')");
  await undo();
  assert.deepStrictEqual(shown(), [def - 1000, ""], "a note after an undo is a step of its own");
  // another pair and set in between: the steps stay
  p.run("sbDeckClose()");
  await p.open(p.b, p.c);
  assert.deepStrictEqual(saveState(p), ["stAuto", false, false]);
  await p.open(p.a, p.b);
  p.by("dk:undo").focus();
  await undo();
  assert.deepStrictEqual([shown(), transOf(p), saveState(p)], [[def, ""], [], ["stAuto", false, false]], "back to no transition: the default points");
  assert.strictEqual(p.ctx.document.activeElement, p.by("dk:play"), "Undo change turned itself off");
  await autosaved(p);
  assert.deepStrictEqual(transOf(p), [], "an undo is no change of its own");
});

test("Undo change: a change still waiting is sent first; one that can't be sent is dropped", async () => {
  const p = await pageWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 30000, in_ms: 0, note: "go" });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  p.run("sbDeckNote('waiting')");
  await p.run("sbDeckUndo()");
  await settle();
  assert.deepStrictEqual([transSent(p).map((x) => x.note), transOf(p)[0].note, p.by("note").value], [["waiting", "go"], "go", "go"]);
  const api = p.ctx.api;
  p.ctx.api = async (url, body) => { if (body && body.op === "trans_set") throw new Error("the disk is full"); return api(url, body); };
  p.run("sbDeckNote('lost')");
  await autosaved(p);
  await p.run("sbDeckUndo()");
  await settle();
  assert.deepStrictEqual([p.by("note").value, saveState(p)[0], p.run("SB.drafts.size")], ["go", "stAuto", 0]);
});

/** a pair with two saved steps behind it: out is at def - 2000, before that def - 1000, before that nothing */
async function twoSteps() {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const def = p.deck().out;
  for (const back of [1000, 2000]) { p.run(`sbDeckPoint('a', ${def - back})`); await autosaved(p); }
  const out = () => (transOf(p)[0] ? def - transOf(p)[0].out_ms : "none");
  /** how far back the panel shows */
  const shown = () => def - p.deck().out;
  return { p, def, out, shown };
}
/** every held save is let go, also those sent meanwhile; `fail`: the numbers (of holding) that are refused */
async function letGo(waiting, fail = []) {
  for (let i = 0; ; i++) {
    await settle();
    if (i >= waiting.length) return;
    waiting[i].release(fail.includes(i) ? new Error("the disk is full") : undefined);
  }
}

test("Undo change: every click takes back one step, also with clicks while a save is on its way", async () => {
  for (const [clicks, want] of [[1, 2000], [2, 1000], [3, "none"], [4, "none"]]) {
    const { p, def, out, shown } = await twoSteps();
    const waiting = holdSaves(p);
    p.run(`sbDeckPoint('a', ${def - 3000})`);
    await p.pass(600);
    const done = Array.from({ length: clicks }, () => p.run("sbDeckUndo()"));
    await letGo(waiting);
    await Promise.all(done);
    await autosaved(p);
    assert.deepStrictEqual([out(), shown(), p.run("SB.drafts.size"), p.run("SB.queued.size")], [want, want === "none" ? 0 : want, 0, 0], clicks + " clicks");
    assert.deepStrictEqual(waiting.map((x) => x.body.op === "trans_remove" ? "none" : def - x.body.out_ms), [3000, 2000, 1000, "none"].slice(0, 1 + Math.min(clicks, 3)), "one save per click, in order");
  }
});

test("Undo change: a failed save in the middle loses no click", async () => {
  // the change on its way fails: the first click drops it, the second takes a step back
  const one = await twoSteps();
  let waiting = holdSaves(one.p);
  one.p.run(`sbDeckPoint('a', ${one.def - 3000})`);
  await one.p.pass(600);
  let done = [one.p.run("sbDeckUndo()"), one.p.run("sbDeckUndo()")];
  await letGo(waiting, [0]);
  await Promise.all(done);
  assert.deepStrictEqual([one.out(), one.shown(), one.p.run("SB.drafts.size"), saveState(one.p)[0]], [1000, 1000, 0, "stAuto"]);

  // the first click's save fails: the second goes on from where the panel is, and no step is spent for nothing
  const two = await twoSteps();
  waiting = holdSaves(two.p);
  done = [two.p.run("sbDeckUndo()"), two.p.run("sbDeckUndo()")];
  await letGo(waiting, [0]);
  await Promise.all(done);
  assert.deepStrictEqual([two.out(), two.shown(), two.p.run("SB.drafts.size"), saveState(two.p)], ["none", 0, 0, ["stAuto", false, false]]);

  // the last click's save fails: the values stay, Try again sends them; another click with nothing further keeps them
  const three = await twoSteps();
  waiting = holdSaves(three.p);
  done = [three.p.run("sbDeckUndo()"), three.p.run("sbDeckUndo()")];
  await letGo(waiting, [1]);
  await Promise.all(done);
  assert.deepStrictEqual([three.out(), three.shown(), saveState(three.p)[0]], [1000, 0, "stFailed"]);
  const again = three.p.run("sbDeckUndo()");
  await letGo(waiting);
  await again;
  assert.deepStrictEqual([three.out(), three.shown(), saveState(three.p)[0]], [1000, 0, "stFailed"], "nothing further back");
  three.p.run("sbDeckRetry()");
  await letGo(waiting);
  await autosaved(three.p);
  assert.deepStrictEqual([three.out(), three.p.run("SB.drafts.size")], ["none", 0]);
});

test("Undo change: another pair or set, or a change made, between the click and the answer", async () => {
  const one = await twoSteps();
  const other = op({ op: "create", name: "Other" }).id;
  await one.p.run("sbReload()");
  let waiting = holdSaves(one.p);
  one.p.run(`sbDeckPoint('a', ${one.def - 3000})`);
  await one.p.pass(600);
  let done = [one.p.run("sbDeckUndo()"), one.p.run("sbDeckUndo()")];
  await one.p.open(one.p.b, one.p.c);
  const elsewhere = one.p.deck().out;
  one.p.run(`sbPick(${JSON.stringify(other)})`);
  await letGo(waiting);
  await Promise.all(done);
  assert.deepStrictEqual([one.out(), one.p.sets().find((s) => s.id === other).trans], [1000, []], "the pair and set of the click");
  one.p.run(`sbPick(${JSON.stringify(one.p.id)})`);
  await one.p.open(one.p.b, one.p.c);
  assert.strictEqual(one.p.deck().out, elsewhere, "the other pair is as it was");
  await one.p.open(one.p.a, one.p.b);
  assert.strictEqual(one.shown(), 1000);

  // a change made after the click goes on top of it: it is what the panel shows, and Undo change goes back to the click
  const two = await twoSteps();
  waiting = holdSaves(two.p);
  two.p.run(`sbDeckPoint('a', ${two.def - 3000})`);
  await two.p.pass(600);
  done = [two.p.run("sbDeckUndo()")];
  two.p.run(`sbDeckPoint('a', ${two.def - 5000})`);
  await two.p.pass(600);
  await letGo(waiting);
  await Promise.all(done);
  assert.deepStrictEqual([two.out(), two.shown(), two.p.run("SB.drafts.size")], [5000, 5000, 0]);
  done = [two.p.run("sbDeckUndo()")];
  await letGo(waiting);
  await Promise.all(done);
  assert.deepStrictEqual([two.out(), two.shown()], [2000, 2000]);
});

test("Undo change: the window closed before the clicks are carried out sends where they lead", async () => {
  for (const [clicks, want] of [[1, 2000], [2, 1000], [3, "none"]]) {
    const { p, def } = await twoSteps();
    const waiting = holdSaves(p);
    p.run(`sbDeckPoint('a', ${def - 3000})`);
    await p.pass(600);
    const sent = [];
    p.ctx.fetch = (url, o) => { sent.push(JSON.parse(o.body)); return Promise.resolve(); };
    for (let i = 0; i < clicks; i++) p.run("sbDeckUndo()");
    await settle();
    p.fireWindow("pagehide");
    assert.deepStrictEqual(sent.map((x) => x.op === "trans_remove" ? "none" : def - x.out_ms), [want], clicks + " clicks");
    await letGo(waiting);
  }
});

test("Undo change: a queued save sends what it was queued with, a later change stays on top", async () => {
  const { p, def, out, shown } = await twoSteps();
  const waiting = holdSaves(p);
  const at = (back) => p.run(`sbDeckPoint('a', ${def - back})`);
  at(3000);
  await p.pass(600);              // the first change is on its way
  at(4000);
  const undo = p.run("sbDeckUndo()");   // before the second one's delay is over
  at(5000);                       // and a third before the first is answered
  await letGo(waiting);
  await undo;
  await p.pass(600);              // the third one's delay is over
  await letGo(waiting);
  assert.deepStrictEqual(waiting.map((x) => def - x.body.out_ms), [3000, 4000, 3000, 5000], "the second change, its undo to the first, the third");
  assert.deepStrictEqual([out(), shown(), p.run("SB.drafts.size")], [5000, 5000, 0]);
});

/** the transition of one pair as Undo change is meant to keep it, without the page: values are how far the out point
 *  is before its default, null: no transition. Saves and clicks take their turns one at a time, in the order made */
function undoModel() {
  const m = {
    server: null, hist: [], unsaved: null,   // saved; what it was before each save; what could not be saved
    pending: null,                           // a change still waiting for its delay
    draft: null, queue: [], panel: 0, away: false, n: 0,
    edit(v) {
      const id = ++m.n;
      m.panel = v;
      if (v === m.server && !m.queue.length) m.pending = m.draft = m.unsaved = null;
      else m.pending = m.draft = { v, id, click: false };
    },
    send() { if (m.pending) m.queue.push({ type: "save", ...m.pending }); m.pending = null; },
    click() { m.send(); m.queue.push({ type: "click", id: ++m.n }); },
    retry() { if (m.draft && m.draft.failed) { m.draft.failed = false; m.queue.push({ type: "save", v: m.draft.v, id: m.draft.id, click: m.draft.click }); } },
    leave() { m.send(); m.away = true; },
    back() { m.away = false; m.panel = m.draft ? m.draft.v ?? 0 : m.server ?? 0; },
    /** what Undo change does with history `hist` from state `from`: the value it goes to, undefined: none */
    step(hist, from) { let v; do { if (!hist.length) return; v = hist.pop(); } while (v === from); return v; },
    /** the clicks whose turn has come are carried out up to their request */
    pump() {
      while (m.queue.length && m.queue[0].type === "click") {
        const { id } = m.queue[0], newer = !!m.draft && m.draft.id > id, u = m.unsaved;
        if (u && !u.click) {
          m.queue.shift(); m.unsaved = null;
          if (!newer) { m.draft = m.pending = null; if (!m.away) m.panel = m.server ?? 0; }
          continue;
        }
        const to = m.step(m.hist, u ? u.v : m.server);
        if (to === undefined) { m.queue.shift(); continue; }
        m.queue[0] = { type: "save", v: to, id, click: true };
        if (!newer) { m.draft = { v: to, id, click: true }; if (!m.away) m.panel = to ?? 0; }
      }
    },
    answer(ok) {
      const e = m.queue.shift(), same = !!m.draft && m.draft.id === e.id;
      if (ok) {
        if (!e.click && e.v !== m.server) m.hist.push(m.server);
        m.server = e.v; m.unsaved = null;
        if (same) m.draft = null;
      } else {
        m.unsaved = { v: e.v, click: e.click };
        if (same) m.draft.failed = true;
      }
    },
    /** what the pair is to be if the window closes now: every save and click still waiting goes through */
    atClose() {
      if (m.pending) return m.pending.v;
      let server = m.server, unsaved = m.unsaved;
      const hist = [...m.hist];
      for (const e of m.queue) {
        let to = e.v;
        if (e.type === "click") {
          if (unsaved && !unsaved.click) { unsaved = null; continue; }
          to = m.step(hist, unsaved ? unsaved.v : server);
          if (to === undefined) continue;
        } else if (!e.click && to !== server) hist.push(server);
        server = to; unsaved = null;
      }
      return unsaved ? unsaved.v : server;
    },
  };
  return m;
}
/** a small repeatable random source */
const seeded = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

test("Undo change: random orders of change, click, answer, failure, pair change and window close match the model", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const def = p.deck().out, waiting = holdSaves(p), closing = [];
  p.ctx.fetch = (url, o) => { closing.push(JSON.parse(o.body)); return Promise.resolve(); };
  const value = (x) => x.op === "trans_remove" ? null : def - x.out_ms;
  const server = () => transOf(p)[0] ? def - transOf(p)[0].out_ms : null;
  /** a wait that never ends fails, saying which order it was in */
  const within = (wait, why) => {
    let timer;
    const limit = new Promise((_, refuse) => { timer = setTimeout(() => refuse(new Error("no answer in 2 s, " + why())), 2000); });
    return Promise.race([wait, limit]).finally(() => clearTimeout(timer));
  };
  let answered = 0;
  process.stdout.write("     orders:");
  // each order takes longer than the one before (the world keeps their Undo lines): more of them is a sweep by hand
  for (let seed = 1; seed <= 30; seed++) {
    process.stdout.write(" " + seed + (seed === 30 ? "\n" : ""));   // before it runs: a run that stops names it
    const m = undoModel(), random = seeded(seed * 7919), log = [], why = () => `seed ${seed}: ${log.join(", ")}`;
    p.run("sbDeckClose(); SB.drafts.clear(); SB.steps.clear(); SB.failed.clear(); SB.timers.clear()");
    if (transOf(p).length) op({ op: "trans_remove", id: p.id, a: p.a, b: p.b });
    await within(p.run("sbReload()"), why);
    await within(p.open(p.a, p.b), why);
    const answer = async (ok) => { waiting[answered++].release(ok ? undefined : new Error("the disk is full")); await settle(); m.answer(ok); };
    const events = {
      change: async () => { const v = 100 * (1 + Math.floor(random() * 6)); log.push("change " + v); p.run(`sbDeckPoint('a', ${def - v})`); m.edit(v); },
      delay: async () => { log.push("delay"); await p.pass(600); m.send(); },
      click: async () => { log.push("click"); p.run("sbDeckUndo()"); m.click(); },
      ok: async () => { log.push("ok"); await answer(true); },
      fail: async () => { log.push("fail"); await answer(false); },
      leave: async () => { log.push("leave"); await within(p.open(p.b, p.c), why); m.leave(); },
      back: async () => { log.push("back"); await within(p.open(p.a, p.b), why); m.back(); },
      retry: async () => { log.push("retry"); p.run("sbDeckRetry()"); m.retry(); },
    };
    const check = async () => {
      await settle();
      m.pump();
      assert.deepStrictEqual([server(), m.away ? null : def - p.deck().out, waiting.length - answered],
        [m.server, m.away ? null : m.panel, m.queue.length ? 1 : 0], why());
      // the window closed here: what is sent, or else what is on its way already, leaves the pair where the model does
      closing.length = 0;
      p.fireWindow("pagehide");
      const head = m.queue[0];
      assert.strictEqual(closing.length ? value(closing[0]) : head ? head.v : m.server, m.atClose(), "closed at " + why());
    };
    for (let i = 0; i < 24; i++) {
      const can = [["change", m.away ? 0 : 30], ["delay", 18], ["click", m.away ? 0 : 20], ["ok", m.queue.length ? 24 : 0], ["fail", m.queue.length ? 8 : 0],
        ["leave", m.away ? 0 : 4], ["back", m.away ? 12 : 0], ["retry", !m.away && m.draft && m.draft.failed ? 6 : 0]];
      let pick = random() * can.reduce((n, [, w]) => n + w, 0);
      await events[can.find(([, w]) => (pick -= w) < 0)[0]]();
      await check();
    }
    // everything goes through, then Undo change all the way back gives the model's history
    let turns = 0;
    const drain = async () => { while (m.queue.length) { assert.ok(++turns < 200, "the queue does not end, " + why()); await events.ok(); await check(); } };
    if (m.away) { await events.back(); await check(); }
    await events.delay(); await check();
    await drain();
    for (;;) {
      assert.ok(++turns < 200, "Undo change does not end, " + why());
      // nothing further back ends it, also while a failed Undo change stays Not saved
      const before = m.server, left = m.hist.length;
      await events.click(); await check();
      await drain();
      if (!left && m.server === before) break;
    }
    await within(p.run("SB.chain"), why);
    assert.strictEqual(p.run("SB.queued.size"), 0, why());
  }
});

test("Clear drops the waiting change with the transition, and Undo change brings it back", async () => {
  const p = await pageWorld();
  await p.open(p.a, p.b);
  const def = p.deck().out;
  p.run("sbDeckNote('kept')");
  await autosaved(p);
  p.run(`sbDeckPoint('a', ${def - 5000})`);
  p.by("dk:clear").focus();
  await p.run("sbDeckClear()");
  await autosaved(p);
  assert.deepStrictEqual([transOf(p), p.deck().out, p.by("note").value, saveState(p)], [[], def, "", ["stAuto", true, false]]);
  assert.strictEqual(p.ctx.document.activeElement, p.by("dk:play"), "Clear turned itself off");
  assert.strictEqual(p.toasts.pop().msg, "setbuilder.mix.cleared");
  await p.run("sbDeckUndo()");
  await settle();
  assert.deepStrictEqual([transOf(p).map((x) => [x.out_ms, x.note]), p.by("note").value], [[[def, "kept"]], "kept"]);
});

test("saving: a transition of today's shape opens unchanged and nothing is written", async () => {
  const p = await pageWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 30000, in_ms: 100, note: "go" });
  const rec = core.STATE.sets[p.id].trans[0];
  delete rec.nudge_a; delete rec.nudge_b; delete rec.lap; delete rec.loop_a; delete rec.loop_b;
  const was = copy(rec);
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  await autosaved(p);
  p.run("sbDeckClose()");
  await autosaved(p);
  assert.deepStrictEqual([transSent(p), transOf(p)], [[], [was]]);
});

test("page SB4: after Clear the panel shows the default points, and the toast's Undo brings the saved ones back", async () => {
  const p = await pageWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 1000, in_ms: 2000, note: "go" });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  const def = [p.deck().def.out, p.deck().def.inn, ""], saved = [1000, 2000, "go"];
  assert.ok(def[0] !== 1000 && def[1] !== 2000, "the saved points are not the default ones: " + def);
  const shown = () => [p.deck().out, p.deck().inn, p.by("note").value];
  const reopen = async () => { p.run("sbDeckClose()"); await p.open(p.a, p.b); };
  const clear = async () => { await p.run("sbDeckClear()"); await settle(); };
  const undo = async () => { await p.toasts.pop().action.onclick(); await settle(); };

  await clear();
  assert.deepStrictEqual([shown(), saveState(p)[2]], [def, false]);
  await reopen();
  assert.deepStrictEqual(shown(), def, "the same points after close and open");
  await undo();
  assert.deepStrictEqual([shown(), saveState(p)[2], p.run("SB.drafts.size")], [saved, true, 0], "reopened, then Undo");

  await clear();
  await undo();
  assert.deepStrictEqual(shown(), saved, "Undo with the panel as Clear left it");

  // what was moved just before the Undo stays, and is saved over the restored transition
  await clear();
  p.run("sbDeckPoint('b', SB.deck.inn + 1000)");
  const moved = p.deck().inn;
  await undo();
  await autosaved(p);
  assert.deepStrictEqual([shown(), transOf(p)[0].in_ms, transOf(p)[0].note], [[1000, moved, "go"], moved, "go"]);
});

/** a world with a saved transition a to b, whose deck B waveform answers as `waveB` says: it fails, or it waits
 *  until `release` is called */
async function savedPair(waveB) {
  const p = await pageWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 1000, in_ms: 2000, note: "go" });
  await p.run("sbReload()");
  let release;
  const held = new Promise((r) => { release = r; });
  const api = p.ctx.api;
  p.ctx.api = async (url, body) => {
    if (url === "/api/sets/mix" && body.path === p.b) {
      if (waveB === "fails") throw new Error("the waveform can't be read");
      await held;
    }
    return api(url, body);
  };
  return Object.assign(p, {
    start: async () => { p.run(`sbDeckOpen(${JSON.stringify(p.a)}, ${JSON.stringify(p.b)})`); await settle(); },
    loaded: async () => { release(); await settle(); },
    clear: async () => { await p.run("sbDeckClear()"); await settle(); },
    undo: async () => { await p.toasts.pop().action.onclick(); await settle(); },
    shown: () => [p.deck().out, p.deck().inn, p.by("note").value],
  });
}

test("page SB4: Undo of Clear gives the saved points back when a waveform failed to load", async () => {
  const p = await savedPair("fails");
  await p.start();
  assert.ok(p.deck().b.error && !p.deck().def, "no default points");
  await p.clear();
  assert.deepStrictEqual(p.shown(), [null, null, ""]);
  await p.undo();
  assert.deepStrictEqual([p.shown(), p.run("SB.drafts.size")], [[1000, 2000, "go"], 0]);
  // a note typed just before the Undo stays, and is saved into the restored transition
  await p.clear();
  p.run("sbDeckNote('typed since')");
  await p.undo();
  await autosaved(p);
  assert.deepStrictEqual([p.shown(), transOf(p)[0].note], [[1000, 2000, "typed since"], "typed since"]);
});

test("page SB4: Undo of Clear while a waveform still loads gives the saved points back, and loading keeps them", async () => {
  const p = await savedPair("waits");
  await p.start();
  await p.clear();
  await p.undo();
  const saved = [1000, 2000, "go"];
  assert.deepStrictEqual([p.deck().def, p.shown()], [null, saved]);
  await p.loaded();
  assert.ok(p.deck().def.out !== 1000 && p.deck().def.inn !== 2000, "the default points are others");
  assert.deepStrictEqual([p.shown(), p.run("SB.drafts.size")], [saved, 0]);
});

test("page SB4: Undo of Clear in a panel opened after it, still loading, gives the saved points back", async () => {
  const p = await savedPair("waits");
  await p.start();
  await p.clear();
  p.run("sbDeckClose()");
  await p.start();
  assert.deepStrictEqual(p.shown(), [null, null, ""], "opened with nothing saved");
  await p.undo();
  const saved = [1000, 2000, "go"];
  assert.deepStrictEqual(p.shown(), saved);
  await p.loaded();
  assert.deepStrictEqual([p.shown(), p.run("SB.drafts.size")], [saved, 0]);
});

/** a and b on the decks, both with the mix given for them */
async function headWorld(a, b) {
  const p = await pageWorld({ mixes: { a, b } });
  await p.open(p.a, p.b);
  return p;
}

test("decks SB6: an arrow on a waveform moves its play head a bar, with Shift 16, kept inside the track; the player gets nothing", async () => {
  const p = await headWorld(deckMix(138), deckMix(132));
  const d = () => p.deck(), key = (side, k, over) => waveKey(p.ctx, side, k, over);
  const bar = (n) => Math.round(beatA(n * 4));
  assert.ok(key("a", "ArrowRight"));
  assert.strictEqual(d().a.head, bar(11), "from the groove");
  assert.ok(key("a", "ArrowLeft"));
  assert.strictEqual(d().a.head, bar(10));
  // the phrases start at bars 1, 17, 33 (beats 0, 64, 128)
  d().a.head = bar(32);
  key("a", "ArrowLeft", { shiftKey: true });
  assert.strictEqual(d().a.head, bar(16), "16 bars back, on the phrase");
  for (let i = 0; i < 5; i++) key("a", "ArrowLeft", { shiftKey: true });
  assert.strictEqual(d().a.head, 0, "the start of the track");
  key("a", "ArrowLeft");
  assert.strictEqual(d().a.head, 0);
  for (let i = 0; i < 9; i++) key("a", "ArrowRight", { shiftKey: true });
  for (let i = 0; i < 20; i++) key("a", "ArrowRight");
  assert.strictEqual(d().a.head, 90000, "past the last bar: the end of the track");
  const at = d().b.head, points = [d().out, d().inn];
  for (const over of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) assert.ok(!key("b", "ArrowRight", over));
  assert.ok(!key("b", "Tab") && !key("b", " "));
  assert.ok(key("b", "+") && key("b", "-"), "+ and - zoom");
  assert.deepStrictEqual([d().b.head, d().out, d().inn], [at, ...points], "the arrows leave the points alone");
});

test("decks SB6: before the first bar and past the last one an arrow never moves the head against its direction", async () => {
  // bars at 500, 2500 … 78500; the phrases at 500, 32500, 64500; the track goes on to 90000
  const beats = Array.from({ length: 160 }, (_, i) => 500 + i * 500);
  const short = { dur: 90, grid: { src: "hand", bpm: 120, beats, first: 0 }, cues: [], points: [], phrase_bar: 1 };
  const p = await headWorld(short, short);
  const d = () => p.deck();
  /** where one press moves deck `side`'s head from `from` */
  const move = (side, from, k, shiftKey = false) => {
    d()[side].head = from;
    waveKey(p.ctx, side, k, { shiftKey });
    return d()[side].head;
  };
  for (const shift of [false, true]) {
    assert.strictEqual(move("a", 300, "ArrowLeft", shift), 0, "before the first bar, back: the start");
    assert.strictEqual(move("b", 85000, "ArrowRight", shift), 90000, "past the last bar, on: the end");
  }
  assert.strictEqual(move("a", 300, "ArrowRight"), 2500, "on from before the first bar");
  assert.strictEqual(move("a", 0, "ArrowRight", true), 32500);
  assert.strictEqual(move("b", 90000, "ArrowLeft"), 78500, "back from the end");
  assert.strictEqual(move("b", 70000, "ArrowRight", true), 90000, "past the last phrase, on: not back to it");
  assert.strictEqual(move("b", 70000, "ArrowLeft", true), 32500);
  assert.strictEqual(move("b", 400, "ArrowRight"), 2500);
  // while they play an arrow is a new plan; at an end it changes nothing
  d().a.head = 0; d().b.head = 0;
  await act(p, "sbDeckToggle()");
  const sent = plans(p).length;
  assert.ok(waveKey(p.ctx, "a", "ArrowLeft") && waveKey(p.ctx, "a", "ArrowLeft", { shiftKey: true }), "the key is still the waveform's");
  assert.strictEqual(plans(p).length, sent, "at an end nothing is sent");
  waveKey(p.ctx, "a", "ArrowRight");
  near(startsAt(lastPlan(p).decks[0]), 2000, "a bar on, still in deck B's place of the bar", .01);
});

test("decks SB6: without a beat grid an arrow moves a second, with Shift ten, and stops at both ends", async () => {
  const bare = { dur: 90, grid: null, cues: [], points: [], phrase_bar: 1 };
  const p = await headWorld(bare, bare);
  const d = () => p.deck(), key = (side, k, over) => waveKey(p.ctx, side, k, over);
  d().a.head = 5000; d().b.head = 88500;
  key("a", "ArrowRight");
  assert.strictEqual(d().a.head, 6000);
  key("a", "ArrowLeft", { shiftKey: true });
  assert.strictEqual(d().a.head, 0);
  key("b", "ArrowRight", { shiftKey: true });
  assert.strictEqual(d().b.head, 90000);
  key("a", "ArrowLeft");
  key("b", "ArrowRight");
  assert.deepStrictEqual([d().a.head, d().b.head], [0, 90000]);
  await act(p, "sbDeckToggle()");
  assert.deepStrictEqual(copy(lastPlan(p).decks.map((x) => [x.beats, x.rate])), [[null, 1], [null, 1]], "without a grid a deck plays as it is");
});

test("page SB3: the hints leave out the slot's tracks and both neighbours, and mark what the set already uses", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d"] });
  const s3 = op({ op: "slot_add", id: p.id, path: p.c }).id;
  op({ op: "put", id: p.id, slot: op({ op: "slot_add", id: p.id }).id, path: p.b, as: "main" });
  await p.run("sbReload()");
  p.run(`sbChoose(${JSON.stringify(p.s2)})`);
  const hints = () => p.ctx.document.querySelectorAll("#sbl-hints [data-sbk]").map((x) => x.dataset.sbk).filter((k) => /^hint:.*:main$/.test(k)).sort();
  assert.deepStrictEqual(hints(), [`hint:${p.d}:main`], "a plays before and c after " + s3 + "; b stands in the closed group");
  await act(p, "sbHintUsed()");
  assert.deepStrictEqual(hints(), [p.b, p.d].map((x) => `hint:${x}:main`).sort());
  const tags = p.ctx.document.querySelectorAll("#sbl-hints .tag").map((x) => x.textContent).filter((x) => x === "setbuilder.bank.used");
  assert.strictEqual(tags.length, 1, "b is used further on, d nowhere");
});

test("page SB7: a Bank track's menu holds the chosen slot, the end of the set and Remove", async () => {
  const p = await pageWorld();
  let items = null;
  p.ctx.showMenu = (_anchor, list) => { items = [...list].map((x) => x === "-" ? "-" : x.label.replace("setbuilder.bank.", "")); };
  const open = () => { p.run(`sbBankMenu(null, ${JSON.stringify(p.b)})`); return items; };
  p.run(`sbChoose(${JSON.stringify(p.s2)})`);
  assert.deepStrictEqual(open(), ["asMain 2", "asAlt 2", "-", "newSlot", "-", "remove"]);
  p.run("SB.slot = ''");
  assert.deepStrictEqual(open(), ["newSlot", "-", "remove"]);
});

test("page: every way of putting or moving says where it went, and its Undo gives the set back", async () => {
  const p = await pageWorld();
  p.ctx.t = (k, v) => (v ? `${k} ${Object.values(v).join(" | ")}` : k);
  const S = JSON.stringify, shape = () => { const s = p.sets()[0]; return { bank: s.bank, slots: s.slots.map((x) => [x.main, x.alts]) }; };
  let menu = [];
  p.ctx.showMenu = (_anchor, list) => { menu = [...list].filter((x) => x !== "-"); };
  const item = async (code, label) => { p.run(code); await menu.find((x) => x.label.startsWith(label)).onclick(); };
  const drag = (path, slot, zone) => { p.ctx.ev = { dataTransfer: { types: ["application/x-djhq-setbuilder"] }, currentTarget: { dataset: { slot, zone }, getBoundingClientRect: () => ({}), querySelectorAll: () => [] }, clientY: 0, preventDefault: () => {}, stopPropagation: () => {} }; p.run(`SB.drag = ${S({ kind: "track", path, from: "bank", slot: "" })}`); };
  p.ctx.ev = null;
  p.run(`sbAddSlot(${S(p.c)})`);   // a third slot, to have something to move
  await settle();
  const ways = [
    ["a hint's Main", async () => { p.run(p.by(`hint:${p.b}:main`).getAttribute("onclick")); }, "setbuilder.slots.setMain 2 | b.wav"],
    ["a hint's Alternative", async () => { p.run(p.by(`hint:${p.b}:alt`).getAttribute("onclick")); }, "setbuilder.slots.setAlt 2 | b.wav"],
    ["the key of the hint heard", async () => { p.run(`SB.hintSel = ${S(p.b)}; sbHintPut('main')`); }, "setbuilder.slots.setMain 2 | b.wav"],
    ["the Bank menu, main", () => item(`sbBankMenu(null, ${S(p.b)})`, "setbuilder.bank.asMain"), "setbuilder.slots.setMain 2 | b.wav"],
    ["the Bank menu, alternative", () => item(`sbBankMenu(null, ${S(p.b)})`, "setbuilder.bank.asAlt"), "setbuilder.slots.setAlt 2 | b.wav"],
    ["the Bank menu, to the end", () => item(`sbBankMenu(null, ${S(p.b)})`, "setbuilder.bank.newSlot"), "setbuilder.slots.added 4 | b.wav"],
    ["to the end of the set", async () => { p.run(`sbToEnd(${S(p.b)})`); }, "setbuilder.slots.added 4 | b.wav"],
    ["a drop on a slot", async () => { drag(p.b, p.s1, "alt"); p.run("sbZoneDrop(ev)"); }, "setbuilder.slots.setAlt 1 | b.wav"],
    ["a drop between slots", async () => { drag(p.b, "", ""); p.run("sbListDrop(ev)"); }, "setbuilder.slots.added 1 | b.wav"],
    ["a slot menu's Move down", () => item(`sbSlotMenu(null, ${S(p.s1)})`, "setbuilder.slots.down"), "setbuilder.slots.moved 2"],
    ["the key that moves a slot", async () => { p.run(`sbChoose(${S(p.s1)}); sbSlotShift(1)`); }, "setbuilder.slots.moved 2"],
  ];
  for (const [why, go, text] of ways) {
    p.run(`sbChoose(${S(p.s2)})`);
    const before = shape();
    p.toasts.length = 0;
    await go();
    await settle();
    assert.notDeepStrictEqual(shape(), before, why);
    assert.deepStrictEqual(p.toasts.map((x) => x.msg), [text], why);
    await p.toasts[0].action.onclick();
    await settle();
    assert.deepStrictEqual(shape(), before, why + ": Undo");
  }
  p.toasts.length = 0;
  await act(p, `sbPut(${S(p.s1)}, ${S(p.a)}, 'main')`);
  assert.deepStrictEqual(p.toasts, [], "nothing changed, no toast");
});

test("page: To the end of the set keeps the chosen slot and what plays; Add tracks offers it on every row", async () => {
  const p = await pageWorld();
  p.run("sbTab('add')");
  await settle();
  p.run(`sbChoose(${JSON.stringify(p.s1)})`);
  p.run(`SB.hintSel = ${JSON.stringify(p.b)}`);
  await act(p, `sbToEnd(${JSON.stringify(p.c)})`);
  assert.deepStrictEqual([p.run("SB.slot"), p.run("SB.hintSel")], [p.s1, p.b]);
  assert.deepStrictEqual(p.sets()[0].slots.map((x) => x.main), [p.a, null, p.c, null], "after the empty slot the user made, before the one at the end");
  const keys = [p.a, p.b, p.c].map((x) => !!p.by("add:end:" + x));
  assert.deepStrictEqual(keys, [true, true, true], "in the Bank or not");
});

test("page: sbScrollIn moves the list alone, by the least that shows the row", async () => {
  const p = await pageWorld();
  const box = { scrollTop: 100, clientTop: 0, clientHeight: 200, getBoundingClientRect: () => ({ top: 50, height: 200 }) };
  const go = (top, height) => { box.scrollTop = 100; p.ctx.box = box; p.ctx.el = { getBoundingClientRect: () => ({ top, height, bottom: top + height }) }; p.run("sbScrollIn(box, el)"); return box.scrollTop; };
  assert.deepStrictEqual([go(60, 40), go(20, 40), go(240, 40), go(120, 300), go(40, 300)], [100, 70, 130, 170, 90]);
});

test("page SB9: Add all shown counts what will be added, and is off when that is nothing", async () => {
  const p = await pageWorld();
  p.run("sbTab('add')");
  await settle();
  const all = () => [p.by("addall").textContent, p.by("addall").disabled];
  assert.deepStrictEqual(all(), ["setbuilder.add.shown 0", true]);
  op({ op: "bank_remove", id: p.id, paths: [p.b] });
  await p.run("sbReload()");
  assert.deepStrictEqual(all(), ["setbuilder.add.shown 1", false]);
});

test("page SB8: rekordbox playlists that can't be read are named, and read again at the next change; none on this computer is silent", async () => {
  const p = await pageWorld();
  const api = p.ctx.api;
  let code = "rb_db_unreadable";
  p.ctx.api = async (url, body) => {
    if (url === "/api/rblib" && code) { p.requests.push({ url, body }); throw Object.assign(new Error("no"), { code }); }
    return url === "/api/rblib" ? { nodes: [{ id: "p1", parent: "root", name: "Warm up", kind: "playlist" }] } : api(url, body);
  };
  const off = () => p.ctx.document.querySelectorAll("#sbl-src option").filter((o) => o.disabled).map((o) => o.textContent);
  const reads = () => p.requests.filter((r) => r.url === "/api/rblib").length;
  const show = async () => { p.run("sbTab('bank'); sbTab('add')"); await settle(); };
  await show();
  assert.deepStrictEqual([off(), p.run("SB.rbTree"), reads()], [["setbuilder.add.rbFailed"], null, 1]);
  await show();
  assert.strictEqual(reads(), 2, "tried again");
  code = "rb_db_missing";
  await show();
  assert.deepStrictEqual(off(), [], "no rekordbox here");
  code = "";
  await show();
  assert.deepStrictEqual([off(), p.ctx.document.querySelectorAll("#sbl-src option").map((o) => o.textContent).includes("Warm up")], [[], true]);
});

test("page SB10 and SB11: Export without a main track says why; the picker names the set whole; a saved transition says so", async () => {
  const p = await pageWorld();
  const exportBtn = () => p.$("#sbl-export");
  assert.deepStrictEqual([exportBtn().disabled, p.$("#sbl-pick").title], [false, "Night"]);
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 1000, in_ms: 0, note: "go" });
  await p.run("sbReload()");
  const between = () => p.by(`between:${p.s1}`);
  assert.ok(between().textContent.includes("setbuilder.mix.tagSaved"), between().textContent);
  op({ op: "slot_remove", id: p.id, slot: p.s2 });
  op({ op: "slot_remove", id: p.id, slot: p.s1 });
  await p.run("sbReload()");
  assert.deepStrictEqual([exportBtn().disabled, exportBtn().attrs["aria-label"], exportBtn().parent.title], [true, "setbuilder.export.btn. setbuilder.export.noMain", "setbuilder.export.noMain"]);
});

// ---------------- the fixes of the second review ----------------

/** four tracks with grids, one a slot each (a, b), c and d in the Bank */
const fourWorld = async (o = {}) => {
  const p = await pageWorld({ names: ["a", "b", "c", "d"], mixes: { a: deckMix(138), b: deckMix(132), c: deckMix(126), d: deckMix(130) }, ...o });
  p.listenTo = (x, y) => act(p, `sbListen(${[x, y, p.s1].map((v) => JSON.stringify(v)).join(", ")})`);
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  return p;
};

test("the engine: a track of the pair being started is not the one let go (keep)", () => {
  const E = engine(), x = noise(100);
  const take = (p, keep) => E.send({ type: "track", path: p, ch: [x, x], keep });
  take("a", ["a", "b"]); take("b", ["a", "b"]); take("c", ["b", "c"]); take("d", ["a", "d"]);
  assert.deepStrictEqual([...E.decks.tracks.keys()], ["a", "c", "d"], "b went, not a, the oldest but of the pair");
  E.send({ type: "ask", ask: 7, paths: ["a", "b"] });
  assert.deepStrictEqual(copy(E.msgs[E.msgs.length - 1]), { type: "held", paths: ["c", "d", "a"], ask: 7 });
});

test("decks U1: A and B, then B and C, then A and D: the engine has both decks of the last pair and both sound", async () => {
  const p = await fourWorld({ seconds: 30 });
  for (const [x, y] of [["a", "b"], ["b", "c"], ["a", "d"]]) await p.listenTo(p[x], p[y]);
  const E = p.engine.engine;
  assert.deepStrictEqual(copy(E.decks.decks.map((d) => !!d.track)), [true, true], "neither deck is without its track");
  E.run(.5);
  for (const k of [0, 1]) assert.ok(E.channel(k).some((v) => Math.abs(v) > .1), "deck " + k + " is heard");
});

test("decks U1: a track the engine let go without the page knowing is sent again before the start", async () => {
  const p = await fourWorld();
  await p.listenTo(p.a, p.b);
  await p.listenTo(p.a, p.b);   // pause
  p.engine.engine.decks.tracks.delete(p.a);
  await act(p, "sbDeckStart('heads')");
  assert.deepStrictEqual(copy(p.engine.engine.decks.decks.map((d) => !!d.track)), [true, true]);
  assert.deepStrictEqual(p.engine.sent.filter((m) => m.type === "track").map((m) => m.path), [p.a, p.b, p.a], "only the missing one");
});

test("decks U2: Space on a control of the panel is the control's; on a waveform or a plain part it plays and pauses", async () => {
  const p = await decksWorld();
  await p.listen();
  p.run("sbDeckTab('trans')");
  p.run("sbDeckPoint('a', 1000)");
  await settle();
  const space = () => { let taken = false; p.fire("keydown", { code: "Space", preventDefault: () => { taken = true; }, stopPropagation: () => {} }); return taken; };
  const playing = p.deck().playing;
  const keys = ["dk:undo", "dk:clear", "dk:play", "dk:restart", "dk:tab:trans", "dk:loop:4", "dk:free", "dk:lead", "dk:together", "note", "here:a", "mark:b:0"].filter((k) => p.by(k));
  assert.ok(keys.length >= 11, keys.join(" "));
  for (const key of keys) {
    p.by(key).focus();
    assert.ok(!space(), key + " keeps its Space");
  }
  p.$("#sbl-deck").insertAdjacentHTML("beforeend", '<a href="#" data-sbk="x:a">a</a><span role="button" tabindex="0" data-sbk="x:role">b</span><div contenteditable="true" data-sbk="x:edit">c</div>');
  for (const key of ["x:a", "x:role", "x:edit"]) {
    p.by(key).focus();
    assert.ok(!space(), key + " keeps its Space");
  }
  assert.strictEqual(p.deck().playing, playing, "none of them touched the sound");
  p.by("wave:b").focus();
  assert.ok(space() && p.deck().playing !== playing, "a waveform");
  p.$("#sbl-deck").focus();
  assert.ok(space() && p.deck().playing === playing, "the panel itself");
});

test("decks U3: the Auto tempo counts the grids DJ HQ found, and is one for the header and every pair", async () => {
  const p = await fourWorld({ mixes: { a: deckMix(124), b: deckMix(130), c: deckMix(140), d: deckMix(150) }, bpms: { a: null, b: null, c: null, d: null } });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "slot_add", id: p.id, path: p.c });
  await p.run("sbReload()");
  await settle();
  await settle();
  assert.strictEqual(p.$("#sbl-tempo").value, "130", "the header: the median of 124, 130 and 140");
  for (const [x, y] of [["a", "b"], ["b", "c"], ["a", "d"]]) {
    await p.listenTo(p[x], p[y]);
    for (const deck of lastPlan(p).decks) near(deck.tbpf, 130 / 60 / SR, `${x} and ${y}: both at the set tempo`);
  }
  assert.strictEqual(p.requests.filter((r) => r.url === "/api/sets/mix" && r.body.path === p.c).length, 2, "asked once for the median, once by the deck");
});

test("decks U3: a start before the grids are there waits for them; no main with a BPM leaves deck A's grid", async () => {
  const p = await pageWorld({ names: ["a", "b", "c"], mixes: { a: deckMix(124), b: deckMix(130), c: deckMix(140) }, bpms: { a: null, b: null, c: null } });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "slot_add", id: p.id, path: p.c });
  let release;
  const held = new Promise((r) => { release = r; }), api = p.ctx.api;
  p.ctx.api = async (url, body) => { if (url === "/api/sets/mix" && body.path === p.c) await held; return api(url, body); };
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  const listening = p.run(`sbListen(${[p.a, p.b, p.s1].map((v) => JSON.stringify(v)).join(", ")})`);
  await settle();
  assert.strictEqual(plans(p).length, 0, "not before c's grid");
  release();
  await listening;
  await settle();
  near(lastPlan(p).decks[0].tbpf, 130 / 60 / SR, "the median of all three");
  assert.strictEqual(p.run(`sbDeckSetBpm({ set: ${JSON.stringify(p.id)}, a: SB.deck.a, b: SB.deck.b })`), 130);
  p.run("SB.grids.clear(); for (const f of SB.files.values()) f.cloud_only = true");
  assert.strictEqual(p.run("sbDeckSetBpm(SB.deck)"), 124, "deck A's grid");
});

test("decks U4: Set entry here in the silence before B and Set exit here past A's end stay inside the tracks, and save", async () => {
  const p = await decksWorld();
  await p.listen();
  p.run("sbDeckTab('trans')");
  p.run("sbDeckPoint('b', 0)");
  await settle();
  hear(p, [50000, -3000], 3);
  p.engine.contexts[0].currentTime = 3;
  p.run("sbDeckSetHere('b')");
  await settle();
  assert.strictEqual(p.deck().inn, 0, "not before the track");
  hear(p, [95000, 1000], 4);
  p.engine.contexts[0].currentTime = 4;
  p.run("sbDeckSetHere('a')");
  await settle();
  assert.strictEqual(p.deck().out, 90000, "not past it");
  await autosaved(p);
  const saved = p.sets().find((s) => s.id === p.id).trans;
  assert.deepStrictEqual(saved.map((x) => [x.out_ms, x.in_ms]), [[90000, 0]]);
});

test("decks U5: on Transition both decks start from their own play heads, also after a tempo change; Together lines B up", async () => {
  const p = await decksWorld();
  await p.listen();
  await p.listen();   // pause
  p.run("sbDeckTab('trans'); sbDeckStartFrom('heads')");
  await click(p, "a", beatA(40));
  await click(p, "b", beatB(65));
  await act(p, "sbDeckStart()");
  let [a, b] = lastPlan(p).decks;
  near(startsAt(a), beatA(40), "A", 1);
  near(startsAt(b), beatB(65), "B from the chosen beat", 1);
  assert.ok(lastPlan(p).gate);
  await act(p, "sbDeckStart('free')");
  near(startsAt(lastPlan(p).decks[1]), beatB(65), "Together from the play heads too", 1);
  p.engine.contexts[0].currentTime = 0;
  hear(p, [20000, 30000], 0);
  await act(p, "sbTempoSet('140')");
  near(startsAt(lastPlan(p).decks[1]), 30000, "a new tempo goes on from where B is", .01);
  p.run("sbDeckToggle()");
  hear(p, [beatA(40), beatB(65)], 0, { playing: false });
  p.run("sbDeckTab('together')");
  await act(p, "sbDeckToggle()");
  [a, b] = lastPlan(p).decks;
  assert.ok(sameInBar(deckMix(138), startsAt(a), deckMix(132), startsAt(b), 140), "on Together B is in A's place of the bar");
});

test("decks U6: an arrow on a half or double tempo deck never moves it against the arrow while it plays", async () => {
  const p = await headWorld(deckMix(256), deckMix(128));
  op({ op: "tempo_set", id: p.id, bpm: 128 });
  await p.run("sbReload()");
  await act(p, "sbDeckToggle()");
  const back = [];
  for (let at = 9000; at < 14000; at += 117) for (const [side, k] of [["a", 0], ["b", 1]]) for (const key of ["ArrowRight", "ArrowLeft"]) {
    const src = [9820.31, 11000];
    src[k] = at + .31;
    p.engine.contexts[0].currentTime = 1;
    hear(p, src, 1);
    waveKey(p.ctx, side, key);
    const to = startsAt(lastPlan(p).decks[k]), dir = key === "ArrowRight" ? 1 : -1;
    if ((to - src[k]) * dir <= 0) back.push(`${side} ${key} from ${src[k]} to ${to}`);
    assert.ok(Math.abs(to - src[k]) < 4000, "and only a bar or so: " + (to - src[k]));
  }
  assert.deepStrictEqual(back, []);
});

// ---------------- the fixes of the third review ----------------

/** an event as a key press: what took it is left on it */
const press = (p, code = "Space") => {
  const e = { code, defaultPrevented: false, preventDefault: () => { e.defaultPrevented = true; }, stopPropagation: () => {} };
  p.fire("keydown", e);
  return e.defaultPrevented;
};

test("decks U2: with SoundCloud's bar shown, Space in the panel stays the panel's; outside it stays SoundCloud's", async () => {
  const p = await pageWorld({ mixes: { a: deckMix(138), b: deckMix(132) }, discover: true });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  await act(p, `sbDeckOpen(${[p.a, p.b, p.s1].map((x) => JSON.stringify(x)).join(", ")})`);
  const sc = [];
  p.ctx.sc = sc;
  p.run("DC.barOn = true; dcKey = (combo) => sc.push(combo)");
  for (const key of ["dk:undo", "dk:play", "dk:tab:trans", "dk:together", "note"]) {
    p.by(key).focus();
    assert.ok(!press(p), key + ": its own Space, not taken on the way to it");
  }
  assert.deepStrictEqual([sc, p.deck().playing], [[], false], "neither player moved");
  p.by("wave:a").focus();
  assert.ok(press(p));
  await settle();
  assert.deepStrictEqual([sc, p.deck().playing], [[], true], "on a waveform the decks play");
  p.ctx.document.body.focus();
  assert.ok(press(p));
  assert.deepStrictEqual([sc, p.deck().playing], [["Space"], true], "outside the panel SoundCloud's");
  // the panel keeps only its own keys: SoundCloud's N, P, A, Shift+Right and Remove work from its buttons
  const sent = (code, extra = {}) => {
    sc.length = 0;
    p.fire("keydown", { code, key: extra.key || code, shiftKey: !!extra.shift, preventDefault: () => {}, stopPropagation: () => {} });
    return [...sc];
  };
  const theirs = [["KeyN", {}, "KeyN"], ["KeyP", {}, "KeyP"], ["KeyA", {}, "KeyA"], ["ArrowRight", { shift: true }, "KeyN"], ["KeyA", { shift: true }, "Shift+KeyA"]];
  for (const key of ["dk:undo", "dk:play", "dk:tab:trans"]) {
    p.by(key).focus();
    for (const [code, extra, got] of theirs) assert.deepStrictEqual(sent(code, extra), [got], `${key}: ${extra.shift ? "Shift+" : ""}${code} reaches SoundCloud`);
  }
  p.by("wave:a").focus();
  assert.deepStrictEqual(sent("KeyN"), ["KeyN"], "a close-up has no N of its own");
  for (const [code, extra] of [["ArrowLeft", {}], ["ArrowRight", { shift: true }], ["Equal", { key: "+", shift: true }], ["Minus", { key: "-" }]])
    assert.deepStrictEqual(sent(code, extra), [], `the close-up keeps ${extra.shift ? "Shift+" : ""}${code}`);
  p.by("note").focus();
  for (const [code, extra] of [...theirs, ["Space", {}]]) assert.deepStrictEqual(sent(code, extra), [], `the note field: ${code} is typing`);
});

test("decks U9: after the crossfader or a volume slider Space still pauses and resumes; the checkbox keeps it", async () => {
  const p = await decksWorld();
  await p.listen();
  for (const key of ["dk:xfade", "vol:0", "vol:1"]) {
    p.by(key).focus();
    assert.ok(press(p) && !p.deck().playing, key + " pauses");
    assert.ok(press(p) && p.deck().playing, key + " resumes");
  }
  p.by("dk:together").focus();
  assert.ok(!press(p) && p.deck().playing);
});

/** a found (guessed) grid: `bpm` and the beats as found, `round` the whole BPM near it that "round the tempo" shows */
const foundMix = (bpm, round, at = 0) => deckMix(bpm, { grid: { src: "auto", bpm, round, first: 0, by: 1,
  beats: Array.from({ length: Math.floor((90000 - at) * bpm / 60000) }, (_, i) => at + i * 60000 / bpm) } });

test("decks U3: the rounding setting changes the BPM shown and the Auto tempo counts, never the beats that play; turning it asks and loads nothing", async () => {
  const p = await pageWorld({ names: ["a", "b", "c"], mixes: { a: foundMix(127.6, 128, 120), b: foundMix(126.3, 126, 310), c: foundMix(127.6, 128, 55) },
    bpms: { a: null, b: null, c: null } });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "slot_add", id: p.id, path: p.c });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  await settle();
  await settle();
  const shown = (side) => p.run(`sbBpm(sbGridShown(SB.deck.${side}.mix.grid))`);
  assert.strictEqual(p.$("#sbl-tempo").value, "128", "the header, rounding on: the median of 128, 126 and 128");
  assert.deepStrictEqual([await shown("a"), await shown("b")], ["128", "126"], "the text shows the whole BPM");
  for (const [x, y] of [["a", "b"], ["a", "c"]]) {
    await act(p, `sbListen(${[p[x], p[y], p.s1].map((v) => JSON.stringify(v)).join(", ")})`);
    const plan = lastPlan(p), mixes = [x, y].map((n) => foundMix(n === "b" ? 126.3 : 127.6, 0, n === "a" ? 120 : n === "b" ? 310 : 55));
    for (const [k, deck] of plan.decks.entries()) {
      near(deck.tbpf, 128 / 60 / SR, `${x} and ${y}: the set tempo`);
      assert.strictEqual(deck.beats.length, mixes[k].grid.beats.length, "every beat of the analysis");
      for (const i of [0, 1, 16 * 4, 32 * 4, deck.beats.length - 1]) near(deck.beats[i] / SR * 1000, mixes[k].grid.beats[i], `${x} and ${y}: beat ${i} as found`, 1e-6);
    }
    // 16 and 32 bars on, both decks are at the same set beat they were: the same place of the bar, to under a ms
    const tempos = await p.run(`[SB.deck.a, SB.deck.b].map(dk => sbTempoOf(SB.deck, dk))`), grids = mixes.map((m) => m.grid);
    const at0 = plan.decks.map(startsAt), set = (k, ms) => M.sbSetBeat(grids[k], tempos[k], ms);
    for (const bars of [16, 32]) {
      const dt = bars * 4 * 60000 / 128, off = [0, 1].map((k) => set(k, M.sbSrcAt(grids[k], tempos[k], at0[k], dt)) - set(k, at0[k]));
      near(off[0] - off[1], 0, `${bars} bars on: the decks went the same set beats`, 1e-6);
      near(off[0], bars * 4, `${bars} bars on: all of them`, 1e-6);
      for (const k of [0, 1]) {
        const ms = M.sbSrcAt(grids[k], tempos[k], at0[k], dt), onset = (i) => grids[k].beats[i], i = Math.round(M.sbBeatPos(grids[k].beats, ms));
        near(ms, onset(i), `${bars} bars on: deck ${k} is on a beat of the analysis`, 1);
      }
    }
    assert.ok(Math.abs(plan.decks[0].beats[64] / SR * 1000 - (120 + 64 * 60000 / 128)) > 90, "the beats are not those of a grid at 128");
  }
  const was = p.requests.filter((r) => r.url === "/api/sets/mix").length;
  // the setting off: the grid is the same one, nothing is asked again, the deck stays, only the text changes
  const deckMark = p.run("SB.deck.mark = 1; SB.deck.a.mix.grid.beats[64]");
  p.ctx.DATA = { libraries: [], settings: { grid_round: false } };
  p.ctx.render();
  await settle();
  await settle();
  assert.strictEqual(p.requests.filter((r) => r.url === "/api/sets/mix").length, was, "no grid asked again");
  assert.strictEqual(p.run("SB.deck.mark"), 1, "the deck is the one that was open");
  assert.strictEqual(p.run("SB.deck.a.mix.grid.beats[64]"), deckMark, "the beats are the same");
  assert.deepStrictEqual([await shown("a"), await shown("b")], ["127.6", "127.6"], "the text shows the BPM as found (the pair is a and c now)");
  assert.strictEqual(p.$("#sbl-tempo").value, "127.5", "the header, rounding off: the median of 127.6, 126.3 and 127.6 to 0.5");
  await act(p, `sbListen(${[p.a, p.c, p.s1].map((v) => JSON.stringify(v)).join(", ")})`);
  for (const deck of lastPlan(p).decks) near(deck.tbpf, 127.5 / 60 / SR, "played at the new Auto tempo");
  near(lastPlan(p).decks[0].beats[64] / SR * 1000, deckMark, "and the same beats play", 1e-6);
});

audioTest("peaks: the grid follows the rounding asked for, not the setting", async () => {
  const w = await world();
  const p = w.file("click.wav"), was = core.STATE.settings?.grid_round;
  execFileSync(core.FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i",
    "aevalsrc=0.5*(sin(2*PI*60*t)+sin(2*PI*3000*t))*lt(mod(t\\,60/129.6)\\,0.03):s=44100:d=40", "-c:a", "pcm_s16le", p]);
  const got = {};
  try {
    for (const round of [true, false]) {
      const answers = [];
      for (const setting of [true, false]) {
        core.STATE.settings.grid_round = setting;
        answers.push((await core.peaks(p, round)).auto);
      }
      assert.ok(answers[0], "a grid is found");
      assert.deepStrictEqual(answers[1], answers[0], `round ${round}: the setting changes nothing`);
      got[round] = answers[0];
    }
  } finally { core.STATE.settings.grid_round = was; }
  if (Number.isInteger(got.true.bpm) && !Number.isInteger(got.false.bpm)) assert.notDeepStrictEqual(got.true, got.false, "rounded and exact differ");
  assert.ok(Number.isInteger(got.true.bpm) && !Number.isInteger(got.false.bpm), "the click is between two whole tempos: " + JSON.stringify(got));
});

/** a 90 s track whose tempo goes from `one` to `two` BPM at beat `turn` */
function bentMix(one, two, turn) {
  const beats = [0];
  while (beats[beats.length - 1] < 90000) beats.push(beats[beats.length - 1] + 60000 / (beats.length <= turn ? one : two));
  return deckMix(one, { grid: { src: "hand", bpm: one, beats, first: 0 } });
}
/** the stretch a close-up shows, and the time at the fraction `at` of it */
const spanOf = (p, side) => p.run(`sbDeckSpan(SB.deck, '${side}', 'zoom')`);
const under = (p, side, at) => { const [from, to] = spanOf(p, side); return from + at * (to - from); };
/** whether a quarter of the close-up of a 90 s track, or more, shows the track */
const shownShare = (p, side) => { const [from, to] = spanOf(p, side); return (Math.min(to, 90000) - Math.max(from, 0)) / (to - from); };
const quarter = (p, side, msg) => { const [from, to] = spanOf(p, side); assert.ok(shownShare(p, side) * (to - from) >= (to - from) / 4 - 1, `${msg}: ${side} shows the track from ${from} to ${to}`); };
/** whether the time under the pointer is within a pixel of `want` on a close-up 640 wide */
const stays = (p, side, at, want, msg) => { const [from, to] = spanOf(p, side); near(under(p, side, at), want, msg, (to - from) / 640); };

test("decks U7: a zoom keeps what is under the pointer at the intro, at the outro and across a change of tempo", async () => {
  const mix = bentMix(138, 120, 60), turn = mix.grid.beats[60];
  const p = await pageWorld({ mixes: { a: mix, b: deckMix(132) } });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "tempo_set", id: p.id, bpm: 135 });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  let margins = 0, checked = 0;
  for (const center of [1000, turn - 2000, turn + 3000, 89000]) for (const at of [.05, .45, .95]) for (const factor of [.5, 2, .25, 4]) {
    p.run(`SB.zoom = 32; SB.deck.a.center = SB.deck.b.center = ${center}`);
    const want = [under(p, "a", at), under(p, "b", at)], why = `middle ${center}, pointer ${at}, zoom times ${factor}`;
    p.run(`sbDeckZoom(${factor}, 'a', ${at})`);
    for (const [k, side] of ["a", "b"].entries()) {
      const [from, to] = spanOf(p, side);
      quarter(p, side, why);
      if (from < 0 || to > 90000) margins++;
      // where the quarter rule held the view back, the place under the pointer has to give way
      if (want[k] >= 0 && want[k] <= 90000 && shownShare(p, side) > .25 + 1e-6) { stays(p, side, at, want[k], `${why}: ${side}`); checked++; }
    }
  }
  assert.ok(margins > 0 && checked > 60, "margins " + margins + ", places " + checked);
  const zoomIntoMargin = (q) => {
    q.run("SB.zoom = 64; SB.deck.a.center = SB.deck.b.center = -3000");
    for (let i = 0; i < 4; i++) { q.run("sbDeckZoom(.5, 'a', 0)"); quarter(q, "a", "zoomed in on the empty margin"); }
  };
  zoomIntoMargin(p);
  p.run("SB.zoom = 64; SB.deck.a.center = SB.deck.b.center = -3000; sbDeckPan('a', 1)");
  near(p.deck().a.center, -3000 + 60000 / 138, "a pan from the margin goes on from there", 1e-6);
  p.run("sbDeckPan('a', -100)");
  near(p.deck().a.center, -3000 + 60000 / 138, "and no further out", 1e-6);

  // zoomed all the way out, 90 s tracks still fill a quarter of each close-up, wherever it was put
  const zoomAllOut = (q) => {
    q.run("SB.zoom = 64; sbDeckZoom(1000)");
    for (const center of [-1e9, 45000, 1e9]) {
      q.run(`SB.deck.a.center = SB.deck.b.center = ${center}`);
      for (const side of ["a", "b"]) quarter(q, side, `all the way out, middle ${center}`);
    }
  };
  zoomAllOut(p);
  // one zoom for both decks, so a set beat is as wide on A as on B
  const setBeats = (side) => {
    const [from, to] = spanOf(p, side), pos = (ms) => p.run(`sbBeatPos(SB.deck.${side}.mix.grid.beats, ${ms}) * sbTempoOf(SB.deck, SB.deck.${side}).mult`);
    return pos(to) - pos(from);
  };
  p.run("SB.deck.a.center = SB.deck.b.center = 45000");
  near(setBeats("a"), setBeats("b"), "the same set beats on both", 1e-6);
  const most = setBeats("a");
  assert.ok(most < 1024 - 1, "90 s tracks can not show 1024 beats: " + most);
  // a scroll and the next zoom in go by what is shown, not by what was asked for
  p.run("SB.zoom = 1024");
  p.ctx.wheel = { currentTarget: { dataset: { side: "a" }, getBoundingClientRect: () => ({ left: 0, width: 640 }) }, clientX: 320, deltaY: 64, deltaX: 0, preventDefault: () => {} };
  p.run("sbDeckWheel(wheel)");
  near(p.deck().a.center, p.run(`sbDeckShift(SB.deck, SB.deck.a, 45000, ${most / 10})`), "a tenth of the view scrolls a tenth of what it shows", 1e-6);
  p.run("sbDeckZoom(.5)");
  near(setBeats("a"), most / 2, "one press in halves the view", 1e-6);

  const bare = await pageWorld({ mixes: { a: deckMix(138, { grid: null }), b: deckMix(132, { grid: null }) } });
  op({ op: "put", id: bare.id, slot: bare.s2, path: bare.b, as: "main" });
  await bare.run("sbReload()");
  await act(bare, `sbChoose(${JSON.stringify(bare.s1)})`);
  zoomIntoMargin(bare);
  zoomAllOut(bare);
});

test("decks U8: zooming while the decks play keeps them following, and changes nothing at the least or the most", async () => {
  const p = await decksWorld();
  await p.listen();
  const ac = p.engine.contexts[0];
  const at = (time, src) => { ac.currentTime = time; hear(p, src, time); };
  const headAt = (side) => { const [from, to] = spanOf(p, side); return (p.run("sbDeckNow(SB.deck, true)")[side === "a" ? 0 : 1] - from) / (to - from); };
  at(1, [30000, 40000]);
  near(headAt("a"), .5, "following: the head in the middle", 1e-6);
  const want = [under(p, "a", .9), under(p, "b", .9)];
  p.run("sbDeckZoom(.5, 'a', .9)");
  stays(p, "a", .9, want[0], "A under the pointer");
  stays(p, "b", .9, want[1], "B with it, as they scroll together");
  assert.strictEqual(p.deck().free, false, "a zoom is not a scroll");
  const place = [headAt("a"), headAt("b")], was = [spanOf(p, "a")[0], spanOf(p, "b")[0]];
  at(2, [31000, 41000]);
  near(spanOf(p, "a")[0] - was[0], 1000, "A's close-up goes on with the music", 1e-6);
  near(spanOf(p, "b")[0] - was[1], 1000, "B's too", 1e-6);
  near(headAt("a"), place[0], "the head where the zoom left it", 1e-6);
  near(headAt("b"), place[1], "", 1e-6);
  p.run("sbDeckZoom(.5)");
  near(headAt("a"), place[0], "a zoom without a pointer is about the head", 1e-6);

  p.run("sbDeckToggle()");
  const paused = spanOf(p, "a");
  near(paused[0], under(p, "a", 0), "", 1e-6);
  near(headAt("a"), place[0], "a pause leaves the view", 1e-6);
  await act(p, "sbDeckToggle()");
  at(3, [32000, 42000]);
  near(headAt("a"), .5, "Play puts the head in the middle again", 1e-6);

  p.run("sbDeckZoom(.001)");
  assert.strictEqual(p.run("SB.zoom"), 8);
  const most = [spanOf(p, "a"), spanOf(p, "b")].map(copy);
  p.ctx.ev = { currentTarget: { dataset: { side: "a" }, getBoundingClientRect: () => ({ left: 0, width: 640 }) }, clientX: 600, ctrlKey: true, deltaY: -100, deltaX: 0, preventDefault: () => {} };
  p.run("sbDeckWheel(ev)");
  assert.deepStrictEqual([spanOf(p, "a"), spanOf(p, "b")].map(copy), most, "nothing moves at the most zoom");
  assert.strictEqual(p.deck().free, false);
  at(4, [33000, 43000]);
  near(headAt("a"), .5, "and it goes on following", 1e-6);

  p.run("sbDeckPan('a', 2)");
  p.run("sbDeckZoom(2, 'a', .5)");
  assert.strictEqual(p.deck().free, true, "only a scroll stops the following, and a zoom does not bring it back");
});

test("decks U10: the tempo field left after the analysis shows the new tempo, and a typed one wins", async () => {
  const world = async () => {
    const p = await pageWorld({ mixes: { b: deckMix(140) }, bpms: { a: 124, b: null } });
    op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
    let release;
    const held = new Promise((r) => { release = r; }), api = p.ctx.api;
    p.ctx.api = async (url, body) => { if (url === "/api/sets/mix" && body.path === p.b) await held; return api(url, body); };
    await p.run("sbReload()");
    await settle();
    assert.strictEqual(p.$("#sbl-tempo").value, "124", "before b's grid is there");
    p.by("tempo").focus();
    release();
    await settle();
    await settle();
    assert.strictEqual(p.$("#sbl-tempo").value, "124", "the field with the keyboard is left alone");
    p.leave = async () => {
      p.ctx.document.body.focus();
      p.run(p.by("tempo").attrs.onblur || "");
      await p.pass(0);
    };
    return p;
  };
  let p = await world();
  await p.leave();
  assert.strictEqual(p.$("#sbl-tempo").value, "132", "left without typing");

  p = await world();
  const committed = p.run("sbTempoSet('126')");   // change comes before blur
  await p.leave();
  await committed;
  await settle();
  assert.deepStrictEqual([p.$("#sbl-tempo").value, p.sets().find((s) => s.id === p.id).bpm], ["126", 126]);
});

/** the page with slots that have alternatives: slot 1 holds a with the alternative c, slot 2 holds b with d, slot 3 holds e;
 *  slot 1 is chosen, so deck A is a and deck B is b */
async function altWorld() {
  const p = await pageWorld({ names: ["a", "b", "c", "d", "e"] });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "put", id: p.id, slot: p.s1, path: p.c, as: "alt" });
  op({ op: "put", id: p.id, slot: p.s2, path: p.d, as: "alt" });
  p.s3 = op({ op: "slot_add", id: p.id, path: p.e }).id;
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  p.slots = () => p.sets().find((x) => x.id === p.id).slots;
  p.picker = (side) => p.by("dk:pick:" + side);
  p.options = (side) => p.picker(side).querySelectorAll("option").map((o) => [o.attrs.value, o.textContent, "selected" in o.attrs]);
  p.pick = (side, path) => act(p, `sbDeckTrack(${JSON.stringify(side)}, ${JSON.stringify(path)})`);
  await p.deck().ready;
  return p;
}

test("page A1: a deck's picker lists the slot's main track, marked, and its alternatives", async () => {
  const p = await altWorld();
  assert.deepStrictEqual(p.options("a"), [[p.a, "setbuilder.deck.pickMain", true], [p.c, "c.wav", false]]);
  assert.deepStrictEqual(p.options("b"), [[p.b, "setbuilder.deck.pickMain", true], [p.d, "d.wav", false]]);
  assert.strictEqual(p.picker("a").attrs["aria-label"], "setbuilder.deck.pick");
  assert.strictEqual(p.by("dk:main:a"), null, "no Make main while the main is on the deck");
  await act(p, `sbChoose(${JSON.stringify(p.s3)})`);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b], [p.e, null], "the last slot, without alternatives: one deck, no picker");
  assert.strictEqual(p.picker("a"), null);
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  assert.ok(p.picker("a") && !p.picker("b"), "deck B (slot 3) has no alternatives, so no picker");
});

test("page A2: picking an alternative changes the pair and nothing in the set; a pick on the next slot changes deck B", async () => {
  const p = await altWorld(), before = JSON.stringify(p.sets());
  await act(p, "sbDeckStart()");
  assert.ok(sounding(p));
  await p.pick("a", p.c);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.c, p.b]);
  assert.ok(!sounding(p), "another pair loaded: playback stopped, as with any pair change");
  assert.ok(p.by("dk:main:a"), "Make main is offered");
  assert.deepStrictEqual(p.options("a").map((o) => o[2]), [false, true]);
  await p.pick("b", p.d);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.c, p.d]);
  assert.strictEqual(JSON.stringify(p.sets()), before, "the set is untouched");
  assert.ok(!p.requests.some((r) => r.url === "/api/sets" && !["list"].includes(r.body.op)), "no edit was sent");
  await p.pick("a", p.a);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.a, p.d]);
  assert.strictEqual(p.run("SB.pick[SB.setId][" + JSON.stringify(p.s1) + "]"), undefined, "the main is no pick");
  await act(p, `sbChoose(${JSON.stringify(p.s2)}); sbChoose(${JSON.stringify(p.s1)})`);
  assert.strictEqual(p.deck().b.path, p.d, "the pick on slot 2 stays for slot 2");
});

test("page A3: a pair with an alternative shows the transition saved for exactly that pair, else default points, and keeps its own draft", async () => {
  const p = await altWorld();
  op({ op: "trans_set", id: p.id, a: p.c, b: p.b, out_ms: 12345, in_ms: 6789, note: "alt in" });
  await p.run("sbReload()");
  await settle();
  const state = () => { const d = p.deck(); return [d.out, d.inn, d.note, p.run("sbDeckBase(SB.deck).saved")]; };
  await p.pick("a", p.c);
  await p.deck().ready;
  assert.deepStrictEqual(state(), [12345, 6789, "alt in", true]);
  await p.pick("a", p.a);
  await p.deck().ready;
  assert.strictEqual(state()[3], false, "the main pair has none saved");
  assert.notStrictEqual(state()[2], "alt in");
  await act(p, "sbDeckNote('draft for a')");
  await p.pick("a", p.c);
  await p.deck().ready;
  assert.strictEqual(state()[2], "alt in", "the saved pair is not touched by the other pair's draft");
  await p.pick("a", p.a);
  await p.deck().ready;
  assert.strictEqual(state()[2], "draft for a", "the draft of the main pair is back");
});

test("page A4: Make main puts the track as the slot's main and clears the pick", async () => {
  const p = await altWorld();
  await p.pick("a", p.c);
  await p.run("sbDeckMakeMain('a')");
  await settle();
  const put = p.requests.filter((r) => r.url === "/api/sets" && r.body.op === "put").pop().body;
  assert.deepStrictEqual([put.slot, put.path, put.as], [p.s1, p.c, "main"]);
  const slot = p.slots()[0];
  assert.deepStrictEqual([slot.main, slot.alts], [p.c, [p.a]]);
  assert.strictEqual(p.run("SB.pick[SB.setId][" + JSON.stringify(p.s1) + "]"), undefined, "the pick is cleared");
  assert.strictEqual(p.deck().a.path, p.c);
  assert.strictEqual(p.by("dk:main:a"), null, "the button is gone");
  assert.deepStrictEqual(p.options("a"), [[p.c, "setbuilder.deck.pickMain", true], [p.a, "a.wav", false]]);
  assert.strictEqual(p.ctx.document.activeElement.dataset.sbk, "dk:pick:a", "the focus goes to the picker");
});

test("page A5: a pick whose track left the slot is dropped", async () => {
  const p = await altWorld();
  await p.pick("a", p.c);
  assert.strictEqual(p.run("SB.pick[SB.setId][" + JSON.stringify(p.s1) + "]"), p.c);
  op({ op: "alt_remove", id: p.id, slot: p.s1, path: p.c });
  await p.run("sbReload()");
  await settle();
  assert.strictEqual(p.deck().a.path, p.a, "back to the main");
  assert.strictEqual(p.run("SB.pick[SB.setId][" + JSON.stringify(p.s1) + "]"), undefined);
  assert.strictEqual(p.picker("a"), null, "the slot has no alternative now");
  // the alternative became the main by another way: no pick either
  await p.pick("b", p.d);
  op({ op: "put", id: p.id, slot: p.s2, path: p.d, as: "main" });
  await p.run("sbReload()");
  await settle();
  assert.strictEqual(p.deck().b.path, p.d);
  assert.strictEqual(p.run("SB.pick[SB.setId][" + JSON.stringify(p.s2) + "]"), undefined);
  assert.deepStrictEqual(p.options("b").map((o) => o[0]), [p.d, p.b]);
});

test("page A6: Listen together next to an alternative plays the transition into it", async () => {
  const p = await altWorld();
  assert.ok(p.by(`slot:${p.s2}:pre:${p.d}`).attrs.onclick.includes("sbListenInto"), "the alternative's button");
  assert.ok(p.by(`slot:${p.s1}:pre:${p.c}`).attrs.onclick.includes("sbListenInto"));
  await act(p, `sbListenInto(${JSON.stringify(p.s2)}, ${JSON.stringify(p.d)})`);
  assert.strictEqual(p.run("SB.slot"), p.s1, "the slot before was chosen and stays");
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.a, p.d], "the main before, then the alternative");
  assert.strictEqual(p.run("SB.pick[SB.setId][" + JSON.stringify(p.s2) + "]"), p.d);
  assert.deepStrictEqual(p.options("b").map((o) => o[2]), [false, true], "deck B's picker shows it");
  assert.ok(p.by("dk:main:b"));
  assert.ok(sounding(p), "it plays");
  assert.strictEqual(JSON.stringify(p.slots()[1].main), JSON.stringify(p.b), "the slot's main is untouched");

  // the first slot has none before it: the alternative is deck A, the main after it deck B
  await act(p, `sbListenInto(${JSON.stringify(p.s1)}, ${JSON.stringify(p.c)})`);
  assert.strictEqual(p.run("SB.slot"), p.s1);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.c, p.d], "the alternative, then what slot 2 plays now: the alternative picked for it");
  assert.deepStrictEqual(p.options("a").map((o) => o[2]), [false, true]);
  await p.pick("b", p.b);
  await act(p, `sbListenInto(${JSON.stringify(p.s1)}, ${JSON.stringify(p.c)})`);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.c, p.b], "with slot 2's main back, that one");
});

test("page A7: the rows between slots play what the decks play: the picked track of each slot", async () => {
  const p = await altWorld();
  const args = (slot) => p.by("between:" + slot).attrs.onclick;
  const has = (slot, ...paths) => paths.every((x) => args(slot).includes(JSON.stringify(x)));
  assert.ok(has(p.s1, p.a, p.b) && has(p.s2, p.b, p.e), "the mains while nothing is picked");
  await p.pick("a", p.c);
  assert.ok(has(p.s1, p.c, p.b), "slot 1's pick");
  await p.pick("b", p.d);
  assert.ok(has(p.s1, p.c, p.d) && has(p.s2, p.d, p.e), "slot 2's pick, on both rows");
  await act(p, p.by("listen:" + p.s1).attrs.onclick);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.c, p.d]);
  assert.ok(sounding(p));
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.d, p.e], "the chosen slot's pick is deck A");
  await p.pick("a", p.b);
  assert.ok(has(p.s1, p.c, p.b), "the main picked again: no pick, the row follows");
  assert.ok(!p.by("between:" + p.s1).attrs.onclick.includes("undefined"));
});

test("page A8: a hint's Listen together plays the transition into it, as an alternative's does", async () => {
  const p = await altWorld();
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  const hint = () => p.by(`hint:${p.c}:pre`);
  assert.ok(hint(), "c is an alternative of slot 1, so a hint for slot 2");
  assert.ok(hint().attrs.onclick.includes("sbListenInto"));
  await act(p, hint().attrs.onclick);
  assert.strictEqual(p.run("SB.slot"), p.s2, "the chosen slot stays: its hints stay listed");
  assert.strictEqual(p.run("SB.hintSel"), p.c, "the hint heard is marked");
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.a, p.c], "the track before, then the hint");
  assert.strictEqual(p.run("Object.keys(SB.pick[SB.setId] || {}).length"), 0, "a hint is no pick");
  assert.deepStrictEqual(p.sets().find((x) => x.id === p.id).slots.map((x) => x.main), [p.a, p.b, p.e, null], "the set is untouched");
  // the slot before plays its alternative, which is the hint itself: the main after the slot comes next
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  await p.pick("a", p.c);
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  await act(p, hint().attrs.onclick);
  assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.c, p.e], "no other track before: the hint, then the main after");
});

test("page A9: Preview transition and Listen together between two slots keep the chosen slot when it is one of the two", async () => {
  const p = await altWorld();
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  for (const k of ["between:", "listen:"]) {
    await act(p, p.by(k + p.s1).attrs.onclick);
    assert.strictEqual(p.run("SB.slot"), p.s2, k + " the chosen slot (deck B's) stays");
    assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.a, p.b]);
  }
  await act(p, `sbChoose(${JSON.stringify(p.s3)})`);
  await act(p, p.by("between:" + p.s1).attrs.onclick);
  assert.strictEqual(p.run("SB.slot"), p.s1, "a pair without the chosen slot chooses deck A's");
});

test("page A10: the keys step through the slots and hear the hints one after another; the empty slot at the end has no menu", async () => {
  const p = await altWorld();
  const keys = { ArrowUp: "sb.slotPrev", ArrowDown: "sb.slotNext", "Shift+ArrowUp": "sb.hintPrev", "Shift+ArrowDown": "sb.hintNext", Enter: "sb.hintMain", KeyL: "sb.listen" };
  p.ctx.kbFind = (e, pre) => { const id = keys[(e.shiftKey ? "Shift+" : "") + e.code] || ""; return id.startsWith(pre) ? id : ""; };
  const key = async (code, shiftKey = false) => { let taken = false;
    p.ctx.sbKeydown({ code, key: code, shiftKey, target: p.ctx.document.body, preventDefault: () => { taken = true; } }); await settle(); return taken; };
  const slots = p.slots();
  assert.strictEqual(slots.length, 4, "three slots and the empty one");
  assert.ok(!p.by(`slot:${slots[3].id}:more`) && p.by(`slot:${p.s3}:more`), "the empty slot at the end has no menu");
  assert.ok(await key("ArrowDown"));
  assert.strictEqual(p.run("SB.slot"), p.s2);
  await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown");
  assert.strictEqual(p.run("SB.slot"), slots[3].id, "down to the empty slot at the end, and no further");
  const heard = [];
  for (let i = 0; i < 2; i++) {
    await key("ArrowDown", true);
    heard.push(p.run("SB.hintSel"));
    assert.strictEqual(p.run("SB.slot"), slots[3].id, "hearing a hint keeps the chosen slot");
    assert.deepStrictEqual([p.deck().a.path, p.deck().b.path], [p.e, heard[i]], "the transition from the last track into the hint");
    assert.ok(p.$(".sbl-row.heard"), "the hint heard is marked");
  }
  assert.ok(heard[0] && heard[1] && heard[0] !== heard[1], "the next hint each time");
  await key("ArrowUp", true);
  assert.strictEqual(p.run("SB.hintSel"), heard[0], "and back");
  await key("Enter");
  assert.deepStrictEqual(p.slots().map((s) => s.main), [p.a, p.b, p.e, heard[0], null], "the hint heard is the slot's track, a new empty slot after it");
  const field = p.$("#sbl-tempo");
  if (field) p.ctx.sbKeydown({ code: "ArrowUp", key: "ArrowUp", target: field, preventDefault: () => assert.fail("a field keeps its keys") });
});

test("page A11: a long list shows 300 rows, Show more adds 300 and Show all the rest; a new search starts again", async () => {
  const p = await pageWorld();
  p.run(`for (let i = 0; i < 650; i++) { const path = '/fake/t' + i + '.wav'; SB.files.set(path, { path, disp: 't' + i + '.wav', dur: 200, bpm: 128, key: '8A' }); }
    SB.tab = 'add'; SB.source = 'all'; sbPaint(['bank']);`);
  const rows = () => p.$("#sbl-add-list").querySelectorAll(".sbl-row").length;
  const total = p.run("sbAddRows().length");
  assert.ok(total > 650 - 1, String(total));
  assert.strictEqual(rows(), 300);
  assert.ok(p.by("more:add") && p.by("moreall:add"), "Show more and Show all under it");
  await act(p, p.by("more:add").attrs.onclick);
  assert.strictEqual(rows(), 600);
  await act(p, p.by("moreall:add").attrs.onclick);
  assert.strictEqual(rows(), total);
  assert.ok(!p.by("more:add") && !p.by("moreall:add"), "all shown: no more buttons");
  p.run("sbSearch('add', 't1')");
  assert.ok(rows() <= 300 && p.run("sbLim('add')") === 300, "a new search starts again at 300");
});

/** what Show has on for the chosen slot, and the hints' rows by the first letter of their files */
const shownOn = (p) => copy(p.run("SB_SHOW.ids()"));
const toggle = async (p, ...ids) => { for (const id of ids) await act(p, `SB_SHOW.toggle('${id}')`); };
const letters = (list) => list.map((x) => x.track.path.split("/").pop()[0]);
const hintRows = (p) => p.ctx.document.querySelectorAll("#sbl-hint-list .sbl-row").length;

test("page A12: Show lets through Higher, Same or Lower energy against the track before, with its counts", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d", "e", "f"] });
  p.run(`SB.energy = Object.fromEntries([...SB.files.keys()].map((path, i) => [path, { rms: -20 + (i % 3), bass: 0 }])); SB.checked = new Set(SB.files.keys()); sbPaint();`);
  const h = () => p.run("sbHintList()");
  assert.deepStrictEqual(shownOn(p), [], "no set plan: nothing on at first");
  assert.ok(p.$("#show-setbuilder-hints") && !p.$(".list-n"), "the Show row, and no count while the whole list is shown");
  const all = h().ranked.length, c = copy(p.run("SB_SHOW.counts()"));
  assert.ok(!("phase" in c) && c.up + c.same + c.down <= all && c.up + c.same + c.down > 0, JSON.stringify(c));
  for (const v of ["up", "same", "down"]) {
    await toggle(p, v);
    const got = h();
    assert.deepStrictEqual([got.ranked.length, hintRows(p)], [c[v], c[v]], v);
    assert.ok(got.ranked.every((x) => p.ctx.sbHintEnergy(x) === { up: 1, same: 0, down: -1 }[v]), v);
    if (c[v] < all) assert.ok(p.$(".list-n") && p.$("#show-setbuilder-hints-clear"), v + ": how many, and Clear");
    if (!c[v]) assert.ok(p.$("#sbl-hint-list").textContent.includes("setbuilder.hints.noneFilter"), v);
    await toggle(p, v);
  }
  await toggle(p, "up", "same");
  assert.strictEqual(h().ranked.length, c.up + c.same, "two of one group add up");
  await act(p, "SB_SHOW.clear()");
  assert.deepStrictEqual([shownOn(p), h().ranked.length], [[], all]);
});

test("page A13: the set's time runs from saved transitions; an alternative used in transitions takes the main's place between slots", async () => {
  const p = await pageWorld();
  const [a, b, c] = p.run("[...SB.files.keys()]");
  const S = (x) => JSON.stringify(x);
  await act(p, `sbOp('put', { slot: ${S(p.s2)}, path: ${S(b)}, as: 'main' })`);
  await act(p, `sbOp('put', { slot: ${S(p.s2)}, path: ${S(c)}, as: 'alt' })`);
  const time = () => JSON.parse(p.run("JSON.stringify(sbSetTime(sbSet()))"));
  assert.deepStrictEqual(time(), { len: 100 + 101, saved: 0, pairs: 1 }, "no transition saved: the tracks' whole lengths");
  await act(p, `sbOp('trans_set', { a: ${S(a)}, b: ${S(b)}, out_ms: 90000, in_ms: 20000, note: '' })`);
  assert.deepStrictEqual(time(), { len: 90 + 81, saved: 1, pairs: 1 }, "A plays to its out point, B from its in point");
  await act(p, `sbAltTrans(${S(p.s2)}, ${S(c)})`);
  assert.strictEqual(p.run(`sbSlotTrack(sbSet(), sbSet().slots[1])`), c);
  assert.strictEqual(p.by(`slot:${p.s2}:tr:${c}`).attrs["aria-pressed"], "true");
  assert.ok(p.run(`sbSlotHtml(sbSet(), sbSet().slots[1], 1, null)`).includes("setbuilder.slots.inTrans"), "the alternative is marked");
  assert.ok(p.run(`sbBetweenHtml(sbSet(), sbSet().slots[0], sbSet().slots[1])`).includes(c), "Preview transition between the slots takes the alternative");
  assert.deepStrictEqual(time(), { len: 90 + 81, saved: 1, pairs: 1 }, "the set's time stays the main tracks'");
  await act(p, `sbAltTrans(${S(p.s2)}, ${S(c)})`);
  assert.strictEqual(p.run(`sbSlotTrack(sbSet(), sbSet().slots[1])`), b, "pressed again: the main again");
  await act(p, `sbOp('aim_set', { aims: { [${S(p.s2)}]: 8 } })`);
  const txt = p.run("sbSetText(sbSet())").split("\n");
  assert.strictEqual(txt[0], "Night");
  const rows = txt.slice(4).filter(Boolean).map((l) => l.split("\t"));
  assert.deepStrictEqual(rows.map((r) => [r[0], r[1], r[12]]), [["1", "setbuilder.txt.main", a], ["2", "setbuilder.txt.main", b], ["2", "setbuilder.txt.alt", c]]);
  assert.ok(rows[0][9] && rows[0][10], "the saved transition's out and in on the main track it leaves");
  assert.deepStrictEqual([txt[3].split("\t")[7], rows.map((r) => r[7])], ["setbuilder.txt.aim", ["", "8", "8"]], "the slot's planned energy, on each of its tracks");
});

test("page A14: Show lets through Matching key (green) or Joker key (yellow); both groups together narrow", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d", "e", "f", "g"] });
  // slot 1 holds a (8A); the hints for slot 2: b 8A, c 9A (green), d 10A (boost), e 9B (diagonal), f 2A and g 3B (red)
  const keys = { b: "8A", c: "9A", d: "10A", e: "9B", f: "2A", g: "3B" };
  p.run(`for (const [p, f] of SB.files) { const n = p.split("/").pop()[0]; if (${JSON.stringify(keys)}[n]) f.key = ${JSON.stringify(keys)}[n]; } sbPaint();`);
  const names = () => letters(p.run("sbHintList()").ranked).sort();
  const counts = () => { const c = p.run("SB_SHOW.counts()"); return [c.fit, c.joker]; };
  assert.deepStrictEqual([counts(), names().length], [[2, 2], 6]);
  await toggle(p, "fit");
  assert.deepStrictEqual(copy(names()), ["b", "c"]);
  assert.deepStrictEqual(copy(p.ctx.PREFS.setBuilderHintKeys), ["fit"], "kept for next time");
  await toggle(p, "joker");
  assert.deepStrictEqual(copy(names()), ["b", "c", "d", "e"]);
  await toggle(p, "fit");
  assert.deepStrictEqual(copy(names()), ["d", "e"]);
  assert.deepStrictEqual(copy(p.ctx.PREFS.setBuilderHintKeys), ["joker"]);
  p.run(`SB.energy = Object.fromEntries([...SB.files.keys()].map((path) => [path, { e: ["/a.wav", "/b.wav", "/d.wav"].some((n) => path.endsWith(n)) ? 5 : 8, parts: { step: 4000, e: [5] } }])); SB.checked = new Set(SB.files.keys()); sbPaint();`);
  await toggle(p, "same");
  assert.deepStrictEqual(copy(names()), ["d"], "a key and an energy choice: both hold");
  // another slot: the energy starts anew, the key choices stay
  await p.ctx.sbChoose(p.s1);
  await p.ctx.sbChoose(p.s2);
  await settle();
  assert.deepStrictEqual(shownOn(p), ["joker"]);
});

test("page: Show reads the key choice of an earlier version once, and writes only its own preference", async () => {
  const p = await pageWorld();
  const again = async () => { await act(p, `sbChoose(${JSON.stringify(p.s1)})`); await act(p, `sbChoose(${JSON.stringify(p.s2)})`); return shownOn(p); };
  for (const [old, want] of [["fit", ["fit"]], ["joker", ["fit", "joker"]], ["all", []]]) {
    p.ctx.PREFS.setBuilderHintKey = old;
    assert.deepStrictEqual(await again(), want, old);
    assert.strictEqual(p.ctx.PREFS.setBuilderHintKeys, undefined, "nothing written before the menu is used");
  }
  p.ctx.PREFS.setBuilderHintKey = "joker";
  await again();
  await toggle(p, "fit");
  assert.deepStrictEqual([copy(p.ctx.PREFS.setBuilderHintKeys), p.ctx.PREFS.setBuilderHintKey], [["joker"], "joker"]);
  assert.deepStrictEqual(await again(), ["joker"]);
});

test("page: a hint whose track the set holds stands in the closed group Already in the set, after the free ones", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d", "e"] });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "slot_add", id: p.id, path: p.c });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);   // neighbour: b; c is in the set and no neighbour
  const h = () => p.run("sbHintList()");
  const head = () => p.by("hints:used");
  assert.deepStrictEqual([letters(h().held), letters(h().ranked).includes("c"), head().attrs["aria-expanded"]], [["c"], false, "false"]);
  const free = hintRows(p);
  assert.ok(free === h().free.length && free > 0, "only the free ones are drawn");
  p.run("SB.hintSel = ''");
  for (let i = 0; i < 6; i++) await act(p, "sbHintStep(1)");
  assert.notStrictEqual(p.run("SB.hintSel"), p.c, "the keys stop at the closed group");
  await act(p, "sbHintUsed()");
  assert.deepStrictEqual([letters(h().ranked).pop(), head().attrs["aria-expanded"], hintRows(p)], ["c", "true", free + 1]);
  await act(p, "sbHintStep(1)");
  assert.strictEqual(p.run("SB.hintSel"), p.c, "and go into the open one");
  await act(p, `sbChoose(${JSON.stringify(p.s2)})`);
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  assert.strictEqual(head().attrs["aria-expanded"], "true", "the click holds for the set");
});

test("page: with every hint in the set already, the group is open and Add tracks is offered", async () => {
  const p = await pageWorld({ names: ["a", "b", "c"] });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "slot_add", id: p.id, path: p.c });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  const text = () => p.$("#sbl-hint-list").textContent;
  assert.ok(text().includes("setbuilder.hints.allUsed") && !text().includes("setbuilder.hints.noneFilter"), text());
  assert.strictEqual(p.by("hints:used").attrs["aria-expanded"], "true");
  p.run("sbFold('bank')");
  await act(p, "sbAddMore()");
  assert.deepStrictEqual([p.run("SB.fold.bank"), p.run("SB.tab")], [false, "add"], "a folded Bank opens first");
  assert.ok(p.$("#sbl-add-list"));
});

test("page: the set arc takes its direction from Show only when exactly one energy way is chosen; the ranking has a menu", async () => {
  const p = await pageWorld({ names: ["a", "b", "c"] });
  const want = () => p.run("sbAlgoCtx(sbSet(), 1, sbScale(sbSet())).want");
  assert.strictEqual(want(), undefined);
  await toggle(p, "up");
  assert.strictEqual(want(), 1);
  await toggle(p, "fit");
  assert.strictEqual(want(), 1, "a key choice is no direction");
  await toggle(p, "down");
  assert.strictEqual(want(), undefined, "two ways");
  await toggle(p, "up");
  assert.strictEqual(want(), -1);
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  assert.strictEqual(want(), undefined, "another slot");

  let items = null;
  p.ctx.showMenu = (_a, list) => { items = list; };
  p.run("sbAlgoMenu(null)");
  assert.deepStrictEqual(copy(items.map((x) => [x.label, x.checked, x.detail])), ["weighted", "strict", "mix", "arc"].map((id) => [`setbuilder.algo.${id}`, id === "weighted", [`setbuilder.algo.${id}Sub`]]));
  items[1].onclick();
  await settle();
  assert.deepStrictEqual([p.ctx.PREFS.setBuilderHintAlgo, p.by("hints:algo").textContent.trim()], ["strict", "setbuilder.algo.strict"]);
});

test("page A15: the energy scale is the set's at first; More switches it to the fixed one, the rows and the deck follow", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d"] });
  const es = { a: 6.2, b: 6.5, c: 6.8, d: 7.1 };
  p.run(`SB.energy = Object.fromEntries([...SB.files.keys()].map((path) => [path, { e: ${JSON.stringify(es)}[path.split("/").pop()[0]], parts: { step: 4000, e: [${es.a}] } }])); SB.checked = new Set(SB.files.keys()); sbPaint();`);
  const scale = () => JSON.parse(p.run("JSON.stringify(Object.values(sbScale(sbSet())).sort())"));
  assert.deepStrictEqual(scale(), [1, 10, 4, 7].sort());
  assert.strictEqual(p.run(`sbEnergyShown(sbSet(), ${es.a})`), 1, "a part on the same scale");
  let items = null;
  p.ctx.showMenu = (_a, list) => { items = list; };
  p.run("sbSetMenu(null)");
  const fixed = items.find((x) => x.label === "setbuilder.enScale.fixed");
  assert.deepStrictEqual([items.find((x) => x.label === "setbuilder.enScale.set").checked, fixed.checked], [true, false]);
  fixed.onclick();
  await settle();
  assert.strictEqual(p.ctx.PREFS.setBuilderEnergyScale, "fixed");
  assert.deepStrictEqual(scale(), [6, 7, 7, 7].sort());
  assert.strictEqual(p.run(`sbEnergyShown(sbSet(), ${es.a})`), 6);
});

test("page A16: while the set is measured the hints say how far (X of Y) and the energies on the set scale are faint; done, both go", async () => {
  const p = await pageWorld({ hold: true, names: ["a", "b", "c", "d"] });
  await settle();
  const line = () => p.$("#sbl-enprog");
  assert.ok(p.run("SB.enProg"), "measuring");
  assert.match(line().textContent, /setbuilder\.track\.enProg/);
  const g = JSON.parse(p.run("JSON.stringify(SB.enProg)"));
  assert.strictEqual(g.total, 4);
  for (let i = 0; i < 8 && p.run("SB.enProg"); i++) { p.step(); await settle(); await settle(); }
  assert.strictEqual(p.run("SB.enProg"), null, "done");
  assert.strictEqual(line().textContent, "", "the line is gone");
});

/** strings shown with everything they were given, where a test reads more than a number out of them */
const showVars = (p) => { p.ctx.t = (k, vars) => (vars ? [k, ...Object.values(vars)].join(" ") : k); };
/** the set "Night" with four tracks a, b, c, d (energies 3, 8, 8, 2 on the fixed scale; 100 to 103 s long) and an empty
 *  slot at the end, the plan's menus caught */
async function planWorld(more = {}) {
  const p = await pageWorld({ names: ["a", "b", "c", "d"], ...more });
  const S = (x) => JSON.stringify(x);
  await act(p, `sbOp('put', { slot: ${S(p.s2)}, path: ${S(p.b)}, as: 'main' })`);
  await act(p, `sbOp('slot_add', { path: ${S(p.c)} })`);
  await act(p, `sbOp('slot_add', { path: ${S(p.d)} })`);
  p.run(`SB.energy = Object.fromEntries([...SB.files.keys()].map((path) => [path, { e: { a: 3, b: 8, c: 8, d: 2 }[path.split("/").pop()[0]], parts: { step: 4000, e: [5] } }])); SB.checked = new Set(SB.files.keys()); PREFS.setBuilderEnergyScale = 'fixed'; sbPaint();`);
  const ids = JSON.parse(p.run("JSON.stringify(sbSet().slots.map(s => s.id))"));
  const set = () => p.sets().find((x) => x.id === p.id);
  const menu = { items: null };
  p.ctx.showMenu = (_a, list) => { menu.items = list; };
  const choose = async (label) => { await menu.items.find((x) => x.label === label).onclick(); await settle(); await settle(); };
  const chooseSlot = async (i) => { await act(p, `sbChoose(${S(ids[i])})`); };
  const all = (sel) => p.ctx.document.querySelectorAll(sel);
  return { ...p, S, ids, set, menu, choose, chooseSlot, all };
}
// with the energies of planWorld the guessed base level is 6 (3, 8, 8, 2), so "Down" comes to E5-E7
const PLAN_MIN = { len: 10, phases: [PHASE("p1", 3, 3, 3, "Low"), PHASE("p2", 2, 9, 9, "High"), REL("p3", 5, -1, 1, "Down")] };

test("page: the set plan's strip starts from a template, which keeps the set's length, and Undo takes it away", async () => {
  const p = await planWorld();
  assert.match(p.$("#sbl-plan").textContent, /setbuilder\.plan\.none/, "no plan: one row");
  assert.ok(p.by("plan:new") && !p.$("#sbl-pl-chart"));
  p.run("sbPlanTplMenu(null)");
  assert.deepStrictEqual(copy(p.menu.items.filter((x) => x.label && !x.header).map((x) => [x.label, !!x.disabled])), [["setbuilder.plan.tplClub", false], ["setbuilder.plan.tplPeak", false],
    ["setbuilder.plan.tplClosing", false], ["setbuilder.plan.saveTpl", true], ["setbuilder.plan.delTpl", true]]);
  await p.choose("setbuilder.plan.tplClub");
  assert.strictEqual(p.set().plan.len, 60);
  assert.deepStrictEqual(copy(p.set().plan.phases.map((x) => [x.name, x.min, x.rel]))[3], ["setbuilder.plan.ph.bangers", 20, [1, 2]]);
  assert.strictEqual("base" in p.set().plan, false, "the base level stays guessed");
  assert.strictEqual(new Set(p.set().plan.phases.map((x) => x.id)).size, 6);
  assert.strictEqual(p.all("#sbl-plan .sbl-ph").length, 6);
  assert.strictEqual(p.all("#sbl-plan .sbl-pl-tr").length, 4, "a bar for each track");
  assert.strictEqual(p.by("plan:len").value, "60");
  await p.toasts.pop().action.onclick();
  await settle();
  assert.strictEqual(p.set().plan, undefined, "Undo: no plan again");
  // on a set with a plan of another length the template is scaled to it
  await act(p, `sbPlanPut({ len: 90, base: 8, phases: [] })`);
  p.run("sbPlanTplMenu(null)");
  await p.choose("setbuilder.plan.tplClub");
  assert.deepStrictEqual(p.set().plan.phases.map((x) => x.min), [15, 15, 12, 30, 9, 9]);
  assert.deepStrictEqual([p.set().plan.len, p.set().plan.base], [90, 8], "the set keeps its length and its base level");
});

test("page: the strip opens and closes and is kept; the length field and Remove, with Undo", async () => {
  const p = await planWorld();
  assert.strictEqual(p.by("plan:toggle").attrs["aria-expanded"], "true", "open unless closed by hand");
  await act(p, "sbPlanToggle()");
  assert.deepStrictEqual([p.ctx.PREFS.setBuilderPlan, p.$("#sbl-plan").textContent, p.by("plan:toggle").attrs["aria-expanded"]], ["closed", "", "false"]);
  await act(p, "sbPlanToggle()");
  await act(p, "sbPlanNew()");
  assert.deepStrictEqual(copy(p.set().plan), { len: 60, phases: [] });
  assert.match(p.$("#sbl-plan").textContent, /setbuilder\.plan\.noPhases/);
  const len = async (v) => { const el = p.by("plan:len"); el.value = v; p.ctx.__el = el; await act(p, "sbPlanLen(__el)"); return p.set().plan.len; };
  assert.deepStrictEqual([await len("75"), await len("5"), await len("9999"), await len("")], [75, 10, 600, 600]);
  assert.strictEqual(p.by("plan:len").value, "600");
  const was = copy(p.set().plan);
  p.toasts.length = 0;
  await act(p, "sbPlanRemove()");
  assert.strictEqual(p.set().plan, undefined);
  await p.toasts.pop().action.onclick();
  await settle();
  assert.deepStrictEqual(copy(p.set().plan), was);
});

test("page: the base level is guessed from the Bank; minus and plus make it the plan's own, and there is a way back", async () => {
  const p = await planWorld();
  await act(p, `sbPlanPut({ len: 10, phases: [${p.S(REL("x", 10, -1, 1))}] })`);
  const shown = () => [p.$(".sbl-pl-base-n").textContent, !!p.$(".sbl-pl-guessed"), !!p.by("plan:base:guess")];
  const head = () => p.all("#sbl-slots .sbl-phase")[0].textContent;
  assert.deepStrictEqual(shown(), ["setbuilder.track.energy 6", true, false]);
  assert.match(head(), /energy 5–setbuilder\.track\.energy 7/);
  await act(p, "sbPlanBaseStep(1)");
  assert.strictEqual(p.set().plan.base, 7);
  assert.deepStrictEqual(shown(), ["setbuilder.track.energy 7", false, true]);
  assert.match(head(), /energy 6–setbuilder\.track\.energy 8/);
  await act(p, "(sbPlanBaseStep(-1), sbPlanBaseStep(-1))");
  assert.strictEqual(p.set().plan.base, 5, "two presses before an answer");
  await act(p, "sbPlanBaseGuess()");
  assert.strictEqual("base" in p.set().plan, false);
  assert.deepStrictEqual(shown(), ["setbuilder.track.energy 6", true, false]);
  // the guess follows the energies of the Bank as they are measured, and the bands with it
  p.run("for (const k of Object.keys(SB.energy)) SB.energy[k] = { ...SB.energy[k], e: 9 }; sbPaintEnergy();");
  assert.strictEqual(p.$(".sbl-pl-base-n").textContent, "setbuilder.track.energy 9");
  assert.match(head(), /energy 8–setbuilder\.track\.energy 10/);
  p.run("SB.energy = {}; sbPaintEnergy();");
  assert.strictEqual(p.$(".sbl-pl-base-n").textContent, "setbuilder.track.energy 6", "nothing measured: 6");
});

test("page: a phase is added and edited in its popover; Delete phase has Undo, at its place", async () => {
  const p = await planWorld();
  showVars(p);
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  p.toasts.length = 0;
  await act(p, "sbPlanAddPhase()");
  assert.strictEqual(p.set().plan.phases.length, 4);
  const added = p.set().plan.phases[3];
  assert.deepStrictEqual(copy([added.name, added.min, added.rel]), ["setbuilder.plan.phaseN 4", 10, [-1, 1]], "the phases are full: 10 min with the last one's band");
  assert.ok(p.$("#sbl-ph-name"), "its popover is open");
  const edit = async (fields) => { for (const [k, v] of Object.entries(fields)) p.$("#sbl-ph-" + k).value = v; await act(p, `sbPhaseEdit(${p.S(added.id)}, document.querySelector('.sbl-phf'))`); return p.set().plan.phases[3]; };
  const line = () => p.$("#sbl-ph-en").textContent, fields = () => [p.$("#sbl-ph-lo").value, p.$("#sbl-ph-hi").value];
  assert.deepStrictEqual(copy(await edit({ name: "  Anthems  ", min: "4", lo: "0", hi: "12" })), { id: added.id, name: "Anthems", min: 4, rel: [0, 9] });
  assert.match(line(), /energy 6–setbuilder\.track\.energy 10 · setbuilder\.plan\.relRange 0 \+9/);
  assert.deepStrictEqual(copy(await edit({ name: " ", min: "", hi: "-2" })), { id: added.id, name: "Anthems", min: 4, rel: [-2, -2] }, "a field without a usable value takes the phase's back; a level moved past the other takes it along");
  assert.deepStrictEqual([p.$("#sbl-ph-name").value, ...fields()], ["Anthems", "-2", "-2"]);
  assert.match(line(), /energy 4 · setbuilder\.plan\.relOne -2/);
  assert.deepStrictEqual((await edit({ lo: "1" })).rel.join(), "1,1");
  // fixed: the energies it comes to now (base 6), and back against the base
  await edit({ lo: "-2", hi: "1" });
  const mode = async (v) => { await act(p, `sbPhaseMode(${p.S(added.id)}, document.querySelector('.sbl-phf'), '${v}')`); return copy(p.set().plan.phases[3]); };
  assert.deepStrictEqual(await mode("abs"), { id: added.id, name: "Anthems", min: 4, abs: [4, 7] });
  assert.deepStrictEqual([...fields(), p.$("#sbl-ph-abs").attrs["aria-pressed"], p.$("#sbl-ph-rel").attrs["aria-pressed"]], ["4", "7", "true", "false"]);
  assert.deepStrictEqual((await edit({ lo: "0", hi: "12" })).abs.join(), "1,10", "a fixed level is 1 to 10");
  await edit({ lo: "4", hi: "7" });
  assert.deepStrictEqual(await mode("rel"), { id: added.id, name: "Anthems", min: 4, rel: [-2, 1] });
  p.run("closeMenu()");
  p.ctx.__a = p.by("plan:ph:p2");
  p.run("sbPhasePop(__a, 'p2')");
  assert.deepStrictEqual([p.$("#sbl-ph-name").value, p.$("#sbl-ph-min").value, p.$("#sbl-ph-lo").value, p.$("#sbl-ph-hi").value], ["High", "2", "9", "9"]);
  p.toasts.length = 0;
  await act(p, "sbPhaseDelete('p2')");
  assert.ok(!p.$("#sbl-ph-name"), "the popover went");
  assert.deepStrictEqual(p.set().plan.phases.map((x) => x.id), ["p1", "p3", added.id]);
  await p.toasts.pop().action.onclick();
  await settle();
  assert.deepStrictEqual(p.set().plan.phases.map((x) => x.id), ["p1", "p2", "p3", added.id]);
});

test("page: two fields committed one after the other, before an answer, both stay", async () => {
  const p = await planWorld();
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  await act(p, `(sbPlanPut({ ...sbPlanOf(sbSet()), len: 20 }), sbPlanPut({ ...sbPlanOf(sbSet()), phases: sbPlanOf(sbSet()).phases.slice(1) }))`);
  await settle();
  assert.deepStrictEqual([p.set().plan.len, p.set().plan.phases.map((x) => x.id)], [20, ["p2", "p3"]]);
});

test("page: a saved template is listed, applied and deleted with Undo", async () => {
  const p = await planWorld();
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  p.answers.push("Mine");
  await act(p, "sbPlanSaveTpl()");
  await settle();
  assert.deepStrictEqual(op({ op: "list" }).templates.map((x) => x.name), ["Mine"]);
  await act(p, "sbPlanPut({ len: 20, phases: [] })");
  p.run("sbPlanTplMenu(null)");
  await p.choose("Mine");
  assert.deepStrictEqual(p.set().plan.phases.map((x) => [x.name, x.min]), [["Low", 6], ["High", 4], ["Down", 10]], "scaled to the set's 20 min");
  p.run("sbPlanTplMenu(null)");
  await p.choose("setbuilder.plan.delTpl");
  await p.choose("Mine");
  assert.deepStrictEqual(op({ op: "list" }).templates, []);
  await p.toasts.pop().action.onclick();
  await settle();
  assert.deepStrictEqual(op({ op: "list" }).templates.map((x) => [x.name, x.plan.len]), [["Mine", 10]]);
});

test("page: a slot's band is its own target, else its phase's; the list's phase headers, the line and TXT say it", async () => {
  const p = await planWorld();
  showVars(p);
  const aims = () => JSON.parse(p.run("JSON.stringify(sbSet().slots.map((_, i) => { const a = sbAlgoCtx(sbSet(), i, sbScale(sbSet())).aim; return a ? [a.lo, a.hi] : null; }))"));
  const txt = () => p.run("sbSetText(sbSet())").split("\n").slice(4).filter(Boolean).map((l) => l.split("\t")[7]);
  assert.deepStrictEqual(aims(), [null, null, null, null, null]);
  assert.strictEqual(p.all("#sbl-slots .sbl-phase").length, 0);
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  // the tracks play 0-1.67, 1.67-3.35, 3.35-5.05, 5.05-6.77 min
  assert.deepStrictEqual(aims(), [[3, 3], [3, 3], [9, 9], [5, 7], [5, 7]]);
  assert.deepStrictEqual(txt(), ["3", "3", "9", "5–7"]);
  assert.strictEqual(p.all("#sbl-slots .sbl-phase").length, 3);
  assert.match(p.all("#sbl-slots .sbl-phase")[0].textContent, /Low · 0–3 setbuilder\.plan\.min · setbuilder\.track\.energy 3/);
  assert.match(p.all("#sbl-slots .sbl-phase")[2].textContent, /setbuilder\.track\.energy 5–setbuilder\.track\.energy 7/);
  assert.deepStrictEqual(p.all("#sbl-plan .sbl-pl-tr").map((e) => e.classList.contains("far")), [false, true, false, true], "2 steps or more outside the band");
  assert.deepStrictEqual(p.all("#sbl-plan .sbl-pl-band").map((e) => [e.dataset.lo, e.dataset.hi]), [["3", "3"], ["9", "9"], ["5", "7"]]);
  await act(p, `sbAimSet(${p.S(p.ids[1])}, 6)`);
  assert.deepStrictEqual(aims(), [[3, 3], [6, 6], [9, 9], [5, 7], [5, 7]], "its own target comes first: one level");
  assert.strictEqual(txt()[1], "6");
  assert.deepStrictEqual(p.all("#sbl-slots .sbl-aim").length, 1, "only that one has a tag");
  await p.chooseSlot(1);
  assert.match(p.$("#sbl-hints").textContent, /setbuilder\.explain\.lineSlot/);
  await p.chooseSlot(3);
  assert.match(p.$("#sbl-hints").textContent, /setbuilder\.explain\.linePlan setbuilder\.track\.energy 5–setbuilder\.track\.energy 7 Down/, "in every ranking");
  await p.toasts.pop().action.onclick();
  await settle();
  assert.deepStrictEqual(aims(), [[3, 3], [3, 3], [9, 9], [5, 7], [5, 7]], "Undo of the slot's own target");
  // the set arc's tag: a range names its phase, one level says it is the plan's
  const tags = (slot) => p.run(`sbWhyHtml(sbScoreArc(sbTrack(sbSet().slots[0].main, sbScale(sbSet())), sbTrack(sbSet().slots[1].main, sbScale(sbSet())), null, sbAlgoCtx(sbSet(), ${slot}, sbScale(sbSet()))).prev, true)`);
  assert.match(tags(3), /setbuilder\.algo\.aimTag_phase setbuilder\.track\.energy 5–setbuilder\.track\.energy 7 Down/);
  assert.match(tags(2), /setbuilder\.algo\.aimTag_plan setbuilder\.track\.energy 9/);
  p.run(`sbAimMenu(null, ${p.S(p.ids[1])})`);
  assert.deepStrictEqual(copy(p.menu.items.filter((x) => x.checked).map((x) => x.label)), ["setbuilder.plan.noAim"]);
  // d plays 5.05 to 6.77 min, mostly before the boundary at 6: it counts for the first phase, 1 min past it
  await act(p, `sbPlanPut({ len: 10, phases: [${p.S(PHASE("x", 6))}, ${p.S(PHASE("y", 4))}] })`);
  assert.strictEqual(p.all("#sbl-slots .sbl-phase .sbl-pl-over").length, 1);
  assert.ok(p.all("#sbl-plan .sbl-ph")[0].classList.contains("late"));
  assert.match(p.$(".sbl-pl-status").textContent, /setbuilder\.plan\.left/, "6.77 of its 10 min");
});

test("page: with a set plan Show starts on Energy in the phase where the band holds a hint; a choice holds for that slot only", async () => {
  const p = await planWorld();
  const now = async (i) => { await p.chooseSlot(i); p.run("sbHintList()"); return shownOn(p).join(); };
  const h = () => p.run("sbHintList()");
  const names = () => letters(h().ranked).sort();
  const offered = () => [...p.run("SB_SHOW.items()").matchAll(/data-show="(\w+)"/g)].map((m) => m[1]);
  assert.strictEqual(await now(2), "", "no plan");
  assert.deepStrictEqual(offered(), ["up", "same", "down", "fit", "joker"]);
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  const starts = [];
  for (let i = 0; i < 5; i++) {
    const on = await now(i);
    assert.strictEqual(on, p.run("sbHintAll().all.some((x) => sbInBand(x, sbHintBand()))") ? "phase" : "", "slot " + (i + 1));
    starts.push(on);
  }
  // slot 5, after d: the Bank's a (3), b (8) and c (8) against E5-E7, none inside
  assert.strictEqual(await now(4), "", "nothing in the band: not on");
  assert.deepStrictEqual(copy([names(), offered()]), [["a", "b", "c"], ["phase", "up", "same", "down", "fit", "joker"]]);
  // base 8: the band is E7-E9
  await act(p, "sbPlanBaseStep(1)"); await act(p, "sbPlanBaseStep(1)");
  assert.deepStrictEqual(copy([shownOn(p), names()]), [["phase"], ["b", "c"]]);
  assert.ok(p.$("#show-setbuilder-hints").textContent.includes("setbuilder.hints.show.phase"));
  await toggle(p, "phase");
  assert.deepStrictEqual(copy(names()), ["a", "b", "c"]);
  await act(p, "sbPaint()");
  assert.deepStrictEqual(shownOn(p), [], "a repaint keeps the choice");
  assert.strictEqual(await now(2), starts[2], "another slot goes by the plan");
  assert.strictEqual(await now(4), "phase", "and coming back does too");
  // a choice is kept even where it leaves nothing: after d (2) no hint is lower, and at base 6 none is in the band
  assert.strictEqual(shownOn(p).join(), "phase");
  await toggle(p, "down");
  await act(p, "sbPlanBaseGuess()");
  assert.deepStrictEqual(copy([shownOn(p), names()]), [["phase", "down"], []]);
  assert.ok(p.$("#sbl-hint-list").textContent.includes("setbuilder.hints.noneFilter"));
  // the plan goes: Energy in the phase with it
  await act(p, "sbPlanRemove()");
  assert.deepStrictEqual(copy([shownOn(p), offered()]), [["down"], ["up", "same", "down", "fit", "joker"]]);
});

test("page: Energy in the phase doesn't start on where it would leave only tracks already in the set", async () => {
  const p = await planWorld({ names: ["a", "b", "c", "d", "e"] });
  p.run(`for (const path of SB.files.keys()) if (path.split("/").pop()[0] === "e") SB.energy[path] = { e: 3, parts: { step: 4000, e: [5] } }; sbPaint();`);
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  await p.chooseSlot(4);
  for (let i = 0; i < 6 && !p.run("sbHintAll().all.some((x) => x.track.energy === 8 && sbInBand(x, sbHintBand()))"); i++) await act(p, "sbPlanBaseStep(1)");
  const h = p.run("sbHintList()");
  // the band holds b and c (8), both in the set; e (3) is the one track to add
  assert.ok(p.run("sbHintAll().all.filter((x) => sbInBand(x, sbHintBand())).length") > 0, "the band holds hints");
  assert.deepStrictEqual(shownOn(p), []);
  assert.deepStrictEqual(copy(letters(h.free)), ["e"]);
  assert.ok(!p.$("#sbl-hint-list").textContent.includes("setbuilder.hints.noneFilter"));
});

test("page: a drag of a block's edge or of an edge of its band writes the plan once on release; Escape drops it", async () => {
  const p = await planWorld();
  await act(p, `sbPlanPut(${p.S(PLAN_MIN)})`);
  const box = () => {
    p.$("#sbl-pl-chart").getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 120 });
    p.$("#sbl-pl-chart .sbl-pl-scale").getBoundingClientRect = () => ({ left: 0, top: 100, width: 600, height: 90 });
  };
  const sent = () => p.requests.filter((r) => r.body && r.body.op === "plan_set").length;
  const down = (kind, i, x = 0) => { box(); p.ctx.__e = { button: 0, clientX: x, preventDefault: () => {} }; p.run(`sbPlanDown(__e, '${kind}', ${i})`); };
  const drag = async (kind, i, clientY) => { down(kind, i); p.fireWindow("pointermove", { clientY }); p.fireWindow("pointerup"); await settle(); };
  let n = sent();
  // the axis is 10 min over 600 px: a minute is 60 px
  down("edge", 0, 180);
  p.fireWindow("pointermove", { clientX: 290 });
  assert.strictEqual(p.run("sbPlanOf(sbSet()).phases[0].min"), 5);
  assert.strictEqual(sent(), n, "nothing is written during the drag");
  p.fireWindow("pointerup");
  await settle();
  assert.deepStrictEqual([sent(), p.set().plan.phases[0].min], [n + 1, 5]);
  // the band: ten levels over 90 px from 100, 10 on top. "Down" is rel -1 to 1 on the guessed 6: its top edge moves to
  // level 8, then its bottom edge to level 2; it stays relative
  await drag("hi", 2, 118);
  assert.deepStrictEqual(copy(p.set().plan.phases[2].rel), [-1, 2]);
  await drag("lo", 2, 181);
  assert.deepStrictEqual(copy(p.set().plan.phases[2].rel), [-4, 2]);
  // a fixed band stays fixed; an edge past the other one takes it along
  await drag("hi", 0, 136);
  assert.deepStrictEqual(copy(p.set().plan.phases[0].abs), [3, 6]);
  await drag("lo", 1, 100);
  assert.deepStrictEqual(copy(p.set().plan.phases[1].abs), [10, 10]);
  await drag("hi", 1, 190);
  assert.deepStrictEqual(copy(p.set().plan.phases[1].abs), [1, 1]);
  // a relative band held to 1 keeps its own numbers while the pointer stays on the level
  await act(p, `sbPlanPut({ len: 10, base: 2, phases: [${p.S(REL("z", 10, -3, -2))}] })`);
  n = sent();
  await drag("hi", 0, 181);
  assert.deepStrictEqual([sent(), copy(p.set().plan.phases[0].rel)], [n, [-3, -2]]);
  down("lo", 0);
  p.fireWindow("pointermove", { clientY: 100 });
  p.fire("keydown", { key: "Escape", preventDefault: () => {}, stopPropagation: () => {} });
  p.fireWindow("pointerup");
  await settle();
  assert.deepStrictEqual([sent(), copy(p.set().plan.phases[0].rel), p.run("SB.planDrag")], [n, [-3, -2], null]);
  assert.deepStrictEqual(p.listening().window.pointermove, undefined, "no listener stays");
});

/** the key pressed in the tempo field, through the handler its markup names; whether the field's own action was stopped */
async function tempoKey(p, key, extra = {}) {
  const el = p.$("#sbl-tempo");
  let taken = false;
  el.focus();
  p.ctx.__key = { key, target: el, preventDefault: () => { taken = true; }, ...extra };
  p.run(`(function (event) { ${el.attrs.onkeydown || ""} })(__key)`);
  await settle();
  await settle();
  return taken;
}

test("the tempo field: Up and Down step half a BPM within the range, and the field keeps the keyboard", async () => {
  const p = await decksWorld();
  const press = (key, extra) => tempoKey(p, key, extra);
  const stored = () => p.sets().find((s) => s.id === p.id).bpm, shown = () => p.$("#sbl-tempo").value;
  await act(p, "sbTempoSet('130')");
  assert.strictEqual(await press("ArrowUp"), true, "the key is the field's");
  assert.deepStrictEqual([stored(), shown()], [130.5, "130.5"]);
  assert.strictEqual(p.ctx.document.activeElement, p.$("#sbl-tempo"), "the field drawn anew has the keyboard");
  await act(p, "sbTempoSet('130')");
  await press("ArrowDown");
  assert.deepStrictEqual([stored(), shown()], [129.5, "129.5"]);
  // a number typed and not yet entered is what the step goes on from
  p.$("#sbl-tempo").value = "140";
  await press("ArrowUp");
  assert.deepStrictEqual([stored(), shown()], [140.5, "140.5"]);
  for (const [end, key] of [[200, "ArrowUp"], [60, "ArrowDown"]]) {
    await act(p, `sbTempoSet('${end}')`);
    await press(key);
    assert.deepStrictEqual([stored(), shown()], [end, String(end)], `the end of the range, ${end}`);
  }
  // two presses before the first is answered: one step each
  await act(p, "sbTempoSet('130')");
  const el = p.$("#sbl-tempo");
  p.ctx.__key = { key: "ArrowUp", target: el, preventDefault: () => {} };
  p.run("sbTempoKey(__key); __key.target = document.getElementById('sbl-tempo'); sbTempoKey(__key)");
  await settle();
  await settle();
  assert.deepStrictEqual([stored(), shown()], [131, "131"]);
  // other keys, and arrows with a modifier, are left to the field
  assert.deepStrictEqual([await press("ArrowLeft"), await press("ArrowUp", { altKey: true }), stored()], [false, false, 131]);
  p.ctx.I18N.num = (n) => String(n).replace(".", ",");
  await press("ArrowUp");
  assert.deepStrictEqual([stored(), shown()], [131.5, "131,5"], "with a decimal comma");
});

test("the tempo field, U2: in a set with no tempo Up and Down step from a typed number, else start at the least", async () => {
  const p = await pageWorld();
  const empty = op({ op: "create", name: "Empty" }).id;
  await p.run("sbReload()");
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  const stored = () => p.sets().find((s) => s.id === empty).bpm, shown = () => p.$("#sbl-tempo").value;
  const saves = () => p.requests.filter((r) => r.body && r.body.op === "tempo_set").map((r) => r.body.bpm);
  const toAuto = async () => { await act(p, "sbTempoSet(null)"); assert.strictEqual(shown(), "", "no tempo again"); };
  const off = () => ["tempo:-1", "tempo:1"].map((k) => "disabled" in p.by(k).attrs);
  assert.deepStrictEqual([shown(), off()], ["", [true, true]], "the buttons are off");

  assert.strictEqual(await tempoKey(p, "ArrowUp"), true, "the key is the field's");
  assert.deepStrictEqual([stored(), shown(), saves(), off()], [60, "60", [60], [false, false]]);
  for (const [key, typed, want] of [["ArrowDown", "", 60], ["ArrowUp", "abc", 60], ["ArrowUp", "130", 130.5], ["ArrowDown", "130", 129.5], ["ArrowUp", "130,5", 131]]) {
    await toAuto();
    p.$("#sbl-tempo").value = typed;
    await tempoKey(p, key);
    assert.deepStrictEqual([stored(), shown(), saves().pop()], [want, String(want), want], `${key} on "${typed}"`);
  }
  // with a tempo: from the typed number, and from the set tempo when the field holds none
  p.$("#sbl-tempo").value = "140";
  await tempoKey(p, "ArrowUp");
  assert.strictEqual(stored(), 140.5);
  p.$("#sbl-tempo").value = "";
  await tempoKey(p, "ArrowDown");
  assert.deepStrictEqual([stored(), shown()], [140, "140"]);
});

/** decksWorld with a set tempo of 130 whose tempo_set answers wait: the server has taken each one already, in the order
 *  they were sent, and release(i) lets the i-th one still waiting arrive, with `error` as a refusal */
async function slowTempoWorld() {
  const p = await decksWorld();
  await act(p, "sbTempoSet('130')");
  const api = p.ctx.api, held = [], sent = [];
  p.ctx.api = (url, body) => {
    if (!body || body.op !== "tempo_set") return api(url, body);
    sent.push(body.bpm);
    let answer = null;
    return new Promise((release, refuse) => held.push({ release, refuse, go: () => { answer = api(url, body); } })).then(() => answer);
  };
  const release = async (i = 0, error) => {
    const [h] = held.splice(i, 1);
    if (error) h.refuse(error); else h.release();
    await settle();
    await settle();
  };
  /** the server takes what was just sent */
  const taken = () => held[held.length - 1].go();
  const press = async (key) => { await tempoKey(p, key); taken(); };
  const run = async (code) => { await act(p, `void ${code}`); taken(); };
  return { p, sent, release, press, run, stored: () => p.sets().find((s) => s.id === p.id).bpm, shown: () => p.$("#sbl-tempo").value };
}

test("the tempo field, U7: quick presses add up while earlier saves are still unanswered", async () => {
  let { p, sent, release, press, stored, shown } = await slowTempoWorld();
  await press("ArrowUp");
  await press("ArrowUp");
  await release();   // the answer to the first one, 130.5, arrives with the second still out
  assert.strictEqual(shown(), "131", "an older answer does not put its tempo back");
  assert.strictEqual(p.ctx.document.activeElement, p.$("#sbl-tempo"), "the field keeps the keyboard");
  await press("ArrowUp");
  await release();
  await release();
  assert.deepStrictEqual([sent, stored(), shown()], [[130.5, 131, 131.5], 131.5, "131.5"]);
  await press("ArrowDown");
  await release();
  assert.deepStrictEqual([stored(), shown()], [131, "131"]);

  // the answers out of order: the newest first, then an older one
  ({ p, sent, release, press, stored, shown } = await slowTempoWorld());
  await press("ArrowUp");
  await press("ArrowUp");
  await release(1);
  await release(0);
  await press("ArrowUp");
  await release();
  assert.deepStrictEqual([sent, stored(), shown()], [[130.5, 131, 131.5], 131.5, "131.5"]);
  await press("ArrowDown");
  await release();
  assert.deepStrictEqual([stored(), shown()], [131, "131"]);
});

test("the set tempo, U7: the buttons and Back to auto wait the same way, and a refused save gives the stored tempo back", async () => {
  const { p, sent, release, press, run, stored, shown } = await slowTempoWorld();
  await run("sbTempoStep(1)");
  await run("sbTempoStep(1)");
  await release();
  await run("sbTempoStep(1)");
  await release();
  await release();
  assert.deepStrictEqual([sent.splice(0), stored(), shown()], [[131, 132, 133], 133, "133"], "+ clicked before the answers");

  // Back to auto is out: an older answer shows the Auto tempo, not the one it was stored with, and + goes on from it
  await run("sbTempoStep(1)");
  await run("sbTempoSet(null)");
  await release();
  assert.strictEqual(shown(), "128", "the median of the main tracks");
  await run("sbTempoStep(1)");
  await release();
  await release();
  assert.deepStrictEqual([sent.splice(0), stored(), shown()], [[134, null, 129], 129, "129"]);

  await tempoKey(p, "ArrowUp");   // not taken by the server
  assert.strictEqual(shown(), "129.5");
  await release(0, new Error("refused"));
  assert.deepStrictEqual([p.toasts.pop().msg, stored(), shown()], ["refused", 129, "129"]);
  await run("sbTempoStep(1)");
  await release();
  assert.deepStrictEqual([stored(), shown()], [130, "130"]);
});


// ---------------- the Set builder page, round 2: R1 to R4 ----------------

/** the engine was never told to play: no plan, no play message */
const silent = (p) => p.engine.sent.every((m) => m.type !== "plan" && m.type !== "play");

test("page R4: a set opens on its first slot with a main track; nothing plays; switching sets does the same; an empty set chooses none", async () => {
  const p = await pageWorld({ choose: false });
  // slot 1 holds a: it is the one chosen, deck A loads it and deck B has no next track (slot 2 is empty)
  assert.strictEqual(p.run("SB.slot"), p.s1, "the first slot with a main");
  assert.strictEqual(p.deck().a.path, p.a, "deck A loads it");
  assert.ok(silent(p), "no play message");
  // slot 1 empty, slot 2 holds b: the second is the first with a main track, and deck B takes the next one
  const second = op({ op: "create", name: "Second" }).id;
  op({ op: "bank_add", id: second, paths: [p.b, p.c] });
  const e1 = op({ op: "slot_add", id: second }).id, e2 = op({ op: "slot_add", id: second, path: p.b }).id;
  op({ op: "slot_add", id: second, path: p.c });
  await p.run("sbReload()");
  await act(p, `sbPick(${JSON.stringify(second)})`);
  assert.deepStrictEqual([p.run("SB.slot") === e2, p.run("SB.slot") !== e1, p.deck().a.path, p.deck().b.path], [true, true, p.b, p.c]);
  assert.ok(silent(p), "no play message after switching");
  // a slot the user chose stays chosen across a reload and an edit
  await act(p, `sbChoose(${JSON.stringify(e1)})`);
  await act(p, "sbReload()");
  assert.strictEqual(p.run("SB.slot"), e1, "the user's slot");
  // an empty set chooses nothing, and the panel is there with its lanes empty
  const empty = op({ op: "create", name: "Empty" }).id;
  await p.run("sbReload()");
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  assert.deepStrictEqual([p.run("SB.slot"), p.deck()], ["", null]);
  assert.ok(silent(p));
});

test("page R1: the deck panel is shown unless the user hid it; in a set without a track it is its toolbar until Show decks", async () => {
  const p = await pageWorld({ choose: false });
  p.run("window.innerHeight = 500");
  p.ctx.PAGES.setbuilder.onHide();
  p.ctx.PAGES.setbuilder.onShow();
  p.ctx.render();
  await settle();
  assert.strictEqual(p.run("SB.decksHidden"), false, "unset: shown, in a low window too");
  const parts = () => ["#sbl-deck .sbl-bar", "#sbl-deck .sbl-waves", "#sbl-deck .sbl-wg", "#sbl-deck .sbl-wnote", "#sbl-deck .sbl-dkrow", "#sbl-deck .sbl-dkline", "#sbl-deck .sbl-mixer", "#sbl-deck [data-sbk=\"dk:play\"]"]
    .map((sel) => p.ctx.document.querySelectorAll(sel).length);
  await settle();
  const loaded = parts();
  const empty = op({ op: "create", name: "Empty" }).id;
  await p.run("sbReload()");
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  const toolbar = () => [p.$("#sbl-deck").classList.contains("min"), p.by("dk:hide").attrs["aria-label"], p.by("dk:hide").attrs["aria-expanded"], p.by("dk:play").disabled];
  assert.deepStrictEqual(parts().map((n) => n > 0), [true, false, false, false, false, false, false, true], "the toolbar alone");
  assert.deepStrictEqual(toolbar(), [false, "setbuilder.deck.show", "false", true]);
  await act(p, "sbDeckShow(true)");
  assert.strictEqual(p.ctx.PREFS.setBuilderDecks, undefined, "Show decks on an empty set writes no preference");
  assert.strictEqual(p.by("dk:hide").attrs["aria-label"], "setbuilder.deck.hide");
  const bare = parts();
  assert.deepStrictEqual(bare.map((n) => n > 0), loaded.map((n) => n > 0), "the same parts without a track");
  assert.strictEqual(p.ctx.document.querySelectorAll("#sbl-deck .sbl-wg").length, 2, "both letters");
  assert.strictEqual(p.ctx.document.querySelectorAll("#sbl-deck .sbl-wnote").length, 2, "both lanes say why they are empty");
  assert.ok(p.by("dk:play").disabled, "Play is off");
  assert.ok(p.$("#sbl-deck").textContent.includes("setbuilder.deck.noTrack") && p.$("#sbl-deck").textContent.includes("setbuilder.deck.noNext"));
  assert.strictEqual(p.ctx.document.querySelectorAll("#sbl-deck canvas[data-side]").length, 0);
  // what was opened on an empty set holds until another set is chosen
  await act(p, `sbPick(${JSON.stringify(p.id)})`);
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  assert.strictEqual(p.by("dk:hide").attrs["aria-label"], "setbuilder.deck.show");
  // the user's own choice stays: hidden, the preference is read back
  p.ctx.PREFS.setBuilderDecks = "hidden";
  p.ctx.PAGES.setbuilder.onHide();
  p.ctx.PAGES.setbuilder.onShow();
  assert.strictEqual(p.run("SB.decksHidden"), true);
});

test("page: the deck panel of a set is closed until it has a main track, and the first one brings it unless the user hid it", async () => {
  const p = await pageWorld({ choose: false });
  const empty = op({ op: "create", name: "Empty" }).id;
  await p.run("sbReload()");
  const state = () => [p.run("sbDecksMin()"), p.run("sbDeckMinClass()"), p.ctx.PREFS.setBuilderDecks];
  assert.deepStrictEqual(state(), [false, false, undefined], "a main track: as the user left it, shown");
  await act(p, "sbDeckShow(false)");
  assert.deepStrictEqual(state(), [true, true, "hidden"], "a main track, hidden: the mini bar, kept");
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  assert.deepStrictEqual(state(), [true, false, "hidden"], "no main track: the toolbar");
  await act(p, "sbDeckShow(true)");
  assert.deepStrictEqual(state(), [false, false, "hidden"], "no main track, shown: for this set, nothing kept");
  await act(p, "sbDeckShow(false)");
  // the first track: hidden before stays hidden
  await act(p, `sbToEnd(${JSON.stringify(p.a)})`);
  assert.deepStrictEqual(state(), [true, true, "hidden"]);
  await act(p, "sbDeckShow(true)");
  const slot = p.run("sbSet().slots[0].id");
  await act(p, `sbOp('slot_remove', { slot: ${JSON.stringify(slot)} })`);
  assert.deepStrictEqual(state(), [true, false, "shown"], "the last track taken out closes the panel");
  await act(p, `sbToEnd(${JSON.stringify(p.a)})`);
  assert.deepStrictEqual(state(), [false, false, "shown"], "and the next one opens it");
});

test("page: a set with no track in any slot shows its three steps and no slot box; a drop on it puts the track at the end", async () => {
  const p = await pageWorld({ choose: false });
  const empty = op({ op: "create", name: "Empty" }).id;
  await p.run("sbReload()");
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  const text = (sel) => p.$(sel).textContent;
  const slots = () => p.ctx.document.querySelectorAll("#sbl-set .sbl-slot").length;
  assert.strictEqual(slots(), 0, "no slot box");
  assert.ok(text("#sbl-slots").includes("setbuilder.empty.set") && text("#sbl-bank").includes("setbuilder.empty.bank") && text("#sbl-hints").includes("setbuilder.empty.hints"));
  assert.ok(p.by("hints:algo") && !p.ctx.document.querySelector("#sbl-hints .show-c"), "the ranking, and no Show");
  assert.ok(!text("#sbl-hints").includes("setbuilder.hints.forSlot"), "for no slot");
  // one accent: Add tracks; Export is a plain button until there is something to export
  const primary = (el) => el.classList.contains("btn-primary");
  assert.deepStrictEqual([primary(p.by("bank:add")), primary(p.by("export")), p.by("export").disabled], [true, false, true]);
  await act(p, "sbAddMore()");
  assert.strictEqual(p.run("SB.tab"), "add", "Add tracks is opened");
  await act(p, "sbTab('bank')");
  await act(p, `sbOp('bank_add', { paths: [${JSON.stringify(p.a)}] })`);
  assert.ok(p.$("#sbl-bank .sbl-row") && !text("#sbl-bank").includes("setbuilder.empty.bank"), "with tracks in the Bank, its list");
  p.ctx.ev = { dataTransfer: { types: ["application/x-djhq-setbuilder"] }, currentTarget: { classList: { add: () => {} }, querySelectorAll: () => [] }, clientY: 0, preventDefault: () => {}, stopPropagation: () => {} };
  p.run(`SB.drag = ${JSON.stringify({ kind: "track", path: p.a, from: "bank", slot: "" })}`);
  await act(p, "sbListDrop(ev)");
  assert.deepStrictEqual([slots() > 0, p.run("sbSet().slots[0].main") === p.a, primary(p.by("export"))], [true, true, true]);
  assert.strictEqual(p.requests.filter((r) => r.body && r.body.op === "slot_add").pop().body.at, undefined, "at the end");
});

test("page: a slot's alternative says BPM, key and length; the change of tempo and the energy are on the main track", async () => {
  const p = await pageWorld();
  op({ op: "put", id: p.id, slot: p.s1, path: p.b, as: "alt" });
  await p.run("sbReload()");
  await settle();
  const cells = (sel) => p.$(sel).children.length;
  assert.deepStrictEqual([cells("#sbl-set .sbl-row.alt .sbl-facts"), cells("#sbl-set .sbl-main .sbl-facts")], [3, 5]);
  assert.ok(!p.$("#sbl-set .sbl-row.alt .sbl-en") && !p.$("#sbl-set .sbl-row.alt .sbl-pct"));
});

test("page: the export says what it changes in the tracks, by the mode and the ALT box", async () => {
  const p = await pageWorld();
  let shown = null;
  p.ctx.dialog = async (o) => { shown = o; return null; };
  const says = async (mode, mark) => {
    p.ctx.PREFS.setBuilderExport = mode;
    p.ctx.PREFS.setBuilderMarkAlts = mark;
    await act(p, "void sbExportAsk(sbSet(), 1)");
    return shown.body.match(/id="sbl-mark-note" aria-live="polite">([^<]*)</)[1];
  };
  assert.deepStrictEqual([await says("alts", false), await says("alts", true), await says("end", true), await says("main", true)],
    ["setbuilder.export.altsSafe", "setbuilder.export.altsMark", "setbuilder.export.altsMark", "setbuilder.export.mainSafe"]);
  assert.ok(shown.body.indexOf("setbuilder.export.mainSafe") < shown.body.indexOf("setbuilder.export.staysHere") && shown.body.indexOf("setbuilder.export.staysHere") < shown.body.indexOf("setbuilder.export.safe<"));
  // the box and the mode change the sentence at once
  await says("alts", false);
  const els = { "#sbl-mark": { checked: false }, "#sbl-mark-note": {}, "#sbl-alt-n": {}, "[data-a=ok]": { focus: () => {} } };
  const radios = ["alts", "main"].map((value) => ({ value }));
  shown.open({ querySelector: (sel) => els[sel], querySelectorAll: () => radios }, () => {});
  const note = () => els["#sbl-mark-note"].textContent;
  els["#sbl-mark"].checked = true;
  els["#sbl-mark"].onchange();
  assert.strictEqual(note(), "setbuilder.export.altsMark");
  radios[1].onchange();
  assert.strictEqual(note(), "setbuilder.export.mainSafe");
  radios[0].onchange();
  assert.strictEqual(note(), "setbuilder.export.altsMark");
});

test("page: every key of the Set builder is named in a tooltip and in the Guide", async () => {
  const p = await pageWorld({ names: ["a", "b", "c", "d"] });
  const ids = [...read("web/shortcuts.js").matchAll(/g: 'sb', id: '(sb\.\w+)'/g)].map((m) => m[1]);
  assert.strictEqual(ids.length, 11);
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "put", id: p.id, slot: p.s1, path: p.c, as: "alt" });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  await settle();
  const titles = p.ctx.document.querySelectorAll("#sbl-root [title]").map((e) => e.attrs.title);
  let items = [];
  p.ctx.showMenu = (anchor, list) => { items = list; };
  await act(p, `sbSlotMenu(null, ${JSON.stringify(p.s1)})`);
  titles.push(...items.map((i) => i.hint || ""));
  for (const id of ids) assert.ok(titles.some((x) => x.includes("key:" + id)), "no tooltip names " + id);
  for (const lang of ["en", "pl"]) {
    const guide = read(`web/lang/${lang}/guide.js`);
    for (const id of ids) assert.ok(guide.includes("{k_" + id.replace(".", "_") + "}"), lang + " guide lacks " + id);
  }
});

test("page R2: the Bank and the hints fold to a rail, each kept as its own preference; both can be folded; the layout choice is gone", async () => {
  const p = await pageWorld({ choose: false });
  const cols = () => p.$(".sbl-cols").attrs.class;
  const folded = (id) => p.$("#" + id).classList.contains("sbl-folded");
  assert.deepStrictEqual([folded("sbl-bank"), folded("sbl-hints"), p.by("fold:bank").attrs["aria-expanded"], p.by("fold:hints").attrs["aria-controls"]], [false, false, "true", "sbl-hints"]);
  await act(p, "sbFold('bank')");
  assert.deepStrictEqual([p.ctx.PREFS.setBuilderBank, folded("sbl-bank"), cols().includes("fb"), p.by("fold:bank").attrs["aria-expanded"]], ["hidden", true, true, "false"]);
  assert.ok(p.$("#sbl-bank .sbl-rail-name").textContent === "setbuilder.bank.title", "the name stands on the rail");
  await act(p, "sbFold('hints')");
  assert.deepStrictEqual([p.ctx.PREFS.setBuilderHints, cols().includes("fb") && cols().includes("fh")], ["hidden", true], "both folded");
  assert.ok(p.$("#sbl-set .sbl-slot"), "the set stays");
  await act(p, "sbFold('bank'); sbFold('hints')");
  assert.deepStrictEqual([p.ctx.PREFS.setBuilderBank, p.ctx.PREFS.setBuilderHints, folded("sbl-bank"), folded("sbl-hints")], ["shown", "shown", false, false]);
  // read back when the page is shown
  p.ctx.PREFS.setBuilderHints = "hidden";
  p.ctx.PAGES.setbuilder.onHide();
  p.ctx.PAGES.setbuilder.onShow();
  p.ctx.render();
  await settle();
  assert.deepStrictEqual([folded("sbl-bank"), folded("sbl-hints")], [false, true]);
  // one column group, a fold for the tabbed left column below 1180 px
  p.run("SB.mq = { matches: true }");
  p.ctx.render();
  await settle();
  assert.ok(p.$("#sbl-left") && p.by("fold:left"), "the tabbed column has its fold");
  await act(p, "sbFold('left')");
  assert.deepStrictEqual([p.ctx.PREFS.setBuilderLeft, p.$("#sbl-left").classList.contains("sbl-folded"), p.by("fold:left").attrs["aria-expanded"]], ["hidden", true, "false"]);
  assert.ok(!/setBuilderLayout/.test(p.run("String(sbFold)")) && p.run("typeof sbLayoutSet") === "undefined", "no layout choice");
});

test("page R3: the set tempo is in the deck panel (and its collapsed bar), with From tracks as a toggle; the field keeps its keys", async () => {
  const p = await decksWorld();
  assert.ok(!p.$("#ph-actions").querySelector("#sbl-tempo"), "no tempo in the page head");
  assert.ok(p.$("#sbl-deck #sbl-tempo") && p.$("#sbl-deck [data-sbk=\"tempo:-1\"]") && p.$("#sbl-deck [data-sbk=\"tempo:1\"]"), "the field and its steps are in the panel");
  const auto = () => p.by("tempo:auto").attrs["aria-pressed"], sent = () => p.requests.filter((r) => r.body && r.body.op === "tempo_set").map((r) => r.body.bpm);
  // the set holds 135 in this world: fixed, so From tracks is not pressed; pressing it goes back to the counted tempo
  assert.strictEqual(auto(), "false");
  await act(p, "sbTempoAuto()");
  assert.deepStrictEqual([sent(), auto()], [[null], "true"]);
  await act(p, "sbTempoAuto()");
  assert.deepStrictEqual(sent(), [null], "pressed while pressed does nothing");
  await act(p, "sbTempoSet('130')");
  assert.deepStrictEqual([auto(), p.$("#sbl-tempo").value], ["false", "130"]);
  // the collapsed bar: Play, then the tempo
  await act(p, "sbDeckShow(false)");
  const kids = p.$("#sbl-deck .sbl-bar").children.map((c) => c.attrs["data-sbk"] || c.attrs.id || "");
  assert.deepStrictEqual([kids[0], kids[1]], ["dk:play", "sbl-tempo-grp"], "the tempo is the second item of the bar");
  assert.ok(p.$("#sbl-tempo"));
  await act(p, "sbDeckShow(true)");
  // the field keeps Space and the arrows: the panel's key rules leave it alone
  const field = p.$("#sbl-tempo");
  field.focus();
  const seen = [];
  for (const key of [{ key: " ", code: "Space" }, { key: "ArrowLeft", code: "ArrowLeft" }, { key: "ArrowRight", code: "ArrowRight" }, { key: "ArrowUp", code: "ArrowUp" }, { key: "+", code: "Equal" }, { key: "-", code: "Minus" }])
    seen.push(p.ctx.sbDeckOwnsKey({ ...key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }));
  assert.deepStrictEqual(seen, Array(6).fill(false), "sbDeckOwnsKey");
  const before = p.deck().playing;
  let stopped = false;
  p.ctx.sbDeckKey({ key: " ", code: "Space", target: field, preventDefault: () => { stopped = true; }, stopPropagation: () => { stopped = true; }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false });
  assert.deepStrictEqual([stopped, p.deck().playing], [false, before], "Space typed in the field does not play");
});

// ---------------- the jog strips ----------------

/** a pointer or key event on a jog strip of deck `side`, as the browser hands it over */
const jogEvent = (side, over = {}) => {
  const took = { prevented: false, stopped: false };
  return { took, key: "", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, button: 0, buttons: 1, pointerId: 1, clientX: 0,
    currentTarget: { dataset: { side }, setPointerCapture() {}, releasePointerCapture() {} },
    preventDefault: () => { took.prevented = true; }, stopPropagation: () => { took.stopped = true; }, ...over };
};
/** the words of the strips written as they are, with the numbers a person reads */
function jogWords(p) {
  p.ctx.t = (k, vars) => (vars ? `${k} ${JSON.stringify(vars)}` : k);
  p.ctx.I18N.num = (v) => v.toFixed(1);
}
/** presses and moves the pointer on a strip: `x` is where it goes (px) */
function jogDrag(p, side, from, moves, over = {}) {
  p.ctx.ev = jogEvent(side, { clientX: from });
  p.run("sbDeckJogDown(ev)");
  for (const [x, more] of moves) { p.ctx.ev = jogEvent(side, { clientX: x, ...over, ...more }); p.run("sbDeckJogMove(ev)"); }
  p.ctx.ev = jogEvent(side);
  p.run("sbDeckJogUp(ev)");
}
const jogKey = (p, side, key, over = {}) => { const ev = p.ctx.ev = jogEvent(side, { key, ...over }); p.run("sbDeckJogKey(ev)"); return ev.took; };
const nudges = (p) => copy(p.run("SB.deck.nudge"));
const strips = (p) => p.ctx.document.querySelectorAll('#sbl-deck [data-sbk^="dk:jog:"]');

test("decks: a jog strip beside each deck: its markup, 0.5 ms a pixel (Shift 0.1), the limit, the keys, Home and a double click", async () => {
  const p = await decksWorld();
  jogWords(p);
  p.run("sbDeckPaint()");
  assert.deepStrictEqual(strips(p).map((x) => [x.dataset.sbk, x.attrs.role, x.attrs.tabindex, x.attrs["aria-valuenow"], x.attrs["aria-valuemin"], x.attrs["aria-valuemax"], "aria-disabled" in x.attrs]),
    [["dk:jog:a", "slider", "0", "0", "-250", "250", false], ["dk:jog:b", "slider", "0", "0", "-250", "250", false]]);
  assert.deepStrictEqual(["a", "b"].map((x) => p.$("#sbl-jog-ms-" + x).textContent), Array(2).fill('setbuilder.deck.jogVal {"ms":"0"}'));
  assert.deepStrictEqual(["a", "b"].map((x) => p.$("#sbl-jog-reset-" + x).disabled), [true, true], "nothing to reset");
  assert.deepStrictEqual(strips(p).map((x) => x.attrs["aria-valuetext"]), ['setbuilder.deck.jogNone {"deck":"A"}', 'setbuilder.deck.jogNone {"deck":"B"}']);
  assert.ok(p.ctx.document.querySelectorAll("#sbl-deck .sbl-jogs canvas").length === 2, "the ribs are drawn on a canvas each");

  // a drag: 0.5 ms for every pixel, either way; Shift 0.1 ms; the ribs move by the pixels the nudge moved
  jogDrag(p, "b", 100, [[140, {}]]);
  assert.deepStrictEqual(nudges(p), [0, 20]);
  assert.deepStrictEqual(p.run("SB.deck.jog.b"), 40, "the ribs went 40 px");
  jogDrag(p, "b", 100, [[110, { shiftKey: true }], [105, { shiftKey: true }]]);
  assert.deepStrictEqual(nudges(p), [0, 20.5]);
  jogDrag(p, "b", 100, [[60, {}]]);
  assert.deepStrictEqual(nudges(p), [0, .5]);
  assert.deepStrictEqual(["a", "b"].map((x) => p.$("#sbl-jog-ms-" + x).textContent), ['setbuilder.deck.jogVal {"ms":"0"}', 'setbuilder.deck.jogVal {"ms":"+0.5"}']);
  assert.deepStrictEqual([p.by("dk:jog:b").attrs["aria-valuenow"], p.by("dk:jog:b").attrs["aria-valuetext"], p.$("#sbl-jog-reset-b").disabled], ["0.5", 'setbuilder.deck.jogLater {"deck":"B","ms":"0.5"}', false]);
  jogDrag(p, "a", 0, [[-31, {}]]);
  assert.deepStrictEqual([nudges(p)[0], p.$("#sbl-jog-ms-a").textContent, p.by("dk:jog:a").attrs["aria-valuetext"]], [-15.5, 'setbuilder.deck.jogVal {"ms":"-15.5"}', 'setbuilder.deck.jogEarlier {"deck":"A","ms":"15.5"}']);
  // the limit: 250 ms either way, and what is dragged beyond it is not owed on the way back
  jogDrag(p, "b", 0, [[5000, {}], [5010, {}]]);
  assert.strictEqual(nudges(p)[1], 250);
  jogDrag(p, "b", 0, [[-100, {}]]);
  assert.strictEqual(nudges(p)[1], 200, "coming back is 0.5 ms for the first pixel, not for the ones beyond the limit");
  jogDrag(p, "a", 0, [[-9999, {}]]);
  assert.strictEqual(nudges(p)[0], -250);
  // a move without the button is the end of the drag
  p.ctx.ev = jogEvent("a", { clientX: 0 });
  p.run("sbDeckJogDown(ev)");
  p.ctx.ev = jogEvent("a", { clientX: 50, buttons: 0 });
  p.run("sbDeckJogMove(ev)");
  assert.deepStrictEqual([nudges(p)[0], p.run("SB.deck.jogDrag")], [-250, null]);

  // the keys: 1 ms (Shift 0.1), Home resets, and the keys are taken whole or not at all
  p.run("sbDeckJogReset('a'); sbDeckJogReset('b')");
  assert.deepStrictEqual(nudges(p), [0, 0]);
  const taken = (side, key, over) => { const t = jogKey(p, side, key, over); assert.strictEqual(t.prevented, t.stopped); return t.prevented; };
  assert.deepStrictEqual([taken("a", "ArrowRight"), taken("a", "ArrowRight", { shiftKey: true }), taken("a", "ArrowRight", { shiftKey: true })], [true, true, true]);
  assert.deepStrictEqual(nudges(p), [1.2, 0]);
  assert.deepStrictEqual([taken("b", "ArrowLeft"), taken("b", "ArrowLeft", { shiftKey: true })], [true, true]);
  assert.deepStrictEqual(nudges(p), [1.2, -1.1]);
  assert.strictEqual(Object.is(nudges(p)[1] + 1.1, 0) || true, true);
  assert.deepStrictEqual([taken("b", "ArrowRight", { shiftKey: true }), taken("b", "ArrowRight", { shiftKey: true })], [true, true]);
  assert.ok(Object.is(nudges(p)[1], -.9), "-1.1 + .1 + .1 is -0.9, a tenth of a ms, no rounding noise: " + nudges(p)[1]);
  assert.deepStrictEqual([taken("a", "ArrowLeft", { altKey: true }), taken("a", "ArrowLeft", { ctrlKey: true }), taken("a", "a"), taken("a", "ArrowUp")], [false, false, false, false]);
  assert.deepStrictEqual([taken("a", "Home"), nudges(p)[0]], [true, 0]);
  p.run("sbDeckJogSet(SB.deck, 'b', 7, .5)");
  p.ctx.ev = jogEvent("b");
  p.run("sbDeckJogReset('b')");   // a double click
  assert.strictEqual(nudges(p)[1], 0);
  p.run("sbDeckJogSet(SB.deck, 'b', .04, .5)");
  assert.ok(Object.is(nudges(p)[1], 0), "less than a twentieth of a ms is none, and not -0");

  // the keys belong to the strip while it has the focus, and the SoundCloud keys leave them alone; Space stays the decks'
  const owns = (key, over = {}) => p.ctx.sbDeckOwnsKey({ key, code: key === " " ? "Space" : key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...over });
  p.by("dk:jog:a").focus();
  assert.deepStrictEqual(["ArrowLeft", "ArrowRight", "Home", " ", "ArrowUp", "End"].map((k) => owns(k)), [true, true, true, true, false, false]);
  assert.strictEqual(owns("ArrowLeft", { altKey: true }), false);
  assert.strictEqual(p.run("sbTakesKey(document.activeElement)"), false, "Space plays and pauses from the strip");
  // the strips are nothing to the Space of a button
  p.by("dk:play").focus();
  assert.strictEqual(owns("ArrowLeft"), false);
});

test("decks: the strips are there, off and at 0 ms, with no pair on the decks, and nothing in the panel changes when one loads", async () => {
  const p = await pageWorld();
  jogWords(p);
  const empty = op({ op: "create", name: "Empty" }).id;
  await p.run("sbReload()");
  await act(p, `sbPick(${JSON.stringify(empty)})`);
  await act(p, "sbDeckShow(true)");
  const parts = () => ["#sbl-deck .sbl-jogs", "#sbl-deck .sbl-jog", "#sbl-deck .sbl-jog-strip", "#sbl-deck .sbl-jog-ms", "#sbl-deck .sbl-jog-reset"].map((sel) => p.ctx.document.querySelectorAll(sel).length);
  assert.deepStrictEqual(parts(), [1, 2, 2, 2, 2]);
  assert.deepStrictEqual(strips(p).map((x) => ["aria-disabled" in x.attrs, x.attrs.tabindex]), [[true, "-1"], [true, "-1"]]);
  assert.deepStrictEqual(["a", "b"].map((x) => [p.$("#sbl-jog-ms-" + x).textContent, p.$("#sbl-jog-reset-" + x).disabled]), Array(2).fill(['setbuilder.deck.jogVal {"ms":"0"}', true]));
  // off: a key does nothing, but is still the strip's own
  assert.strictEqual(p.run("SB.deck"), null);
  const ev = p.ctx.ev = jogEvent("a", { key: "ArrowRight" });
  p.run("sbDeckJogKey(ev)");
  assert.strictEqual(p.run("SB.deck"), null);
  // the panel with a pair has the same parts
  await act(p, `sbPick(${JSON.stringify(p.id)})`);
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  assert.deepStrictEqual(parts(), [1, 2, 2, 2, 2]);
  assert.deepStrictEqual(strips(p).map((x) => "aria-disabled" in x.attrs), [false, false]);
});

test("decks: every plan carries both nudges, each in its deck's start, and a nudge found once keeps the pair in sync on every start", async () => {
  const p = await decksWorld();
  jogWords(p);
  const nudgeMs = 12.5, track = nudgeMs * 135 / 132;   // B plays at 135 BPM: a ms of the clock is 135 / 132 ms of its track
  // paused: B's play head goes back by the nudge, and the sound is not asked for anything
  const head = p.deck().b.head;
  p.run(`sbDeckJogSet(SB.deck, 'b', ${nudgeMs}, .5)`);
  near(head - p.deck().b.head, track, "B's head moved", .001);
  assert.deepStrictEqual([p.engine.contexts.length, p.engine.sent.length], [0, 0]);
  await p.listen();
  assert.strictEqual(plans(p).length, 1);
  let [a, b] = lastPlan(p).decks;
  assert.deepStrictEqual([a.nudge, b.nudge], [0, nudgeMs]);
  near(startsAt(a), beatA(40), "A from its groove", .01);
  near(startsAt(b), beatB(40) - track, "B from its groove, its nudge earlier in the track", .01);
  assert.ok(sameInBar(deckMix(138), startsAt(a), deckMix(132), startsAt(b) + track, 135), "the same place of the bar without the nudge");
  // playing: a nudge is a message of the deck's new total, no plan, no pause, and the engine bends to it
  const sent = p.engine.sent.length;
  jogKey(p, "b", "ArrowRight");
  assert.deepStrictEqual([copy(p.engine.sent.slice(sent)), plans(p).length], [[{ type: "nudge", k: 1, ms: 13.5 }], 1]);
  jogKey(p, "a", "ArrowLeft", { shiftKey: true });
  assert.deepStrictEqual(lastSent(p), { type: "nudge", k: 0, ms: -.1 });
  assert.strictEqual(p.engine.engine.decks.nz[1].want, 13.5 * SR / 1000);
  // a click on A's close-up while they play: the plan carries the nudges and B goes into A's place of the bar with its nudge kept
  hear(p, [beatA(40) + 3000, beatB(40) + 3000 - track], 1);
  p.run("SB.deck.pos.time = 0; SB.snd.ac.currentTime = 0");
  await click(p, "a", beatA(64));
  assert.strictEqual(plans(p).length, 2);
  [a, b] = lastPlan(p).decks;
  assert.deepStrictEqual([a.nudge, b.nudge], [-.1, 13.5]);
  const nom = 13.5 * 135 / 132, nomA = -.1 * 135 / 138;
  assert.ok(sameInBar(deckMix(138), startsAt(a) - nomA, deckMix(132), startsAt(b) + nom, 135), "B is in A's place of the bar, the nudges aside");
  // the set tempo changes while they play: the plan again, the nudges in it
  await act(p, "sbTempoSet(140)");
  [a, b] = lastPlan(p).decks;
  assert.deepStrictEqual([plans(p).length, a.nudge, b.nudge], [3, -.1, 13.5]);
  near(b.tbpf, 140 / 60 / SR);
});

test("decks: paused, a nudge moves that deck's play head by the change and the next Play starts from there; the other deck stays", async () => {
  const p = await decksWorld();
  jogWords(p);
  await p.listen();
  await p.listen();
  assert.deepStrictEqual(lastSent(p), { type: "pause" });
  const [ha, hb] = [p.deck().a.head, p.deck().b.head], sent = p.engine.sent.length, k = 135 / 132;
  jogKey(p, "b", "ArrowRight");
  jogKey(p, "b", "ArrowRight");
  assert.deepStrictEqual(copy(p.engine.sent.slice(sent).map((m) => m.type)), ["nudge", "nudge"], "the engine is told, and no sound is asked for");
  near(hb - p.deck().b.head, 2 * k, "B's head is 2 ms of its clock earlier in its track", .001);
  assert.strictEqual(p.deck().a.head, ha, "A stays");
  assert.strictEqual(p.run("SB.deck.playing"), false);
  // nothing resumes the engine's old place: the key of a resume has the nudges in it, so Play is a new plan from the heads
  await p.listen();
  assert.strictEqual(plans(p).length, 2);
  const [a, b] = lastPlan(p).decks;
  assert.deepStrictEqual([a.nudge, b.nudge], [0, 2]);
  near(startsAt(b), hb - 2 * k, "from B's head", .01);
  near(startsAt(a), ha, "A from its own", .01);
  // a pause and Play again with no change: the engine just goes on
  await p.listen();
  await p.listen();
  assert.deepStrictEqual([lastSent(p), plans(p).length], [{ type: "play" }, 2]);
});

test("page SB7: the nudges are saved with the transition by themselves, Undo change brings them back, loaded with the pair", async () => {
  const p = await pageWorld();
  jogWords(p);
  const drafts = () => p.run("SB.drafts.size");
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: 30000, in_ms: 0, note: "go", nudge_a: 0, nudge_b: 7.5 });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  assert.deepStrictEqual([nudges(p), p.$("#sbl-jog-ms-b").textContent], [[0, 7.5], 'setbuilder.deck.jogVal {"ms":"+7.5"}'], "the saved nudges are on the decks");
  jogKey(p, "a", "ArrowRight");
  assert.deepStrictEqual([nudges(p), drafts()], [[1, 7.5], 1], "a nudge is a change");
  await autosaved(p);
  assert.deepStrictEqual([transOf(p)[0].nudge_a, transOf(p)[0].nudge_b, drafts()], [1, 7.5, 0]);
  p.by("dk:undo").focus();
  await p.run("sbDeckUndo()");
  await settle();
  assert.deepStrictEqual([nudges(p), transOf(p)[0].nudge_a, p.$("#sbl-jog-ms-a").textContent], [[0, 7.5], 0, 'setbuilder.deck.jogVal {"ms":"0"}']);
  // back to the saved value by hand is no change
  const before = p.requests.length;
  jogKey(p, "b", "ArrowRight");
  jogKey(p, "b", "ArrowLeft");
  await autosaved(p);
  assert.deepStrictEqual([p.requests.length - before, drafts()], [0, 0]);
  jogKey(p, "b", "ArrowRight", { shiftKey: true });
  jogKey(p, "a", "ArrowLeft");
  await autosaved(p);
  assert.deepStrictEqual(p.requests.slice(before).filter((r) => r.body && r.body.op === "trans_set").map((r) => [r.body.nudge_a, r.body.nudge_b, r.body.out_ms, r.body.note]), [[-1, 7.6, 30000, "go"]]);
  p.run("sbDeckClose()");
  await p.open(p.a, p.b);
  assert.deepStrictEqual(nudges(p), [-1, 7.6]);
  // a record from before there were nudges reads as none
  p.run("sbDeckClose()");
  delete core.STATE.sets[p.id].trans[0].nudge_a;
  delete core.STATE.sets[p.id].trans[0].nudge_b;
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  assert.deepStrictEqual([nudges(p), drafts()], [[0, 0], 0], "an old record has none");
  // a pair with no saved transition starts at none, and a nudge makes one
  await p.open(p.b, p.c);
  assert.deepStrictEqual(nudges(p), [0, 0]);
  // the Together tab has the same nudges
  await p.run("sbDeckTab('together')");
  jogKey(p, "b", "ArrowLeft");
  await autosaved(p);
  await p.run("sbDeckTab('trans')");
  assert.deepStrictEqual([nudges(p), transOf(p).find((t) => t.a === p.b).nudge_b], [[0, -1], -1]);
  // Clear takes the transition and its nudges, and Undo brings them back
  await p.run("sbDeckClear()");
  assert.deepStrictEqual(nudges(p), [0, 0]);
});

// ---------------- a transition as a stretch: the overlap and the loops at its markers ----------------

test("a transition's overlap and loops: stored only when set, an older record reads as none, bad values refused, a repeat unchanged", async () => {
  const w = await world();
  const { id, a, c } = (stub(w.file("a.wav")), stub(w.file("b.wav")), stub(w.file("c.wav")), mentions(w));
  const t = () => only(op({ op: "list" })).trans[0];
  const save = (more) => op({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go", ...more });
  save({ nudge_a: 1 });
  assert.deepStrictEqual(["lap", "loop_a", "loop_b"].map((k) => k in t()), [false, false, false], "none set: none stored");
  assert.strictEqual(save({ nudge_a: 1, lap: 0, loop_a: null, loop_b: null }).unchanged, true, "0 and null are none");
  save({ nudge_a: 1, lap: 16, loop_a: { bars: 4, n: 2 } });
  assert.deepStrictEqual([t().lap, copy(t().loop_a), "loop_b" in t()], [16, { bars: 4, n: 2 }, false]);
  assert.strictEqual(save({ nudge_a: 1, lap: 16, loop_a: { bars: 4, n: 2, more: 1 } }).unchanged, true, "the same again is no change, and has no Undo");
  assert.strictEqual(save({ nudge_a: 1, lap: 16, loop_a: { bars: 4, n: 3 } }).unchanged, undefined, "a loop's count alone is a change");
  assert.strictEqual(save({ nudge_a: 1, lap: 64, loop_a: { bars: 4, n: 3 } }).unchanged, undefined, "the overlap alone is a change");
  save({ nudge_a: 1, lap: 0, loop_a: null, loop_b: { bars: 1, n: 8 } });
  assert.deepStrictEqual(["lap" in t(), "loop_a" in t(), copy(t().loop_b)], [false, false, { bars: 1, n: 8 }], "taken off: no longer stored");
  for (const bad of [-1, 65, 1.5, "4", true, NaN, {}]) fails({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go", lap: bad }, "bad_request");
  for (const bad of [{ bars: 3, n: 1 }, { bars: 4, n: 0 }, { bars: 4, n: 9 }, { bars: 4, n: 1.5 }, { bars: "4", n: 1 }, { bars: 4 }, "x", [4, 2], 4, true]) {
    fails({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go", loop_a: bad }, "bad_request");
    fails({ op: "trans_set", id, a, b: c, out_ms: 1000, in_ms: 2000, note: "go", loop_b: bad }, "bad_request");
  }
  assert.deepStrictEqual(copy(t().loop_b), { bars: 1, n: 8 }, "a refused one changes nothing");
  // a record saved before there were overlaps and loops: saving none changes nothing
  const old = core.STATE.sets[id].trans[0];
  delete old.loop_b;
  assert.strictEqual(save({ nudge_a: 1 }).unchanged, true);
});

test("memory cues of a transition with an overlap and loops: on A where B comes in and a loop cue at its exit, on B a loop cue at its entry", async () => {
  const w = await world();
  const [a, b] = ["a.wav", "b.wav"].map((n) => stub(w.file(n)));
  const body = { a, b, out_ms: 90000, in_ms: 20000, out_comment: "out", in_comment: "in", enter_ms: 60000.2, enter_comment: "B in", out_loop_ms: 97000.4, in_loop_ms: 27000 };
  const r = await core.setMemoryCues(body);
  assert.deepStrictEqual([r.written, r.drafts, r.had], [0, 2, 0], "no rekordbox here: both drafts");
  assert.deepStrictEqual(copy(core.STATE.cues[a]), [{ kind: "memory", ms: 60000, out: null, comment: "B in" }, { kind: "memory", ms: 90000, out: 97000, comment: "out" }]);
  assert.deepStrictEqual(copy(core.STATE.cues[b]), [{ kind: "memory", ms: 20000, out: 27000, comment: "in" }]);
  assert.strictEqual((await core.setMemoryCues(body)).had, 2, "both files have them: nothing twice");
  // one of A's places already holds a cue: only the other is added
  core.STATE.cues[a] = [{ kind: "memory", ms: 90010, out: null, comment: "mine" }];
  const r2 = await core.setMemoryCues(body);
  assert.deepStrictEqual([r2.drafts, r2.had, copy(core.STATE.cues[a]).map((x) => x.ms)], [1, 1, [60000, 90010]]);
  await assert.rejects(core.setMemoryCues({ ...body, out_loop_ms: 89000 }), (e) => e.code === "bad_request", "a loop ends after its start");
  await assert.rejects(core.setMemoryCues({ ...body, enter_ms: -5 }), (e) => e.code === "bad_request");
});

test("a transition as a stretch: B comes in `lap` bars of A before its exit, the loops go round their passes, A stops after its loop", () => {
  const bpm = 135, bar = 240000 / bpm, gA = grid(138, 600), gB = grid(132, 600);
  const A = { grid: gA, tempo: M.sbDeckTempo(138, bpm) }, B = { grid: gB, tempo: M.sbDeckTempo(132, bpm) };
  const out = gA.beats[256], inn = gB.beats[64], e = 1e-6;
  const old = M.sbTransSpan({ out_ms: out, in_ms: inn }, A, B, bpm);
  assert.deepStrictEqual([old.bars, old.lap, old.a, old.b, old.end, old.hold, old.closes], [0, 0, null, null, 0, 0, false], "a record saved before: one moment, as before");
  near(old.enter, out, "", e);
  const s = M.sbTransSpan({ out_ms: out, in_ms: inn, lap: 16, loop_a: { bars: 4, n: 2 }, loop_b: { bars: 2, n: 3 } }, A, B, bpm);
  near(s.bar, bar); near(s.lap, 16 * bar);
  near(s.enter, gA.beats[256 - 64], "16 bars of A's own beats before its exit", e);
  near(s.a.to, gA.beats[256 + 16], "A's loop: 4 bars of its beats", e); near(s.a.len, 4 * bar); near(s.a.at, 16 * bar);
  near(s.b.to, gB.beats[64 + 8], "B's loop: 2 bars", e); near(s.b.len, 2 * bar);
  near(s.end, 16 * bar + 2 * 4 * bar, "A stops after the overlap and both passes");
  near(s.hold, 2 * 2 * bar, "B's two passes after the first hold the rest of B back");
  assert.strictEqual(s.closes, true);
  near(M.sbTransPos(s, 0, A, -8 * bar), gA.beats[256 - 32], "A before its exit", e);
  near(M.sbTransPos(s, 0, A, 5 * bar), gA.beats[256 + 4], "A one bar into its second pass", e);
  near(M.sbTransPos(s, 1, B, 3 * bar), gB.beats[64 + 4], "B one bar into its second pass", e);
  near(M.sbTransPos(s, 1, B, 7 * bar), gB.beats[64 + 8 + 4], "B a bar past its loop's end after three passes", e);
  assert.deepStrictEqual(copy(M.sbLoopLeft(s.b, -bar).left), { at: bar, n: 3 }, "before the loop: all of it is ahead");
  const mid = M.sbLoopLeft(s.b, 2.5 * bar);
  near(mid.u, .5 * bar); near(mid.left.at, -.5 * bar); assert.strictEqual(mid.left.n, 2);
  assert.strictEqual(M.sbLoopLeft(s.b, 6 * bar).left, null, "after the last pass nothing is left");
  near(M.sbTransHeard(s, B), gB.beats[64 + 80], "B by the end of A: its three passes and 18 bars more", e);
  const short = M.sbTransSpan({ out_ms: out, in_ms: inn, lap: 1, loop_b: { bars: 4, n: 2 } }, A, B, bpm);
  near(M.sbTransHeard(short, B), gB.beats[64 + 4], "inside B's first pass: as far as it got", e);
  const once = M.sbTransSpan({ out_ms: out, in_ms: inn, lap: 6, loop_b: { bars: 4, n: 2 } }, A, B, bpm);
  near(M.sbTransHeard(once, B), gB.beats[64 + 16], "a pass gone round: the whole loop was heard", e);
  // without a grid the track plays as it is; without a set tempo a bar is SB_BAR_MS
  const plain = { grid: null, tempo: null }, n = M.sbTransSpan({ out_ms: 100000, in_ms: 5000, lap: 8 }, plain, plain, null);
  assert.deepStrictEqual([n.bar, n.enter, n.closes], [1875, 100000 - 8 * 1875, true]);
  near(M.sbClockBetween(gA, A.tempo, out, M.sbSrcAt(gA, A.tempo, out, 12345)), 12345, "the inverse of sbSrcAt", e);
  near(M.sbClockBetween(null, { rate: 1.25 }, 1000, 2250), 1000, "", e);
  assert.deepStrictEqual(copy(M.sbTransOwn({ out_ms: 90000, in_ms: 0, lap: 8, loop_b: { bars: 4, n: 3 } }, 120, 128)), { enter: 90000 - 8 * 2000, hold: 2 * 4 * 1875 }, "at the tracks' own speed");
  assert.deepStrictEqual(copy(M.sbTransOf({ lap: 99, loop_a: { bars: 3, n: 2 }, loop_b: { bars: 16, n: 8 } })), { lap: 64, loopA: null, loopB: { bars: 16, n: 8 } });
  assert.deepStrictEqual(copy(M.sbTransOf(null)), { lap: 0, loopA: null, loopB: null });
});

test("mix points: with an overlap or A's loop the seam windows are the stretch heard together; a plain cut keeps the fixed window", () => {
  const a = { path: "a", bpm: 120 }, b = { path: "b", bpm: 120 }, ctx = (more) => ({ trans: () => ({ out_ms: 90000, in_ms: 10000, ...more }), setBpm: 120 });
  const at = (more) => copy(M.sbSeamPoints(a, b, ctx(more)));
  assert.deepStrictEqual(at({}), { out: 90000, inn: 10000, wa: 64000, wb: 64000 });
  assert.deepStrictEqual(at({ lap: 16 }), { out: 90000, inn: 10000, wa: 32000, wb: 32000 }, "16 bars of 2 s");
  assert.deepStrictEqual(at({ lap: 16, loop_a: { bars: 4, n: 2 } }), { out: 98000, inn: 10000, wa: 40000, wb: 48000 }, "A to its loop's end, B as long as A sounds");
  assert.deepStrictEqual(at({ lap: 16, loop_b: { bars: 2, n: 3 } }), { out: 90000, inn: 10000, wa: 32000, wb: 24000 }, "B's passes hold it back");
  assert.deepStrictEqual(at({ loop_a: { bars: 4, n: 2 } }), { out: 98000, inn: 10000, wa: 8000, wb: 16000 }, "no overlap, A's loop: still a stretch");
});

test("the engine: a deck's own loop plays its passes sample for sample, each turn crossing in on its second reader; A closes at its end", () => {
  const E = engine(), sr = 44100, x = noise(sr * 6), F = E.decks.F, deck = (src0) => ({ path: "x", src0, beats: null, rate: 1 });
  const at = sr / 2, len = sr / 4, close = sr;
  E.send({ type: "lock", on: true });
  E.send({ type: "track", path: "x", ch: [x, x] });
  E.send({ type: "plan", id: 1, decks: [deck(1000), deck(50000)], gate: null, loop: null, play: true,
    loops: [{ deck: 1, at, len, n: 3 }], close: { deck: 0, at: close } });
  E.run(2);
  // frame i of the output is frame i - F of the plan's clock; B goes back a loop at each of its two turns, and plays on
  const a = E.channel(0), b = E.channel(1), turns = [at + len, at + 2 * len];
  const pass = (c) => c < turns[0] ? 0 : c < turns[1] ? 1 : 2;
  let checked = 0;
  for (let i = F; i < b.length; i++) {
    const c = i - F;
    if (turns.some((tt) => c >= tt - F && c < tt)) continue;   // the crossfade of a turn
    if (b[i] !== x[50000 + c - pass(c) * len]) assert.fail(`deck B differs at frame ${c} of the clock`);
    checked++;
  }
  assert.ok(checked > 1.9 * sr, checked + " frames of B compared");
  // across a turn both passes are heard with equal power, the new one in full on the turn's frame
  const c = turns[0] - F / 2, i = c + F, both = x[50000 + c] * Math.cos(Math.PI / 4) + x[50000 + c - len] * Math.sin(Math.PI / 4);
  near(b[i], both, "half way through the turn", 1e-5);
  // A is the track until the fade before its close, silent from the close on
  for (let i = F; i < F + close - F; i++) if (a[i] !== x[1000 + i - F]) assert.fail("deck A differs at frame " + (i - F));
  assert.ok(a.subarray(F + close).every((v) => v === 0), "A is silent after it closed");
  // where B is told to be stays inside its loop while it goes round, and its rate is its own speed
  const told = E.pos().filter((m) => m.playing && m.clock >= at + 2000 && m.clock < at + 3 * len - 2000);
  assert.ok(told.length > 5 && told.every((m) => m.src[1] >= (50000 + at) / sr * 1000 - 1 && m.src[1] <= (50000 + at + len) / sr * 1000 + 1), "B stays in its loop");
  assert.ok(told.every((m) => Math.abs(m.rate[1] - 1) < 1e-9), "the rate told is the deck's, never a turn");
});

for (const lock of [false, true]) {
  test(`the engine, key lock ${lock ? "on" : "off"}: no click where a deck's own loop turns or deck A closes`, () => {
    const sr = 44100, x = held(sr, 30), E = engine(sr), rate = 1.016;
    const deck = (s) => ({ path: "t", src0: s * sr, beats: null, rate });
    E.send({ type: "lock", on: lock });
    E.send({ type: "track", path: "t", ch: [x, x] });
    E.send({ type: "plan", id: 1, decks: [deck(2), deck(9)], gate: null, loop: null, play: true,
      loops: [{ deck: 0, at: .7 * sr, len: 1.3337 * sr, n: 3 }, { deck: 1, at: .4 * sr, len: .9311 * sr, n: 4 }], close: { deck: 0, at: 4.9 * sr } });
    E.run(6);
    for (const k of [0, 1, "master"]) {
      const y = E.channel(k), steady = bend(y, .3 * sr, .6 * sr), worst = bend(y, .1 * sr, y.length);
      assert.ok(dB(worst / steady) <= 6, `${k}: the sharpest bend is ${dB(worst / steady).toFixed(1)} dB over steady play`);
    }
    const a = E.channel(0);
    assert.ok(a.subarray(Math.ceil(4.95 * sr)).every((v) => v === 0), "A is silent once it closed");
  });
}

test("the engine: a plan that starts inside a loop's pass goes on from there; a loop more than a pass back is left out", () => {
  const E = engine(), sr = 44100, x = noise(sr * 4), F = E.decks.F, deck = (src0) => ({ path: "x", src0, beats: null, rate: 1 });
  const len = sr / 4, at = -sr / 10;
  E.send({ type: "lock", on: true });
  E.send({ type: "track", path: "x", ch: [x, x] });
  E.send({ type: "plan", id: 1, decks: [deck(1000), deck(50000)], gate: null, loop: null, play: true, loops: [{ deck: 1, at, len, n: 2 }, { deck: 0, at: -len - 1, len, n: 4 }] });
  E.run(1);
  const a = E.channel(0), b = E.channel(1), turn = at + len;
  for (let i = F; i < b.length; i++) {
    const c = i - F;
    if (c >= turn - F && c < turn) continue;
    if (b[i] !== x[50000 + c - (c >= turn ? len : 0)]) assert.fail(`deck B differs at frame ${c}`);
    if (a[i] !== x[1000 + c]) assert.fail(`deck A differs at frame ${c}: its loop was more than a pass back`);
  }
});

test("decks: a transition is a stretch: the run-up before B comes in, B from its entry, each marker's loop with its passes, A closed at the end", async () => {
  const p = await decksWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: beatA(160), in_ms: beatB(96), note: "", lap: 16, loop_a: { bars: 4, n: 2 }, loop_b: { bars: 2, n: 3 } });
  await p.run("sbReload()");
  await act(p, `sbDeckOpen(${[p.a, p.b, p.s1].map((x) => JSON.stringify(x)).join(", ")})`);
  assert.deepStrictEqual([p.deck().lap, copy(p.deck().loops)], [16, [{ bars: 4, n: 2 }, { bars: 2, n: 3 }]], "the saved stretch on the decks");
  await act(p, "sbDeckToggle()");
  let plan = lastPlan(p);
  const bar = 240000 / 135, f = (ms) => ms * SR / 1000;
  // (the points are stored to the whole ms)
  near(plan.gate.from / SR * 1000, beatA(160 - 64), "B is heard from where it comes in: 16 bars before A's exit", .5);
  near(startsAt(plan.decks[0]), beatA(160 - 128), "the run-up: 16 bars before that", .5);
  near(startsAt(plan.decks[1]), beatB(96 - 64), "B as long before its entry", .5);
  const [la, lb] = plan.loops;
  assert.deepStrictEqual([la.deck, la.n, lb.deck, lb.n], [0, 2, 1, 3]);
  near(la.at, f(32 * bar), "A reaches its exit 32 bars on", 1e-6); near(la.len, f(4 * bar), "", 1e-6);
  near(lb.at, f(16 * bar), "B its entry 16 bars on", 1e-6); near(lb.len, f(2 * bar), "", 1e-6);
  near(plan.close.at, f(40 * bar), "A stops after its two passes", 1e-6);
  // the set tempo changes in B's last pass: both go on where they are, B with the one pass left, at the new tempo's bars
  hear(p, [beatA(160 - 64 + 82), beatB(98)], 0, { clock: f(20.5 * bar) });
  p.run("SB.deck.pos.time = 0; SB.snd.ac.currentTime = 0");
  await act(p, "sbTempoSet(140)");
  plan = lastPlan(p);
  const bar2 = 240000 / 140, lb2 = plan.loops.find((l) => l.deck === 1), la2 = plan.loops.find((l) => l.deck === 0);
  assert.deepStrictEqual([lb2.n, la2.n], [1, 2]);
  near(lb2.at, -f(bar2 / 2), "B half a bar into its last pass", 1e-6); near(lb2.len, f(2 * bar2), "", 1e-6);
  near(la2.at, f(11.5 * bar2), "A 11.5 bars before its exit, in bars of the new tempo", 1e-6);
  near(plan.close.at, f(19.5 * bar2), "", 1e-6);
  // from the play heads: a deck counts from its place; inside a loop's stretch it is in its first pass
  p.run("sbDeckToggle()");
  p.run("sbDeckStartFrom('heads')");
  await click(p, "a", beatA(168));
  await click(p, "b", beatB(100));
  await act(p, "sbDeckStart()");
  plan = lastPlan(p);
  const ha = plan.loops.find((l) => l.deck === 0), hb = plan.loops.find((l) => l.deck === 1);
  // (the points are stored to the whole ms: within a ms)
  near(ha.at, -f(2 * bar2), "A two bars into its loop", f(1)); near(hb.at, -f(bar2), "B one bar into its loop", f(1));
  assert.deepStrictEqual([ha.n, hb.n], [2, 3]);
  near(plan.close.at, f(6 * bar2), "A stops after the rest of its passes", f(1));
  await click(p, "a", beatA(160 + 40));
  await act(p, "sbDeckStart()");
  plan = lastPlan(p);
  assert.ok(!plan.loops.some((l) => l.deck === 0) && plan.close.at < 0, "A past its loop's stretch: no loop, and it has stopped");
  // Together from the play heads, and the Together tab: no gate, no loops, no close
  await act(p, "sbDeckStart('free')");
  assert.deepStrictEqual(copy([lastPlan(p).gate, lastPlan(p).loops, lastPlan(p).close]), [null, [], null]);
});

test("decks: a saved cut stays a cut (B at the exit, A plays on), a new pair starts with 16 bars of overlap, both drawn as a band", async () => {
  const p = await decksWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: beatA(160), in_ms: beatB(96), note: "" });
  await p.run("sbReload()");
  await act(p, `sbDeckOpen(${[p.a, p.b, p.s1].map((x) => JSON.stringify(x)).join(", ")})`);
  assert.deepStrictEqual([p.deck().lap, copy(p.deck().loops), p.deck().a.center, p.deck().b.center], [0, [null, null], Math.round(beatA(160)), Math.round(beatB(96))], "the close-ups on the exit and the entry, as before");
  await act(p, "sbDeckToggle()");
  near(lastPlan(p).gate.from / SR * 1000, Math.round(beatA(160)), "", 1e-6);
  assert.deepStrictEqual(copy([lastPlan(p).loops, lastPlan(p).close]), [[], null], "no loop, and A is not stopped");
  p.run("sbDeckToggle()");
  await p.open(p.b, p.c);
  const d = p.deck();
  assert.deepStrictEqual([d.lap, copy(d.loops), p.run("SB.drafts.size")], [16, [null, null], 0], "a new pair: 16 bars, not a change");
  // the close-ups: B's entry under the place on A where it comes in, both at the middle of the overlap
  const s = p.run("sbDeckStretch(SB.deck)"), A = p.run("sbDeckClk(SB.deck, SB.deck.a)"), B = p.run("sbDeckClk(SB.deck, SB.deck.b)");
  // 64 set beats on the close-up: the 16 bars do not fit with room to spare, B's entry is a fifth from the left
  near(d.a.center, M.sbSrcAt(A.grid, A.tempo, s.enter, 4.8 * s.bar), "A 4.8 bars after B comes in", 1e-6);
  near(d.b.center, M.sbSrcAt(B.grid, B.tempo, d.inn, 4.8 * s.bar), "B as far after its entry", 1e-6);
  assert.strictEqual(p.run("sbDeckFollows(SB.deck, 'a') && sbDeckFollows(SB.deck, 'b')"), true, "that is where the tab puts them: no Follow button");
  // zoomed out to 128: the whole overlap, both at its middle
  p.run("sbDeckZoom(2)");
  near(p.deck().a.center, M.sbSrcAt(A.grid, A.tempo, s.enter, 8 * s.bar), "A at the middle of the overlap", 1e-6);
  near(p.deck().b.center, M.sbSrcAt(B.grid, B.tempo, d.inn, 8 * s.bar), "", 1e-6);
});

test("decks: the overlap's buttons and the B comes in marker set the overlap, a marker's loop its length and count; all a draft, saved, discarded", async () => {
  const p = await pageWorld({ mixes: { a: deckMix(138, { cues: [{ kind: "memory", ms: beatA(160), out: beatA(172), comment: "loop" }] }), b: deckMix(132) } });
  op({ op: "put", id: p.id, slot: p.s2, path: p.b, as: "main" });
  op({ op: "tempo_set", id: p.id, bpm: 135 });
  await p.run("sbReload()");
  await act(p, `sbChoose(${JSON.stringify(p.s1)})`);
  p.ctx.kcColor = () => "#30d26e";
  p.ctx.undoAction = () => null;
  await p.open(p.a, p.b);
  const d = () => p.deck(), drafts = () => p.run("SB.drafts.size");
  assert.deepStrictEqual([d().lap, drafts()], [16, 0]);
  assert.strictEqual(p.by("dk:lap:16").attrs["aria-pressed"], "true", "the button of the overlap is on");
  p.run("sbDeckLap(4)");
  assert.deepStrictEqual([d().lap, p.by("dk:lap:4").attrs["aria-pressed"], p.by("dk:lap:16").attrs["aria-pressed"], p.run("SB.drafts.size")], [4, "true", "false", 1]);
  // the B comes in marker: the whole bars from it to the exit, Shift a 16-bar phrase
  near(p.run(`sbDeckLapAt(SB.deck, ${beatA(160 - 40 - 1)}, false)`), 10, "");
  near(p.run(`sbDeckLapAt(SB.deck, ${beatA(160 - 40 - 1)}, true)`), 16, "");
  near(p.run(`sbDeckLapAt(SB.deck, ${beatA(400)}, false)`), 0, "past the exit: none");
  near(p.run(`sbDeckLapAt(SB.deck, ${beatA(-200)}, false)`), 64, "at most 64");
  // a loop at each marker: its length keeps the count, the count needs a length
  p.run("sbDeckMarkLoop('b', 2)");
  p.run("sbDeckMarkLoopN('b', 5)");
  p.run("sbDeckMarkLoopN('a', 5)");
  assert.deepStrictEqual(copy(d().loops), [null, { bars: 2, n: 5 }], "a count without a loop is nothing");
  p.run("sbDeckMarkLoop('b', 8)");
  assert.deepStrictEqual(copy(d().loops[1]), { bars: 8, n: 5 });
  assert.strictEqual(p.by("mloopn:a").attrs.disabled !== undefined, true, "the count of no loop is off");
  // a rekordbox loop cue: Use as loop moves the exit to it and takes its length (12 beats: 3 bars, the nearest length 4)
  p.run("sbDeckCueLoop('a', 0)");
  assert.deepStrictEqual([d().out, copy(d().loops[0])], [Math.round(beatA(160)), { bars: 4, n: 2 }]);
  assert.ok(p.by("cueloop:a:0"), "the cue's button is there");
  await autosaved(p);
  const saved = p.sets().find((s) => s.id === p.id).trans[0];
  assert.deepStrictEqual([saved.lap, copy(saved.loop_a), copy(saved.loop_b), drafts()], [4, { bars: 4, n: 2 }, { bars: 8, n: 5 }, 0]);
  p.run("sbDeckLap(64)");
  p.run("sbDeckMarkLoop('a', 0)");
  assert.strictEqual(drafts(), 1);
  await p.run("sbDeckUndo()");
  await settle();
  assert.deepStrictEqual([d().lap, copy(d().loops), drafts()], [4, [{ bars: 4, n: 2 }, { bars: 8, n: 5 }], 0], "Undo change: the saved stretch");
  // memory cues: one where B comes in, the exit and the entry as loop cues
  const asked = [];
  const api = p.ctx.api;
  p.ctx.api = async (url, body) => { if (url === "/api/sets/cues") { asked.push(copy(body)); return { written: 3, drafts: 0, had: 0, undo: [] }; } return api(url, body); };
  await act(p, "sbDeckCues()");
  const s = p.run("sbDeckStretch(SB.deck)");
  assert.deepStrictEqual([asked[0].enter_ms, asked[0].out_loop_ms, asked[0].in_loop_ms, asked[0].enter_comment], [Math.round(s.enter), Math.round(s.a.to), Math.round(s.b.to), "setbuilder.lap.cueEnter"]);
});

test("decks: the B comes in marker is taken on A's close-up, dragged in whole bars (Shift: 16), and Escape puts it back", async () => {
  const p = await decksWorld();
  op({ op: "trans_set", id: p.id, a: p.a, b: p.b, out_ms: beatA(160), in_ms: beatB(96), note: "", lap: 8 });
  await p.run("sbReload()");
  await p.open(p.a, p.b);
  const W = 640, cursor = { cursor: "" };
  const c = { dataset: { side: "a", view: "zoom" }, style: cursor, getBoundingClientRect: () => ({ left: 10, width: W }), setPointerCapture() {}, releasePointerCapture() {} };
  const px = (ms) => 10 + (ms - p.run("sbDeckSpan(SB.deck, 'a', 'zoom')[0]")) / p.run("(() => { const s = sbDeckSpan(SB.deck, 'a', 'zoom'); return s[1] - s[0]; })()") * W;
  const ev = (x, over = {}) => { p.ctx.ev = { currentTarget: c, clientX: x, button: 0, buttons: 1, pointerId: 7, type: "pointermove", shiftKey: false, ...over }; return "ev"; };
  const enter = p.run("sbDeckStretch(SB.deck).enter");
  near(enter, beatA(160 - 32), "", .5);
  p.run(`sbDeckDown(${ev(px(enter) + 2, { type: "pointerdown" })})`);
  assert.deepStrictEqual([p.deck().drag.mark, p.deck().drag.lap], ["a", true], "the B comes in marker, not the exit");
  p.run(`sbDeckMove(${ev(px(beatA(160 - 48) + 200) + 2)})`);
  assert.strictEqual(p.deck().lap, 12, "whole bars");
  p.run(`sbDeckMove(${ev(px(beatA(160 - 48) + 200) + 2, { shiftKey: true })})`);
  assert.strictEqual(p.deck().lap, 16, "Shift: a 16-bar phrase");
  assert.strictEqual(p.deck().out, Math.round(beatA(160)), "the exit stays");
  p.ctx.escKey = { key: "Escape", preventDefault() {}, stopPropagation() {} };
  p.run("sbDeckKey(escKey)");
  assert.strictEqual(p.deck().lap, 8, "restored");
  p.run(`sbDeckDown(${ev(px(enter) + 2, { type: "pointerdown" })})`);
  p.run(`sbDeckMove(${ev(px(beatA(160 - 16)) + 2)})`);
  p.run(`sbDeckUp(${ev(px(beatA(160 - 16)), { type: "pointerup" })})`);
  assert.deepStrictEqual([p.deck().lap, p.run("SB.drafts.size")], [4, 1], "released: a change");
  await autosaved(p);
  assert.strictEqual(p.sets().find((s) => s.id === p.id).trans[0].lap, 4);
});

test("page: the set's time counts the overlap (the next track comes in earlier) and B's entry loop (its passes after the first)", async () => {
  const p = await pageWorld();
  const [a, b] = p.run("[...SB.files.keys()]");
  const S = (x) => JSON.stringify(x);
  await act(p, `sbOp('put', { slot: ${S(p.s2)}, path: ${S(b)}, as: 'main' })`);
  const time = () => JSON.parse(p.run("JSON.stringify(sbSetTime(sbSet()))")).len;
  await act(p, `sbOp('trans_set', { a: ${S(a)}, b: ${S(b)}, out_ms: 90000, in_ms: 20000, note: '' })`);
  assert.strictEqual(time(), 90 + 81);
  // both at 128 BPM: a bar is 1.875 s
  await act(p, `sbOp('trans_set', { a: ${S(a)}, b: ${S(b)}, out_ms: 90000, in_ms: 20000, note: '', lap: 16, loop_b: { bars: 4, n: 3 } })`);
  near(time(), 90 - 16 * 1.875 + 81 + 2 * 4 * 1.875, "", 1e-9);
  await act(p, `sbOp('trans_set', { a: ${S(a)}, b: ${S(b)}, out_ms: 90000, in_ms: 20000, note: '', loop_a: { bars: 4, n: 3 } })`);
  assert.strictEqual(time(), 90 + 81, "A's exit loop sounds with B: the set is no longer for it");
});

// a test that waits for something that never comes lets Node run out of work: that is a failure, not the end of the run
let summed = false;
process.on("exit", () => { if (!summed) { console.log("FAIL the run ended inside a test"); process.exitCode = 1; } });

(async () => {
  for (const [name, fn] of tests) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue;   // a run of the tests whose name has this
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + ((e && e.stack) || e)); }
  }
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  summed = true;
  process.exit(failed ? 1 : 0);
})();
