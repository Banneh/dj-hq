/* Offline checks that no file is lost: deleting from the collection and putting back, moving downloads in,
 * replacing a file only when asked, and the bulk runs.
 *
 *   npm run test:file-moves
 *
 * The server runs in this process on temp folders; nothing leaves the computer; audio is synthetic and
 * nothing plays it. */
"use strict";
const assert = require("assert");
const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "djhq-moves-")));
// the server part must never find this computer's rekordbox
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);
  throw new Error("a test must not reach " + url.hostname);
};

const core = require("../dist/core");
const { startServer } = require("../dist/server");
const { writeZip } = require("./screens/zip");
const FFMPEG = require("ffmpeg-static");

let failed = 0, passed = 0;
const pending = [];
const test = (name, fn) => pending.push({ name, fn });

// ---------------- the world ----------------

let tone = 200;
/** a synthetic track with its own tone, so no two calls give the same audio */
function audio(p, secs = 30, args = []) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  execFileSync(FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${tone += 7}:d=${secs}`, ...args, p]);
  return p;
}
const sha = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
/** every file under a folder: relative path -> SHA-1 */
function shas(dir) {
  const out = {};
  const walk = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + "/");
      else out[rel + e.name] = sha(path.join(d, e.name));
    }
  };
  walk(dir, "");
  return out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null, base = "", world = null;
/** a fresh data folder, music folder and downloads folder; `tracks`: the playlist's, [id, artist, title, seconds] */
async function fresh(tracks = [], extra = {}) {
  await close();
  const dir = fs.mkdtempSync(path.join(tmp, "w-"));
  const w = { data: path.join(dir, "data"), music: path.join(dir, "music"), inbox: path.join(dir, "downloads") };
  for (const d of Object.values(w)) fs.mkdirSync(d, { recursive: true });
  const libraries = tracks.length ? [{ id: "lib1", uid: "b1b1b1b1b1b10001", dir: "", url: "https://soundcloud.com/velourstatic/sets/one",
    playlist: { title: "Set 1", url: "https://soundcloud.com/velourstatic/sets/one", tracks: tracks.map(([id, user, title, secs]) =>
      ({ id, user, title, dur: secs, url: `https://soundcloud.com/velourstatic/t${id}` })) } }] : [];
  fs.writeFileSync(path.join(w.data, "state.json"), JSON.stringify({
    collection: { roots: [{ id: "r1", path: w.music, uid: "aaaaaaaaaaaa0001", subfolders: true }] },
    libraries, active: libraries.length ? "lib1" : null, inbox_dir: w.inbox, ...extra,
  }));
  world = w;
  await open();
  return w;
}
async function open() {
  server = await startServer({ dataDir: world.data, port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
  core.collDirty();
}
async function close() {
  if (!server) return;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  server = null;
  core.shutdown();
}
/** the app closed and opened again */
async function restart() { await close(); await open(); }

async function get(route) { return (await realFetch(base + route)).json(); }
async function post(route, body = {}) {
  const r = await realFetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
async function refused(route, body, code) {
  const r = await post(route, body);
  assert.strictEqual(r.code, code, `${route} ${JSON.stringify(body)} answered ${JSON.stringify(r).slice(0, 300)}`);
  return r;
}
const rows = async () => (await post("/api/collection/view")).files;
/** the collection view once the files' audio is compared (duplicates) */
async function compared() {
  for (let i = 0; i < 600; i++) {
    const v = await post("/api/collection/view");
    if (!v.dups_pending) return v.files;
    await sleep(100);
  }
  throw new Error("the files were never compared");
}
/** the groups Restore originals shows of a kind, their files */
async function kept(kind) {
  const v = await post("/api/backups");
  return v.libs.flatMap((l) => l.groups).filter((g) => g.kind === kind).flatMap((g) => g.files);
}
/** history lines on 6000 other items: more than the history keeps */
function fillHistory() {
  for (let i = 0; i < 6000; i++) core.historyLog("t:" + (900000 + i), "name", {});
  core.saveState();
}

/** three copies of one recording in a folder of their own */
async function copies(w) {
  const a = audio(path.join(w.music, "a", "Velour Static - Ember.wav"));
  const b = path.join(w.music, "b", "Velour Static - Ember copy.wav"), c = path.join(w.music, "c", "Velour Static - Ember (2).wav");
  for (const p of [b, c]) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.copyFileSync(a, p); }
  return [a, b, c];
}

// ---------------- put away: deleting and putting back ----------------

test("deleted files are in Restore originals after a restart and a full history, and come back as they were", async () => {
  const w = await fresh();
  const [a, b, c] = await copies(w);
  const before = shas(w.music);
  await compared();
  const v = await post("/api/collection/delete", { files: [b, c], keep_copy: true });
  assert.strictEqual(v.delete_report && v.delete_report.done, 2, JSON.stringify(v).slice(0, 400));
  assert.ok(v.delete_report.run, "the report names its run");
  assert.ok(fs.existsSync(a) && !fs.existsSync(b) && !fs.existsSync(c));
  await restart();
  // a later bulk run: the history keeps its own lines from now on, not this delete's
  const extra = audio(path.join(w.music, "Velour Static - Extra.wav"), 32);
  await post("/api/collection/delete", { files: [extra] });
  fillHistory();
  assert.ok(!core.STATE.history["f:" + b], "the history forgot the delete");
  const list = (await kept("deleted")).filter((f) => !f.name.includes("Extra"));
  assert.deepStrictEqual(list.map((f) => f.state), ["can", "can"], JSON.stringify(list));
  const r = await post("/api/restore", { ids: list.map((f) => f.id) });
  assert.strictEqual(r.restore_report.done, 2, JSON.stringify(r.restore_report));
  assert.deepStrictEqual(shas(w.music), before);
  assert.deepStrictEqual((await kept("deleted")).map((f) => f.name.includes("Extra")), [true]);
});

test("nothing is put back over a file; a subfolder that is gone is made again", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "sub", "Velour Static - Alone.wav"));
  const was = sha(a);
  await post("/api/collection/delete", { files: [a] });
  audio(a);
  const other = sha(a);
  let [f] = await kept("deleted");
  assert.strictEqual(f.state, "taken", JSON.stringify(f));
  const r = await post("/api/restore", { ids: [f.id] });
  assert.strictEqual(r.restore_report.done, 0);
  assert.strictEqual(sha(a), other, "the file in its place is untouched");
  fs.rmSync(path.dirname(a), { recursive: true });
  [f] = await kept("deleted");
  assert.strictEqual(f.state, "can", JSON.stringify(f));
  await post("/api/restore", { ids: [f.id] });
  assert.strictEqual(sha(a), was);
});

/** another file under the name of a kept one, as after the backups were emptied and the name taken again */
const takeName = (p) => { assert.ok(fs.existsSync(p), "the premise: a backup is at " + p); fs.writeFileSync(p, Buffer.concat([fs.readFileSync(p), Buffer.from("another")])); };

test("Undo does not use another file that is under a backup's name by now, and says why", async () => {
  for (const which of ["the file that came", "the file that was replaced"]) {
    const { world, ref, w } = await replacedByAiff();
    const u = core.STATE.history[ref.key].find((e) => e.at === ref.at).undo;
    takeName(which === "the file that came" ? path.join(w.data, "originals", ...u.wav.split("/")) : u.kept[1]);
    const now = world();
    const r = (await post("/api/undo", { refs: [ref] })).undo_report;
    assert.deepStrictEqual([r.done, r.error_items.map((e) => e.code)], [0, ["undo_backup_changed"]], which + " " + JSON.stringify(r));
    assert.deepStrictEqual(world(), now, which);
  }
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Alone.wav")), was = sha(a);
  const d = await post("/api/collection/delete", { files: [a] });
  const ref = d.delete_report.undo[0], line = () => core.STATE.history[ref.key].find((e) => e.at === ref.at);
  const at = line().undo.at, bytes = fs.readFileSync(at), times = fs.statSync(at);
  takeName(at);
  const r = (await post("/api/undo", { refs: [ref] })).undo_report;
  assert.deepStrictEqual(r.error_items.map((e) => e.code), ["undo_backup_changed"], JSON.stringify(r));
  assert.ok(!fs.existsSync(a));
  // a line from 4.1.0 names no size and time: it is taken as before
  fs.writeFileSync(at, bytes); fs.utimesSync(at, times.atime, times.mtime);
  delete line().undo.kf;
  assert.strictEqual((await post("/api/undo", { refs: [ref] })).undo_report.done, 1);
  assert.strictEqual(sha(a), was);
});

test("delete unmatched copies never takes the last copy", async () => {
  const w = await fresh();
  const [a, b, c] = await copies(w);
  const lone = audio(path.join(w.music, "Velour Static - Lone.wav"), 31);
  await compared();
  const before = shas(w.music);
  let v = await post("/api/collection/delete", { files: [a, b, c], keep_copy: true });
  assert.strictEqual(v.delete_report.done, 0, JSON.stringify(v.delete_report));
  assert.deepStrictEqual(v.delete_report.error_items.map((e) => e.code), ["delete_last_copy", "delete_last_copy", "delete_last_copy"]);
  v = await post("/api/collection/delete", { files: [lone], keep_copy: true });
  assert.strictEqual(v.delete_report.error_items[0].code, "delete_last_copy", "no known copy at all");
  assert.deepStrictEqual(shas(w.music), before);
  // the copy that would stay goes away before the run
  fs.renameSync(c, path.join(path.dirname(w.music), "moved-away.wav"));
  v = await post("/api/collection/delete", { files: [a, b], keep_copy: true });
  assert.strictEqual(v.delete_report.done, 0, JSON.stringify(v.delete_report));
  assert.ok(fs.existsSync(a) && fs.existsSync(b));
});

/** a track with a changing level and noise, the same on every call; `intro`: its first 10 seconds are another one */
function beat(p, { intro = false, secs = 120, args = [] } = {}) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const body = "0.5*sin(2*PI*220*t)*abs(sin(1.3*t))+0.3*random(0)*abs(sin(4.1*t))*abs(sin(0.21*t))";
  const other = "0.5*sin(2*PI*330*t)*abs(sin(5.7*t))";
  execFileSync(FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc='${intro ? `if(lt(t,10),${other},${body})` : body}':s=44100:d=${secs}`, ...args, p]);
  return p;
}

test("delete unmatched copies compares the whole recording, not only the parts duplicates are found by", async () => {
  const w = await fresh();
  const stays = beat(path.join(w.music, "a", "Velour Static - Ember.wav"));
  const same = path.join(w.music, "b", "Velour Static - Ember copy.wav");
  fs.mkdirSync(path.dirname(same), { recursive: true }); fs.copyFileSync(stays, same);
  const mp3 = beat(path.join(w.music, "c", "Velour Static - Ember.mp3"), { args: ["-b:a", "192k"] });
  const aiff = beat(path.join(w.music, "c", "Velour Static - Ember.aif"));
  const other = beat(path.join(w.music, "d", "Velour Static - Ember (long intro).wav"), { intro: true });
  const rows = await compared();
  const group = (p) => rows.find((r) => r.path === p).dup;
  assert.ok(group(other) && group(other).group === group(stays).group, "the premise: taken for copies by the sampled parts");
  const v = await post("/api/collection/delete", { files: [same, mp3, aiff, other], keep_copy: true });
  assert.deepStrictEqual([v.delete_report.done, v.delete_report.error_items.map((e) => e.code)], [3, ["delete_not_copy"]], JSON.stringify(v.delete_report));
  assert.ok(fs.existsSync(other) && fs.existsSync(stays));
  assert.deepStrictEqual([same, mp3, aiff].map((p) => fs.existsSync(p)), [false, false, false]);
});

test("delete unmatched copies decodes the file that stays again once another is under its name", async () => {
  const w = await fresh();
  const stays = beat(path.join(w.music, "a", "Velour Static - Ember.wav"));
  const mp3 = beat(path.join(w.music, "c", "Velour Static - Ember.mp3"), { args: ["-b:a", "192k"] });
  const aiff = beat(path.join(w.music, "c", "Velour Static - Ember.aif"));
  const another = beat(path.join(path.dirname(w.music), "another.wav"), { intro: true });
  await compared();
  const real = fs.linkSync;
  // a sync swaps the file that stays right after the first copy went
  fs.linkSync = (from, to) => { const r = real(from, to); if (from === mp3) fs.writeFileSync(stays, fs.readFileSync(another)); return r; };
  let v;
  try { v = await post("/api/collection/delete", { files: [mp3, aiff], keep_copy: true }); }
  finally { fs.linkSync = real; }
  assert.deepStrictEqual([v.delete_report.done, v.delete_report.error_items.map((e) => e.code)], [1, ["delete_not_copy"]], JSON.stringify(v.delete_report));
  assert.ok(fs.existsSync(aiff) && !fs.existsSync(mp3));
});

test("a delete run stops after the file it is on, and says so", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - One.wav")), b = audio(path.join(w.music, "Velour Static - Two.wav"));
  const real = fs.linkSync;
  fs.linkSync = (from, to) => { if (from === a) core.stopFileRun(); return real(from, to); };   // (/api/collection/delete/stop)
  let v;
  try {
    const held = audio(path.join(w.music, "Velour Static - Three.wav"));
    v = await post("/api/collection/delete", { files: [a, b, held] });
  } finally { fs.linkSync = real; }
  assert.strictEqual(v.delete_report.stopped, true, JSON.stringify(v.delete_report));
  assert.ok(v.delete_report.done < 3 && fs.existsSync(path.join(w.music, "Velour Static - Three.wav")), JSON.stringify(v.delete_report));
  assert.strictEqual(v.delete_report.undo.length, v.delete_report.done);
  assert.strictEqual((await post("/api/collection/delete/stop")).files.running, false);
});

/** `op`, with the database remembered as it is on disk right after the first file lands in a backup's place; then the
 *  app is opened on that database, as after a kill at that moment (`undo`: put the files back to that moment too) */
async function killedAfterBackup(op, undo = () => {}) {
  const snap = path.join(tmp, "killed.db"), real = fs.linkSync;
  fs.rmSync(snap, { force: true });
  fs.linkSync = (from, to) => {
    real(from, to);
    if (!fs.existsSync(snap) && to.split(path.sep).includes("replaced")) core.backupDb(snap);
  };
  try { await op(); } finally { fs.linkSync = real; }
  assert.ok(fs.existsSync(snap), "the premise: a file went to the backups");
  await close();
  for (const f of fs.readdirSync(world.data)) if (/\.(db|sqlite)($|-)/.test(f)) fs.rmSync(path.join(world.data, f));
  fs.copyFileSync(snap, path.join(world.data, "djhq.db"));
  undo();
  await open();
}

test("a kill right after a delete moved the file: it shows in Restore originals", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Kill.wav")), was = sha(a);
  await rows();
  await killedAfterBackup(() => post("/api/collection/delete", { files: [a] }));
  const [k] = await kept("deleted");
  assert.ok(k && k.state === "can", JSON.stringify((await post("/api/backups")).libs));
  await post("/api/restore", { ids: [k.id] });
  assert.strictEqual(sha(a), was);
});

test("a kill right after a replaced file was moved aside: it shows in Restore originals", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const old = audio(path.join(w.music, "Velour Static - Tide.mp3")), was = sha(old);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const [it] = (await post("/api/inbox")).items;
  await killedAfterBackup(() => post("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp }));
  const [k] = await kept("replaced");
  assert.ok(k, JSON.stringify((await post("/api/backups")).libs));
  await post("/api/restore", { ids: [k.id] });
  assert.strictEqual(sha(old), was);
});

test("a kill right after a converted WAV was moved aside: it shows in Restore originals", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { aiff_auto: true } });
  // the track's backup is taken already, so this original goes to replaced/, where only a record says what it is
  const a = audio(path.join(w.music, "Velour Static - Tide.wav"));
  await rows();
  assert.strictEqual((await post("/api/aiff", { files: [a] })).aiff_report.done, 1);
  const b = audio(a), was = sha(b);
  fs.rmSync(a.replace(/wav$/, "aif"));
  core.collDirty();
  await killedAfterBackup(() => post("/api/aiff", { files: [a] }), () => fs.rmSync(a.replace(/wav$/, "aif"), { force: true }));
  const all = (await post("/api/backups")).libs.flatMap((l) => l.groups.flatMap((g) => g.files));
  assert.ok(all.some((k) => /replaced/.test(k.id)), JSON.stringify(all));
});

test("a file left half copied by a kill is cleared away, and the whole one stays", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Half.wav")), was = sha(a);
  await rows();
  await killedAfterBackup(() => post("/api/collection/delete", { files: [a] }), () => {
    // the copy to the backups had got half way, and the file had not left
    const at = path.join(w.data, "originals", "_loose", "replaced", path.basename(a));
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const [copy] = walk(path.join(w.data, "originals")).filter((p) => p.endsWith(path.basename(a)));
    void at;
    fs.copyFileSync(copy, a);
    fs.truncateSync(copy, fs.statSync(copy).size >> 1);
  });
  assert.strictEqual(sha(a), was);
  assert.deepStrictEqual(await kept("deleted"), []);
  const left = (await post("/api/backups")).libs.reduce((n, l) => n + (l.other ? l.other.files : 0), 0);
  assert.strictEqual(left, 0, "the half copy is gone");
});

test("nothing is moved while DJ HQ can't save the record of it", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Unsaved.wav")), was = sha(a);
  await rows();
  const real = core.backupDb;
  void real;
  const store = require("../dist/store"), save = store.save;
  store.save = () => { throw new Error("disk full"); };
  try { await post("/api/collection/delete", { files: [a] }); } finally { store.save = save; }
  assert.strictEqual(sha(a), was, "still where it was");
});

/** a download that replaces the track's file and becomes an AIFF on the way in: the world before, and after */
async function replacedByAiff(oldName = "Velour Static - Tide.mp3", extra = {}) {
  const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { aiff_auto: true, ...extra } });
  const old = audio(path.join(w.music, ...oldName.split("/")));
  const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const [it] = (await post("/api/inbox")).items;
  const world = () => [shas(w.music), shas(w.inbox)];
  const before = world();
  const m = await post("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp });
  assert.ok(m.move_report && !fs.existsSync(dl), JSON.stringify(m).slice(0, 300));
  const ref = m.move_report.undo[0];
  const undone = () => core.STATE.history[ref.key].find((e) => e.at === ref.at).undone;
  return { w, old, before, world, ref, undone };
}

test("Undo of a replacement brings back both files, the WAV a move made an AIFF of too", async () => {
  const { before, world, ref, w } = await replacedByAiff();
  assert.ok(fs.existsSync(path.join(w.music, "Velour Static - Tide.aif")), "the premise");
  const r = (await post("/api/undo", { refs: [ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items], [1, []]);
  assert.deepStrictEqual(world(), before);
  assert.deepStrictEqual((await post("/api/backups")).libs.flatMap((l) => l.groups), [], "nothing left to restore");
});

test("Undo of such a move made before the backup was written down finds it by the conversion's record", async () => {
  const { before, world, ref } = await replacedByAiff();
  const u = core.STATE.history[ref.key].find((e) => e.at === ref.at).undo;
  delete u.wav; delete u.converted;
  assert.strictEqual((await post("/api/undo", { refs: [ref] })).undo_report.done, 1);
  assert.deepStrictEqual(world(), before);
});

/** the app killed while `op` runs, as a file is about to get its new name (`when(from)`): disk and database are left
 *  as they were then, and the app starts again. `after`: the files moved on, only the database was not saved */
async function killedAt(op, when, { after = false, then = () => {} } = {}) {
  const snap = path.join(tmp, "killed-" + (tone += 1)), dirs = () => [world.music, world.inbox, path.join(world.data, "originals")];
  const real = fs.linkSync;
  let taken = false;
  fs.linkSync = (from, to) => {
    if (!taken && when(from)) {
      taken = true;
      fs.mkdirSync(snap);
      core.backupDb(path.join(snap, "db"));
      if (!after) {
        dirs().forEach((d, i) => fs.cpSync(d, path.join(snap, String(i)), { recursive: true, preserveTimestamps: true }));
        throw Object.assign(new Error("killed"), { code: "ENOENT" });
      }
    }
    return real(from, to);
  };
  try { await op(); } finally { fs.linkSync = real; }
  assert.ok(taken, "the premise: the move the app is killed at happens");
  await close();
  if (!after) dirs().forEach((d, i) => { fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(path.join(snap, String(i)), d, { recursive: true, preserveTimestamps: true }); });
  for (const f of fs.readdirSync(world.data)) if (/\.(db|sqlite)($|-)/.test(f)) fs.rmSync(path.join(world.data, f));
  fs.copyFileSync(path.join(snap, "db"), path.join(world.data, "djhq.db"));
  then();
  await open();
  await post("/api/undo", { refs: [] });   // behind what the start does
}

test("an Undo of a replacement that the app was killed in is finished at the next start", async () => {
  for (const [cut, after] of [["the file that came", false], ["the file that was replaced", false], ["the file that was replaced", true]]) {
    const { world: files, before, ref, undone, w } = await replacedByAiff();
    const u = core.STATE.history[ref.key].find((e) => e.at === ref.at).undo;
    const from = cut === "the file that came" ? path.join(w.data, "originals", ...u.wav.split("/")) : u.kept[1];
    await killedAt(() => post("/api/undo", { refs: [ref] }), (p) => p === from, { after });
    const where = `cut at ${cut}${after ? ", after it" : ""}`;
    assert.deepStrictEqual(files(), before, where);
    assert.ok(undone(), where);
    assert.deepStrictEqual(await kept("replaced"), [], where);
  }
});

test("an Undo cut off that can't be finished at start is finished by the next Undo", async () => {
  const { world: files, before, ref, undone, old } = await replacedByAiff();
  const u = core.STATE.history[ref.key].find((e) => e.at === ref.at).undo;
  const backup = u.kept[1];
  await killedAt(() => post("/api/undo", { refs: [ref] }), (p) => p === backup, { then: () => audio(old) });
  assert.strictEqual(undone(), undefined, "another file is at the old one's place: nothing is written over it");
  let r = (await post("/api/undo", { refs: [ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items.map((e) => e.code)], [0, ["undo_old_taken"]], JSON.stringify(r));
  fs.rmSync(old);
  r = (await post("/api/undo", { refs: [ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items], [1, []]);
  assert.deepStrictEqual(files(), before);
});

test("a cut-off Undo waits while the collection's disk is away, and closes only where the move is seen done", async () => {
  for (const away of ["the folder is not there", "an empty folder is in its place"]) {
    const { world: files, before, ref, undone, w } = await replacedByAiff();
    const at = core.STATE.history[ref.key].find((e) => e.at === ref.at).undo.at, off = w.music + ".off";
    await killedAt(() => post("/api/undo", { refs: [ref] }), (p) => p === at, { then: () => {
      fs.renameSync(w.music, off);
      if (away === "an empty folder is in its place") fs.mkdirSync(w.music);
    } });
    assert.strictEqual(undone(), undefined, away);
    fs.rmSync(w.music, { recursive: true, force: true });
    fs.renameSync(off, w.music);
    const r = (await post("/api/undo", { refs: [ref] })).undo_report;
    assert.deepStrictEqual([r.done, r.error_items], [1, []], away);
    assert.deepStrictEqual(files(), before, away);
  }
});

test("Undo of a move follows the file to its new name, and takes no other file that got the old one", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav")), was = sha(dl);
  const [it] = (await post("/api/inbox")).items;
  const m = await post("/api/inbox-move", { file: it.name, id: it.id });
  const at = path.join(w.music, "Velour Static - Tide.wav");
  core.STATE.edits["1"] = { artist: "Velour Static", title: "Cinder" };
  const rn = await post("/api/rename", { picked: true, keys: [at], pattern: "at" });
  assert.strictEqual(rn.rename_report && rn.rename_report.done, 1, JSON.stringify(rn.rename_report || rn).slice(0, 600));
  const other = sha(audio(at));
  const r = (await post("/api/undo", { refs: m.move_report.undo })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items], [1, []]);
  assert.deepStrictEqual([Object.values(shas(w.inbox)), shas(w.music)], [[was], { "Velour Static - Tide.wav": other }]);
});

test("a rename that came by sync carries the paths of a move's Undo", () => {
  const { remapRecords } = require("../dist/syncfiles");
  const st = { history: { "t:1": [{ at: 1, undo: { type: "move", at: "/m/a.wav", kept: ["/m/a.wav", "/k/a.wav"] } }],
                          "t:2": [{ at: 2, undo: { type: "move", at: "/m/b.aif", kept: ["/m/b.mp3", "/k/b.mp3"] } }] } };
  remapRecords(st, [{ from: "/m/a.wav", to: "/n/a.wav" }, { from: "/m/b.aif", to: "/m/c.aif" }]);
  const [a, b] = [st.history["t:1"][0].undo, st.history["t:2"][0].undo];
  assert.deepStrictEqual([a.at, a.kept, b.at, b.kept], ["/n/a.wav", ["/n/a.wav", "/k/a.wav"], "/m/c.aif", ["/m/b.mp3", "/k/b.mp3"]]);
});

test("a moved file DJ HQ converted or tagged later is still taken back, another file in its place is not", async () => {
  for (const cut of ["its own", "a stranger"]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    audio(path.join(w.inbox, "Velour Static - Tide.wav"));
    const [it] = (await post("/api/inbox")).items;
    const m = await post("/api/inbox-move", { file: it.name, id: it.id });
    const wav = path.join(w.music, "Velour Static - Tide.wav"), aif = wav.replace(/wav$/, "aif");
    core.STATE.settings = { ...core.STATE.settings, aiff_auto: true };   // switched on after the move
    await rows();
    const af = await post("/api/aiff", { files: [wav] });
    assert.strictEqual(af.aiff_report && af.aiff_report.done, 1, JSON.stringify(af.aiff_report || af).slice(0, 600));
    if (cut === "a stranger") audio(aif, 31);
    const r = (await post("/api/undo", { refs: m.move_report.undo })).undo_report;
    if (cut === "a stranger") {
      assert.deepStrictEqual([r.done, r.error_items.map((e) => e.code)], [0, ["undo_file_other"]], JSON.stringify(r));
      assert.ok(fs.existsSync(aif));
    } else {
      assert.deepStrictEqual([r.done, r.error_items], [1, []], JSON.stringify(r));
      assert.deepStrictEqual([shas(w.music), Object.keys(shas(w.inbox))], [{}, ["Velour Static - Tide.aif"]]);
    }
  }
});

test("a download converted on the way in takes no earlier move's Undo along to its new name", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const move = async () => {
    const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav")), was = sha(dl);
    const [it] = (await post("/api/inbox")).items;
    const m = await post("/api/inbox-move", { file: it.name, id: it.id });
    return { was, ref: m.move_report.undo[0] };
  };
  const first = await move(), at = path.join(w.music, "Velour Static - Tide.wav"), away = path.join(w.music, "..", "away.wav");
  // taken out in the file manager; the same download comes again, and is converted now
  fs.renameSync(at, away);
  core.collDirty();
  core.STATE.settings = { ...core.STATE.settings, aiff_auto: true };
  const second = await move();
  assert.strictEqual((await post("/api/undo", { refs: [second.ref] })).undo_report.done, 1);
  fs.renameSync(away, at);
  const r = (await post("/api/undo", { refs: [first.ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items], [1, []]);
  assert.deepStrictEqual([shas(w.music), Object.values(shas(w.inbox)).sort()], [{}, [first.was, second.was].sort()]);
});

test("Undo refuses another file under the moved one's name; a change of tags is no other file", async () => {
  const moved = async () => {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    audio(path.join(w.inbox, "Velour Static - Tide.wav"));
    const [it] = (await post("/api/inbox")).items;
    const [ref] = (await post("/api/inbox-move", { file: it.name, id: it.id })).move_report.undo;
    const line = core.STATE.history[ref.key].find((e) => e.at === ref.at);
    return { w, ref, line, at: line.undo.at };
  };
  const retag = (at) => {
    const tmp = at + ".new.wav";
    execFileSync(FFMPEG, ["-nostdin", "-v", "error", "-y", "-i", at, "-c", "copy", "-metadata", "comment=set by another app", tmp]);
    fs.renameSync(tmp, at);
  };
  const undo = async (ref) => { const r = (await post("/api/undo", { refs: [ref] })).undo_report; return [r.done, r.error_items.map((e) => e.code)]; };
  let t = await moved();
  audio(t.at, 31);
  assert.deepStrictEqual(await undo(t.ref), [0, ["undo_file_other"]], "another recording");
  assert.ok(fs.existsSync(t.at));
  t = await moved();
  retag(t.at);
  assert.deepStrictEqual(await undo(t.ref), [1, []], "other tags");
  // a line of 4.1.0 has no audio checksum: only tags DJ HQ wrote explain a change
  t = await moved();
  delete t.line.undo.sum;
  retag(t.at);
  assert.deepStrictEqual(await undo(t.ref), [0, ["undo_file_other"]]);
  core.historyLog("f:" + t.at, "tags", {});
  assert.deepStrictEqual(await undo(t.ref), [1, []]);
  t = await moved();
  delete t.line.undo.sum;
  retag(t.at);
  core.historyLog("f:" + t.at, "convert", { to: "WAV" });   // 4.1.0 converted it where it was
  assert.deepStrictEqual(await undo(t.ref), [1, []]);
});

test("after a disk refused a file's time, the Undo can be tried again", async () => {
  for (const cut of ["a conversion", "a plain move"]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { aiff_auto: cut === "a conversion" } });
    const old = audio(path.join(w.music, "Velour Static - Tide.mp3"));
    audio(path.join(w.inbox, "Velour Static - Tide.wav"));
    const files = () => [shas(w.music), shas(w.inbox)], before = files();
    const [it] = (await post("/api/inbox")).items;
    const [ref] = (await post("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp })).move_report.undo;
    const { linkSync, utimesSync, copyFileSync } = fs;
    const inbox = (p) => String(p).startsWith(w.inbox + path.sep), refuse = (code) => { throw Object.assign(new Error(code), { code }); };
    // the downloads folder keeps no file times and has no hard links; the old file can't go back
    fs.linkSync = (from, to) => inbox(to) ? refuse("ENOTSUP") : to === old ? refuse("EIO") : linkSync(from, to);
    fs.utimesSync = (p, a, m) => inbox(p) ? refuse("EPERM") : utimesSync(p, a, m);
    fs.copyFileSync = (from, to, mode) => to === old ? refuse("EIO") : copyFileSync(from, to, mode);
    let r;
    await sleep(1100);
    try { r = (await post("/api/undo", { refs: [ref] })).undo_report; }
    finally { Object.assign(fs, { linkSync, utimesSync, copyFileSync }); }
    assert.strictEqual(r.done, 0, cut + " " + JSON.stringify(r));
    r = (await post("/api/undo", { refs: [ref] })).undo_report;
    assert.deepStrictEqual([r.done, r.error_items], [1, []], cut);
    assert.deepStrictEqual(files(), before, cut);
  }
});

test("Undo makes the replaced file's folder again", async () => {
  const { before, world, ref, old } = await replacedByAiff("Old/Velour Static - Tide.mp3");
  fs.rmdirSync(path.dirname(old));
  const r = (await post("/api/undo", { refs: [ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items], [1, []]);
  assert.deepStrictEqual(world(), before);
});

test("Undo does all or nothing: another file at the old place, emptied backups, a failing second move", async () => {
  // another file is where the replaced one was
  let t = await replacedByAiff();
  const stranger = audio(t.old);
  const all = () => [shas(t.w.music), shas(t.w.inbox), shas(path.join(t.w.data, "originals"))];
  let now = all();
  let r = (await post("/api/undo", { refs: [t.ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items.map((e) => e.code), t.undone()], [0, ["undo_old_taken"], undefined]);
  assert.deepStrictEqual(all(), now);
  fs.rmSync(stranger);
  assert.strictEqual((await post("/api/undo", { refs: [t.ref] })).undo_report.done, 1);
  assert.deepStrictEqual(t.world(), t.before);
  // the backups were emptied: the replaced file and the WAV are gone
  t = await replacedByAiff();
  await post("/api/clean-backups");
  now = all();
  r = (await post("/api/undo", { refs: [t.ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items.map((e) => e.code), t.undone()], [0, ["undo_no_old"], undefined]);
  assert.deepStrictEqual(all(), now);
  // the second half can't be done: what was moved goes back
  t = await replacedByAiff();
  now = all();
  const real = fs.linkSync, copy = fs.copyFileSync, fail = () => { throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" }); };
  fs.linkSync = (from, to) => to === t.old ? fail() : real(from, to);
  fs.copyFileSync = (from, to, ...rest) => to === t.old ? fail() : copy(from, to, ...rest);
  try { r = (await post("/api/undo", { refs: [t.ref] })).undo_report; } finally { fs.linkSync = real; fs.copyFileSync = copy; }
  assert.deepStrictEqual([r.done, r.error_items.length, t.undone()], [0, 1, undefined]);
  assert.deepStrictEqual(all(), now);
  assert.strictEqual((await post("/api/undo", { refs: [t.ref] })).undo_report.done, 1);
  assert.deepStrictEqual(t.world(), t.before);
});

test("converting one file with the whole collection open offers its Undo", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Flac.flac")), was = sha(a);
  await rows();
  // what the row's Convert sends then: the file by its path (web/app.js oneFile)
  const v = await post("/api/convert", { files: [a] });
  assert.strictEqual(v.convert_report.done, 1, JSON.stringify(v.convert_report));
  assert.strictEqual((v.convert_report.undo || []).length, 1, JSON.stringify(v.convert_report));
  assert.strictEqual((await post("/api/undo", { refs: v.convert_report.undo })).undo_report.done, 1);
  assert.deepStrictEqual(shas(w.music), { "Velour Static - Flac.flac": was });
});

test("Undo of a delete leaves no record behind, and emptying the backups drops them", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - One.wav")), b = audio(path.join(w.music, "Velour Static - Two.wav"));
  const v = await post("/api/collection/delete", { files: [a, b] });
  assert.strictEqual(Object.keys(core.STATE.put_away).length, 2);
  await post("/api/undo", { refs: [v.delete_report.undo[0]] });
  assert.ok(fs.existsSync(a));
  assert.strictEqual(Object.keys(core.STATE.put_away).length, 1);
  await post("/api/clean-backups", { loose: true });
  assert.deepStrictEqual(core.STATE.put_away, {});
});

test("files put away before the records were kept are found in the history, once", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Old.wav"));
  const was = sha(a);
  await post("/api/collection/delete", { files: [a] });
  delete core.STATE.put_away;   // as a version before them saved it
  core.saveState();
  await restart();
  const [f] = await kept("deleted");
  assert.ok(f && f.state === "can", JSON.stringify(f));
  await post("/api/restore", { ids: [f.id] });
  assert.strictEqual(sha(a), was);
});

test("one delete or bulk move at a time, and its count is read while it goes", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Busy.wav"));
  const run = core.claimFileRun("delete");
  try {
    await refused("/api/collection/delete", { files: [a] }, "files_running");
    const p = await get("/api/run/progress");
    assert.deepStrictEqual([p.files.running, p.files.kind, p.files.run], [true, "delete", run]);
  } finally { core.releaseFileRun(); }
  assert.ok(fs.existsSync(a));
  await post("/api/collection/delete", { files: [a] });
  const p = await get("/api/run/progress");
  assert.deepStrictEqual([p.files.running, p.files.done, p.files.total], [false, 1, 1]);
});

// ---------------- Downloads: what counts as the same recording ----------------

/** one track, one download of the same length: is it exact? */
async function exactOf(title, file, { secs = 30, ms, fileSecs = 30, tags = [], user = "Velour Static", origin = false } = {}) {
  const w = await fresh([[1, user, title, secs]]);
  if (ms) core.STATE.libraries[0].playlist.tracks[0].dur_ms = ms;
  const p = audio(path.join(w.inbox, file), fileSecs, tags);
  if (origin) core.STATE.dl_origin = { [p]: { track: "1", url: "https://example.com/dl", at: Date.now() } };
  const [it] = (await post("/api/inbox")).items;
  assert.ok(it, `${file} is not listed for "${title}"`);
  return it.exact;
}

test("a name that is only close is not exact, and auto-move leaves it", async () => {
  const w = await fresh([[1, "Velour Static", "Velour Static - Night Harbor", 30]], { settings: { auto_move: true } });
  audio(path.join(w.inbox, "Velour Static - Night Harbour.wav"));
  const v = await post("/api/inbox");
  assert.deepStrictEqual(v.moved, []);
  assert.strictEqual(v.items[0].exact, false, JSON.stringify(v.items));
  assert.strictEqual((await post("/api/inbox-move-all")).inbox_report.done, 0, "nor does Move all take it");
  assert.strictEqual(Object.keys(shas(w.music)).length, 0);
});

test("exact allows 2 seconds of length, no more; the track's own Free DL too", async () => {
  assert.strictEqual(await exactOf("Tide", "Velour Static - Tide.wav", { fileSecs: 32 }), true);
  assert.strictEqual(await exactOf("Tide", "Velour Static - Tide.wav", { fileSecs: 33 }), false);
  assert.strictEqual(await exactOf("Tide", "master 01.wav", { origin: true }), true);
  assert.strictEqual(await exactOf("Tide", "master 01.wav", { origin: true, fileSecs: 44 }), false);
});

test("exact needs the same version words", async () => {
  const exact = (title, file) => exactOf(title, "Velour Static - " + file + ".wav");
  assert.strictEqual(await exact("Tide", "Tide (Kobana Remix)"), false);
  assert.strictEqual(await exact("Tide (Kobana Remix)", "Tide"), false);
  assert.strictEqual(await exact("Tide (Kobana Remix)", "Tide (Marlo Remix)"), false);
  assert.strictEqual(await exact("Tide", "Tide (Remix)"), false);
  assert.strictEqual(await exact("Tide", "Tide (Edit)"), false);
  assert.strictEqual(await exact("Tide (Extended Mix)", "Tide (Radio Edit)"), false);
  assert.strictEqual(await exact("Tide (Extended Mix)", "Tide (Original Mix)"), false);
  assert.strictEqual(await exact("Tide", "Tide (Original Mix)"), true);
  assert.strictEqual(await exact("Tide (Extended Mix)", "Tide"), true);
  assert.strictEqual(await exact("Tide (Kobana Remix)", "Tide (Kobana Remix)"), true);
});

test("a title alone is not exact when the file names another artist in its tags", async () => {
  assert.strictEqual(await exactOf("Tide", "Tide.wav"), true);
  assert.strictEqual(await exactOf("Tide", "Tide.wav", { tags: ["-metadata", "artist=Somebody Else"] }), false);
  assert.strictEqual(await exactOf("Tide", "Tide.wav", { tags: ["-metadata", "artist=Velour Static"] }), true);
});

test("exact compares every letter and word of the title, in any alphabet", async () => {
  const exact = (title, file) => exactOf(title, "Velour Static - " + file + ".wav");
  for (const [title, file] of [["Прилив", "Отлив"], ["Side A", "Side X"], ["Søn", "Sæn"], ["Tide A", "Tide"], ["Tide (A)", "Tide (X)"], ["Tide", "Tide X"]])
    assert.strictEqual(await exact(title, file), false, `${title} / ${file}`);
  // the same title: other case, composed or decomposed letters, the plain version named on one or both sides
  for (const [title, file] of [["Żółw Café", "Żółw Café".normalize("NFD")], ["Żółw Café".normalize("NFD"), "żółw café"], ["Прилив", "ПРИЛИВ"],
    ["Tide (Extended Mix)", "Tide (Extended Mix)"], ["Tide (A)", "Tide (A)"], ["Don't Stop", "Don’t Stop"], ["Side A", "Side A (Original Mix)"]])
    assert.strictEqual(await exact(title, file), true, `${title} / ${file}`);
});

test("each of two tracks takes its own download, however much their names look alike to the matcher", async () => {
  const w = await fresh([[1, "Velour Static", "Прилив", 30], [2, "Velour Static", "Отлив", 31]], { settings: { auto_move: true } });
  const mp3 = audio(path.join(w.inbox, "Velour Static - Прилив.mp3"), 30), wav = audio(path.join(w.inbox, "Velour Static - Отлив.wav"), 31);
  const was = { "Velour Static - Прилив.mp3": sha(mp3), "Velour Static - Отлив.wav": sha(wav) };
  const v = await post("/api/inbox");
  assert.deepStrictEqual([...v.moved].sort(), Object.keys(was).sort(), JSON.stringify(v.items));
  assert.deepStrictEqual(shas(w.music), was);
  assert.deepStrictEqual(v.spares, []);
});

test("a file that two tracks could be is not exact", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30], [2, "Velour Static", "Tide", 31]], { settings: { auto_move: true } });
  audio(path.join(w.inbox, "Velour Static - Tide.wav"), 30);
  const v = await post("/api/inbox");
  assert.deepStrictEqual([v.moved, v.items.map((i) => i.exact)], [[], [false]]);
});

test("a tag naming another artist or version blocks exact, and an artist's name inside the title is no artist", async () => {
  const tag = (k, v) => ["-metadata", `${k}=${v}`];
  assert.strictEqual(await exactOf("Tide", "Velour Static - Tide.wav", { tags: tag("artist", "Somebody Else") }), false);
  assert.strictEqual(await exactOf("Tide", "Velour Static - Tide.wav", { tags: tag("title", "Tide (Radio Edit)") }), false);
  assert.strictEqual(await exactOf("Tide", "Velour Static - Tide.wav", { tags: tag("title", "Tide") }), true);
  assert.strictEqual(await exactOf("Night Tide", "Night Tide.wav", { user: "Tide", tags: tag("artist", "Somebody Else") }), false);
  assert.strictEqual(await exactOf("Night Tide", "Tide - Night Tide.wav", { user: "Tide" }), true);
});

test("2 seconds are counted before the length is rounded", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { auto_move: true } });
  audio(path.join(w.inbox, "Velour Static - Tide.wav"), 32.4);
  const v = await post("/api/inbox");
  assert.deepStrictEqual([v.moved, v.items[0].exact, v.items[0].dur_diff], [[], false, 3]);
});

test("a tag's artist is a whole name among the track's artists, not a part of one", async () => {
  const exact = (user, said) => exactOf("Tide", "Tide.wav", { user, tags: ["-metadata", `artist=${said}`] });
  assert.strictEqual(await exact("Justice", "Justice System"), false);
  assert.strictEqual(await exact("Justice System", "Justice"), false);
  for (const [user, said] of [["Justice", "Justice & Simian"], ["Justice", "Simian, Justice"], ["Justice", "Simian feat. Justice"],
    ["Justice", "Simian; Justice"], ["Justice & Simian", "Simian"], ["Justice & Simian", "justice & simian"], ["AC/DC", "AC/DC"]])
    assert.strictEqual(await exact(user, said), true, `${user} / ${said}`);
});

test("a SoundCloud length is compared to the fraction; one saved as whole seconds leaves a second of doubt", async () => {
  const api = core.trackFromApi({ id: 1, full_duration: 32900, title: "Tide" }, 0);
  assert.deepStrictEqual([api.dur, api.dur_ms], [32, 32900]);
  const { checkPlaylist } = require("../dist/doccheck");
  assert.strictEqual(checkPlaylist({ title: "t", url: "", tracks: [{ ...api, url: "" }] }, "p").tracks[0].dur_ms, 32900);
  const exact = (fileSecs, ms) => exactOf("Tide", "Velour Static - Tide.wav", { secs: 32, ms, fileSecs });
  // 32.9 s: within 2 s of it
  for (const [file, yes] of [[30, false], [31, true], [34.8, true], [35, false]]) assert.strictEqual(await exact(file, 32900), yes, `32.9 / ${file}`);
  // "32" may be anything up to 33: within 2 s of all of it
  for (const [file, yes] of [[30, false], [31, true], [32, true], [34, true], [34.4, false]]) assert.strictEqual(await exact(file), yes, `32 / ${file}`);
});

test("a track that could be the file by the unsure second still keeps another from being exact", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 35], [2, "Velour Static", "Tide", 32]]);
  core.STATE.libraries[0].playlist.tracks[0].dur_ms = 35000;
  audio(path.join(w.inbox, "Velour Static - Tide.wav"), 34.5);
  assert.deepStrictEqual((await post("/api/inbox")).items.map((i) => i.exact), [false]);
});

test("tags that agree in full let a file name without the accents be exact", async () => {
  const exact = (title, file, said = title) => exactOf(title, `Velour Static - ${file}.wav`,
    { tags: ["-metadata", "artist=Velour Static", "-metadata", `title=${said}`] });
  assert.strictEqual(await exact("Café", "Cafe"), true);
  assert.strictEqual(await exact("Été Indien", "Ete Indien"), true);
  // the name alone is not enough, nor are tags that leave the accent out too
  assert.strictEqual(await exactOf("Café", "Velour Static - Cafe.wav"), false);
  assert.strictEqual(await exact("Café", "Cafe", "Cafe"), false);
  // other letters stay other letters
  for (const [title, file] of [["Прилив", "Отлив"], ["Søn", "Sæn"], ["Мой", "Мои"]]) assert.strictEqual(await exact(title, file), false, `${title} / ${file}`);
});

/** the WAV gets an ID3 tag naming `artist`, next to what ffmpeg wrote into its INFO list */
function withId3(p, artist) {
  const tag = require("../dist/id3").buildId3v23(artist, "", ""), head = Buffer.alloc(8);
  head.write("id3 ", 0); head.writeUInt32LE(tag.length, 4);
  const out = Buffer.concat([fs.readFileSync(p), head, tag, Buffer.alloc(tag.length & 1)]);
  out.writeUInt32LE(out.length - 8, 4);
  fs.writeFileSync(p, out);
}

test("every artist tag of the file must agree, and AC/DC is one name", async () => {
  const exact = async (user, info, id3) => {
    const w = await fresh([[1, user, "Tide", 30]]);
    const p = audio(path.join(w.inbox, "Tide.wav"), 30, ["-metadata", `artist=${info}`]);
    if (id3) withId3(p, id3);
    return (await post("/api/inbox")).items[0].exact;
  };
  assert.strictEqual(await exact("Justice", "Justice", "Somebody Else"), false);
  assert.strictEqual(await exact("Justice", "Somebody Else", "Justice"), false);
  assert.strictEqual(await exact("Justice", "Justice", "Justice & Simian"), true);
  assert.strictEqual(await exact("AC", "AC/DC"), false);
  assert.strictEqual(await exact("AC/DC", "AC/DC"), true);
  assert.strictEqual(await exact("Justice", "Simian / Justice"), true);
});

test("of two tracks alike in name, the download is the one whose length it fits", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 32], [2, "Velour Static", "Tide", 32]]);
  const tracks = core.STATE.libraries[0].playlist.tracks;
  tracks[0].dur_ms = 32100; tracks[1].dur_ms = 32900;
  audio(path.join(w.inbox, "Velour Static - Tide.wav"), 34.6);
  assert.deepStrictEqual((await post("/api/inbox")).items.map((i) => [i.id, i.exact]), [["2", true]]);
});

test("of a WAV and an MP3 for one track the WAV is best; the other stays as a spare until Undo", async () => {
  for (const order of [["mp3", "wav"], ["wav", "mp3"]]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    for (const x of order) { audio(path.join(w.inbox, "Velour Static - Tide." + x)); await sleep(30); }
    let v = await post("/api/inbox");
    const best = v.items.find((i) => i.best);
    assert.ok(best && best.name.endsWith(".wav") && best.rivals === 2 && v.items.filter((i) => i.best).length === 1, JSON.stringify(v.items));
    const m = await post("/api/inbox-move", { file: best.name, id: best.id });
    v = await post("/api/inbox");
    assert.deepStrictEqual([v.items.length, v.already, v.spares.map((i) => i.name)], [0, 0, ["Velour Static - Tide.mp3"]], JSON.stringify(v));
    assert.strictEqual(v.spares[0].cur_file, path.join(w.music, "Velour Static - Tide.wav"));
    await restart();
    assert.strictEqual((await post("/api/inbox")).spares.length, 1, "a spare after a restart too");
    await post("/api/undo", { refs: m.move_report.undo });
    v = await post("/api/inbox");
    assert.deepStrictEqual([v.items.length, v.spares.length], [2, 0], JSON.stringify(v));
  }
});

test("of two files as good as each other the newer one is best", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  await sleep(1100);
  audio(path.join(w.inbox, "Velour Static - Tide (Original Mix).wav"));
  const v = await post("/api/inbox");
  assert.deepStrictEqual(v.items.filter((i) => i.best).map((i) => i.name), ["Velour Static - Tide (Original Mix).wav"], JSON.stringify(v.items));
  assert.ok(v.items.every((i) => i.exact && i.added > 0));
});

test("auto-move takes the best exact file only, and leaves the other as a spare", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { auto_move: true } });
  audio(path.join(w.inbox, "Velour Static - Tide.mp3"));
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const v = await post("/api/inbox");
  assert.deepStrictEqual(v.moved, ["Velour Static - Tide.wav"]);
  assert.deepStrictEqual([v.items.length, v.spares.map((i) => i.name)], [0, ["Velour Static - Tide.mp3"]]);
});

// ---------------- Downloads: replacing only when asked ----------------

test("a move over a file of the track changes nothing without `replace`; with it both come back by Undo", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const old = audio(path.join(w.music, "Velour Static - Tide.mp3"));
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const before = [shas(w.music), shas(w.inbox)];
  const [it] = (await post("/api/inbox")).items;
  assert.strictEqual(it.action, "upgrade");
  for (const replace of [undefined, path.join(w.music, "another.mp3")]) {
    const r = await refused("/api/inbox-move", { file: it.name, id: it.id, replace }, "would_replace");
    // `key` is the value `replace` takes, so a caller can ask and send the move again
    assert.deepStrictEqual(r.vars, { name: it.name, cur: "Velour Static - Tide.mp3", key: it.cur_file, stamp: it.cur_stamp });
    assert.deepStrictEqual([shas(w.music), shas(w.inbox)], before);
  }
  const m = await post("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp });
  assert.ok(m.move_report, JSON.stringify(m).slice(0, 300));
  assert.ok(!fs.existsSync(old));
  const [k] = await kept("replaced");
  assert.ok(k && k.state === "can", JSON.stringify(k));
  await post("/api/undo", { refs: m.move_report.undo });
  assert.deepStrictEqual([shas(w.music), shas(w.inbox)], before);
  assert.deepStrictEqual(await kept("replaced"), []);
});

test("a yes to replace covers that very file: one changed since is asked about again", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const old = audio(path.join(w.music, "Velour Static - Tide.mp3"));
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const [it] = (await post("/api/inbox")).items;
  assert.ok(it.cur_stamp, JSON.stringify(it));
  // the path alone is no yes
  await refused("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file }, "would_replace");
  await sleep(20);
  audio(old, 31);   // another file at that path now
  const now = sha(old);
  const r = await refused("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp }, "would_replace");
  assert.strictEqual(sha(old), now);
  assert.notStrictEqual(r.vars.stamp, it.cur_stamp);
  const many = await post("/api/inbox-move-many", { items: [{ file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp }] });
  assert.deepStrictEqual([many.inbox_report.done, many.inbox_report.error_items.map((e) => e.code), sha(old)], [0, ["would_replace"], now]);
  const m = await post("/api/inbox-move", { file: it.name, id: it.id, replace: r.vars.key, replace_stamp: r.vars.stamp });
  assert.ok(m.move_report && !fs.existsSync(old), JSON.stringify(m).slice(0, 300));
});

test("moving many: what can go goes, a name taken meanwhile is said, and Undo restores every file", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30], [2, "Velour Static", "Harbor", 30], [3, "Velour Static", "Lantern", 30]]);
  audio(path.join(w.music, "Velour Static - Tide.mp3"));
  for (const n of ["Tide", "Harbor", "Lantern"]) audio(path.join(w.inbox, `Velour Static - ${n}.wav`));
  const items = (await post("/api/inbox")).items;
  assert.strictEqual(items.length, 3);
  // the name is taken where the file would land, after the list was read
  fs.mkdirSync(path.join(w.music, "Velour Static - Lantern.wav"));
  const before = [shas(w.music), shas(w.inbox)];
  const r = await post("/api/inbox-move-many", { items: items.map((x) => ({ file: x.name, id: x.id, ...(x.action === "upgrade" ? { replace: x.cur_file, replace_stamp: x.cur_stamp } : {}) })) });
  const rep = r.inbox_report;
  assert.ok(rep, JSON.stringify(r).slice(0, 300));
  assert.deepStrictEqual([rep.done, rep.replaced, rep.errors.length], [2, 1, 1]);
  assert.deepStrictEqual(rep.error_items.map((e) => [e.file, e.code]), [["Velour Static - Lantern.wav", "name_taken"]]);
  assert.deepStrictEqual(Object.keys(shas(w.inbox)), ["Velour Static - Lantern.wav"]);
  await post("/api/undo", { refs: rep.undo });
  assert.deepStrictEqual([shas(w.music), shas(w.inbox)], before);
});

test("a close match says whether its name or only its length differs", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30], [2, "Velour Static", "Harbor", 30]]);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"), 44);
  audio(path.join(w.inbox, "Velour Static - Harbor (VIP).wav"));
  const by = Object.fromEntries((await post("/api/inbox")).items.map((x) => [x.id, x]));
  assert.deepStrictEqual([by[1].exact, by[1].same_name], [false, true]);
  assert.deepStrictEqual([by[2].exact, by[2].same_name], [false, false]);
});

test("a replaced file comes back from Restore originals", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const old = audio(path.join(w.music, "Velour Static - Tide.mp3"));
  const was = sha(old);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const [it] = (await post("/api/inbox")).items;
  await post("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp });
  const [k] = await kept("replaced");
  await post("/api/restore", { ids: [k.id] });
  assert.strictEqual(sha(old), was);
  assert.ok(fs.existsSync(path.join(w.music, "Velour Static - Tide.wav")), "the new file stays");
});

test("a Free DL that leaves a guessed file in the collection needs no `replace`", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const guess = audio(path.join(w.music, "Velour Static - Tide.mp3"));
  const was = sha(guess);
  const dl = audio(path.join(w.inbox, "master 01.wav"));
  core.STATE.dl_origin = { [dl]: { track: "1", url: "https://example.com/dl", at: Date.now() } };
  const m = await post("/api/inbox-move", { file: "master 01.wav", id: 1 });
  assert.ok(m.move_report, JSON.stringify(m).slice(0, 300));
  assert.strictEqual(sha(guess), was);
});

test("a folder picked for one move is not remembered", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30], [2, "Velour Static", "Harbor", 30]]);
  fs.mkdirSync(path.join(w.music, "picked"));
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  audio(path.join(w.inbox, "Velour Static - Harbor.wav"));
  await post("/api/inbox-move", { file: "Velour Static - Tide.wav", id: 1, dest: path.join(w.music, "picked") });
  await post("/api/inbox-move", { file: "Velour Static - Harbor.wav", id: 2 });
  assert.deepStrictEqual(Object.keys(shas(w.music)).sort(), ["Velour Static - Harbor.wav", "picked/Velour Static - Tide.wav"]);
});

test("a folder without write permission answers move_denied and keeps every file", async () => {
  if (process.platform === "win32" || process.getuid() === 0) return;   // permissions don't stop a move there
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  audio(path.join(w.music, "Velour Static - Tide.mp3"));
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const before = [shas(w.music), shas(w.inbox)];
  const [it] = (await post("/api/inbox")).items;
  fs.chmodSync(w.music, 0o500);
  try {
    await refused("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp }, "move_denied");
    assert.deepStrictEqual([shas(w.music), shas(w.inbox)], before);
  } finally { fs.chmodSync(w.music, 0o700); }
  const [again] = (await post("/api/inbox")).items;
  assert.strictEqual(again.move_error && again.move_error.code, "move_denied", JSON.stringify(again));
});

// ---------------- Downloads: not this track, hidden ----------------

test("`Not this track` survives a restart and is undone", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const body = { file: "Velour Static - Tide.wav", id: 1, on: true };
  const r = await post("/api/inbox/not", body);
  assert.ok(r.undo_ref, JSON.stringify(r).slice(0, 300));
  assert.ok((await post("/api/inbox/not", body)).unchanged);
  await restart();
  let v = await post("/api/inbox");
  assert.deepStrictEqual([v.items.length, v.unmatched.length], [0, 1], JSON.stringify(v));
  assert.deepStrictEqual(v.unmatched[0].not.map((n) => String(n.id)), ["1"]);
  await post("/api/undo", { refs: [r.undo_ref] });
  v = await post("/api/inbox");
  assert.deepStrictEqual([v.items.length, v.unmatched.length], [1, 0]);
});

test("a match hidden with its id stays hidden and is never moved by itself", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  await post("/api/inbox/hide", { file: "Velour Static - Tide.wav", id: 1, hidden: true });
  core.STATE.settings = { ...(core.STATE.settings || {}), auto_move: true };
  const v = await post("/api/inbox");
  assert.deepStrictEqual([v.items.length, v.hidden.length, v.moved.length], [0, 1, 0], JSON.stringify(v));
  assert.strictEqual((await post("/api/inbox-move-all")).inbox_report.done, 0);
  assert.strictEqual(Object.keys(shas(w.music)).length, 0);
});

// ---------------- Downloads: inside a zip ----------------

/** Album.zip in the downloads folder with one file per folder, [folder, seconds]; their SHA-1s by folder */
function album(w, parts) {
  const made = parts.map(([folder, secs]) => [folder, audio(path.join(path.dirname(w.inbox), "src-" + folder, "Velour Static - Tide.wav"), secs)]);
  const zip = path.join(w.inbox, "Album.zip");
  writeZip(zip, made.map(([folder, file]) => ({ file, name: folder + "/Velour Static - Tide.wav" })), Date.now());
  return { zip, sha: Object.fromEntries(made.map(([folder, file]) => [folder, sha(file)])) };
}

test("of two entries of one name in a zip, the one asked for is moved", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { auto_move: true } });
  const a = album(w, [["CD1", 45], ["CD2", 30]]);
  const v = await post("/api/inbox");
  assert.deepStrictEqual([v.moved.length, v.move_errors], [1, []], JSON.stringify(v).slice(0, 600));
  assert.deepStrictEqual(shas(w.music), { "Velour Static - Tide.wav": a.sha.CD2 }, "the exact one, not the first");

  const w2 = await fresh([[1, "Velour Static", "Tide", 30]]);
  const b = album(w2, [["CD1", 45], ["CD2", 30]]);
  const items = (await post("/api/inbox")).items;
  assert.deepStrictEqual(items.map((x) => x.entry).sort(), ["CD1/Velour Static - Tide.wav", "CD2/Velour Static - Tide.wav"], JSON.stringify(items));
  await refused("/api/inbox-move", { file: "Velour Static - Tide.wav", zip: "Album.zip", id: 1 }, "zip_entry_ambiguous");
  const long = items.find((x) => x.entry.startsWith("CD1/"));
  await post("/api/inbox-move", { file: long.name, zip: long.zip, entry: long.entry, zip_stamp: long.zip_stamp, id: 1 });
  assert.deepStrictEqual(shas(w2.music), { "Velour Static - Tide.wav": b.sha.CD1 });
});

test("`Not this track` on one of two entries of one name leaves the other", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  album(w, [["CD1", 45], ["CD2", 30]]);
  const one = (await post("/api/inbox")).items.find((x) => x.entry.startsWith("CD1/"));
  await post("/api/inbox/not", { file: one.name, zip: one.zip, entry: one.entry, id: 1, on: true });
  const v = await post("/api/inbox");
  assert.deepStrictEqual([v.items.map((x) => x.entry), v.unmatched.map((x) => x.entry)],
    [["CD2/Velour Static - Tide.wav"], ["CD1/Velour Static - Tide.wav"]], JSON.stringify(v).slice(0, 600));
});

test("a zip that changed since it was read gives nothing", async () => {
  for (const sends of [true, false]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    const a = album(w, [["CD1", 30]]);
    const [it] = (await post("/api/inbox")).items;
    await sleep(20);
    album(w, [["CD1", 33]]);
    await refused("/api/inbox-move", { file: it.name, zip: it.zip, id: 1, ...(sends ? { entry: it.entry, zip_stamp: it.zip_stamp } : {}) }, "zip_changed");
    assert.deepStrictEqual([shas(w.music), fs.existsSync(a.zip)], [{}, true]);
  }
});

test("Undo of a move out of a zip that is gone puts the file into Downloads, never only among the backups", async () => {
  for (const [settings, gone] of [[{}, "the zip"], [{}, "the entry"], [{ aiff_auto: true }, "the zip"]]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings });
    const { zip, sha: { One: was } } = album(w, [["One", 30]]);
    const [it] = (await post("/api/inbox")).items;
    const m = await post("/api/inbox-move", { file: it.name, zip: it.zip, entry: it.entry, zip_stamp: it.zip_stamp, id: it.id });
    assert.ok(m.move_report, JSON.stringify(m).slice(0, 300));
    if (gone === "the zip") fs.rmSync(zip); else writeZip(zip, [{ data: Buffer.from("not it"), name: "One/readme.txt" }]);
    const r = (await post("/api/undo", { refs: m.move_report.undo })).undo_report;
    assert.deepStrictEqual([r.done, r.error_items], [1, []], gone);
    assert.strictEqual(shas(w.inbox)["Velour Static - Tide.wav"], was, gone + " " + JSON.stringify([shas(w.inbox), shas(w.music)]));
    assert.deepStrictEqual(shas(w.music), {}, gone);
  }
});

test("Undo of a 4.1.0 move out of a zip that was converted on the way in brings the WAV out of the backups", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { aiff_auto: true } });
  const { zip, sha: { One: was } } = album(w, [["One", 30]]);
  const [it] = (await post("/api/inbox")).items;
  const m = await post("/api/inbox-move", { file: it.name, zip: it.zip, entry: it.entry, zip_stamp: it.zip_stamp, id: it.id });
  const [ref] = m.move_report.undo;
  // the line as 4.1.0 wrote it
  const u = core.STATE.history[ref.key].find((e) => e.at === ref.at).undo;
  delete u.wav; delete u.entry; delete u.kf;
  fs.rmSync(zip);
  const r = (await post("/api/undo", { refs: [ref] })).undo_report;
  assert.deepStrictEqual([r.done, r.error_items], [1, []]);
  assert.strictEqual(shas(w.inbox)["Velour Static - Tide.wav"], was, JSON.stringify([shas(w.inbox), shas(w.music)]));
  assert.deepStrictEqual(shas(w.music), {});
});

test("Undo gives back a kept original only when that very move converted the file", async () => {
  for (const line of ["of now", "of 4.1.0"]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]], { settings: { aiff_auto: true } });
    // a download converted on the way in, then deleted in the file manager: its WAV stays in the backups, with its record
    audio(path.join(w.inbox, "Velour Static - Tide.wav"));
    let [it] = (await post("/api/inbox")).items;
    await post("/api/inbox-move", { file: it.name, id: it.id });
    fs.rmSync(path.join(w.music, "Velour Static - Tide.aif"));
    core.collDirty();
    for (const c of Object.values(core.STATE.conversions)) c.at -= 3600000;   // long ago
    // another AIFF of that name, out of a zip, moved as it is
    const src = audio(path.join(path.dirname(w.inbox), "zip-src", "Velour Static - Tide.aif")), was = sha(src);
    const zip = path.join(w.inbox, "Album.zip");
    writeZip(zip, [{ file: src, name: "Velour Static - Tide.aif" }], Date.now());
    const listed = await post("/api/inbox");
    [it] = listed.items;
    assert.ok(it, line + " " + JSON.stringify(listed).slice(0, 900));
    const m = await post("/api/inbox-move", { file: it.name, zip: it.zip, entry: it.entry, zip_stamp: it.zip_stamp, id: it.id });
    if (line === "of 4.1.0") {
      const u = core.STATE.history[m.move_report.undo[0].key].find((e) => e.at === m.move_report.undo[0].at).undo;
      delete u.wav; delete u.sum; delete u.kf;
    }
    fs.rmSync(zip);
    assert.strictEqual((await post("/api/undo", { refs: m.move_report.undo })).undo_report.done, 1, line);
    assert.deepStrictEqual(shas(w.inbox), { "Velour Static - Tide.aif": was }, line);
  }
});

test("Undo of a move out of a zip that still has the file keeps it in the backups", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  album(w, [["One", 30]]);
  const [it] = (await post("/api/inbox")).items;
  const m = await post("/api/inbox-move", { file: it.name, zip: it.zip, entry: it.entry, zip_stamp: it.zip_stamp, id: it.id });
  assert.strictEqual((await post("/api/undo", { refs: m.move_report.undo })).undo_report.done, 1);
  assert.deepStrictEqual([Object.keys(shas(w.inbox)), shas(w.music)], [["Album.zip"], {}]);
});

// ---------------- Collection: picked files ----------------

const collRow = async (p) => (await post("/api/collection/view")).files.find((r) => r.name === p);

test("tags written to a picked file of a playlist that is not open carry that playlist's names, and Undo restores it", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  core.STATE.libraries.push({ id: "lib2", uid: "b1b1b1b1b1b10002", dir: "", url: "https://soundcloud.com/velourstatic/sets/two",
    playlist: { title: "Set 2", url: "https://soundcloud.com/velourstatic/sets/two", tracks: [{ id: "2", user: "Marlo", title: "Harbor", dur: 30, url: "https://soundcloud.com/marlo/t2" }] } });
  const p = audio(path.join(w.music, "harbor.wav"));
  core.STATE.assigned["2"] = p;
  core.STATE.edits["2"] = { artist: "Marlo Vance", title: "Harbor Lights" };
  core.collDirty();
  const was = sha(p);
  const v = await post("/api/tag", { picked: true, files: [p] });
  assert.strictEqual(v.tag_report && v.tag_report.done, 1, JSON.stringify(v.tag_report || v).slice(0, 400));
  assert.notStrictEqual(sha(p), was);
  const row = await collRow(p);
  assert.deepStrictEqual([row.artist, row.title, row.tagged], ["Marlo Vance", "Harbor Lights", true]);
  await post("/api/undo", { refs: v.tag_report.undo });
  assert.strictEqual(sha(p), was);
});

test("rewriting a file never makes it new: tags, rename and conversion keep when it came", async () => {
  for (const forced of [false, true]) {
    const w = await fresh();
    const p = audio(path.join(w.music, "raw name.wav"), 30, ["-c:a", "pcm_s24le", "-ar", "96000"]);
    await sleep(1200);
    if (forced) { core.STATE.file_added = { [p]: 946684800000 }; core.collDirty(); }
    const start = (await collRow(p)).added;
    assert.ok(forced ? start === 946684800000 : start > 0, String(start));
    core.STATE.edits["x:" + p] = { artist: "Velour Static", title: "Tide" };
    const t = await post("/api/tag", { picked: true, files: [p] });
    assert.strictEqual(t.tag_report.done, 1, JSON.stringify(t.tag_report));
    assert.strictEqual((await collRow(p)).added, start, "after the tag write");
    const r = await post("/api/rename", { picked: true, keys: [p], pattern: "at" });
    assert.strictEqual(r.rename_report.done, 1, JSON.stringify(r.rename_report));
    const q = path.join(w.music, "Velour Static - Tide.wav");
    assert.strictEqual((await collRow(q)).added, start, "after the rename");
    const c = await post("/api/convert", { picked: true, files: [q] });
    assert.strictEqual(c.convert_report.done, 1, JSON.stringify(c.convert_report));
    assert.ok(c.convert_report.undo.length === 1);
    const out = (await post("/api/collection/view")).files[0];
    assert.deepStrictEqual([out.added, out.secs], [start, 30], `after the conversion (${out.name})`);
  }
});

// ---------------- nothing is ever written over ----------------

/** `what` happens once, right before the file system is asked to put something at `dst` */
function atThePlace(dst, what) {
  const real = { renameSync: fs.renameSync, linkSync: fs.linkSync, copyFileSync: fs.copyFileSync };
  let done = false;
  for (const k of Object.keys(real)) fs[k] = (a, b, ...rest) => {
    if (!done && path.resolve(String(b)) === path.resolve(dst)) { done = true; what(); }
    return real[k](a, b, ...rest);
  };
  return () => Object.assign(fs, real);
}
/** the file systems of a move into the music folder `dir`: `links` false, none has hard links (exFAT, some network
 *  disks); else `dir` is another volume, so neither a rename nor a link reaches it */
function volumes(dir, { links = true } = {}) {
  const real = { renameSync: fs.renameSync, linkSync: fs.linkSync };
  const inside = (p) => path.resolve(String(p)).startsWith(dir + path.sep);
  const fail = (code) => { throw Object.assign(new Error(code), { code }); };
  fs.linkSync = (a, b) => !links ? fail("ENOTSUP") : inside(a) !== inside(b) ? fail("EXDEV") : real.linkSync(a, b);
  fs.renameSync = (a, b) => links && inside(a) !== inside(b) ? fail("EXDEV") : real.renameSync(a, b);
  return () => Object.assign(fs, real);
}
const intruder = (p) => () => fs.writeFileSync(p, "intruder");
const read = (p) => fs.readFileSync(p, "latin1");

test("a file that appears where a download is going is not written over", async () => {
  for (const how of [null, { links: false }, { links: true }]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav")), was = sha(dl);
    const dst = path.join(w.music, "Velour Static - Tide.wav");
    const [it] = (await post("/api/inbox")).items;
    const off = how ? volumes(w.music, how) : () => {};
    const stop = atThePlace(dst, intruder(dst));
    try { await refused("/api/inbox-move", { file: it.name, id: it.id }, "name_taken"); } finally { stop(); off(); }
    assert.deepStrictEqual([read(dst), sha(dl), Object.keys(shas(w.music)).length], ["intruder", was, 1], JSON.stringify(how));
  }
});

test("a move to another volume or one without hard links arrives whole and leaves no temporary file", async () => {
  for (const links of [true, false]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav")), was = sha(dl);
    const off = volumes(w.music, { links });
    try { await post("/api/inbox-move", { file: "Velour Static - Tide.wav", id: 1 }); } finally { off(); }
    assert.deepStrictEqual([shas(w.music), fs.readdirSync(w.music), fs.existsSync(dl)], [{ "Velour Static - Tide.wav": was }, ["Velour Static - Tide.wav"], false]);
  }
});

test("on a disk without hard links a refused file time is no error, and a copy that fails leaves nothing behind", async () => {
  for (const fault of ["the time is refused", "the copy fails half way"]) {
    const w = await fresh([[1, "Velour Static", "Tide", 30]]);
    const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav")), was = sha(dl);
    const [it] = (await post("/api/inbox")).items;
    const { linkSync, utimesSync, copyFileSync } = fs;
    const inMusic = (p) => String(p).startsWith(w.music + path.sep), refuse = (code) => { throw Object.assign(new Error(code), { code }); };
    fs.linkSync = (from, to) => inMusic(to) ? refuse("ENOTSUP") : linkSync(from, to);
    if (fault === "the time is refused") fs.utimesSync = (p, a, m) => inMusic(p) ? refuse("EPERM") : utimesSync(p, a, m);
    else fs.copyFileSync = (from, to, mode) => {
      if (!inMusic(to) || String(to).includes(".tmp")) return copyFileSync(from, to, mode);
      fs.writeFileSync(to, fs.readFileSync(from).subarray(0, 1000), { flag: "wx" });
      return refuse("EIO");
    };
    let m;
    try { m = await post("/api/inbox-move", { file: it.name, id: it.id }); }
    finally { Object.assign(fs, { linkSync, utimesSync, copyFileSync }); }
    if (fault === "the copy fails half way") {
      assert.ok(!m.move_report, JSON.stringify(m).slice(0, 300));
      assert.deepStrictEqual([shas(w.music), sha(dl)], [{}, was], "the download stays, nothing of the copy does");
      m = await post("/api/inbox-move", { file: it.name, id: it.id });
    }
    assert.ok(m.move_report, fault + " " + JSON.stringify(m).slice(0, 300));
    assert.deepStrictEqual([shas(w.music), fs.existsSync(dl)], [{ "Velour Static - Tide.wav": was }, false], fault);
  }
});

test("a download that changes while it is copied to another volume stays, and nothing arrives", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const off = volumes(w.music);
  const real = fs.copyFileSync;
  let done = false;
  fs.copyFileSync = (a, b, ...rest) => {
    const r = real(a, b, ...rest);
    if (!done && path.resolve(String(a)) === dl) { done = true; fs.appendFileSync(dl, "more"); }
    return r;
  };
  try { await refused("/api/inbox-move", { file: "Velour Static - Tide.wav", id: 1 }, "move_changed"); }
  finally { fs.copyFileSync = real; off(); }
  assert.ok(fs.existsSync(dl) && read(dl).endsWith("more"));
  assert.deepStrictEqual(fs.readdirSync(w.music), []);
});

test("a replacement that cannot land puts the replaced file back and leaves what appeared", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const old = audio(path.join(w.music, "Velour Static - Tide.mp3")), was = sha(old);
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const dst = path.join(w.music, "Velour Static - Tide.wav");
  const [it] = (await post("/api/inbox")).items;
  const stop = atThePlace(dst, intruder(dst));
  try { await refused("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp }, "name_taken"); } finally { stop(); }
  assert.deepStrictEqual([sha(old), read(dst), Object.keys(shas(w.inbox))], [was, "intruder", ["Velour Static - Tide.wav"]]);
  assert.deepStrictEqual(await kept("replaced"), []);
});

test("Undo, Restore originals and a rename never write over a file that appears meanwhile", async () => {
  // Undo of a delete
  const w = await fresh();
  const a = audio(path.join(w.music, "Velour Static - Ember.wav")), was = sha(a);
  const d = await post("/api/collection/delete", { files: [a] });
  let stop = atThePlace(a, intruder(a));
  try { await post("/api/undo", { refs: d.delete_report.undo }); } finally { stop(); }
  assert.strictEqual(read(a), "intruder");
  let [k] = await kept("deleted");
  assert.ok(k, "the deleted file is still kept");
  // Restore originals of it
  fs.unlinkSync(a);
  stop = atThePlace(a, intruder(a));
  try { await post("/api/restore", { ids: [k.id] }); } finally { stop(); }
  assert.strictEqual(read(a), "intruder");
  fs.unlinkSync(a);
  [k] = await kept("deleted");
  await post("/api/restore", { ids: [k.id] });
  assert.strictEqual(sha(a), was);
  // a rename
  const to = path.join(w.music, "Velour Static - Cinder.wav");
  stop = atThePlace(to, intruder(to));
  core.STATE.edits["x:" + a] = { artist: "Velour Static", title: "Cinder" };
  try { await post("/api/rename", { picked: true, keys: [a], pattern: "at" }); } finally { stop(); }
  assert.deepStrictEqual([read(to), sha(a)], ["intruder", was]);
});

// ---------------- nothing is written outside the collection ----------------

const linkDir = (to, at) => fs.symlinkSync(to, at, "junction");   // (a junction needs no privilege on Windows)

test("a folder of the collection that is a link leading outside takes no file", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const away = fs.mkdtempSync(path.join(tmp, "away-"));
  linkDir(away, path.join(w.music, "elsewhere"));
  const dl = audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  await refused("/api/inbox-move", { file: "Velour Static - Tide.wav", id: 1, dest: path.join(w.music, "elsewhere") }, "target_outside_collection");
  assert.deepStrictEqual([fs.readdirSync(away), fs.existsSync(dl)], [[], true]);
});

test("Undo and Restore originals don't follow a folder that became a link leading outside", async () => {
  const w = await fresh();
  const a = audio(path.join(w.music, "sets", "Velour Static - Ember.wav"));
  const d = await post("/api/collection/delete", { files: [a] });
  const away = fs.mkdtempSync(path.join(tmp, "away-"));
  fs.rmSync(path.join(w.music, "sets"), { recursive: true });
  linkDir(away, path.join(w.music, "sets"));
  const u = await post("/api/undo", { refs: d.delete_report.undo });
  assert.deepStrictEqual(fs.readdirSync(away), [], JSON.stringify(u).slice(0, 300));
  const [k] = await kept("deleted");
  assert.strictEqual(k.state, "folder", JSON.stringify(k));
  await post("/api/restore", { ids: [k.id] });
  assert.deepStrictEqual(fs.readdirSync(away), []);
  assert.strictEqual((await kept("deleted")).length, 1);
});

test("a collection folder that is itself reached through a link works", async () => {
  const w = await fresh([[1, "Velour Static", "Tide", 30]]);
  const real = fs.mkdtempSync(path.join(tmp, "real-"));
  fs.rmdirSync(w.music);
  linkDir(real, w.music);
  core.collDirty();
  const old = audio(path.join(w.music, "Velour Static - Tide.mp3"));
  audio(path.join(w.inbox, "Velour Static - Tide.wav"));
  const [it] = (await post("/api/inbox")).items;
  const m = await post("/api/inbox-move", { file: it.name, id: it.id, replace: it.cur_file, replace_stamp: it.cur_stamp });
  assert.ok(m.move_report, JSON.stringify(m).slice(0, 300));
  assert.ok(fs.existsSync(path.join(real, "Velour Static - Tide.wav")) && !fs.existsSync(old));
  await post("/api/undo", { refs: m.move_report.undo });
  assert.ok(fs.existsSync(old) && !fs.existsSync(path.join(real, "Velour Static - Tide.wav")));
  const lone = audio(path.join(w.music, "sets", "Velour Static - Lone.wav"), 41);
  core.collDirty();
  const del = await post("/api/collection/delete", { files: [lone] });
  assert.strictEqual(del.delete_report.done, 1, JSON.stringify(del.delete_report));
  await post("/api/undo", { refs: del.delete_report.undo });
  assert.ok(fs.existsSync(lone));
});

// ---------------- run ----------------

(async () => {
  for (const { name, fn } of pending) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue;
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  await close();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
