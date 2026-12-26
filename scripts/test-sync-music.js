/* Offline checks of music folders in a cloud drive (plan §11, phases 5a / 6a): files that are only
 * in the cloud (src/syncfiles.ts statAvailability, the scan in src/core.ts), the leases on music
 * folders (src/synclock.ts), moves going to the other computers and the records following them
 * there (syncfiles.ts remapRecords, src/syncmusic.ts), conflict copies of music files, the move in
 * from the downloads folder, and Undo of a file that changed since.
 *
 *   npm run test:sync-music
 *
 * Two computers sharing a cloud folder that brings changes late are played in virtual time on an
 * in-memory folder (simClock, cloudPair). The rest runs the app's server in this process on a temp
 * data folder, a made-up cloud drive and music folders holding WAV files written here (no ffmpeg
 * needed to make them): no real music, data folder, downloads folder, cloud folder or rekordbox
 * database is touched. A file "only in the cloud" is a real file the availability hook says is
 * (plus iCloud and Nextcloud placeholder names), and every open, read, copy, move or program run on
 * one is caught (spyOn). Windows (paths, case, a busy file, another drive) is played by injected
 * platforms and failing calls. The one step that needs ffmpeg (a WAV made AIFF on its way in) is
 * skipped without it. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "djhq-music-test-")));
const HOME = path.join(TMP, "home");
const CLOUD = path.join(HOME, "Dropbox");          // a made-up cloud drive
const R1 = path.join(CLOUD, "Music");              // a music folder in it
const R2 = path.join(HOME, "Local Music");         // a music folder on this disk only
const SYNCDIR = path.join(CLOUD, "DJ HQ Sync");    // the sync folder (the engine's)
const DL = path.join(HOME, "Downloads");           // the downloads folder (never the real one)
const DATA = path.join(TMP, "data");
for (const d of [R1, R2, DL, DATA]) fs.mkdirSync(d, { recursive: true });
// never the user's rekordbox database or cloud folders (both env vars work in development builds only)
process.env.DJHQ_RB_DB = path.join(TMP, "no-rekordbox", "master.db");
process.env.DJHQ_CLOUD_ROOTS = JSON.stringify([{ provider: "dropbox", label: "Dropbox", path: CLOUD }]);

const F = require("../dist/syncfiles");
const L = require("../dist/synclock");
const SD = require("../dist/syncdocs");
const C = require("../dist/cloudroots");
const core = require("../dist/core");
const syncmusic = require("../dist/syncmusic");
const { startServer } = require("../dist/server");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const skip = (why) => ({ skip: why });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MA = "11111111-1111-4111-8111-111111111111";   // this computer
const MB = "22222222-2222-4222-8222-222222222222";   // another one
const MC = "33333333-3333-4333-8333-333333333333";   // a third
const U1 = "0123456789abcdef", U2 = "fedcba9876543210";
const works = (bin) => { try { return cp.spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0; } catch { return false; } };
const HAS_FFMPEG = works(core.FFMPEG), HAS_FFPROBE = works(core.FFPROBE);

/** a mono 16-bit PCM WAV of a tone, 44.1 kHz (a player reads it as it is: nothing converts it) */
function wav(p, secs, freq = 440) {
  const sr = 44100, n = Math.round(secs * sr), data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / sr) * 9000), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.concat([h, data]));
  return p;
}
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

// ======================= files only in the cloud =======================

test("availability: a size with no blocks on disk is only in the cloud; tiny files, empty ones and no block count are not", () => {
  const A = F.statAvailability;
  assert.strictEqual(A({ size: 9_000_000, blocks: 0 }), "online_only");
  assert.strictEqual(A({ size: 4096, blocks: 0 }), "online_only");
  assert.strictEqual(A({ size: 9_000_000, blocks: 17584 }), "local");
  assert.strictEqual(A({ size: 2000, blocks: 0 }), "local", "a few bytes can live in the file's own record");
  assert.strictEqual(A({ size: 0, blocks: 0 }), "local");
  assert.strictEqual(A({ size: 9_000_000 }), "unknown", "no block count (some network file systems): read as any file");
  assert.strictEqual(A({ size: 9_000_000, blocks: null }), "unknown");
});
test("availability: placeholder names stand for their files (iCloud stubs only where asked)", () => {
  const T = F.placeholderTarget;
  assert.strictEqual(T(".Song.mp3.icloud"), "Song.mp3");
  assert.strictEqual(T(".Song.mp3.icloud", { icloud: false }), null);
  assert.strictEqual(T("Song.mp3.nextcloud"), "Song.mp3");
  assert.strictEqual(T("Song.MP3.OWNCLOUD"), "Song.MP3");
  for (const n of ["Song.mp3", ".DS_Store", "..x.icloud", ".nextcloud", "song.icloud"]) assert.strictEqual(T(n), null, n);
});

// ======================= moves and the records following them =======================

const key = (rel, uid = U1) => `@${uid}/${rel}`;
test("moves journal: entries from the cloud folder are checked; each kept once, oldest first, the newest few of the last 30 days", () => {
  const e = (i, o = {}) => ({ from: key(`a${i}.wav`), to: key(`b${i}.wav`), kind: "rename", at: 1_000_000 + i, machine: MA, ...o });
  assert.deepStrictEqual(F.cleanMove({ ...e(1), size: 5, extra: "x" }), { ...e(1), size: 5 });
  for (const bad of [{ from: "/Music/a.wav" }, { to: "@xyz/b.wav" }, { kind: "copy" }, { at: "1" }, { machine: "m".repeat(65) }, { to: key("a1.wav") }])
    assert.strictEqual(F.cleanMove({ ...e(1), ...bad }), null, JSON.stringify(bad));
  const list = F.appendMoves([e(3), e(1), "junk", e(2)], [e(2), e(5)], { now: 2_000_000, max: 3 });
  assert.deepStrictEqual(list.map((x) => x.at - 1_000_000), [2, 3, 5]);
  const day = 86400_000, now = 2_000_000 + 31 * day;
  assert.deepStrictEqual(F.appendMoves([e(1)], [e(9, { at: now - 5 })], { now }).map((x) => x.at), [now - 5]);
  assert.strictEqual(F.moveId(e(1)), `${MA}|1000001|${key("a1.wav")}|${key("b1.wav")}`);
});

const st0 = () => ({
  assigned: { 1: "/m/a.wav", 2: "/m/b.wav", 3: "/m/other.wav" }, match_ok: { 4: "/m/a.wav" }, rejected: { 5: ["/m/a.wav", "/m/x.wav"] },
  found: { "x:/m/a.wav": { id: 7 } }, edits: { "x:/m/b.wav": { artist: "B" } }, no_sc: { "x:/m/a.wav": 1 },
  dl_origin: { "/m/a.wav": { track: 1 } }, cues: { "/m/a.wav": [1] }, grids: { "/m/b.wav": { bpm: 128 } },
  dur_cache: { "/m/a.wav": [1, 2, 3], "/m/b.wav": [4, 5, 6] },
  history: { "f:/m/a.wav": [{ at: 5, kind: "tags" }], "f:/m/c.wav": [{ at: 9, kind: "rename" }] },
});
test("remap: another computer's renames move every record of the file; two files that swapped names (through a temp name) swap records", () => {
  const st = st0();
  const r = F.remapRecords(st, [{ from: "/m/a.wav", to: "/m/t.wav" }, { from: "/m/b.wav", to: "/m/a.wav" }, { from: "/m/t.wav", to: "/m/b.wav" }]);
  assert.ok(r.changed && !r.deferred.length);
  assert.deepStrictEqual(st.assigned, { 1: "/m/b.wav", 2: "/m/a.wav", 3: "/m/other.wav" });
  assert.deepStrictEqual([st.match_ok, st.rejected], [{ 4: "/m/b.wav" }, { 5: ["/m/b.wav", "/m/x.wav"] }]);
  assert.deepStrictEqual([st.found, st.edits, st.no_sc], [{ "x:/m/b.wav": { id: 7 } }, { "x:/m/a.wav": { artist: "B" } }, { "x:/m/b.wav": 1 }]);
  assert.deepStrictEqual([st.dl_origin, st.cues, st.grids], [{ "/m/b.wav": { track: 1 } }, { "/m/b.wav": [1] }, { "/m/a.wav": { bpm: 128 } }]);
  assert.deepStrictEqual(st.dur_cache, { "/m/b.wav": [1, 2, 3], "/m/a.wav": [4, 5, 6] });
  assert.deepStrictEqual(st.history, { "f:/m/b.wav": [{ at: 5, kind: "tags" }], "f:/m/c.wav": [{ at: 9, kind: "rename" }] });
  assert.strictEqual(F.remapRecords(st, []).changed, false);
});
test("remap: a record the new path has already is kept; both histories are merged (newest 10); a converted file's probe cache goes", () => {
  const st = { found: { "x:/m/a.wav": { id: 1 }, "x:/m/a.aif": { id: 2 } }, dur_cache: { "/m/a.wav": [1] },
               history: { "f:/m/a.wav": [{ at: 1 }, { at: 3 }], "f:/m/a.aif": Array.from({ length: 9 }, (_, i) => ({ at: 10 + i })) } };
  F.remapRecords(st, [{ from: "/m/a.wav", to: "/m/a.aif", kind: "convert" }]);
  assert.deepStrictEqual([st.found, st.dur_cache], [{ "x:/m/a.aif": { id: 2 } }, {}]);
  assert.deepStrictEqual(st.history, { "f:/m/a.aif": [3, 10, 11, 12, 13, 14, 15, 16, 17, 18].map((at) => ({ at })) });
});
test("remap: a chain of moves is one step; a move whose file isn't here yet waits, with every move of its chain", () => {
  const pairs = [{ from: "/m/x.wav", to: "/m/y.wav", id: "1" }, { from: "/m/y.wav", to: "/m/z.aif", kind: "convert", id: "2" }, { from: "/m/q.wav", to: "/m/r.wav", id: "3" }];
  assert.deepStrictEqual(F.collapsePairs(pairs).map((p) => [p.from, p.to, p.kind, p.members]),
    [["/m/x.wav", "/m/z.aif", "convert", ["1", "2"]], ["/m/y.wav", "/m/z.aif", "convert", ["2"]], ["/m/q.wav", "/m/r.wav", undefined, ["3"]]]);
  const st = { found: { "x:/m/x.wav": 1, "x:/m/q.wav": 2 } };
  const r = F.remapRecords(st, pairs, { ready: (p) => p.to !== "/m/z.aif" });
  assert.deepStrictEqual(r.deferred.flatMap((p) => p.members).sort(), ["1", "2", "2"]);
  assert.deepStrictEqual(st.found, { "x:/m/x.wav": 1, "x:/m/r.wav": 2 });
  // moved away and back: whatever this computer has seen of it, the records end where they began
  assert.deepStrictEqual(F.collapsePairs([{ from: "/m/a", to: "/m/b" }, { from: "/m/b", to: "/m/a" }]).map((p) => [p.from, p.to]), [["/m/b", "/m/a"]]);
});
test("Windows: a path key is found whatever the case; a Mac's move applied on Windows moves the records there", () => {
  const rootsW = [{ uid: U1, path: "D:\\Dropbox\\Music" }];
  assert.strictEqual(SD.pathKey("d:\\DROPBOX\\music\\Sub\\X.wav", rootsW, "win32"), `@${U1}/Sub/X.wav`);
  assert.strictEqual(SD.keyPath(`@${U1}/Sub/X.wav`, rootsW, "win32"), "D:\\Dropbox\\Music\\Sub\\X.wav");
  const st = { assigned: { 1: "D:\\Dropbox\\Music\\Sub\\X.wav" }, dur_cache: { "D:\\Dropbox\\Music\\Sub\\X.wav": [1] } };
  const e = { from: `@${U1}/Sub/X.wav`, to: `@${U1}/Y.wav`, kind: "move", at: 1, machine: MA };
  F.remapRecords(st, [{ from: SD.keyPath(e.from, rootsW, "win32"), to: SD.keyPath(e.to, rootsW, "win32"), kind: e.kind }]);
  assert.deepStrictEqual(st, { assigned: { 1: "D:\\Dropbox\\Music\\Y.wav" }, dur_cache: { "D:\\Dropbox\\Music\\Y.wav": [1] } });
  assert.strictEqual(C.cloudOf("d:\\DROPBOX\\Music", [{ provider: "dropbox", label: "Dropbox", path: "D:\\Dropbox" }], "win32").provider, "dropbox");
});

// ======================= conflict copies (names) =======================

test("conflict copies: names that say so are found in any folder, with whose copy it was", () => {
  const names = ["Song.mp3", "Song (Jan's conflicted copy).mp3", "Song (LAPTOP-7's conflicted copy 2026-12-01).mp3",
    "Song (conflicted copy 2026-12-01 101500).mp3", "Song (Case Conflict).mp3", "Song (Selective Sync Conflict).mp3",
    "Beat.wav", "Beat.sync-conflict-20261201-101500-ABCDEF7.wav", "Tune_conflict-20261201-101500.aiff", "[Conflict] Pad.flac",
    "Anthem (Conflict Remix).mp3", "Anthem.mp3"];
  assert.deepStrictEqual(F.findConflictCopies(names, { provider: null }).map((c) => [c.name, c.original, c.pattern, c.machine_hint, c.original_there]), [
    ["Song (Jan's conflicted copy).mp3", "Song.mp3", "conflicted_copy", "Jan", true],
    ["Song (LAPTOP-7's conflicted copy 2026-12-01).mp3", "Song.mp3", "conflicted_copy", "LAPTOP-7", true],
    ["Song (conflicted copy 2026-12-01 101500).mp3", "Song.mp3", "conflicted_copy", null, true],
    ["Song (Case Conflict).mp3", "Song.mp3", "conflicted_copy", null, true],
    ["Song (Selective Sync Conflict).mp3", "Song.mp3", "conflicted_copy", null, true],
    ["Beat.sync-conflict-20261201-101500-ABCDEF7.wav", "Beat.wav", "sync_conflict", "ABCDEF7", true],
    ["Tune_conflict-20261201-101500.aiff", "Tune.aiff", "owncloud", null, false],
    ["[Conflict] Pad.flac", "Pad.flac", "gdrive_conflict", null, false],
  ]);
});
test("conflict copies: number and computer names count only beside the original, in a drive that names its copies so", () => {
  const names = ["Kick.wav", "Kick 2.wav", "Kick (1).wav", "Kick-LAPTOP-7.wav", "Kick-STUDIO1-2.wav", "Lone 2.wav", "Lone (1).wav", "Track-X.wav", "Track.wav"];
  const find = (provider, machines) => F.findConflictCopies(names, { provider, machines }).map((c) => [c.name, c.pattern, c.machine_hint]);
  assert.deepStrictEqual(find("icloud"), [["Kick 2.wav", "number_suffix", null]]);
  assert.deepStrictEqual(find("onedrive"), [["Kick 2.wav", "number_suffix", null], ["Kick-LAPTOP-7.wav", "machine_suffix", "LAPTOP-7"],
                                            ["Kick-STUDIO1-2.wav", "machine_suffix", "STUDIO1-2"]]);
  assert.deepStrictEqual(find("onedrive", ["Studio1"])[2], ["Kick-STUDIO1-2.wav", "machine_suffix", "STUDIO1"], "a known computer first");
  assert.deepStrictEqual(find("gdrive"), [["Kick (1).wav", "numbered", null]]);
  assert.deepStrictEqual(find("dropbox"), [], "Dropbox says 'conflicted copy'; a browser names a second download 'X (1)'");
  assert.deepStrictEqual(find("dropbox", ["laptop-7"]), [["Kick-LAPTOP-7.wav", "machine_suffix", "LAPTOP-7"]]);
  assert.deepStrictEqual(find(null, ["laptop-7"]), [], "outside a cloud drive only the sure names");
});
test("conflict copies: names differing only in case are one file where case doesn't count (macOS, Windows), two on a case-sensitive volume; Unicode forms are one", () => {
  const names = ["track.mp3", "TRACK (1).MP3"];
  assert.deepStrictEqual(F.findConflictCopies(names, { provider: "gdrive", caseless: true }).map((c) => [c.name, c.original]), [["TRACK (1).MP3", "track.mp3"]]);
  assert.deepStrictEqual(F.findConflictCopies(names, { provider: "gdrive", caseless: false }), []);
  // macOS hands out decomposed names (e + ´), a Windows client composed ones (é)
  const uni = F.findConflictCopies(["Cafe\u0301 (1).mp3", "Caf\u00e9.mp3"], { provider: "gdrive", caseless: false });
  assert.deepStrictEqual(uni.map((c) => c.original), ["Caf\u00e9.mp3"]);
});

// ======================= leases: two computers in virtual time =======================

/** Virtual time: sleep() and the cloud folder's lag are events on one queue run in time order, so
 *  two computers and a late folder play out the same every run, in no real time. */
function simClock(start = 1_765_000_000_000) {
  let T = start, seq = 0;
  const q = [];
  const later = (ms, fn) => { q.push({ t: T + Math.max(0, ms), n: seq++, fn }); };
  const pump = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  const order = () => q.sort((a, b) => a.t - b.t || a.n - b.n);
  const next = () => { order(); const e = q.shift(); T = Math.max(T, e.t); e.fn(); };
  return {
    now: () => T,
    sleep: (ms) => new Promise((r) => later(ms, r)),
    later,
    /** run what falls due in the next `ms` */
    async advance(ms) {
      const end = T + ms;
      await pump();
      while (q.length && order()[0].t <= end) { next(); await pump(); }
      T = end;
    },
    /** run until every promise has settled: their outcomes (allSettled) */
    async run(...ps) {
      let done = false;
      const all = Promise.allSettled(ps).then((r) => { done = true; return r; });
      for (let idle = 0; ;) {
        await pump();
        if (done) return all;
        if (q.length) { idle = 0; next(); continue; }
        if (++idle > 300) throw new Error("the simulation is stuck: nothing left to run");
        await sleep(10);   // a real timer: a rename tried again after EBUSY
      }
    },
  };
}
/** One cloud folder as two computers see it: each has its own copy, and what one changes reaches
 *  the other `lag` ms later, in order. A syncdir.SyncFs for each. failWrite / failRename play a
 *  folder that can't be written and a file another program holds (Windows). */
function cloudPair(clock, lag) {
  const sides = [new Map(), new Map()];
  const err = (code, p) => Object.assign(new Error(code + ": " + p), { code });
  const side = (i) => {
    const mine = sides[i], other = sides[1 - i];
    const send = (fn) => (lag > 0 ? clock.later(lag, fn) : fn());
    const f = {
      files: mine, failWrite: null, failRename: 0, failUnlink: 0,
      async stat(p) { const v = mine.get(p); if (v === undefined) throw err("ENOENT", p); return { isFile: () => true, isDirectory: () => false, size: v.length, mtimeMs: 0, blocks: 1 }; },
      async readFile(p) { const v = mine.get(p); if (v === undefined) throw err("ENOENT", p); return Buffer.from(v); },
      async writeFile(p, d) { if (f.failWrite) throw err(f.failWrite, p); const v = String(d); mine.set(p, v); send(() => other.set(p, v)); },
      async rename(a, b) {
        if (f.failRename > 0) { f.failRename--; throw err("EBUSY", b); }
        const v = mine.get(a);
        if (v === undefined) throw err("ENOENT", a);
        mine.delete(a); mine.set(b, v);
        send(() => { other.delete(a); other.set(b, v); });
      },
      async unlink(p) {
        if (f.failUnlink > 0 && mine.has(p)) { f.failUnlink--; throw err("EBUSY", p); }
        if (!mine.delete(p)) throw err("ENOENT", p);
        send(() => other.delete(p));
      },
      async mkdir() {},
      async readdir(d) { return [...mine.keys()].filter((k) => path.dirname(k) === d).map((k) => ({ name: path.basename(k), isFile: () => true, isDirectory: () => false })); },
    };
    return f;
  };
  return [side(0), side(1)];
}
const SYNC_V = path.resolve("/virtual/DJ HQ Sync"), LOCKS_V = path.join(SYNC_V, "locks");
const claimPath = (uid, m) => path.join(SYNC_V, ...L.claimFile(uid, m).split("/"));
/** a computer: renewals and the early look are called by hand here (they are timers in the app) */
const pc = (fsx, id, name, clock, timing = {}) => new L.LeaseManager({
  folder: () => SYNC_V, machine: () => ({ id, name }), fs: fsx, now: clock.now, sleep: clock.sleep,
  timing: { settleMs: 3000, ttlMs: 600_000, renewMs: 0, recheckMs: 0, lingerMs: 0, pollMs: 5000, ioTimeoutMs: 5000, ...timing } });
const two = (lag) => {
  const clock = simClock(), [fa, fb] = cloudPair(clock, lag);
  return { clock, fa, fb, A: pc(fa, MA, "Studio Mac", clock), B: pc(fb, MB, "LAPTOP-7", clock) };
};
const ROOT1 = [{ uid: U1, label: "Music" }];
const ok = (r) => { if (r.status !== "fulfilled") throw r.reason; return r.value; };
const refused = (r, who) => {
  assert.strictEqual(r.status, "rejected", "should have been refused");
  assert.strictEqual(r.reason.code, "sync_locked", String(r.reason && r.reason.stack));
  if (who) assert.strictEqual(r.reason.vars.machine_name, who);
  return r.reason.vars;
};
const heldOf = (m, uid = U1) => m.held.get(uid);
const jsonNames = (side) => [...side.files.keys()].filter((k) => k.endsWith(".json")).sort();

test("lease: the first computer takes it; the other is refused (who, what, since) and writes nothing, until it is released", async () => {
  const { clock, fa, fb, A, B } = two(0);
  const t0 = clock.now();
  const la = ok((await clock.run(A.acquire(ROOT1, "tags")))[0]);
  assert.deepStrictEqual([la.roots, la.lost, !!la.unavailable], [[U1], false, false]);
  assert.deepStrictEqual(jsonNames(fb), [claimPath(U1, MA)]);
  const v = refused((await clock.run(B.acquire(ROOT1, "rename")))[0], "Studio Mac");
  assert.deepStrictEqual([v.op, v.since, v.root_uid, v.machine, v.label], ["tags", t0, U1, MA, "Music"]);
  assert.deepStrictEqual(jsonNames(fb), [claimPath(U1, MA)], "the refused computer wrote no claim");
  la.release();
  await clock.advance(0);
  assert.strictEqual(fa.files.size + fb.files.size, 0, "released: gone on both sides");
  ok((await clock.run(B.acquire(ROOT1, "rename")))[0]);
  assert.deepStrictEqual((await A.status()).map((h) => [h.root_uid, h.machine_name, h.op, h.self]), [[U1, "LAPTOP-7", "rename", false]]);
  assert.deepStrictEqual((await B.status()).map((h) => [h.machine_name, h.self]), [["LAPTOP-7", true]]);
  assert.deepStrictEqual([(await A.busy(U1)).machine_name, await B.busy(U1), B.holds(U1), A.holds(U1)], ["LAPTOP-7", null, true, false]);
  await B.releaseAll();
});
test("lease race over a folder that brings claims late: the earlier claim wins, the later one backs off and removes its own", async () => {
  const { clock, fa, fb, A, B } = two(1000);
  const pa = A.acquire(ROOT1, "tags");
  await clock.advance(5);
  const [ra, rb] = await clock.run(pa, B.acquire(ROOT1, "convert"));
  ok(ra);
  refused(rb, "Studio Mac");
  await clock.advance(2000);
  assert.deepStrictEqual([jsonNames(fa), jsonNames(fb)], [[claimPath(U1, MA)], [claimPath(U1, MA)]]);
  await A.releaseAll();
});
test("lease race: two claims made in the same millisecond go to the smaller machine id", async () => {
  const { clock, A, B } = two(500);
  const [rb, ra] = await clock.run(B.acquire(ROOT1, "tags"), A.acquire(ROOT1, "tags"));
  ok(ra);
  refused(rb, "Studio Mac");
  await A.releaseAll();
});
test("lease race with a folder slower than the settle: both start, the early look stops the later one at its next file", async () => {
  const { clock, fa, fb, A, B } = two(10_000);
  const pa = A.acquire(ROOT1, "tags");
  await clock.advance(5);
  const [ra, rb] = await clock.run(pa, B.acquire(ROOT1, "aiff"));
  const la = ok(ra), lb = ok(rb);   // neither had seen the other yet
  await clock.advance(15_000);       // the claims have crossed now
  await A.renew(heldOf(A)); await B.renew(heldOf(B));   // the look after recheckMs, on each
  assert.deepStrictEqual([la.lost, lb.lost], [false, true]);
  la.check();
  assert.throws(() => lb.check(), (e) => e.code === "sync_locked" && e.vars.machine_name === "Studio Mac" && e.vars.op === "tags");
  await clock.advance(25_000);
  assert.deepStrictEqual([jsonNames(fa), jsonNames(fb)], [[claimPath(U1, MA)], [claimPath(U1, MA)]]);
  lb.release(); la.release();
  await clock.advance(20_000);
  assert.ok(L.DEFAULT_TIMING.recheckMs < L.DEFAULT_TIMING.renewMs && L.DEFAULT_TIMING.renewMs < L.DEFAULT_TIMING.ttlMs);
});
test("lease: a computer that hangs loses it after the ttl to the other; waking up, it finds it lost and stops", async () => {
  const { clock, fb, A, B } = two(0);
  const la = ok((await clock.run(A.acquire(ROOT1, "convert")))[0]);
  await clock.advance(5 * 60_000);
  refused((await clock.run(B.acquire(ROOT1, "tags")))[0], "Studio Mac");
  await clock.advance(6 * 60_000);   // 11 minutes without a renewal: dead
  const lb = ok((await clock.run(B.acquire(ROOT1, "tags")))[0]);
  await A.renew(heldOf(A));          // A wakes up
  assert.ok(la.lost && !lb.lost);
  assert.throws(() => la.check(), (e) => e.code === "sync_locked" && e.vars.machine_name === "LAPTOP-7");
  assert.deepStrictEqual(jsonNames(fb), [claimPath(U1, MB)], "the hung computer's claim is gone");
  assert.deepStrictEqual((await A.status()).map((h) => [h.machine, h.self]), [[MB, false]]);
  la.release(); lb.release();
  await clock.advance(0);
});
test("lease: waiting for the other computer (told who), going on when it is done; giving up after maxWaitMs or when stopped", async () => {
  const { clock, A, B } = two(0);
  const la = ok((await clock.run(A.acquire(ROOT1, "tags")))[0]);
  const seen = [];
  const pb = B.acquire(ROOT1, "convert", { wait: true, maxWaitMs: 60_000, onWait: (h) => seen.push(h) });
  await clock.advance(12_000);
  assert.ok(seen.length >= 2 && seen.every((h) => h.machine_name === "Studio Mac" && h.op === "tags"), JSON.stringify(seen));
  la.release();
  ok((await clock.run(pb))[0]).release();
  await clock.advance(0);
  const la2 = ok((await clock.run(A.acquire(ROOT1, "rename")))[0]);
  const t = clock.now();
  refused((await clock.run(B.acquire(ROOT1, "convert", { wait: true, maxWaitMs: 20_000 })))[0], "Studio Mac");
  assert.ok(clock.now() - t >= 20_000);
  let stop = false;   // the caller gives up
  refused((await clock.run(B.acquire(ROOT1, "convert", { wait: true, onWait: () => { stop = true; }, abort: () => stop })))[0], "Studio Mac");
  la2.release();
  await clock.advance(0);
});
test("lease: renewed while the operation runs, it outlives the ttl and keeps its first since", async () => {
  const { clock, fb, A, B } = two(0);
  const t0 = clock.now();
  const la = ok((await clock.run(A.acquire(ROOT1, "aiff")))[0]);
  for (let i = 0; i < 6; i++) { await clock.advance(2 * 60_000); await A.renew(heldOf(A)); }   // 12 minutes
  assert.strictEqual(refused((await clock.run(B.acquire(ROOT1, "tags")))[0], "Studio Mac").since, t0);
  const c = L.parseClaim(fb.files.get(claimPath(U1, MA)));
  assert.ok(c.since === t0 && c.expires > clock.now());
  la.release();
  await clock.advance(0);
});
test("lease: one computer's operations share its claim; a sync folder that can't be written lets them go on; a busy rename or removal is tried again", async () => {
  const { clock, fa, A } = two(0);
  const [r1, r2] = await clock.run(A.acquire(ROOT1, "tags"), A.acquire(ROOT1, "rename"));
  const l1 = ok(r1), l2 = ok(r2);
  const t = clock.now();
  const l3 = ok((await clock.run(A.acquire(ROOT1, "key")))[0]);
  assert.strictEqual(clock.now(), t, "a lease held already is taken again without the settle");
  assert.deepStrictEqual(jsonNames(fa), [claimPath(U1, MA)]);
  l1.release(); l3.release();
  await clock.advance(0);
  assert.ok(fa.files.has(claimPath(U1, MA)), "still held by one operation");
  l2.release();
  await clock.advance(0);
  assert.strictEqual(fa.files.size, 0);
  fa.failWrite = "EACCES";   // read-only, full, or gone offline
  const lu = ok((await clock.run(A.acquire(ROOT1, "tags")))[0]);
  assert.deepStrictEqual([lu.roots, lu.unavailable, A.unavailableAt > 0, fa.files.size], [[], true, true, 0]);
  lu.check(); lu.release();
  fa.failWrite = null;
  fa.failRename = 2;         // Windows: a cloud client or a virus scanner holds the new file for a moment
  const lb = ok((await clock.run(A.acquire(ROOT1, "tags")))[0]);
  assert.deepStrictEqual(lb.roots, [U1]);
  assert.ok(L.parseClaim(fa.files.get(claimPath(U1, MA))));
  fa.failUnlink = 2;         // ... and holds the claim when it is released
  lb.release();
  await clock.advance(0);
  assert.ok(fa.files.has(claimPath(U1, MA)), "held by another program: still there");
  await clock.advance(600);
  assert.strictEqual(fa.files.size, 0, "removed when tried again");
  assert.strictEqual(fa.failUnlink, 0);
});
test("lease let go while an operation still holds it (sync switched off): its late release never removes a newer claim, and a renewal writing just then doesn't put the claim back", async () => {
  const { clock, fa, A } = two(0);
  const l1 = ok((await clock.run(A.acquire(ROOT1, "convert")))[0]);
  await A.releaseAll();
  assert.strictEqual(fa.files.size, 0);
  const l2 = ok((await clock.run(A.acquire(ROOT1, "tags")))[0]);
  l1.check(); l1.release();   // the run that held the first one ends now
  await clock.advance(60_000);
  assert.strictEqual(L.parseClaim(fa.files.get(claimPath(U1, MA))).op, "tags", "the newer claim stays");
  assert.ok(A.holds(U1));
  l2.release();
  await clock.advance(0);
  assert.strictEqual(fa.files.size, 0);
  // a renewal whose write is still under way when the lease is let go
  const rename = fa.rename;
  const gated = async (again) => {
    const l = ok((await clock.run(A.acquire(ROOT1, "tags")))[0]);
    let open = null;
    const gate = new Promise((r) => (open = r));
    fa.rename = async (a, b) => { await gate; return rename(a, b); };
    const renewing = A.renew(heldOf(A));
    await clock.advance(0);
    l.release();
    const next = again ? A.acquire(ROOT1, "rename") : null;   // this computer at once claims again
    await clock.advance(0);
    fa.rename = rename;
    open();
    return clock.run(renewing, ...(next ? [next] : []));
  };
  const [rn] = await gated(false);
  ok(rn);
  assert.strictEqual(fa.files.size, 0, "let go: the renewed claim went once its write was over");
  const [rn2, ag] = await gated(true);
  ok(rn2);
  const l4 = ok(ag);
  assert.strictEqual(L.parseClaim(fa.files.get(claimPath(U1, MA))).op, "rename", "the claim there is the newer one");
  l4.release();
  await clock.advance(0);
  assert.strictEqual(fa.files.size, 0, "nothing left behind");
});
test("lease claims: one file per computer and folder; junk and copies are read for what they say; leftovers are cleaned up at start", async () => {
  assert.strictEqual(L.claimFile(U1, MA), `locks/${U1}.${MA}.json`);
  const c = { kind: "djhq-lease", v: 1, root_uid: U1, machine: MA, name: "Studio Mac", op: "tags", since: 5, expires: 10 };
  assert.deepStrictEqual(L.parseClaim("\ufeff" + JSON.stringify({ ...c, extra: 1 })), c);
  for (const bad of ["{", "[]", { kind: "x" }, { v: 2 }, { root_uid: "r1" }, { machine: "pc" }, { name: "n".repeat(201) }, { since: -1 }, { expires: "10" }])
    assert.strictEqual(L.parseClaim(typeof bad === "string" ? bad : JSON.stringify({ ...c, ...bad })), null, JSON.stringify(bad));
  const w = (o) => ({ ...c, ...o });
  assert.strictEqual(L.winner([w({ machine: MB, since: 4, expires: 6 }), w({ machine: MB, since: 5 }), w({ since: 5 })], 7).machine, MA,
    "a dead claim never wins; a tie goes to the smaller id");
  const clock = simClock(), [fa] = cloudPair(clock, 0);
  const now = clock.now(), day = 86400_000;
  const put = (name, o) => fa.files.set(path.join(LOCKS_V, name), L.claimText(w(o)));
  put(`${U1}.${MA}.json`, { since: now - 1000, expires: now + 600_000 });                                         // ours, left by a crash
  put(`${U1}.${MB}.json`, { machine: MB, since: now - 50, expires: now + 500 });
  put(`${U1}.${MB} (LAPTOP-7's conflicted copy).json`, { machine: MB, since: now - 50, expires: now + 1000 });   // a copy the client made
  put(`${U2}.${MB}.json`, { root_uid: U2, machine: MB, since: now - 9 * day, expires: now - 8 * day });          // dead for over a week
  put(`${U2}.${MC}.json`, { root_uid: U2, machine: MC, since: now - day, expires: now - 2 * 3600_000 });         // dead, but lately
  fa.files.set(path.join(LOCKS_V, "notes.json"), "hello");
  fa.files.set(path.join(LOCKS_V, "readme.txt"), "x");
  const mine = await L.readClaims(SYNC_V, U1, { fs: fa });
  assert.deepStrictEqual(mine.map((x) => [x.machine, x.expires]).sort(), [[MA, now + 600_000], [MB, now + 1000]]);
  const A = pc(fa, MA, "Studio Mac", clock);
  assert.strictEqual(await A.cleanOwn(), 2);
  assert.deepStrictEqual([...fa.files.keys()].map((k) => path.basename(k)).sort(),
    [`${U1}.${MB} (LAPTOP-7's conflicted copy).json`, `${U1}.${MB}.json`, `${U2}.${MC}.json`, "notes.json", "readme.txt"].sort());
});

// ======================= the app: core, syncmusic and the server in this process =======================

const TRACKS = [
  [101, "Title One", "Artist One"], [102, "Cloud Song", "Artist Two"], [103, "Stub Song", "Artist Three"],
  [104, "Virtual Song", "Artist Four"], [105, "Evicted Song", "Artist Five"],
  [201, "Run Title 1", "Runner"], [202, "Run Title 2", "Runner"], [203, "Run Title 3", "Runner"],
].map(([id, title, user]) => ({ id: String(id), title, user, pub_artist: null, dur: 21, url: "https://soundcloud.com/test/t" + id, art: "" }));
let SERVER = null, PORT = 0, RU1 = "", RU2 = "", SYNC_ON = true;
const published = [];
const ONLINE = new Set();
const provider = {
  syncFolder: () => (SYNC_ON ? SYNCDIR : null),
  machineInfo: () => ({ id: MA, name: "Studio Mac" }),
  publishMoves: (list) => { published.push(...list); },
  machineNames: () => ["Studio Mac", "LAPTOP-7"],
  /** the folders another computer's machine document maps (none until a test says) */
  sharedRoots: () => SHARED_ROOTS,
  /** the engine's queue for the waiting moves (a test says whether it is busy) */
  applyInQueue: async (fn) => { QUEUED.push(QUEUE_BUSY ? "busy" : "ran"); if (QUEUE_BUSY) return false; fn({}); return true; },
};
let SHARED_ROOTS = [];
const QUEUED = [];
let QUEUE_BUSY = false;
const TIMING = { settleMs: 20, ttlMs: 60_000, renewMs: 0, recheckMs: 0, lingerMs: 0, pollMs: 20, ioTimeoutMs: 5000 };
/** the other computer, on the same sync folder */
const laptop = () => new L.LeaseManager({ folder: () => SYNCDIR, machine: () => ({ id: MB, name: "LAPTOP-7" }), timing: TIMING });
const ourClaim = () => path.join(SYNCDIR, ...L.claimFile(RU1, MA).split("/"));
const hooks = () => core.setSyncHooks({ avail: (p, st) => (ONLINE.has(p) ? "online_only" : F.statAvailability(st)), stubs: true });

async function app() {
  if (SERVER) return;
  SERVER = await startServer({ dataDir: DATA, port: 0, packaged: false });
  PORT = SERVER.address().port;
  const st = core.STATE;
  st.inbox_dir = DL;
  st.libraries.push({ id: "lib1", uid: "a1b2c3d4e5f60718", dir: "", url: "https://soundcloud.com/test/sets/cloud", acq_init: true,
                      playlist: { title: "Cloud test", url: "https://soundcloud.com/test/sets/cloud", tracks: TRACKS } });
  st.active = "lib1";
  st.settings = { ...(st.settings || {}), auto_move: false, bandcamp: false };
  for (const dir of [R1, R2]) await core.collectionOp({ op: "add_root", dir, subfolders: true });
  core.saveState();
  RU1 = core.collRoots().find((r) => r.path === R1).uid;
  RU2 = core.collRoots().find((r) => r.path === R2).uid;
  syncmusic.setSyncProvider(provider);
  syncmusic.configure({ cloudRoots: [{ provider: "dropbox", label: "Dropbox", path: CLOUD }], timing: TIMING });
  hooks();
}
async function http(url, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, body === undefined ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const pin = (id, p) => { core.STATE.assigned[String(id)] = p; core.collDirty(); };
/** what earlier tests left to publish goes first: `published` then holds only what comes next */
const freshMoves = () => { syncmusic.flushMoves(); published.length = 0; };

/** Catch every call that opens, reads, copies, moves or runs a program on one of `paths` (a stat
 *  and a folder listing are fine: they never make a cloud client download a file). */
function spyOn(paths) {
  const hits = [], undo = [];
  const strs = (v, out = []) => { if (typeof v === "string") out.push(v); else if (Array.isArray(v)) for (const x of v) strs(x, out); return out; };
  const wrap = (obj, names, label) => {
    for (const n of names) {
      const orig = obj[n];
      if (typeof orig !== "function") continue;
      obj[n] = function (...args) {
        for (const a of strs(args)) if (paths.some((p) => a.includes(p))) { hits.push(label + n + " " + a); break; }
        return orig.apply(this, args);
      };
      undo.push(() => { obj[n] = orig; });
    }
  };
  wrap(fs, ["openSync", "open", "readFileSync", "readFile", "createReadStream", "copyFileSync", "copyFile", "cpSync", "renameSync", "rename",
            "unlinkSync", "unlink", "writeFileSync", "createWriteStream", "truncateSync", "utimesSync"], "fs.");
  wrap(fs.promises, ["open", "readFile", "copyFile", "rename", "unlink", "writeFile", "cp"], "fs.promises.");
  wrap(cp, ["execFile", "execFileSync", "spawn", "spawnSync", "exec", "execSync", "fork"], "child_process.");
  return { hits, restore: () => { for (const f of undo.reverse()) f(); } };
}
/** Log every write, copy and rename whose target is in `dir`: [op, from, to]. exdevFrom(d): a
 *  rename out of `d` fails as one between two drives does. */
function trackOps(dir) {
  const log = [], undo = [];
  let exdev = null;
  const inDir = (p) => typeof p === "string" && path.resolve(p).startsWith(dir + path.sep);
  const wrap = (obj, n, fn) => { const orig = obj[n]; obj[n] = function (...a) { return fn(orig, this, a); }; undo.push(() => { obj[n] = orig; }); };
  // a finished file gets its name by a rename, or by a link that refuses a name already taken: both logged "rename"
  for (const n of ["renameSync", "linkSync"]) wrap(fs, n, (orig, self, a) => {
    if (a[0] !== a[1] && exdev && path.resolve(a[0]).startsWith(exdev + path.sep)) throw Object.assign(new Error(`EXDEV: cross-device link not permitted, rename '${a[0]}'`), { code: "EXDEV" });
    if (a[0] !== a[1] && inDir(a[1])) log.push(["rename", a[0], path.resolve(a[1])]);
    return orig.apply(self, a);
  });
  for (const [n, op] of [["copyFileSync", "copy"], ["cpSync", "copy"]])
    wrap(fs, n, (orig, self, a) => { if (inDir(a[1])) log.push([op, a[0], path.resolve(a[1])]); return orig.apply(self, a); });
  for (const n of ["writeFileSync", "createWriteStream", "appendFileSync"])
    wrap(fs, n, (orig, self, a) => { if (inDir(a[0])) log.push(["write", null, path.resolve(a[0])]); return orig.apply(self, a); });
  wrap(fs, "openSync", (orig, self, a) => { if (inDir(a[0]) && /[wa+]/.test(String(a[1] ?? "r"))) log.push(["write", null, path.resolve(a[0])]); return orig.apply(self, a); });
  for (const n of ["writeFile", "copyFile", "rename"])
    wrap(fs.promises, n, (orig, self, a) => { const to = n === "writeFile" ? a[0] : a[1]; if (inDir(to)) log.push([n, null, path.resolve(to)]); return orig.apply(self, a); });
  return { log, exdevFrom: (d) => { exdev = d; }, restore: () => { for (const f of undo.reverse()) f(); } };
}

test("files only in the cloud: listed under their names, counted per folder, and never opened by the scan, the views, keys, covers, duplicates or a run", async () => {
  await app();
  const A = wav(path.join(R1, "Local A.wav"), 21, 440);
  const B = wav(path.join(R1, "Cloud B.wav"), 2, 550);
  const stubC = path.join(R1, ".Stub C.mp3.icloud"), Cc = path.join(R1, "Stub C.mp3");
  fs.writeFileSync(stubC, "bplist00");              // an iCloud stub: the file itself isn't there
  const Dd = path.join(R1, "Virtual D.mp3");
  fs.writeFileSync(Dd + ".nextcloud", "");           // a Nextcloud virtual file
  const E = wav(path.join(R1, "Evicted E.wav"), 21, 660);   // here at the first scan, only in the cloud later
  wav(path.join(R2, "Local F.wav"), 3, 770);
  ONLINE.add(B);
  core.collDirty();
  await core.collectionFiles();   // E is probed while it is here
  ONLINE.add(E);
  for (const [id, p] of [[102, B], [103, Cc], [104, Dd], [105, E]]) pin(id, p);
  core.STATE.settings.aiff_auto = true;   // every WAV of the playlist would become an AIFF
  const spy = spyOn([B, Cc, Dd, E, stubC, Dd + ".nextcloud"]);
  let files, view, coll, keys, aiff, tags, run;
  try {
    core.collDirty();
    files = await core.collectionFiles();
    view = await core.buildView();
    coll = await core.collectionView();
    keys = await core.keysList(null, null);
    for (const p of [B, E]) assert.strictEqual(await core.coverFile(p), null);
    aiff = await core.aiffAll({ preview: true });
    tags = await core.tagAll({ preview: true });
    run = await core.aiffAll({});   // a real run: the playlist's WAVs are all only in the cloud
    for (let i = 0; i < 500 && core.DUP_JOB.running; i++) await sleep(20);   // the duplicates check's fingerprints
  } finally { spy.restore(); core.STATE.settings.aiff_auto = false; }
  assert.deepStrictEqual(spy.hits, [], "a file only in the cloud was touched");
  const f = new Map(files.map((x) => [x.path, x]));
  assert.deepStrictEqual([B, Cc, Dd, E].map((p) => f.get(p) && f.get(p).avail), Array(4).fill("online_only"));
  assert.deepStrictEqual([B, Cc, Dd, E].map((p) => !!f.get(p).unprobed), [true, true, true, false]);
  if (HAS_FFPROBE) assert.ok(f.get(E).dur > 20, "probed while it was here: what was known of it stays");
  assert.ok(!f.get(A).avail || f.get(A).avail === "unknown");
  const row = (id) => view.tracks.find((t) => t.id === String(id));
  assert.deepStrictEqual([102, 103, 104, 105].map((id) => [!!row(id).cloud_only, !!row(id).unprobed]), [[true, true], [true, true], [true, true], [true, false]]);
  assert.strictEqual(view.cloud_only, 4);
  const crow = new Map(coll.files.map((x) => [x.path, x]));
  assert.deepStrictEqual(pick(crow.get(B), ["cloud_only", "unprobed", "tagged", "incompat"]), { cloud_only: true, unprobed: true, tagged: null, incompat: null });
  assert.strictEqual(coll.cloud_only, 4);
  assert.deepStrictEqual(keys.files.filter((x) => x.cloud_only).map((x) => x.base).sort(), ["Cloud B.wav", "Evicted E.wav", "Stub C.mp3", "Virtual D.mp3"]);
  assert.deepStrictEqual([aiff.wav, aiff.cloud_only, tags.writes], [0, 2, 0]);
  assert.deepStrictEqual([run.aiff_report.done, run.aiff_report.cloud_only, fs.existsSync(B), fs.existsSync(E)], [0, 2, true, true]);
  // playing one file the user picked is the one read allowed (the cloud client fetches that file)
  const res = await fetch(`http://127.0.0.1:${PORT}/api/file?path=${encodeURIComponent(B)}`);
  assert.strictEqual(res.status, 200);
  assert.ok(Buffer.from(await res.arrayBuffer()).length > 44);
});
test("availability over HTTP: per folder (uid) on this disk / only in the cloud / unknown, its cloud drive, and a warning while sync is off", async () => {
  await app();
  let r = await http("/api/collection/availability");
  assert.strictEqual(r.status, 200);
  const one = r.body.roots[RU1], other = r.body.roots[RU2];
  assert.deepStrictEqual([one.online_only, one.local + one.unknown, one.lease, one.label, one.cloud], [4, 1, true, "Music", { provider: "dropbox", label: "Dropbox" }]);
  assert.deepStrictEqual([other.online_only, other.local + other.unknown, other.lease, other.cloud], [0, 1, false, null]);
  assert.deepStrictEqual([r.body.scanning, r.body.unsynced_cloud], [false, []]);
  assert.deepStrictEqual(syncmusic.cloudOnlyCounts(), { [RU1]: 4 });
  SYNC_ON = false;
  try {
    r = await http("/api/collection/availability");
    assert.deepStrictEqual([r.body.roots[RU1].lease, r.body.unsynced_cloud], [false, [RU1]]);
  } finally { SYNC_ON = true; }
});
test("leases: another computer working in a cloud music folder blocks file operations there (423 sync_locked {machine_name, op, since}); a local folder, and sync off, work as before", async () => {
  await app();
  const G = wav(path.join(R1, "Junk G.wav"), 1, 300), H = wav(path.join(R2, "Junk H.wav"), 1, 320);
  wav(path.join(DL, "Download Z.wav"), 1, 900);
  core.collDirty();
  const lb = await laptop().acquire([{ uid: RU1, label: "Music" }], "tags");
  try {
    let r = await http("/api/collection/delete", { file: G });
    assert.strictEqual(r.status, 423, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.error, r.body.code, r.body.machine_name, r.body.op, typeof r.body.since], ["sync_locked", "sync_locked", "LAPTOP-7", "tags", "number"]);
    assert.ok(fs.existsSync(G));
    r = await http("/api/inbox-move", { file: "Download Z.wav", dest: R1 });
    assert.strictEqual(r.status, 423, JSON.stringify(r.body));
    assert.ok(fs.existsSync(path.join(DL, "Download Z.wav")) && !fs.existsSync(path.join(R1, "Download Z.wav")));
    r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: G, action: "keep_both" }] });
    assert.strictEqual(r.status, 423, JSON.stringify(r.body));
    r = await http("/api/keys/set", { file: G, key: "8A" });
    assert.strictEqual(r.status, 423, JSON.stringify(r.body));
    const A = path.join(R1, "Local A.wav");
    pin(101, A);
    r = await http("/api/rename", { pattern: "at", keys: [A] });
    assert.strictEqual(r.status, 423, JSON.stringify(r.body));
    assert.ok(fs.existsSync(A));
    r = await http("/api/collection/delete", { file: H });   // a folder on this disk only: no lease
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(!fs.existsSync(H) && r.body.delete_report.done === 1);
    assert.deepStrictEqual((await syncmusic.locksStatus()).map((x) => [x.root_uid, x.label, x.machine, x.machine_name, x.op, x.self, x.expires > x.since]),
      [[RU1, "Music", MB, "LAPTOP-7", "tags", false, true]]);
    SYNC_ON = false;   // sync off on this computer: the folder works as without sync
    try {
      r = await http("/api/collection/delete", { file: G });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.ok(!fs.existsSync(G));
      assert.deepStrictEqual(await syncmusic.locksStatus(), []);
    } finally { SYNC_ON = true; }
  } finally { lb.release(); await sleep(50); }
  // free again: the move takes this computer's lease (a claim in locks/) and lets it go after
  const ops = trackOps(path.join(SYNCDIR, "locks"));
  let r;
  try { r = await http("/api/inbox-move", { file: "Download Z.wav", dest: R1 }); } finally { ops.restore(); }
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.ok(fs.existsSync(path.join(R1, "Download Z.wav")));
  assert.ok(ops.log.some(([op, , to]) => op === "rename" && to === ourClaim()), "a claim was written: " + JSON.stringify(ops.log));
  await sleep(50);
  assert.ok(!fs.existsSync(ourClaim()), "released after the move");
});
test("leases: a folder no cloud drive was found for takes the lease too when another computer has it (its machine document maps it)", async () => {
  await app();
  const H = wav(path.join(R2, "Junk H2.wav"), 1, 330);
  core.collDirty();
  const lb = await laptop().acquire([{ uid: RU2, label: "Local" }], "move");
  try {
    let r = await http("/api/collection/delete", { file: H });   // this computer alone has it: no lease
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const H2 = wav(path.join(R2, "Junk H3.wav"), 1, 340);
    core.collDirty();
    assert.strictEqual(syncmusic.availability().roots[RU2].lease, false);
    SHARED_ROOTS = [RU2];   // the laptop maps it too (a network share, a drive not detected here)
    assert.strictEqual(syncmusic.availability().roots[RU2].lease, true);
    r = await http("/api/collection/delete", { file: H2 });
    assert.strictEqual(r.status, 423, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.machine_name, r.body.op, fs.existsSync(H2)], ["LAPTOP-7", "move", true]);
  } finally { SHARED_ROOTS = []; lb.release(); await sleep(50); }
});
test("leases: this computer's claims go when sync is switched off; a crash's leftovers are removed when sync starts", async () => {
  await app();
  const l = await core.fileLease([path.join(R1, "Local A.wav")], "tags");
  assert.ok(fs.existsSync(ourClaim()));
  await syncmusic.releaseAll();
  assert.ok(!fs.existsSync(ourClaim()));
  l.release();
  // the engine hands the same provider over again once sync is off: what is held goes
  const l2 = await core.fileLease([path.join(R1, "Local A.wav")], "tags");
  assert.ok(fs.existsSync(ourClaim()));
  SYNC_ON = false;
  try {
    syncmusic.setSyncProvider(provider);
    for (let i = 0; i < 50 && fs.existsSync(ourClaim()); i++) await sleep(10);
    assert.ok(!fs.existsSync(ourClaim()), "sync off: the claim went");
    l2.check(); l2.release();
  } finally { SYNC_ON = true; }
  fs.writeFileSync(ourClaim(), L.claimText({ kind: "djhq-lease", v: 1, root_uid: RU1, machine: MA, name: "Studio Mac", op: "tags", since: Date.now(), expires: Date.now() + 60_000 }));
  syncmusic.setSyncProvider(provider);
  for (let i = 0; i < 50 && fs.existsSync(ourClaim()); i++) await sleep(10);
  assert.ok(!fs.existsSync(ourClaim()), "the leftover claim was removed");
});
test("leases: an operation that waits for the other computer (told who) goes on when it is done, or gives up", async () => {
  await app();
  const other = laptop();
  const lb = await other.acquire([{ uid: RU1 }], "convert");
  const seen = [];
  const lease = await core.fileLease([path.join(R1, "Local A.wav")], "convert",
    { wait: true, maxWaitMs: 10_000, onWait: (h) => { seen.push(h); if (seen.length === 2) lb.release(); } });
  assert.ok(seen.length >= 2 && seen[0].machine_name === "LAPTOP-7" && seen[0].op === "convert", JSON.stringify(seen));
  assert.ok(fs.existsSync(ourClaim()));
  lease.release();
  await sleep(50);
  const lb2 = await other.acquire([{ uid: RU1 }], "convert");
  await assert.rejects(core.fileLease([path.join(R1, "Local A.wav")], "convert", { wait: true, maxWaitMs: 100 }), (e) => e.code === "sync_locked");
  lb2.release();
  await sleep(50);
});
test("leases: a run over many files stops at the next file once another computer took the folder over (the files done stay done)", async () => {
  await app();
  const files = [1, 2, 3].map((i) => wav(path.join(R1, "run", `Run ${i}.wav`), 1, 1700 + i * 10));
  files.forEach((p, i) => pin(201 + i, p));
  let looks = 0;
  core.setSyncHooks({ guard: async () => ({ release() {}, check() {
    if (++looks > 1) throw Object.assign(new Error("lost"), { code: "sync_locked", vars: { machine_name: "LAPTOP-7", op: "tags", since: 1 } });
  } }) });
  let r;
  try { r = await http("/api/rename", { pattern: "at", keys: files }); }
  finally { syncmusic.init({ dataDir: DATA, packaged: false }); hooks(); }
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const rep = r.body.rename_report;
  assert.deepStrictEqual([rep.done, rep.stopped && rep.stopped.code, rep.stopped && rep.stopped.vars.machine_name], [1, "sync_locked", "LAPTOP-7"]);
  assert.deepStrictEqual(files.map((p) => fs.existsSync(p)), [false, true, true]);
});
test("moves: a rename in a cloud music folder goes to the other computers as path keys; there (on Windows) every record follows", async () => {
  await app();
  const A = path.join(R1, "Local A.wav");
  pin(101, A);
  freshMoves();
  const r = await http("/api/rename", { pattern: "at", keys: [A] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.rename_report.done, 1, JSON.stringify(r.body.rename_report));
  syncmusic.flushMoves();
  const to = core.STATE.assigned["101"];
  assert.ok(path.dirname(to) === R1 && fs.existsSync(to) && to !== A);
  assert.deepStrictEqual(published.map((e) => [e.from, e.to, e.kind, e.machine, e.size]),
    [[`@${RU1}/Local A.wav`, `@${RU1}/${path.basename(to)}`, "rename", MA, fs.statSync(to).size]]);
  // the other computer: Windows, the cloud drive at another place
  const rootsB = [{ uid: RU1, path: "D:\\Dropbox\\Music" }], b = (rel) => "D:\\Dropbox\\Music\\" + rel;
  const was = b("Local A.wav"), now = b(path.basename(to));
  const stB = { assigned: { 101: was }, found: { ["x:" + was]: { id: 9 } }, cues: { [was]: [{ in: 1 }] }, dur_cache: { [was]: [1, 2, 3] },
                history: { ["f:" + was]: [{ at: 1, kind: "tags" }] } };
  const pairs = published.map((e) => ({ from: SD.keyPath(e.from, rootsB, "win32"), to: SD.keyPath(e.to, rootsB, "win32"), kind: e.kind, size: e.size }));
  assert.ok(F.remapRecords(stB, pairs).changed);
  assert.deepStrictEqual(stB, { assigned: { 101: now }, found: { ["x:" + now]: { id: 9 } }, cues: { [now]: [{ in: 1 }] }, dur_cache: { [now]: [1, 2, 3] },
                                history: { ["f:" + now]: [{ at: 1, kind: "tags" }] } });
});
test("moves: another computer's moves make the records here follow once the cloud client has brought the file; one not here yet waits", async () => {
  await app();
  const oldX = path.join(R1, "Old X.wav"), newX = wav(path.join(R1, "New X.wav"), 1, 410);
  const oldY = path.join(R1, "Old Y.wav"), newY = path.join(R1, "New Y.wav");
  const st = core.STATE;
  st.found["x:" + oldX] = { id: "1", url: "https://soundcloud.com/a/x", title: "X", user: "a", dur: 1 };
  st.found["x:" + oldY] = { id: "2", url: "https://soundcloud.com/a/y", title: "Y", user: "a", dur: 1 };
  (st.history || (st.history = {}))["f:" + oldX] = [{ at: 5, kind: "tags" }];
  const t = Date.now(), size = 44 + 44100 * 2;   // a 1 s WAV of wav()
  const entries = [
    { from: `@${RU1}/Old X.wav`, to: `@${RU1}/New X.wav`, kind: "rename", at: t - 2000, machine: MC, size: fs.statSync(newX).size },
    { from: `@${RU1}/Old Y.wav`, to: `@${RU1}/New Y.wav`, kind: "move", at: t - 1000, machine: MC, size },
    { from: `@${RU1}/Mine.wav`, to: `@${RU1}/Mine 2.wav`, kind: "rename", at: t, machine: MA },   // this computer's own
    { from: "/not/a/key.wav", to: `@${RU1}/x.wav`, kind: "rename", at: t, machine: MC },        // junk
    { from: `@${U2}/Gone.wav`, to: `@${U2}/Gone 2.wav`, kind: "rename", at: t, machine: MC },  // a folder this computer hasn't got
  ];
  const rb = [];   // rekordbox here knows the files by their old paths (the link on)
  core.setRbRenameHook((from, to) => rb.push([from, to]), () => true);
  try {
    assert.deepStrictEqual(syncmusic.applyRemoteMoves(entries), { applied: 1, deferred: 1, skipped: 1 });
    assert.ok(st.found["x:" + newX] && !st.found["x:" + oldX]);
    assert.deepStrictEqual(st.history["f:" + newX], [{ at: 5, kind: "tags" }]);
    assert.ok(st.found["x:" + oldY] && !st.found["x:" + newY], "its file isn't here yet: waits");
    wav(newY, 1, 420);   // the cloud client brings it
    assert.deepStrictEqual(syncmusic.applyRemoteMoves([]), { applied: 1, deferred: 0, skipped: 0 });
    assert.ok(st.found["x:" + newY] && !st.found["x:" + oldY]);
    assert.deepStrictEqual(syncmusic.applyRemoteMoves(entries), { applied: 0, deferred: 0, skipped: 0 }, "read again: nothing twice");
  } finally { require("../dist/rekordbox").init(); }
  assert.deepStrictEqual(rb, [[oldX, newX], [oldY, newY]]);
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, "sync-music.json"), "utf8"));
  assert.ok(saved.applied.length >= 3 && saved.pending.length === 0);
});

test("moves: a rename by letter case only waits until the folder shows the new spelling (macOS and Windows answer to both at once)", async () => {
  await app();
  const low = wav(path.join(R1, "case only.wav"), 1, 430), up = path.join(R1, "Case Only.wav");
  const st = core.STATE;
  st.found["x:" + low] = { id: "3", url: "https://soundcloud.com/a/c", title: "C", user: "a", dur: 1 };
  const e = { from: `@${RU1}/case only.wav`, to: `@${RU1}/Case Only.wav`, kind: "rename", at: Date.now(), machine: MC, size: fs.statSync(low).size };
  assert.deepStrictEqual(syncmusic.applyRemoteMoves([e]), { applied: 0, deferred: 1, skipped: 0 }, "the cloud client hasn't renamed it yet");
  assert.ok(st.found["x:" + low] && !st.found["x:" + up], "the records stay with the name the folder shows");
  fs.renameSync(low, low + ".tmp"); fs.renameSync(low + ".tmp", up);   // the cloud client brings the new spelling
  assert.deepStrictEqual(syncmusic.applyRemoteMoves([]), { applied: 1, deferred: 0, skipped: 0 });
  assert.ok(st.found["x:" + up] && !st.found["x:" + low]);
});

test("a file whose name starts with \"..\" is in its music folder (core.rootOf)", async () => {
  await app();
  assert.strictEqual(core.rootOf(path.join(R1, "..Intro.wav"))?.path, R1);
  assert.strictEqual(core.rootOf(path.join(R1, "...", "x.wav"))?.path, R1);
  assert.strictEqual(core.rootOf(path.join(R1, "..", "x.wav")), null, "the folder around it isn't a music folder");
});

test("moves: the records follow in this computer's spelling: a decomposed name (an old Mac disk's) and, where case doesn't count, other letters", async () => {
  await app();
  const st = core.STATE, t = Date.now();
  // the files here have decomposed names ("o" + combining diaeresis); the keys are NFC
  const oldD = path.join(R1, "Bjo\u0308rk Old.wav"), newD = path.join(R1, "Bjo\u0308rk New.wav");
  wav(oldD, 1, 440);
  st.found["x:" + oldD] = { id: "4", url: "https://soundcloud.com/a/b", title: "B", user: "a", dur: 1 };
  st.assigned[4004] = oldD;
  fs.renameSync(oldD, newD);   // the cloud client brings the other computer's rename
  const entries = [{ from: `@${RU1}/Bj\u00f6rk Old.wav`, to: `@${RU1}/Bj\u00f6rk New.wav`, kind: "rename", at: t, machine: MC, size: fs.statSync(newD).size }];
  // where case doesn't count, the other computer's letters may differ from the ones here
  const oldC = wav(path.join(R1, "kick old.wav"), 1, 450), newC = path.join(R1, "kick new.wav");
  (st.no_sc || (st.no_sc = {}))["x:" + oldC] = true;
  fs.renameSync(oldC, newC);
  entries.push({ from: `@${RU1}/Kick Old.wav`, to: `@${RU1}/Kick New.wav`, kind: "rename", at: t + 1, machine: MC, size: fs.statSync(newC).size });
  assert.deepStrictEqual(syncmusic.applyRemoteMoves(entries), { applied: entries.length, deferred: 0, skipped: 0 });
  assert.ok(st.found["x:" + newD] && !st.found["x:" + oldD], "under the name the scan shows: " + Object.keys(st.found).join(" | "));
  assert.strictEqual(st.assigned[4004], newD);
  assert.ok(st.no_sc["x:" + path.join(R1, "kick new.wav")] && !st.no_sc["x:" + path.join(R1, "Kick New.wav")]);
});
test("moves: a file gone from a cloud music folder keeps its pin and marks a while (another computer's rename may be on its way; the journal then takes them along); forgotten after that, and at once without sync", async () => {
  await app();
  const st = core.STATE;
  const was = wav(path.join(R1, "Held Old.wav"), 1, 430), now = path.join(R1, "Held New.wav");
  const mark = (p) => { pin(203, p); st.by_hand["203"] = true; st.rejected["202"] = [p]; (st.no_sc || (st.no_sc = {}))["x:" + p] = { at: 1 }; core.collDirty(); };
  const marks = () => [st.assigned["203"], !!st.by_hand["203"], st.rejected["202"], !!st.no_sc?.["x:" + (st.assigned["203"] || "-")]];
  mark(was);
  await core.buildView();
  assert.deepStrictEqual(marks(), [was, true, [was], true]);
  // another computer renamed it: the drive takes the old name away before the journal comes
  fs.unlinkSync(was); core.collDirty();
  await core.buildView();
  assert.deepStrictEqual(marks(), [was, true, [was], true], "kept while the move may be on its way");
  // the journal comes with the file: everything follows
  wav(now, 1, 430);
  const r = syncmusic.applyRemoteMoves([{ from: `@${RU1}/Held Old.wav`, to: `@${RU1}/Held New.wav`, kind: "rename", at: Date.now(), machine: MC, size: fs.statSync(now).size }]);
  assert.deepStrictEqual(r, { applied: 1, deferred: 0, skipped: 0 });
  core.collDirty();
  await core.buildView();
  assert.deepStrictEqual(marks(), [now, true, [now], true]);
  // gone for good: forgotten once the hold is over (counted from when this computer saw it gone)
  syncmusic.configure({ holdGoneMs: 200 });
  try {
    fs.unlinkSync(now); core.collDirty();
    await core.buildView();
    assert.deepStrictEqual(marks(), [now, true, [now], true]);
    await sleep(250);
    await core.buildView();
    assert.deepStrictEqual([st.assigned["203"], st.by_hand["203"], st.rejected["202"], st.no_sc?.["x:" + now]], [undefined, undefined, undefined, undefined]);
    // sync off on this computer: as without sync (no other computer moves anything)
    syncmusic.configure({ holdGoneMs: 60_000 });
    const off = wav(path.join(R1, "Held Off.wav"), 1, 440);
    mark(off);
    await core.buildView();
    SYNC_ON = false;
    try {
      fs.unlinkSync(off); core.collDirty();
      await core.buildView();
      assert.deepStrictEqual([st.assigned["203"], st.rejected["202"], st.no_sc?.["x:" + off]], [undefined, undefined, undefined]);
    } finally { SYNC_ON = true; }
    // a folder on this disk only (no other computer has it): at once too
    const local = wav(path.join(R2, "Held Local.wav"), 1, 450);
    mark(local);
    await core.buildView();
    fs.unlinkSync(local); core.collDirty();
    await core.buildView();
    assert.deepStrictEqual([st.assigned["203"], st.rejected["202"]], [undefined, undefined]);
  } finally { syncmusic.configure({ holdGoneMs: 30 * 60_000 }); }
});
test("moves: the ones waiting are tried again only through the engine's queue (never while it is busy), and not at all while sync is off", async () => {
  await app();
  const oldW = path.join(R1, "Old W.wav"), newW = path.join(R1, "New W.wav");
  const st = core.STATE;
  st.found["x:" + oldW] = { id: "7", url: "https://soundcloud.com/a/w", title: "W", user: "a", dur: 1 };
  const size = 44 + 44100 * 2;
  assert.deepStrictEqual(syncmusic.applyRemoteMoves([{ from: `@${RU1}/Old W.wav`, to: `@${RU1}/New W.wav`, kind: "rename", at: Date.now(), machine: MC, size }]),
    { applied: 0, deferred: 1, skipped: 0 });
  QUEUED.length = 0;
  QUEUE_BUSY = true;
  syncmusic.configure({ retryMs: 25 });
  try {
    wav(newW, 1, 430);   // the cloud client brings it, while the queue is busy here
    for (let i = 0; i < 40 && QUEUED.length < 2; i++) await sleep(10);
    assert.ok(QUEUED.length >= 2 && QUEUED.every((x) => x === "busy"), JSON.stringify(QUEUED));
    assert.ok(st.found["x:" + oldW] && !st.found["x:" + newW], "busy: nothing changed outside the queue");
    SYNC_ON = false;
    syncmusic.setSyncProvider(provider);   // sync off: the timer goes
    QUEUED.length = 0; QUEUE_BUSY = false;
    await sleep(120);
    assert.deepStrictEqual(QUEUED, [], "sync off: not tried");
    assert.ok(st.found["x:" + oldW]);
    SYNC_ON = true;
    syncmusic.setSyncProvider(provider);   // on again: tried through the queue, applied
    for (let i = 0; i < 40 && !st.found["x:" + newW]; i++) await sleep(10);
    assert.ok(st.found["x:" + newW] && !st.found["x:" + oldW]);
    assert.ok(QUEUED.length >= 1 && QUEUED.every((x) => x === "ran"));
  } finally { QUEUE_BUSY = false; SYNC_ON = true; syncmusic.configure({ retryMs: 60_000 }); }
});
test("conflict copies of music files: listed, resolved only as the user says, nothing deleted, each with Undo", async () => {
  await app();
  const dir = path.join(R1, "conflicts");
  const song = wav(path.join(dir, "Song.wav"), 1, 500), songC = wav(path.join(dir, "Song (LAPTOP-7's conflicted copy 2026-12-01).wav"), 1.5, 505);
  const beat = wav(path.join(dir, "Beat.wav"), 1, 600), beatC = wav(path.join(dir, "Beat.sync-conflict-20261201-101500-ABCDEF7.wav"), 1.2, 605);
  const pad = wav(path.join(dir, "Pad.wav"), 1, 800), padC = wav(path.join(dir, "Pad_conflict-20261201-101500.wav"), 1, 805);
  wav(path.join(dir, "Tune.wav"), 1, 700); wav(path.join(dir, "Tune (1).wav"), 1, 705);   // Dropbox doesn't name copies so: not one
  core.STATE.found["x:" + songC] = { id: "77", url: "https://soundcloud.com/a/s", title: "S", user: "a", dur: 1 };
  core.collDirty();
  const here = (items) => items.filter((i) => path.dirname(i.path) === dir);
  let r = await http("/api/sync/audio-conflicts");
  assert.deepStrictEqual(here(r.body.items).map((i) => [path.basename(i.path), path.basename(i.original), i.machine_hint, i.root_uid, i.original_exists]), [
    ["Beat.sync-conflict-20261201-101500-ABCDEF7.wav", "Beat.wav", "ABCDEF7", RU1, true],
    ["Pad_conflict-20261201-101500.wav", "Pad.wav", null, RU1, true],
    ["Song (LAPTOP-7's conflicted copy 2026-12-01).wav", "Song.wav", "LAPTOP-7", RU1, true],
  ]);
  const bytes = (p) => fs.readFileSync(p);
  const songCB = bytes(songC), beatB = bytes(beat), beatCB = bytes(beatC);
  freshMoves();
  r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: songC, action: "keep_original" }, { path: beatC, action: "keep_copy" }, { path: padC, action: "keep_both" }] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual([here(r.body.items), r.body.report.errors], [[], []]);
  const q = path.join(DATA, "sync-conflicts", "audio");
  // keep the original: the copy is set aside (never deleted) and its records went to the original
  assert.ok(!fs.existsSync(songC) && bytes(path.join(q, path.basename(songC))).equals(songCB) && fs.existsSync(song));
  assert.ok(core.STATE.found["x:" + song] && !core.STATE.found["x:" + songC]);
  // keep the copy: the original is set aside, the copy has its name
  assert.ok(!fs.existsSync(beatC) && bytes(beat).equals(beatCB) && bytes(path.join(q, "Beat.wav")).equals(beatB));
  // keep both: both stay, and the pair is not asked about again
  assert.ok(fs.existsSync(pad) && fs.existsSync(padC));
  syncmusic.flushMoves();   // the copy that took the name went out (the other computers drop their probe of the file)
  assert.ok(published.some((e) => e.from === `@${RU1}/conflicts/${path.basename(beatC)}` && e.to === `@${RU1}/conflicts/Beat.wav` && e.kind === "convert"), JSON.stringify(published));
  const [refSong, refBeat] = r.body.report.undo;
  r = await http("/api/undo", { refs: [refBeat] });
  assert.strictEqual(r.body.undo_report.done, 1, JSON.stringify(r.body.undo_report));
  assert.ok(bytes(beat).equals(beatB) && bytes(beatC).equals(beatCB));
  r = await http("/api/undo", { refs: [refSong] });
  assert.strictEqual(r.body.undo_report.done, 1, JSON.stringify(r.body.undo_report));
  assert.ok(bytes(songC).equals(songCB) && core.STATE.found["x:" + songC] && !core.STATE.found["x:" + song]);
  // a copy kept "both" of that changed since is a new question
  fs.appendFileSync(padC, Buffer.alloc(10));
  core.collDirty();
  r = await http("/api/sync/audio-conflicts");
  assert.deepStrictEqual(here(r.body.items).map((i) => path.basename(i.path)).sort(), [path.basename(beatC), path.basename(padC), path.basename(songC)].sort());
  // Undo of "keep the copy" after the file changed again (another computer): asked first
  r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: beatC, action: "keep_copy" }] });
  const ref = r.body.report.undo[0];
  fs.appendFileSync(beat, Buffer.alloc(10));
  r = await http("/api/undo", { refs: [ref] });
  assert.deepStrictEqual([r.body.undo_report.done, r.body.undo_report.changed], [0, [{ key: ref.key, at: ref.at, name: "Beat.wav" }]]);
  r = await http("/api/undo", { refs: [ref], confirm_changed: true });
  assert.strictEqual(r.body.undo_report.done, 1, JSON.stringify(r.body.undo_report));
  assert.ok(bytes(beat).equals(beatB) && fs.existsSync(beatC));
});
test("conflict copies on Windows: a file another program holds (EBUSY) stays as it is and is reported; the others go on", async () => {
  await app();
  const dir = path.join(R1, "busy");
  const kick = wav(path.join(dir, "Kick.wav"), 1, 1500), kickC = wav(path.join(dir, "Kick (Jan's conflicted copy).wav"), 1, 1505);
  wav(path.join(dir, "Snare.wav"), 1, 1600);
  const snareC = wav(path.join(dir, "Snare (Jan's conflicted copy).wav"), 1, 1605);
  core.collDirty();
  const orig = fs.renameSync;
  fs.renameSync = function (a, b) {
    if (a === kickC) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${a}'`), { code: "EBUSY" });
    return orig.call(this, a, b);
  };
  let r;
  try { r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: kickC, action: "keep_original" }, { path: snareC, action: "keep_original" }] }); }
  finally { fs.renameSync = orig; }
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual([r.body.report.errors.length, r.body.report.undo.length], [1, 1]);
  assert.ok(fs.existsSync(kickC) && fs.existsSync(kick) && !fs.existsSync(snareC));
  assert.deepStrictEqual(r.body.items.filter((i) => path.dirname(i.path) === dir).map((i) => path.basename(i.path)), ["Kick (Jan's conflicted copy).wav"]);
});
test("conflict copies: a file only in the cloud is never moved out (conflict_cloud_only); across drives the move is a copy off the app's thread, and a file that changes meanwhile stays", async () => {
  await app();
  const dir = path.join(R1, "cloudonly"), q = path.join(DATA, "sync-conflicts", "audio");
  const hat = wav(path.join(dir, "Hat.wav"), 1, 1700), hatC = wav(path.join(dir, "Hat (Jan's conflicted copy).wav"), 1, 1705);
  const tom = wav(path.join(dir, "Tom.wav"), 1, 1800), tomC = wav(path.join(dir, "Tom (Jan's conflicted copy).wav"), 1, 1805);
  core.collDirty();
  const bytes = (p) => fs.readFileSync(p);
  const hatCB = bytes(hatC);
  ONLINE.add(hatC); ONLINE.add(tom);   // the copy to set aside, the original to set aside: only in the cloud
  let r;
  try { r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: hatC, action: "keep_original" }, { path: tomC, action: "keep_copy" }] }); }
  finally { ONLINE.delete(hatC); ONLINE.delete(tom); }
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual(r.body.report.error_items.map((e) => e.code), ["conflict_cloud_only", "conflict_cloud_only"]);
  assert.ok([hat, hatC, tom, tomC].every((p) => fs.existsSync(p)), "nothing moved");
  // the music folder on another drive than DJ HQ's data: a copy (async), never copyFileSync
  let ops = trackOps(q);
  ops.exdevFrom(dir);
  try { r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: hatC, action: "keep_original" }] }); } finally { ops.restore(); }
  assert.deepStrictEqual(r.body.report.errors, []);
  assert.ok(!fs.existsSync(hatC) && bytes(path.join(q, path.basename(hatC))).equals(hatCB));
  assert.ok(ops.log.some(([op, , to]) => op === "copyFile" && to.endsWith(".tmp.wav")) && !ops.log.some(([op]) => op === "copy"), JSON.stringify(ops.log));
  // a newer version arriving while it is copied: it stays where it is, nothing set aside, no temp file
  ops = trackOps(q);
  ops.exdevFrom(dir);
  const copyFile = fs.promises.copyFile;
  fs.promises.copyFile = async function (a, b, ...rest) { const res = await copyFile.call(this, a, b, ...rest); if (a === tomC) fs.appendFileSync(tomC, Buffer.alloc(100)); return res; };
  try { r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: tomC, action: "keep_original" }] }); }
  finally { fs.promises.copyFile = copyFile; ops.restore(); }
  assert.deepStrictEqual(r.body.report.error_items.map((e) => e.code), ["conflict_changed"]);
  assert.ok(fs.existsSync(tomC) && fs.existsSync(tom) && !fs.existsSync(path.join(q, path.basename(tomC))));
  assert.ok(!fs.readdirSync(q).some((n) => n.includes(".tmp.")), "no temp file left");
});
test("conflict copies: keeping the copy never replaces an original that came (back) since the list: refused (conflict_changed), or the earlier one set beside it (conflict_original_back)", async () => {
  await app();
  const dir = path.join(R1, "race"), q = path.join(DATA, "sync-conflicts", "audio"), locks = path.join(SYNCDIR, "locks");
  const bytes = (p) => fs.readFileSync(p);
  const clapC = wav(path.join(dir, "Clap (Jan's conflicted copy).wav"), 1, 1900), clap = path.join(dir, "Clap.wav");   // no original (yet)
  core.collDirty();
  // the cloud client brings the original while the folder's lease is being taken
  const rename = fs.promises.rename, renameSync = fs.renameSync, linkSync = fs.linkSync;
  const bring = (to) => { if (path.resolve(String(to)).startsWith(locks + path.sep) && !fs.existsSync(clap)) wav(clap, 1.2, 1950); };
  fs.promises.rename = async function (a, b) { const res = await rename.call(this, a, b); bring(b); return res; };
  fs.renameSync = function (a, b) { const res = renameSync.call(this, a, b); bring(b); return res; };
  let r;
  try { r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: clapC, action: "keep_copy" }] }); }
  finally { fs.promises.rename = rename; fs.renameSync = renameSync; }
  assert.deepStrictEqual(r.body.report.error_items.map((e) => e.code), ["conflict_changed"], JSON.stringify(r.body.report));
  assert.ok(fs.existsSync(clap) && fs.existsSync(clapC) && !bytes(clap).equals(bytes(clapC)), "both stay as they are");
  // set aside, and back again before the copy takes the name: the earlier one goes beside it
  const snare = wav(path.join(dir, "Snare.wav"), 1, 2000), snareC = wav(path.join(dir, "Snare (Jan's conflicted copy).wav"), 1, 2005);
  core.collDirty();
  const snareB = bytes(snare), snareCB = bytes(snareC);
  // (moved by a link and then the old name removed: it comes back once that name is gone)
  const unlinkSync = fs.unlinkSync;
  let aside = false;
  fs.linkSync = function (a, b) { const res = linkSync.call(this, a, b); if (a === snare && path.resolve(b).startsWith(q + path.sep)) aside = true; return res; };
  fs.unlinkSync = function (p) { const res = unlinkSync.call(this, p); if (aside && p === snare) { aside = false; wav(snare, 1.3, 2100); } return res; };
  try { r = await http("/api/sync/audio-conflicts/resolve", { items: [{ path: snareC, action: "keep_copy" }] }); }
  finally { fs.linkSync = linkSync; fs.unlinkSync = unlinkSync; }
  assert.deepStrictEqual(r.body.report.error_items.map((e) => [e.code, e.vars && e.vars.kept]), [["conflict_original_back", "Snare (2).wav"]]);
  assert.ok(bytes(snareC).equals(snareCB), "the copy stays as it was");
  assert.ok(bytes(path.join(dir, "Snare (2).wav")).equals(snareB), "the earlier original is beside it");
  assert.ok(!bytes(snare).equals(snareB) && !bytes(snare).equals(snareCB), "the one that came back stays");
});
test("downloads → cloud music folder: the file goes in whole (a temp name next to it, then renamed), from another drive too", async () => {
  await app();
  core.STATE.settings.aiff_auto = false;
  const one = wav(path.join(DL, "Download One.wav"), 1, 1000), two = wav(path.join(DL, "Download Two.wav"), 1, 1100);
  const mt = new Date("2026-01-02T03:04:05Z");
  fs.utimesSync(two, mt, mt);
  freshMoves();
  const ops = trackOps(R1);
  let r1, r2;
  try {
    r1 = await http("/api/inbox-move", { file: "Download One.wav", dest: R1 });
    ops.exdevFrom(DL);   // the downloads folder on another drive: the rename fails, a copy goes in
    r2 = await http("/api/inbox-move", { file: "Download Two.wav", dest: R1 });
  } finally { ops.restore(); }
  assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
  assert.strictEqual(r2.status, 200, JSON.stringify(r2.body));
  const o1 = path.join(R1, "Download One.wav"), o2 = path.join(R1, "Download Two.wav");
  assert.ok(fs.existsSync(o1) && fs.existsSync(o2) && !fs.existsSync(one) && !fs.existsSync(two));
  assert.strictEqual(Math.floor(fs.statSync(o2).mtimeMs / 1000), Math.floor(mt.getTime() / 1000), "the file's time is kept");
  for (const p of [o1, o2]) assert.deepStrictEqual(ops.log.filter((o) => o[2] === p).map((o) => o[0]), ["rename"], "only ever renamed into place: " + JSON.stringify(ops.log));
  assert.ok(ops.log.some(([op, , to]) => op === "copy" && to === o2 + ".tmp.wav"), JSON.stringify(ops.log));
  assert.ok(!fs.readdirSync(R1).some((n) => n.includes(".tmp.")), "no temp file left");
  syncmusic.flushMoves();
  assert.deepStrictEqual(published, [], "a file coming into the collection is no move of a shared file");
});
test("downloads → cloud music folder with WAV to AIFF on: only the finished AIFF ever enters the folder", async () => {
  if (!HAS_FFMPEG) return skip("no ffmpeg here");
  await app();
  const three = wav(path.join(DL, "Download Three.wav"), 1, 1200);
  core.STATE.settings.aiff_auto = true;
  const ops = trackOps(R1);
  let r;
  try { r = await http("/api/inbox-move", { file: "Download Three.wav", dest: R1 }); }
  finally { ops.restore(); core.STATE.settings.aiff_auto = false; }
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const aif = path.join(R1, "Download Three.aif"), wavIn = path.join(R1, "Download Three.wav");
  assert.ok(fs.existsSync(aif) && !fs.existsSync(wavIn) && !fs.existsSync(three), JSON.stringify(r.body.move_report));
  assert.ok(!ops.log.some((o) => o[2] === wavIn), "the WAV never came into the folder: " + JSON.stringify(ops.log));
  assert.deepStrictEqual(ops.log.filter((o) => o[2] === aif).map((o) => o[0]), ["rename"]);
  assert.deepStrictEqual(r.body.move_report.aiff_kept, []);
});
test("Undo of a change to a file in a cloud music folder that changed since asks first (undo_file_changed), then goes ahead when confirmed", async () => {
  await app();
  const four = wav(path.join(DL, "Download Four.wav"), 1, 1300);
  let r = await http("/api/inbox-move", { file: "Download Four.wav", dest: R1 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const ref = r.body.move_report.undo[0], at = path.join(R1, "Download Four.wav");
  fs.appendFileSync(at, Buffer.alloc(100));   // another computer changed it (the cloud client brought its version)
  r = await http("/api/undo", { refs: [ref] });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.body.undo_report.done, r.body.undo_report.changed], [0, [{ key: ref.key, at: ref.at, name: "Download Four.wav" }]]);
  assert.ok(fs.existsSync(at), "nothing undone without the answer");
  r = await http("/api/undo", { refs: [ref], confirm_changed: true });
  assert.strictEqual(r.body.undo_report.done, 1, JSON.stringify(r.body.undo_report));
  assert.ok(!fs.existsSync(at) && fs.existsSync(four));
  // a folder on this disk only: no question
  wav(path.join(DL, "Download Five.wav"), 1, 1400);
  r = await http("/api/inbox-move", { file: "Download Five.wav", dest: R2 });
  fs.appendFileSync(path.join(R2, "Download Five.wav"), Buffer.alloc(100));
  r = await http("/api/undo", { refs: r.body.move_report.undo });
  assert.deepStrictEqual([r.body.undo_report.done, r.body.undo_report.changed], [1, undefined]);
});
test("a file the cloud client takes away while its folder is scanned (before its stat, or before its probe) is left out, and the views still come; any other trouble with a file still stops the scan", async () => {
  await app();
  const dir = path.join(R1, "Vanishing");
  const stays = wav(path.join(dir, "Stays.wav"), 1, 1500), early = wav(path.join(dir, "Gone Early.wav"), 1, 1600), late = wav(path.join(dir, "Gone Late.wav"), 1, 1700);
  const orig = fs.statSync, looks = new Map();
  // deleted just before DJ HQ's first look at it (the listing's stat) or its second (the probe's)
  fs.statSync = function (p, ...a) {
    const k = typeof p === "string" ? path.resolve(p) : p, n = (looks.get(k) || 0) + 1;
    looks.set(k, n);
    if ((k === early && n === 1) || (k === late && n === 2)) fs.unlinkSync(k);
    return orig.call(this, p, ...a);
  };
  let files;
  try { core.collDirty(); files = await core.collectionFiles(); }
  finally { fs.statSync = orig; }
  const listed = new Set(files.map((f) => f.path));
  assert.deepStrictEqual([stays, early, late].map((p) => listed.has(p)), [true, false, false]);
  assert.deepStrictEqual([early, late].map((p) => p in core.STATE.dur_cache), [false, false], "nothing kept of them");
  const r = await http("/api/collection/view", {});
  assert.strictEqual(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  // a file that is there but can't be looked at now: the scan stops (a file left out would lose its pins)
  fs.statSync = function (p, ...a) {
    if (typeof p === "string" && path.resolve(p) === stays) throw Object.assign(new Error(`EACCES: permission denied, stat '${p}'`), { code: "EACCES" });
    return orig.call(this, p, ...a);
  };
  try { core.collDirty(); await assert.rejects(core.collectionFiles(), (e) => e.code === "EACCES"); }
  finally { fs.statSync = orig; }
  fs.rmSync(dir, { recursive: true, force: true });
  core.collDirty();
});

(async () => {
  let passed = 0, failed = 0, skipped = 0;
  for (const [name, fn] of tests) {
    try {
      const r = await fn();
      if (r && r.skip) { skipped++; console.log(`skip ${name} (${r.skip})`); }
      else { passed++; console.log("ok   " + name); }
    } catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  try { if (SERVER) SERVER.close(); } catch {}
  try { require("../dist/watch").stop(); } catch {}   // Windows: an open watch keeps the folder
  try { core.shutdown(); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch { console.log("(temp folder left: " + TMP + ")"); }
  console.log(`\n${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}`);
  process.exit(failed ? 1 : 0);
})();
