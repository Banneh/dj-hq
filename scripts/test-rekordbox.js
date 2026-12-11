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
// the process check is stood in for: nothing is written until a test says rekordbox is closed
process.env.DJHQ_TEST_RB_RUNNING = "yes";

const core = require("../dist/core");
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

rbTest("a converted, renamed and restored file stays the same rekordbox track", async () => {
  const w = await rbWorld("rb-follow");
  const a = w.file("a.wav"), b = w.file("b.flac"), c = w.file("c.wav");
  const origA = wav24(a), origB = flac(b);
  wav24(c, 330);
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
  const one = await core.inboxMoveOne({ file: "k.wav", id: 1 }), two = await core.inboxMoveOne({ file: "u.wav", id: 2 });
  assert.deepStrictEqual(queue(), { pending: [one.path, two.path], renames: [{ from: known, to: one.path }, { from: unknown, to: two.path }], changed: [] });
  await write();
  assert.deepStrictEqual(queue(), EMPTY);
  assert.strictEqual(row(1000).FolderPath, one.path, "the track rekordbox had follows the file");
  assert.deepStrictEqual(rows().map((r) => r.FolderPath).sort(), [one.path, two.path]);

  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  assert.deepStrictEqual(queue(), { pending: [], renames: [{ from: one.path, to: known }], changed: [] });
  await write();
  assert.strictEqual(row(1000).FolderPath, known);
});

rbTest("a move undone while it waits leaves nothing queued", async () => {
  const w = await rbWorld("rb-move-undo");
  tone(path.join(w.inbox, "m.wav"));
  masterDb();
  const one = await core.inboxMoveOne({ file: "m.wav", id: 1 });
  await core.historyUndo({ refs: [{ key: one.ref.key, at: one.ref.at }] });
  assert.deepStrictEqual(queue(), EMPTY);
  await write();
  assert.deepStrictEqual(rows(), []);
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
  const move = async (name, id, freq) => { tone(path.join(w.inbox, name), undefined, freq); return core.inboxMoveOne({ file: name, id }); };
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
