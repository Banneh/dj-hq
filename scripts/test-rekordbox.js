/* Offline checks of the kept originals (conversions, Restore originals) and of what DJ HQ writes
 * into rekordbox's database (src/rekordbox.ts) when files move, change or come back.
 *
 *   npm run test:rekordbox
 *
 * Everything runs in temp folders: the only audio is the test's own sine waves, and the rekordbox
 * database is a made-up encrypted master.db at DJHQ_RB_DB with only the tables DJ HQ touches.
 * No real data folder, music folder or rekordbox database is read or written. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-rb-test-"));
process.env.DJHQ_DATA_DIR = path.join(TMP, "env-data");
process.env.DJHQ_RB_DB = path.join(TMP, "rekordbox", "master.db");
// the process check is stood in for: nothing is written until a test says rekordbox is closed
process.env.DJHQ_TEST_RB_RUNNING = "yes";

const core = require("../dist/core");
/** a move that replaces the file its track has: on purpose here, so it names that file */
const moveIn = async (data) => {
  const file = (await core.buildView()).tracks.find((t) => String(t.id) === String(data.id))?.file;
  const st = file && fs.existsSync(file) ? fs.statSync(file) : null;
  return core.inboxMoveOne({ ...data, replace: file, ...(st ? { replace_stamp: st.size + ":" + st.mtimeMs } : {}) });
};
let rb = require("../dist/rekordbox");
const ffmpeg = require("ffmpeg-static");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
let tmpN = 0;
const tmpDir = (name) => { const d = path.join(TMP, `${++tmpN}-${name}`); fs.mkdirSync(d, { recursive: true }); return d; };

/** a one second sine wave, the codec from `args` */
function tone(file, args = ["-c:a", "pcm_s16le"], freq = 440) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${freq}:d=1`, "-ar", "44100", ...args, file]);
  return fs.readFileSync(file);
}
const wav24 = (file, freq) => tone(file, ["-c:a", "pcm_s24le"], freq);
const flac = (file, freq) => tone(file, ["-c:a", "flac"], freq);

const track = (id) => ({ id: String(id), title: "T" + id, user: "U", pub_artist: null, dur: 1, url: "https://soundcloud.com/u/t" + id, art: "" });
const library = (id, ids) => ({ id, uid: id.padEnd(16, "0"), dir: "", url: "https://soundcloud.com/dj/sets/" + id, snap_at: 1,
  playlist: { title: "List " + id, url: "https://soundcloud.com/dj/sets/" + id, tracks: ids.map(track) } });

/** a data folder with one music folder, a downloads folder and a playlist of the tracks 1 to 6 */
async function world(name) {
  core.shutdown();
  core.setTrash(null);
  const data = tmpDir(name + "-data"), music = tmpDir(name + "-music"), inbox = tmpDir(name + "-inbox");
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  core.STATE.inbox_dir = inbox;
  core.STATE.libraries = [library("lib1", [1, 2, 3, 4, 5, 6])];
  core.STATE.active = "lib1";
  core.STATE.device = "xdj-700";
  core.saveState();
  const root = "@" + core.STATE.collection.roots[0].id;
  const w = {
    data, music, inbox,
    file: (n) => path.join(music, n),
    backup: (n, lib = "lib1") => path.join(data, "originals", lib, root, n),
    replaced: (n, lib = "lib1") => path.join(data, "originals", lib, "replaced", n),
    pin: (id, p) => { core.STATE.assigned[id] = p; core.saveState(); },
    /** `only`: that one file (the files in no playlist are converted by a run over the whole collection) */
    convert: async (run = "run-" + name, only) => { core.claimTagRun("convert", run); const v = await core.convertAll(only ? { only } : {}); assert.deepStrictEqual(v.convert_report.errors, []); return v; },
    rules: async (run = "rules-" + name) => { core.claimTagRun("aiff", run); const v = await core.aiffAll(); assert.deepStrictEqual(v.aiff_report.errors, []); return v; },
    /** undo the newest line of a file's history that can be undone */
    undo: async (p) => {
      const line = core.historyOf({ file: p }).entries.find((e) => e.can_undo);
      assert.ok(line, "an Undo for " + path.basename(p));
      const v = await core.historyUndo({ refs: [{ key: line.key, at: line.at }] });
      assert.deepStrictEqual(v.undo_report.errors, []);
      return v;
    },
    records: () => core.STATE.conversions || {},
  };
  return w;
}
const same = (p, bytes, why) => assert.ok(fs.readFileSync(p).equals(bytes), why || p + " holds other bytes");

// ======================= keeping the originals =======================

test("convert for a player keeps the original, whatever Settings says about originals", async () => {
  for (const policy of ["delete", "trash"]) {
    const w = await world("keep-" + policy);
    const trashed = [];
    core.setTrash(async (p) => { trashed.push(p); fs.unlinkSync(p); });
    core.STATE.settings.originals = policy;
    const a = w.file("a.wav"), b = w.file("b.flac");
    const origA = wav24(a), origB = flac(b);
    w.pin(1, a); w.pin(2, b);
    const v = await w.convert();
    assert.deepStrictEqual([v.convert_report.done, v.convert_report.run, v.convert_report.backup_dir], [2, "run-keep-" + policy, path.join(w.data, "originals", "lib1")]);
    same(w.backup("a.wav"), origA);
    same(w.backup("b.flac"), origB);
    assert.ok(fs.existsSync(w.file("b.aif")) && !fs.existsSync(b));
    assert.deepStrictEqual(trashed, []);
    const rec = w.records();
    assert.deepStrictEqual(Object.keys(rec).sort(), [`lib1/${path.basename(path.dirname(w.backup("a.wav")))}/a.wav`, `lib1/${path.basename(path.dirname(w.backup("b.flac")))}/b.flac`]);
    for (const c of Object.values(rec)) assert.deepStrictEqual([c.run, c.kind, c.device], ["run-keep-" + policy, "player", "xdj-700"]);
    // a copy's history line undoes it like an in-place one
    await w.undo(w.file("b.aif"));
    same(b, origB);
    assert.ok(!fs.existsSync(w.file("b.aif")));
    await w.undo(a);
    same(a, origA);
  }
});

test("an older backup that is another file stays, and this conversion's original is kept next to it", async () => {
  const w = await world("older");
  const a = w.file("a.wav");
  const old = wav24(w.backup("a.wav"), 220);
  const orig = wav24(a, 440);
  w.pin(1, a);
  await w.convert();
  same(w.backup("a.wav"), old, "the older backup is untouched");
  same(w.replaced("a.wav"), orig);
  assert.deepStrictEqual(Object.keys(w.records()), ["lib1/replaced/a.wav"]);
  await w.undo(a);
  same(a, orig, "the history Undo brings back this conversion's original, not the older one");
});

test("an identical backup is not stored twice", async () => {
  const w = await world("twice");
  const a = w.file("a.wav");
  const orig = wav24(a);
  fs.mkdirSync(path.dirname(w.backup("a.wav")), { recursive: true });
  fs.copyFileSync(a, w.backup("a.wav"));
  w.pin(1, a);
  await w.convert();
  assert.ok(!fs.existsSync(w.replaced("a.wav")));
  same(w.backup("a.wav"), orig);
  assert.strictEqual(Object.keys(w.records()).length, 1);
});

test("Apply now with originals set to delete still deletes; with keep it is a rules conversion", async () => {
  const w = await world("rules");
  core.STATE.settings.originals = "delete";
  core.STATE.settings.aiff_auto = true;
  const a = w.file("a.wav");
  tone(a);
  w.pin(1, a);
  await w.rules();
  assert.ok(fs.existsSync(w.file("a.aif")) && !fs.existsSync(a));
  assert.ok(!fs.existsSync(w.backup("a.wav")) && !fs.existsSync(w.replaced("a.wav")));
  assert.deepStrictEqual(w.records(), {});
  core.STATE.settings.originals = "keep";
  const b = w.file("b.wav");
  const orig = tone(b);
  w.pin(2, b);
  await w.rules();
  same(w.backup("b.wav"), orig);
  assert.deepStrictEqual(Object.values(w.records()).map((c) => [c.kind, c.run, c.from, c.to]), [["rules", "rules-rules", b, w.file("b.aif")]]);
});

test("a file converted on its way into the collection is recorded as a move of that day", async () => {
  const w = await world("movein");
  core.STATE.settings.aiff_auto = true;
  const orig = tone(path.join(w.inbox, "m.wav"));
  const r = await moveIn({ file: "m.wav", id: 1 });
  assert.strictEqual(r.path, w.file("m.aif"));
  same(w.backup("m.wav"), orig);
  const [c] = Object.values(w.records());
  assert.deepStrictEqual([c.kind, c.from, c.to], ["move", w.file("m.wav"), w.file("m.aif")]);
  assert.ok(/^move-\d{4}-\d{2}-\d{2}$/.test(c.run), c.run);
});

test("the records follow a rename, and Clean up backups drops them", async () => {
  const w = await world("follow");
  const a = w.file("a.wav");
  const orig = wav24(a);
  w.pin(1, a);
  await w.convert();
  const v = await core.renameFiles({});
  assert.deepStrictEqual([v.rename_report.done, v.rename_report.errors], [1, []]);
  const to = v.rename_report.undo[0].key.slice(2), name = path.basename(to);
  assert.notStrictEqual(to, a);
  same(w.backup(name), orig);
  assert.deepStrictEqual(Object.keys(w.records()).map((k) => path.posix.basename(k)), [name]);
  assert.deepStrictEqual(Object.values(w.records()).map((c) => [c.from, c.to]), [[to, to]]);
  await core.cleanBackups();
  assert.deepStrictEqual(w.records(), {});
});

// ======================= a conversion's preview, Stop, named files =======================

const wav32 = (file, freq) => tone(file, ["-c:a", "pcm_s32le"], freq);
/** what a preview must not touch: the files, the backups and the last run */
const untouched = (files) => ({ files: files.map((p) => fs.readFileSync(p).toString("base64")), run: { ...core.TAG_RUN } });
/** resolves once the run works on its `n`th file */
async function atFile(n) { while (core.TAG_RUN.done < n) await new Promise((r) => setTimeout(r, 1)); }

test("the preview of a conversion counts what the run would do and writes nothing", async () => {
  const w = await world("preview");
  const a = w.file("a.wav"), b = w.file("b.flac"), c = w.file("c.flac");
  const size = wav32(a).length + flac(b, 500).length + flac(c, 600).length;
  w.pin(1, a); w.pin(2, b); w.pin(3, c);
  const before = untouched([a, b, c]);
  const pv = await core.convertAll({ preview: true });
  assert.deepStrictEqual([pv.total, pv.same, pv.renamed, pv.blocked, pv.kept_rules, pv.loose, pv.loose_bytes, pv.bytes, pv.rb_lost],
    [3, 1, [{ from: "FLAC", to: "AIFF", n: 2 }], 0, 0, 0, 0, size, 0]);
  assert.strictEqual(pv.backup_dir, path.join(w.data, "originals", "lib1"));
  assert.ok(pv.free_bytes > 0);
  assert.deepStrictEqual(untouched([a, b, c]), before, "nothing was written and no run claimed");
  assert.ok(!fs.existsSync(path.join(w.data, "originals")));
  // a taken name is left out, a rule that keeps a format too, and a backup of the very same bytes is not counted again
  tone(w.file("c.aif"), ["-c:a", "pcm_s16be"], 700);   // plays as it is: only its name is in the way
  fs.mkdirSync(path.dirname(w.backup("a.wav")), { recursive: true });
  fs.copyFileSync(a, w.backup("a.wav"));
  const two = await core.convertAll({ preview: true });
  assert.deepStrictEqual([two.total, two.same, two.blocked, two.bytes], [2, 1, 1, fs.statSync(b).size]);
  core.STATE.settings.convert_rules = { flac: "keep", v: 2 };
  const kept = await core.convertAll({ preview: true });
  assert.deepStrictEqual([kept.total, kept.kept_rules, kept.renamed], [1, 2, []]);
});

test("Stop ends a conversion before its next file; the file it works on finishes with its backup", async () => {
  const w = await world("stop");
  const a = w.file("a.wav"), b = w.file("b.wav"), c = w.file("c.wav");
  const orig = [wav24(a), wav24(b, 500), wav24(c, 600)];
  w.pin(1, a); w.pin(2, b); w.pin(3, c);
  core.claimTagRun("convert", "stop-1");
  assert.deepStrictEqual(core.stopRun("another"), { stopping: false }, "another run's id stops nothing");
  const run = core.convertAll({});
  await atFile(1);
  assert.deepStrictEqual(core.stopRun("stop-1"), { stopping: true });
  const r = (await run).convert_report;
  assert.deepStrictEqual([r.done, r.cancelled, r.left, r.stopped, r.errors], [1, true, 2, undefined, []]);
  same(b, orig[1]); same(c, orig[2]);
  same(w.backup("a.wav"), orig[0]);
  assert.deepStrictEqual(core.stopRun("stop-1"), { stopping: false }, "no run goes any more");
  const files = filesOf(await core.backupsView());
  await core.restoreAll(files.map((f) => f.id));
  same(a, orig[0]);
});

test("Stop ends a rules run too, with originals kept or deleted", async () => {
  for (const policy of ["keep", "delete"]) {
    const w = await world("stoprules-" + policy);
    core.STATE.settings.originals = policy;
    core.STATE.settings.aiff_auto = true;
    const names = ["a.wav", "b.wav", "c.wav"];
    const orig = names.map((n, i) => wav24(w.file(n), 440 + i * 100));
    names.forEach((n, i) => w.pin(i + 1, w.file(n)));
    core.claimTagRun("aiff", "rules-stop-" + policy);
    const run = core.aiffAll({});
    await atFile(0);
    while (!fs.existsSync(w.file("a.aif.tmp.aif")) && !fs.existsSync(w.file("a.aif"))) await new Promise((r) => setTimeout(r, 1));
    assert.deepStrictEqual(core.stopRun("rules-stop-" + policy), { stopping: true });
    const r = (await run).aiff_report;
    assert.deepStrictEqual([r.done, r.cancelled, r.left, r.run, r.errors], [1, true, 2, "rules-stop-" + policy, []]);
    assert.ok(fs.existsSync(w.file("a.aif")));
    same(w.file("b.wav"), orig[1]); same(w.file("c.wav"), orig[2]);
    assert.strictEqual(fs.existsSync(w.backup("a.wav")), policy === "keep");
  }
});

test("with a playlist open, the files named cut a conversion and a tag run down to them", async () => {
  const w = await world("named");
  const a = w.file("a.wav"), b = w.file("b.wav"), loose = w.file("Loose - One.wav");
  const origB = (wav24(a), wav24(b, 500));
  wav24(loose, 600);
  w.pin(1, a); w.pin(2, b);
  const none = await core.convertAll({ preview: true, files: [] });
  assert.strictEqual(none.total, 0, "an empty list does nothing");
  assert.strictEqual((await core.convertAll({ preview: true })).total, 3);
  const one = await core.convertAll({ preview: true, files: [a, loose, w.file("elsewhere.wav")] });
  assert.deepStrictEqual([one.total, one.loose], [2, 1]);
  const view = await core.buildView();
  assert.deepStrictEqual(view.tracks.filter((r) => r.file).map((r) => r.can_convert), [true, true]);
  core.claimTagRun("convert", "named-1");
  const r = (await core.convertAll({ files: [a] })).convert_report;
  assert.strictEqual(r.done, 1);
  same(b, origB);
  assert.strictEqual((await core.tagAll({ preview: true, loose: true, files: [] })).writes, 0);
  assert.strictEqual((await core.tagAll({ preview: true, files: [b] })).writes, 1);
  assert.strictEqual((await core.tagAll({ preview: true, files: [loose] })).writes, 1, "a file in no playlist that is named");
});

// ======================= Restore originals =======================

const filesOf = (view, id = "lib1") => (view.libs.find((l) => l.id === id)?.groups || []).flatMap((g) => g.files);

test("the list names every kept original by playlist and conversion, and one or all of them can be undone", async () => {
  const w = await world("list");
  core.STATE.libraries.push(library("lib2", [11]));
  const a = w.file("a.wav"), b = w.file("b.flac"), c = w.file("c.wav");
  const origA = wav24(a), origB = flac(b), origC = wav24(c, 330);
  const older = wav24(w.backup("e.wav"), 220);              // an original without a record
  const stray = tone(w.replaced("gone.mp3"), ["-c:a", "libmp3lame"]);   // a deleted file
  w.pin(1, a); w.pin(2, b); w.pin(11, c);
  await w.convert("first");
  core.STATE.active = "lib2";
  await w.convert("second");
  core.STATE.active = "lib1";

  let v = await core.backupsView();
  assert.deepStrictEqual(v.libs.map((l) => [l.id, l.active, l.name]), [["lib1", true, "List lib1"], ["lib2", false, "List lib2"]]);
  const [mine, other] = v.libs;
  assert.deepStrictEqual(mine.groups.map((g) => [g.run, g.kind, g.device]), [["first", "player", "XDJ-700 / XDJ-1000 / CDJ-2000NXS"], ["earlier", "earlier", null]]);
  assert.strictEqual(mine.groups[1].at, 0);
  assert.deepStrictEqual(mine.groups[0].files.map((f) => [f.name, f.from_ext, f.to_ext, f.state]),
    [["a.wav", "wav", "wav", "can"], ["b.flac", "flac", "aif", "can"]]);
  assert.deepStrictEqual(mine.other, { files: 1, bytes: stray.length });
  assert.deepStrictEqual(other.groups.map((g) => g.run), ["second"]);
  assert.strictEqual(v.bytes, origA.length + origB.length + older.length + stray.length + origC.length);

  // one file of a playlist that is not open
  const idC = filesOf(v, "lib2")[0].id, converted = fs.readFileSync(c);
  let r = await core.restoreAll([idC, "lib1/replaced/nothing.wav", "lib1/../../../" + path.basename(a), "../x"]);
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [1, []]);
  same(c, origC);
  same(w.replaced("c.wav", "lib2"), converted, "the converted file it replaced is kept");
  assert.ok(!fs.readFileSync(a).equals(origA), "a.wav was not asked for");
  v = await core.backupsView();
  assert.deepStrictEqual(filesOf(v, "lib2").map((f) => [f.state, f.to_ext]), [["back", "wav"]]);
  assert.strictEqual(v.libs[1].other.files, 1);

  // twice is harmless
  r = await core.restoreAll([idC]);
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [0, []]);
  assert.strictEqual((await core.backupsView()).libs[1].other.files, 1);

  // a whole conversion
  const aif = fs.readFileSync(w.file("b.aif"));
  r = await core.restoreAll((await core.backupsView()).libs[0].groups[0].files.map((f) => f.id));
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.aiff_undone, r.restore_report.errors], [2, 1, []]);
  same(a, origA);
  same(b, origB);
  assert.ok(!fs.existsSync(w.file("b.aif")));
  same(w.replaced("b.aif"), aif);
  assert.strictEqual(core.STATE.assigned[2], b);
  assert.deepStrictEqual((await core.backupsView()).libs[0].groups[0].files.map((f) => [f.state, f.to_ext]), [["back", "wav"], ["back", "flac"]]);

  await assert.rejects(() => core.restoreAll("lib1"), (e) => e.code === "bad_request");
});

test("a folder that is gone, and a file that has another's place, are named and left alone", async () => {
  const w = await world("states");
  const a = w.file(path.join("sub", "a.wav")), b = w.file("b.wav");
  wav24(a); wav24(b);
  w.pin(1, a); w.pin(2, b);
  await w.convert();
  fs.rmSync(path.dirname(a), { recursive: true });
  fs.renameSync(b, w.file("b.flac"));                       // converted by hand meanwhile
  const files = filesOf(await core.backupsView());
  assert.deepStrictEqual(files.map((f) => f.state).sort(), ["folder", "twin"]);
  const r = await core.restoreAll(files.map((f) => f.id));
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [0, []]);
  assert.ok(!fs.existsSync(path.dirname(a)) && !fs.existsSync(b));
});

test("a backup whose conversion lay in a folder no longer in the collection is not put back", async () => {
  const w = await world("root-gone");
  const a = w.file("a.wav");
  wav24(w.backup("a.wav"), 220);   // an older, other backup: this conversion's original goes to replaced/
  wav24(a);
  w.pin(1, a);
  await w.convert();
  const converted = fs.readFileSync(a);
  await core.collectionOp({ op: "remove_root", id: core.STATE.collection.roots[0].id });
  const files = filesOf(await core.backupsView());
  assert.deepStrictEqual(files.map((f) => f.state), ["folder", "folder"]);
  const r = await core.restoreAll(files.map((f) => f.id));
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [0, []]);
  same(a, converted);
  const line = core.historyOf({ file: a }).entries.find((e) => e.can_undo);
  const u = await core.historyUndo({ refs: [{ key: line.key, at: line.at }] });
  assert.strictEqual(u.undo_report.errors.length, 1, "nor from the file's history");
  same(a, converted);
});

test("renamed to a name that has an older backup, the original goes back under the name the file has now", async () => {
  const w = await world("collide");
  const a = w.file("a.wav"), to = w.file("U - T1.wav");
  const older = wav24(w.backup("U - T1.wav"), 220), orig = wav24(a);
  w.pin(1, a);
  await w.convert();
  const converted = fs.readFileSync(a);
  await core.renameFiles({});
  same(w.backup("U - T1.wav"), older, "both backups are kept");
  // (set aside, so no file that gets the old name later takes it)
  same(path.join(w.data, "originals", "lib1", "@@", "a.wav"), orig);
  const groups = (await core.backupsView()).libs[0].groups;
  assert.deepStrictEqual(groups.map((g) => [g.kind, g.files.map((f) => f.name)]), [["player", ["U - T1.wav"]], ["earlier", ["U - T1.wav"]]]);
  await core.restoreAll(groups[0].files.map((f) => f.id));
  same(to, orig);
  same(w.replaced("U - T1.wav"), converted);
  assert.ok(!fs.existsSync(a), "nothing comes back under the old name");
  // all at once: one backup for each place, the latest conversion's
  fs.writeFileSync(to, converted);
  const r = await core.restoreAll();
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [1, []]);
  same(to, orig);
  assert.ok(!fs.existsSync(a));
});

test("a removed playlist's original follows a rename by its conversion's record only while the file is the one it was made from", async () => {
  for (const how of ["the same file", "another recording", "another recording, an AIFF"]) {
    const w = await world("parked"), aiff = how.includes("AIFF");
    const a = w.file(aiff ? "a.flac" : "a.wav"), orig = aiff ? flac(a) : wav24(a), lib1 = core.STATE.libraries[0], lib2 = library("lib2", [1]);
    core.STATE.libraries = [lib1, lib2];
    core.STATE.active = "lib2";
    w.pin(1, a);
    await w.convert();
    const made = core.STATE.assigned[1];
    if (how !== "the same file") tone(made, undefined, 880);
    const now = fs.readFileSync(made);
    await core.libraryOp({ op: "remove", id: "lib2" });
    core.STATE.active = "lib1";
    core.collDirty();
    assert.strictEqual((await core.renameFiles({})).rename_report.done, 1, how);
    const to = core.STATE.assigned[1];
    assert.strictEqual(path.basename(to, path.extname(to)), "U - T1", how);
    core.STATE.libraries = [lib1, { ...lib2, aiff_from: core.STATE.removed_libs["dj/sets/lib2"].aiff_from }];   // the playlist added again has its id back
    core.STATE.active = "lib2";
    core.saveState();
    await core.restoreAll();
    const v = await core.restoreAll(filesOf(await core.backupsView(), "lib2").map((f) => f.id));
    assert.deepStrictEqual(v.restore_report.errors, []);
    same(to, how === "the same file" ? orig : now, how);
    assert.ok(filesOf(await core.backupsView(), "lib2").length, how + ": the original is kept");
  }
});

test("a rename onto the name of a converted file that is gone: its original does not move the renamed file out", async () => {
  const w = await world("gone-aiff");
  const a = w.file("U - T1.flac"), x = w.file("x.aif");
  flac(a);
  w.pin(1, a);
  await w.convert();
  const aif = core.STATE.assigned[1];
  fs.unlinkSync(aif);
  tone(x, ["-c:a", "pcm_s16be"], 880);
  const mine = fs.readFileSync(x);
  delete core.STATE.libraries[0].aiff_from;   // (the record alone knows of the conversion)
  w.pin(1, x);
  core.collDirty();
  assert.strictEqual((await core.renameFiles({})).rename_report.done, 1);
  assert.strictEqual(core.STATE.assigned[1], aif);
  await core.restoreAll();
  await core.restoreAll(filesOf(await core.backupsView()).map((f) => f.id));
  same(aif, mine);
});

test("two conversions undone from the file's history bring the first original back", async () => {
  const w = await world("two");
  const a = w.file("a.wav");
  const orig = tone(a, ["-c:a", "pcm_s32le"]);
  w.pin(1, a);
  core.STATE.device = "cdj-3000";
  await w.convert("to-24");
  const mid = fs.readFileSync(a);
  core.STATE.device = "xdj-700";
  await w.convert("to-16");
  await w.undo(a);
  same(a, mid);
  await w.undo(a);
  same(a, orig, "the second Undo brings back the first conversion's original");
});

test("a folder that takes the number of a removed one does not get that folder's originals", async () => {
  const w = await world("renumber");
  const a = w.file("a.wav");
  const orig = wav24(a);
  w.pin(1, a);
  await w.convert();
  const { id, uid } = core.STATE.collection.roots[0];
  await core.collectionOp({ op: "remove_root", id });
  const other = tmpDir("renumber-other"), theirs = wav24(path.join(other, "a.wav"), 220);
  await core.collectionOp({ op: "add_root", dir: other });
  assert.strictEqual(core.STATE.collection.roots[0].id, id, "the number passes on");
  const files = filesOf(await core.backupsView());
  assert.deepStrictEqual(files.map((x) => x.state), ["folder"]);
  await core.restoreAll(files.map((x) => x.id));
  await core.restoreAll();
  same(path.join(other, "a.wav"), theirs, "another folder's file of that name stays");
  // the same folder somewhere else (its identity comes along) gets its original back
  await core.collectionOp({ op: "remove_root", id });
  const moved = tmpDir("renumber-moved");
  fs.copyFileSync(a, path.join(moved, "a.wav"));
  await core.collectionOp({ op: "add_root", dir: moved, uid });
  const r = await core.restoreAll(filesOf(await core.backupsView()).map((x) => x.id));
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [1, []]);
  same(path.join(moved, "a.wav"), orig);
});

test("an AIFF rule after a header fix keeps both WAVs, and each Undo brings back its own", async () => {
  const w = await world("header");
  core.STATE.device = "cdj-3000";
  const a = w.file("a.wav");
  const orig = wav24(a);
  w.pin(1, a);
  await w.convert();
  const fixed = fs.readFileSync(a);
  assert.ok(!fixed.equals(orig), "the player conversion rewrote the header");
  core.STATE.settings.aiff_auto = true;
  await w.rules();
  assert.deepStrictEqual((await core.backupsView()).libs[0].groups.map((g) => g.kind).sort(), ["player", "rules"]);
  await w.undo(w.file("a.aif"));
  same(a, fixed, "the WAV the rule converted, with its fixed header");
  await w.undo(a);
  same(a, orig);
});

test("what Restore originals set aside comes back from the file's history", async () => {
  const w = await world("unrestore");
  const a = w.file("a.wav"), b = w.file("b.flac");
  const origA = wav24(a), origB = flac(b);
  w.pin(1, a); w.pin(2, b);
  await w.convert();
  const aif = w.file("b.aif"), convA = fs.readFileSync(a), convB = fs.readFileSync(aif);
  await core.restoreAll(filesOf(await core.backupsView()).map((x) => x.id));
  same(a, origA);
  assert.strictEqual(core.historyOf({ file: a }).entries[0].kind, "restore");
  await w.undo(a);
  same(a, convA);
  await w.undo(b);
  same(aif, convB);
  assert.ok(!fs.existsSync(b));
  assert.strictEqual(core.STATE.assigned[2], aif);
  const lib = (await core.backupsView()).libs[0];
  assert.deepStrictEqual([lib.groups.flatMap((g) => g.files.map((x) => x.state)), lib.other.files], [["can", "can"], 0]);
  // and the originals can be put back once more
  await core.restoreAll(lib.groups.flatMap((g) => g.files.map((x) => x.id)));
  same(a, origA);
  same(b, origB);
  for (const lang of ["en", "pl"]) assert.ok(dict(lang, "common").history.kind.restore.includes("{file}"), lang);
});

test("a file edited after Restore originals is kept when the restore is undone", async () => {
  const w = await world("unrestore-edited");
  const a = w.file("a.wav"), b = w.file("b.flac"), c = w.file("c.wav");
  wav24(a); flac(b); wav24(c, 330);
  w.pin(1, a); w.pin(2, b); w.pin(3, c);
  await w.convert();
  const convA = fs.readFileSync(a), convB = fs.readFileSync(w.file("b.aif")), convC = fs.readFileSync(c);
  await core.restoreAll(filesOf(await core.backupsView()).map((x) => x.id));

  // an Undo that fails leaves the edit in its place, and no copy of it
  const editA = wav24(a, 880), held = fs.readdirSync(path.dirname(w.replaced("a.wav"))).sort();
  const line = core.historyOf({ file: a }).entries.find((e) => e.can_undo), copyFileSync = fs.copyFileSync;
  fs.copyFileSync = (src, dst) => { if (src === w.replaced("a.wav")) throw new Error("no space"); return copyFileSync(src, dst); };
  let v;
  try { v = await core.historyUndo({ refs: [{ key: line.key, at: line.at }] }); } finally { fs.copyFileSync = copyFileSync; }
  assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [0, ["no space"]]);
  same(a, editA);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(w.replaced("a.wav"))).sort(), held);

  await w.undo(a);
  same(a, convA, "the file from before the restore is back");
  same(w.replaced("a (2).wav"), editA, "and the edit is kept");
  // the restore made this file: the edit goes the same way
  const editB = flac(b, 880);
  await w.undo(b);
  same(w.file("b.aif"), convB);
  same(w.replaced("b.flac"), editB);
  // the kept original is gone: nothing says the file there is still in the backups
  const origC = fs.readFileSync(c);
  fs.unlinkSync(w.backup("c.wav"));
  await w.undo(c);
  same(c, convC);
  same(w.replaced("c (2).wav"), origC);
});

test("after Clean up backups no older Undo takes another file's backup of the same name", async () => {
  const w = await world("clean");
  core.STATE.libraries.push(library("lib10", [11]));   // its folder's name starts like the cleaned one's
  const a = w.file(path.join("s1", "x.wav")), b = w.file(path.join("s2", "x.wav")), c = w.file("c.wav");
  const origA = wav24(a), undoLine = (p, kind) => core.historyOf({ file: p }).entries.find((e) => e.kind === kind);
  const undo = async (e) => (await core.historyUndo({ refs: [{ key: e.key, at: e.at }] })).undo_report;
  wav24(c, 330);
  const convert = async (id, p) => { core.STATE.assigned = { [id]: p }; await w.convert("run-" + path.basename(p) + id, p); };
  const restore = async (id) => core.restoreAll(filesOf(await core.backupsView(), id).map((x) => x.id));
  core.STATE.active = "lib10";
  await convert(11, c);
  const convC = fs.readFileSync(c);
  await restore("lib10");
  core.STATE.active = "lib1";

  // a restored file
  await convert(1, a);
  await restore("lib1");
  same(a, origA);
  await core.cleanBackups();
  wav24(b, 550);
  await convert(2, b);
  const convB = fs.readFileSync(b);
  await restore("lib1");
  same(w.replaced("x.wav"), convB, "the name is another file's now");
  const old = undoLine(a, "restore");
  assert.deepStrictEqual([old.undoable, old.can_undo], [false, false]);
  let r = await undo(old);
  assert.deepStrictEqual([r.done, r.errors.length], [0, 1]);
  same(a, origA);
  r = await undo(undoLine(b, "restore"));
  assert.deepStrictEqual([r.done, r.errors], [1, []]);
  same(b, convB);
  // another playlist's backups are there, and so is their Undo
  r = await undo(undoLine(c, "restore"));
  assert.deepStrictEqual([r.done, r.errors], [1, []]);
  same(c, convC);

  // a deleted file, and one a sync conflict put aside there
  const d = w.file(path.join("s1", "y.wav")), e = w.file(path.join("s2", "y.wav"));
  tone(d); const bytesE = tone(e, undefined, 330);
  await core.deleteFiles({ files: [d] });
  core.historyLog("f:" + w.file("z.wav"), "conflict_keep_copy", { file: "z.wav" }, { type: "sync", action: "keep_copy", at: w.replaced("y.wav") });
  await core.cleanBackups();
  await core.deleteFiles({ files: [e] });
  assert.strictEqual(undoLine(w.file("z.wav"), "conflict_keep_copy").undoable, false);
  r = await undo(undoLine(d, "delete"));
  assert.deepStrictEqual([r.done, r.errors.length, fs.existsSync(d)], [0, 1, false]);
  r = await undo(undoLine(e, "delete"));
  assert.deepStrictEqual([r.done, r.errors], [1, []]);
  same(e, bytesE);

  // a file that a download replaced: Undo can't bring it back any more, so it moves nothing
  const f = w.file(path.join("s1", "v.wav")), g = w.file(path.join("s2", "v.wav"));
  tone(f); const bytesG = tone(g, undefined, 330), download = path.join(w.inbox, "d.wav"), bytesD = tone(download, undefined, 660);
  core.STATE.assigned = { 1: f };
  const move = await moveIn({ file: "d.wav", id: 1 });
  assert.ok(!fs.existsSync(f) && fs.existsSync(w.replaced("v.wav")));
  await core.cleanBackups();
  await core.deleteFiles({ files: [g] });
  r = await undo(move.ref);
  assert.deepStrictEqual([r.done, r.error_items.map((e) => e.code), fs.existsSync(f), fs.existsSync(download)], [0, ["undo_no_old"], false, false]);
  same(move.path, bytesD);
  same(w.replaced("v.wav"), bytesG, "the other file's backup is still its own");
});

test("a clean up that may not look into the backups keeps their Undo", async () => {
  const w = await world("clean-locked");
  const a = w.file("a.wav"), b = w.file("b.flac");
  wav24(a); const origB = flac(b);
  w.pin(1, a); w.pin(2, b);
  await w.convert();
  const convA = fs.readFileSync(a);
  await core.restoreAll(filesOf(await core.backupsView()).filter((f) => f.name === "a.wav").map((f) => f.id));
  const records = w.records(), from = { ...core.STATE.libraries[0].aiff_from };
  const tags = [a, w.file("b.aif")].map((p) => core.historyLog("f:" + p, "tags", {}, { type: "original", file: p }));
  // the folder is there, but may not be read: the file system says so to every look inside
  const kept = path.join(w.data, "originals"), real = {}, denied = () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); };
  for (const fn of ["statSync", "lstatSync", "readdirSync", "unlinkSync", "rmSync"]) {
    real[fn] = fs[fn];
    fs[fn] = (p, ...rest) => String(p).startsWith(kept) ? denied() : real[fn](p, ...rest);
  }
  const existsSync = fs.existsSync;
  fs.existsSync = (p) => existsSync(p) && (!String(p).startsWith(kept) || path.dirname(String(p)) === kept);
  try { await assert.rejects(core.cleanBackups(), (e) => e.code === "EACCES"); }
  finally { Object.assign(fs, real); fs.existsSync = existsSync; }
  assert.deepStrictEqual([w.records(), core.STATE.libraries[0].aiff_from], [records, from]);
  for (const t of tags) {
    const list = core.STATE.history[t.key], line = list.find((e) => e.at === t.at);
    assert.ok(line.undo, "the Undo of a tag write");
    list.splice(list.indexOf(line), 1);
  }
  await w.undo(a);
  same(a, convA, "the Undo of the restore");
  await w.undo(w.file("b.aif"));
  same(b, origB, "the Undo of a conversion");
});

test("a clean up of the backups that fails half way takes the Undo from what it deleted, and only from that", async () => {
  const w = await world("clean-half");
  const a = w.file(path.join("s1", "x.wav")), b = w.file(path.join("s2", "x.wav")), c = w.file("c.wav");
  const origA = wav24(a);
  wav24(c, 330);
  w.pin(1, a); w.pin(3, c);
  await w.convert();
  const convC = fs.readFileSync(c);
  await core.restoreAll(filesOf(await core.backupsView()).map((x) => x.id));
  const rmSync = fs.rmSync;
  fs.rmSync = () => {   // one folder of them can't be removed
    for (const p of [w.backup(path.join("s1", "x.wav")), w.replaced("x.wav")]) fs.unlinkSync(p);
    throw Object.assign(new Error("not empty"), { code: "ENOTEMPTY" });
  };
  try { await assert.rejects(core.cleanBackups(), (e) => e.code === "ENOTEMPTY"); } finally { fs.rmSync = rmSync; }
  core.shutdown();
  core.init(w.data, false);   // it is remembered
  assert.deepStrictEqual(Object.values(w.records()).map((r) => r.from), [c]);

  wav24(b, 550);
  core.STATE.assigned = { 2: b };
  await w.convert("run-clean-half-b", b);
  const convB = fs.readFileSync(b);
  await core.restoreAll(filesOf(await core.backupsView()).filter((f) => f.name.includes("s2")).map((f) => f.id));
  same(w.replaced("x.wav"), convB, "the name is another file's now");
  const line = (p) => core.historyOf({ file: p }).entries.find((e) => e.kind === "restore");
  const undo = async (p) => (await core.historyUndo({ refs: [{ key: line(p).key, at: line(p).at }] })).undo_report;
  assert.deepStrictEqual([line(a).undoable, (await undo(a)).done], [false, 0]);
  same(a, origA);
  assert.deepStrictEqual((await undo(b)).errors, []);
  same(b, convB);
  assert.deepStrictEqual((await undo(c)).errors, []);
  same(c, convC, "a backup that is still there still undoes");
});

test("after Clean up backups an older Undo of a conversion or a tag write never takes a newer file's backup", async () => {
  let w = await world("clean-conv");
  const src = w.file("mix.flac"), aif = w.file("mix.aif");
  flac(src);
  w.pin(1, src);
  await w.convert();
  const old = core.historyOf({ file: aif }).entries.find((e) => e.kind === "convert");
  assert.ok(old.can_undo);
  core.historyLog("f:" + aif, "tags", {}, { type: "original", file: aif });
  await core.cleanBackups();
  // a new version of the track takes its place: the same name, and so the same name for its backup
  core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
  const orig = flac(path.join(w.inbox, "mix.flac"), 330);
  const one = await moveIn({ file: "mix.flac", id: 1 });
  assert.strictEqual(one.path, aif);
  same(w.backup("mix.flac"), orig);
  const newer = fs.readFileSync(aif), records = w.records();
  const lines = core.historyOf({ file: aif }).entries;
  assert.deepStrictEqual(lines.filter((e) => e.undoable), []);
  for (const e of lines) {
    const r = (await core.historyUndo({ refs: [{ key: e.key, at: e.at }] })).undo_report;
    assert.deepStrictEqual([r.done, r.errors.length], [0, 1], e.kind);
  }
  same(aif, newer);
  same(w.backup("mix.flac"), orig);
  assert.ok(!fs.existsSync(src));
  assert.deepStrictEqual(w.records(), records);

  // what another playlist keeps, or a clean up that failed half way left, still serves
  w = await world("clean-conv-kept");
  core.STATE.libraries.push(library("lib2", [11]));
  const file = (n) => w.file(n + ".wav"), names = ["theirs", "mirror", "left", "gone", "never"];
  names.forEach((n, i) => wav24(file(n), 300 + 50 * i));
  core.STATE.active = "lib2";
  w.pin(11, file("theirs"));
  await w.convert("lib2", file("theirs"));   // its conversion
  fs.mkdirSync(path.dirname(w.backup("mirror.wav", "lib2")), { recursive: true });
  fs.copyFileSync(file("mirror"), w.backup("mirror.wav", "lib2"));   // an original kept without a record
  core.STATE.active = "lib1";
  core.STATE.assigned = { 1: file("left"), 2: file("gone") };
  await w.convert("lib1", file("left")); await w.convert("lib1b", file("gone"));
  for (const n of names) core.historyLog("f:" + file(n), "tags", {}, { type: "original", file: file(n) });
  const undoable = () => names.map((n) => core.historyOf({ file: file(n) }).entries.filter((e) => e.undoable).map((e) => e.kind).sort());
  const rmSync = fs.rmSync;
  fs.rmSync = () => { fs.unlinkSync(w.backup("gone.wav")); throw Object.assign(new Error("not empty"), { code: "ENOTEMPTY" }); };
  try { await assert.rejects(core.cleanBackups(), (e) => e.code === "ENOTEMPTY"); } finally { fs.rmSync = rmSync; }
  assert.deepStrictEqual(undoable(), [["convert", "tags"], ["tags"], ["convert", "tags"], [], []]);
  await core.cleanBackups();
  assert.deepStrictEqual(undoable(), [["convert", "tags"], ["tags"], [], [], []]);
});

// ======================= the page =======================

const WEB = path.join(__dirname, "..", "web");
/** web/rbsave.js on its own, with just enough of the page around it */
function rbPage() {
  const ctx = vm.createContext({ DATA: { rb: {} }, t: (k) => k, th: (k) => k, esc: String, I18N: { num: String }, noteHtml: (html) => html,
    document: { querySelectorAll: () => [], dispatchEvent: () => {}, hasFocus: () => true },
    CustomEvent: class { constructor(type, o) { this.detail = o.detail; } }, setTimeout: () => 1, clearTimeout: () => {} });
  vm.runInContext(fs.readFileSync(path.join(WEB, "rbsave.js"), "utf8"), ctx);
  return ctx;
}
/** one dictionary file of the page */
function dict(lang, area) {
  let out = null;
  vm.runInNewContext(fs.readFileSync(path.join(WEB, "lang", lang, area + ".js"), "utf8"), { I18N: { add: (l, a, d) => { out = out || d; } } });
  return out;
}

// ======================= files in no playlist =======================

/** the genre tag of a file, "" without one */
const genreOf = (p) => {
  const out = execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-i", p, "-f", "ffmetadata", "-"]).toString();
  return (/^genre=(.*)$/im.exec(out) || [])[1] || "";
};

test("Convert also converts the files in no playlist, and keeps their originals apart from the playlists'", async () => {
  const w = await world("loose-conv");
  const a = w.file("a.wav"), l1 = w.file("Loose Artist - Loose Song.wav"), l2 = w.file("Other Artist - Flac Song.flac");
  const origA = wav24(a), orig1 = wav24(l1, 330), orig2 = flac(l2, 550);
  w.pin(1, a);
  const v0 = await core.buildView();
  assert.deepStrictEqual([v0.incompatible, v0.incompatible_loose], [1, 2]);
  assert.deepStrictEqual(v0.loose.map((r) => r.can_convert), [true, true]);
  const v = await w.convert("run-loose-conv");
  const rep = v.convert_report;
  assert.deepStrictEqual([rep.done, rep.loose, rep.backup_dir, rep.loose_backup_dir],
    [3, 2, path.join(w.data, "originals", "lib1"), path.join(w.data, "originals", "_loose")]);
  assert.deepStrictEqual([v.incompatible, v.incompatible_loose], [0, 0]);
  const lb = (n) => w.backup(n, "_loose");
  same(lb("Loose Artist - Loose Song.wav"), orig1);
  same(lb("Other Artist - Flac Song.flac"), orig2);
  same(w.backup("a.wav"), origA);
  assert.ok(!fs.existsSync(w.backup("Loose Artist - Loose Song.wav")) && !fs.existsSync(w.backup("Other Artist - Flac Song.flac")), "no loose original under the playlist");
  // the original is moved out of the collection first: the converted file is the only copy there
  assert.ok(fs.existsSync(w.file("Other Artist - Flac Song.aif")) && !fs.existsSync(l2));
  const names = (await core.buildView()).local_files.map((f) => f.name).map((n) => path.basename(n)).sort();
  assert.deepStrictEqual(names, ["Loose Artist - Loose Song.wav", "Other Artist - Flac Song.aif", "a.wav"]);
  // the records say whose they are
  assert.ok(Object.keys(w.records()).filter((id) => id.startsWith("_loose/")).length === 2);
  // the list of kept originals names them apart
  const bv = await core.backupsView();
  const lo = bv.libs.find((x) => x.loose);
  assert.ok(lo && lo.groups.length === 1 && lo.groups[0].run === "run-loose-conv" && lo.groups[0].files.length === 2);
  assert.ok(bv.libs.find((x) => x.id === "lib1" && !x.loose).groups[0].files.length === 1);
  // a playlist's Clean up leaves them
  const cl = await core.cleanBackups();
  assert.strictEqual(cl.clean_report.files, 1);
  same(lb("Loose Artist - Loose Song.wav"), orig1);
  assert.ok(!fs.existsSync(w.backup("a.wav")));
  // Undo from the file's history, for a copy and for one in place
  await w.undo(w.file("Other Artist - Flac Song.aif"));
  same(l2, orig2);
  assert.ok(!fs.existsSync(w.file("Other Artist - Flac Song.aif")));
  await w.undo(l1);
  same(l1, orig1);
});

test("Restore originals brings back files in no playlist, and their own Clean up deletes only those", async () => {
  const w = await world("loose-restore");
  const l1 = w.file("L One - Song One.wav"), l2 = w.file("L Two - Song Two.flac");
  const o1 = wav24(l1, 300), o2 = flac(l2, 400);
  const a = w.file("a.wav"); wav24(a); w.pin(1, a);
  await w.convert();
  const view = await core.backupsView();
  const lo = view.libs.find((x) => x.loose);
  const ids = lo.groups.flatMap((g) => g.files.filter((f) => f.state === "can").map((f) => f.id));
  assert.strictEqual(ids.length, 2);
  const r = await core.restoreAll(ids);
  assert.deepStrictEqual([r.restore_report.done, r.restore_report.errors], [2, []]);
  same(l1, o1); same(l2, o2);
  assert.ok(!fs.existsSync(w.file("L Two - Song Two.aif")));
  // the playlist's own file stays converted
  assert.notDeepStrictEqual(fs.readFileSync(a).length, 0);
  assert.ok((await core.buildView()).loose_backup_bytes > 0);
  const c = await core.cleanBackups({ loose: true });
  assert.ok(c.clean_report.files >= 2 && !fs.existsSync(path.join(w.data, "originals", "_loose")));
  assert.ok(fs.existsSync(w.backup("a.wav")), "the playlist's backup stays");
  assert.strictEqual((await core.backupsView()).libs.filter((x) => x.loose).length, 0);
});

test("Convert of one file ({only}) works on a file in no playlist, with an Undo, and a file that needs nothing makes none", async () => {
  const w = await world("loose-only");
  const l1 = w.file("L One - Song One.wav"), l2 = w.file("L Two - Song Two.wav"), ok = w.file("L Ok - Fine Song.wav");
  const o1 = wav24(l1, 300), o2 = wav24(l2, 400); tone(ok);
  const a = w.file("a.wav"); const oa = wav24(a); w.pin(1, a);
  core.claimTagRun("convert", "one");
  const v = await core.convertAll({ only: l1 });
  assert.deepStrictEqual([v.convert_report.done, v.convert_report.loose, v.convert_report.errors, v.convert_report.undo.length], [1, 1, [], 1]);
  same(w.backup("L One - Song One.wav", "_loose"), o1);
  same(a, oa, "the playlist's file is not touched by a one-file run");
  same(l2, o2);
  assert.notStrictEqual(fs.readFileSync(l1).length, o1.length);
  // the Undo the report names
  const u = await core.historyUndo({ refs: v.convert_report.undo });
  assert.deepStrictEqual(u.undo_report.errors, []);
  same(l1, o1);
  // a file that plays as it is: no change, no history line
  core.claimTagRun("convert", "two");
  const n = await core.convertAll({ only: ok });
  assert.deepStrictEqual([n.convert_report.done, n.convert_report.undo.length], [0, 0]);
  assert.strictEqual(core.historyOf({ file: ok }).entries.length, 0);
  // a file of the playlist, from its row
  core.claimTagRun("convert", "three");
  const m = await core.convertAll({ only: a });
  assert.deepStrictEqual([m.convert_report.done, m.convert_report.loose || 0], [1, 0]);
  same(w.backup("a.wav"), oa);
  // unknown file
  core.claimTagRun("convert", "four");
  await assert.rejects(core.convertAll({ only: w.file("nothing.wav") }), (e) => e.code === "convert_file_unknown");
});

test("Convert files takes the files in no playlist only where the playlist's files are; one file of any folder by {only}", async () => {
  const w = await world("loose-near");
  const a = w.file("a.wav"), near = w.file("Near Artist - Near Song.wav"), far = path.join(w.music, "Elsewhere", "Far Artist - Far Song.wav");
  const oa = wav24(a), on = wav24(near, 330), of = wav24(far, 550);
  w.pin(1, a);
  const v0 = await core.buildView();
  assert.deepStrictEqual([v0.incompatible, v0.incompatible_loose], [1, 1]);
  assert.deepStrictEqual(v0.loose.map((r) => [path.basename(r.file), !!r.near, r.can_convert]).sort(), [["Far Artist - Far Song.wav", false, true], ["Near Artist - Near Song.wav", true, true]]);
  const v = await w.convert("run-loose-near");
  assert.deepStrictEqual([v.convert_report.done, v.convert_report.loose], [2, 1]);
  same(w.backup("Near Artist - Near Song.wav", "_loose"), on);
  same(w.backup("a.wav"), oa);
  same(far, of, "the file in another folder is not touched by the run");
  assert.deepStrictEqual([v.incompatible, v.incompatible_loose], [0, 0]);
  // its own Convert still reaches it
  const o = await w.convert("run-loose-far", far);
  assert.deepStrictEqual([o.convert_report.done, o.convert_report.loose], [1, 1]);
  assert.notStrictEqual(fs.readFileSync(far).length, of.length);
});

test("Write tags in every file takes the files in no playlist too, with the playlist's genre only in its folders", async () => {
  const w = await world("loose-tags");
  const a = w.file("a.wav"); tone(a); w.pin(1, a);
  const near = w.file("Near Artist - Near Song.wav"), far = path.join(w.music, "other", "Far Artist - Far Song.wav"), noName = w.file("Plain.wav");
  tone(near, ["-c:a", "pcm_s16le"], 300); tone(far, ["-c:a", "pcm_s16le"], 310); tone(noName, ["-c:a", "pcm_s16le"], 320);
  const v0 = await core.buildView();
  const rows = Object.fromEntries(v0.loose.map((r) => [path.basename(r.file), r]));
  assert.strictEqual(rows["Near Artist - Near Song.wav"].genre, "List lib1");
  assert.strictEqual(rows["Far Artist - Far Song.wav"].genre, undefined);
  assert.strictEqual(rows["Plain.wav"].no_name, true);
  // the usual run: untagged files, the genre in the one that lies with the playlist's files
  const t1 = await core.tagAll({ loose: true });
  assert.deepStrictEqual([t1.tag_report.done, t1.tag_report.errors], [3, []]);   // a.wav, near, far (Plain has no name)
  assert.strictEqual(genreOf(near), "List lib1");
  assert.strictEqual(genreOf(far), "");
  assert.strictEqual(genreOf(noName), "");
  // the every-file run: the loose files are in it, tagged or not (and the one with no name is not)
  core.claimTagRun("tags", "all");
  const t2 = await core.tagAll({ all: true, loose: true });
  assert.deepStrictEqual([t2.tag_report.errors, t2.tag_report.total, t2.tag_report.done], [[], 3, 3]);
  assert.strictEqual(genreOf(near), "List lib1");
  // without `loose` the every-file run is the playlist's alone, as before
  core.claimTagRun("tags", "all2");
  const t3 = await core.tagAll({ all: true });
  assert.strictEqual(t3.tag_report.total, 1);
});

test("Later holds only until the count of waiting changes moves, also through zero", async () => {
  const page = rbPage();
  const waiting = (n) => page.rbStatus({ on: true, running: true, waiting: n, held: !!n, adds: 0, analysis: "ask", last: null });
  waiting(1);
  assert.ok(page.rbNotice());
  page.rbLater();
  waiting(1);
  assert.strictEqual(page.rbNotice(), null);
  waiting(0);
  waiting(1);
  assert.ok(page.rbNotice(), "the next change is announced again");
});

test("the heading of Restore originals gives the size of the originals it counts", async () => {
  const ctx = vm.createContext({ t: (k, v) => k + " " + JSON.stringify(v || {}), tn: (k) => k, esc: String, icon: () => "", fmtDate: () => "", fmtTime: () => "",
    I18N: { num: String, bytes: (n) => n + " B" }, document: { activeElement: null } });
  vm.runInContext(fs.readFileSync(path.join(WEB, "pages", "backups.js"), "utf8"), ctx);
  const parts = { "#bk-body": { innerHTML: "", querySelectorAll: () => [], contains: () => false }, "#bk-sub": { textContent: "" } };
  ctx.dlg = { querySelector: (sel) => parts[sel] };
  const file = (bytes) => ({ id: "f" + bytes, name: "f", from_ext: "wav", to_ext: "wav", bytes, state: "can" });
  ctx.view = { bytes: 10000, libs: [
    { id: "lib1", name: "One", groups: [{ run: "r", at: 1, kind: "rules", files: [file(100), file(20)] }, { run: "earlier", at: 0, kind: "earlier", files: [file(3)] }], other: { files: 2, bytes: 9000 } },
    { id: "lib2", name: "Two", groups: [{ run: "s", at: 1, kind: "rules", files: [file(4)] }], other: { files: 0, bytes: 0 } } ] };
  vm.runInContext("BK = { dlg, run: '', view, error: null, busy: false, groups: [], files: [], open: null, focus: '', group: '' }; bkPaint();", ctx);
  assert.strictEqual(parts["#bk-sub"].textContent, 'backups.sub {"n":"4","size":"127 B"}');
  assert.ok(parts["#bk-body"].innerHTML.includes('"size":"9000 B"'), "the other files have their own line");
});

test("the guide says a player conversion always keeps the original, and names the rules' setting as Settings does", async () => {
  for (const [lang, gone] of [["en", /trash|delet/i], ["pl", /kosz[au]|usuni/i]]) {
    const guide = dict(lang, "guide"), convert = guide.prepare.s1.i6.text;
    assert.ok(!gone.test(convert), lang + ": " + convert);
    assert.ok(convert.includes(lang === "en" ? "always kept" : "zawsze zostaje"), lang + ": " + convert);
    assert.ok(guide.settings.s1.i9.text.includes(dict(lang, "settings").conv.originals), lang + ": the setting's name");
  }
});

// ======================= rekordbox follows the files =======================

let Driver = null;
try { Driver = require("better-sqlite3-multiple-ciphers"); new Driver(":memory:").close(); }
catch (e) { Driver = null; console.log("skip rekordbox tests: the database driver does not load here (" + e.message.split("\n")[0] + ")"); }
const rbTest = (name, fn) => { if (Driver) test(name, fn); };

const COLS = ["ID", "UUID", "ContentLink", "DateCreated", "DeviceID", "FileNameL", "FileSize", "FileType", "FolderPath",
  "HotCueAutoLoad", "MasterDBID", "MasterSongID", "StockDate", "rb_file_id", "rb_local_usn", "created_at", "updated_at",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced", "SampleRate", "BitDepth", "BPM", "KeyID", "Title"];
const dbFile = process.env.DJHQ_RB_DB;
/** open the made-up master.db the way DJ HQ opens the real one */
function withDb(fn) {
  const db = new Driver(dbFile);
  try { rb.applyKey(db); return fn(db); } finally { db.close(); }
}
/** a new made-up database that already holds the given files */
function masterDb(files = []) {
  fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  withDb((db) => {
    db.exec(`CREATE TABLE djmdContent (${COLS.map((c) => `"${c}"`).join(", ")});
      CREATE TABLE djmdDevice (ID, MasterDBID);
      CREATE TABLE djmdMenuItems (Name, rb_local_usn);
      CREATE TABLE agentRegistry (registry_id, int_1);
      CREATE TABLE djmdKey (ID, ScaleName);
      INSERT INTO djmdDevice VALUES ('1', '2');
      INSERT INTO djmdMenuItems VALUES ('TRACK', 5);
      INSERT INTO agentRegistry VALUES ('localUpdateCount', 100);`);
    files.forEach((p, i) => {
      const ext = path.extname(p).toLowerCase();
      db.prepare("INSERT INTO djmdContent (ID, UUID, FolderPath, FileNameL, FileSize, FileType, SampleRate, BitDepth, rb_local_usn, rb_local_deleted, Title) VALUES (?, ?, ?, ?, ?, ?, 44100, ?, 7, 0, ?)")
        .run(String(1000 + i), "uuid-" + i, p, path.basename(p), fs.existsSync(p) ? fs.statSync(p).size : 1,
          { ".wav": 11, ".flac": 5, ".mp3": 1, ".aif": 12 }[ext], 24, "title " + i);
    });
  });
}
const rows = () => withDb((db) => db.prepare("SELECT * FROM djmdContent ORDER BY ID").all());
const row = (id) => rows().find((r) => r.ID === String(id));
const shows = (id) => { const r = row(id); return [r.FolderPath, r.FileNameL, r.FileType, r.FileSize, r.BitDepth]; };
const fileShows = (p, type, bits) => [p, path.basename(p), type, fs.statSync(p).size, bits];

const closed = () => { process.env.DJHQ_TEST_RB_RUNNING = "no"; };
const opened = () => { process.env.DJHQ_TEST_RB_RUNNING = "yes"; };
const queue = () => {
  const r = core.STATE.settings?.rekordbox || {};
  return { pending: r.pending || [], renames: r.renames || [], changed: r.changed || [] };
};
const EMPTY = { pending: [], renames: [], changed: [] };
/** a world with the rekordbox link on, rekordbox open, and the module wired into core */
async function rbWorld(name) {
  opened();
  const w = await world(name);
  rb.init();
  await rb.op({ op: "set", on: true });
  return w;
}
/** rekordbox is closed for one write of what waits, then open again */
async function write() {
  closed();
  try { return await rb.op({ op: "flush" }); } finally { opened(); }
}

rbTest("the previews say how many files with a new name rekordbox has, or that it can't be read", async () => {
  const w = await rbWorld("rb-lost");
  await rb.op({ op: "set", on: false });
  const a = w.file("a.wav"), b = w.file("b.flac"), c = w.file("c.flac");
  wav24(a); flac(b, 500); flac(c, 600);
  w.pin(1, a); w.pin(2, b); w.pin(3, c);
  masterDb([a, b]);
  const bytes = fs.readFileSync(dbFile);
  assert.strictEqual((await core.convertAll({ preview: true })).rb_lost, 1, "a is changed in place, c rekordbox lacks");
  core.STATE.settings.aiff_auto = true;
  assert.strictEqual((await core.aiffAll({ preview: true })).rb_lost, 1, "of the WAV, which the rules rename");
  same(dbFile, bytes, "the preview only reads");
  core.STATE.settings.aiff_auto = false;
  fs.writeFileSync(dbFile, "not a database");
  assert.strictEqual((await core.convertAll({ preview: true })).rb_lost, null);
  fs.rmSync(dbFile);
  assert.strictEqual((await core.convertAll({ preview: true })).rb_lost, 0);
});

rbTest("Prepare's new files: which of them rekordbox lacks, and putting exactly those in the queue, never its database", async () => {
  const w = await rbWorld("rb-new-files");
  const known = w.file("known.wav"), a = w.file("new-a.wav"), b = w.file("new-b.wav"), outside = path.join(w.inbox, "outside.wav");
  for (const p of [known, a, b, outside]) tone(p);
  masterDb([known]);
  const bytes = fs.readFileSync(dbFile);
  const ask = [known, a, b, a, outside, w.file("gone.wav")];
  const lists = (r) => assert.deepStrictEqual(r, { paths: [a, b], unreadable: false });

  // writing off: the question is answered, nothing may be queued
  await rb.op({ op: "set", on: false });
  lists(await rb.op({ op: "new_files", paths: ask }));
  await assert.rejects(rb.op({ op: "queue_new", paths: ask }), code("rb_off"));
  assert.deepStrictEqual(queue(), EMPTY);
  same(dbFile, bytes, "writing off");

  // writing on: exactly those files wait, once
  await rb.op({ op: "set", on: true });
  lists(await rb.op({ op: "new_files", paths: ask }));
  assert.strictEqual((await rb.op({ op: "queue_new", paths: ask })).adds, 2);
  assert.strictEqual((await rb.op({ op: "queue_new", paths: [a, outside, known] })).adds, 2);
  assert.deepStrictEqual(queue().pending, [a, b]);
  same(dbFile, bytes, "writing on: only Save writes");

  // "Don't add them": the user asked for these
  await rb.op({ op: "analysis", value: "skip" });
  assert.deepStrictEqual(queue(), EMPTY);
  assert.strictEqual((await rb.op({ op: "queue_new", paths: [a] })).adds, 1);
  assert.deepStrictEqual(queue().pending, [a]);
  same(dbFile, bytes, "with Don't add them");

  // a database that can't be read: nothing can be told, nothing is queued
  await rb.op({ op: "analysis", value: "ask" });
  core.STATE.settings.rekordbox.pending = [];
  fs.writeFileSync(dbFile, "not a database");
  const junk = fs.readFileSync(dbFile);
  assert.deepStrictEqual(await rb.op({ op: "new_files", paths: ask }), { paths: [], unreadable: true });
  await rb.op({ op: "queue_new", paths: ask });
  assert.deepStrictEqual(queue(), EMPTY);
  same(dbFile, junk, "unreadable");
  opened();
});

rbTest("a converted, renamed and restored file stays the same rekordbox track", async () => {
  const w = await rbWorld("rb-follow");
  const a = w.file("a.wav"), b = w.file("b.flac"), c = w.file("c.wav");
  const origA = wav24(a), origB = flac(b);
  tone(c, ["-c:a", "pcm_s16le"], 330);   // in no playlist, and the player reads it: Convert leaves it
  w.pin(1, a); w.pin(2, b);
  masterDb([a, b, c]);
  const untouched = row(1002);
  await w.convert();
  assert.deepStrictEqual(queue(), { pending: [], renames: [{ from: b, to: w.file("b.aif") }], changed: [a] });
  assert.strictEqual(core.STATE.settings.rekordbox.on, true);
  assert.deepStrictEqual((await core.buildView()).rb.waiting, 2);
  assert.deepStrictEqual(rows().map((r) => r.FolderPath), [a, b, c], "nothing is written while rekordbox is open");

  await write();
  assert.deepStrictEqual(queue(), EMPTY);
  assert.deepStrictEqual(shows(1000), fileShows(a, 11, 16));
  assert.deepStrictEqual(shows(1001), fileShows(w.file("b.aif"), 12, 16));
  assert.deepStrictEqual([row(1001).UUID, row(1001).Title, row(1001).SampleRate], ["uuid-1", "title 1", 44100]);
  assert.ok(row(1001).rb_local_usn > 100);

  const v = await core.renameFiles({});
  assert.deepStrictEqual(v.rename_report.errors, []);
  const to = v.rename_report.undo.map((u) => u.key.slice(2)).sort((x, y) => path.extname(x).localeCompare(path.extname(y)));
  const [aif2, a2] = to;
  await write();
  assert.deepStrictEqual(shows(1000), fileShows(a2, 11, 16));
  assert.deepStrictEqual(shows(1001), fileShows(aif2, 12, 16));

  const files = filesOf(await core.backupsView());
  const r = await core.restoreAll(files.map((f) => f.id));
  assert.deepStrictEqual(r.restore_report.errors, []);
  await write();
  assert.deepStrictEqual(queue(), EMPTY);
  same(a2, origA);
  same(b, origB, "the FLAC is back under the name it was kept with");
  assert.ok(!fs.existsSync(aif2));
  assert.deepStrictEqual(shows(1000), fileShows(a2, 11, 24));
  assert.deepStrictEqual(shows(1001), fileShows(b, 5, 16));
  assert.deepStrictEqual(rows().map((x) => x.ID), ["1000", "1001", "1002"]);
  assert.deepStrictEqual(row(1002), untouched, "a row of another file is identical in every column");
});

rbTest("a conversion undone while it waits leaves nothing to write for another file", async () => {
  const w = await rbWorld("rb-undone");
  const b = w.file("b.flac");
  flac(b);
  w.pin(2, b);
  masterDb([b]);
  const before = rows();
  await w.convert();
  await w.undo(w.file("b.aif"));
  assert.deepStrictEqual(queue(), EMPTY);
  assert.deepStrictEqual(rows(), before);
});

rbTest("a move into the collection: known by its downloads path, unknown, and its Undo", async () => {
  const w = await rbWorld("rb-move");
  const known = path.join(w.inbox, "k.wav"), unknown = path.join(w.inbox, "u.wav");
  tone(known); tone(unknown, undefined, 330);
  masterDb([known]);
  const one = await moveIn({ file: "k.wav", id: 1 }), two = await moveIn({ file: "u.wav", id: 2 });
  assert.deepStrictEqual(queue(), { pending: [one.path, two.path], renames: [{ from: known, to: one.path }, { from: unknown, to: two.path }], changed: [] });
  await write();
  assert.deepStrictEqual(queue(), EMPTY);
  assert.strictEqual(row(1000).FolderPath, one.path, "the track rekordbox had follows the file");
  assert.deepStrictEqual(rows().map((r) => r.FolderPath).sort(), [one.path, two.path]);

  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  assert.deepStrictEqual(queue(), { pending: [], renames: [{ from: one.path, to: known, maybe: true }], changed: [] });
  await write();
  assert.strictEqual(row(1000).FolderPath, known);
});

rbTest("a move undone while it waits leaves nothing queued", async () => {
  const w = await rbWorld("rb-move-undo");
  tone(path.join(w.inbox, "m.wav"));
  masterDb();
  const one = await moveIn({ file: "m.wav", id: 1 });
  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  assert.deepStrictEqual(queue(), EMPTY);
  await write();
  assert.deepStrictEqual(rows(), []);
});

rbTest("a download converted on its way in never takes the row of an earlier file of that name", async () => {
  for (const [ext, make, settings] of [["wav", tone, { aiff_auto: true }], ["flac", flac, { convert_rules: { v: 2, flac: "aiff" } }]]) {
    const w = await rbWorld("rb-earlier-" + ext);
    Object.assign(core.STATE.settings, settings);
    // `earlier`: a file that was deleted, which rekordbox still lists
    const earlier = w.file("m." + ext), download = path.join(w.inbox, "m." + ext);
    make(download);
    masterDb([earlier, download]);
    const one = await moveIn({ file: "m." + ext, id: 1 });
    assert.strictEqual(one.path, w.file("m.aif"));
    await write();
    assert.deepStrictEqual([row(1000).FolderPath, row(1001).FolderPath], [earlier, one.path]);
  }
});

rbTest("undoing a move that replaced a file leaves rekordbox's row with the file that is back", async () => {
  for (const written of [true, false]) {
    const w = await rbWorld("rb-replaced-" + written);
    core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
    const a = w.file("m.aif"), orig = tone(a, ["-c:a", "pcm_s16be"]);
    w.pin(1, a);
    masterDb([a]);
    flac(path.join(w.inbox, "m.flac"), 330);
    const one = await moveIn({ file: "m.flac", id: 1 });
    assert.strictEqual(one.path, a);
    if (written) await write();
    else withDb((db) => db.prepare("UPDATE djmdContent SET FileSize = 1").run());   // the row takes the restored file's size too
    const v = await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
    assert.deepStrictEqual(v.undo_report.errors, []);
    same(a, orig);
    if (written) assert.deepStrictEqual(queue(), EMPTY);
    await write();
    assert.deepStrictEqual([rows().length, shows(1000).slice(0, 4), queue()], [1, fileShows(a, 12).slice(0, 4), EMPTY], "written: " + written);
  }

  // rekordbox has the replaced file under a name it had before, and that rename still waits
  const w = await rbWorld("rb-replaced-renamed");
  core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
  const a = w.file("old.aif"), named = w.file("U - T1.aif");
  tone(a, ["-c:a", "pcm_s16be"]);
  w.pin(1, a);
  masterDb([a]);
  await core.renameFiles({});
  flac(path.join(w.inbox, "U - T1.flac"), 330);
  const one = await moveIn({ file: "U - T1.flac", id: 1 });
  assert.strictEqual(one.path, named);
  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  await write();
  assert.deepStrictEqual([rows().map((r) => r.FolderPath), queue()], [[named], EMPTY]);
});

rbTest("undoing a move that replaced a file takes the moved file's own rekordbox row back with it", async () => {
  for (const written of [true, false]) {
    for (const both of [false, true]) {   // rekordbox knows the download alone, or the replaced file too
      const why = JSON.stringify({ written, both });
      const w = await rbWorld("rb-own-row");
      core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
      const a = w.file("m.aif"), src = path.join(w.inbox, "m.flac"), back = src;   // back as it came
      const orig = tone(a, ["-c:a", "pcm_s16be"]);
      w.pin(1, a);
      flac(src, 330);
      masterDb(both ? [src, a] : [src]);
      const one = await moveIn({ file: "m.flac", id: 1 });
      if (written) {
        await write();
        assert.deepStrictEqual(rows().map((r) => r.FolderPath), both ? [src, a] : [a], why);
        restart(w);   // whose row it is is remembered
      }
      const v = await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
      assert.deepStrictEqual(v.undo_report.errors, [], why);
      same(a, orig);
      await write();
      assert.deepStrictEqual([rows().map((r) => r.FolderPath), shows(1000).slice(0, 4), queue()],
        [both ? [back, a] : [back], fileShows(back, 5).slice(0, 4), EMPTY], why);
    }
  }
});

rbTest("a row that a save brings to a moved-in file is that file's, also when it couldn't be told at the move", async () => {
  const replace = async (name, setup) => {
    const w = await rbWorld(name);
    core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
    const a = w.file("m.aif"), src = path.join(w.inbox, "m.flac");
    const orig = tone(a, ["-c:a", "pcm_s16be"]);
    w.pin(1, a);
    flac(src, 330);
    masterDb();
    await setup(w, src, a);
    return { w, a, src, orig, back: src, one: await moveIn({ file: "m.flac", id: 1 }) };
  };
  const imported = (p) => withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', ?, ?, 0)").run(p, path.basename(p)));
  const undone = async (x) => {
    restart(x.w);
    const v = await core.historyUndo({ refs: [{ key: x.one.ref.key, at: x.one.ref.at }] });
    assert.deepStrictEqual(v.undo_report.errors, []);
    same(x.a, x.orig);
    await write();
    return rows().map((r) => r.FolderPath);
  };
  // the download was imported after DJ HQ's copy of the database was made
  let x = await replace("rb-own-stale", async (w, src) => { await rb.op({ op: "sync_set", min: 30 }); imported(src); });
  await write();
  assert.deepStrictEqual(rows().map((r) => r.FolderPath), [x.a]);
  assert.deepStrictEqual([await undone(x), queue()], [[x.back], EMPTY]);
  await rb.op({ op: "sync_set", min: 0 });
  // so was the file it replaced: that row stays
  x = await replace("rb-own-stale-old", async (w, src, a) => { await rb.op({ op: "sync_set", min: 30 }); imported(a); });
  await write();
  assert.deepStrictEqual([await undone(x), queue()], [[x.a], EMPTY]);
  await rb.op({ op: "sync_set", min: 0 });
  // moved with the link off, added on Track analysis
  x = await replace("rb-own-off", () => rb.op({ op: "set", on: false }));
  await rb.op({ op: "set", on: true });
  closed();
  assert.deepStrictEqual(await rb.op({ op: "add", path: x.a }), { added: true });
  opened();
  assert.deepStrictEqual([await undone(x), queue()], [[x.back], EMPTY]);
});

rbTest("renaming a moved-in file never takes the rekordbox row of the file it replaced", async () => {
  const imported = (p) => withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('0999', ?, ?, 0)").run(p, path.basename(p)));
  const paths = () => rows().map((r) => r.FolderPath);
  const replaced = async (name, file) => {
    const w = await rbWorld(name);
    core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
    tone(w.file(file), ["-c:a", "pcm_s16be"]);
    w.pin(1, w.file(file));
    return w;
  };
  const save = async () => { closed(); try { return await rb.op({ op: "flush" }); } finally { opened(); } };

  // rekordbox got the row after DJ HQ's copy of its database was made
  let w = await replaced("rb-via-stale", "m.aif");
  const a = w.file("m.aif");
  masterDb();
  await rb.op({ op: "sync_set", min: 30 });
  imported(a);
  flac(path.join(w.inbox, "m.flac"), 330);
  await moveIn({ file: "m.flac", id: 1 });
  await core.renameFiles({});
  await save();
  assert.deepStrictEqual([paths()[0], paths().length, paths()[1], queue()], [a, 2, w.file("U - T1.aif"), EMPTY]);
  await rb.op({ op: "sync_set", min: 0 });

  // the row of the replaced file is under an earlier name, and its rename to this one waits
  w = await replaced("rb-via-waits", "old.aif");
  masterDb();
  imported(w.file("old.aif"));
  await core.renameFiles({});
  const named = w.file("U - T1.aif"), next = w.file("next.aif");
  flac(path.join(w.inbox, "U - T1.flac"), 330);
  await moveIn({ file: "U - T1.flac", id: 1 });
  rb.queueRename(named, next);
  fs.copyFileSync(named, next);
  await save();
  assert.deepStrictEqual([paths()[0], paths().length, paths()[1], queue()], [named, 2, next, EMPTY]);

  // a file out of a zip has no path in the downloads folder that rekordbox may know it by
  w = await replaced("rb-via-zip", "z.aif");
  masterDb();
  imported(w.file("z.aif"));
  rb.queueAdd(w.file("z.aif"), undefined, true);
  rb.queueRename(w.file("z.aif"), w.file("z2.aif"));
  fs.copyFileSync(w.file("z.aif"), w.file("z2.aif"));
  await save();
  assert.deepStrictEqual([paths()[0], paths().length, paths()[1], queue()], [w.file("z.aif"), 2, w.file("z2.aif"), EMPTY]);
});

rbTest("an in-place conversion undone while it waits leaves nothing to save", async () => {
  const w = await rbWorld("rb-inplace-undo");
  const a = w.file("a.wav"), c = w.file("c.wav");
  wav24(a); wav24(c, 330);
  w.pin(1, a); w.pin(3, c);
  masterDb([a, c]);
  const before = rows();
  await w.convert();
  await rb.sweep();   // held
  await w.undo(a);   // from the file's history
  assert.deepStrictEqual(queue().changed, [c]);
  await core.restoreAll(filesOf(await core.backupsView()).map((f) => f.id));   // from the panel
  assert.deepStrictEqual(queue(), EMPTY);
  assert.deepStrictEqual((await core.buildView()).rb, { on: true, waiting: 0, held: false, ask: false, error: null });
  assert.deepStrictEqual(rows(), before);
  // saved first and undone afterwards: that is a change again
  await w.convert("again");
  await write();
  await w.undo(a);
  assert.deepStrictEqual(queue().changed, [a]);
});

// ======================= what waits, and who says it may be written =======================

const unknown = () => { process.env.DJHQ_TEST_RB_RUNNING = "unknown"; };
/** DJ HQ closed and started again on the same data: the state read from disk, the module anew */
function restart(w) {
  core.shutdown();
  core.init(w.data, false);
  delete require.cache[require.resolve("../dist/rekordbox")];
  rb = require("../dist/rekordbox");
  rb.init();
}
const backedUp = (w) => fs.existsSync(path.join(w.data, "rekordbox-backups"));
const view = async () => (await core.buildView()).rb;
const plan = async () => (await rb.op({ op: "plan" })).plan;
const said = (p) => p.items.map((i) => [i.kind, i.name, i.what]);
const code = (c) => (e) => e.code === c;

rbTest("what waited because rekordbox was open is held, also after a restart, until the user saves it", async () => {
  const w = await rbWorld("rb-held");
  const a = w.file("a.wav");
  wav24(a);
  w.pin(1, a);
  masterDb([a]);
  await core.renameFiles({});
  assert.strictEqual(await rb.sweep(), null);
  assert.deepStrictEqual(await view(), { on: true, waiting: 1, held: true, ask: false, error: null });

  restart(w);
  closed();
  assert.strictEqual(await rb.sweep(), null, "rekordbox is closed now, but only the user writes what was held");
  assert.strictEqual(row(1000).FolderPath, a);
  assert.deepStrictEqual([(await view()).held, backedUp(w)], [true, false]);
  const p = await plan();
  assert.deepStrictEqual([said(p), p.more, p.error], [[["path", "U - T1.wav", "write"]], 0, null]);
  const s = await rb.op({ op: "flush", stamp: p.stamp });
  assert.deepStrictEqual([s.waiting, s.held, s.result.errors], [0, false, []]);
  assert.strictEqual(row(1000).FolderPath, w.file("U - T1.wav"));
  assert.ok(backedUp(w));
  opened();
});

rbTest("with rekordbox closed from the start a change is written by itself; unknown writes nothing", async () => {
  const w = await rbWorld("rb-closed");
  const a = w.file("a.wav");
  wav24(a);
  w.pin(1, a);
  masterDb([a]);
  unknown();
  await core.renameFiles({});
  const to = w.file("U - T1.wav");
  assert.strictEqual(await rb.sweep(), null);
  assert.deepStrictEqual([(await view()).held, row(1000).FolderPath], [false, a]);
  await assert.rejects(rb.op({ op: "flush" }), code("rb_check_failed"));
  opened();
  await assert.rejects(rb.op({ op: "flush" }), code("rb_running"));
  assert.strictEqual(row(1000).FolderPath, a);
  closed();
  await rb.sweep();
  assert.strictEqual(row(1000).FolderPath, to);
  assert.deepStrictEqual(await view(), { on: true, waiting: 0, held: false, ask: false, error: null });
  opened();
});

rbTest("a list that changed meanwhile is neither written nor dropped; the right one can be dropped", async () => {
  const w = await rbWorld("rb-stamp");
  const a = w.file("a.wav"), b = w.file("b.wav");
  wav24(a); wav24(b, 330);
  w.pin(1, a);
  masterDb([a, b]);
  const before = rows();
  await core.renameFiles({});
  const old = (await plan()).stamp;
  w.pin(2, b);
  await core.renameFiles({});
  closed();
  await assert.rejects(rb.op({ op: "flush", stamp: old }), code("rb_plan_changed"));
  await assert.rejects(rb.op({ op: "discard", stamp: old }), code("rb_plan_changed"));
  await assert.rejects(rb.op({ op: "discard" }), code("rb_plan_changed"));
  opened();
  assert.deepStrictEqual(rows(), before);
  assert.strictEqual(queue().renames.length, 2);
  await rb.sweep();   // held again
  const s = await rb.op({ op: "discard", stamp: (await plan()).stamp });
  assert.deepStrictEqual([s.waiting, s.held, queue()], [0, false, EMPTY]);
  assert.deepStrictEqual(rows(), before);
});

rbTest("new tracks go in by themselves only once the user chose to add them", async () => {
  const w = await rbWorld("rb-ask");
  const known = path.join(w.inbox, "k.wav");
  masterDb();
  const move = async (name, id, freq) => { tone(path.join(w.inbox, name), undefined, freq); return moveIn({ file: name, id }); };
  restart(w);
  closed();
  const one = await move("one.wav", 1, 440);
  await rb.sweep();   // the rename of a download rekordbox doesn't know goes, the new track waits
  assert.deepStrictEqual([queue(), rows(), await view()],
    [{ pending: [one.path], renames: [], changed: [] }, [], { on: true, waiting: 1, held: false, ask: true, error: null }]);
  await rb.sweep();
  assert.strictEqual(rows().length, 0);

  // Add, remembered
  let s = await rb.op({ op: "flush", stamp: (await plan()).stamp, adds: true, remember: true });
  assert.deepStrictEqual([s.analysis, s.adds, rows().map((r) => r.FolderPath)], ["add", 0, [one.path]]);
  const two = await move("two.wav", 2, 330);
  assert.strictEqual((await view()).ask, false);
  await rb.sweep();
  assert.deepStrictEqual(rows().map((r) => r.FolderPath).sort(), [one.path, two.path]);

  // Don't add, remembered: nothing is queued as a new track
  s = await rb.op({ op: "analysis", value: "skip" });
  assert.strictEqual(s.analysis, "skip");
  await move("three.wav", 3, 550);
  assert.deepStrictEqual(queue().pending, []);

  // Don't add, this time only
  await rb.op({ op: "analysis", value: "ask" });
  opened();
  await move("four.wav", 4, 660);
  closed();
  s = await rb.op({ op: "flush", stamp: (await plan()).stamp, adds: false });
  assert.deepStrictEqual([s.analysis, s.waiting, rows().length], ["ask", 0, 2]);
  await assert.rejects(rb.op({ op: "analysis", value: "maybe" }), code("bad_request"));
  opened();
});

rbTest("with Don't add them, moving in a file rekordbox doesn't know leaves nothing to save", async () => {
  const w = await rbWorld("rb-skip");
  const put = (name, freq) => { const p = path.join(w.inbox, name); tone(p, undefined, freq); return p; };
  const known = put("k.wav", 330), chained = put("c.wav", 550), before = w.file("before.wav");
  masterDb([known, before]);
  await rb.op({ op: "analysis", value: "skip" });
  put("u.wav", 440);
  const one = await moveIn({ file: "u.wav", id: 1 });
  await rb.sweep();   // rekordbox is open
  assert.deepStrictEqual([queue(), await view()], [EMPTY, { on: true, waiting: 0, held: false, ask: false, error: null }]);
  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  assert.deepStrictEqual(queue(), EMPTY, "nor does its Undo");

  // what rekordbox may know still follows: a row of its own, one a waiting rename brings, one that can't be told
  const two = await moveIn({ file: "k.wav", id: 2 });
  assert.deepStrictEqual(queue().renames, [{ from: known, to: two.path, maybe: true }]);
  rb.queueRename(before, chained);
  const three = await moveIn({ file: "c.wav", id: 3 });
  assert.deepStrictEqual(queue().renames.map((x) => [x.from, x.to]), [[known, two.path], [before, three.path]]);
  await write();
  assert.deepStrictEqual([rows().map((r) => r.FolderPath), queue()], [[two.path, three.path], EMPTY]);
  fs.writeFileSync(dbFile, "not a database");
  const src = put("n.wav", 660), four = await moveIn({ file: "n.wav", id: 4 });
  assert.deepStrictEqual(queue().renames.map((x) => [x.from, x.to]), [[src, four.path]]);
});

rbTest("choosing Don't add them takes the waiting new tracks out of the queue, and only them", async () => {
  const w = await rbWorld("rb-skip-waiting");
  const put = (name, freq) => { const p = path.join(w.inbox, name); tone(p, undefined, freq); return p; };
  const known = put("k.wav", 330), a = w.file("a.wav");
  wav24(a);
  masterDb([known, a]);
  put("u.wav", 440);
  await moveIn({ file: "u.wav", id: 1 });
  await rb.sweep();   // held
  assert.deepStrictEqual([(await view()).waiting, (await view()).held], [1, true]);
  let s = await rb.op({ op: "analysis", value: "skip" });
  await rb.sweep();
  assert.deepStrictEqual([s.waiting, s.held, queue()], [0, false, EMPTY]);
  assert.deepStrictEqual(await view(), { on: true, waiting: 0, held: false, ask: false, error: null });

  await rb.op({ op: "analysis", value: "ask" });
  put("v.wav", 550);
  await moveIn({ file: "v.wav", id: 2 });
  const two = await moveIn({ file: "k.wav", id: 3 });
  rb.queueChanged(a);
  tone(a);
  rb.queueChanged(a);
  await rb.sweep();
  s = await rb.op({ op: "analysis", value: "skip" });
  assert.deepStrictEqual([s.waiting, s.held, queue()], [2, true, { pending: [], renames: [{ from: known, to: two.path, maybe: true }], changed: [a] }]);
});

rbTest("with only new tracks waiting for a choice nothing is written, not even a backup", async () => {
  const w = await rbWorld("rb-nobackup");
  masterDb();
  const p = w.file("n.wav");
  tone(p);
  restart(w);
  rb.queueAdd(p);
  closed();
  await rb.sweep();
  assert.deepStrictEqual([backedUp(w), rows().length, queue().pending], [false, 0, [p]]);
  opened();
});

rbTest("the plan says of each change why it would change nothing", async () => {
  const w = await rbWorld("rb-plan");
  const there = w.file("there.wav"), fresh = w.file("fresh.wav"), ogg = w.file("o.ogg"), gone = w.file("gone.wav");
  tone(there); tone(fresh, undefined, 330);
  fs.writeFileSync(ogg, "x");
  masterDb([there]);
  for (const p of [there, fresh, ogg, gone]) rb.queueAdd(p);
  rb.queueRename(w.file("never.wav"), w.file("else.wav"));
  rb.queueChanged(there);
  const p = await plan();
  assert.deepStrictEqual(said(p).sort(), [["add", "fresh.wav", "write"], ["add", "gone.wav", "gone"], ["add", "o.ogg", "format"],
    ["path", "else.wav", "unknown"]].concat([["add", "there.wav", "there"]]).sort());
  assert.ok(/^[0-9a-f]{40}$/.test(p.stamp));

  fs.writeFileSync(dbFile, "not a database");
  const broken = await plan();
  assert.strictEqual(broken.error, "rb_db_unreadable");
  assert.ok(broken.items.length >= 5 && broken.items.every((i) => i.what === undefined));
});

rbTest("a download rekordbox knows follows by itself while new tracks wait for a choice, and later changes reach its row", async () => {
  let w = await rbWorld("rb-known");
  let download = path.join(w.inbox, "k.flac");
  flac(download);
  masterDb([download]);
  closed();
  let one = await moveIn({ file: "k.flac", id: 1 });
  await rb.sweep();
  assert.deepStrictEqual([queue(), (await view()).ask, row(1000).FolderPath], [EMPTY, false, one.path]);
  await core.renameFiles({});
  const named = w.file("U - T1.flac");
  await rb.sweep();
  assert.deepStrictEqual([rows().length, row(1000).FolderPath], [1, named]);
  await w.convert();
  await rb.sweep();
  assert.deepStrictEqual([rows().length, row(1000).FolderPath], [1, w.file("U - T1.aif")]);
  await w.undo(w.file("U - T1.aif"));
  await rb.sweep();
  assert.deepStrictEqual([rows().length, row(1000).FolderPath, queue()], [1, named, EMPTY]);

  // a new track that waits, which the user imports into rekordbox themselves
  const own = w.file("n.wav");
  tone(own);
  rb.queueAdd(own);
  await rb.sweep();
  assert.deepStrictEqual(queue().pending, [own]);
  withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', ?, ?, 0)").run(own, "n.wav"));
  w.pin(2, own);
  await core.renameFiles({});
  await rb.sweep();
  assert.deepStrictEqual([rows().length, row(2000).FolderPath, queue()], [2, w.file("U - T2.wav"), EMPTY]);

  // Undo of the move
  w = await rbWorld("rb-known-undo");
  download = path.join(w.inbox, "k.wav");
  tone(download);
  masterDb([download]);
  closed();
  one = await moveIn({ file: "k.wav", id: 1 });
  await rb.sweep();
  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  await rb.sweep();
  assert.deepStrictEqual([rows().length, row(1000).FolderPath, queue()], [1, download, EMPTY]);
  opened();
});

rbTest("with more than 500 changes, new tracks past the end of the shown list still need the user's choice", async () => {
  const w = await rbWorld("rb-many");
  const olds = Array.from({ length: 500 }, (_, i) => w.file("old " + i + ".wav"));
  masterDb(olds);
  olds.forEach((p, i) => { const to = w.file("new " + i + ".wav"); fs.writeFileSync(to, "x"); rb.queueRename(p, to); });
  const fresh = w.file("fresh.wav");
  tone(fresh);
  rb.queueAdd(fresh);
  await rb.sweep();   // held
  const p = await plan();
  assert.deepStrictEqual([p.items.length, p.more, p.items.some((i) => i.kind === "add"), p.new_tracks], [500, 1, false, true]);
  assert.strictEqual(vm.runInContext("rbAsksAbout", rbPage())({ plan: p }), true, "the dialog asks about them");
  closed();
  await assert.rejects(rb.op({ op: "flush", stamp: p.stamp }), code("rb_plan_changed"));
  assert.deepStrictEqual([rows().length, row(1000).FolderPath], [500, olds[0]]);
  const s = await rb.op({ op: "flush", stamp: p.stamp, adds: false });
  assert.deepStrictEqual([s.waiting, rows().length, row(1000).FolderPath], [0, 500, w.file("new 0.wav")]);
  opened();
});

rbTest("a path is never written for a file that is not there; one whose folder is away waits", async () => {
  const w = await rbWorld("rb-gone");
  const usb = path.join(w.music, "usb");
  const b = w.file("b.flac"), c = path.join(usb, "c.flac"), d = path.join(usb, "d.wav");
  flac(b); flac(c, 330); wav24(d, 550);
  w.pin(2, b); w.pin(3, c); w.pin(4, d);
  masterDb([b, c, d]);
  const before = rows();
  await w.convert();
  await rb.sweep();   // held
  fs.unlinkSync(w.file("b.aif"));                    // a converted file deleted
  const away = path.join(tmpDir("away"), "usb");
  fs.renameSync(usb, away);                          // and a drive unplugged
  const p = await plan();
  assert.deepStrictEqual(said(p).sort(), [["file", "usb/d.wav", "gone"], ["path", "b.aif", "gone"], ["path", "usb/c.aif", "gone"]]);
  closed();
  await rb.op({ op: "flush", stamp: p.stamp });
  assert.deepStrictEqual(rows(), before);
  assert.deepStrictEqual(queue(), { pending: [], renames: [{ from: c, to: path.join(usb, "c.aif") }], changed: [d] });
  fs.renameSync(away, usb);
  await rb.op({ op: "flush" });
  assert.deepStrictEqual([row(1001).FolderPath, row(1002).BitDepth, queue()], [path.join(usb, "c.aif"), 16, EMPTY]);
  opened();
});

rbTest("DJ HQ's older copy of rekordbox's database never drops a rename of a track rekordbox got since", async () => {
  const imported = (p) => withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', ?, ?, 0)").run(p, path.basename(p)));
  const copied = async (name, skip) => {
    const w = await rbWorld(name);
    tone(path.join(w.inbox, "d.wav"));
    masterDb();
    await rb.op({ op: "sync_set", min: 30 });
    if (skip) await rb.op({ op: "analysis", value: "skip" });
    return w;
  };
  // "Don't add them", chosen before or after the move
  for (const first of [true, false]) {
    const w = await copied("rb-stale", first);
    imported(path.join(w.inbox, "d.wav"));
    const one = await moveIn({ file: "d.wav", id: 1 });
    if (!first) await rb.op({ op: "analysis", value: "skip" });
    await write();
    assert.deepStrictEqual([rows().map((r) => r.FolderPath), queue()], [[one.path], EMPTY], "chosen before: " + first);
    await rb.op({ op: "sync_set", min: 0 });
  }
  // a new track that waits, imported by hand in its place, then renamed, or its move undone
  for (const undone of [true, false]) {
    const w = await copied("rb-stale-own", false);
    const one = await moveIn({ file: "d.wav", id: 1 });
    imported(one.path);
    if (undone) await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
    else await core.renameFiles({});
    await write();
    assert.deepStrictEqual([rows().map((r) => r.FolderPath), queue()], [[undone ? path.join(w.inbox, "d.wav") : w.file("U - T1.wav")], EMPTY], "undone: " + undone);
    await rb.op({ op: "sync_set", min: 0 });
  }
  // the copy of the database as it is now: that can be relied on
  const w = await copied("rb-fresh", true);
  await moveIn({ file: "d.wav", id: 1 });
  assert.deepStrictEqual(queue(), EMPTY);
  await rb.op({ op: "sync_set", min: 0 });
});

rbTest("a download kept waiting only in case goes once rekordbox's database says it isn't there", async () => {
  for (const when of ["before", "after", "undone"]) {   // "Don't add them" chosen before the move, after it, or the move undone
    const w = await rbWorld("rb-recheck-" + when);
    for (const n of ["d.wav", "k.wav"]) tone(path.join(w.inbox, n), undefined, n === "d.wav" ? 440 : 330);
    const known = path.join(w.inbox, "k.wav"), insert = (id, p) => withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES (?, ?, 'x', 0)").run(id, p));
    masterDb();
    await rb.op({ op: "sync_set", min: 30 });
    insert("2000", w.file("other.wav"));   // the copy is an older one now
    if (when !== "after") await rb.op({ op: "analysis", value: "skip" });
    const one = await moveIn({ file: "d.wav", id: 1 });
    insert("2001", known);
    const two = await moveIn({ file: "k.wav", id: 2 });
    if (when === "after") await rb.op({ op: "analysis", value: "skip" });
    if (when === "undone") await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
    await rb.sweep();   // rekordbox is open: held
    assert.ok((await view()).waiting >= 1 && queue().renames.some((x) => x.from === known), when);
    const s = await rb.op({ op: "sync" });
    assert.deepStrictEqual([s.waiting, queue().renames.map((x) => [x.from, x.to])], [1, [[known, two.path]]], when);
    await write();
    assert.deepStrictEqual([row(2001).FolderPath, queue()], [two.path, EMPTY], when);
    await rb.op({ op: "sync_set", min: 0 });
  }
  // nothing but such a download: the notice goes with it
  const w = await rbWorld("rb-recheck-alone");
  tone(path.join(w.inbox, "d.wav"));
  masterDb();
  await rb.op({ op: "analysis", value: "skip" });
  fs.writeFileSync(dbFile, "not a database");
  await moveIn({ file: "d.wav", id: 1 });
  await rb.sweep();
  assert.deepStrictEqual([(await view()).waiting, (await view()).held], [1, true]);
  masterDb();
  await rb.op({ op: "status" });
  assert.deepStrictEqual(await view(), { on: true, waiting: 0, held: false, ask: false, error: null });
});

rbTest("a moved track the user adds or imports before a save keeps that row through later changes", async () => {
  const move = async (name, stale) => {
    const w = await rbWorld(name);
    const download = path.join(w.inbox, "m.wav");
    tone(download);
    masterDb();
    if (stale) {   // DJ HQ's copy of the database is an older one
      await rb.op({ op: "sync_set", min: 30 });
      withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('9000', '/x.wav', 'x.wav', 0)").run());
    }
    return { w, download, one: await moveIn({ file: "m.wav", id: 1 }) };   // rekordbox open
  };
  const imported = (p) => withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', ?, ?, 0)").run(p, path.basename(p)));
  const paths = () => rows().filter((r) => r.ID !== "9000").map((r) => r.FolderPath);

  // added on Track analysis, then renamed
  let { w, download, one } = await move("rb-added");
  closed();
  assert.deepStrictEqual(await rb.op({ op: "add", path: one.path }), { added: true });
  assert.deepStrictEqual(queue(), EMPTY);
  await core.renameFiles({});
  await rb.op({ op: "flush" });
  assert.deepStrictEqual(paths(), [w.file("U - T1.wav")]);

  for (const stale of [false, true]) {
    // imported by hand in rekordbox, then renamed
    ({ w, download, one } = await move("rb-imported", stale));
    imported(one.path);
    await core.renameFiles({});
    await write();
    assert.deepStrictEqual([paths(), queue()], [[w.file("U - T1.wav")], EMPTY], "stale: " + stale);

    // imported by hand, then the move undone
    ({ w, download, one } = await move("rb-imported-undo", stale));
    imported(one.path);
    await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
    await write();
    assert.deepStrictEqual([paths(), queue()], [[download], EMPTY], "stale: " + stale);
    await rb.op({ op: "sync_set", min: 0 });
  }

  // "add" for a track rekordbox already has under its downloads path: that row comes along
  w = await rbWorld("rb-add-known");
  download = path.join(w.inbox, "m.wav");
  tone(download);
  masterDb([download]);
  one = await moveIn({ file: "m.wav", id: 1 });
  closed();
  assert.deepStrictEqual(await rb.op({ op: "add", path: one.path }), { added: false, skipped: "already" });
  assert.deepStrictEqual([rows().length, row(1000).FolderPath, queue()], [1, one.path, EMPTY]);
  opened();
});

rbTest("an old copy of rekordbox's database never parts a moved-in file from the row it gets by hand", async () => {
  const insert = (id, p) => withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES (?, ?, ?, 0)").run(id, p, path.basename(p)));
  const ids = () => rows().map((r) => [r.ID, r.FolderPath]);
  const named = (w) => w.file("U - T1.wav");
  // moved into an empty place while the copy is old (or the database can't be read), then imported there
  for (const how of ["stale", "unreadable"]) for (const then of ["rename", "undo", "restart-rename", "restart-undo"]) {
    const why = how + " " + then, w = await rbWorld("rb-old-copy"), download = path.join(w.inbox, "d.wav");
    tone(download);
    masterDb();
    if (how === "stale") { await rb.op({ op: "sync_set", min: 30 }); insert("0001", w.file("other.wav")); }
    else fs.writeFileSync(dbFile, "not a database");
    const one = await moveIn({ file: "d.wav", id: 1 });
    if (how === "unreadable") { masterDb(); insert("0001", w.file("other.wav")); }
    insert("2000", one.path);
    if (then.startsWith("restart")) { restart(w); await rb.op({ op: "sync" }); }
    if (then.endsWith("undo")) {
      const v = await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
      assert.deepStrictEqual(v.undo_report.errors, [], why);
    } else await core.renameFiles({});
    await write();
    assert.deepStrictEqual([ids(), queue()], [[["0001", w.file("other.wav")], ["2000", then.endsWith("undo") ? download : named(w)]], EMPTY], why);
    await rb.op({ op: "sync_set", min: 0 });
  }
  // a file of its own, renamed into an empty place, imported there, and renamed again
  const w = await rbWorld("rb-old-copy-renames");
  const [a, b, c] = ["a.wav", "b.wav", "c.wav"].map(w.file);
  tone(a);
  masterDb();
  await rb.op({ op: "sync_set", min: 30 });
  insert("0001", w.file("other.wav"));
  rb.queueAdd(a);
  fs.renameSync(a, b);
  rb.queueRename(a, b);
  insert("2000", b);
  await rb.op({ op: "sync" });
  fs.renameSync(b, c);
  rb.queueRename(b, c);
  await write();
  assert.deepStrictEqual([ids(), queue()], [[["0001", w.file("other.wav")], ["2000", c]], EMPTY]);
  await rb.op({ op: "sync_set", min: 0 });
});

rbTest("with Don't add them, renaming a moved-in file leaves the rekordbox row of the file it replaced", async () => {
  const move = async (name, { skip, db }) => {
    const w = await rbWorld(name);
    core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
    const a = w.file("m.aif");
    tone(a, ["-c:a", "pcm_s16be"]);
    w.pin(1, a);
    masterDb(db ? db(w, a) : [a]);
    flac(path.join(w.inbox, "m.flac"), 330);
    if (skip === "before") await rb.op({ op: "analysis", value: "skip" });
    const one = await moveIn({ file: "m.flac", id: 1 });
    assert.strictEqual(one.path, a);
    return { w, a, one, to: w.file("U - T1.aif") };
  };
  const skip = () => rb.op({ op: "analysis", value: "skip" });
  const save = async (x) => {
    await core.renameFiles({});
    assert.ok(fs.existsSync(x.to) && !fs.existsSync(x.a));
    assert.deepStrictEqual([(await view()).waiting, (await view()).held], [0, false]);
    await write();
    return rows().map((r) => r.FolderPath);
  };
  const marks = () => core.STATE.settings.rekordbox.replaced;
  const away = (x) => [{ row: x.a, file: x.to, n: 1 }];   // kept: the new file may come back to the path

  let x = await move("rb-left-before", { skip: "before" });
  assert.deepStrictEqual([await view(), queue()], [{ on: true, waiting: 0, held: false, ask: false, error: null }, EMPTY]);
  closed(); await rb.sweep(); await write(); opened();   // nothing to write
  restart(x.w);
  assert.deepStrictEqual([await save(x), marks()], [[x.a], away(x)]);

  x = await move("rb-left-after", { skip: "after" });
  await skip();
  restart(x.w);
  assert.deepStrictEqual([await save(x), marks()], [[x.a], away(x)]);

  // rekordbox was closed: the new track has left the queue by the time the choice is made
  x = await move("rb-left-swept", { skip: "after" });
  closed(); await rb.sweep(); opened();
  assert.deepStrictEqual(queue(), EMPTY);
  await skip();
  assert.deepStrictEqual([await save(x), marks()], [[x.a], away(x)]);

  // the choice made in the save dialog, and remembered
  x = await move("rb-left-dialog", { skip: "after" });
  closed(); await rb.op({ op: "flush", stamp: (await plan()).stamp, adds: false, remember: true }); opened();
  assert.deepStrictEqual([await save(x), marks()], [[x.a], away(x)]);

  // Undo of the move: the row stays with the file that is back, and follows that one
  x = await move("rb-left-undo", { skip: "before" });
  await core.historyUndo({ refs: [{ key: x.one.ref.key, at: x.one.ref.at }] });
  assert.deepStrictEqual([queue(), marks()], [EMPTY, undefined]);
  await core.renameFiles({});
  await write();
  assert.deepStrictEqual(rows().map((r) => r.FolderPath), [x.to]);

  // Undo of it when the replaced file's backup is gone: its row doesn't go to the downloads either
  x = await move("rb-left-undo-gone", { skip: "before" });
  await core.cleanBackups();
  await core.historyUndo({ refs: [{ key: x.one.ref.key, at: x.one.ref.at }] });
  await write();
  assert.deepStrictEqual(rows().map((r) => r.FolderPath), [x.a]);

  // the user's own Add makes the row the new file's
  x = await move("rb-left-add", { skip: "before" });
  closed(); await rb.op({ op: "add", path: x.a }); opened();
  assert.strictEqual(marks(), undefined);
  await core.renameFiles({});
  await write();
  assert.deepStrictEqual(rows().map((r) => r.FolderPath), [x.to]);

  // rekordbox certainly has no row there any more: one it gets later is the new file's
  x = await move("rb-left-none", { skip: "before" });
  withDb((db) => db.prepare("DELETE FROM djmdContent").run());
  await rb.op({ op: "status" });
  assert.strictEqual(marks(), undefined);
  withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', ?, 'm.aif', 0)").run(x.a));
  await core.renameFiles({});
  await write();
  assert.deepStrictEqual(rows().map((r) => r.FolderPath), [x.to]);

  // the download's own row does follow, the replaced file's stays
  x = await move("rb-left-own", { skip: "before", db: (w, a) => [path.join(w.inbox, "m.flac"), a] });
  await core.renameFiles({});
  await write();
  assert.deepStrictEqual([row(1000).FolderPath, row(1001).FolderPath, queue()], [x.to, x.a, EMPTY]);
});

/** "Don't add them", and a download that became m.aif took the place of the collection's m.aif, which
 *  rekordbox has as row 1000 */
async function leftOutReplacement(name) {
  const w = await rbWorld(name);
  core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
  const a = w.file("m.aif");
  tone(a, ["-c:a", "pcm_s16be"]);
  w.pin(1, a);
  masterDb([a]);
  await rb.op({ op: "analysis", value: "skip" });
  const move = async (freq) => {
    flac(path.join(w.inbox, "m.flac"), freq);
    const one = await moveIn({ file: "m.flac", id: 1 });
    assert.strictEqual(one.path, a);
    return one;
  };
  await move(330);
  return { w, a, move, to: w.file("U - T1.aif") };
}
const paths = () => rows().map((r) => r.FolderPath);

rbTest("with Don't add them, a rename undone and made again still leaves the replaced file's row", async () => {
  const x = await leftOutReplacement("rb-mark-again");
  const v = await core.renameFiles({});
  assert.ok(fs.existsSync(x.to));
  const back = await core.historyUndo({ refs: v.rename_report.undo });
  assert.deepStrictEqual(back.undo_report.errors, []);
  assert.ok(fs.existsSync(x.a));
  restart(x.w);
  await core.renameFiles({});
  assert.ok(fs.existsSync(x.to) && !fs.existsSync(x.a));
  assert.deepStrictEqual([queue(), (await view()).waiting], [EMPTY, 0]);
  await write();
  assert.deepStrictEqual(paths(), [x.a]);
});

rbTest("with Don't add them, undoing the second of two replacements keeps the first one's row apart", async () => {
  const x = await leftOutReplacement("rb-mark-twice");
  const first = fs.readFileSync(x.a), before = rows();
  const two = await x.move(550);
  const v = await core.historyUndo({ refs: [{ key: two.ref.key, at: two.ref.at }] });
  assert.deepStrictEqual(v.undo_report.errors, []);
  same(x.a, first);
  assert.deepStrictEqual([queue(), (await view()).waiting], [EMPTY, 0], "the row is not the first download's");
  await write();
  await core.renameFiles({});
  assert.ok(fs.existsSync(x.to));
  await write();
  assert.deepStrictEqual(rows(), before);
});

rbTest("with Don't add them, a replaced file's row that a waiting rename brings stays with that file", async () => {
  const w = await rbWorld("rb-mark-waits");
  core.STATE.settings.convert_rules = { v: 2, flac: "aiff" };
  const a = w.file("old.aif"), named = w.file("U - T1.aif"), next = w.file("next.aif");
  tone(a, ["-c:a", "pcm_s16be"]);
  w.pin(1, a);
  masterDb([a]);
  await rb.op({ op: "analysis", value: "skip" });
  await core.renameFiles({});   // rekordbox is open: the rename waits
  flac(path.join(w.inbox, "U - T1.flac"), 330);
  const one = await moveIn({ file: "U - T1.flac", id: 1 });
  assert.strictEqual(one.path, named);
  await rb.op({ op: "status" });   // no row is there yet
  await write();
  assert.deepStrictEqual([paths(), queue()], [[named], EMPTY]);
  fs.renameSync(named, next);
  core.rbFollow(named, next);
  await write();
  assert.deepStrictEqual([paths(), queue()], [[named], EMPTY]);
});

rbTest("a replaced list saved as paths alone is still read", async () => {
  const x = await leftOutReplacement("rb-mark-older");
  core.STATE.settings.rekordbox.replaced = [x.a];
  core.saveState();
  restart(x.w);
  await core.renameFiles({});
  await write();
  assert.deepStrictEqual([paths(), queue()], [[x.a], EMPTY]);
});

rbTest("with Don't add them, a file rekordbox doesn't know brings no notice, whatever is done with it", async () => {
  const none = { on: true, waiting: 0, held: false, ask: false, error: null };
  // renamed, converted under its name and to another one
  let w = await rbWorld("rb-skip-rename");
  masterDb([w.file("k.wav")]);
  await rb.op({ op: "analysis", value: "skip" });
  wav24(path.join(w.inbox, "u.wav"));
  await moveIn({ file: "u.wav", id: 1 });
  await core.renameFiles({});
  assert.deepStrictEqual([fs.existsSync(w.file("U - T1.wav")), queue()], [true, EMPTY]);
  flac(w.file("f.flac"), 330);
  w.pin(2, w.file("f.flac"));
  await w.convert();
  await rb.sweep();   // rekordbox is open
  assert.deepStrictEqual([queue(), await view()], [EMPTY, none]);
  // a track rekordbox knows still follows
  wav24(w.file("k.wav"), 550);
  w.pin(3, w.file("k.wav"));
  await w.convert();
  await core.renameFiles({});
  await write();
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(w.file("U - T3.wav"), 11, 16), EMPTY]);

  // what can't be told yet waits, and goes once it can
  w = await rbWorld("rb-skip-rename-old");
  masterDb();
  await rb.op({ op: "sync_set", min: 30 });
  withDb((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('0001', '/x.wav', 'x.wav', 0)").run());
  await rb.op({ op: "analysis", value: "skip" });
  wav24(w.file("a.wav"));
  w.pin(1, w.file("a.wav"));
  await w.convert();
  await core.renameFiles({});
  await rb.sweep();
  assert.deepStrictEqual([(await view()).waiting, (await view()).held], [1, true]);
  await rb.op({ op: "sync" });
  assert.deepStrictEqual([queue(), await view()], [EMPTY, none]);
  await rb.op({ op: "sync_set", min: 0 });

  // a new track that was converted while it waited, when the choice is made
  w = await rbWorld("rb-skip-converted");
  masterDb();
  wav24(path.join(w.inbox, "u.wav"));
  await moveIn({ file: "u.wav", id: 1 });
  await w.convert();
  await rb.sweep();
  await rb.op({ op: "analysis", value: "skip" });
  assert.deepStrictEqual([queue(), await view()], [EMPTY, none]);

  // a download that only DJ HQ's older copy still shows: removed from rekordbox since
  for (const first of [true, false]) {
    w = await rbWorld("rb-skip-removed");
    const download = path.join(w.inbox, "d.wav");
    tone(download);
    masterDb([download]);
    await rb.op({ op: "sync_set", min: 30 });
    withDb((db) => db.prepare("DELETE FROM djmdContent").run());
    if (first) await rb.op({ op: "analysis", value: "skip" });
    await moveIn({ file: "d.wav", id: 1 });
    if (!first) await rb.op({ op: "analysis", value: "skip" });
    await rb.sweep();   // held
    assert.deepStrictEqual([(await view()).waiting, (await view()).held], [1, true], "chosen before: " + first);
    const s = await rb.op({ op: "sync" });
    assert.deepStrictEqual([s.waiting, s.held, await view(), queue()], [0, false, none, EMPTY], "chosen before: " + first);
    await rb.op({ op: "sync_set", min: 0 });
  }
});

rbTest("Add in Track analysis gives a converted file's row what the file is now, and what fails waits", async () => {
  const trigger = (column) => withDb((db) => db.exec(`CREATE TRIGGER no BEFORE UPDATE OF ${column} ON djmdContent BEGIN SELECT RAISE(FAIL, 'not now'); END`));
  const released = () => withDb((db) => db.exec("DROP TRIGGER no"));
  const converted = async (name) => {
    const w = await rbWorld(name);
    flac(w.file("b.flac"));
    w.pin(2, w.file("b.flac"));
    masterDb([w.file("b.flac")]);
    await w.convert();
    closed();
    return w.file("b.aif");
  };
  let aif = await converted("rb-add-converted");
  assert.deepStrictEqual(await rb.op({ op: "add", path: aif }), { added: false, skipped: "already" });
  assert.deepStrictEqual([rows().length, shows(1000), queue()], [1, fileShows(aif, 12, 16), EMPTY]);
  // nothing waits, and the row is behind the file
  withDb((db) => db.prepare("UPDATE djmdContent SET FileSize = 1, FileType = 5").run());
  await rb.op({ op: "add", path: aif });
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(aif, 12, 16), EMPTY]);

  // the path can't be written: no second row, and it waits on
  aif = await converted("rb-add-norename");
  const waits = queue();
  trigger("FolderPath");
  await assert.rejects(rb.op({ op: "add", path: aif }), code("rb_add_failed"));
  assert.deepStrictEqual([rows().length, queue()], [1, waits]);
  released();
  await rb.op({ op: "flush" });
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(aif, 12, 16), EMPTY]);

  // the path is written, its type and size are not
  aif = await converted("rb-add-norefresh");
  trigger("FileSize");
  await rb.op({ op: "add", path: aif });
  assert.deepStrictEqual([row(1000).FolderPath, queue()], [aif, { pending: [], renames: [], changed: [aif] }]);
  released();
  await rb.op({ op: "flush" });
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(aif, 12, 16), EMPTY]);

  // the same when a save stops half way
  aif = await converted("rb-add-halfway");
  rb.queueAdd(aif);
  withDb((db) => db.prepare("DELETE FROM djmdDevice").run());
  await assert.rejects(rb.op({ op: "flush" }), code("rb_db_unreadable"));
  assert.deepStrictEqual([row(1000).FolderPath, queue().changed], [aif, [aif]]);
  withDb((db) => db.exec("INSERT INTO djmdDevice VALUES ('1', '2')"));
  await rb.op({ op: "flush" });
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(aif, 12, 16), EMPTY]);
  opened();
});

rbTest("a converted file's row still gets its type and size when the save failed and DJ HQ was started again", async () => {
  for (const op of ["add", "flush"]) {
    const w = await rbWorld("rb-restart-" + op);
    const f = w.file("b.flac"), aif = w.file("b.aif");
    flac(f);
    w.pin(2, f);
    masterDb([f]);
    await w.convert();
    if (op === "flush") rb.queueAdd(aif);
    withDb((db) => db.prepare("DELETE FROM djmdDevice").run());   // the path is written, what comes next fails
    closed();
    await assert.rejects(rb.op({ op, path: aif }), code("rb_db_unreadable"));
    assert.strictEqual(row(1000).FolderPath, aif);
    restart(w);
    withDb((db) => db.exec("INSERT INTO djmdDevice VALUES ('1', '2')"));
    await rb.op({ op: "flush" });
    assert.deepStrictEqual([shows(1000).slice(0, 4), queue()], [fileShows(aif, 12).slice(0, 4), EMPTY], op);
    opened();
  }
});

rbTest("a file back under its old name but not the same file still updates its row", async () => {
  // converted to AIFF and back before a save
  let w = await rbWorld("rb-roundtrip");
  const a = w.file("a.wav");
  tone(a, ["-c:a", "pcm_s16le", "-fflags", "+bitexact"]);   // a bare header, which a WAV made back from AIFF isn't
  w.pin(1, a);
  masterDb([a]);
  const was = fs.statSync(a).size;
  core.STATE.settings.aiff_auto = true;
  await w.rules("to-aiff");
  core.STATE.settings.aiff_auto = false;
  core.STATE.settings.convert_rules = { v: 2, aiff: "wav" };
  await w.rules("to-wav");
  assert.notStrictEqual(fs.statSync(a).size, was);
  await write();
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(a, 11, 16), EMPTY]);

  // moved in, converted there, and the move undone
  w = await rbWorld("rb-roundtrip-move");
  const download = path.join(w.inbox, "m.wav");
  wav24(download);
  masterDb([download]);
  const one = await moveIn({ file: "m.wav", id: 1 });
  await w.convert();
  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  await write();
  assert.deepStrictEqual([shows(1000), queue()], [fileShows(download, 11, 16), EMPTY]);
});

rbTest("an Undo from an identical backup with an older date brings the date back and leaves nothing to save", async () => {
  const w = await rbWorld("rb-olddate");
  const a = w.file("a.wav");
  wav24(a);
  w.pin(1, a);
  masterDb([a]);
  fs.mkdirSync(path.dirname(w.backup("a.wav")), { recursive: true });
  fs.copyFileSync(a, w.backup("a.wav"));
  fs.utimesSync(w.backup("a.wav"), new Date(2020, 0, 1), new Date(2020, 0, 1));
  const date = fs.statSync(a).mtimeMs;
  await w.convert();
  await w.undo(a);
  assert.deepStrictEqual(queue(), EMPTY);
  assert.ok(Math.abs(fs.statSync(a).mtimeMs - date) < 1000, "the file has its own date again");
});

rbTest("a move of a download rekordbox doesn't know takes no copy of its database before something is written", async () => {
  const w = await rbWorld("rb-nocopy");
  masterDb();
  restart(w);   // a new session: no copy taken yet
  closed();
  tone(path.join(w.inbox, "m.wav"));
  const one = await moveIn({ file: "m.wav", id: 1 });
  await rb.sweep();
  assert.deepStrictEqual([backedUp(w), rows().length, queue()], [false, 0, { pending: [one.path], renames: [], changed: [] }]);
  await rb.op({ op: "flush", stamp: (await plan()).stamp, adds: true });
  assert.deepStrictEqual([backedUp(w), rows().length], [true, 1]);
  opened();
});

// ======================= cues: what a loop is written as =======================

/** rekordbox's analysis file (.DAT) with only what DJ HQ reads: the audio file's name (PPTH) and the beat grid (PQTZ: the
 *  beat's number in the bar, the tempo x 100 and the time in whole ms, each 8 bytes, big-endian) */
function anlzDat(name, beats) {
  const nameBytes = Buffer.from(name + "\0", "utf16le").swap16();
  const ppth = Buffer.alloc(16 + nameBytes.length);
  ppth.write("PPTH", 0, "latin1"); ppth.writeUInt32BE(16, 4); ppth.writeUInt32BE(ppth.length, 8); ppth.writeUInt32BE(nameBytes.length, 12); nameBytes.copy(ppth, 16);
  const pqtz = Buffer.alloc(24 + beats.length * 8);
  pqtz.write("PQTZ", 0, "latin1"); pqtz.writeUInt32BE(24, 4); pqtz.writeUInt32BE(pqtz.length, 8); pqtz.writeUInt32BE(beats.length, 20);
  beats.forEach((b, i) => { const o = 24 + i * 8; pqtz.writeUInt16BE(b.n, o); pqtz.writeUInt16BE(Math.round(b.bpm * 100), o + 2); pqtz.writeUInt32BE(b.ms, o + 4); });
  const head = Buffer.alloc(28); head.write("PMAI", 0, "latin1"); head.writeUInt32BE(28, 4);
  return Buffer.concat([head, ppth, pqtz]);
}
const CUE_COLS = ["ID", "ContentID", "InMsec", "InFrame", "InMpegFrame", "InMpegAbs", "OutMsec", "OutFrame", "OutMpegFrame", "OutMpegAbs", "Kind",
  "Color", "ColorTableIndex", "ActiveLoop", "Comment", "BeatLoopSize", "CueMicrosec", "InPointSeekInfo", "OutPointSeekInfo", "ContentUUID", "UUID",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced", "usn", "rb_local_usn", "created_at", "updated_at"];

rbTest("Undo of a cue write takes out or brings back only what still is as written, else nothing at all", async () => {
  const w = await world("rb-undo-rows");
  await rb.op({ op: "set", on: true });
  const a = w.file("a.wav");
  tone(a);
  masterDb([a]);
  withDb((db) => db.exec(`ALTER TABLE djmdContent ADD COLUMN AnalysisDataPath; CREATE TABLE djmdCue (${CUE_COLS.map((c) => `"${c}"`).join(", ")})`));
  const table = () => withDb((db) => db.prepare("SELECT * FROM djmdCue ORDER BY InMsec, ID").all());
  const write = async (cues) => JSON.parse(JSON.stringify((await rb.writeCues(a, cues, [])).undo));   // as the history keeps it
  const refusedUndo = async (undo, why) => {
    const before = table();
    await assert.rejects(rb.undoCues(a, undo), code("undo_cues_changed"), why);
    assert.deepStrictEqual(table(), before, why + ": nothing changed");
  };
  const memory = { kind: "memory", ms: 1000, comment: "one" }, hot = { kind: "hot", slot: 0, ms: 2000, comment: "A" };
  closed();
  try {
    const added = await write([memory, hot]);
    const theirs = async (set, back, why) => { sql(`UPDATE djmdCue SET ${set} WHERE Comment = 'one'`); await refusedUndo(added, why); sql(`UPDATE djmdCue SET ${back} WHERE InMsec IN (1000, 1500)`); };
    await theirs("InMsec = 1500", "InMsec = 1000", "a cue moved in rekordbox");
    await theirs("Comment = 'mine'", "Comment = 'one'", "a cue renamed there");
    await theirs("OutMsec = 4000", "OutMsec = -1", "a cue made a loop there");
    await theirs("ColorTableIndex = 7", "ColorTableIndex = 0", "a cue coloured there");
    // a later write of ours, taken back again, leaves the first one as it was written
    const later = await write([{ ...memory, color: "#ff0000" }, hot]);
    await rb.undoCues(a, later);
    await rb.undoCues(a, added);
    assert.deepStrictEqual(table(), []);

    await write([hot]);
    const gone = await write([]);
    sql("INSERT INTO djmdCue (ID, ContentID, InMsec, OutMsec, Kind, Color, ColorTableIndex, Comment, rb_local_deleted) VALUES ('rb-new', '1000', 9000, -1, 1, -1, 0, '', 0)");
    await refusedUndo(gone, "rekordbox has another cue on that pad");
    sql("DELETE FROM djmdCue WHERE ID = 'rb-new'");
    await rb.undoCues(a, gone);
    assert.deepStrictEqual(table().map((r) => [r.Kind, r.InMsec, r.Comment]), [[1, 2000, "A"]]);
  } finally { opened(); }
});

/** an analysis file (.EXT) with only its phrases (PSSI): where each starts and of which kind, the track ending at beat 65 */
function anlzExt(starts) {
  const s = Buffer.alloc(32 + 24 * starts.length);
  s.write("PSSI", 0, "latin1"); s.writeUInt32BE(32, 4); s.writeUInt32BE(s.length, 8); s.writeUInt32BE(24, 12);
  s.writeUInt16BE(starts.length, 16); s.writeUInt16BE(2, 18); s.writeUInt16BE(65, 26);
  starts.forEach(([beat, kind], i) => { const o = 32 + i * 24; s.writeUInt16BE(i + 1, o); s.writeUInt16BE(beat, o + 2); s.writeUInt16BE(kind, o + 4); });
  const head = Buffer.alloc(28); head.write("PMAI", 0, "latin1"); head.writeUInt32BE(28, 4); head.writeUInt32BE(28 + s.length, 8);
  return Buffer.concat([head, s]);
}

rbTest("phrases go to the analysis of the row rekordbox has for the file now, never to the one an older copy names", async () => {
  const w = await world("rb-phrase-row");
  rb.init();
  await rb.op({ op: "set", on: true });
  const a = w.file("a.wav");
  tone(a);
  masterDb([a]);
  const at = (name) => ({ rel: `PIONEER/USBANLZ/${name}/ANLZ0000.DAT`, ext: path.join(path.dirname(dbFile), "share", "PIONEER", "USBANLZ", name, "ANLZ0000.EXT") });
  const first = at("one"), other = at("two"), bytes = anlzExt([[1, 1], [33, 2]]);
  for (const x of [first, other]) { fs.mkdirSync(path.dirname(x.ext), { recursive: true }); fs.writeFileSync(x.ext, bytes); }   // the same phrases: only the row tells them apart
  withDb((db) => {
    db.exec(`ALTER TABLE djmdContent ADD COLUMN AnalysisDataPath; CREATE TABLE djmdCue (${CUE_COLS.map((c) => `"${c}"`).join(", ")})`);
    db.prepare("UPDATE djmdContent SET AnalysisDataPath = ?").run(first.rel);
  });
  const edits = [{ beat: 1, from: 1 }, { beat: 37, from: 2 }];
  closed();
  try {
    await rb.op({ op: "sync_set", min: 30 });   // DJ HQ now reads from a copy
    const sha = rb.trackInfo(a).phrases.sha;
    // in rekordbox the track moves away and another one is registered at its path; the copy has not followed yet
    withDb((db) => {
      db.prepare("UPDATE djmdContent SET FolderPath = ? WHERE ID = '1000'").run(w.file("moved.wav"));
      db.prepare("INSERT INTO djmdContent (ID, UUID, FolderPath, FileNameL, rb_local_deleted, AnalysisDataPath) VALUES ('2000', 'uuid-2000', ?, 'a.wav', 0, ?)").run(a, other.rel);
    });
    await assert.rejects(rb.writePhrases(a, edits, sha), code("rb_phrases_changed"));
    same(first.ext, bytes, "the analysis of the track that moved");
    same(other.ext, bytes, "the analysis of the track there now");
    // the refusal brought the copy up to date: opened again, the page reads the track that is there, and writes to it
    const again = rb.trackInfo(a).phrases.sha;
    assert.strictEqual((await rb.writePhrases(a, edits, again)).ext, other.ext);
    same(first.ext, bytes, "still");
    assert.ok(!fs.readFileSync(other.ext).equals(bytes), "written");
  } finally { await rb.op({ op: "sync_set", min: 0 }); opened(); }
});

rbTest("beatLoopSize: rekordbox's own number for a loop of 8, 16, 32 or 64 beats of its grid, 0 for any other loop", () => {
  const grid = Array.from({ length: 300 }, (_, i) => ({ ms: Math.round(130 + i * 60000 / 126), n: i % 4 + 1, bpm: 126 }));
  const T = (i) => grid[i].ms;
  // the sizes rekordbox wrote in its own rows: N * 65536 + 1
  assert.deepStrictEqual([8, 16, 32, 64].map((n) => rb.beatLoopSize(T(40), T(40 + n), grid)), [524289, 1048577, 2097153, 4194305]);
  assert.strictEqual(rb.beatLoopSize(T(40) + 1, T(56) - 1, grid), 1048577, "a ms off is the rounding of a cue stored in whole ms");
  assert.strictEqual(rb.beatLoopSize(T(40), T(56) + 3, grid), 0, "3 ms off the beat: not a beat loop");
  for (const n of [1, 2, 4, 12, 128]) assert.strictEqual(rb.beatLoopSize(T(40), T(40 + n), grid), 0, n + " beats: no size seen in rekordbox's rows");
  assert.strictEqual(rb.beatLoopSize(T(40), null, grid), 0, "a point");
  assert.strictEqual(rb.beatLoopSize(T(40), T(56), null), 0, "no grid");
  assert.strictEqual(rb.beatLoopSize(T(40), T(56), grid.slice(0, 1)), 0, "a grid of one beat");
  assert.strictEqual(rb.beatLoopSize(T(40) + 100, T(56) + 100, grid), 0, "between beats");
});

rbTest("writeCues: a loop is written as whole ms, frames of 1/150 s as rekordbox floors them, no microseconds, and BeatLoopSize for a beat loop; read back it is the same", async () => {
  const w = await world("rb-loop");
  await rb.op({ op: "set", on: true });
  const file = w.file("loop.wav");
  tone(file);
  masterDb([file]);
  // 128 BPM in whole ms (a beat is 468 or 469 ms), from 130 ms, 600 beats
  const grid = Array.from({ length: 600 }, (_, i) => ({ ms: Math.round(130 + i * 60000 / 128), n: i % 4 + 1, bpm: 128 }));
  const rel = "PIONEER/USBANLZ/abc/ANLZ0000.DAT", dat = path.join(path.dirname(dbFile), "share", rel);
  fs.mkdirSync(path.dirname(dat), { recursive: true });
  fs.writeFileSync(dat, anlzDat("loop.wav", grid));
  withDb((db) => {
    db.exec(`ALTER TABLE djmdContent ADD COLUMN AnalysisDataPath; CREATE TABLE djmdCue (${CUE_COLS.map((c) => `"${c}"`).join(", ")})`);
    db.prepare("UPDATE djmdContent SET AnalysisDataPath = ?").run(rel);
  });
  const T = (i) => grid[i].ms;
  const cues = [
    { kind: "hot", slot: 0, ms: T(48), out: T(64), comment: "16" },
    { kind: "memory", ms: T(200), out: T(232), comment: "32" },
    { kind: "hot", slot: 1, ms: T(96), out: T(104), comment: "8" },
    { kind: "hot", slot: 2, ms: T(120), out: T(124), comment: "4" },
    { kind: "hot", slot: 3, ms: T(140), out: T(152), comment: "12" },
    { kind: "hot", slot: 4, ms: T(160), out: T(176) + 9, comment: "16 + 9 ms" },
    { kind: "memory", ms: T(300), out: null, comment: "point" },
  ];
  closed();
  try { await rb.writeCues(file, cues, []); } finally { opened(); }
  const stored = withDb((db) => db.prepare("SELECT * FROM djmdCue ORDER BY InMsec").all());
  assert.strictEqual(stored.length, cues.length);
  const by = (c) => stored.find((r) => r.Comment === c);
  for (const c of cues) {
    const r = by(c.comment);
    assert.strictEqual(r.InMsec, c.ms, c.comment);
    assert.strictEqual(r.InFrame, Math.floor(c.ms * 150 / 1000), c.comment + ": in frame");
    assert.strictEqual(r.OutMsec, c.out ?? -1, c.comment + ": out");
    assert.strictEqual(r.OutFrame, c.out ? Math.floor(c.out * 150 / 1000) : 0, c.comment + ": out frame");
    assert.strictEqual(r.CueMicrosec, 0, c.comment + ": rekordbox keeps no microseconds");
    assert.ok(Number.isInteger(r.InMsec) && Number.isInteger(r.OutMsec), "whole ms");
  }
  // the length of a 16 beat loop is 16 beats of 128 BPM, 7500 ms, to the ms
  assert.ok(Math.abs(by("16").OutMsec - by("16").InMsec - 7500) <= 1, "16 beats: " + (by("16").OutMsec - by("16").InMsec));
  assert.ok(Math.abs(by("32").OutMsec - by("32").InMsec - 15000) <= 1);
  // BeatLoopSize: N * 65536 + 1 for 8, 16, 32 and 64 beats along the grid; 0 for the others, a point and a loop off the beats
  assert.deepStrictEqual(["16", "32", "8", "4", "12", "16 + 9 ms", "point"].map((c) => by(c).BeatLoopSize), [1048577, 2097153, 524289, 0, 0, 0, 0]);
  // read back: the same cues, loops to the ms
  const back = rb.trackInfo(file).cues.map((c) => [c.kind, c.slot ?? null, c.ms, c.out, c.comment]).sort((a, b) => a[2] - b[2]);
  assert.deepStrictEqual(back, cues.map((c) => [c.kind, c.slot ?? null, c.ms, c.out ?? null, c.comment]).sort((a, b) => a[2] - b[2]));
});

// ======================= the rekordbox page: the library, read only =======================

const rbl = () => { delete require.cache[require.resolve("../dist/rblibrary")]; return require("../dist/rblibrary"); };
const SYNC_COLS = "usn, rb_local_deleted DEFAULT 0, rb_local_synced";
/** masterDb(files) plus the tables the rekordbox page reads, with the columns rekordbox has (research); `without` drops tables */
function libraryDb(files = [], without = []) {
  masterDb(files);
  withDb((db) => {
    db.exec(`CREATE TABLE djmdPlaylist (ID, Seq, Name, Attribute, ParentID, SmartList, ${SYNC_COLS});
      CREATE TABLE djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, ${SYNC_COLS});
      CREATE TABLE djmdMyTag (ID, Seq, Name, Attribute, ParentID, ${SYNC_COLS});
      CREATE TABLE djmdSongMyTag (ID, MyTagID, ContentID, TrackNo, ${SYNC_COLS});
      CREATE TABLE djmdColor (ID, ColorCode, SortKey, ColorName);`);
    for (const t of without) db.exec(`DROP TABLE ${t}`);
  });
}
const sql = (text, ...args) => withDb((db) => db.prepare(text).run(...args));
const addPl = (id, seq, name, attr, parent = "root", smart = null, deleted = 0) =>
  sql("INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, SmartList, rb_local_deleted) VALUES (?, ?, ?, ?, ?, ?, ?)", id, seq, name, attr, parent, smart, deleted);
const addSong = (pl, content, no, id = pl + ":" + content) => sql("INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, rb_local_deleted) VALUES (?, ?, ?, ?, 0)", id, pl, content, no);
const addTag = (id, seq, name, attr, parent = "root") => sql("INSERT INTO djmdMyTag (ID, Seq, Name, Attribute, ParentID, rb_local_deleted) VALUES (?, ?, ?, ?, ?, 0)", id, seq, name, attr, parent);
const addSongTag = (tag, content) => sql("INSERT INTO djmdSongMyTag (ID, MyTagID, ContentID, TrackNo, rb_local_deleted) VALUES (?, ?, ?, 1, 0)", tag + ":" + content, tag, content);
const sha1 = (p) => require("crypto").createHash("sha1").update(fs.readFileSync(p)).digest("hex");
const tree = () => rbl().op({ op: "tree" });
const SMART = {
  tempo: '<NODE Id="1" LogicalOperator="1" AutomaticUpdate="1"><CONDITION PropertyName="bpm" Operator="5" ValueUnit="" ValueLeft="12000" ValueRight="13000"/></NODE>',
  tags: "<NODE AutomaticUpdate='0' LogicalOperator='2' Id='2'><CONDITION ValueRight='' ValueLeft='-2147482880' ValueUnit='' Operator='1' PropertyName='myTag'></CONDITION><CONDITION PropertyName=\"grouping\" Operator=\"1\" ValueUnit=\"\" ValueLeft=\"3\" ValueRight=\"\"/></NODE>",
  recent: '<?xml version="1.0"?><NODE Id="3" LogicalOperator="1" AutomaticUpdate="1"><CONDITION PropertyName="stockDate" Operator="6" ValueUnit="day" ValueLeft="30" ValueRight=""/><CONDITION PropertyName="artist" Operator="8" ValueUnit="" ValueLeft="Pi&#261;tek &amp; Co &#x42;" ValueRight=""/></NODE>',
};

test("decodeSmart reads the rules of an intelligent playlist in any attribute order and quote, and turns the rest down", () => {
  const { decodeSmart } = rbl();
  assert.deepStrictEqual(decodeSmart(SMART.tempo), { match: "all", rules: [{ prop: "bpm", op: 5, unit: "", left: "12000", right: "13000" }] });
  assert.deepStrictEqual(decodeSmart(SMART.tags), { match: "any", rules: [
    { prop: "myTag", op: 1, unit: "", left: "-2147482880", right: "" }, { prop: "grouping", op: 1, unit: "", left: "3", right: "" }] });
  const r = decodeSmart(SMART.recent);
  assert.deepStrictEqual(r.rules.map((x) => [x.prop, x.op, x.unit, x.left]), [["stockDate", 6, "day", "30"], ["artist", 8, "", "Piątek & Co B"]]);
  assert.strictEqual(decodeSmart('<NODE LogicalOperator="1"><CONDITION PropertyName="title" Operator="1" ValueUnit="" ValueLeft="&amp;lt;" ValueRight=""/></NODE>').rules[0].left, "&lt;", "decoded once");
  assert.deepStrictEqual(decodeSmart('<NODE LogicalOperator="2"/>'), { match: "any", rules: [] });
  for (const bad of [null, "", "garbage", "<NODE Id=", '<NODE LogicalOperator="3"></NODE>', '<NODE LogicalOperator="1"><CONDITION Operator="1"/></NODE>',
    '<NODE LogicalOperator="1"><CONDITION PropertyName="bpm" Operator="x"/></NODE>', '<NODE LogicalOperator="1"><CONDITION PropertyName="bpm" Operator="1"/>',
    '<NODE LogicalOperator="1"><NODE LogicalOperator="2"></NODE></NODE>', '<NODE LogicalOperator="1"><CONDITION PropertyName="bpm" Operator="1" ValueLeft="1"/><junk/></NODE>'])
    assert.strictEqual(decodeSmart(bad), null, String(bad));
});

rbTest("the library as rekordbox keeps it: the tree, its order, folders, orphans, kinds and counts", async () => {
  const w = await rbWorld("rbl-tree");
  const a = w.file("a.wav"), b = w.file("b.wav");
  wav24(a); wav24(b);
  libraryDb([a, b, path.join(w.music, "gone.wav")]);
  addPl("f1", 2, "Folder", 1);
  addPl("f2", 1, "Inner", 1, "f1");
  addPl("p1", 1, "Deep", 0, "f2");
  addPl("p0", 1, "Root list", 0);
  addPl("100000", 9, "Special", 0);
  addPl("s1", 3, "Smart", 4, "root", SMART.tempo);
  addPl("o1", 4, "Odd", 7);
  addPl("orph", 5, "Orphan", 0, "ghost");
  addPl("under-list", 6, "Under a list", 0, "p0");
  addPl("c1", 7, "Round", 1, "c2");
  addPl("c2", 8, "And round", 1, "c1");
  addPl("del", 1, "Deleted", 0, "root", null, 1);
  addSong("p0", "1000", 1); addSong("p0", "1001", 2); addSong("p1", "1000", 1);
  sql("INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, rb_local_deleted) VALUES ('x', 'p0', '1002', 3, 1)");
  const v = await tree();
  assert.deepStrictEqual(v.nodes.map((n) => n.id), ["f2", "p0", "p1", "f1", "s1", "o1", "orph", "under-list", "c1", "c2", "100000"], "in the order of Seq, then ID");
  const by = Object.fromEntries(v.nodes.map((n) => [n.id, n]));
  assert.ok(!by.del, "a row marked deleted is not there");
  assert.deepStrictEqual(["f1", "f2", "p1", "p0", "s1", "o1", "100000"].map((id) => [id, by[id].parent, by[id].kind, by[id].n]), [
    ["f1", "root", "folder", null], ["f2", "f1", "folder", null], ["p1", "f2", "playlist", 1], ["p0", "root", "playlist", 2],
    ["s1", "root", "smart", null], ["o1", "root", "other", 0], ["100000", "root", "playlist", 0]]);
  assert.strictEqual(by["100000"].special, true);
  assert.strictEqual(by.p0.special, undefined);
  assert.deepStrictEqual([by.orph.parent, by["under-list"].parent], ["root", "root"], "a missing parent, and a parent that is a list");
  assert.deepStrictEqual([by.c1.parent, by.c2.parent], ["c2", "root"], "a circle is cut");
  for (const parent of new Set(v.nodes.map((n) => n.parent))) {
    const s = v.nodes.filter((n) => n.parent === parent).map((n) => n.seq);
    assert.deepStrictEqual(s, [...s].sort((x, y) => x - y), "children of " + parent + " by Seq");
  }
  assert.deepStrictEqual([v.source, v.cloud, v.missing], ["live", false, []]);
  assert.ok(Math.abs(v.at - Date.now()) < 60000);
  assert.deepStrictEqual(by.s1.smart, { match: "all", rules: [{ prop: "bpm", op: 5, unit: "", left: "12000", right: "13000" }] });
  assert.strictEqual(by.p0.smart, undefined);
});

rbTest("a playlist's tracks come in rekordbox's order, each matched to its collection file", async () => {
  const w = await rbWorld("rbl-list");
  const a = w.file("a.wav"), b = w.file("sub/b.wav"), here = w.file("here.wav");
  wav24(a); wav24(b); wav24(here);
  libraryDb([a, b, path.join(w.inbox, "elsewhere.wav"), path.join(w.music, "gone.wav"), here]);
  withDb((db) => {
    db.exec("INSERT INTO djmdKey VALUES ('k1', 'Am')");
    db.prepare("UPDATE djmdContent SET BPM = 12850, KeyID = 'k1' WHERE ID = '1000'").run();
  });
  tone(path.join(w.inbox, "elsewhere.wav"));
  addPl("p0", 1, "List", 0);
  addSong("p0", "1001", 3); addSong("p0", "1000", 1); addSong("p0", "1002", 2); addSong("p0", "1003", 4); addSong("p0", "1004", 5);
  const v = await rbl().op({ op: "list", id: "p0" });
  assert.strictEqual(v.id, "p0");
  assert.deepStrictEqual(v.rows.map((r) => [r.no, r.content_id, r.title]), [[1, "1000", "title 0"], [2, "1002", "title 2"], [3, "1001", "title 1"], [4, "1003", "title 3"], [5, "1004", "title 4"]]);
  assert.deepStrictEqual(v.rows.map((r) => [!!r.file, r.exists]), [[true, true], [false, true], [true, true], [false, false], [true, true]]);
  assert.deepStrictEqual(v.rows[0].file, { path: a, disp: core.collDisplay(a), pic: false });
  assert.deepStrictEqual([v.rows[0].bpm, v.rows[0].key, v.rows[0].key_show, v.rows[0].artist], [128.5, "Am", "8A", ""]);
  assert.deepStrictEqual([v.rows[1].bpm, v.rows[1].key, v.rows[1].key_show], [0, "", ""]);
  core.STATE.settings.key_format = "musical";
  assert.strictEqual((await rbl().op({ op: "list", id: "p0" })).rows[0].key_show, "Am");
  delete core.STATE.settings.key_format;
  assert.deepStrictEqual((await rbl().op({ op: "list", id: "nothing" })).rows, []);
  await assert.rejects(rbl().op({ op: "list" }), code("bad_request"));
  await assert.rejects(rbl().op({ op: "wipe" }), code("bad_request"));
});

rbTest("a rekordbox with artists: the artist's name comes along", async () => {
  const w = await rbWorld("rbl-artist");
  const a = w.file("a.wav");
  wav24(a);
  libraryDb([a]);
  withDb((db) => {
    db.exec("ALTER TABLE djmdContent ADD COLUMN ArtistID; CREATE TABLE djmdArtist (ID, Name); INSERT INTO djmdArtist VALUES ('ar1', 'Some Artist'); UPDATE djmdContent SET ArtistID = 'ar1'");
  });
  addPl("p0", 1, "List", 0);
  addSong("p0", "1000", 1);
  assert.strictEqual((await rbl().op({ op: "list", id: "p0" })).rows[0].artist, "Some Artist");
});

rbTest("Track analysis' list carries how many cues rekordbox has for each file (hot and memory cues, no deleted or unknown ones), 0 for none", async () => {
  const w = await rbWorld("rb-cue-count");
  const a = w.file("a.wav"), b = w.file("b.wav"), c = w.file("c.wav"), d = w.file("d.wav");
  [a, b, c, d].forEach((p, i) => wav24(p, 300 + i * 50));
  libraryDb([a, b, c]);   // d is not in rekordbox
  withDb((db) => {
    db.exec("CREATE TABLE djmdCue (ID, ContentID, Kind, InMsec, OutMsec, rb_local_deleted)");
    const add = db.prepare("INSERT INTO djmdCue VALUES (?, ?, ?, 1000, -1, ?)");
    add.run("q1", "1000", 0, 0); add.run("q2", "1000", 1, 0); add.run("q3", "1000", 9, 0);   // a: a memory cue and two hot cues
    add.run("q4", "1001", 2, 1); add.run("q5", "1001", 4, 0);                                 // b: a deleted hot cue and a kind DJ HQ does not model
  });
  const an = rb.analysis();
  assert.strictEqual(an.error, null);
  assert.deepStrictEqual([...an.map.values()].map((r) => r.cues), [3, 0, 0], "a, b, c");
  const list = await core.keysList(an.map, null);
  const cues = (p) => (list.files.find((f) => f.path === p).rb || {}).cues;
  assert.deepStrictEqual([cues(a), cues(b), cues(c), cues(d)], [3, 0, 0, undefined], "a file rekordbox does not have has no rb");
  // a rekordbox with no cue table at all: every track has none
  withDb((db) => db.exec("DROP TABLE djmdCue; UPDATE djmdContent SET Title = Title || ' '"));
  fs.utimesSync(dbFile, new Date(), new Date(Date.now() + 5000));
  assert.deepStrictEqual([...rb.analysis().map.values()].map((r) => r.cues), [0, 0, 0]);
});

rbTest("the rekordbox page's rows (a playlist, the collection, In no playlist) carry how many cues rekordbox has for each track: hot and memory cues, none deleted or of another kind", async () => {
  const w = await rbWorld("rbl-cues");
  const a = w.file("a.wav"), b = w.file("b.wav"), c = w.file("c.wav");
  [a, b, c].forEach((p, i) => wav24(p, 300 + i * 50));
  libraryDb([a, b, c]);
  addPl("p0", 1, "List", 0);
  addSong("p0", "1000", 1); addSong("p0", "1001", 2);   // 1002 is in no playlist
  withDb((db) => {
    db.exec("CREATE TABLE djmdCue (ID, ContentID, Kind, InMsec, OutMsec, rb_local_deleted)");
    const add = db.prepare("INSERT INTO djmdCue VALUES (?, ?, ?, 1000, -1, ?)");
    add.run("q1", "1000", 0, 0); add.run("q2", "1000", 1, 0); add.run("q3", "1000", 9, 0);   // 1000: a memory cue and two hot cues
    add.run("q4", "1001", 2, 1); add.run("q5", "1001", 4, 0);                                 // 1001: a deleted hot cue and a kind DJ HQ does not model
    add.run("q6", "1002", 3, 0);                                                              // 1002: one hot cue
  });
  const before = sha1(dbFile);
  const list = await rbl().op({ op: "list", id: "p0" });
  assert.deepStrictEqual(list.rows.map((r) => [r.content_id, r.cues]), [["1000", 3], ["1001", 0]]);
  const all = await rbl().op({ op: "collection" });
  assert.deepStrictEqual(all.rows.map((r) => [r.content_id, r.cues]), [["1000", 3], ["1001", 0], ["1002", 1]]);
  const none = await rbl().op({ op: "collection", only: "orphans" });
  assert.deepStrictEqual(none.rows.map((r) => [r.content_id, r.cues]), [["1002", 1]]);
  assert.strictEqual(sha1(dbFile), before, "read only");
  // the Keys page's analysis counts the same way (one helper)
  assert.deepStrictEqual([...rb.analysis().map.values()].map((r) => r.cues), [3, 0, 1]);
  // a rekordbox with no cue table: every row says 0
  withDb((db) => db.exec("DROP TABLE djmdCue"));
  assert.deepStrictEqual((await rbl().op({ op: "collection" })).rows.map((r) => r.cues), [0, 0, 0]);
  assert.deepStrictEqual((await rbl().op({ op: "list", id: "p0" })).rows.map((r) => r.cues), [0, 0]);
});

rbTest("a file named in NFD on disk is the file a rekordbox path in NFC names (macOS)", async () => {
  if (process.platform !== "darwin") return;
  const w = await rbWorld("rbl-nfd");
  const nfd = w.file("Café.wav"), nfc = w.file("Café.wav");
  wav24(nfd);
  libraryDb([nfc]);
  addPl("p0", 1, "List", 0);
  addSong("p0", "1000", 1);
  const r = (await rbl().op({ op: "list", id: "p0" })).rows[0];
  assert.ok(r.file, "matched");
  assert.strictEqual(r.file.path.normalize("NFC"), nfc);
  assert.strictEqual(r.exists, true);
});

rbTest("intelligent playlists: a My Tag as its name (a negative id too), a colour, a rule that can't be read", async () => {
  await rbWorld("rbl-smart");
  libraryDb();
  addTag("c1", 1, "Genre", 1); addTag("2147484416", 1, "Peak", 0, "c1");   // -2147482880 as unsigned
  sql("INSERT INTO djmdColor VALUES ('3', 0, 3, 'Green')");
  addPl("s1", 1, "Tags", 4, "root", SMART.tags);
  addPl("s2", 2, "Broken", 4, "root", "<NODE");
  addPl("s3", 3, "None", 4, "root", null);
  const by = Object.fromEntries((await tree()).nodes.map((n) => [n.id, n]));
  assert.deepStrictEqual(by.s1.smart.rules.map((r) => [r.prop, r.tag, r.color]), [["myTag", "Peak", undefined], ["grouping", undefined, "Green"]]);
  assert.deepStrictEqual([by.s2.smart, by.s3.smart], [null, null]);
  sql("DELETE FROM djmdMyTag WHERE ID = '2147484416'");
  sql("UPDATE djmdColor SET ID = '0' WHERE ID = '3'");
  assert.strictEqual((await tree()).nodes.find((n) => n.id === "s1").smart.rules[0].tag, null, "a My Tag that is gone");
});

rbTest("My Tag: categories and values in order, with the tracks each is on", async () => {
  const w = await rbWorld("rbl-tags");
  const a = w.file("a.wav");
  wav24(a);
  libraryDb([a]);
  addTag("c2", 2, "Mood", 1); addTag("c1", 1, "Genre", 1);
  addTag("v2", 2, "Dub", 0, "c1"); addTag("v1", 1, "House", 0, "c1"); addTag("v3", 1, "Dark", 0, "c2"); addTag("lost", 1, "Lost", 0, "nowhere");
  addSongTag("v1", "1000"); addSongTag("v1", "1001"); addSongTag("v3", "1000");
  sql("INSERT INTO djmdSongMyTag (ID, MyTagID, ContentID, TrackNo, rb_local_deleted) VALUES ('d', 'v1', '1002', 1, 1)");
  const v = await tree();
  assert.deepStrictEqual(v.tags.map((c) => [c.name, c.values.map((x) => [x.name, x.n])]), [["Genre", [["House", 2], ["Dub", 0]]], ["Mood", [["Dark", 1]]]]);
  assert.deepStrictEqual(v.missing, []);
});

rbTest("traces of Cloud Library Sync make the library `cloud`, in any of the five tables", async () => {
  await rbWorld("rbl-cloud");
  libraryDb();
  addPl("p0", 1, "List", 0);
  assert.strictEqual((await tree()).cloud, false);
  sql("UPDATE djmdPlaylist SET usn = 5");
  assert.strictEqual((await tree()).cloud, true);
  sql("UPDATE djmdPlaylist SET usn = NULL");
  assert.strictEqual((await tree()).cloud, false);
  sql("INSERT INTO djmdSongMyTag (ID, MyTagID, ContentID, TrackNo, rb_local_synced) VALUES ('s', 'v', '1', 1, 1)");
  assert.strictEqual((await tree()).cloud, true);
});

rbTest("a rekordbox without a table or column the page reads lists it as missing and shows the rest", async () => {
  await rbWorld("rbl-missing");
  libraryDb([], ["djmdMyTag", "djmdSongMyTag", "djmdColor"]);
  addPl("p0", 1, "List", 0);
  const v = await tree();
  assert.deepStrictEqual([v.nodes.map((n) => n.id), v.tags, v.missing], [["p0"], [], ["djmdSongMyTag", "djmdMyTag"]]);
  withDb((db) => db.exec("DROP TABLE djmdSongPlaylist"));
  const w = await tree();
  assert.deepStrictEqual([w.nodes.map((n) => [n.id, n.n]), w.missing.includes("djmdSongPlaylist")], [[["p0", null]], true]);
  assert.deepStrictEqual((await rbl().op({ op: "list", id: "p0" })).rows, []);
  libraryDb([], ["djmdPlaylist"]);
  assert.deepStrictEqual([(await tree()).nodes, (await tree()).missing.includes("djmdPlaylist")], [[], true]);
});

rbTest("no database or one that can't be read answers with its code", async () => {
  await rbWorld("rbl-errors");
  fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  await assert.rejects(tree(), code("rb_db_missing"));
  await assert.rejects(rbl().op({ op: "list", id: "p0" }), code("rb_db_missing"));
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.writeFileSync(dbFile, require("crypto").randomBytes(4096));
  await assert.rejects(tree(), code("rb_db_unreadable"));
  await assert.rejects(rbl().op({ op: "list", id: "p0" }), code("rb_db_unreadable"));
});

rbTest("reading while rekordbox runs works and leaves master.db and the data folder alone", async () => {
  const w = await rbWorld("rbl-running");
  const a = w.file("a.wav");
  wav24(a);
  libraryDb([a]);
  addPl("p0", 1, "List", 0); addSong("p0", "1000", 1);
  addTag("c1", 1, "Genre", 1); addTag("v1", 1, "House", 0, "c1");
  assert.strictEqual(process.env.DJHQ_TEST_RB_RUNNING, "yes");
  const before = sha1(dbFile);
  assert.strictEqual((await tree()).nodes.length, 1);
  assert.strictEqual((await rbl().op({ op: "list", id: "p0" })).rows.length, 1);
  assert.strictEqual(sha1(dbFile), before);
  assert.ok(!fs.existsSync(path.join(w.data, "rekordbox-backups")));
  assert.ok(!fs.existsSync(dbFile + "-wal") && !fs.existsSync(dbFile + "-journal"));
  assert.deepStrictEqual(queue(), EMPTY);
});

rbTest("a change only in master.db-wal shows at the next read, and a read from DJ HQ's copy says so", async () => {
  const w = await rbWorld("rbl-wal");
  libraryDb();
  addPl("p0", 1, "List", 0);
  const writer = new Driver(dbFile);
  try {
    rb.applyKey(writer);
    writer.pragma("journal_mode = WAL");
    assert.deepStrictEqual((await tree()).nodes.map((n) => n.id), ["p0"]);
    writer.prepare("INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted) VALUES ('p1', 2, 'Fresh', 0, 'root', 0)").run();
    assert.ok(fs.existsSync(dbFile + "-wal") && fs.statSync(dbFile + "-wal").size > 0, "the new row is in the WAL");
    assert.deepStrictEqual((await tree()).nodes.map((n) => n.id), ["p0", "p1"]);
    await rb.op({ op: "sync_set", min: 30 });
    rb.syncNow(true);
    const v = await tree();
    assert.deepStrictEqual([v.source, v.nodes.map((n) => n.id)], ["copy", ["p0", "p1"]]);
    assert.ok(Math.abs(v.at - Date.now()) < 60000);
  } finally {
    await rb.op({ op: "sync_set", min: 0 });
    writer.close();
  }
  assert.strictEqual((await tree()).source, "live");
});

rbTest("tracks in no playlist: a normal playlist is a membership, an intelligent one, rekordbox's own lists and deleted rows are not", async () => {
  const w = await rbWorld("rbl-orphans");
  const f = ["a", "b", "c", "d", "e", "f"].map((n) => { const p = w.file(n + ".wav"); wav24(p); return p; });
  libraryDb([...f, path.join(w.music, "gone.wav")]);   // IDs 1000 to 1006
  addPl("p0", 1, "Normal", 0); addPl("s1", 2, "Smart", 4, "root", SMART.tempo); addPl("200000", 3, "Own list", 0); addPl("dead", 4, "Deleted list", 0, "root", null, 1);
  addSong("p0", "1000", 1);            // 1000: in a normal playlist
  addSong("s1", "1001", 1);            // 1001: only in an intelligent one
  addSong("200000", "1002", 1);        // 1002: only in rekordbox's own list
  addSong("dead", "1005", 1);          // 1005: only in a deleted playlist
  sql("INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, rb_local_deleted) VALUES ('gone', 'p0', '1004', 2, 1)");   // 1004: its song row is deleted
  sql("UPDATE djmdContent SET rb_local_deleted = 1 WHERE ID = '1006'");   // 1006: deleted from the collection
  // 1003 is in none
  assert.strictEqual(process.env.DJHQ_TEST_RB_RUNNING, "yes", "reads work while rekordbox runs");
  const before = sha1(dbFile);
  const v = await tree();
  assert.deepStrictEqual(v.collection, { n: 6, orphans: 5 });
  const none = await rbl().op({ op: "collection", only: "orphans" });
  assert.strictEqual(none.id, "*none");
  assert.deepStrictEqual(none.rows.map((r) => [r.content_id, r.in_pl]), [["1001", 0], ["1002", 0], ["1003", 0], ["1004", 0], ["1005", 0]]);
  const all = await rbl().op({ op: "collection" });
  assert.strictEqual(all.id, "*all");
  assert.deepStrictEqual(all.rows.map((r) => [r.content_id, r.in_pl]), [["1000", 1], ["1001", 0], ["1002", 0], ["1003", 0], ["1004", 0], ["1005", 0]]);
  assert.deepStrictEqual(all.rows.map((r) => r.no), [1, 2, 3, 4, 5, 6]);
  assert.deepStrictEqual(all.rows.map((r) => !!r.file), [true, true, true, true, true, true]);
  assert.strictEqual(sha1(dbFile), before);
  // a track in two playlists counts two; one more normal playlist takes a track out of "in no playlist"
  addPl("p1", 5, "Second", 0); addSong("p1", "1000", 1); addSong("p1", "1003", 2);
  assert.strictEqual((await rbl().op({ op: "collection" })).rows.find((r) => r.content_id === "1000").in_pl, 2);
  assert.deepStrictEqual((await tree()).collection, { n: 6, orphans: 4 });
  assert.ok(!(await rbl().op({ op: "collection", only: "orphans" })).rows.some((r) => r.content_id === "1003"));
  // the tables that say who is where are not there: the count is not known, and nobody is called an orphan
  withDb((db) => db.exec("DROP TABLE djmdSongPlaylist"));
  assert.deepStrictEqual((await tree()).collection, { n: 6, orphans: null });
  assert.deepStrictEqual((await rbl().op({ op: "collection", only: "orphans" })).rows, []);
  assert.strictEqual((await rbl().op({ op: "collection" })).rows.length, 6);
});

rbTest("the list answer names the song rows and their order, the tree names its nodes, and the tree says whether editing could work", async () => {
  const w = await rbWorld("rbl-ver");
  const a = w.file("a.wav");
  wav24(a);
  libraryDb([a]);
  addPl("p0", 1, "List", 0);
  addSong("p0", "1000", 2, "s-b"); addSong("p0", "1001", 1, "s-a");
  const one = await rbl().op({ op: "list", id: "p0" });
  assert.deepStrictEqual(one.rows.map((r) => r.sid), ["s-a", "s-b"]);
  assert.match(one.ver, /^[0-9a-f]{40}$/);
  assert.strictEqual((await rbl().op({ op: "list", id: "p0" })).ver, one.ver, "the same rows, the same name");
  sql("UPDATE djmdSongPlaylist SET TrackNo = 3 WHERE ID = 's-a'");
  const two = await rbl().op({ op: "list", id: "p0" });
  assert.deepStrictEqual(two.rows.map((r) => r.sid), ["s-b", "s-a"]);
  assert.notStrictEqual(two.ver, one.ver);
  assert.strictEqual((await rbl().op({ op: "list", id: "none" })).rows.length, 0);
  const t1 = await tree();
  assert.match(t1.ver, /^[0-9a-f]{40}$/);
  assert.deepStrictEqual(t1.edit, { on: true, cloud: false, schema: false }, "the made-up playlist tables lack columns the write needs");
  sql("UPDATE djmdPlaylist SET Name = 'Renamed'");
  const t2 = await tree();
  assert.notStrictEqual(t2.ver, t1.ver);
  sql("UPDATE djmdPlaylist SET Name = 'List'");
  assert.strictEqual((await tree()).ver, t1.ver, "the name is of the content, not of when it was read");
  await rb.op({ op: "set", on: false });
  assert.strictEqual((await tree()).edit.on, false);
});

// ======================= the rekordbox page: editing the playlists =======================

/* A made-up master.db with the full columns of the playlist tables, and a made-up masterPlaylists6.xml next to it: one
   folder with two playlists, a loose playlist that has no node in the file, an intelligent one, one of rekordbox's own
   lists, an empty folder, and a node of the other library type that DJ HQ must never touch. Every test asserts first
   that the database is in the temp folder. */
const TECH = "rb_data_status, rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn, created_at, updated_at";
const xmlFile = path.join(path.dirname(dbFile), "masterPlaylists6.xml");
const XML0 = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0" Extra="kept">
  <PRODUCT Name="rekordbox" Version="7.0.0" Company="made up"/>
  <PLAYLISTS>
    <NODE Id="65" ParentId="0" Attribute="1" Timestamp="1700000000001" Lib_Type="0" CheckType="0" Unknown="x"/>
    <NODE Id="66" ParentId="65" Attribute="0" Timestamp="1700000000002" Lib_Type="0" CheckType="0"/>
    <NODE Id="67" ParentId="65" Attribute="0" Timestamp="1700000000003" Lib_Type="0" CheckType="0"/>
    <NODE Id="C8" ParentId="0" Attribute="0" Timestamp="1700000000009" Lib_Type="1" CheckType="0"/>
    <NODE Id="6A" ParentId="0" Attribute="1" Timestamp="1700000000010" Lib_Type="0" CheckType="0"/>
  </PLAYLISTS>
</DJ_PLAYLISTS>
`;
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RBTIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \+00:00$/;
function playlistDb(w, xml = XML0) {
  assert.ok(path.resolve(rb.masterDbPath()).startsWith(path.resolve(os.tmpdir()) + path.sep), "the made-up database is in the temp folder");
  masterDb(["a", "b", "c", "d", "e", "f"].map((n) => path.join(w.music, n + ".wav")));   // contents 1000 to 1005; the files need not exist
  withDb((db) => db.exec(`CREATE TABLE djmdPlaylist (ID, Seq, Name, ImagePath, Attribute, ParentID, SmartList, UUID, ${TECH});
    CREATE TABLE djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, UUID, ${TECH});`));
  if (xml == null) { try { fs.unlinkSync(xmlFile); } catch { /* none */ } } else fs.writeFileSync(xmlFile, xml);
  const pl = (id, seq, name, attr, parent = "root", smart = null) => sql(`INSERT INTO djmdPlaylist VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')`, id, seq, name, attr, parent, smart, "pu-" + id);
  const sg = (pid, cid, no) => sql(`INSERT INTO djmdSongPlaylist VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')`, `s-${pid}-${cid}`, pid, cid, no, `su-${pid}-${cid}`);
  pl("101", 1, "Sets", 1); pl("102", 1, "Warm", 0, "101"); pl("103", 2, "Peak", 0, "101"); pl("104", 2, "Loose", 0); pl("105", 3, "Smart", 4, "root", SMART.tempo);
  pl("100000", 4, "Trending", 0); pl("106", 5, "Empty", 1);
  for (const [i, c] of ["1000", "1001", "1002"].entries()) sg("102", c, i + 1);
  sg("103", "1003", 1); sg("104", "1000", 1); sg("100000", "1005", 1);
}
const tables = () => withDb((db) => ({ pl: db.prepare("SELECT * FROM djmdPlaylist ORDER BY ID").all(), sp: db.prepare("SELECT * FROM djmdSongPlaylist ORDER BY ID").all(), reg: Number(db.prepare("SELECT int_1 FROM agentRegistry").get().int_1) }));
const xmlNow = () => fs.readFileSync(xmlFile, "utf8");
const noTech = (rows) => rows.map(({ rb_local_usn, updated_at, ...x }) => x);   // what Undo gives back exactly
const order = (pid) => withDb((db) => db.prepare("SELECT ContentID FROM djmdSongPlaylist WHERE PlaylistID = ? AND rb_local_deleted = 0 ORDER BY TrackNo").all(pid).map((r) => r.ContentID));
const seqs = (parent) => withDb((db) => db.prepare("SELECT ID, Seq FROM djmdPlaylist WHERE ParentID = ? AND rb_local_deleted = 0 ORDER BY Seq").all(parent).map((r) => r.ID + ":" + r.Seq));
const quickCheck = () => withDb((db) => db.prepare("PRAGMA quick_check").all().map((r) => r.quick_check));
const listVer = async (id) => (await rbl().op({ op: "list", id })).ver;
const sidsOf = async (id) => (await rbl().op({ op: "list", id })).rows.map((r) => r.sid);
/** one edit with rekordbox closed for it */
async function edit(body) { closed(); try { return await rbl().edit(body); } finally { opened(); } }
const lines = () => (core.STATE.history && core.STATE.history["rb:lib"]) || [];
/** the tree's `ver` for a tree edit and the list's for a list edit, read now */
const withVer = async (body) => ({ ...body, ver: ["add", "remove", "reorder"].includes(body.op) ? await listVer(body.id) : (await tree()).ver });
const doEdit = async (body) => edit(await withVer(body));
async function undoLast() {
  const e = lines()[lines().length - 1];
  closed();
  try { return await core.historyUndo({ refs: [{ key: "rb:lib", at: e.at }] }); } finally { opened(); }
}
/** a state of everything an edit may touch, for "nothing was changed" */
const snapshot = () => ({ db: sha1(dbFile), xml: fs.existsSync(xmlFile) ? sha1(xmlFile) : null, lines: lines().length });
const stampOf = (xml, hex) => new RegExp(`Id="${hex}"[^>]*Timestamp="(\\d+)"`).exec(xml)[1];
const backups = (w) => { try { return fs.readdirSync(path.join(w.data, "rekordbox-backups")); } catch { return []; } };

rbTest("adding tracks: at a place, the ones already there and unknown ones skipped, numbered 1 to n, one update number, the file's node stamped", async () => {
  const w = await rbWorld("pl-add");
  playlistDb(w);
  const before = tables(), t0 = Date.now();
  const r = await doEdit({ op: "add", id: "102", content_ids: ["1003", "1000", "1003", "9999", "1004"], at: 1 });
  assert.deepStrictEqual([r.added, r.skipped, r.unchanged], [2, 3, undefined]);
  assert.deepStrictEqual(order("102"), ["1000", "1003", "1004", "1001", "1002"]);
  assert.deepStrictEqual(r.list.rows.map((x) => x.content_id), ["1000", "1003", "1004", "1001", "1002"]);
  assert.strictEqual(r.list.ver, await listVer("102"));
  assert.strictEqual(r.ver, (await tree()).ver);
  assert.strictEqual(r.nodes.find((n) => n.id === "102").n, 5);
  const now = tables();
  assert.strictEqual(now.reg, before.reg + 1, "one update number for the whole action");
  const fresh = now.sp.filter((x) => !before.sp.some((y) => y.ID === x.ID));
  assert.strictEqual(fresh.length, 2);
  for (const x of fresh) {
    assert.match(x.ID, UUID4); assert.match(x.UUID, UUID4); assert.notStrictEqual(x.ID, x.UUID);
    assert.deepStrictEqual([x.PlaylistID, x.rb_data_status, x.rb_local_data_status, x.rb_local_deleted, x.rb_local_synced, x.usn, x.rb_local_usn], ["102", 0, 0, 0, 0, null, before.reg + 1]);
    assert.match(x.created_at, RBTIME); assert.strictEqual(x.created_at, x.updated_at);
    assert.ok(Date.parse(x.created_at.replace(" +00:00", "Z").replace(" ", "T")) >= t0 - 1000);
  }
  const moved = now.sp.filter((x) => before.sp.some((y) => y.ID === x.ID && y.TrackNo !== x.TrackNo));
  assert.deepStrictEqual(moved.map((x) => x.ContentID).sort(), ["1001", "1002"]);
  for (const x of moved) { assert.strictEqual(x.rb_local_usn, before.reg + 1); assert.match(x.updated_at, RBTIME); assert.notStrictEqual(x.updated_at, "2026-01-01 00:00:00.000 +00:00"); }
  const kept = now.sp.filter((x) => !fresh.includes(x) && !moved.includes(x));
  assert.deepStrictEqual(kept, before.sp.filter((x) => kept.some((y) => y.ID === x.ID)), "the other song rows are identical in every column");
  assert.deepStrictEqual(now.pl, before.pl, "the playlist row itself is not touched when only its tracks change");
  // the file: only the playlist's node has a new stamp
  const xml = xmlNow(), stamp = stampOf(xml, "66");
  assert.ok(Number(stamp) >= t0 && Number(stamp) <= Date.now());
  assert.strictEqual(xml, XML0.replace("1700000000002", stamp));
  const line = lines();
  assert.deepStrictEqual([line.length, line[0].kind, line[0].vars], [1, "rb_pl_add", { n: 2, name: "Warm" }]);
  assert.deepStrictEqual(r.undo, [{ key: "rb:lib", at: line[0].at }]);
  assert.deepStrictEqual(quickCheck(), ["ok"]);
  // at the end, and into a playlist that has no node in the file (the file stays as it was)
  const xml1 = xmlNow();
  await doEdit({ op: "add", id: "104", content_ids: ["1002"] });
  assert.deepStrictEqual(order("104"), ["1000", "1002"]);
  assert.strictEqual(xmlNow(), xml1);
  // only tracks already there: nothing to do, no line
  const s = snapshot();
  const none = await doEdit({ op: "add", id: "104", content_ids: ["1000", "1002"] });
  assert.deepStrictEqual([none.unchanged, none.skipped, none.undo], [true, 2, undefined]);
  assert.deepStrictEqual(snapshot(), s);
  assert.strictEqual(tables().reg, now.reg + 1);
});

rbTest("removing tracks: their song rows are deleted, the rest numbered 1 to n, one line", async () => {
  const w = await rbWorld("pl-remove");
  playlistDb(w);
  const before = tables();
  const sids = await sidsOf("102");
  const r = await doEdit({ op: "remove", id: "102", sids: [sids[0], sids[2], "not-a-row"] });
  assert.deepStrictEqual(order("102"), ["1001"]);
  assert.deepStrictEqual(tables().sp.filter((x) => x.PlaylistID === "102").map((x) => [x.ContentID, x.TrackNo, x.rb_local_usn]), [["1001", 1, before.reg + 1]]);
  assert.strictEqual(tables().sp.length, before.sp.length - 2, "real DELETEs");
  assert.deepStrictEqual(r.list.rows.map((x) => x.content_id), ["1001"]);
  assert.deepStrictEqual([lines()[0].kind, lines()[0].vars], ["rb_pl_remove", { n: 2, name: "Warm" }]);
  const s = snapshot();
  const none = await doEdit({ op: "remove", id: "102", sids: ["not-a-row"] });
  assert.strictEqual(none.unchanged, true);
  assert.deepStrictEqual(snapshot(), s);
  await assert.rejects(doEdit({ op: "remove", id: "102", sids: [] }), code("bad_request"));
});

rbTest("reordering: a permutation of the song rows, only the rows that moved are touched; the same order changes nothing", async () => {
  const w = await rbWorld("pl-reorder");
  playlistDb(w);
  const before = tables(), sids = await sidsOf("102");
  const r = await doEdit({ op: "reorder", id: "102", order: [sids[2], sids[0], sids[1]] });
  assert.deepStrictEqual(order("102"), ["1002", "1000", "1001"]);
  assert.deepStrictEqual(r.list.rows.map((x) => x.sid), [sids[2], sids[0], sids[1]]);
  assert.strictEqual(tables().reg, before.reg + 1);
  assert.deepStrictEqual(lines().map((l) => l.kind), ["rb_pl_reorder"]);
  const s = snapshot();
  const same = await doEdit({ op: "reorder", id: "102", order: [sids[2], sids[0], sids[1]] });
  assert.strictEqual(same.unchanged, true);
  assert.deepStrictEqual(snapshot(), s);
  for (const bad of [[sids[0]], [sids[0], sids[0], sids[1]], [sids[0], sids[1], "x"], "no"])
    await assert.rejects(doEdit({ op: "reorder", id: "102", order: bad }), code("bad_request"));
  assert.deepStrictEqual(snapshot(), s);
});

rbTest("creating a playlist or a folder: its row, its place among the siblings (numbered 1 to n) and its node in the file", async () => {
  const w = await rbWorld("pl-create");
  playlistDb(w);
  const before = tables(), t0 = Date.now();
  const r = await doEdit({ op: "create", parent: "root", name: "  Fresh  ", folder: false, at: 1 });
  const row = tables().pl.find((x) => x.Name === "Fresh");
  assert.match(row.ID, /^\d+$/); assert.ok(Number(row.ID) >= 100);
  assert.match(row.UUID, UUID4);
  assert.deepStrictEqual([row.ImagePath, row.SmartList, row.Attribute, row.ParentID, row.Seq, row.rb_data_status, row.rb_local_data_status, row.rb_local_deleted, row.rb_local_synced, row.usn, row.rb_local_usn],
    [null, null, 0, "root", 2, 0, 0, 0, 0, null, before.reg + 1]);
  assert.match(row.created_at, RBTIME); assert.strictEqual(row.created_at, row.updated_at);
  assert.deepStrictEqual(seqs("root"), ["101:1", row.ID + ":2", "104:3", "105:4", "100000:5", "106:6"]);
  assert.strictEqual(tables().reg, before.reg + 1);
  const moved = tables().pl.filter((x) => before.pl.some((y) => y.ID === x.ID && y.Seq !== x.Seq));
  assert.deepStrictEqual(moved.map((x) => x.ID).sort(), ["100000", "104", "105", "106"]);
  for (const x of moved) assert.strictEqual(x.rb_local_usn, before.reg + 1);
  assert.deepStrictEqual(r.nodes.find((n) => n.id === row.ID).kind, "playlist");
  const xml = xmlNow(), hex = Number(row.ID).toString(16).toUpperCase();
  const m = new RegExp(`^\\s*(<NODE Id="${hex}" ParentId="0" Attribute="0" Timestamp="(\\d+)" Lib_Type="0" CheckType="0"/>)$`, "m").exec(xml);
  assert.ok(m && Number(m[2]) >= t0, "the new node is in the file");
  assert.strictEqual(xml.replace(/\n    <NODE Id="[0-9A-F]+" ParentId="0" Attribute="0" Timestamp="\d+" Lib_Type="0" CheckType="0"\/>(?=\n  <\/PLAYLISTS>)/, ""), XML0.replace("</PLAYLISTS>", "</PLAYLISTS>"), "every other byte is as it was, the node comes before the closing tag");
  assert.ok(xml.indexOf(m[1]) < xml.indexOf("</PLAYLISTS>"));
  // a folder inside a folder, at the end
  await doEdit({ op: "create", parent: "101", name: "Inner", folder: true });
  const inner = tables().pl.find((x) => x.Name === "Inner");
  assert.deepStrictEqual([inner.Attribute, inner.ParentID, inner.Seq], [1, "101", 3]);
  assert.match(xmlNow(), new RegExp(`Id="${Number(inner.ID).toString(16).toUpperCase()}" ParentId="65" Attribute="1"`));
  // the name of a playlist may be a folder's, not another playlist's
  await doEdit({ op: "create", parent: "root", name: "Loose", folder: true });
  await assert.rejects(doEdit({ op: "create", parent: "root", name: "Loose", folder: false }), code("rb_pl_name_taken"));
  assert.deepStrictEqual(lines().map((l) => [l.kind, l.vars.name]), [["rb_pl_create", "Fresh"], ["rb_pl_create", "Inner"], ["rb_pl_create", "Loose"]]);
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("renaming: the name, the row's update number, the node's stamp; the same name changes nothing", async () => {
  const w = await rbWorld("pl-rename");
  playlistDb(w);
  const before = tables();
  const r = await doEdit({ op: "rename", id: "103", name: " Peak time " });
  const row = tables().pl.find((x) => x.ID === "103");
  assert.deepStrictEqual([row.Name, row.rb_local_usn, r.nodes.find((n) => n.id === "103").name], ["Peak time", before.reg + 1, "Peak time"]);
  assert.notStrictEqual(row.updated_at, "2026-01-01 00:00:00.000 +00:00");
  assert.strictEqual(xmlNow(), XML0.replace("1700000000003", stampOf(xmlNow(), "67")));
  assert.deepStrictEqual([lines()[0].kind, lines()[0].vars], ["rb_pl_rename", { n: 1, name: "Peak time" }]);
  const s = snapshot();
  assert.strictEqual((await doEdit({ op: "rename", id: "103", name: "Peak time" })).unchanged, true);
  assert.deepStrictEqual(snapshot(), s);
  await assert.rejects(doEdit({ op: "rename", id: "103", name: "Warm" }), code("rb_pl_name_taken"));
  await doEdit({ op: "rename", id: "103", name: "Sets" });   // a playlist may be named like a folder
  assert.strictEqual(tables().pl.find((x) => x.ID === "103").Name, "Sets");
});

rbTest("moving a playlist or a folder: its parent and place, both levels numbered 1 to n, the node's parent in the file", async () => {
  const w = await rbWorld("pl-move");
  playlistDb(w);
  const before = tables();
  await doEdit({ op: "move", id: "104", parent: "101", at: 1 });
  assert.deepStrictEqual(seqs("101"), ["102:1", "104:2", "103:3"]);
  assert.deepStrictEqual(seqs("root"), ["101:1", "105:2", "100000:3", "106:4"], "the old level is closed up");
  assert.strictEqual(tables().pl.find((x) => x.ID === "104").rb_local_usn, before.reg + 1);
  assert.strictEqual(tables().reg, before.reg + 1);
  assert.strictEqual(xmlNow(), XML0, "104 has no node in the file, so none is made (nothing else changed)");
  await doEdit({ op: "move", id: "103", parent: "root", at: 0 });
  assert.deepStrictEqual(seqs("root"), ["103:1", "101:2", "105:3", "100000:4", "106:5"]);
  assert.match(xmlNow(), /Id="67" ParentId="0" Attribute="0"/);
  assert.strictEqual(xmlNow().replace(/(Id="67"[^>]*Timestamp=")\d+/, "$11700000000003").replace('Id="67" ParentId="0"', 'Id="67" ParentId="65"'), XML0);
  // a folder into another folder (it takes its playlists along), the same place changes nothing
  await doEdit({ op: "move", id: "106", parent: "101" });
  assert.deepStrictEqual(seqs("101"), ["102:1", "104:2", "106:3"]);
  const s = snapshot();
  assert.strictEqual((await doEdit({ op: "move", id: "106", parent: "101", at: 2 })).unchanged, true);
  assert.deepStrictEqual(snapshot(), s);
  // within a level: before the first
  await doEdit({ op: "move", id: "106", parent: "101", at: 0 });
  assert.deepStrictEqual(seqs("101"), ["106:1", "102:2", "104:3"]);
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("deleting: a playlist with its song rows, a folder with everything below it, the siblings closed up, the file's nodes removed (another library's node stays)", async () => {
  const w = await rbWorld("pl-delete");
  playlistDb(w);
  const before = tables();
  await doEdit({ op: "delete", id: "104" });
  assert.ok(!tables().pl.some((x) => x.ID === "104") && !tables().sp.some((x) => x.PlaylistID === "104"));
  assert.deepStrictEqual(seqs("root"), ["101:1", "105:2", "100000:3", "106:4"]);
  assert.deepStrictEqual([lines()[0].kind, lines()[0].vars], ["rb_pl_delete", { n: 0, name: "Loose" }]);
  assert.strictEqual(xmlNow(), XML0);
  const r = await doEdit({ op: "delete", id: "101" });
  assert.deepStrictEqual(tables().pl.map((x) => x.ID), ["100000", "105", "106"]);
  assert.ok(tables().sp.every((x) => x.PlaylistID === "100000"), "the song rows of the whole subtree went");
  assert.deepStrictEqual(seqs("root"), ["105:1", "100000:2", "106:3"]);
  assert.strictEqual(r.nodes.length, 3);
  assert.deepStrictEqual(lines()[1].vars, { n: 2, name: "Sets" });
  assert.strictEqual(xmlNow(), XML0.replace(/    <NODE Id="(65|66|67)"[^\n]*\n/g, ""), "the three nodes of the folder are gone, the node of the other library and the rest stay");
  assert.ok(/Lib_Type="1"/.test(xmlNow()));
  assert.strictEqual(tables().reg, before.reg + 2);
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("another library type's node with the Id of a playlist is never touched: rename, delete and Undo", async () => {
  const w = await rbWorld("pl-xml-lib");
  // nodes of library type 1 with the Ids of Peak (67) and Warm (66), before their nodes; Peak's own node says no type
  const others = [`<NODE Id="67" ParentId="0" Attribute="0" Timestamp="1700000000042" Lib_Type="1" CheckType="0"/>`,
    `<NODE Id="66" ParentId="0" Attribute="0" Timestamp="1700000000043" Lib_Type="1" CheckType="0"/>`];
  const xml0 = XML0.replace("<PLAYLISTS>", "<PLAYLISTS>" + others.map((x) => "\n    " + x).join(""))
    .replace(`Timestamp="1700000000003" Lib_Type="0"`, `Timestamp="1700000000003"`);
  playlistDb(w, xml0);
  const kept = (why) => { for (const x of others) assert.ok(xmlNow().includes("\n    " + x + "\n"), why + ": " + x); };
  const undone = async (why) => {
    const v = await undoLast();
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [1, []], why);
    assert.strictEqual(xmlNow(), xml0, why + ": the file is as before, byte for byte");
  };
  await doEdit({ op: "rename", id: "103", name: "Mine" });
  kept("renamed");
  const stamped = stampOf(xmlNow().replace(others[0], ""), "67");
  assert.notStrictEqual(stamped, "1700000000003", "the collection's node is the one stamped");
  assert.strictEqual(xmlNow(), xml0.replace("1700000000003", stamped));
  await undone("the rename undone");
  await doEdit({ op: "delete", id: "103" });
  kept("deleted");
  assert.strictEqual(xmlNow(), xml0.replace(/    <NODE Id="67" ParentId="65"[^\n]*\n/, ""), "the collection's node went");
  await undone("the delete undone");
  await doEdit({ op: "delete", id: "101" });
  kept("the folder deleted");
  await undone("the folder's delete undone");
});

rbTest("Undo of each edit puts back every column but the update number and time, and the file byte for byte", async () => {
  const w = await rbWorld("pl-undo");
  playlistDb(w);
  const sids = await sidsOf("102");
  const edits = [
    { op: "add", id: "102", content_ids: ["1003", "1004"], at: 0 },
    { op: "remove", id: "102", sids: [sids[0], sids[1]] },
    { op: "reorder", id: "102", order: [sids[2], sids[1], sids[0]] },
    { op: "create", parent: "101", name: "Fresh", folder: false, at: 0 },
    { op: "rename", id: "102", name: "Renamed" },
    { op: "move", id: "104", parent: "101", at: 0 },
    { op: "move", id: "103", parent: "root", at: 0 },
    { op: "delete", id: "101" },
    { op: "delete", id: "104" },
  ];
  for (const body of edits) {
    const before = tables(), xml = xmlNow();
    const r = await doEdit(body);
    assert.ok(r.undo, body.op);
    assert.notDeepStrictEqual(noTech(tables().pl).concat(noTech(tables().sp)), noTech(before.pl).concat(noTech(before.sp)), body.op + " changed something");
    const v = await undoLast();
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [1, []], body.op);
    assert.deepStrictEqual(noTech(tables().pl), noTech(before.pl), body.op + ": playlists");
    assert.deepStrictEqual(noTech(tables().sp), noTech(before.sp), body.op + ": song rows");
    assert.strictEqual(xmlNow(), xml, body.op + ": the file");
    assert.ok(tables().reg > before.reg, "an undo is a change, under a new update number");
    assert.ok(lines()[lines().length - 1].undone, "the line is marked");
    assert.deepStrictEqual(quickCheck(), ["ok"]);
    // the restored rows carry the new number and a new time, which is what rekordbox's sync would see
    for (const x of tables().pl.concat(tables().sp)) assert.match(x.updated_at, /^\d{4}/);
  }
});

rbTest("Undo is refused, and nothing changes, when rekordbox changed what the edit touched since", async () => {
  const w = await rbWorld("pl-undo-changed");
  playlistDb(w);
  const undone = async () => { const v = await undoLast(); return [v.undo_report.done, v.undo_report.error_items.map((x) => x.code)]; };
  // a track added in rekordbox to the same playlist
  await doEdit({ op: "add", id: "102", content_ids: ["1003"] });
  sql("INSERT INTO djmdSongPlaylist VALUES ('x1', '102', '1004', 5, 'xu', 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')");
  let s = snapshot();
  assert.deepStrictEqual(await undone(), [0, ["undo_pl_changed"]]);
  assert.deepStrictEqual(snapshot(), s);
  sql("DELETE FROM djmdSongPlaylist WHERE ID = 'x1'");
  // a row the edit inserted changed in rekordbox
  sql("UPDATE djmdSongPlaylist SET ContentID = '1005' WHERE ContentID = '1003' AND PlaylistID = '102'");
  assert.deepStrictEqual(await undone(), [0, ["undo_pl_changed"]]);
  sql("UPDATE djmdSongPlaylist SET ContentID = '1003' WHERE ContentID = '1005' AND PlaylistID = '102'");
  assert.deepStrictEqual(await undone(), [1, []], "restored, it can be undone");
  // a deleted playlist that is there again
  await doEdit({ op: "delete", id: "104" });
  sql("INSERT INTO djmdPlaylist VALUES ('104', 9, 'Again', NULL, 0, 'root', NULL, 'pu', 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')");
  s = snapshot();
  assert.deepStrictEqual(await undone(), [0, ["undo_pl_changed"]]);
  assert.deepStrictEqual(snapshot(), s);
  sql("DELETE FROM djmdPlaylist WHERE ID = '104'");
  // a rename undone after the name was changed in rekordbox; the file's node changed in rekordbox
  await doEdit({ op: "rename", id: "103", name: "Mine" });
  sql("UPDATE djmdPlaylist SET Name = 'Theirs' WHERE ID = '103'");
  assert.deepStrictEqual(await undone(), [0, ["undo_pl_changed"]]);
  sql("UPDATE djmdPlaylist SET Name = 'Mine' WHERE ID = '103'");
  fs.writeFileSync(xmlFile, xmlNow().replace(/(Id="67"[^>]*Timestamp=")\d+/, "$11"));
  s = snapshot();
  assert.deepStrictEqual(await undone(), [0, ["undo_pl_changed"]]);
  assert.deepStrictEqual(snapshot(), s);
  // a later edit has to be undone first (the history's own rule)
  fs.writeFileSync(xmlFile, XML0);
});

rbTest("Undo is refused while it would leave a folder or a playlist without what holds it", async () => {
  const w = await rbWorld("pl-undo-orphan");
  playlistDb(w);
  const undone = async () => { const v = await undoLast(); return [v.undo_report.done, v.undo_report.error_items.map((x) => x.code)]; };
  const refused = async (why) => {
    const s = snapshot();
    assert.deepStrictEqual(await undone(), [0, ["undo_pl_changed"]], why);
    assert.deepStrictEqual(snapshot(), s, why + ": the database and the file stay");
  };
  const t = "0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00'";
  const playlist = (id, parent, attr = 0) => sql(`INSERT INTO djmdPlaylist VALUES ('${id}', 1, 'In rekordbox ${id}', NULL, ${attr}, '${parent}', NULL, 'u-${id}', ${t})`);
  const song = (id, pid) => sql(`INSERT INTO djmdSongPlaylist VALUES ('${id}', '${pid}', '1004', 1, 'u-${id}', ${t})`);
  const drop = (table, id) => sql(`DELETE FROM ${table} WHERE ID = '${id}'`);
  const made = (name) => tables().pl.find((x) => x.Name === name).ID;

  // a folder made here, with a playlist added inside it in rekordbox since
  await doEdit({ op: "create", parent: "root", name: "New folder", folder: true });
  playlist("900", made("New folder"));
  await refused("a folder that holds a playlist now");
  drop("djmdPlaylist", "900");
  assert.deepStrictEqual(await undone(), [1, []], "empty again, it can be undone");
  // a playlist made here, with a track added to it in rekordbox since
  await doEdit({ op: "create", parent: "101", name: "New list", folder: false });
  song("x9", made("New list"));
  await refused("a playlist that holds a track now");
  drop("djmdSongPlaylist", "x9");
  assert.deepStrictEqual(await undone(), [1, []]);
  // the folder a deleted playlist was in, and its only one, is gone
  playlist("901", "106");
  await doEdit({ op: "delete", id: "901" });
  sql("UPDATE djmdPlaylist SET rb_local_deleted = 1 WHERE ID = '106'");
  await refused("the folder of a deleted playlist is gone");
  sql("UPDATE djmdPlaylist SET rb_local_deleted = 0 WHERE ID = '106'");
  assert.deepStrictEqual(await undone(), [1, []]);
  // the folder a moved playlist came from, and left empty, is gone
  await doEdit({ op: "move", id: "901", parent: "root" });
  sql("UPDATE djmdPlaylist SET rb_local_deleted = 1 WHERE ID = '106'");
  await refused("the folder a playlist was moved out of is gone");
  sql("UPDATE djmdPlaylist SET rb_local_deleted = 0 WHERE ID = '106'");
  assert.deepStrictEqual(await undone(), [1, []]);
  // the playlist whose every track was removed is gone
  await doEdit({ op: "remove", id: "103", sids: await sidsOf("103") });
  sql("UPDATE djmdPlaylist SET rb_local_deleted = 1 WHERE ID = '103'");
  await refused("the playlist of the removed tracks is gone");
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("every guard refuses before anything is written: master.db, the file and the history stay as they were, and no backup is taken", async () => {
  const w = await rbWorld("pl-guards");
  playlistDb(w);
  const s = snapshot();
  const refused = async (body, c, how = doEdit) => {
    await assert.rejects(how(body), code(c), c + " for " + JSON.stringify(body));
    assert.deepStrictEqual(snapshot(), s, c);
    assert.deepStrictEqual(backups(w), [], c + ": no backup");
  };
  const ver = (await tree()).ver, lv = await listVer("102");
  // the connection and rekordbox
  await rb.op({ op: "set", on: false });
  await refused({ op: "rename", id: "103", name: "X" }, "rb_off");
  await rb.op({ op: "set", on: true });
  await refused({ op: "rename", id: "103", name: "X" }, "rb_running", (b) => rbl().edit({ ...b, ver }));
  process.env.DJHQ_TEST_RB_RUNNING = "unknown";
  await refused({ op: "rename", id: "103", name: "X" }, "rb_check_failed", (b) => rbl().edit({ ...b, ver }));
  opened();
  // the schema and the cloud
  const mod = (text) => { sql(text); Object.assign(s, snapshot()); };
  mod("ALTER TABLE djmdPlaylist RENAME COLUMN UUID TO Uuid");
  await refused({ op: "rename", id: "103", name: "X" }, "rb_schema_changed");
  mod("ALTER TABLE djmdPlaylist RENAME COLUMN Uuid TO UUID");
  mod("DELETE FROM agentRegistry");
  await refused({ op: "rename", id: "103", name: "X" }, "rb_schema_changed");
  mod("INSERT INTO agentRegistry VALUES ('localUpdateCount', 100)");
  mod("UPDATE djmdSongPlaylist SET usn = 7 WHERE ID = 's-103-1003'");
  await refused({ op: "rename", id: "103", name: "X" }, "rb_cloud_sync");
  mod("UPDATE djmdSongPlaylist SET usn = NULL WHERE ID = 's-103-1003'");
  // the view the page drew is not what rekordbox has
  await refused({ op: "rename", id: "103", name: "X", ver: "0".repeat(40) }, "rb_pl_changed", (b) => edit(b));
  await refused({ op: "add", id: "102", content_ids: ["1003"], ver: "0".repeat(40) }, "rb_pl_changed", (b) => edit(b));
  await refused({ op: "rename", id: "103", name: "X" }, "bad_request", (b) => edit(b));
  await refused({ op: "swirl", id: "103", ver }, "bad_request", (b) => edit(b));
  // what may not be changed
  await refused({ op: "add", id: "100000", content_ids: ["1003"] }, "rb_pl_special");
  await refused({ op: "rename", id: "100000", name: "X" }, "rb_pl_special");
  await refused({ op: "delete", id: "100000" }, "rb_pl_special");
  await refused({ op: "add", id: "105", content_ids: ["1003"] }, "rb_pl_smart");
  await refused({ op: "rename", id: "105", name: "X" }, "rb_pl_smart");
  await refused({ op: "move", id: "105", parent: "101" }, "rb_pl_smart");
  await refused({ op: "delete", id: "105" }, "rb_pl_smart");
  await refused({ op: "add", id: "101", content_ids: ["1003"] }, "bad_request");
  await refused({ op: "add", id: "999", content_ids: ["1003"] }, "rb_pl_gone");
  await refused({ op: "rename", id: "999", name: "X" }, "rb_pl_gone");
  await refused({ op: "create", parent: "999", name: "X" }, "rb_pl_gone");
  await refused({ op: "move", id: "104", parent: "999" }, "rb_pl_gone");
  await refused({ op: "create", parent: "102", name: "X" }, "bad_request");
  await refused({ op: "move", id: "104", parent: "103" }, "bad_request");
  await refused({ op: "create", parent: "100000", name: "X" }, "rb_pl_special");
  // names
  for (const name of ["", "   ", "x".repeat(256), "a\nb", "a\u0000b", null, 7])
    await refused({ op: "rename", id: "103", name }, "rb_pl_name_bad");
  await refused({ op: "create", parent: "root", name: "" }, "rb_pl_name_bad");
  await refused({ op: "rename", id: "103", name: "Warm" }, "rb_pl_name_taken");
  await refused({ op: "create", parent: "101", name: "Warm" }, "rb_pl_name_taken");
  sql("UPDATE djmdPlaylist SET Name = 'Warm' WHERE ID = '104'"); Object.assign(s, snapshot());
  await refused({ op: "move", id: "104", parent: "101" }, "rb_pl_name_taken");
  sql("UPDATE djmdPlaylist SET Name = 'Loose' WHERE ID = '104'"); Object.assign(s, snapshot());
  // a folder into itself or below it
  await refused({ op: "move", id: "101", parent: "101" }, "rb_pl_bad_move");
  sql("INSERT INTO djmdPlaylist VALUES ('107', 1, 'Deeper', NULL, 1, '101', NULL, 'pu-107', 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')"); Object.assign(s, snapshot());
  await refused({ op: "move", id: "101", parent: "107" }, "rb_pl_bad_move");
  // a folder that holds one of rekordbox's own lists, or a node of another kind, can't be deleted
  sql("UPDATE djmdPlaylist SET ParentID = '106' WHERE ID = '100000'"); Object.assign(s, snapshot());
  await refused({ op: "delete", id: "106" }, "rb_pl_special");
  sql("UPDATE djmdPlaylist SET ParentID = 'root' WHERE ID = '100000'");
  sql("UPDATE djmdPlaylist SET ParentID = '106', Attribute = 7 WHERE ID = '104'"); Object.assign(s, snapshot());
  await refused({ op: "delete", id: "106" }, "rb_pl_special");
  sql("UPDATE djmdPlaylist SET ParentID = 'root', Attribute = 0 WHERE ID = '104'");
  // a file that is not rekordbox's list of playlists
  fs.writeFileSync(xmlFile, "<DJ_PLAYLISTS><COLLECTION/></DJ_PLAYLISTS>"); Object.assign(s, snapshot());
  await refused({ op: "rename", id: "103", name: "X" }, "rb_pl_xml_unreadable");
  fs.writeFileSync(xmlFile, XML0.replace("</PLAYLISTS>", "<NODE Id=\"1\">x</NODE></PLAYLISTS>")); Object.assign(s, snapshot());
  await refused({ op: "rename", id: "103", name: "X" }, "rb_pl_xml_unreadable");
  assert.ok(lv && ver);
});

/** Restore as Settings sends it: the backup and the database path the status shows */
async function restoreAsShown() {
  const s = await rb.op({ op: "status" });
  return rb.restoreBackup({ backup: s.backup, dbPath: s.db_path });
}

rbTest("the first write of a session takes a backup of master.db and masterPlaylists6.xml together, and Restore brings both back", async () => {
  const w = await rbWorld("pl-backup");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  assert.deepStrictEqual(backups(w), []);
  const db0 = sha1(dbFile), xml0 = sha1(xmlFile);
  await doEdit({ op: "rename", id: "103", name: "One" });
  await doEdit({ op: "rename", id: "103", name: "Two" });
  const files = backups(w);
  assert.deepStrictEqual(files.map((f) => f.replace(/^[^-]*-[^-]*-[^-]*-[^-]*-[^-]*-[^-]*-/, "")).sort(), ["master.db", "master.db.src", "masterPlaylists6.xml"], "one backup, once a session");
  const dir = path.join(w.data, "rekordbox-backups");
  assert.strictEqual(sha1(path.join(dir, files.find((f) => f.endsWith("master.db")))), db0);
  assert.strictEqual(sha1(path.join(dir, files.find((f) => f.endsWith("masterPlaylists6.xml")))), xml0);
  assert.notStrictEqual(sha1(dbFile), db0);
  closed();
  try { await restoreAsShown(); } finally { opened(); }
  assert.deepStrictEqual([sha1(dbFile), sha1(xmlFile)], [db0, xml0]);
  // no playlist file: nothing of it is backed up, and nothing is made
  playlistDb(w, null);
  restart(w);
  await rb.op({ op: "set", on: true });
  fs.rmSync(dir, { recursive: true, force: true });
  await doEdit({ op: "create", parent: "root", name: "No file" });
  assert.deepStrictEqual(backups(w).map((f) => f.replace(/^.*-(master\.db(?:\.src)?|masterPlaylists6\.xml)$/, "$1")), ["master.db", "master.db.src"]);
  assert.ok(!fs.existsSync(xmlFile));
});

/** a second made-up rekordbox database B, a copy of the current one (and its playlist file) in its own temp folder */
function secondDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-rb-b-"));
  const file = path.join(dir, "master.db");
  fs.copyFileSync(dbFile, file);
  if (fs.existsSync(xmlFile)) fs.copyFileSync(xmlFile, path.join(dir, "masterPlaylists6.xml"));
  const inB = (fn) => { const db = new Driver(file); try { rb.applyKey(db); return fn(db); } finally { db.close(); } };
  return { dir, file, inB };
}

rbTest("U42: after the database moves, Restore only puts back a backup of the database in use", async () => {
  const w = await rbWorld("u42-moved");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  const dir = path.join(w.data, "rekordbox-backups");
  const B = secondDb();
  try {
    await doEdit({ op: "rename", id: "103", name: "In A" });
    const bakA = backups(w).filter((f) => f.endsWith("-master.db"));
    assert.strictEqual(bakA.length, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, bakA[0] + ".src"), "utf8"), dbFile, "the backup names the database it came from");
    const a1 = sha1(dbFile);
    fs.copyFileSync(dbFile, B.file);
    B.inB((db) => db.prepare("UPDATE djmdPlaylist SET Name = 'Only in B' WHERE ID = '104'").run());
    const b0 = sha1(B.file);
    process.env.DJHQ_RB_DB = B.file;
    // the database moved: A's backup is not for it
    assert.strictEqual((await rb.op({ op: "status" })).backup, null);
    closed();
    try { await assert.rejects(restoreAsShown(), code("rb_no_backup")); } finally { opened(); }
    assert.strictEqual(sha1(B.file), b0, "B is untouched");
    // the first write to B takes its own backup
    await doEdit({ op: "rename", id: "103", name: "In B" });
    const bakB = backups(w).filter((f) => f.endsWith("-master.db") && !bakA.includes(f));
    assert.strictEqual(bakB.length, 1, "a new backup for B");
    assert.strictEqual(fs.readFileSync(path.join(dir, bakB[0] + ".src"), "utf8"), B.file);
    assert.notStrictEqual(sha1(B.file), b0);
    closed();
    try { await restoreAsShown(); } finally { opened(); }
    assert.strictEqual(sha1(B.file), b0, "B's own pre-write bytes are back");
    assert.strictEqual(sha1(dbFile), a1, "A is untouched");
  } finally {
    process.env.DJHQ_RB_DB = dbFile;
    fs.rmSync(B.dir, { recursive: true, force: true });
  }
});

rbTest("U42: a backup made before the source was recorded counts as one of the default place", async () => {
  const w = await rbWorld("u42-old");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  const dir = path.join(w.data, "rekordbox-backups");
  const db0 = sha1(dbFile);
  await doEdit({ op: "rename", id: "103", name: "Changed" });
  for (const f of backups(w).filter((f) => f.endsWith(".src"))) fs.unlinkSync(path.join(dir, f));
  assert.ok((await rb.op({ op: "status" })).backup, "found without a sidecar");
  closed();
  try { await restoreAsShown(); } finally { opened(); }
  assert.strictEqual(sha1(dbFile), db0);
});

rbTest("U42: the copy of rekordbox's database (sync) is not read once the database it came from is no longer the one in use", async () => {
  const w = await rbWorld("u42-sync");
  playlistDb(w);
  const B = secondDb();
  try {
    const synced = path.join(w.data, "rekordbox-sync");
    await rb.op({ op: "sync_set", min: 30 });
    rb.syncNow(true);
    assert.strictEqual(fs.readFileSync(path.join(synced, "master.db.src"), "utf8"), dbFile);
    B.inB((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', '/b/only-in-b.wav', 'only-in-b.wav', 0)").run());
    process.env.DJHQ_RB_DB = B.file;
    assert.ok(rb.readCollection().rows.some((r) => r.path === "/b/only-in-b.wav"), "reads follow the database in use, not the old copy");
    rb.syncNow(false);
    assert.strictEqual(fs.readFileSync(path.join(synced, "master.db.src"), "utf8"), B.file, "the copy is made again from B");
    assert.ok(rb.readCollection().rows.some((r) => r.path === "/b/only-in-b.wav"));
  } finally {
    process.env.DJHQ_RB_DB = dbFile;
    await rb.op({ op: "sync_set", min: 0 });
    fs.rmSync(B.dir, { recursive: true, force: true });
  }
});

test("U42: samePath is exact elsewhere and ignores case and slash form on Windows", () => {
  assert.strictEqual(rb.samePath("/a/b/../c/master.db", "/a/c/master.db", "darwin"), true);
  assert.strictEqual(rb.samePath("/a/C/master.db", "/a/c/master.db", "darwin"), false);
  assert.strictEqual(rb.samePath("D:\\rb\\Master.DB", "d:/rb/master.db", "win32"), true);
  assert.strictEqual(rb.samePath("D:\\rb\\master.db", "E:\\rb\\master.db", "win32"), false);
});

/** a write of any sidecar (`*.src`) fails, as when the disk is full at that moment; returns the undo */
function failSidecarWrites() {
  const writeFileSync = fs.writeFileSync;
  fs.writeFileSync = (p, ...rest) => {
    if (path.basename(String(p)).includes(".src")) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
    return writeFileSync(p, ...rest);
  };
  return () => { fs.writeFileSync = writeFileSync; };
}

rbTest("U42: a backup whose source record could not be written is never published", async () => {
  const w = await rbWorld("u42-nosrc");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  const B = secondDb();
  let unpatch = null;
  try {
    process.env.DJHQ_RB_DB = B.file;
    unpatch = failSidecarWrites();
    try { await doEdit({ op: "rename", id: "103", name: "In B" }); } catch { /* the result does not matter */ }
    unpatch(); unpatch = null;
    const dir = path.join(w.data, "rekordbox-backups");
    const all = backups(w);
    for (const f of all.filter((f) => f.endsWith("-master.db"))) assert.ok(fs.existsSync(path.join(dir, f + ".src")), f + " has its source record");
    assert.deepStrictEqual(all.filter((f) => f.endsWith(".tmp")), [], "no temp file is left");
    process.env.DJHQ_RB_DB = dbFile;
    const a0 = sha1(dbFile);
    closed();
    try { await assert.rejects(restoreAsShown(), code("rb_no_backup")); } finally { opened(); }
    assert.strictEqual(sha1(dbFile), a0, "A is untouched");
  } finally {
    if (unpatch) unpatch();
    process.env.DJHQ_RB_DB = dbFile;
    opened();
    fs.rmSync(B.dir, { recursive: true, force: true });
  }
});

rbTest("U42: Restore puts nothing back when the database changes place during the close check", async () => {
  const w = await rbWorld("u42-race");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  const B = secondDb();
  try {
    await doEdit({ op: "rename", id: "103", name: "In A" });
    assert.strictEqual(backups(w).filter((f) => f.endsWith("-master.db")).length, 1);
    const b0 = sha1(B.file);
    const s = await rb.op({ op: "status" });
    closed();
    const p = rb.restoreBackup({ backup: s.backup, dbPath: s.db_path });
    process.env.DJHQ_RB_DB = B.file;
    await assert.rejects(p, code("rb_restore_changed"));
    assert.strictEqual(sha1(B.file), b0, "B is untouched");
  } finally {
    process.env.DJHQ_RB_DB = dbFile;
    opened();
    fs.rmSync(B.dir, { recursive: true, force: true });
  }
});

rbTest("U42: the sync copy is not read when its source record could not be written", async () => {
  const w = await rbWorld("u42-sync-nosrc");
  playlistDb(w);
  const B = secondDb();
  let unpatch = null;
  try {
    await rb.op({ op: "sync_set", min: 30 });
    rb.syncNow(true);
    B.inB((db) => db.prepare("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', '/b/only-in-b.wav', 'only-in-b.wav', 0)").run());
    process.env.DJHQ_RB_DB = B.file;
    unpatch = failSidecarWrites();
    rb.syncNow(true);
    unpatch(); unpatch = null;
    process.env.DJHQ_RB_DB = dbFile;
    assert.ok(!rb.readCollection().rows.some((r) => r.path === "/b/only-in-b.wav"), "B's copy, labelled as A's, is not read");
  } finally {
    if (unpatch) unpatch();
    process.env.DJHQ_RB_DB = dbFile;
    await rb.op({ op: "sync_set", min: 0 });
    fs.rmSync(B.dir, { recursive: true, force: true });
  }
});

rbTest("U43: Restore never writes a database whose file is not master.db", async () => {
  const w = await rbWorld("u43-target");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  const B = secondDb();
  try {
    const song = path.join(B.dir, "song.wav");
    fs.copyFileSync(B.file, song);
    process.env.DJHQ_RB_DB = song;
    await doEdit({ op: "rename", id: "103", name: "Changed" });
    assert.strictEqual(backups(w).filter((f) => f.endsWith("-master.db")).length, 1);
    const bytes = fs.readFileSync(song);
    closed();
    try { await assert.rejects(restoreAsShown(), code("rb_db_unreadable")); } finally { opened(); }
    assert.deepStrictEqual(fs.readFileSync(song), bytes, "the bytes are unchanged");
  } finally {
    opened();
    process.env.DJHQ_RB_DB = dbFile;
    fs.rmSync(B.dir, { recursive: true, force: true });
    playlistDb(w);
  }
});

rbTest("U55: Restore brings back a deleted or damaged master.db from its backup", async () => {
  const w = await rbWorld("u55-restore");
  playlistDb(w);
  restart(w);
  await rb.op({ op: "set", on: true });
  const B = secondDb();
  try {
    const db0 = sha1(dbFile);
    await doEdit({ op: "rename", id: "103", name: "Changed" });
    fs.writeFileSync(dbFile, "this is not a database, only some text that is long enough to be read as one");
    closed();
    try { await restoreAsShown(); } finally { opened(); }
    assert.strictEqual(sha1(dbFile), db0, "a damaged master.db is replaced");
    fs.unlinkSync(dbFile);
    closed();
    try { await restoreAsShown(); } finally { opened(); }
    assert.strictEqual(sha1(dbFile), db0, "a deleted master.db comes back");
    // its folder gone too: rekordbox or its drive is not there, nothing is made
    process.env.DJHQ_RB_DB = B.file;
    opened();
    await doEdit({ op: "rename", id: "103", name: "In B" });
    fs.rmSync(B.dir, { recursive: true, force: true });
    closed();
    try { await assert.rejects(restoreAsShown(), code("rb_db_away")); } finally { opened(); }
    assert.ok(!fs.existsSync(B.dir), "no folder is made");
  } finally {
    opened();
    process.env.DJHQ_RB_DB = dbFile;
    fs.rmSync(B.dir, { recursive: true, force: true });
    playlistDb(w);
  }
});

/** `fn` runs with HOME, USERPROFILE and APPDATA in a folder under the suite's temp folder and no DJHQ_RB_DB, so rekordbox's
 *  places are looked up as on a real computer but never leave it; all four are put back. It throws before `fn` runs when the
 *  database would not be under TMP: otherwise the real rekordbox database could be the target. */
async function inFakeHome(name, fn) {
  const keys = ["HOME", "USERPROFILE", "APPDATA", "DJHQ_RB_DB"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    const home = tmpDir(name + "-home");
    process.env.HOME = home; process.env.USERPROFILE = home; process.env.APPDATA = path.join(home, "AppData", "Roaming");
    delete process.env.DJHQ_RB_DB;
    const dflt = rb.masterDbPath();
    if (!dflt.startsWith(TMP)) throw new Error("the database would be outside the temp folder: " + dflt);
    const options = process.platform === "win32"
      ? path.join(process.env.APPDATA, "Pioneer", "rekordboxAgent", "storage", "options.json")
      : path.join(home, "Library", "Application Support", "Pioneer", "rekordboxAgent", "storage", "options.json");
    const put = (p, bytes) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes); };
    const moveTo = (file) => put(options, JSON.stringify({ options: [["db-path", file]] }));
    return await fn({ dflt, xml: path.join(path.dirname(dflt), "masterPlaylists6.xml"), put, moveTo });
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    opened();
  }
}
/** a backup of the data folder `w` made by hand: `name` (a stamp), the database's bytes, where it came from, its playlist file */
function handBackup(w, stamp, source, db, xml) {
  const dir = path.join(w.data, "rekordbox-backups");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stamp}-master.db`);
  fs.writeFileSync(file, db);
  if (source !== null) fs.writeFileSync(file + ".src", source, "utf8");
  if (xml !== null) fs.writeFileSync(path.join(dir, `${stamp}-masterPlaylists6.xml`), xml);
  return path.basename(file);
}
/** a Restore with the backup and the path a status showed */
const restoreShown = async (s) => { closed(); try { return await rb.op({ op: "restore", backup: s.backup, db_path: s.db_path }); } finally { opened(); } };

test("U55: a deleted master.db on a moved drive comes back from its backup into that folder", async () => {
  const w = await world("u55-drive");
  await rb.op({ op: "set", on: true });
  await inFakeHome("u55-drive", async (h) => {
    const E = tmpDir("u55-e");
    const moved = path.join(E, "master.db");
    h.put(h.dflt, "D-now"); h.put(h.xml, "D-now-xml");
    h.moveTo(moved);
    const bak = handBackup(w, "2026-01-02T00-00-00-000Z", moved, "E-bak", "E-bak-xml");
    const dflt0 = [sha1(h.dflt), sha1(h.xml)];
    const s = await rb.op({ op: "status" });
    assert.strictEqual(s.db_path, moved, "the moved database is the one in use");
    assert.strictEqual(s.db_found, false);
    assert.strictEqual(s.backup, bak, "its backup shows");
    const r = await restoreShown(s);
    assert.strictEqual(r.restored, bak);
    assert.strictEqual(fs.readFileSync(moved, "utf8"), "E-bak", "master.db is made again there");
    assert.strictEqual(fs.readFileSync(path.join(E, "masterPlaylists6.xml"), "utf8"), "E-bak-xml");
    assert.deepStrictEqual([sha1(h.dflt), sha1(h.xml)], dflt0, "the default place is untouched");
    assert.deepStrictEqual(fs.readdirSync(E).filter((f) => f.endsWith(".djhq-restore.tmp")), [], "no temp file is left");
  });
});

/** the world of the two U42 drive tests: the default place D (now and an old backup of it) and a moved database E with its own backup */
function twoPlaces(w, h) {
  const E = tmpDir("u42-e");
  const moved = path.join(E, "master.db");
  h.put(h.dflt, "D-now"); h.put(h.xml, "D-now-xml");
  h.put(moved, "E-now");
  h.moveTo(moved);
  handBackup(w, "2026-01-01T00-00-00-000Z", h.dflt, "D-old", "D-old-xml");
  const bakE = handBackup(w, "2026-01-02T00-00-00-000Z", moved, "E-bak", "E-bak-xml");
  return { E, moved, bakE, dflt0: () => [sha1(h.dflt), sha1(h.xml)] };
}

test("U42: Restore writes nothing when the moved database's drive goes before the confirmation", async () => {
  const w = await world("u42-before");
  await rb.op({ op: "set", on: true });
  await inFakeHome("u42-before", async (h) => {
    const p = twoPlaces(w, h);
    const dflt0 = p.dflt0();
    const s = await rb.op({ op: "status" });
    assert.strictEqual(s.db_path, p.moved);
    assert.strictEqual(s.backup, p.bakE);
    fs.rmSync(p.E, { recursive: true, force: true });   // the drive goes while the card is on the screen
    await assert.rejects(restoreShown(s), code("rb_db_away"));
    assert.deepStrictEqual(p.dflt0(), dflt0, "the default library and its playlist file keep their bytes");
    assert.ok(!fs.existsSync(p.E), "the drive's folder is not made again");
  });
});

test("U42: Restore writes nothing at the default place when the drive goes after the main copy", async () => {
  const w = await world("u42-after");
  await rb.op({ op: "set", on: true });
  await inFakeHome("u42-after", async (h) => {
    const p = twoPlaces(w, h);
    const dflt0 = p.dflt0();
    const s = await rb.op({ op: "status" });
    const copyFileSync = fs.copyFileSync;
    fs.copyFileSync = (from, to, ...rest) => {
      const r = copyFileSync(from, to, ...rest);
      if (String(to).startsWith(p.moved)) fs.rmSync(p.E, { recursive: true, force: true });   // the drive goes right after the database was copied
      return r;
    };
    try { await assert.rejects(restoreShown(s), code("rb_db_away")); } finally { fs.copyFileSync = copyFileSync; }
    assert.deepStrictEqual(p.dflt0(), dflt0, "the default library and its playlist file keep their bytes");
  });
});

test("U68: a full drive during Restore replaces nothing and leaves no temp files", async () => {
  const w = await world("u68-full");
  await rb.op({ op: "set", on: true });
  await inFakeHome("u68-full", async (h) => {
    const p = twoPlaces(w, h);
    fs.writeFileSync(path.join(p.E, "master.db-wal"), "E-wal-now");
    const dflt0 = p.dflt0();
    const listing = fs.readdirSync(p.E).sort();
    const s = await rb.op({ op: "status" });
    const copyFileSync = fs.copyFileSync;
    fs.copyFileSync = (from, to, ...rest) => {
      if (String(to).includes("masterPlaylists6.xml")) throw Object.assign(new Error("no space"), { code: "ENOSPC" });
      return copyFileSync(from, to, ...rest);
    };
    try { await assert.rejects(restoreShown(s), code("rb_restore_no_space")); } finally { fs.copyFileSync = copyFileSync; }
    assert.strictEqual(fs.readFileSync(p.moved, "utf8"), "E-now", "the database is as it was");
    assert.strictEqual(fs.readFileSync(path.join(p.E, "master.db-wal"), "utf8"), "E-wal-now", "so is its WAL");
    assert.deepStrictEqual(fs.readdirSync(p.E).sort(), listing, "no temp file is left");
    assert.deepStrictEqual(p.dflt0(), dflt0, "the default place keeps its bytes");
  });
});

test("U69: Restore reports the drive gone when it goes right after the files are put in place", async () => {
  const w = await world("u69-gone");
  await rb.op({ op: "set", on: true });
  await inFakeHome("u69-gone", async (h) => {
    const p = twoPlaces(w, h);
    const dflt0 = p.dflt0();
    const s = await rb.op({ op: "status" });
    const renameSync = fs.renameSync;
    fs.renameSync = (from, to, ...rest) => {
      const r = renameSync(from, to, ...rest);
      if (String(to).endsWith("masterPlaylists6.xml")) fs.rmSync(p.E, { recursive: true, force: true });   // the drive goes after the last file is in place
      return r;
    };
    try { await assert.rejects(restoreShown(s), code("rb_db_away")); } finally { fs.renameSync = renameSync; }
    assert.deepStrictEqual(p.dflt0(), dflt0, "the default place keeps its bytes");
  });
});

test("U42: after the drive goes, a second Restore click writes nothing to the default database", async () => {
  const w = await world("u42-second");
  await inFakeHome("u42-second", async (h) => {
    const p = twoPlaces(w, h);
    const dflt0 = p.dflt0();
    const s1 = await rb.op({ op: "status" });
    assert.strictEqual(s1.db_path, p.moved);
    assert.strictEqual(s1.backup, p.bakE);
    assert.strictEqual(s1.db_away, false);
    fs.rmSync(p.E, { recursive: true, force: true });   // the drive goes between the clicks
    await assert.rejects(restoreShown(s1), code("rb_db_away"));
    const s2 = await rb.op({ op: "status" });
    assert.strictEqual(s2.db_path, p.moved, "the moved place stays the target");
    assert.strictEqual(s2.db_found, false);
    assert.strictEqual(s2.db_away, true);
    assert.strictEqual(s2.backup, null, "no backup is offered for the default place");
    await assert.rejects(restoreShown(s2), code("rb_no_backup"));
    // the default database's own backup, sent by hand with the default path, is refused too
    const dOld = fs.readdirSync(path.join(w.data, "rekordbox-backups")).filter((f) => /-master\.db$/.test(f)).sort()[0];
    closed();
    try { await assert.rejects(rb.op({ op: "restore", backup: dOld, db_path: h.dflt }), code("rb_restore_changed")); } finally { opened(); }
    assert.deepStrictEqual(p.dflt0(), dflt0, "the default library and its playlist file keep their bytes");
    assert.ok(!fs.existsSync(p.E), "the drive's folder is not made again");
  });
});

test("U42: a database at the root of a drive: after the drive goes, Restore writes nothing anywhere", async () => {
  const w = await world("u42-root");
  const E = tmpDir("u42-root-e");
  await inFakeHome("u42-root", async (h) => {
    const moved = path.join(E, "master.db");
    h.put(h.dflt, "D-now"); h.put(h.xml, "D-now-xml");
    h.put(moved, "E-now");
    h.moveTo(E);   // the folder form of db-path
    handBackup(w, "2026-01-01T00-00-00-000Z", h.dflt, "D-old", "D-old-xml");
    const bakE = handBackup(w, "2026-01-02T00-00-00-000Z", moved, "E-bak", "E-bak-xml");
    const before = [sha1(h.dflt), sha1(h.xml)];
    const s1 = await rb.op({ op: "status" });
    assert.strictEqual(s1.db_path, moved);
    assert.strictEqual(s1.backup, bakE);
    assert.strictEqual(s1.db_away, false);
    fs.rmSync(E, { recursive: true, force: true });   // the drive goes
    await assert.rejects(restoreShown(s1), code("rb_db_away"));
    const s2 = await rb.op({ op: "status" });
    assert.strictEqual(s2.db_path, moved, "the drive's place stays the target");
    assert.strictEqual(s2.db_found, false);
    assert.strictEqual(s2.db_away, true);
    assert.strictEqual(s2.backup, null, "no backup is offered for the default place");
    await assert.rejects(restoreShown(s2), code("rb_no_backup"));
    assert.deepStrictEqual([sha1(h.dflt), sha1(h.xml)], before, "the default library and its playlist file keep their bytes");
    assert.ok(!fs.existsSync(E), "the drive's folder is not made again");
  });
});

test("U42: the card names a disconnected drive and offers no Restore", async () => {
  const src = fs.readFileSync(path.join(WEB, "pages", "settings.js"), "utf8");
  const from = src.indexOf("function stRbxCard");
  const to = src.indexOf("/** periodic sync");
  assert.ok(from > 0 && to > from);
  const ctx = vm.createContext({
    ST_RBX: { driver: true, db_found: false, db_away: true, db_path: "/v/master.db", backup: null },
    stCard: (...a) => a[a.length - 1],
    esc: (x) => String(x), icon: () => "", badge: () => "",
    t: (k, v) => k + (v ? JSON.stringify(v) : ""), th: (k, v) => k + (v ? JSON.stringify(v) : ""), tn: (k) => k,
    stRbxAutoRow: () => "", stRbxSyncRow: () => "",
  });
  vm.runInContext(src.slice(from, to), ctx);
  const out = vm.runInContext("stRbxCard()", ctx);
  assert.ok(out.includes("settings.rbx.dbAway") && out.includes("/v/master.db"), out);
  assert.ok(!out.includes("stRbxRestore"), "no Restore button");
  assert.ok(!out.includes("settings.rbx.noDb"), "not the generic line");
});

rbTest("U42: Restore refuses a backup or path that no longer matches", async () => {
  const w = await rbWorld("u42-match");
  playlistDb(w);
  const B = secondDb();
  try {
    const good = handBackup(w, "2026-01-01T00-00-00-000Z", dbFile, "A-bak", null);
    const other = handBackup(w, "2026-01-02T00-00-00-000Z", B.file, "B-bak", null);
    const a0 = sha1(dbFile), b0 = sha1(B.file);
    const restore = (body) => { closed(); return rb.op({ op: "restore", ...body }).finally(opened); };
    const refuses = async (body, c, why) => { await assert.rejects(restore(body), code(c), why); assert.deepStrictEqual([sha1(dbFile), sha1(B.file)], [a0, b0], why + ": nothing changed"); };
    await refuses({ backup: good, db_path: B.file }, "rb_restore_changed", "another database than the one in use");
    await refuses({ backup: other, db_path: dbFile }, "rb_restore_changed", "a backup of another database");
    await refuses({ backup: other, db_path: B.file }, "rb_restore_changed", "the database in use is not the path shown");
    await refuses({ backup: "../x-master.db", db_path: dbFile }, "rb_no_backup", "a name that climbs out");
    await refuses({ backup: "nothing-master.db", db_path: dbFile }, "rb_no_backup", "an unknown name");
    await refuses({ backup: good + ".src", db_path: dbFile }, "rb_no_backup", "a name that is not a database backup");
    await refuses({ backup: 7, db_path: dbFile }, "rb_no_backup", "a backup that is not a string");
    await refuses({ backup: good }, "bad_request", "no path");
    await refuses({ backup: good, db_path: "master.db" }, "bad_request", "a relative path");
    await refuses({ backup: good, db_path: "" }, "bad_request", "an empty path");
    await refuses({}, "bad_request", "no fields at all");
    await assert.rejects(rb.restoreBackup(), code("bad_request"), "no argument-less form");
    // the matching pair works
    fs.writeFileSync(dbFile, "damaged");
    await restore({ backup: good, db_path: dbFile });
    assert.strictEqual(fs.readFileSync(dbFile, "utf8"), "A-bak");
    assert.strictEqual(sha1(B.file), b0);
  } finally {
    opened();
    fs.rmSync(B.dir, { recursive: true, force: true });
    playlistDb(w);
  }
});

test("U42: Settings sends the backup and path it showed", async () => {
  const src = fs.readFileSync(path.join(WEB, "pages", "settings.js"), "utf8");
  const from = src.indexOf("async function stRbxRestore");
  const to = src.indexOf("/* ---------- the Collection card");
  assert.ok(from > 0 && to > from);
  const calls = [], bodies = [];
  const confirmRecording = async (opts) => { bodies.push(opts.body); return true; };
  const plain = (x) => JSON.parse(JSON.stringify(x));   // objects made inside the vm are not of this realm
  const ctx = vm.createContext({
    ST_RBX: { backup: "b-master.db", db_path: "/x/master.db" },
    uiConfirm: confirmRecording,
    api: async (url, body) => { calls.push(["api", url, plain(body)]); return { restored: "b-master.db" }; },
    render: () => {}, toast: (m, bad) => calls.push(["toast", m, !!bad]),
    t: (k) => k, th: (k, v) => k + (v ? JSON.stringify(v) : ""), errText: (e) => e.code || "err",
    stRbxLoad: async () => { calls.push(["load"]); },
  });
  vm.runInContext(src.slice(from, to), ctx);
  await vm.runInContext("stRbxRestore()", ctx);
  assert.deepStrictEqual(calls[0], ["api", "/api/rekordbox", { op: "restore", backup: "b-master.db", db_path: "/x/master.db" }]);
  assert.ok(!calls.some((c) => c[0] === "load"), "a good Restore does not reload");
  assert.ok(bodies[0].includes("/x/master.db"), "the confirmation names the file it will overwrite: " + bodies[0]);
  // what the card showed is read before the question: the card changing while it is open does not change what is sent
  calls.length = 0;
  vm.runInContext("ST_RBX = { backup: 'b-master.db', db_path: '/x/master.db' }; uiConfirm = async () => { ST_RBX = { backup: 'c-master.db', db_path: '/y/master.db' }; return true; };", ctx);
  await vm.runInContext("stRbxRestore()", ctx);
  assert.deepStrictEqual(calls[0][2], { op: "restore", backup: "b-master.db", db_path: "/x/master.db" });
  // the card now shows another target: the next confirmation names it
  calls.length = 0;
  ctx.uiConfirm = confirmRecording;
  vm.runInContext("ST_RBX = { backup: 'c-master.db', db_path: '/y/master.db' };", ctx);   // a good Restore answers the view; the card shows the new target
  await vm.runInContext("stRbxRestore()", ctx);
  assert.ok(bodies[bodies.length - 1].includes("/y/master.db"), "a new confirmation names the new target: " + bodies[bodies.length - 1]);
  assert.deepStrictEqual(calls[0][2], { op: "restore", backup: "c-master.db", db_path: "/y/master.db" });
  // a refused Restore shows its error and loads the current state of the card
  calls.length = 0;
  vm.runInContext("uiConfirm = async () => true; api = async () => { throw { code: 'rb_restore_changed' }; };", ctx);
  await vm.runInContext("stRbxRestore()", ctx);
  assert.deepStrictEqual(calls.map((c) => c[0]), ["toast", "load"]);
  assert.strictEqual(calls[0][2], true);
});

test("U42: the refusal of a changed Restore is worded in both languages", () => {
  for (const lang of ["en", "pl"]) {
    const err = {};
    vm.runInNewContext(fs.readFileSync(path.join(WEB, "lang", lang, "keys.js"), "utf8"), { I18N: { add: (l, a, d) => { if (a === "err") Object.assign(err, d); } } });
    assert.ok(typeof err.rb_restore_changed === "string" && err.rb_restore_changed.length > 20, lang);
    assert.ok(typeof err.rb_db_missing === "string", lang + ": the area is the right one");
    assert.ok(typeof err.rb_db_away === "string" && err.rb_db_away.includes("{path}"), lang + ": a database whose folder is gone is worded and names the path");
    assert.ok(typeof err.rb_restore_no_space === "string" && err.rb_restore_no_space.length > 20, lang + ": a full drive is worded");
  }
});

test("U42: the disconnected-drive line and the Restore question name the path in both languages", () => {
  for (const lang of ["en", "pl"]) {
    let rbx = null;
    vm.runInNewContext(fs.readFileSync(path.join(WEB, "lang", lang, "collection.js"), "utf8"), { I18N: { add: (l, a, d) => { if (a === "settings") rbx = d.rbx; } } });
    assert.ok(rbx, lang);
    for (const k of ["dbAway", "restoreBody"]) assert.ok(typeof rbx[k] === "string" && rbx[k].includes("{path}"), `${lang}: ${k}`);
  }
});

rbTest("a check after the write that fails puts the rows and the file back and logs nothing", async () => {
  const w = await rbWorld("pl-verify");
  playlistDb(w);
  const rows = () => ({ pl: noTech(tables().pl), sp: noTech(tables().sp) });
  const before = rows(), regBefore = tables().reg, xml = xmlNow();
  process.env.DJHQ_TEST_RBPL_VERIFY_FAIL = "yes";
  try {
    for (const body of [{ op: "add", id: "102", content_ids: ["1003"] }, { op: "create", parent: "root", name: "X" }, { op: "delete", id: "101" }, { op: "move", id: "104", parent: "101" }]) {
      await assert.rejects(doEdit(body), code("rb_pl_verify_failed"), body.op);
      assert.deepStrictEqual(rows(), before, body.op);
      assert.strictEqual(xmlNow(), xml, body.op);
      assert.strictEqual(lines().length, 0);
      assert.deepStrictEqual(quickCheck(), ["ok"]);
    }
  } finally { delete process.env.DJHQ_TEST_RBPL_VERIFY_FAIL; }
  assert.ok(tables().reg > regBefore, "the put-back is a change under its own number");
  // an Undo whose check fails is rolled back whole
  await doEdit({ op: "rename", id: "103", name: "Kept" });
  const kept = tables(), keptXml = xmlNow();
  process.env.DJHQ_TEST_RBPL_VERIFY_FAIL = "yes";
  try {
    const v = await undoLast();
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.error_items.map((x) => x.code)], [0, ["rb_pl_verify_failed"]]);
  } finally { delete process.env.DJHQ_TEST_RBPL_VERIFY_FAIL; }
  assert.deepStrictEqual(tables(), kept);
  assert.strictEqual(xmlNow(), keptXml);
  assert.ok(!lines()[lines().length - 1].undone);
});

rbTest("edits wait for each other and for a running sweep; the second of two on one view is told the view is old", async () => {
  const w = await rbWorld("pl-serial");
  playlistDb(w);
  const v = await withVer({ op: "rename", id: "103", name: "First" });
  closed();
  let a, b;
  try {
    [a, b] = await Promise.allSettled([rbl().edit(v), rbl().edit({ ...v, name: "Second" })]);
  } finally { opened(); }
  assert.strictEqual(a.status, "fulfilled");
  assert.strictEqual(b.status, "rejected");
  assert.strictEqual(b.reason.code, "rb_pl_changed");
  assert.strictEqual(tables().pl.find((x) => x.ID === "103").Name, "First");
  assert.strictEqual(lines().length, 1);
});

rbTest("a rekordbox with a copy (sync): an edit refreshes the copy, so the page reads the change at once", async () => {
  const w = await rbWorld("pl-sync");
  playlistDb(w);
  await rb.op({ op: "sync_set", min: 30 });
  try {
    rb.syncNow(true);
    assert.strictEqual((await tree()).source, "copy");
    const r = await doEdit({ op: "rename", id: "103", name: "Seen" });
    assert.strictEqual(r.source, "copy");
    assert.strictEqual(r.nodes.find((n) => n.id === "103").name, "Seen");
  } finally { await rb.op({ op: "sync_set", min: 0 }); }
});

// ---------------- a set of the Set builder, written to a playlist (setbuilder.exportSet) ----------------

/** a rekordbox world with the made-up database, the files of its contents (a to f) and z.wav, which rekordbox doesn't have */
async function setWorld(name) {
  const w = await rbWorld(name);
  for (const n of ["a", "b", "c", "d", "e", "f", "z"]) tone(w.file(n + ".wav"));
  playlistDb(w);
  return w;
}
/** a set with one slot per file, in order (null: a slot with no main track) */
function makeSet(w, name, files) {
  const id = core.setsOp({ op: "create", name }).id;
  for (const f of files) core.setsOp({ op: "slot_add", id, ...(f ? { path: w.file(f + ".wav") } : {}) });
  return id;
}
/** export with rekordbox closed for it; `lib`: the rblibrary the export uses, so that a test can stand in for it */
async function exportSet(id, stub, mode) {
  const lib = rbl();
  delete require.cache[require.resolve("../dist/setbuilder")];
  const setbuilder = require("../dist/setbuilder");
  const real = lib.op;
  if (stub) lib.op = (data) => stub(data, real);
  closed();
  try { return await setbuilder.exportSet({ id, mode }); }
  finally { lib.op = real; opened(); }
}
const rootList = async (name) => (await tree()).nodes.find((n) => n.parent === "root" && n.name === name);

rbTest("a set goes to a new playlist: slot order, a repeat once, unknown tracks named, a free name, one Undo for both", async () => {
  const w = await setWorld("set-export");
  const id = makeSet(w, "loose", ["c", "a", null, "z", "c", "b"]);   // "Loose" is on the top level already
  const before = tables(), xml = xmlNow();
  const r = await exportSet(id);
  assert.deepStrictEqual([r.name, r.added, r.missing, r.repeated, r.empty, r.also_skipped], ["loose 2", 3, ["z.wav"], ["c.wav"], 1, undefined]);
  assert.strictEqual(r.undo.length, 2);
  const node = await rootList("loose 2");
  assert.deepStrictEqual(order(node.id), ["1002", "1000", "1001"], "the main tracks in slot order");
  assert.deepStrictEqual(tables().pl.filter((x) => x.ID !== node.id).map((x) => x.ID), before.pl.map((x) => x.ID));
  closed();
  let v;
  try { v = await core.historyUndo({ refs: r.undo }); } finally { opened(); }
  assert.deepStrictEqual(v.undo_report.errors, []);
  assert.strictEqual(await rootList("loose 2"), undefined);
  assert.strictEqual(xmlNow(), xml, "masterPlaylists6.xml is as before, byte for byte");
  assert.deepStrictEqual(noTech(tables().pl), noTech(before.pl));
  assert.deepStrictEqual(noTech(tables().sp), noTech(before.sp));
  assert.deepStrictEqual(quickCheck(), ["ok"]);
  // the name taken twice
  await exportSet(id);
  assert.strictEqual((await exportSet(id)).name, "loose 3");
});

/** a set whose slots hold alternatives: a repeat, one that is another slot's main, one rekordbox doesn't have and a
 *  slot without a main track */
function makeAltSet(w) {
  const file = (n) => w.file(n + ".wav"), id = makeSet(w, "Alts", ["a", "b", null, "c"]);
  const slots = core.setsOp({ op: "list" }).sets.find((s) => s.id === id).slots.map((s) => s.id);
  const alts = (i, names) => names.forEach((n) => core.setsOp({ op: "put", id, slot: slots[i], path: file(n), as: "alt" }));
  alts(0, ["d", "c"]);   // c is the main track of slot 4
  alts(1, ["e", "d", "z"]);   // d is above already
  alts(2, ["f"]);
  return id;
}

rbTest("memory cues of a transition go next to the cues rekordbox has now, never over them", async () => {
  const w = await setWorld("set-cues"), a = w.file("a.wav"), b = w.file("b.wav");
  withDb((db) => {
    if (!db.prepare("PRAGMA table_info(djmdContent)").all().some((c) => c.name === "AnalysisDataPath")) db.exec("ALTER TABLE djmdContent ADD COLUMN AnalysisDataPath");
    db.exec(`DROP TABLE IF EXISTS djmdCue; CREATE TABLE djmdCue (${CUE_COLS.map((c) => `"${c}"`).join(", ")})`);
  });
  const press = async (out_ms) => { closed(); try { return await core.setMemoryCues({ a, b, out_ms, in_ms: 5000, out_comment: "out", in_comment: "in" }); } finally { opened(); } };
  const inRb = () => rb.trackInfo(a).cues.map((c) => c.kind + c.ms);
  const draft = () => (core.STATE.cues[a] || []).map((c) => c.kind + c.ms);
  assert.strictEqual((await press(1000)).written, 2);
  // a hot cue made in rekordbox since: DJ HQ's stored cues of the file are older
  const now = rb.trackInfo(a).cues;
  closed(); try { await rb.writeCues(a, [...now, { kind: "hot", slot: 0, ms: 2000, out: null, comment: "mine" }], []); } finally { opened(); }
  await press(3000);
  assert.deepStrictEqual(inRb(), ["memory1000", "hot2000", "memory3000"]);
  // changes in DJ HQ not sent yet stay a draft, and are not sent along
  core.STATE.cues[a] = [{ kind: "hot", slot: 1, ms: 700, out: null, comment: "draft" }];
  const r = await press(4000);
  assert.deepStrictEqual(inRb(), ["memory1000", "hot2000", "memory3000", "memory4000"]);
  assert.deepStrictEqual(draft(), ["hot700", "memory4000"]);
  closed(); try { await core.historyUndo({ refs: r.undo }); } finally { opened(); }
  assert.deepStrictEqual([inRb(), draft()], [["memory1000", "hot2000", "memory3000"], ["hot700"]], "Undo: both as they were");
  // the database can't be read now: refused, no draft of the new cue alone
  delete core.STATE.cues[a];
  core.setRbTrack({ info: () => ({ in_rb: false, cues: [], grid: null, error: "rb_db_unreadable" }), write: rb.writeCues, undo: rb.undoCues });
  try { await assert.rejects(press(4500), (e) => e.code === "rb_db_unreadable"); }
  finally { core.setRbTrack({ info: rb.trackInfo, write: rb.writeCues, undo: rb.undoCues, phrases: rb.writePhrases, phrasesUndo: rb.undoPhrases }); }
  assert.strictEqual(core.STATE.cues[a], undefined);
  // the connection off: nothing written, the draft holds rekordbox's cues too
  core.STATE.settings.rekordbox.on = false;
  try { assert.deepStrictEqual([(await press(4500)).written, inRb().length, draft()], [0, 3, ["memory1000", "hot2000", "memory3000", "memory4500"]]); }
  finally { core.STATE.settings.rekordbox.on = true; }
});

rbTest("ALT goes on the live row of a file, not a deleted one, and ALTO is no mark", async () => {
  const w = await setWorld("set-mark-live"), e = w.file("e.wav");
  withDb((db) => {
    if (!db.prepare("PRAGMA table_info(djmdContent)").all().some((c) => c.name === "Commnt")) db.exec("ALTER TABLE djmdContent ADD COLUMN Commnt VARCHAR(255)");
    if (!db.prepare("PRAGMA table_info(djmdContent)").all().some((c) => c.name === "AnalysisDataPath")) db.exec("ALTER TABLE djmdContent ADD COLUMN AnalysisDataPath");
    const r = db.prepare("SELECT * FROM djmdContent WHERE ID = '1004'").get(), cols = Object.keys(r);
    db.prepare("DELETE FROM djmdContent WHERE ID = '1004'").run();
    const add = db.prepare(`INSERT INTO djmdContent (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`);
    for (const x of [{ ...r, ID: "900", rb_local_deleted: 1, Commnt: "old" }, { ...r, Commnt: "ALTO sax" }]) add.run(...cols.map((c) => x[c]));
  });
  closed();
  try { assert.deepStrictEqual((await rb.markComments([e], "ALT")).rows.map((x) => [String(x.id), x.after]), [["1004", "ALT ALTO sax"]]); } finally { opened(); }
});

rbTest("an export can mark the alternatives: ALT in front of their rekordbox comment, once, and Undo takes it out", async () => {
  const w = await setWorld("set-mark");
  const id = makeAltSet(w);
  const cols = withDb((db) => db.prepare("PRAGMA table_info(djmdContent)").all().map((c) => c.name));
  if (!cols.includes("Commnt")) withDb((db) => db.exec("ALTER TABLE djmdContent ADD COLUMN Commnt VARCHAR(255)"));
  withDb((db) => db.prepare("UPDATE djmdContent SET Commnt = 'warm' WHERE ID = '1004'").run());   // e
  const comments = () => withDb((db) => Object.fromEntries(db.prepare("SELECT ID, Commnt FROM djmdContent WHERE ID IN ('1000','1001','1002','1003','1004','1005') ORDER BY ID").all().map((r) => [r.ID, r.Commnt])));
  const before = comments();
  delete require.cache[require.resolve("../dist/setbuilder")];
  const setbuilder = require("../dist/setbuilder");
  const run = async (data) => { closed(); try { return await setbuilder.exportSet(data); } finally { opened(); } };
  const main = await run({ id, mode: "main", mark_alts: true });
  assert.strictEqual(main.marked, 0, "main tracks alone: nothing is marked");
  assert.deepStrictEqual(comments(), before);
  const r = await run({ id, mode: "alts", mark_alts: true });
  assert.ok(!r.mark_failed, String(r.mark_failed));
  const now = comments();
  assert.strictEqual(now["1000"], before["1000"], "a main track alone keeps its comment");
  assert.strictEqual(now["1003"], "ALT");
  assert.strictEqual(now["1004"], "ALT warm", "ALT goes in front of what was there");
  assert.strictEqual(now["1005"], "ALT");
  assert.strictEqual(r.marked, Object.values(now).filter((c) => String(c || "").startsWith("ALT")).length);
  const again = await run({ id, mode: "end", mark_alts: true });
  assert.strictEqual(again.marked, 0, "a comment that starts with ALT is not marked twice");
  closed();
  try { await core.historyUndo({ refs: again.undo }); await core.historyUndo({ refs: r.undo }); await core.historyUndo({ refs: main.undo }); } finally { opened(); }
  assert.deepStrictEqual(comments(), before, "Undo takes ALT out");
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("Undo of a marked export names the comments changed in rekordbox since, and its line stays until they are all back", async () => {
  const w = await setWorld("set-mark-left");
  const id = makeAltSet(w);
  if (!withDb((db) => db.prepare("PRAGMA table_info(djmdContent)").all().some((c) => c.name === "Commnt"))) withDb((db) => db.exec("ALTER TABLE djmdContent ADD COLUMN Commnt VARCHAR(255)"));
  withDb((db) => db.prepare("UPDATE djmdContent SET Commnt = 'warm' WHERE ID = '1004'").run());   // e
  const comment = (cid) => withDb((db) => db.prepare("SELECT Commnt FROM djmdContent WHERE ID = ?").get(cid).Commnt);
  delete require.cache[require.resolve("../dist/setbuilder")];
  const setbuilder = require("../dist/setbuilder");
  closed();
  try {
    const before = (await tree()).nodes.length;
    const r = await setbuilder.exportSet({ id, mode: "alts", mark_alts: true });
    const line = (ref) => core.STATE.history[ref.key].find((e) => e.at === ref.at);
    const mark = r.undo[r.undo.length - 1];
    assert.strictEqual(line(mark).undo.type, "rbcomment");
    sql("UPDATE djmdContent SET Commnt = 'ALT warm, opener' WHERE ID = '1004'");   // typed in rekordbox since
    const first = (await core.historyUndo({ refs: r.undo })).undo_report;
    assert.deepStrictEqual([first.done, first.error_items[0].code, first.error_items[0].vars], [0, "undo_comments_left", { n: 1, names: "e.wav" }]);
    assert.ok(!line(mark).undone, "not marked as undone");
    assert.deepStrictEqual([comment("1003"), comment("1005"), comment("1004")], [null, null, "ALT warm, opener"], "the others are back, the changed one stays");
    assert.ok((await tree()).nodes.length > before, "the playlist of the export is still there");
    // the comment as DJ HQ wrote it again: the Undo goes through, the rows already back are no obstacle
    sql("UPDATE djmdContent SET Commnt = 'ALT warm' WHERE ID = '1004'");
    const second = (await core.historyUndo({ refs: r.undo })).undo_report;
    assert.deepStrictEqual([second.errors, second.done], [[], r.undo.length]);
    assert.deepStrictEqual([comment("1004"), (await tree()).nodes.length], ["warm", before]);
    assert.ok(line(mark).undone);
  } finally { opened(); }
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("Undo once more leaves the comments changed in rekordbox as they are, and the export's older lines can be undone", async () => {
  const w = await setWorld("set-mark-kept");
  const id = makeAltSet(w);
  if (!withDb((db) => db.prepare("PRAGMA table_info(djmdContent)").all().some((c) => c.name === "Commnt"))) withDb((db) => db.exec("ALTER TABLE djmdContent ADD COLUMN Commnt VARCHAR(255)"));
  const comment = (cid) => withDb((db) => db.prepare("SELECT Commnt FROM djmdContent WHERE ID = ?").get(cid).Commnt);
  delete require.cache[require.resolve("../dist/setbuilder")];
  const setbuilder = require("../dist/setbuilder");
  closed();
  try {
    const before = (await tree()).nodes.length;
    const r = await setbuilder.exportSet({ id, mode: "alts", mark_alts: true });
    const mark = r.undo[r.undo.length - 1];
    const record = () => core.STATE.history[mark.key].find((e) => e.at === mark.at).undo.rows;
    const other = record().find((x) => x.id !== "1004");
    sql("UPDATE djmdContent SET Commnt = 'mine now' WHERE ID = '1004'");   // typed in rekordbox since
    const first = (await core.historyUndo({ refs: r.undo })).undo_report;
    assert.deepStrictEqual([first.done, first.error_items[0].code, first.error_items[0].vars], [0, "undo_comments_left", { n: 1, names: "e.wav" }]);
    assert.strictEqual(comment(other.id), other.before);
    sql("UPDATE djmdContent SET Commnt = ? WHERE ID = ?", other.after, other.id);   // the mark typed again, by hand
    const second = (await core.historyUndo({ refs: r.undo })).undo_report;
    assert.deepStrictEqual([second.errors, second.done], [[], r.undo.length]);
    assert.deepStrictEqual([comment("1004"), comment(other.id), (await tree()).nodes.length], ["mine now", other.after, before]);
    assert.ok(core.STATE.history[mark.key].find((e) => e.at === mark.at).undone);
  } finally { opened(); }
  assert.deepStrictEqual(quickCheck(), ["ok"]);
});

rbTest("Undo of a playlist edit changes the database and the playlist file together, or neither", async () => {
  const w = await rbWorld("pl-together");
  playlistDb(w);
  const state = () => [tables().pl.map(({ rb_local_usn, updated_at, ...x }) => x), fs.readFileSync(xmlFile).toString("hex")];
  const before = state();
  await doEdit({ op: "create", parent: "root", name: "New" });
  const u = lines()[lines().length - 1].undo, after = state();
  assert.notStrictEqual(after[1], before[1], "the playlist file has the new list");

  // the database refuses at the commit
  withDb((db) => db.exec(`CREATE TABLE t_p (id PRIMARY KEY); CREATE TABLE t_c (p REFERENCES t_p (id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER t_late AFTER DELETE ON djmdPlaylist BEGIN INSERT INTO t_c VALUES (1); END`));
  closed();
  try { await assert.rejects(rb.undoPlaylists(u), /FOREIGN KEY/); } finally { opened(); }
  assert.deepStrictEqual(state(), after, "the commit failed: both as they were");
  withDb((db) => db.exec("DROP TRIGGER t_late"));

  // the database can't be opened at the second look at the process list, however many looks the write takes
  const childProcess = require("child_process"), real = childProcess.execFile, realSync = childProcess.execFileSync;
  let looks = 0;
  childProcess.execFile = (cmd, args, opts, done) => setImmediate(() => done(cmd === "tasklist" ? null : Object.assign(new Error("no match"), { code: 1 }), ""));
  childProcess.execFileSync = (cmd, ...rest) => {
    if (cmd !== "pgrep" && cmd !== "tasklist") return realSync(cmd, ...rest);
    if (++looks > 1) return Buffer.from(cmd === "pgrep" ? "4711\n" : "rekordbox.exe 4711\n");
    if (cmd === "tasklist") return Buffer.from("INFO: No tasks\n");
    throw Object.assign(new Error("no match"), { status: 1 });
  };
  delete process.env.DJHQ_TEST_RB_RUNNING;
  let answer;
  try { answer = await rb.undoPlaylists(u).then(() => "done", (e) => e.code); }
  finally { childProcess.execFile = real; childProcess.execFileSync = realSync; opened(); }
  assert.deepStrictEqual(state(), answer === "done" ? before : after, "answered " + answer);
});

// ---------------- the header's Undo on the rekordbox page: the tree's last_undo ----------------

/** an edit as the page's route sends it (POST /api/rblib/edit) */
async function pageEdit(body) { const b = await withVer(body); closed(); try { return await rbl().edit(b, { page: true }); } finally { opened(); } }
const lastUndo = async () => (await tree()).last_undo;

rbTest("the tree names the page's last change until the next one: vars, the answer of an edit, a restart, rekordbox open and the switch off", async () => {
  const w = await setWorld("page-undo");
  sql("UPDATE djmdContent SET Title = 'Low Tide' WHERE ID = '1003'");
  assert.strictEqual(await lastUndo(), null, "nothing was changed yet");
  const r = await pageEdit({ op: "add", id: "102", content_ids: ["1003"] });
  const line = () => lines()[lines().length - 1];
  assert.strictEqual(line().undo.page, 1);
  const named = { key: "rb:lib", at: line().at, kind: "rb_pl_add", vars: { n: 1, name: "Warm", title: "Low Tide" } };
  assert.deepStrictEqual(r.last_undo, named, "inside the answer of the edit");
  assert.deepStrictEqual(r.undo, [{ key: "rb:lib", at: line().at }]);
  assert.deepStrictEqual(await lastUndo(), named);
  // none of these clears it
  restart(w);
  assert.deepStrictEqual(await lastUndo(), named, "after a restart, and while rekordbox is open");
  await rb.op({ op: "set", on: false });
  assert.deepStrictEqual(await lastUndo(), named, "with the switch off");
  await rb.op({ op: "set", on: true });
  assert.strictEqual((await pageEdit({ op: "add", id: "102", content_ids: ["1003"] })).unchanged, true);
  assert.deepStrictEqual(await lastUndo(), named, "an edit that changes nothing");
  // the next change names that one; a line about one track has its title, one about several only how many
  sql("UPDATE djmdContent SET Title = 'Glass Hours' WHERE ID = '1004'");
  await pageEdit({ op: "add", id: "104", content_ids: ["1001", "1004"] });
  assert.deepStrictEqual((await lastUndo()).vars, { n: 2, name: "Loose" });
  await pageEdit({ op: "remove", id: "104", sids: [(await sidsOf("104")).pop()] });
  assert.deepStrictEqual([(await lastUndo()).kind, (await lastUndo()).vars], ["rb_pl_remove", { n: 1, name: "Loose", title: "Glass Hours" }]);
  // the undo itself: one step, the change before it is not offered
  assert.deepStrictEqual((await undoLast()).undo_report.done, 1);
  assert.strictEqual(await lastUndo(), null);
});

rbTest("the page's Undo is gone after a Set builder export, marked comments and a refusal because rekordbox changed the playlist", async () => {
  const w = await setWorld("page-undo-clear");
  await pageEdit({ op: "add", id: "102", content_ids: ["1003"] });
  assert.ok(await lastUndo());
  await exportSet(makeSet(w, "night", ["a"]));
  assert.strictEqual(await lastUndo(), null, "a Set builder export");
  await pageEdit({ op: "rename", id: "103", name: "Mine" });
  assert.strictEqual((await lastUndo()).kind, "rb_pl_rename");
  core.historyLog("rb:lib", "rb_alt_mark", { n: 1 }, { type: "rbcomment", rows: [] });
  assert.strictEqual(await lastUndo(), null, "marked comments");
  await pageEdit({ op: "add", id: "104", content_ids: ["1002"] });
  assert.ok(await lastUndo());
  sql("INSERT INTO djmdSongPlaylist VALUES ('x1', '104', '1005', 3, 'xu', 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')");
  assert.ok(await lastUndo(), "rekordbox changed the playlist: not known before the Undo is tried");
  const v = await undoLast();
  assert.deepStrictEqual(v.undo_report.error_items.map((x) => x.code), ["undo_pl_changed"]);
  assert.strictEqual(await lastUndo(), null, "refused: the button goes");
  restart(w);
  assert.strictEqual(await lastUndo(), null, "also after a restart");
  await pageEdit({ op: "rename", id: "102", name: "Again" });
  assert.strictEqual((await lastUndo()).kind, "rb_pl_rename", "the next change names itself");
});

rbTest("an export's order: main tracks alone, each with its alternatives under it, or the alternatives at the end", async () => {
  const w = await setWorld("set-order");
  const id = makeAltSet(w), set = core.setsOp({ op: "list" }).sets.find((s) => s.id === id);
  delete require.cache[require.resolve("../dist/setbuilder")];
  const { exportOrder } = require("../dist/setbuilder");
  const names = (mode) => { const r = exportOrder(set, mode); return [r.paths.map((p) => path.basename(p, ".wav")).join(" "), r.repeated, r.empty]; };
  assert.deepStrictEqual(names("main"), ["a b c", [], 1]);
  assert.deepStrictEqual(names("alts"), ["a d b e z f c", ["c.wav", "d.wav"], 1]);
  assert.deepStrictEqual(names("end"), ["a b c d e z f", ["c.wav", "d.wav"], 1]);
  const twice = { ...set, slots: [...set.slots, { id: "x", main: set.slots[0].main, alts: [] }] };
  assert.deepStrictEqual(exportOrder(twice, "main").repeated, ["a.wav"], "a main used twice is there once");
});

rbTest("each export mode writes its order, leaves out what rekordbox doesn't have, and Undo removes the playlist", async () => {
  const w = await setWorld("set-modes");
  const id = makeAltSet(w);
  // contents 1000 to 1005 are a to f
  const want = { main: ["1000", "1001", "1002"], alts: ["1000", "1003", "1001", "1004", "1005", "1002"], end: ["1000", "1001", "1002", "1003", "1004", "1005"] };
  for (const mode of ["main", "alts", "end"]) {
    const r = await exportSet(id, null, mode);
    assert.deepStrictEqual([r.added, r.missing, r.empty], [want[mode].length, mode === "main" ? [] : ["z.wav"], 1], mode);
    const node = await rootList(r.name);
    assert.deepStrictEqual(order(node.id), want[mode], mode);
    closed();
    let v;
    try { v = await core.historyUndo({ refs: r.undo }); } finally { opened(); }
    assert.deepStrictEqual(v.undo_report.errors, [], mode);
    assert.strictEqual(await rootList(r.name), undefined, mode);
  }
  const r = await exportSet(id, null, "whatever");
  assert.deepStrictEqual(order((await rootList(r.name)).id), want.main, "any other mode is the main tracks");
});

rbTest("nothing is written: no main track, no track rekordbox knows, the connection off, rekordbox running", async () => {
  const w = await setWorld("set-nothing");
  const empty = makeSet(w, "Empty", [null]), unknown = makeSet(w, "Unknown", ["z"]), good = makeSet(w, "Good", ["a"]);
  const before = snapshot(), tablesBefore = tables();
  const refused = async (run, code) => {
    await assert.rejects(run, (e) => e.code === code, code);
    assert.deepStrictEqual(snapshot(), before, code + ": nothing was written");
    assert.deepStrictEqual(tables(), tablesBefore);
  };
  await refused(exportSet(empty), "set_export_none");
  await refused(exportSet(unknown), "set_export_none");
  await refused(exportSet("nope"), "set_gone");
  await rb.op({ op: "set", on: false });
  await refused(exportSet(good), "rb_off");
  await rb.op({ op: "set", on: true });
  opened();
  delete require.cache[require.resolve("../dist/setbuilder")];
  await refused(require("../dist/setbuilder").exportSet({ id: good }), "rb_running");
});

rbTest("when the tracks can't be added, the empty playlist is taken back; rekordbox opened in between: it is told", async () => {
  const w = await setWorld("set-half");
  const id = makeSet(w, "Half", ["a", "b"]);
  const before = tables(), xml = xmlNow();
  // the add is refused (the playlist "changed" meanwhile): the playlist goes again, the first error is told
  await assert.rejects(exportSet(id, async (data, real) => data.op === "list" ? { ...(await real(data)), ver: "stale" } : real(data)),
    (e) => e.code === "rb_pl_changed");
  assert.strictEqual(await rootList("Half"), undefined);
  assert.strictEqual(xmlNow(), xml);
  assert.deepStrictEqual(noTech(tables().pl), noTech(before.pl));
  assert.deepStrictEqual(noTech(tables().sp), noTech(before.sp));
  // rekordbox opens between the two edits: neither the add nor its take-back can run
  await assert.rejects(exportSet(id, async (data, real) => { const r = await real(data); if (data.op === "list") opened(); return r; }),
    (e) => e.code === "set_export_left" && e.vars.name === "Half");
  const node = await rootList("Half");
  assert.deepStrictEqual(order(node.id), [], "the empty playlist stayed");
});

rbTest("with DJ HQ reading from its copy, a set is matched against master.db as it is now: a track added, moved or removed since the copy", async () => {
  const w = await setWorld("set-stale");
  const id = makeSet(w, "Stale", ["a", "b", "z", "c"]);
  await rb.op({ op: "sync_set", min: 30 });
  try {
    rb.syncNow(true);
    // changed in rekordbox since the copy: a's entry now points at another recording, b is removed, z is added
    sql("UPDATE djmdContent SET FolderPath = ? WHERE ID = '1000'", w.file("y.wav"));
    sql("UPDATE djmdContent SET rb_local_deleted = 1 WHERE ID = '1001'");
    sql("INSERT INTO djmdContent (ID, FolderPath, FileNameL, rb_local_deleted) VALUES ('2000', ?, 'z.wav', 0)", w.file("z.wav"));
    assert.strictEqual((await tree()).source, "copy");
    assert.ok(rb.readCollection().rows.some((r) => r.content_id === "1001"), "the copy is old");
    const r = await exportSet(id);
    assert.deepStrictEqual([r.added, r.missing], [2, ["a.wav", "b.wav"]]);
    assert.deepStrictEqual(order((await rootList("Stale")).id), ["2000", "1002"]);
    // no master.db to read: the copy does not stand in for it, and nothing is written
    const before = snapshot();
    fs.renameSync(dbFile, dbFile + ".away");
    try { await assert.rejects(exportSet(id), (e) => e.code === "rb_db_missing"); }
    finally { fs.renameSync(dbFile + ".away", dbFile); }
    assert.deepStrictEqual(snapshot(), before);
  } finally { await rb.op({ op: "sync_set", min: 0 }); }
});

test("the rekordbox page has the same strings in English and Polish", () => {
  const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => v && typeof v === "object" && !("other" in v) ? flat(v, pre + k + ".") : [pre + k]);
  const en = flat(dict("en", "rblib")).sort(), pl = flat(dict("pl", "rblib")).sort();
  assert.ok(en.length > 40);
  assert.deepStrictEqual(pl, en);
  for (const lang of ["en", "pl"]) {
    const d = dict(lang, "rblib");
    for (const k of ["one", "other"]) assert.ok(d.list.tracks[k] && d.sub.playlists[k], lang + " plural " + k);
    if (lang === "pl") for (const k of ["few", "many"]) assert.ok(d.list.tracks[k] && d.sub.playlists[k] && d.tags.values[k], "pl plural " + k);
    for (let n = 1; n <= 11; n++) assert.ok(d.op[n], lang + " operator " + n);
  }
});

// ======================= finding rekordbox: a moved database, detect, music folders =======================

/** the places of the two systems the tests stand in for; all file access is a map in memory */
const SYSTEMS = {
  mac: { platform: "darwin", home: "/Users/me", appData: "", sep: "/",
    dflt: "/Users/me/Library/Pioneer/rekordbox/master.db",
    options: "/Users/me/Library/Application Support/Pioneer/rekordboxAgent/storage/options.json",
    file: "/Volumes/Ext/rb/master.db", dir: "/Volumes/Ext/rb" },
  win: { platform: "win32", home: "C:\\Users\\me", appData: "C:\\Users\\me\\AppData\\Roaming", sep: "\\",
    dflt: "C:\\Users\\me\\AppData\\Roaming\\Pioneer\\rekordbox\\master.db",
    options: "C:\\Users\\me\\AppData\\Roaming\\Pioneer\\rekordboxAgent\\storage\\options.json",
    file: "D:\\rb\\master.db", dir: "D:\\rb" },
};
/** `opts`: the text of the options file (null: there is none); `kinds`: path to "file" or "dir" */
function envOf(sys, opts, kinds = {}) {
  return { platform: sys.platform, home: sys.home, appData: sys.appData,
    readFile: (p) => (p === sys.options ? opts : null),
    kind: (p) => kinds[p] || null };
}
const optionsOf = (form, value) => JSON.stringify({ options: form === "array" ? [["other", "x"], ["db-path", value]] : { other: "x", "db-path": value } });

test("without a usable options file rekordbox's database is in its default place", () => {
  for (const [name, sys] of Object.entries(SYSTEMS)) {
    const dflt = { path: sys.dflt, moved: false, defaultPath: sys.dflt };
    const none = rb.resolveMasterDb(envOf(sys, null));
    assert.deepStrictEqual(none, dflt, name + " no options file");
    const cases = {
      "a relative path": [optionsOf("array", "rb/master.db"), { "rb/master.db": "file" }],
      "a number": [optionsOf("object", 7), {}],
      "an empty value": [optionsOf("object", ""), {}],
      "no db-path": [JSON.stringify({ options: [["other", "x"]] }), { [sys.file]: "file" }],
      "no options": [JSON.stringify({ version: 1 }), { [sys.file]: "file" }],
      "options that is a string": [JSON.stringify({ options: "db-path" }), { [sys.file]: "file" }],
      "broken JSON": ["{ \"options\": [[\"db-path\", ", { [sys.file]: "file" }],
      "an empty file": ["", { [sys.file]: "file" }],
    };
    for (const [why, [text, kinds]] of Object.entries(cases)) assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, text, kinds)), dflt, name + ": " + why);
  }
  assert.strictEqual(SYSTEMS.mac.dflt, "/Users/me/Library/Pioneer/rekordbox/master.db");
  assert.strictEqual(SYSTEMS.win.dflt, "C:\\Users\\me\\AppData\\Roaming\\Pioneer\\rekordbox\\master.db");
});

test("db-path moves rekordbox's database: the file or its folder, in either form of the options", () => {
  for (const [name, sys] of Object.entries(SYSTEMS)) {
    for (const form of ["array", "object"]) {
      const asFile = rb.resolveMasterDb(envOf(sys, optionsOf(form, sys.file), { [sys.file]: "file" }));
      assert.deepStrictEqual(asFile, { path: sys.file, moved: true, defaultPath: sys.dflt }, `${name} ${form} file`);
      const asDir = rb.resolveMasterDb(envOf(sys, optionsOf(form, sys.dir), { [sys.dir]: "dir", [sys.file]: "file" }));
      assert.deepStrictEqual(asDir, { path: sys.file, moved: true, defaultPath: sys.dflt }, `${name} ${form} folder`);
    }
  }
  // Windows takes forward slashes too
  const win = SYSTEMS.win;
  const slashed = rb.resolveMasterDb(envOf(win, optionsOf("array", "D:/rb/master.db"), { [win.file]: "file" }));
  assert.deepStrictEqual(slashed, { path: win.file, moved: true, defaultPath: win.dflt });
});

test("U55: a moved database whose master.db is gone is still the one in use while its folder is there", () => {
  for (const [name, sys] of Object.entries(SYSTEMS)) {
    const moved = { path: sys.file, moved: true, defaultPath: sys.dflt };
    for (const form of ["array", "object"]) {
      assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf(form, sys.dir), { [sys.dir]: "dir" })), moved, `${name} ${form}: a folder without master.db`);
      assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf(form, sys.file), { [sys.dir]: "dir" })), moved, `${name} ${form}: a master.db that is gone, its folder there`);
    }
    assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf("array", sys.file), {})), { path: sys.file, moved: true, defaultPath: sys.dflt, away: true }, name + ": neither the file nor its folder is there");
    assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf("array", sys.dir), { [sys.dir]: "dir", [sys.file]: "dir" })), moved, name + ": a folder called master.db is still the set place, never the default");
    const other = sys.dir + sys.sep + "synthetic.wav";
    assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf("array", other), { [sys.dir]: "dir" })), { path: other + sys.sep + "master.db", moved: true, defaultPath: sys.dflt, away: true }, name + ": a missing file that is not called master.db");
  }
});

test("U42: a moved database's place that is gone is reported away, never the default", () => {
  for (const [name, sys] of Object.entries(SYSTEMS)) {
    const away = { path: sys.file, moved: true, defaultPath: sys.dflt, away: true };
    for (const form of ["array", "object"]) {
      assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf(form, sys.file), {})), away, `${name} ${form}: the file form, nothing there`);
      assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf(form, sys.dir), {})), away, `${name} ${form}: the folder form, nothing there`);
    }
    // a gone value that is the default place is the default, not a moved database
    assert.deepStrictEqual(rb.resolveMasterDb(envOf(sys, optionsOf("array", sys.dflt), {})), { path: sys.dflt, moved: false, defaultPath: sys.dflt }, name + ": the default place itself");
  }
});

test("U42: a db-path at the root of a drive that is gone is away, never the default", () => {
  const mac = SYSTEMS.mac, win = SYSTEMS.win;
  const away = { path: "/Volumes/Music/master.db", moved: true, defaultPath: mac.dflt, away: true };
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(mac, optionsOf("array", "/Volumes/Music"), { "/Volumes": "dir" })), away, "the folder form");
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(mac, optionsOf("array", "/Volumes/Music/master.db"), { "/Volumes": "dir" })), away, "the file form");
  const there = { path: "/Volumes/Music/master.db", moved: true, defaultPath: mac.dflt };
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(mac, optionsOf("array", "/Volumes/Music"), { "/Volumes": "dir", "/Volumes/Music": "dir" })), there, "the drive is back");
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(win, optionsOf("array", "E:\\"), {})), { path: "E:\\master.db", moved: true, defaultPath: win.dflt, away: true }, "Windows: the root of a drive");
});

test("a db-path that names the default place is not a moved database", () => {
  const mac = SYSTEMS.mac, win = SYSTEMS.win;
  assert.strictEqual(rb.resolveMasterDb(envOf(mac, optionsOf("array", mac.dflt), { [mac.dflt]: "file" })).moved, false);
  const folder = "/Users/me/Library/Pioneer/rekordbox";
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(mac, optionsOf("array", folder), { [folder]: "dir", [mac.dflt]: "file" })), { path: mac.dflt, moved: false, defaultPath: mac.dflt });
  const upper = win.dflt.toUpperCase();
  const r = rb.resolveMasterDb(envOf(win, optionsOf("object", upper), { [upper]: "file" }));
  assert.strictEqual(r.moved, false);
  assert.strictEqual(r.path, upper);
  assert.strictEqual(r.defaultPath, win.dflt);
});

test("U43: db-path naming a file that is not master.db never makes that file the database", () => {
  for (const [name, sys] of Object.entries(SYSTEMS)) {
    const wav = sys.dir + sys.sep + "synthetic.wav";
    const r = rb.resolveMasterDb(envOf(sys, optionsOf("array", wav), { [wav]: "file" }));
    assert.deepStrictEqual(r, { path: wav + sys.sep + "master.db", moved: true, defaultPath: sys.dflt, away: true }, name);
  }
  const win = SYSTEMS.win, mac = SYSTEMS.mac;
  const upper = "D:\\rb\\MASTER.DB";
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(win, optionsOf("array", upper), { [upper]: "file" })), { path: upper, moved: true, defaultPath: win.dflt });
  const mixed = "/Volumes/Ext/rb/Master.db";
  assert.deepStrictEqual(rb.resolveMasterDb(envOf(mac, optionsOf("array", mixed), { [mixed]: "file" })), { path: mixed, moved: true, defaultPath: mac.dflt });
});

test("with DJHQ_RB_DB set the database path is that file and nothing real is read", () => {
  assert.strictEqual(rb.masterDbPath(), process.env.DJHQ_RB_DB);
});

/** proposeFolders over made-up paths: `gone` are folders that don't exist */
const propose = (sys, paths, gone = []) => rb.proposeFolders(paths, { platform: sys.platform, home: sys.home, exists: (p) => !gone.includes(p) });

test("folders to offer: tracks under the home's Music give that one folder with their sum", () => {
  const mac = SYSTEMS.mac;
  const got = propose(mac, ["/Users/me/Music/House/a.mp3", "/Users/me/Music/House/b.mp3", "/Users/me/Music/Techno/x/c.wav"]);
  assert.deepStrictEqual(got, [{ path: "/Users/me/Music", files: 3 }]);
  // one folder alone is that folder, however deep
  assert.deepStrictEqual(propose(mac, ["/Users/me/Music/House/Deep/a.mp3", "/Users/me/Music/House/Deep/b.mp3"]), [{ path: "/Users/me/Music/House/Deep", files: 2 }]);
  // empty and relative paths are skipped; a track right in the home is its own folder
  assert.deepStrictEqual(propose(mac, ["", "rel/a.mp3", "/Users/me/a.mp3"]), [{ path: "/Users/me", files: 1 }]);
  assert.deepStrictEqual(propose(mac, []), []);
});

test("folders to offer: an external drive on macOS and the drives of Windows", () => {
  const mac = SYSTEMS.mac;
  assert.deepStrictEqual(propose(mac, ["/Volumes/Ext/Music/A/a.mp3", "/Volumes/Ext/Music/B/b.mp3", "/Volumes/Ext/Other/c.mp3", "/Volumes/Two/x/d.mp3"]),
    [{ path: "/Volumes/Ext/Music", files: 2 }, { path: "/Volumes/Ext/Other", files: 1 }, { path: "/Volumes/Two/x", files: 1 }]);
  assert.deepStrictEqual(propose(mac, ["/Volumes/Ext/Music/A/a.mp3", "/Volumes/Ext/Music/B/b.mp3"]), [{ path: "/Volumes/Ext/Music", files: 2 }]);
  assert.deepStrictEqual(propose(mac, ["/Music/A/a.mp3", "/Music/B/b.mp3", "/Other/c.mp3"]), [{ path: "/Music", files: 2 }, { path: "/Other", files: 1 }]);
  const win = SYSTEMS.win;
  assert.deepStrictEqual(propose(win, ["C:\\Users\\me\\Music\\A\\a.mp3", "C:\\Users\\me\\Music\\B\\b.mp3", "D:\\Music\\House\\c.mp3", "D:\\Music\\Techno\\d.mp3", "D:\\Music\\Techno\\e.mp3"]),
    [{ path: "D:\\Music", files: 3 }, { path: "C:\\Users\\me\\Music", files: 2 }]);
  assert.deepStrictEqual(propose(win, ["C:\\Users\\me\\Music\\A\\a.mp3", "D:\\Music\\House\\c.mp3"]),
    [{ path: "C:\\Users\\me\\Music\\A", files: 1 }, { path: "D:\\Music\\House", files: 1 }]);
});

test("folders to offer: Windows paths in one group whatever the slashes and letter case", () => {
  const win = SYSTEMS.win;
  const got = propose(win, ["D:/Music/House/a.mp3", "d:\\music\\Techno\\b.mp3", "D:\\MUSIC\\House\\c.mp3"]);
  assert.deepStrictEqual(got, [{ path: "D:\\Music", files: 3 }]);
  // the casing of the first track of the group
  assert.deepStrictEqual(propose(win, ["d:\\music\\house\\a.mp3", "D:\\Music\\House\\b.mp3"]), [{ path: "d:\\music\\house", files: 2 }]);
  // a drive root alone
  assert.deepStrictEqual(propose(win, ["E:\\a.mp3"]), [{ path: "E:\\", files: 1 }]);
});

test("folders to offer: a gone folder is not proposed; the biggest first; five at most", () => {
  const mac = SYSTEMS.mac;
  assert.deepStrictEqual(propose(mac, ["/Volumes/Ext/Music/a.mp3", "/Users/me/Music/b.mp3"], ["/Volumes/Ext/Music"]), [{ path: "/Users/me/Music", files: 1 }]);
  assert.deepStrictEqual(propose(mac, ["/Users/me/Music/a.mp3"], ["/Users/me/Music"]), []);
  // the same count: by path; then by count first
  assert.deepStrictEqual(propose(mac, ["/Music/b.mp3", "/Zed/b.mp3", "/Alpha/b.mp3", "/Big/a.mp3", "/Big/b.mp3"]),
    [{ path: "/Big", files: 2 }, { path: "/Alpha", files: 1 }, { path: "/Music", files: 1 }, { path: "/Zed", files: 1 }]);
  const many = [];
  for (let i = 1; i <= 8; i++) for (let j = 0; j < i; j++) many.push(`/Top${i}/t${j}.mp3`);
  const five = propose(mac, many);
  assert.deepStrictEqual(five.map((x) => [x.path, x.files]), [["/Top8", 8], ["/Top7", 7], ["/Top6", 6], ["/Top5", 5], ["/Top4", 4]]);
});

rbTest("detect: rekordbox 6 or 7 found with its music folders, rekordbox 5 alone, and no writes", async () => {
  if (process.platform !== "darwin" && process.platform !== "win32") {
    assert.deepStrictEqual(await rb.op({ op: "detect" }), { supported: false });
    return;
  }
  opened();
  const w = await world("detect");
  const files = ["a.wav", "b.wav", "c.wav"].map((n) => w.file(n));
  for (const f of files) tone(f);
  masterDb(files);
  const before = fs.readFileSync(dbFile);
  const r = await rb.op({ op: "detect" });
  assert.deepStrictEqual(r, { supported: true, driver: true, db_found: true, db_path: dbFile, db_moved: false, rb5: false, running: true,
    folders: [{ path: w.music, files: 3 }] });
  assert.ok(fs.readFileSync(dbFile).equals(before), "detect wrote to the database");
  closed();
  try { assert.strictEqual((await rb.op({ op: "detect" })).running, false); } finally { opened(); }
  // only rekordbox 5: its library next to where the database would be
  fs.renameSync(dbFile, dbFile + ".away");
  const lib5 = path.join(path.dirname(dbFile), "datafile.edb");
  try {
    fs.writeFileSync(lib5, "x");
    const five = await rb.op({ op: "detect" });
    assert.deepStrictEqual(five, { supported: true, driver: true, db_found: false, db_path: dbFile, db_moved: false, rb5: true, running: false, folders: [] });
  } finally { fs.rmSync(lib5, { force: true }); fs.renameSync(dbFile + ".away", dbFile); }
  const none = await rb.op({ op: "detect" });
  assert.strictEqual(none.rb5, false);
});

(async () => {
  let passed = 0, failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  try { core.shutdown(); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch { console.log("(temp folder left: " + TMP + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
