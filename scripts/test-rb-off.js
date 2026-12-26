/* Offline check that with the rekordbox connection off nothing in DJ HQ changes rekordbox's files.
 *
 *   npm run test:rb-off
 *
 * One row for each way into rekordbox's files (src/rekordbox.ts): the real route of a headless server, or
 * the real function. rekordbox counts as closed, so only the switch stands between a row and a write. After
 * each row master.db, masterPlaylists6.xml and the .EXT analysis file hold the same bytes, the database's
 * folder holds the same files and no backup was made. Then the switch goes on and the same Undos work.
 * Last, the pages' own functions, with a stub for the rest: what was refused says so and offers Turn on.
 *
 * With the switch on, the same writers also stop for a rekordbox that was started after their first look at the process
 * list, or that is writing its database.
 *
 * Everything runs in temp folders: a made-up encrypted master.db at DJHQ_RB_DB, its made-up analysis files,
 * and the test's own sine waves. No real data folder, music folder or rekordbox database is read or written. */
const assert = require("assert");
const childProcess = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-rb-off-"));
const DATA = path.join(TMP, "data"), MUSIC = path.join(TMP, "music"), RB = path.join(TMP, "rekordbox");
const dbFile = path.join(RB, "master.db"), xmlFile = path.join(RB, "masterPlaylists6.xml");
process.env.DJHQ_DATA_DIR = DATA;
process.env.DJHQ_RB_DB = dbFile;
process.env.DJHQ_TEST_RB_RUNNING = "no";

const core = require("../dist/core");
const rb = require("../dist/rekordbox");
const watch = require("../dist/watch");
const { startServer } = require("../dist/server");
const ffmpeg = require("ffmpeg-static");

let Driver = null;
try { Driver = require("better-sqlite3-multiple-ciphers"); new Driver(":memory:").close(); }
catch (e) { console.log("skip: the database driver does not load here (" + e.message.split("\n")[0] + ")"); process.exit(0); }

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const hashOf = (algorithm, p) => crypto.createHash(algorithm).update(fs.readFileSync(p)).digest("hex");
const closed = () => { process.env.DJHQ_TEST_RB_RUNNING = "no"; };
const opened = () => { process.env.DJHQ_TEST_RB_RUNNING = "yes"; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (n) => path.join(MUSIC, n);
/** flips the switch as a click in Settings does, without the sweep that op "set" schedules */
const setOn = (on) => { core.STATE.settings.rekordbox.on = on; };

function tone(p) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  childProcess.execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=1", "-ar", "44100", "-c:a", "pcm_s16le", p]);
}

// ---------------- the made-up rekordbox ----------------

const COLS = ["ID", "UUID", "ContentLink", "DateCreated", "DeviceID", "FileNameL", "FileSize", "FileType", "FolderPath",
  "HotCueAutoLoad", "MasterDBID", "MasterSongID", "StockDate", "rb_file_id", "rb_local_usn", "created_at", "updated_at",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced", "SampleRate", "BitDepth", "BPM", "KeyID", "Title",
  "AnalysisDataPath", "Commnt"];
const CUE_COLS = ["ID", "ContentID", "InMsec", "InFrame", "InMpegFrame", "InMpegAbs", "OutMsec", "OutFrame", "OutMpegFrame", "OutMpegAbs", "Kind",
  "Color", "ColorTableIndex", "ActiveLoop", "Comment", "BeatLoopSize", "CueMicrosec", "InPointSeekInfo", "OutPointSeekInfo", "ContentUUID", "UUID",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced", "usn", "rb_local_usn", "created_at", "updated_at"];
const TECH = "rb_data_status, rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn, created_at, updated_at";
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PLAYLISTS>
    <NODE Id="65" ParentId="0" Attribute="0" Timestamp="1700000000001" Lib_Type="0" CheckType="0"/>
  </PLAYLISTS>
</DJ_PLAYLISTS>
`;
const ANLZ = "PIONEER/USBANLZ/abc/ANLZ0000.DAT";
const extFile = path.join(RB, "share", ANLZ.replace(/DAT$/, "EXT"));

/** an analysis file: the PMAI header and one section */
function anlz(section) {
  const head = Buffer.alloc(28);
  head.write("PMAI", 0, "latin1"); head.writeUInt32BE(28, 4); head.writeUInt32BE(28 + section.length, 8);
  return Buffer.concat([head, section]);
}
/** the beat grid (PQTZ): 120 beats a minute, 200 beats */
function gridSection() {
  const n = 200, s = Buffer.alloc(24 + n * 8);
  s.write("PQTZ", 0, "latin1"); s.writeUInt32BE(24, 4); s.writeUInt32BE(s.length, 8); s.writeUInt32BE(n, 20);
  for (let i = 0; i < n; i++) { s.writeUInt16BE(i % 4 + 1, 24 + i * 8); s.writeUInt16BE(12000, 26 + i * 8); s.writeUInt32BE(i * 500, 28 + i * 8); }
  return s;
}
/** the phrases (PSSI): two of them, from beat 1 and beat 33, the track ending at beat 65 */
function phraseSection() {
  const starts = [[1, 1], [33, 2]], s = Buffer.alloc(32 + 24 * starts.length);
  s.write("PSSI", 0, "latin1"); s.writeUInt32BE(32, 4); s.writeUInt32BE(s.length, 8); s.writeUInt32BE(24, 12);
  s.writeUInt16BE(starts.length, 16); s.writeUInt16BE(2, 18); s.writeUInt16BE(65, 26);
  starts.forEach(([beat, kind], i) => { const o = 32 + i * 24; s.writeUInt16BE(i + 1, o); s.writeUInt16BE(beat, o + 2); s.writeUInt16BE(kind, o + 4); });
  return s;
}

function withDb(fn) {
  const db = new Driver(dbFile);
  try { rb.applyKey(db); return fn(db); } finally { db.close(); }
}
/** master.db with a.wav (with analysis), b.wav and r.wav, one playlist holding a.wav, its XML and the analysis files */
function makeRekordbox() {
  fs.mkdirSync(path.dirname(extFile), { recursive: true });
  fs.writeFileSync(path.join(RB, "share", ANLZ), anlz(gridSection()));
  fs.writeFileSync(extFile, anlz(phraseSection()));
  fs.writeFileSync(xmlFile, XML);
  withDb((db) => {
    db.pragma("journal_mode = WAL");   // as rekordbox keeps it
    db.exec(`CREATE TABLE djmdContent (${COLS.map((c) => `"${c}"`).join(", ")});
      CREATE TABLE djmdDevice (ID, MasterDBID);
      CREATE TABLE djmdMenuItems (Name, rb_local_usn);
      CREATE TABLE agentRegistry (registry_id, int_1);
      CREATE TABLE djmdKey (ID, ScaleName);
      CREATE TABLE djmdCue (${CUE_COLS.map((c) => `"${c}"`).join(", ")});
      CREATE TABLE djmdPlaylist (ID, Seq, Name, ImagePath, Attribute, ParentID, SmartList, UUID, ${TECH});
      CREATE TABLE djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, UUID, ${TECH});
      INSERT INTO djmdDevice VALUES ('1', '2');
      INSERT INTO djmdMenuItems VALUES ('TRACK', 5);
      INSERT INTO agentRegistry VALUES ('localUpdateCount', 100);
      INSERT INTO djmdPlaylist VALUES ('101', 1, 'Warm', NULL, 0, 'root', NULL, 'pu-101', 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00');
      INSERT INTO djmdSongPlaylist VALUES ('s-1', '101', '1000', 1, 'su-1', 0, 0, 0, 0, NULL, 5, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00');`);
    ["a.wav", "b.wav", "r.wav"].forEach((n, i) => db.prepare(`INSERT INTO djmdContent (ID, UUID, FolderPath, FileNameL, FileSize, FileType, SampleRate, BitDepth,
        rb_local_usn, rb_local_deleted, Title, AnalysisDataPath) VALUES (?, ?, ?, ?, ?, 11, 44100, 16, 7, 0, ?, ?)`)
      .run(String(1000 + i), "uuid-" + i, file(n), n, fs.statSync(file(n)).size, n, i === 0 ? ANLZ : null));
  });
}
const contents = () => withDb((db) => db.prepare("SELECT FolderPath, FileSize, Commnt FROM djmdContent ORDER BY ID").all());

/** all that a row must leave as it was: the three files' bytes, the names in the database's folder and the bytes of
 *  master.db-wal and -shm there, and the names in the backups */
function state() {
  const backups = path.join(DATA, "rekordbox-backups");
  const list = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : [];
  return { db: hashOf("sha256", dbFile), xml: hashOf("sha256", xmlFile), ext: hashOf("sha256", extFile),
    folder: list(RB), side: ["-wal", "-shm"].map((x) => fs.existsSync(dbFile + x) ? hashOf("sha256", dbFile + x) : null), backups: list(backups) };
}
const queue = () => {
  const r = core.STATE.settings.rekordbox;
  return JSON.stringify([r.pending || [], r.renames || [], r.changed || []]);
};

// ---------------- the server and the world ----------------

let base = "", server = null, made = null;
async function post(url, body) {
  const res = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: res.status, body: await res.json() };
}
/** a request that must succeed */
async function ok(url, body) {
  const r = await post(url, body);
  assert.strictEqual(r.status, 200, url + " " + JSON.stringify(r.body));
  return r.body;
}
/** a request the guard must refuse */
async function refused(url, body) {
  const r = await post(url, body);
  assert.deepStrictEqual([r.status, r.body.code], [500, "rb_off"], url + " " + JSON.stringify(body) + " answered " + JSON.stringify(r.body).slice(0, 300));
}
const isOff = (e) => e.code === "rb_off";
const rbx = (body) => ok("/api/rekordbox", body);
const listVer = async (id) => (await ok("/api/rblib", { op: "list", id })).ver;
const treeVer = async () => (await ok("/api/rblib", { op: "tree" })).ver;
const lineOf = (ref) => core.STATE.history[ref.key].find((e) => e.at === ref.at);
/** runs `fn` with the lines after `ref`'s own set aside, so that its Undo is the newest of its key */
async function asNewest(ref, fn) {
  const list = core.STATE.history[ref.key], later = list.splice(list.indexOf(lineOf(ref)) + 1);
  try { return await fn(); } finally { list.push(...later); }
}

async function world() {
  for (const n of ["a.wav", "b.wav", "r.wav", "new.wav", "queued.wav"]) tone(file(n));
  server = await startServer({ dataDir: DATA, port: 0 });
  base = "http://127.0.0.1:" + server.address().port;
  await ok("/api/collection", { op: "add_root", dir: MUSIC });
  makeRekordbox();
  await rbx({ op: "set", on: true });

  // one history line of each type, made while the connection is on
  const a = file("a.wav");
  const cues = [{ kind: "memory", ms: 1000, comment: "one" }, { kind: "hot", slot: 0, ms: 2000, comment: "A" }];
  const written = await ok("/api/track/rb-write", { path: a, cues });
  assert.strictEqual(written.written, 2);
  const phrases = (await ok("/api/track", { path: a })).rb.phrases;
  const moved = await ok("/api/track/phrases", { path: a, sha: phrases.sha, phrases: [{ beat: 1, from: 1 }, { beat: 37, from: 2 }] });
  assert.strictEqual(moved.written, 2);
  const set = (await ok("/api/sets", { op: "create", name: "Set" })).id;
  await ok("/api/sets", { op: "slot_add", id: set, path: a });
  const slot = (await ok("/api/sets", { op: "list" })).sets[0].slots[0].id;
  await ok("/api/sets", { op: "put", id: set, slot, path: file("b.wav"), as: "alt" });
  const exported = await ok("/api/sets/export", { id: set, mode: "alts", mark_alts: true });
  assert.strictEqual(exported.marked, 1);
  const [create, add, mark] = exported.undo;
  // the header's Undo of the rekordbox page: its own route's edits, not the export's
  const lastUndo = async () => (await ok("/api/rblib", { op: "tree" })).last_undo;
  assert.strictEqual(await lastUndo(), null);
  const renamed = await ok("/api/rblib/edit", { op: "rename", id: "101", name: "Mine", ver: await treeVer() });
  assert.deepStrictEqual([renamed.last_undo.kind, (await lastUndo()).at], ["rb_pl_rename", renamed.undo[0].at]);
  assert.strictEqual((await ok("/api/undo", { refs: renamed.undo })).undo_report.done, 1);
  assert.strictEqual(await lastUndo(), null);

  // files that wait from before the switch went off: a new one, a renamed one and a rewritten one
  opened();
  assert.ok(rb.queueAdd(file("queued.wav")));
  fs.renameSync(file("r.wav"), file("renamed.wav"));
  rb.queueRename(file("r.wav"), file("renamed.wav"));
  fs.appendFileSync(file("b.wav"), Buffer.alloc(8));
  rb.queueChanged(file("b.wav"));
  await sleep(2200);   // the sweep those queued finds rekordbox open
  closed();
  delete core.STATE.settings.rekordbox.held;   // not held: a sweep would write them
  const status = await rbx({ op: "status" });
  assert.strictEqual(status.waiting, 3);
  assert.ok(status.backup, "a backup to restore");

  await rbx({ op: "set", on: false });
  made = { a, set, cues, status, refs: { rbcues: written.undo[0], rbphrases: moved.undo[0], create, add, rbcomment: mark } };
  assert.deepStrictEqual(Object.values(made.refs).map((r) => lineOf(r).undo.type), ["rbcues", "rbphrases", "rbpl", "rbpl", "rbcomment"]);
}

/** one row of the table: the switch off, then nothing of rekordbox's changes */
const row = (name, fn) => test(name, async () => {
  closed();
  setOn(false);
  const before = state(), waiting = queue();
  await fn();
  assert.deepStrictEqual(state(), before, "rekordbox's files or the backups changed");
  assert.strictEqual(queue(), waiting, "the waiting files changed");
});

// ---------------- the waiting files ----------------

row("waiting files: op flush", async () => {
  await refused("/api/rekordbox", { op: "flush" });
});
row("waiting files: the background sweep", async () => {
  assert.strictEqual(await rb.sweep(), null);
});
row("waiting files: op set on, off again before its sweep runs", async () => {
  await rbx({ op: "set", on: true });
  await rbx({ op: "set", on: false });
  await sleep(2500);
});
row("waiting files: op analysis", async () => {
  await rbx({ op: "analysis", value: "add" });
  await sleep(2500);
});

// ---------------- the other entry points ----------------

row("add one file: op add", async () => {
  await refused("/api/rekordbox", { op: "add", path: file("new.wav") });
});
row("restore a backup: op restore", async () => {
  await refused("/api/rekordbox", { op: "restore", backup: made.status.backup, db_path: made.status.db_path });
});
row("cues: /api/track/rb-write", async () => {
  await refused("/api/track/rb-write", { path: made.a, cues: [{ kind: "memory", ms: 4000, comment: "new" }] });
});
row("memory cues of a transition: /api/sets/cues keeps a draft and says off", async () => {
  const r = await ok("/api/sets/cues", { a: made.a, b: file("b.wav"), out_ms: 30000, in_ms: 5000, out_comment: "out", in_comment: "in" });
  assert.deepStrictEqual([r.off, r.written, r.drafts, r.undo], [true, 0, 2, []]);
  assert.ok(core.STATE.cues[made.a].some((c) => c.ms === 30000));
});
row("phrases: /api/track/phrases", async () => {
  const sha = (await ok("/api/track", { path: made.a })).rb.phrases.sha;
  await refused("/api/track/phrases", { path: made.a, sha, phrases: [{ beat: 1, from: 1 }, { beat: 41, from: 2 }] });
});
row("playlists: /api/rblib/edit, every kind of edit", async () => {
  const list = await listVer("101"), tree = await treeVer();
  const sid = (await ok("/api/rblib", { op: "list", id: "101" })).rows[0].sid;
  for (const body of [{ op: "add", id: "101", content_ids: ["1001"], ver: list }, { op: "remove", id: "101", sids: [sid], ver: list },
    { op: "reorder", id: "101", order: [sid], ver: list }, { op: "create", parent: "root", name: "New", ver: tree },
    { op: "rename", id: "101", name: "Other", ver: tree }, { op: "move", id: "101", parent: "root", at: 0, ver: tree },
    { op: "delete", id: "101", ver: tree }]) await refused("/api/rblib/edit", body);
});
row("a set to a playlist, with and without marked comments: /api/sets/export", async () => {
  await refused("/api/sets/export", { id: made.set });
  await refused("/api/sets/export", { id: made.set, mode: "alts", mark_alts: true });
});
row("comments: markComments", async () => {
  await assert.rejects(rb.markComments([made.a], "NEW"), isOff);
});

// ---------------- Undo ----------------

/** /api/undo answers the code in its report and leaves the line to be undone later */
async function undoRefused(ref) {
  const v = await ok("/api/undo", { refs: [ref] });
  assert.deepStrictEqual([v.undo_report.done, v.undo_report.error_items.map((e) => e.code)], [0, ["rb_off"]]);
  assert.ok(lineOf(ref).undo && !lineOf(ref).undone, "the line can still be undone");
}
row("undo of a cue write (rbcues)", () => asNewest(made.refs.rbcues, () => undoRefused(made.refs.rbcues)));
row("undo of a cue write made by an older version, without its rows", async () => {
  const undo = lineOf(made.refs.rbcues).undo, rows = undo.rows;
  delete undo.rows;
  try { await asNewest(made.refs.rbcues, () => undoRefused(made.refs.rbcues)); } finally { undo.rows = rows; }
});
row("undo of a phrase write (rbphrases)", () => undoRefused(made.refs.rbphrases));
row("undo of a marked comment (rbcomment)", () => undoRefused(made.refs.rbcomment));
row("undo of a playlist edit (rbpl)", () => asNewest(made.refs.add, () => undoRefused(made.refs.add)));

// ---------------- the writers themselves ----------------

row("renamePaths, addPaths and refreshRows called directly", async () => {
  assert.throws(() => rb.renamePaths([{ from: file("r.wav"), to: file("renamed.wav") }]), isOff);
  assert.throws(() => rb.addPaths([file("new.wav")]), isOff);
  assert.throws(() => rb.refreshRows([file("b.wav")]), isOff);
});

/** runs `start` with the switch on and turns it off while the list of processes is being read */
async function offWhileAsked(start) {
  const real = childProcess.execFile;
  let answer = null;
  delete process.env.DJHQ_TEST_RB_RUNNING;
  // pgrep answers 1 and tasklist prints no match when rekordbox is closed
  childProcess.execFile = (cmd, args, opts, done) => { answer = () => done(cmd === "tasklist" ? null : Object.assign(new Error("no match"), { code: 1 }), ""); };
  try {
    setOn(true);
    const run = start().then((value) => ({ value }), (error) => ({ error }));
    for (let i = 0; !answer && i < 500; i++) await sleep(2);
    assert.ok(answer, "the process list was asked for");
    setOn(false);
    answer();
    return await run;
  } finally { childProcess.execFile = real; closed(); setOn(false); }
}

row("the switch goes off while a confirmed or a background sweep asks whether rekordbox runs", async () => {
  const last = JSON.stringify((await rbx({ op: "status" })).last);
  assert.ok(isOff((await offWhileAsked(() => rb.sweep(true))).error));
  assert.deepStrictEqual(await offWhileAsked(() => rb.sweep()), { value: null });
  // the sweep stops by itself: it doesn't go on to a write that fails lower down and is kept as an error
  assert.strictEqual(JSON.stringify((await rbx({ op: "status" })).last), last);
});
row("the switch goes off while another writer asks whether rekordbox runs", async () => {
  const u = (name) => lineOf(made.refs[name]).undo;
  const writers = {
    writeCues: () => rb.writeCues(made.a, [{ kind: "memory", ms: 4000, comment: "new" }], []),
    undoCues: () => rb.undoCues(made.a, u("rbcues").rows),
    writePhrases: () => rb.writePhrases(made.a, [{ beat: 1, from: 1 }, { beat: 41, from: 2 }], hashOf("sha1", extFile)),
    undoPhrases: () => rb.undoPhrases(u("rbphrases")),
    markComments: () => rb.markComments([made.a], "NEW"),
    undoComments: () => rb.undoComments(u("rbcomment")),
    editPlaylists: async () => rb.editPlaylists({ op: "create", parent: "root", name: "New", ver: await treeVer() }),
    undoPlaylists: () => rb.undoPlaylists(u("add")),
    restoreBackup: () => rb.restoreBackup({ backup: made.status.backup, dbPath: made.status.db_path }),
    addOne: () => rb.op({ op: "add", path: file("new.wav") }),
  };
  for (const [name, run] of Object.entries(writers)) {
    const r = await offWhileAsked(run);
    assert.ok(r.error && isOff(r.error), name + ": " + (r.error ? r.error.stack : JSON.stringify(r.value)));
  }
});

// ---------------- a rekordbox that starts, or writes, while a write is on its way ----------------

/** runs `run` with the switch on and a rekordbox that starts meanwhile: the first look finds none, every later one does */
async function startedMeanwhile(run) {
  const real = childProcess.execFile, realSync = childProcess.execFileSync;
  delete process.env.DJHQ_TEST_RB_RUNNING;
  childProcess.execFile = (cmd, args, opts, done) => setImmediate(() => done(cmd === "tasklist" ? null : Object.assign(new Error("no match"), { code: 1 }), ""));
  childProcess.execFileSync = (cmd, ...rest) => cmd === "pgrep" ? Buffer.from("4711\n") : cmd === "tasklist" ? Buffer.from("rekordbox.exe 4711\n") : realSync(cmd, ...rest);
  try {
    setOn(true);
    return await Promise.resolve().then(run).then((value) => ({ value }), (error) => ({ error }));
  } finally { childProcess.execFile = real; childProcess.execFileSync = realSync; closed(); setOn(false); }
}
/** every writer with an input that would change something */
const writers = (ver) => {
  const u = (name) => lineOf(made.refs[name]).undo;
  return {
    sweep: () => rb.sweep(true),
    addOne: () => rb.op({ op: "add", path: file("new.wav") }),
    writeCues: () => rb.writeCues(made.a, [{ kind: "memory", ms: 4000, comment: "new" }], []),
    undoCues: () => rb.undoCues(made.a, u("rbcues").rows),
    writePhrases: () => rb.writePhrases(made.a, [{ beat: 1, from: 1 }, { beat: 41, from: 2 }], hashOf("sha1", extFile)),
    undoPhrases: () => rb.undoPhrases(u("rbphrases")),
    markComments: () => rb.markComments([made.a], "NEW"),
    undoComments: () => rb.undoComments(u("rbcomment")),
    editPlaylists: async () => rb.editPlaylists({ op: "create", parent: "root", name: "New", ver: ver || await treeVer() }),
    undoPlaylists: () => rb.undoPlaylists(u("add")),
  };
};
/** what rekordbox would find changed: the files' bytes, not the -wal and -shm a connection comes and goes with */
const kept = () => { const s = state(); return { db: s.db, xml: s.xml, ext: s.ext }; };

test("rekordbox started during a write, after the first look at the process list: nothing is written", async () => {
  const run = { ...writers(), restoreBackup: () => rb.restoreBackup({ backup: made.status.backup, dbPath: made.status.db_path }) };
  const before = kept(), waiting = queue(), wrong = [];
  for (const [name, write] of Object.entries(run)) {
    const r = await startedMeanwhile(write);
    if (r.error?.code !== "rb_running") wrong.push(name + ": " + (r.error ? r.error.code || r.error.message : "written"));
  }
  assert.deepStrictEqual(wrong, []);
  assert.deepStrictEqual(kept(), before);
  assert.strictEqual(queue(), waiting, "what waits still waits");
  assert.ok(!fs.readdirSync(RB).some((n) => /djhq/.test(n)), "no temp file is left");
  // the background's own round ends as when it finds rekordbox open at the first look: held, not failed
  const last = async () => JSON.stringify((await rbx({ op: "status" })).last), was = await last();
  assert.deepStrictEqual(await startedMeanwhile(() => rb.sweep()), { value: null });
  assert.deepStrictEqual([core.STATE.settings.rekordbox.held, queue() === waiting, await last()], [true, true, was]);
  delete core.STATE.settings.rekordbox.held;
});

test("switched off and on again during a write's first look: nothing is written", async () => {
  const run = writers();
  run.restoreBackup = () => rb.restoreBackup({ backup: made.status.backup, dbPath: made.status.db_path });
  const before = kept(), wrong = [], waiting = core.STATE.rb_wait;
  const ver = await treeVer();
  run.editPlaylists = () => rb.editPlaylists({ op: "create", parent: "root", name: "New", ver });
  for (const [name, write] of Object.entries(run)) {
    const p = write().then(() => "written", (e) => e.code || e.message);
    setOn(false); core.rbWaitClear(); setOn(true);
    const r = await p;
    if (r !== "rb_off") wrong.push(name + ": " + r);
  }
  core.STATE.rb_wait = waiting;
  assert.deepStrictEqual(wrong, []);
  assert.deepStrictEqual(kept(), before);
});
test("switched off and on again while a request waits its turn: what it asked for is not written", async () => {
  closed();
  setOn(true);
  core.STATE.settings.rekordbox.held = true;   // the round that switching on starts leaves what waits for this test
  const before = kept(), waiting = queue();
  const u = (name) => made.refs[name];
  const asked = [
    ["playlist edit", "/api/rblib/edit", { op: "create", parent: "root", name: "Waited", ver: await treeVer() }],
    ["set export", "/api/sets/export", { id: made.set, mode: "alts", mark_alts: true }],
    ["cue write", "/api/track/rb-write", { path: made.a, cues: [{ kind: "memory", ms: 4000, comment: "new" }] }],
    ["undo of a playlist edit", "/api/undo", { refs: [u("add")] }],
    ["undo of a comment", "/api/undo", { refs: [u("rbcomment")] }],
  ];
  const wrong = [];
  for (const [name, url, body] of asked) await (name === "undo of a playlist edit" ? (fn) => asNewest(u("add"), fn) : (fn) => fn())(async () => {
    // a job ahead of it in the queue, until the switch has gone off and on
    let release;
    const real = core.setTrackCues;
    core.setTrackCues = () => new Promise((r) => { release = r; });
    const ahead = post("/api/track/cues", { path: made.a, cues: [] });
    while (!release) await sleep(10);
    core.setTrackCues = real;
    const p = post(url, body);
    await sleep(100);
    await rbx({ op: "set", on: false });
    await rbx({ op: "set", on: true });
    release({ ok: true });
    await ahead;
    const r = await p;
    const code = r.body.code || r.body.undo_report?.error_items?.[0]?.code;
    if (code !== "rb_off") wrong.push(name + ": " + (code || JSON.stringify(r.body).slice(0, 80)));
  });
  setOn(false);
  delete core.STATE.settings.rekordbox.held;
  assert.deepStrictEqual(wrong, []);
  assert.deepStrictEqual(kept(), before);
  assert.strictEqual(queue(), waiting, "what waits still waits");
});

test("switched off and on again during the background round's look: it writes nothing", async () => {
  closed();
  setOn(true);
  const before = kept(), waiting = queue();
  const p = rb.sweep();
  setOn(false); core.rbWaitClear(); setOn(true);
  const got = await p;
  setOn(false);
  assert.strictEqual(got, null);
  assert.deepStrictEqual(kept(), before);
  assert.strictEqual(queue(), waiting);
});

test("a database that is being written is left alone: each writer takes the write lock before it changes anything", async () => {
  const theirs = new Driver(dbFile);
  const before = kept(), waiting = queue(), wrong = [];
  // asked before the lock: each refused writer waits for it with the whole process stopped, the server too
  const ver = await treeVer();
  try {
    rb.applyKey(theirs);
    theirs.exec("BEGIN IMMEDIATE");
    closed();
    setOn(true);
    for (const name of ["sweep", "writeCues", "undoCues", "markComments", "undoComments", "editPlaylists", "undoPlaylists"]) {
      const r = await Promise.resolve().then(writers(ver)[name]).then((value) => ({ value }), (error) => ({ error }));
      if (r.error?.code !== "rb_running") wrong.push(name + ": " + (r.error ? r.error.code || r.error.message : JSON.stringify(r.value).slice(0, 200)));
    }
  } finally { setOn(false); try { theirs.exec("ROLLBACK"); } finally { theirs.close(); } }
  await sleep(200);   // the server drops the connections that sat idle meanwhile before the next request
  assert.deepStrictEqual(wrong, []);
  assert.deepStrictEqual(kept(), before);
  assert.strictEqual(queue(), waiting, "what waits still waits");
});

// ---------------- reading goes on, and on again it all works ----------------

row("reading answers while off: status, detect, plan, sync, the tree, a list, keys and a track", async () => {
  const status = await rbx({ op: "status" });
  assert.deepStrictEqual([status.on, status.db_found, status.waiting], [false, true, 3]);
  await rbx({ op: "detect" });
  const { plan } = await rbx({ op: "plan" });
  assert.deepStrictEqual([plan.error, plan.items.length], [null, 3]);
  await rbx({ op: "sync_set", min: 1 });
  const synced = await rbx({ op: "sync" });
  assert.deepStrictEqual([synced.sync.error, synced.sync.copy], [null, true], "DJ HQ's own copy is still written");
  await rbx({ op: "sync_set", min: 0 });
  assert.strictEqual((await ok("/api/rblib", { op: "tree" })).edit.on, false);
  assert.strictEqual((await ok("/api/rblib", { op: "list", id: "101" })).rows.length, 1);
  await ok("/api/keys", {});
  assert.strictEqual((await ok("/api/track", { path: made.a })).rb.in_rb, true);
});

/** every way DJ HQ reads rekordbox's database; the file of the made history lines is in it */
async function readAll() {
  assert.strictEqual((await ok("/api/track", { path: made.a })).rb.in_rb, true);
  await ok("/api/keys", {});
  await rbx({ op: "status" });
  await rbx({ op: "plan" });
  await rbx({ op: "new_files", paths: [file("new.wav")] });
  await ok("/api/rblib", { op: "list", id: "101" });
  await ok("/api/rblib", { op: "collection" });
  assert.strictEqual(rb.analysis().error, null);
  assert.strictEqual(rb.cuesOf([made.a]).error, null);
  assert.strictEqual(rb.readCollection().error, null);
  await rbx({ op: "detect" });
}
const playlists = async () => (await ok("/api/rblib", { op: "tree" })).nodes.map((n) => n.name);

test("reading with rekordbox closed creates no file next to the database, -wal and -shm neither", async () => {
  closed();
  setOn(false);
  withDb((db) => db.prepare("SELECT 1").get());   // the last connection to close folds the WAL in and removes both
  assert.ok(!fs.existsSync(dbFile + "-wal") && !fs.existsSync(dbFile + "-shm"));
  const before = state();
  await readAll();
  assert.deepStrictEqual(state(), before);
});

test("reading while rekordbox has the database open leaves its files as they are, and shows what it wrote since", async () => {
  setOn(false);
  const theirs = new Driver(dbFile);   // stands for the running rekordbox
  try {
    rb.applyKey(theirs);
    opened();
    const had = await playlists();
    theirs.prepare("INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted) VALUES ('900', 9, 'Fresh', 0, 'root', 0)").run();
    assert.ok(fs.statSync(dbFile + "-wal").size > 0, "the new row is in the WAL");
    const before = state();
    assert.deepStrictEqual(await playlists(), [...had, "Fresh"]);
    await readAll();
    assert.strictEqual((await ok("/api/rblib", { op: "tree" })).source, "live", "as current as the database itself");
    assert.deepStrictEqual(state(), before);
    theirs.prepare("UPDATE djmdPlaylist SET Name = 'Renamed there' WHERE ID = '900'").run();
    assert.deepStrictEqual(await playlists(), [...had, "Renamed there"], "a later change shows at the next read");
    theirs.prepare("DELETE FROM djmdPlaylist WHERE ID = '900'").run();
  } finally { theirs.close(); closed(); }
});

test("switched on again, the same Undos work and what waits is written", async () => {
  closed();
  await rbx({ op: "set", on: true });
  const before = state();
  const v = await ok("/api/undo", { refs: ["rbcues", "rbphrases", "create", "add", "rbcomment"].map((n) => made.refs[n]) });
  assert.deepStrictEqual([v.undo_report.errors, v.undo_report.done], [[], 5]);
  assert.deepStrictEqual((await ok("/api/track", { path: made.a })).rb.cues, []);
  assert.notStrictEqual(state().ext, before.ext, "the phrases are back");
  assert.ok(contents().every((c) => !c.Commnt), "the mark is out");
  await rbx({ op: "flush" });
  const paths = contents().map((c) => c.FolderPath);
  assert.ok(paths.includes(file("renamed.wav")) && paths.includes(file("queued.wav")), paths.join(", "));
});

test("discard drops what waits and leaves rekordbox's files alone", async () => {
  closed();
  setOn(true);
  opened();
  rb.queueAdd(file("new.wav"));
  await sleep(2200);
  closed();
  await rbx({ op: "set", on: false });
  const before = state(), { plan } = await rbx({ op: "plan" });
  const after = await rbx({ op: "discard", stamp: plan.stamp });
  assert.strictEqual(after.waiting, 0);
  assert.deepStrictEqual(state(), before);
});

// ---------------- what the pages say ----------------

const web = (f) => fs.readFileSync(path.join(__dirname, "..", "web", f), "utf8");
/** one function of a page script, as it is in the file */
function pageFn(f, name) {
  const m = web(f).match(new RegExp("^(async )?function " + name + "\\([\\s\\S]*?^}", "m"));
  assert.ok(m, f + ": " + name);
  return m[0];
}
/** rbsave.js (rbOffAct) and the functions `sources`, in a sandbox whose strings are their keys */
function page(sources, globals) {
  const toasts = [];
  const ctx = vm.createContext({ toast: (msg, isErr, ms, action) => toasts.push([msg, !!isErr, action ? action.label : null]),
    t: (key) => key, tn: (key, n) => key + ":" + n, errText: (e) => e.code, ...globals });
  for (const s of [web("rbsave.js"), ...sources]) vm.runInContext(s, ctx);
  return { ctx, toasts };
}
const TURN_ON = "rekordbox.off.turnOn";

test("an Undo refused with rb_off, in a toast or in the history, offers Turn on; another refusal does not", async () => {
  let answer = null;
  const p = page([pageFn("app.js", "undoRefs"), pageFn("app.js", "undoFailed")],
    { DATA: null, render: () => {}, inboxChanged: () => {}, api: async () => { if (answer.throws) throw answer.throws; return answer; } });
  answer = { undo_report: { done: 0, error_items: [{ code: "rb_off" }] } };
  await p.ctx.undoRefs([1]);
  answer = { throws: { code: "rb_off" } };
  await p.ctx.undoRefs([1]);
  answer = { undo_report: { done: 0, error_items: [{ code: "undo_pl_changed" }] } };
  await p.ctx.undoRefs([1]);
  assert.deepStrictEqual(p.toasts, [["common.undoFailed", true, TURN_ON], ["common.undoFailed", true, TURN_ON], ["common.undoFailed", true, null]]);
});

test("the Set builder's export refused with rb_off offers Turn on", async () => {
  let code = "rb_off";
  const steps = [];
  const p = page([pageFn("pages/setbuilder.js", "sbExport")], { sbTransFlush: async () => { steps.push("flush"); }, SB: {}, sbSet: () => ({ id: "s" }), sbMains: () => 2, sbExportAsk: async () => "main",
    setPref: () => {}, sbPaint: () => {}, sbExported: () => {}, api: async () => { steps.push("export"); throw { code }; } });
  await p.ctx.sbExport();
  code = "rb_running";
  await p.ctx.sbExport();
  assert.deepStrictEqual(p.toasts, [["rb_off", true, TURN_ON], ["rb_running", true, null]]);
  assert.deepStrictEqual(steps, ["flush", "export", "flush", "export"], "waiting transitions are saved before the export");
});

test("memory cues of a transition with the switch off: kept in Track analysis, said so, with Turn on", async () => {
  let answer = { written: 0, drafts: 2, had: 0, undo: [], off: true };
  const p = page([pageFn("pages/setdeck.js", "sbDeckCues")], { SB: { deck: { a: { path: "a" }, b: { path: "b" }, out: 1, inn: 2 } },
    sbDeckReady: () => true, sbDeckStretch: () => ({}), undoAction: () => null, api: async () => answer });
  await p.ctx.sbDeckCues();
  answer = { written: 0, drafts: 1, had: 1, undo: [] };
  await p.ctx.sbDeckCues();
  assert.deepStrictEqual(p.toasts, [["setbuilder.mix.cuesOff", false, TURN_ON], ["setbuilder.mix.cuesDraft:1 setbuilder.mix.cuesHad:1", false, null]]);
});

(async () => {
  let passed = 0, failed = 0;
  const run = async (name, fn) => {
    try { await fn(); passed++; console.log("ok   " + name); return true; }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); return false; }
  };
  if (await run("the world: a history line of each kind, waiting files, a backup, then the switch off", world))
    for (const [name, fn] of tests) await run(name, fn);
  watch.stop();
  server?.close();
  server?.closeAllConnections();
  try { core.shutdown(); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch { console.log("(temp folder left: " + TMP + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
