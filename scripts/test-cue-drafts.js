/* Offline checks of Track analysis drafts: where a draft stands against rekordbox, the waiting list, conflicts,
 * phrase drafts and Save all (src/core.ts, src/rekordbox.ts, the /api/track/* routes).
 *
 *   npm run test:cue-drafts
 *
 * Everything runs in temp folders: a made-up encrypted master.db at DJHQ_RB_DB with its made-up analysis files,
 * and the test's own sine waves; DJHQ_TEST_RB_RUNNING says whether rekordbox is "open". No real data folder, music
 * folder or rekordbox database is read or written. */
const assert = require("assert");
const childProcess = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-drafts-"));
const DATA = path.join(TMP, "data"), MUSIC = path.join(TMP, "music"), RB = path.join(TMP, "rekordbox");
const dbFile = path.join(RB, "master.db");
process.env.DJHQ_DATA_DIR = DATA;
process.env.DJHQ_RB_DB = dbFile;
process.env.DJHQ_TEST_RB_RUNNING = "no";

const core = require("../dist/core");
const rb = require("../dist/rekordbox");
const watch = require("../dist/watch");
const syncfiles = require("../dist/syncfiles");
const { startServer } = require("../dist/server");
const ffmpeg = require("ffmpeg-static");

let Driver = null;
try { Driver = require("better-sqlite3-multiple-ciphers"); new Driver(":memory:").close(); }
catch (e) { console.log("skip: the database driver does not load here (" + e.message.split("\n")[0] + ")"); process.exit(0); }

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const closed = () => { process.env.DJHQ_TEST_RB_RUNNING = "no"; };
const opened = () => { process.env.DJHQ_TEST_RB_RUNNING = "yes"; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- the made-up rekordbox ----------------

const COLS = ["ID", "UUID", "ContentLink", "DateCreated", "DeviceID", "FileNameL", "FileSize", "FileType", "FolderPath",
  "HotCueAutoLoad", "MasterDBID", "MasterSongID", "StockDate", "rb_file_id", "rb_local_usn", "created_at", "updated_at",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced", "SampleRate", "BitDepth", "BPM", "KeyID", "Title",
  "AnalysisDataPath", "Commnt"];
const CUE_COLS = ["ID", "ContentID", "InMsec", "InFrame", "InMpegFrame", "InMpegAbs", "OutMsec", "OutFrame", "OutMpegFrame", "OutMpegAbs", "Kind",
  "Color", "ColorTableIndex", "ActiveLoop", "Comment", "BeatLoopSize", "CueMicrosec", "InPointSeekInfo", "OutPointSeekInfo", "ContentUUID", "UUID",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced", "usn", "rb_local_usn", "created_at", "updated_at"];
const ANLZ = "PIONEER/USBANLZ/abc/ANLZ0000.DAT";
const extFile = path.join(RB, "share", ANLZ.replace(/DAT$/, "EXT"));
function anlz(section) {
  const head = Buffer.alloc(28);
  head.write("PMAI", 0, "latin1"); head.writeUInt32BE(28, 4); head.writeUInt32BE(28 + section.length, 8);
  return Buffer.concat([head, section]);
}
/** the path section of an analysis file: without it the grid is not read */
function pathSection() {
  const name = Buffer.from("/track.wav\0", "utf16le").swap16(), s = Buffer.alloc(16 + name.length);
  s.write("PPTH", 0, "latin1"); s.writeUInt32BE(16, 4); s.writeUInt32BE(s.length, 8); s.writeUInt32BE(name.length, 12); name.copy(s, 16);
  return s;
}
function gridSection() {
  const n = 200, s = Buffer.alloc(24 + n * 8);
  s.write("PQTZ", 0, "latin1"); s.writeUInt32BE(24, 4); s.writeUInt32BE(s.length, 8); s.writeUInt32BE(n, 20);
  for (let i = 0; i < n; i++) { s.writeUInt16BE(i % 4 + 1, 24 + i * 8); s.writeUInt16BE(12000, 26 + i * 8); s.writeUInt32BE(i * 500, 28 + i * 8); }
  return s;
}
function phraseSection(starts = [[1, 1], [33, 2]]) {
  const s = Buffer.alloc(32 + 24 * starts.length);
  s.write("PSSI", 0, "latin1"); s.writeUInt32BE(32, 4); s.writeUInt32BE(s.length, 8); s.writeUInt32BE(24, 12);
  s.writeUInt16BE(starts.length, 16); s.writeUInt16BE(2, 18); s.writeUInt16BE(65, 26);
  starts.forEach(([beat, kind], i) => { const o = 32 + i * 24; s.writeUInt16BE(i + 1, o); s.writeUInt16BE(beat, o + 2); s.writeUInt16BE(kind, o + 4); });
  return s;
}

function withDb(fn) {
  const db = new Driver(dbFile);
  try { rb.applyKey(db); return fn(db); } finally { db.close(); }
}
let nextId = 1000;
const contentInsert = (db) => db.prepare(`INSERT INTO djmdContent (ID, UUID, FolderPath, FileNameL, FileSize, FileType, SampleRate, BitDepth,
  rb_local_usn, rb_local_deleted, Title, AnalysisDataPath) VALUES (?, ?, ?, ?, 100, 11, 44100, 16, 7, 0, ?, ?)`);
/** rows for these files; the first one of the first call gets the analysis files */
function addToRekordbox(files, analysis = false) {
  withDb((db) => db.transaction(() => {
    const ins = contentInsert(db);
    files.forEach((f, i) => { const id = String(nextId++); ins.run(id, "uuid-" + id, f, path.basename(f), path.basename(f), analysis && i === 0 ? ANLZ : null); });
  })());
}
function makeRekordbox() {
  fs.mkdirSync(path.dirname(extFile), { recursive: true });
  fs.writeFileSync(path.join(RB, "share", ANLZ), anlz(Buffer.concat([pathSection(), gridSection()])));
  fs.writeFileSync(extFile, anlz(phraseSection()));
  fs.writeFileSync(path.join(RB, "masterPlaylists6.xml"), '<?xml version="1.0" encoding="UTF-8"?>\n<DJ_PLAYLISTS Version="1.0.0">\n  <PLAYLISTS>\n  </PLAYLISTS>\n</DJ_PLAYLISTS>\n');
  const TECH = "rb_data_status, rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn, created_at, updated_at";
  withDb((db) => db.exec(`CREATE TABLE djmdContent (${COLS.map((c) => `"${c}"`).join(", ")});
    CREATE TABLE djmdDevice (ID, MasterDBID);
    CREATE TABLE djmdMenuItems (Name, rb_local_usn);
    CREATE TABLE agentRegistry (registry_id, int_1);
    CREATE TABLE djmdKey (ID, ScaleName);
    CREATE TABLE djmdCue (${CUE_COLS.map((c) => `"${c}"`).join(", ")});
    CREATE TABLE djmdPlaylist (ID, Seq, Name, ImagePath, Attribute, ParentID, SmartList, UUID, ${TECH});
    CREATE TABLE djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, UUID, ${TECH});
    INSERT INTO djmdDevice VALUES ('1', '2');
    INSERT INTO djmdMenuItems VALUES ('TRACK', 5);
    INSERT INTO agentRegistry VALUES ('localUpdateCount', 100);`));
}
const contentId = (f) => withDb((db) => String(db.prepare("SELECT ID FROM djmdContent WHERE FolderPath = ?").get(f).ID));
/** a memory cue made "in rekordbox" */
function addCueInRekordbox(f, ms) {
  const cid = contentId(f);
  withDb((db) => db.prepare(`INSERT INTO djmdCue (ID, ContentID, InMsec, OutMsec, Kind, Color, ColorTableIndex, ActiveLoop, Comment, rb_local_deleted)
    VALUES (?, ?, ?, -1, 0, -1, 0, 0, '', 0)`).run("rbx-" + nextId++, cid, ms));
}
const rows = (f) => { const cid = contentId(f); return withDb((db) => db.prepare("SELECT * FROM djmdCue WHERE ContentID = ? AND rb_local_deleted = 0 ORDER BY InMsec, ID").all(cid)); };
const inDb = (f) => rows(f).map((r) => [Number(r.Kind), Number(r.InMsec)]);

// ---------------- the server and the world ----------------

let base = "", server = null;
async function post(url, body) {
  const res = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: res.status, body: await res.json() };
}
async function ok(url, body) {
  const r = await post(url, body);
  assert.strictEqual(r.status, 200, url + " " + JSON.stringify(r.body));
  return r.body;
}
async function refused(url, body, code) {
  const r = await post(url, body);
  assert.strictEqual(r.body.code, code, url + " answered " + r.status + " " + JSON.stringify(r.body).slice(0, 300));
}
async function start() {
  server = await startServer({ dataDir: DATA, port: 0 });
  // the test makes its files synchronously, in the server's own process: after more than the usual 5 s of it (a loaded
  // computer), the server would close an idle connection just as fetch takes it again (ECONNRESET)
  server.keepAliveTimeout = 600_000;
  base = "http://127.0.0.1:" + server.address().port;
}
async function stop() {
  watch.stop();
  await new Promise((r) => { server.close(() => r()); server.closeAllConnections(); });
  core.shutdown();
}
const restart = async () => { await stop(); await start(); };
/** runs the write of `run` with a look at the process list that takes a moment, and `meanwhile` during that look */
async function duringLook(run, meanwhile) {
  const real = childProcess.execFile, realSync = childProcess.execFileSync;
  delete process.env.DJHQ_TEST_RB_RUNNING;
  childProcess.execFile = (cmd, args, opts, done) => setTimeout(() => done(cmd === "tasklist" ? null : Object.assign(new Error("no match"), { code: 1 }), ""), 50);
  childProcess.execFileSync = (cmd, ...rest) => {
    if (cmd !== "pgrep" && cmd !== "tasklist") return realSync(cmd, ...rest);
    if (cmd === "tasklist") return Buffer.from("INFO: No tasks");
    throw Object.assign(new Error("no match"), { status: 1 });
  };
  try {
    const p = run();
    await sleep(10);
    meanwhile();
    return await p;
  } finally { childProcess.execFile = real; childProcess.execFileSync = realSync; closed(); }
}
/** the server's queue held by a job ahead (a history read that does not end), until the function answered is called */
async function hold() {
  let release;
  const real = core.historyOf;
  core.historyOf = () => new Promise((r) => { release = r; });
  const ahead = post("/api/history", {});
  while (!release) await sleep(10);
  core.historyOf = real;
  return async () => { release({ entries: [] }); await ahead; };
}

let n = 0;
/** a new tagged file in the collection, and in rekordbox unless `inRb` is false */
function track(inRb = true, analysis = false) {
  const name = "t" + String(++n).padStart(2, "0");
  const f = path.join(MUSIC, name + ".wav");
  fs.mkdirSync(MUSIC, { recursive: true });
  childProcess.execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${300 + n}:d=1`, "-ar", "44100", "-c:a", "pcm_s16le",
    "-metadata", "artist=Artist", "-metadata", "title=Title " + name, f]);
  if (inRb) addToRekordbox([f], analysis);
  return f;
}
const hot = (slot, ms, extra = {}) => ({ kind: "hot", slot, ms, ...extra });
const mem = (ms, extra = {}) => ({ kind: "memory", ms, ...extra });
const view = (f) => ok("/api/track", { path: f });
/** a draft as the page keeps it: with rekordbox's cues as the base */
async function draft(f, cues) {
  const t = await view(f);
  return ok("/api/track/cues", { path: f, cues, base: t.rb.in_rb ? t.rb.cues : t.rb.error ? null : [] });
}
/** Save as the page presses it */
async function save(f, cues) {
  const t = await view(f);
  await draft(f, cues);
  return ok("/api/track/rb-write", { path: f, cues, seen: t.rb.cues, wait: true });
}
const pending = () => ok("/api/track/pending", { op: "state" });
const saveAll = () => ok("/api/track/pending", { op: "save" });
const flags = (f) => core.STATE.rb_wait?.[f] || null;
const cuesLine = (f) => (core.STATE.history["f:" + f] || []).filter((e) => e.kind === "rb_cues" && !e.undone);
async function until(what, fn, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) assert.fail("not within " + ms + " ms: " + what);
    await sleep(200);
  }
}

// ---------------- the state table ----------------

test("the state table, row by row", async () => {
  const a = [hot(0, 1000)], b = [hot(0, 1000), mem(2000)], c = [hot(1, 3000)];
  const at = core.cueState;
  assert.strictEqual(at(undefined, undefined, a), "none", "no draft");
  assert.strictEqual(at(a, a, null), "none", "not in rekordbox, or rekordbox unreadable");
  assert.strictEqual(at(a, b, a), "same");
  assert.strictEqual(at(a, a, b), "newer");
  assert.strictEqual(at(b, a, a), "unsaved", "rekordbox equals the base");
  assert.strictEqual(at(b, undefined, a), "ask", "no base: a cue of the draft may have been deleted in rekordbox");
  assert.strictEqual(at(a, undefined, []), "ask", "no base: all of them may have been deleted in rekordbox");
  assert.strictEqual(at(b, [], []), "unsaved", "made where rekordbox had none, and it still has none");
  assert.strictEqual(at(c, undefined, a), "ask", "no base, a cue of rekordbox is not in the draft");
  assert.strictEqual(at([hot(0, 1000, { comment: "x" })], undefined, a), "ask", "no base, a cue of rekordbox is changed");
  assert.strictEqual(at(c, a, b), "ask", "both changed");
  assert.strictEqual(at([], undefined, a), "ask", "an empty draft where rekordbox has cues");
  assert.strictEqual(at([], a, a), "ask", "removing every cue is asked even against the base");
  assert.strictEqual(at([], [], []), "same");
});

test("no draft, not in rekordbox, rekordbox unreadable: nothing to save", async () => {
  const a = track(), out = track(false);
  assert.strictEqual((await view(a)).state, "none");
  await draft(out, [mem(100)]);
  assert.strictEqual((await view(out)).state, "none");
  assert.deepStrictEqual(core.STATE.cue_base[out], [], "a file rekordbox doesn't have starts from no cues");
  await draft(a, [mem(100)]);
  fs.renameSync(dbFile, dbFile + ".away");
  try {
    const t = await view(a);
    assert.deepStrictEqual([t.state, t.cues.length, !!t.rb.error], ["none", 1, true]);
    assert.strictEqual((await pending()).files[a], undefined);
  } finally { fs.renameSync(dbFile + ".away", dbFile); }
});

test("a new draft takes rekordbox's cues as its base: unsaved, saved, then ask once rekordbox changes too", async () => {
  const a = track();
  addCueInRekordbox(a, 500);
  const t = await view(a);
  await draft(a, [...t.rb.cues, hot(0, 1000)]);
  assert.strictEqual((await view(a)).state, "unsaved");
  assert.strictEqual(core.STATE.cue_base[a].length, 1);
  addCueInRekordbox(a, 700);
  assert.strictEqual((await view(a)).state, "ask");
  // a later edit keeps the base it had, whatever the page read since
  await draft(a, [...t.rb.cues, hot(0, 1100)]);
  assert.strictEqual((await view(a)).state, "ask");
});

test("saved, then changed in rekordbox only: newer, the page gets no draft; an edit starts from rekordbox's cues", async () => {
  const a = track();
  assert.strictEqual((await save(a, [hot(0, 1000)])).written, 1);
  assert.strictEqual((await view(a)).state, "same");
  addCueInRekordbox(a, 700);
  const t = await view(a);
  assert.deepStrictEqual([t.state, t.cues], ["newer", null]);
  assert.strictEqual((await ok("/api/keys")).files.find((f) => f.path === a).cs, "newer");
  assert.strictEqual((await pending()).files[a], undefined);
  const x = await ok("/api/track/xml", { paths: [a] });
  assert.strictEqual(fs.readFileSync(x.path, "utf8").match(/<POSITION_MARK/g).length, 2, "the XML holds rekordbox's cues, not the old draft");
  await draft(a, [...t.rb.cues, hot(1, 2000)]);
  assert.strictEqual((await view(a)).state, "unsaved");
});

test("drafts from before this version: a base from rekordbox when equal, else from the newest save not undone", async () => {
  const a = track(), b = track(), c = track(), d = track();
  addCueInRekordbox(a, 500);
  const forget = (f) => { delete core.STATE.cue_base?.[f]; };
  // the same: takes rekordbox's cues
  core.STATE.cues[a] = (await view(a)).rb.cues; forget(a);
  assert.strictEqual((await view(a)).state, "same");
  assert.strictEqual(core.STATE.cue_base[a].length, 1);
  // saved once, then changed in DJ HQ only: the history gives the base
  await save(b, [hot(0, 1000)]);
  core.STATE.cues[b] = [hot(0, 1200)]; forget(b);
  assert.strictEqual((await view(b)).state, "unsaved");
  // no history: the draft may hold cues deleted in rekordbox since, so it asks even with every cue of rekordbox in it
  addCueInRekordbox(c, 500);
  core.STATE.cues[c] = [...(await view(c)).rb.cues, hot(0, 900)]; forget(c);
  assert.strictEqual((await view(c)).state, "ask");
  // else ask
  addCueInRekordbox(d, 500);
  core.STATE.cues[d] = [hot(0, 900)]; forget(d);
  assert.strictEqual((await view(d)).state, "ask");
});

test("an old draft without a base that differs from rekordbox is never written by itself or by Save all", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track(), page = await cuePage();
  addCueInRekordbox(a, 500);
  core.STATE.cues[a] = [...(await view(a)).rb.cues, mem(2000)];   // 2000 was deleted in rekordbox since
  core.STATE.cues[b] = [mem(3000)];   // and so was the only cue of this one
  const all = await saveAll();
  assert.deepStrictEqual([all.saved, all.ask], [0, 2]);
  assert.deepStrictEqual([times(a), times(b)], ["500", ""]);
  page.run("DATA.settings.cue_autosave = true");
  for (const f of [a, b]) { await page.open(f); await page.run("kcAutoRun(KSEL)"); }
  assert.deepStrictEqual([times(a), times(b)], ["500", ""]);
});

test("cues made for a file rekordbox did not have are saveable once it is added with none", async () => {
  const a = track(false), b = track(false), page = await cuePage();
  await page.open(a);
  page.run(`KC.cues.push({ kind: "memory", ms: 100 }); kcKeep(0)`);
  await sleep(100);
  assert.strictEqual(await page.run("kcFlush(KSEL)"), true);
  await core.setMemoryCues({ a: b, b, out_ms: 90, in_ms: 500 });
  addToRekordbox([a, b]);
  assert.deepStrictEqual([(await view(a)).state, (await view(b)).state], ["unsaved", "unsaved"]);
});

// ---------------- writing with what the page showed as the check ----------------

test("a save over cues the page did not show writes nothing: rb_cues_changed", async () => {
  const a = track();
  const seen = (await view(a)).rb.cues;
  addCueInRekordbox(a, 700);
  const before = rows(a);
  await refused("/api/track/rb-write", { path: a, cues: [hot(0, 1000)], seen, wait: true }, "rb_cues_changed");
  assert.deepStrictEqual(rows(a), before);
  assert.strictEqual(flags(a), null);
  // and the write itself asks again, on the rows it reads
  await assert.rejects(rb.writeCues(a, [hot(0, 1000)], undefined, seen), (e) => e.code === "rb_cues_changed");
  assert.deepStrictEqual(rows(a), before);
});

test("use rekordbox's cues and bring mine back; the next edit or save forgets what was replaced", async () => {
  const a = track();
  await draft(a, [hot(0, 1000)]);
  let r = await ok("/api/track/cues", { path: a, take: "rb" });
  assert.deepStrictEqual([r.cues, r.prev], [null, true]);
  await restart();
  r = await ok("/api/track/cues", { path: a, take: "back" });
  assert.deepStrictEqual([r.cues.length, r.prev], [1, false]);
  assert.strictEqual((await view(a)).state, "unsaved");
  await ok("/api/track/cues", { path: a, take: "rb" });
  await draft(a, [hot(1, 2000)]);
  assert.strictEqual((await view(a)).prev, false);
  // cues taken from another copy: what was there can come back
  await ok("/api/track/cues", { path: a, cues: [mem(10)], base: [], keep_prev: true });
  assert.strictEqual((await view(a)).prev, true);
  assert.strictEqual((await ok("/api/track/cues", { path: a, take: "back" })).cues[0].slot, 1);
  await ok("/api/track/cues", { path: a, take: "rb" });
  await save(a, [hot(2, 3000)]);
  assert.strictEqual((await view(a)).prev, false);
});

// ---------------- colour ----------------

test("only a colour changed: not saved; Save puts it into rekordbox, also a memory cue's default colour", async () => {
  const a = track();
  await save(a, [hot(0, 1000), mem(2000)]);
  let t = await view(a);
  assert.strictEqual(t.state, "same");
  const [h, m] = t.rb.cues;
  await draft(a, [{ ...h, color: "#e62828" }, m]);
  assert.strictEqual((await view(a)).state, "unsaved");
  assert.strictEqual((await save(a, [{ ...h, color: "#e62828" }, m])).written, 2);
  const row = () => rows(a).find((r) => Number(r.Kind) === 1);
  assert.strictEqual(Number(row().ColorTableIndex), core.rbColorIndex("#e62828"));
  assert.strictEqual((await view(a)).state, "same");
  // a hot cue without any colour counts as its pad's colour
  await save(a, [hot(0, 1000), m]);
  assert.strictEqual(Number(row().ColorTableIndex), core.rbColorIndex("#ff376f"));
  assert.strictEqual((await view(a)).state, "same");
  // a memory cue with a colour, set back to the default: rekordbox gets none
  const cid = contentId(a);
  withDb((db) => db.prepare("UPDATE djmdCue SET Color = 255, ColorTableIndex = 5 WHERE ContentID = ? AND Kind = 0").run(cid));
  t = await view(a);
  const plain = t.rb.cues.map((c) => c.kind === "memory" ? mem(c.ms) : c);
  await draft(a, plain);
  assert.strictEqual((await view(a)).state, "unsaved");
  await save(a, plain);
  const memory = rows(a).find((r) => Number(r.Kind) === 0);
  assert.deepStrictEqual([Number(memory.Color), Number(memory.ColorTableIndex)], [-1, 0]);
  assert.strictEqual((await view(a)).state, "same");
});

test("the page finds the same palette colour as the server: the palette, the swatches and 500 made-up colours", async () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "web", "pages", "cues.js"), "utf8");
  const fn = /function kcPalIdx[\s\S]*?\n}/.exec(src)[0], swatches = eval(/const KC_SWATCH = (\[[\s\S]*?\]);/.exec(src)[1]);
  const keys = await ok("/api/keys");
  const page = new Function("KEYS", fn + "; return kcPalIdx;")(keys);
  let seed = 7;
  const hex = () => "#" + ((seed = (seed * 1103515245 + 12345) % 2147483648) % 16777216).toString(16).padStart(6, "0");
  const colours = [...Object.values(core.RB_PALETTE), ...swatches, ...Array.from({ length: 500 }, hex)];
  for (const c of colours) assert.strictEqual(page(c), core.rbColorIndex(c), c);
});

// ---------------- the page's Undo of a deleted cue ----------------

/** web/pages/cues.js and phrases.js in a sandbox that talks to the run's server: no window, nothing drawn */
async function cuePage() {
  const toasts = [], heard = {}, keys = await ok("/api/keys");
  const ctx = vm.createContext({
    console, clearTimeout, setTimeout: (f, ms) => { const h = setTimeout(f, ms); h.unref(); return h; },
    window: { addEventListener: (name, fn) => (heard[name] ||= []).push(fn) }, document: { documentElement: { lang: "en" }, addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {} },
    fetch: (url, init) => fetch(base + url, init),
    PAGE: "keys", KSEL: null, KEYS: keys, DATA: { settings: {}, rb: { on: true } }, KP: { cueEl: null }, I18N: { num: String },
    t: (k) => k, tn: (k) => k, errText: (e) => e.message, kpDraw() {}, kpDeck() {},
    api: (url, body) => ok(url, body),
    toast: (msg, isErr, ms, action) => toasts.push({ msg, action }),
  });
  for (const f of ["cues.js", "phrases.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "web", "pages", f), "utf8"), ctx, { filename: f });
  const run = (code) => vm.runInContext(code, ctx);
  return { toasts, run, open: (p) => { ctx.KSEL = p; return run(`kcLoad(KSEL)`); }, fire: (name) => (heard[name] || []).forEach((fn) => fn()) };
}

test("a deleted hot cue comes back with its colour, loop and name after another file was opened; changed since, the cues stay", async () => {
  const a = track(true, true), b = track(true, true), page = await cuePage();
  await ok("/api/track/cues", { path: a, cues: [{ kind: "hot", slot: 2, ms: 4000, out: 6000, comment: "Drop", color: "#0000ff" }, mem(1000)] });
  await page.open(a);
  const was = JSON.stringify(page.run("KC.cues"));
  page.run(`kcDelHot(2)`);
  assert.strictEqual(page.toasts.at(-1).msg, "keys.cue.delHot");
  assert.deepStrictEqual(page.run("KC.cues.map(c => c.kind)").join(), "memory");
  await page.open(b);
  await page.toasts.at(-1).action.onclick();
  const back = (await view(a)).cues;
  assert.deepStrictEqual(back, JSON.parse(was));
  // deleted again, then another cue set: the Undo of the delete leaves the cues as they are
  await page.open(a);
  page.run(`kcDelHot(2)`);
  const undo = page.toasts.at(-1).action;
  page.run(`KC.cues.push({ kind: "memory", ms: 9000, out: null }); kcChanged()`);
  await undo.onclick();
  assert.strictEqual(page.toasts.at(-1).msg, "keys.cue.changedSince");
  assert.deepStrictEqual(page.run("KC.cues.map(c => c.ms).join()"), "1000,9000");
});

const times = (f) => inDb(f).map((x) => x[1]).join();
/** the page's api with something done just before the answer of its first write into rekordbox arrives */
function beforeWriteAnswer(page, then) {
  page.run("(hook) => { const real = api; api = async (u, b) => { const r = await real(u, b); if (u === '/api/track/rb-write') { api = real; await hook(); } return r; }; }")(then);
}

test("a read that brings a cue added in rekordbox is not the base of an older edit: it goes to To decide", async () => {
  const a = track(), page = await cuePage();
  await page.open(a);
  page.run(`KC.cues.push({ kind: "hot", slot: 0, ms: 1000 }); kcKeep(100000)`);   // the draft has not gone yet
  addCueInRekordbox(a, 500);
  await page.open(a);
  assert.strictEqual(await page.run("kcFlush(KC.path)"), true);
  assert.strictEqual((await view(a)).state, "ask");
  page.run("DATA.settings.cue_autosave = true");
  await page.run("kcAutoRun(KC.path)");
  assert.strictEqual(times(a), "500");
  assert.strictEqual((await pending()).files[a].cues, "ask");
});

test("an edit made while a save is written has the written cues as its base", async () => {
  const a = track(), page = await cuePage();
  await page.open(a);
  page.run(`KC.cues.push({ kind: "hot", slot: 0, ms: 1000 }); kcKeep(100000)`);
  beforeWriteAnswer(page, async () => {
    page.run(`KC.cues.push({ kind: "hot", slot: 1, ms: 3000 }); kcSort(); kcKeep(100000); kcSend(KC.path)`);
    await sleep(300);
  });
  await page.run("kcToRb()");
  assert.strictEqual(times(a), "1000");
  assert.strictEqual(await page.run("kcFlush(KC.path)"), true);
  assert.strictEqual((await view(a)).state, "unsaved");
});

test("a file left while it was written: a cue added in rekordbox since is not overwritten by the next autosave", async () => {
  const a = track(), b = track(), page = await cuePage();
  page.run("DATA.settings.cue_autosave = true");
  await page.open(a);
  page.run(`KC.cues.push({ kind: "hot", slot: 0, ms: 1000 }); kcKeep(100000)`);
  beforeWriteAnswer(page, async () => {
    page.run(`KC.cues.push({ kind: "hot", slot: 1, ms: 3000 }); kcSort(); kcKeep(100000)`);
    await page.open(b);
    addCueInRekordbox(a, 500);
  });
  await page.run(`kcAutoRun(KSEL)`);
  await until("the newer edit asks", async () => (await view(a)).state === "ask", 5000);
  await sleep(300);
  assert.strictEqual(times(a), "500,1000");
});

test("a phrase edited on the page is kept, and comes back after another file was opened", async () => {
  const a = track(true, true), b = track(true, true), page = await cuePage();
  await page.open(a);
  page.run(`const L = kphList(); L[1].beat += 4; kphSet(kphEdits(L))`);
  await page.open(b);
  await sleep(50);
  assert.strictEqual(page.run("KPH.edit"), null);
  await page.open(a);
  assert.strictEqual(page.run("kphDirty()"), true);
  assert.strictEqual((await view(a)).phr_state, "unsaved");
  page.run(`kphAct("revert")`);
  await sleep(200);
  assert.strictEqual((await view(a)).phr_state, "none");
});

// ---------------- the waiting list ----------------

const eight = [];
test("8 tracks saved while rekordbox is open wait; after a restart they are written once it closes", async () => {
  for (let i = 0; i < 8; i++) eight.push(track());
  opened();
  for (const [i, f] of eight.entries()) assert.deepStrictEqual(await save(f, [hot(0, 1000 + i)]), { waiting: true });
  let p = await pending();
  assert.deepStrictEqual([p.wait, p.running, eight.map((f) => p.files[f].wait)], [8, true, eight.map(() => ({ cues: true }))]);
  assert.strictEqual((await ok("/api/keys")).files.find((f) => f.path === eight[0]).cs, "wait");
  assert.ok(eight.every((f) => !rows(f).length), "nothing written while open");
  await restart();
  await sleep(3000);
  assert.ok(eight.every((f) => flags(f)), "still waiting while open");
  closed();
  await until("all 8 written", () => eight.every((f) => rows(f).length === 1 && !flags(f)), 20000);
  for (const [i, f] of eight.entries()) {
    assert.deepStrictEqual(inDb(f), [[1, 1000 + i]]);
    assert.strictEqual(cuesLine(f).length, 1, "one history line");
    assert.strictEqual((await view(f)).state, "same");
  }
  p = await pending();
  assert.deepStrictEqual([p.wait, Object.keys(p.files).filter((f) => eight.includes(f))], [0, []]);
  // each with its Undo
  const e = cuesLine(eight[0])[0];
  await ok("/api/undo", { key: "f:" + eight[0], at: e.at });
  assert.deepStrictEqual(rows(eight[0]), []);
});

test("a cue added in rekordbox to one meanwhile: the others are written, that one asks and stays untouched", async () => {
  const files = Array.from({ length: 8 }, () => track());
  opened();
  for (const f of files) await save(f, [hot(0, 2000)]);
  addCueInRekordbox(files[7], 700);
  const before = rows(files[7]);
  closed();
  await core.rbWaitRun();
  assert.ok(files.slice(0, 7).every((f) => rows(f).length === 1 && !flags(f)));
  assert.deepStrictEqual(rows(files[7]), before);
  assert.strictEqual(flags(files[7]), null);
  assert.strictEqual((await view(files[7])).state, "ask");
  const p = await pending();
  assert.deepStrictEqual([p.wait, p.files[files[7]].cues], [0, "ask"]);
  // saving it now sends what rekordbox has as seen, which is the user's choice
  const seen = (await view(files[7])).rb.cues;
  assert.strictEqual((await ok("/api/track/rb-write", { path: files[7], cues: [hot(0, 2000)], seen, wait: true })).written, 1);
  assert.deepStrictEqual(inDb(files[7]), [[1, 2000]]);
});

test("a newer edit of a waiting track goes with it; an emptied draft and Cancel take it off the list", async () => {
  const a = track(), b = track(), c = track();
  opened();
  await save(a, [hot(0, 1000)]);
  await draft(a, [hot(0, 1500)]);
  assert.ok(flags(a)?.cues);
  addCueInRekordbox(b, 100);
  await save(b, [hot(0, 1000)]);
  await draft(b, []);
  assert.strictEqual(flags(b), null);
  await save(c, [hot(0, 1000)]);
  await ok("/api/track/pending", { op: "cancel", path: c });
  assert.strictEqual(flags(c), null);
  closed();
  await core.rbWaitRun();
  assert.deepStrictEqual(inDb(a), [[1, 1500]]);
  assert.deepStrictEqual(inDb(b), [[0, 100]]);
  assert.deepStrictEqual(inDb(c), []);
});

test("a waiting save carries what was confirmed: another list brought by sync waits no longer and is not written", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track(), c = track();
  opened();
  for (const f of [a, b, c]) await save(f, [hot(0, 1000)]);
  // what the sync's apply does with a list made on another computer
  core.STATE.cues[a] = [hot(0, 1000), mem(2000)];
  core.STATE.cues[b] = [hot(0, 1000), mem(2000)];
  // an edit here after that is not a confirmation of the list that came: it does not bring the save back
  await draft(b, [hot(0, 1000), mem(2500)]);
  assert.strictEqual(flags(b), null);
  closed();
  await core.rbWaitRun();
  assert.deepStrictEqual([inDb(a), inDb(b), inDb(c)], [[], [], [[1, 1000]]]);
  assert.deepStrictEqual([flags(a), (await view(a)).state, (await view(b)).state], [null, "unsaved", "unsaved"]);
  // the list the same as the confirmed one keeps waiting
  opened();
  await save(a, [hot(0, 3000)]);
  core.STATE.cues[a] = [hot(0, 3000)];
  assert.strictEqual((await pending()).files[a].wait.cues, true);
  closed();
  await core.rbWaitRun();
  assert.deepStrictEqual(inDb(a), [[1, 3000]]);
});

test("another error stays on the entry, which waits no longer", async () => {
  const a = track();
  opened();
  await save(a, [hot(0, 1000)]);
  withDb((db) => db.prepare("UPDATE djmdContent SET rb_local_deleted = 1 WHERE FolderPath = ?").run(a));
  closed();
  await core.rbWaitRun();
  assert.deepStrictEqual([flags(a).error, flags(a).cues], ["rb_not_in_collection", undefined]);
  assert.strictEqual(core.rbWaiting(), false);
  assert.strictEqual((await view(a)).wait.error, "rb_not_in_collection");
  withDb((db) => db.prepare("UPDATE djmdContent SET rb_local_deleted = 0 WHERE FolderPath = ?").run(a));
  assert.strictEqual((await pending()).unsaved >= 1, true);
});

test("switch off: the waiting list is emptied, saving is refused, drafts stay; on again nothing waits", async () => {
  const a = track(), b = track();
  opened();
  await save(a, [hot(0, 1000)]);
  await ok("/api/rekordbox", { op: "set", on: false });
  assert.strictEqual(flags(a), null);
  closed();
  await draft(b, [hot(0, 1000)]);
  await refused("/api/track/rb-write", { path: b, cues: [hot(0, 1000)], seen: [], wait: true }, "rb_off");
  opened();
  await refused("/api/track/rb-write", { path: b, cues: [hot(0, 1000)], seen: [], wait: true }, "rb_off");
  assert.strictEqual(flags(b), null);
  await refused("/api/track/pending", { op: "save" }, "rb_off");
  assert.deepStrictEqual([(await view(a)).state, (await view(b)).state], ["unsaved", "unsaved"]);
  closed();
  await ok("/api/rekordbox", { op: "set", on: true });
  await core.rbWaitRun();
  assert.deepStrictEqual([rows(a), rows(b), flags(a), flags(b)], [[], [], null, null]);
});

const switchRb = (on) => rb.op({ op: "set", on });   // applied before the call returns, so it lands on the calls in flight
test("switch off while a save is in flight: nothing waits or is written, also after it is on again", async () => {
  await switchRb(true);
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track(true, false);
  await draft(a, [hot(0, 1000)]);
  await draft(b, [hot(0, 2000)]);
  opened();
  for (const again of [false, true]) {
    const flight = [core.rbSaveAll(), core.rbWriteCues({ path: a, cues: [hot(0, 1000)], seen: [], wait: true })];
    const off = [switchRb(false), ...(again ? [switchRb(true)] : [])];
    const [all, one] = await Promise.allSettled(flight);
    await Promise.all(off);
    assert.deepStrictEqual([flags(a), flags(b)], [null, null], again ? "off and on again" : "off");
    assert.strictEqual(one.reason?.code, "rb_off");
    assert.ok(all.status === "rejected" ? all.reason.code === "rb_off" : all.value.waiting === 0, JSON.stringify(all.value));
    await switchRb(true);
  }
  closed();
  await core.rbWaitRun();
  assert.deepStrictEqual([rows(a), rows(b)], [[], []]);
});
test("switch off while the phrases are on their way: they do not wait", async () => {
  await switchRb(true);
  const a = track(true, true);
  const t = await view(a), edits = [{ beat: 1, from: 1 }, { beat: 37, from: 2 }];
  await ok("/api/track/phrase-draft", { path: a, edits, sha: t.rb.phrases.sha });
  opened();
  const flight = core.rbWritePhrases({ path: a, phrases: edits, sha: t.rb.phrases.sha, wait: true });
  const off = [switchRb(false), switchRb(true)];
  await assert.rejects(flight, (e) => e.code === "rb_off");
  await Promise.all(off);
  assert.strictEqual(flags(a), null);
});
test("a save still in the queue when the switch goes off is not run after it is on again", async () => {
  await switchRb(true);
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track();
  await draft(b, [hot(0, 2000)]);
  const release = await hold();
  const one = post("/api/track/rb-write", { path: a, cues: [hot(0, 1000)], seen: [], wait: true });
  const all = post("/api/track/pending", { op: "save" });
  await sleep(300);
  await ok("/api/rekordbox", { op: "set", on: false });
  await ok("/api/rekordbox", { op: "set", on: true });
  await release();
  assert.deepStrictEqual([(await one).body.code, (await all).body.code], ["rb_off", "rb_off"]);
  assert.deepStrictEqual([rows(a), rows(b), flags(a), flags(b)], [[], [], null, null]);
});

test("Save all: waits while open; closed, it writes everything it may and leaves what asks", async () => {
  // what earlier cases left unsaved is put aside first
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track(), c = track();
  await draft(a, [hot(0, 1000)]);
  await draft(b, [hot(0, 2000)]);
  await draft(c, [hot(0, 3000)]);
  addCueInRekordbox(c, 100);
  let p = await pending();
  assert.deepStrictEqual([p.unsaved, p.ask], [2, 1]);
  opened();
  let r = await saveAll();
  assert.deepStrictEqual([r.saved, r.waiting, r.ask, r.failed, r.undo], [0, 2, 1, [], []]);
  p = await pending();
  assert.deepStrictEqual([p.wait, p.unsaved, p.ask], [2, 0, 1]);
  closed();
  r = await saveAll();
  assert.deepStrictEqual([r.saved, r.waiting, r.ask, r.failed, r.undo.length], [2, 0, 1, [], 2]);
  assert.deepStrictEqual([inDb(a), inDb(b), inDb(c)], [[[1, 1000]], [[1, 2000]], [[0, 100]]]);
  p = await pending();
  assert.deepStrictEqual(Object.keys(p.files), [c]);
});

const undo = async (refs) => (await ok("/api/undo", { refs })).undo_report;

test("Undo of a cue write keeps a newer draft, says so, and the draft is left to decide", async () => {
  const a = track();
  const r = await save(a, [hot(0, 1000)]);
  await draft(a, [hot(0, 1000), mem(2000)]);
  const got = await undo(r.undo);
  assert.deepStrictEqual([got.done, got.errors, got.kept], [1, [], [path.basename(a)]]);
  const v = await view(a);
  assert.deepStrictEqual([times(a), v.cues.length, v.state], ["", 2, "ask"]);
});

test("Undo of an export's cues brings back the draft the file had, also for a record made by an earlier version", async () => {
  for (const old of [false, true]) {
    const a = track(), b = track();
    await draft(a, [hot(0, 100)]);
    const r = await core.setMemoryCues({ a, b, out_ms: 900, in_ms: 500 });
    const ref = r.undo.find((x) => x.key === "f:" + a);
    if (old) delete core.STATE.history[ref.key].find((e) => e.at === ref.at).undo.draft_after;
    assert.strictEqual((await undo([ref])).done, 1, old ? "old record" : "new record");
    assert.deepStrictEqual((await view(a)).cues.map((c) => c.kind), ["hot"]);
  }
});

test("Undo of a record from an earlier version keeps a draft that is not exactly what that write left", async () => {
  const [A, B, C] = [mem(100), mem(300), mem(500)];
  for (const [then, kept] of [[[A, B], true], [[A, B, C], true], [[], false], [[A], false]]) {
    const a = track(), b = track();
    await save(a, [A, B, C]);
    await draft(a, [A]);
    const r = await core.setMemoryCues({ a, b, out_ms: 900, in_ms: 100 });
    const ref = r.undo.find((x) => x.key === "f:" + a);
    delete core.STATE.history[ref.key].find((e) => e.at === ref.at).undo.draft_after;   // as 4.1.0 wrote it
    // `then`: what the draft became since, on top of what the write left (A and its own cue); none: left as it is
    const M = (await view(a)).cues.find((c) => c.ms === 900);
    if (then.length) await ok("/api/track/cues", { path: a, cues: then.length === 1 ? then : [...then, M], base: (await view(a)).rb.cues });
    const before = (await view(a)).cues.map((c) => c.ms);
    const got = await undo([ref]);
    assert.deepStrictEqual([got.done, got.kept || [], (await view(a)).cues.map((c) => c.ms), times(a)],
      [1, kept ? [path.basename(a)] : [], kept ? before : [100], "100,300,500"], JSON.stringify(before));
  }
});

test("Undo of an old record reads rekordbox as it is now, not the copy of the periodic sync", async () => {
  const a = track(), b = track();
  await ok("/api/rekordbox", { op: "sync_set", min: 30 });
  try {
    for (const [f, record] of [[a, "with rows"], [b, "without rows"]]) {
      const r = await save(f, [hot(0, 1000)]);
      const u = core.STATE.history[r.undo[0].key].find((e) => e.at === r.undo[0].at).undo;
      // as an earlier version wrote it: nothing about the cues right after the write but `after` itself
      delete u.rows.after;
      delete u.rows.written;
      if (record === "without rows") delete u.rows;
      const cid = contentId(f);
      withDb((db) => db.prepare("UPDATE djmdCue SET InMsec = 1500 WHERE ContentID = ?").run(cid));   // moved in rekordbox
      const got = await undo(r.undo);
      assert.deepStrictEqual([got.done, got.error_items[0]?.code, times(f)], [0, "undo_cues_changed", "1500"], record);
    }
  } finally { await ok("/api/rekordbox", { op: "sync_set", min: 0 }); }
});

test("a draft, phrase edits and a grid are on disk at once while a long job holds the queue", async () => {
  const a = track(true, true), sha = (await view(a)).rb.phrases.sha;
  const release = await hold();
  const sent = Promise.all([
    post("/api/track/cues", { path: a, cues: [hot(0, 1000)], base: [] }),
    post("/api/track/phrase-draft", { path: a, sha, edits: [{ beat: 1, from: 1 }, { beat: 37, from: 2 }] }),
    post("/api/track/grid", { path: a, grid: { bpm: 120, ms: 0 } }),
    post("/api/track/phrase-bar", { path: a, bar: 2 }),
  ]).then(() => "there");
  const got = await Promise.race([sent, sleep(1500).then(() => "waiting")]);
  await release();
  await sent;
  assert.strictEqual(got, "there");
  assert.deepStrictEqual([core.STATE.cues[a].length, core.STATE.phr_draft[a].edits.length, core.STATE.grids[a].bpm], [1, 2, 120]);
});

test("an edit made while a save waits behind a long job is flushed at a quit, and the save keeps it", async () => {
  const a = track(), page = await cuePage();
  await page.open(a);
  page.run(`KC.cues.push({ kind: "hot", slot: 0, ms: 1000, out: null }); kcKeep(100000)`);
  await page.run("kcFlush(KC.path)");
  const release = await hold();
  const write = page.run(`kcWrite(kcF(), { path: KC.path, cues: KC.cues.map(c => ({ ...c })), seen: kcF().seen, wait: true })`);
  await sleep(100);   // the save is in the queue, and the switch of the next edit's base is on the page
  page.run(`KC.cues.push({ kind: "hot", slot: 1, ms: 2000, out: null }); kcKeep(100000)`);
  await Promise.race([page.run("flushEdits()"), sleep(1500)]);
  const atQuit = core.STATE.cues[a].length;
  await release();
  await write;
  assert.deepStrictEqual([atQuit, times(a), core.STATE.cues[a].length, (await view(a)).state], [2, "1000", 2, "unsaved"]);
});

test("a draft that comes while a write is on its way is not replaced by what was written", async () => {
  const a = track(true, true);
  await draft(a, [hot(0, 1000)]);
  const t = await view(a);
  await duringLook(() => core.rbWriteCues({ path: a, cues: [hot(0, 1000)], seen: t.rb.cues }),
    () => core.setTrackCues({ path: a, cues: [hot(0, 1000), mem(2000)], base: [hot(0, 1000)] }));
  assert.deepStrictEqual([times(a), core.STATE.cues[a].length, (await view(a)).state], ["1000", 2, "unsaved"]);
  const sha = (await view(a)).rb.phrases.sha;
  await duringLook(() => core.rbWritePhrases({ path: a, sha, phrases: [{ beat: 1, from: 1 }, { beat: 37, from: 2 }] }),
    () => core.setPhraseDraft({ path: a, sha, edits: [{ beat: 1, from: 1 }, { beat: 41, from: 2 }] }));
  assert.deepStrictEqual(core.STATE.phr_draft?.[a]?.edits.map((e) => e.beat), [1, 41]);
});

test("a draft that comes while an Undo of a cue write is on its way stays", async () => {
  const a = track();
  const r = await save(a, [hot(0, 1000)]);
  const rep = (await duringLook(() => core.historyUndo({ refs: r.undo }),
    () => core.setTrackCues({ path: a, cues: [hot(0, 1000), mem(2000)], base: [hot(0, 1000)] }))).undo_report;
  assert.deepStrictEqual([rep.done, core.STATE.cues[a]?.length, times(a)], [1, 2, ""]);
});

test("Save all decides from the drafts as they are once it has looked for rekordbox", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track();
  await draft(a, [hot(0, 1000)]);
  const all = core.rbSaveAll();
  core.setTrackCues({ path: a, cues: null });
  core.setTrackCues({ path: a, cues: [hot(0, 1000)], base: [mem(500)] });   // another one, made on a list rekordbox no longer has
  const got = await all;
  assert.deepStrictEqual([got.saved, got.ask, inDb(a)], [0, 1, []]);
});

// ---------------- the list on the page ----------------

/** Track analysis' list as the app loads it (web/pages/keys.js with its editors), against this run's server */
async function listPage() {
  const toasts = [], els = {};
  const ctx = vm.createContext({
    console, clearTimeout, setTimeout: (f, ms) => { const h = setTimeout(f, ms); h.unref(); return h; },
    window: { addEventListener() {} }, navigator: { language: "en" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { documentElement: { lang: "en" }, activeElement: null, addEventListener() {}, getElementById: (id) => els[id] || (els[id] = { innerHTML: "" }), querySelector: () => null, querySelectorAll: () => [] },
    PAGE: "keys", PAGES: {}, DATA: { settings: {}, rb: { on: true } }, PREFS: {}, Q: "",
    esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])), icon: () => "",
    api: (url, body) => ok(url, body),
    toast: (msg, isErr, ms, action) => toasts.push({ msg, isErr, action }),
    undoRefs: (refs) => ok("/api/undo", { refs }),
  });
  ctx.setPref = (k, v) => { ctx.PREFS[k] = v; };
  for (const f of ["i18n.js", "lang/en/common.js", "lang/en/err.js", "lang/en/keys.js", "listkit.js", "pages/cues.js", "pages/phrases.js", "pages/keys.js"])
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "web", f), "utf8"), ctx, { filename: f });
  const run = (code) => vm.runInContext(code, ctx);
  Object.assign(ctx, { render() {}, kpDraw() {}, kpDeck() {}, loadKeys: () => run("api('/api/keys', {}).then(v => { KEYS = v; })") });
  await run("loadKeys()");
  await run("kcPending()");
  return {
    toasts, run,
    strip: () => run("kStripHtml()").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    tags: () => Object.fromEntries(JSON.parse(run("JSON.stringify(KEYS.files.filter(f => kDraftTag(f)).map(f => [f.path, kDraftTag(f)]))"))),
    unsaved: () => JSON.parse(run("K_SHOW.set(['unsaved']); JSON.stringify(kEntries('').map(e => e.f.path).sort())")),
  };
}

test("the list: 3 edited tracks are counted and shown by the filter, Save all clears the strip and the tags; a conflict is left to decide", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const three = [track(), track(), track()];
  for (const [i, f] of three.entries()) await draft(f, [hot(0, 1000 * (i + 1))]);
  let page = await listPage();
  assert.strictEqual(page.strip(), "Unsaved cues: 3 tracks Save all");
  assert.deepStrictEqual(page.unsaved(), [...three].sort());
  assert.deepStrictEqual(page.tags(), Object.fromEntries(three.map((f) => [f, "cues"])));
  await restart();
  page = await listPage();
  assert.strictEqual(page.strip(), "Unsaved cues: 3 tracks Save all", "the same after a restart");
  await page.run("kSaveAll()");
  assert.deepStrictEqual([page.strip(), page.tags()], ["", {}]);
  assert.strictEqual(page.toasts.at(-1).msg, "Saved in rekordbox: 3 tracks.");
  assert.strictEqual(page.toasts.at(-1).action.label, "Undo", "one Undo for all of them");

  // one of them changed in rekordbox too: the others are written, that one asks
  const [x, y, z] = [track(), track(), track()];
  for (const f of [x, y, z]) await draft(f, [hot(1, 2000)]);
  addCueInRekordbox(z, 100);
  page = await listPage();
  assert.strictEqual(page.tags()[z], "ask");
  await page.run("kSaveAll()");
  assert.strictEqual(page.toasts.at(-1).msg, "Saved in rekordbox: 2 tracks. To decide: 1.");
  assert.strictEqual(page.strip(), "To decide: 1 track Show");
  assert.deepStrictEqual(page.tags(), { [z]: "ask" });

  // rekordbox open: Save all leaves them waiting, Cancel save takes them off the list again
  core.STATE.cues = {}; core.STATE.cue_base = {};
  const w = track();
  await draft(w, [hot(0, 500)]);
  opened();
  page = await listPage();
  await page.run("kSaveAll()");
  assert.strictEqual(page.toasts.at(-1).msg, "DJ HQ will save them after rekordbox closes.");
  assert.strictEqual(page.strip(), "Waiting for rekordbox to close: 1 track Cancel save");
  assert.deepStrictEqual(page.tags(), { [w]: "wait" });
  await page.run("kCancelAll()");
  assert.strictEqual(page.strip(), "Unsaved cues: 1 track Save all");
  // switch off: kept, and the way back on
  page.run("DATA.rb.on = false; 0");
  assert.strictEqual(page.strip(), "Unsaved cues: 1 track Turn on");
});

/** an element a page hooks its pointer handlers on: `fire` calls them as the browser would */
function pointerEl(id) {
  const on = {};
  return {
    id, style: {},
    addEventListener(name, fn) { (on[name] ||= new Set()).add(fn); },
    removeEventListener(name, fn) { on[name]?.delete(fn); },
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 100 }),
    fire(name, x = 0) {
      for (const fn of [...(on[name] || [])]) fn({ button: 0, pointerId: 1, clientX: x, clientY: 50, preventDefault() {}, stopImmediatePropagation() {} });
    },
  };
}

test("a drag of a phrase's start or of the grid ends when the track is left, and changes nothing in the next one", async () => {
  const a = track(true, true), b = track(true, true), page = await cuePage();
  page.run("kpTabNow = () => 'cue'; kcPart = () => 'phr'; kpAudio = () => ({ duration: 100 }); kpAt = () => 16");
  const wave = pointerEl("kp-detail");
  page.run("kphHook")(wave);
  await page.open(a);
  wave.fire("pointerdown", 600);   // the second phrase starts under the play head, in the middle
  await page.open(b);
  wave.fire("pointermove", 900);
  wave.fire("pointerup", 900);
  await sleep(600);
  assert.deepStrictEqual([page.run("KPH.edit"), (await view(a)).phr_draft, (await view(b)).phr_draft], [null, null, null]);
  const grid = pointerEl("kp-detail");
  page.run("kcGridDrag")(grid);
  await page.open(a);
  page.run("KC.drag = true");
  grid.fire("pointerdown", 600);
  await page.open(b);
  grid.fire("pointermove", 900);
  grid.fire("pointerup", 900);
  await sleep(200);
  assert.deepStrictEqual([(await view(a)).grid, (await view(b)).grid], [null, null]);
});

test("a drag on a waveform does not move the play head of the track opened meanwhile", async () => {
  const page = await listPage();
  page.run("var PLAYER = { audio: { duration: 100, currentTime: 10 }, get path() { return KSEL; } }; var sought = []; kpSeek = (s) => sought.push(s)");
  const over = pointerEl("kp-over"), detail = pointerEl("kp-detail");
  page.run("kpWaveEvents")(over, detail);
  for (const wave of [over, detail]) {
    page.run("KSEL = 'first'");
    wave.fire("pointerdown", 600);
    page.run("KSEL = 'second'");
    wave.fire("pointermove", 900);
    wave.fire("pointerup", 900);
    assert.strictEqual(page.run("KP.scrub"), null);
  }
  assert.strictEqual(page.run("sought.length"), 0);
});

// ---------------- phrases ----------------

test("a phrase draft survives a restart, waits for rekordbox, and asks when rekordbox changed the analysis", async () => {
  const a = track(true, true);
  const t = await view(a);
  const edits = [{ beat: 1, from: 1 }, { beat: 37, from: 2 }];
  await ok("/api/track/phrase-draft", { path: a, edits, sha: t.rb.phrases.sha });
  await restart();
  let v = await view(a);
  assert.deepStrictEqual([v.phr_state, v.phr_draft.edits], ["unsaved", edits]);
  assert.strictEqual((await ok("/api/keys")).files.find((f) => f.path === a).ps, "unsaved");
  opened();
  assert.deepStrictEqual(await ok("/api/track/phrases", { path: a, phrases: edits, sha: t.rb.phrases.sha, wait: true }), { waiting: true });
  assert.strictEqual(flags(a).phr, true);
  await refused("/api/track/phrases", { path: a, phrases: edits, sha: t.rb.phrases.sha }, "rb_running");
  closed();
  await core.rbWaitRun();
  v = await view(a);
  assert.deepStrictEqual([v.phr_state, v.phr_draft, flags(a)], ["none", null, null]);
  assert.strictEqual(v.rb.phrases.list[1].beat, 37);
  // rekordbox analyses again: the draft asks, and nothing of it is written
  const sha = v.rb.phrases.sha;
  await ok("/api/track/phrase-draft", { path: a, edits: [{ beat: 1, from: 1 }, { beat: 41, from: 2 }], sha });
  opened();
  await ok("/api/track/phrases", { path: a, phrases: [{ beat: 1, from: 1 }, { beat: 41, from: 2 }], sha, wait: true });
  const fresh = anlz(phraseSection([[1, 1], [49, 3]]));
  fs.writeFileSync(extFile, fresh);
  closed();
  await core.rbWaitRun();
  assert.deepStrictEqual(fs.readFileSync(extFile), fresh);
  assert.strictEqual(flags(a), null);
  assert.strictEqual((await view(a)).phr_state, "ask");
  assert.strictEqual((await pending()).files[a].phr, "ask");
  await ok("/api/track/phrase-draft", { path: a, edits: null });
  assert.strictEqual((await view(a)).phr_state, "none");
});

// ---------------- the drafts follow the files ----------------

const MAPS = ["cues", "cue_base", "cue_prev", "phr_draft", "rb_wait"];
function fill(f) {
  core.STATE.cues ||= {}; core.STATE.cue_base ||= {}; core.STATE.cue_prev ||= {}; core.STATE.phr_draft ||= {}; core.STATE.rb_wait ||= {};
  core.STATE.cues[f] = [hot(0, 100)]; core.STATE.cue_base[f] = [];
  core.STATE.cue_prev[f] = { cues: [mem(5)], base: null }; core.STATE.phr_draft[f] = { edits: [{ beat: 1, from: 1 }], sha: "x" };
  core.STATE.rb_wait[f] = { at: 1, cues: { seen: [], list: [hot(0, 100)] } };
  core.saveState();
}
const has = (st, f) => MAPS.filter((m) => st[m]?.[f]);

test("a renamed and a converted file keep draft, base, what was replaced and the waiting entry", async () => {
  opened();   // nothing is written while the files move
  const a = track(), b = track();
  fill(a); fill(b);
  const r = await ok("/api/rename", { pattern: "at", keys: [a] });
  const renamed = path.join(MUSIC, "Artist - Title " + path.basename(a, ".wav") + ".wav");
  assert.ok(fs.existsSync(renamed), JSON.stringify(r).slice(0, 300));
  assert.deepStrictEqual([has(core.STATE, a), has(core.STATE, renamed)], [[], MAPS]);
  core.STATE.settings.aiff_auto = true;   // the rule that makes a WAV an AIFF
  try { await ok("/api/aiff", { files: [b] }); } finally { delete core.STATE.settings.aiff_auto; }
  const aiff = b.replace(/\.wav$/, ".aif");
  assert.ok(fs.existsSync(aiff) && !fs.existsSync(b), "converted");
  assert.deepStrictEqual([has(core.STATE, b), has(core.STATE, aiff)], [[], MAPS]);
  await sleep(2500);   // the rekordbox renames queued by these find it open
  closed();
});

test("a renamed and a converted file that wait keep waiting until rekordbox knows the new path, then are written", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track();
  opened();
  for (const f of [a, b]) await save(f, [hot(0, 1000)]);
  await ok("/api/rename", { pattern: "at", keys: [a] });
  const renamed = path.join(MUSIC, "Artist - Title " + path.basename(a, ".wav") + ".wav");
  core.STATE.settings.aiff_auto = true;
  try { await ok("/api/aiff", { files: [b] }); } finally { delete core.STATE.settings.aiff_auto; }
  const aiff = b.replace(/\.wav$/, ".aif");
  await sleep(2500);   // the rename sweep finds rekordbox open: the renames are held for the user
  assert.strictEqual(core.STATE.settings.rekordbox.held, true);
  closed();
  await core.rbWaitRun();
  const all = await saveAll();
  assert.deepStrictEqual([all.saved, all.waiting, all.failed], [0, 2, []]);
  assert.deepStrictEqual([flags(renamed), flags(aiff)].map((w) => [!!w?.cues, w?.error]), [[true, undefined], [true, undefined]]);
  const page = await cuePage();
  await page.open(renamed);
  assert.deepStrictEqual([page.run("kcSaveState().say"), page.run("kcSaveState().acts.includes('rbadd')")], ["keys.save.waiting", false]);
  await ok("/api/rekordbox", { op: "flush" });
  await core.rbWaitRun();
  assert.deepStrictEqual([inDb(renamed), inDb(aiff), flags(renamed), flags(aiff)], [[[1, 1000]], [[1, 1000]], null, null]);
});

test("a waiting save goes only to the track it was confirmed for, not to another row under the file's new name", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(), b = track();
  const named = (f) => path.join(MUSIC, "Artist - Title " + path.basename(f, ".wav") + ".wav");
  addToRekordbox([named(a), named(b)]);   // rows of other tracks under those names, their files gone
  opened();
  await save(a, [hot(0, 1000)]);           // confirmed before the rename
  await draft(b, [hot(0, 2000)]);
  await ok("/api/rename", { pattern: "at", keys: [a, b] });
  await sleep(2500);                       // the renames are held: rekordbox is open
  await saveAll();                         // `b` is confirmed while its rename waits
  assert.deepStrictEqual([a, b].map((f) => !!flags(named(f))?.cues), [true, true]);
  closed();
  await ok("/api/rekordbox", { op: "flush" });   // the names are taken: both renames are left out
  await core.rbWaitRun();
  for (const f of [named(a), named(b)]) {
    assert.deepStrictEqual([inDb(f), flags(f)?.cues, flags(f)?.error], [[], undefined, "rb_other_track"]);
    assert.strictEqual((await view(f)).state, "ask", "nothing writes it by itself");
  }
  assert.strictEqual((await saveAll()).saved, 0);
  // the write itself asks too, on the row it is about to change
  await assert.rejects(require("../dist/rekordbox").writeCues(named(a), [mem(100)], [], [], "1"), (e) => e.code === "rb_other_track");
  assert.deepStrictEqual([inDb(named(a)), inDb(named(b))], [[], []]);
});

test("a moved folder (import) and a moved file (sync) take the four maps with them", async () => {
  const a = track(false);
  fill(a);
  const st = structuredClone(core.STATE), to = path.join(TMP, "elsewhere");
  core.remapPaths(st, [{ from: MUSIC, to }]);
  assert.deepStrictEqual(has(st, path.join(to, path.basename(a))), MAPS);
  const moved = path.join(MUSIC, "moved.wav");
  syncfiles.remapRecords(st, [{ from: path.join(to, path.basename(a)), to: moved }]);
  assert.deepStrictEqual(has(st, moved), MAPS);
  // an exported configuration never holds them, and importing it here keeps them
  const text = await (await fetch(base + "/api/config/export")).text();
  for (const k of ["cue_base", "cue_prev", "phr_draft", "rb_wait"]) assert.ok(!text.includes('"' + k + '"'), k + " is not exported");
  const plan = await ok("/api/config/import/plan", { text });
  await ok("/api/config/import/apply", { plan: plan.plan, roots: [MUSIC] });
  assert.deepStrictEqual(has(core.STATE, a), MAPS);
});

// ---------------- a large library ----------------

test("2000 drafts in a library of 20,000: /api/keys takes under 1 s longer", async () => {
  const big = path.join(MUSIC, "big"), files = [];
  fs.mkdirSync(big);
  for (let i = 0; i < 20000; i++) { const f = path.join(big, "b" + i + ".wav"); fs.writeFileSync(f, ""); files.push(f); }
  // the scan's cache, filled in here so that nothing is probed
  for (const f of files) core.STATE.dur_cache[f] = [0, Math.floor(fs.statSync(f).mtimeMs / 1000), 200, ["pcm_s16le", 44100, 16], ["", "", ""], [null, null, null, null, false, 3, false]];
  addToRekordbox(files);
  withDb((db) => db.transaction(() => {
    const ids = db.prepare("SELECT ID FROM djmdContent WHERE FolderPath LIKE ?").all(big + "%");
    const ins = db.prepare(`INSERT INTO djmdCue (ID, ContentID, InMsec, OutMsec, Kind, Color, ColorTableIndex, ActiveLoop, Comment, rb_local_deleted) VALUES (?, ?, ?, -1, 0, -1, 0, 0, '', 0)`);
    for (const { ID } of ids) for (let k = 0; k < 5; k++) ins.run(ID + "-" + k, ID, 1000 * k);
  })());
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const timed = async () => { await ok("/api/keys"); const at = Date.now(); const v = await ok("/api/keys"); return [Date.now() - at, v]; };
  const [without] = await timed();
  for (const f of files.slice(0, 2000)) core.STATE.cues[f] = [hot(0, 500)];
  const at = Date.now();
  const first = await ok("/api/keys");
  const once = Date.now() - at;
  const [with_, v] = await timed();
  console.log(`     /api/keys: ${without} ms without drafts, ${with_} ms with 2000 (the first time ${once} ms)`);
  assert.strictEqual(v.files.filter((f) => f.cs === "ask").length, 2000);
  assert.ok(first.files.length >= 20000);
  assert.ok(with_ - without < 1000 && once - without < 1000, "too slow");
});

// ---------------- the window goes, an old configuration comes ----------------

test("a reload posts the edits DJ HQ has not confirmed; a close or quit waits for them", async () => {
  const a = track(true, true), page = await cuePage();
  await page.open(a);
  page.run(`KC.cues.push({ kind: "hot", slot: 0, ms: 1000 }); kcKeep(100000);
    const L = kphList(); L[1].beat += 4; kphSet(kphEdits(L)); clearTimeout(kcF().pTimer); kcF().pTimer = setTimeout(() => kphSend(KC.path), 100000)`);
  page.fire("pagehide");
  await until("both drafts arrived", async () => { const v = await view(a); return v.state === "unsaved" && v.phr_state === "unsaved"; }, 3000);
  page.run(`KC.cues.push({ kind: "hot", slot: 1, ms: 2000 }); kcKeep(100000)`);
  await page.run("flushEdits()");
  assert.strictEqual((await view(a)).cues.length, 2);
});

test("importing a version 1 configuration keeps Track analysis' drafts", async () => {
  core.STATE.cues = {}; core.STATE.cue_base = {}; core.STATE.phr_draft = {}; core.STATE.rb_wait = {};
  const a = track(true, true);
  opened();
  await save(a, [hot(0, 1000)]);
  core.STATE.phr_draft[a] = { edits: [{ beat: 1, from: 1 }], sha: "x" };
  await ok("/api/track/grid", { path: a, grid: { bpm: 120, ms: 0 } });
  closed();
  const url = "https://soundcloud.com/u/sets/p";
  const text = JSON.stringify({ format: "djhq-config", format_version: 1,
    libraries: [{ url, playlist: { title: "P", url, tracks: [] }, folders: [{ path: MUSIC, key_prefix: "" }] }] });
  const plan = await ok("/api/config/import/plan", { text });
  await ok("/api/config/import/apply", { plan: plan.plan, folders: [[MUSIC]], confirm_replace: true });
  assert.deepStrictEqual([core.STATE.cues?.[a]?.length, !!core.STATE.cue_base?.[a], !!core.STATE.phr_draft?.[a], core.STATE.grids?.[a]?.bpm], [1, true, true, 120]);
  assert.strictEqual(flags(a), null);   // such an import leaves the rekordbox connection off: nothing waits
  await switchRb(true);
});

(async () => {
  let passed = 0, failed = 0;
  const run = async (name, fn) => {
    closed();
    try { await fn(); passed++; console.log("ok   " + name); return true; }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e) + (e && e.cause ? "\n     cause: " + (e.cause.code || e.cause.message) : "")); return false; }
  };
  const world = await run("the world", async () => {
    fs.mkdirSync(MUSIC, { recursive: true });
    await start();
    await ok("/api/collection", { op: "add_root", dir: MUSIC });
    makeRekordbox();
    await ok("/api/rekordbox", { op: "set", on: true });
  });
  if (world) for (const [name, fn] of tests) await run(name, fn);
  try { await stop(); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch { console.log("(temp folder left: " + TMP + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
