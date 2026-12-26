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
