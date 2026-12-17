/* Offline checks of the Set builder.
 *
 *   npm run test:sets
 *
 * The sets (src/sets.ts, core.setsOp): every operation, Undo of each removal, renames, a WAV to AIFF
 * conversion, a configuration import and the sync's moves. Everything lives in temp folders: the data folder
 * (DJHQ_DATA_DIR), a rekordbox database path that names no file (DJHQ_RB_DB) and tone WAVs made with the
 * bundled ffmpeg (the checks that need audio are skipped when ffmpeg does not run). */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sets-"));
process.env.DJHQ_DATA_DIR = path.join(tmp, "data");
process.env.DJHQ_RB_DB = path.join(tmp, "rekordbox", "master.db");
fs.mkdirSync(path.join(tmp, "rekordbox", "share"), { recursive: true });

const core = require("../dist/core");
const { remapRecords } = require("../dist/syncfiles");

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
  const track = (id) => ({ id, title: "T" + id, user: "U", pub_artist: null, dur: 1, url: "https://soundcloud.com/u/t" + id, art: "" });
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
const allPaths = (set) => [...set.bank, ...set.slots.flatMap((s) => [s.main, ...s.alts]), ...set.trans.flatMap((t) => [t.a, t.b])];

// ---------------- the sets ----------------

test("create, rename and list; names have 1 to 100 characters", async () => {
  await world();
  const a = op({ op: "create", name: "  First  " });
  assert.ok(a.id);
  assert.deepStrictEqual([only(a).name, only(a).bank, only(a).slots, only(a).trans, only(a).rev], ["First", [], [], [], 1]);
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
  assert.deepStrictEqual(order(), [3, 0, 1, 2]);
  op({ op: "slot_move", id, slot: first, at: 3 });
  assert.deepStrictEqual(order(), [0, 1, 2, 3]);
  op({ op: "slot_move", id, slot: ids[2], at: 0 });
  assert.deepStrictEqual(order(), [2, 0, 1, 3]);
  assert.strictEqual(op({ op: "slot_move", id, slot: ids[2], at: 0 }).unchanged, true);
  assert.strictEqual(op({ op: "slot_move", id, slot: "gone", at: 0 }).unchanged, true);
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

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + ((e && e.stack) || e)); }
  }
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
