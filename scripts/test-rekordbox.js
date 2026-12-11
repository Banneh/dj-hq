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
const { execFileSync } = require("child_process");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-rb-test-"));
process.env.DJHQ_DATA_DIR = path.join(TMP, "env-data");
process.env.DJHQ_RB_DB = path.join(TMP, "rekordbox", "master.db");

const core = require("../dist/core");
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

const track = (id) => ({ id, title: "T" + id, user: "U", pub_artist: null, dur: 1, url: "https://soundcloud.com/u/t" + id, art: "" });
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
    convert: async (run = "run-" + name) => { core.claimTagRun("convert", run); const v = await core.convertAll(); assert.deepStrictEqual(v.convert_report.errors, []); return v; },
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
  const r = await core.inboxMoveOne({ file: "m.wav", id: 1 });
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
