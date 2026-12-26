/* Offline checks of Find all on the Collection page (findAll, findTrack and the row's `look` in
 * src/core.ts): a sure SoundCloud hit under a weak playlist candidate, the kinds of what is left to decide
 * (pick, playlist, none), the order of a capped run, an edited name, a renamed file, a deleted file, and the
 * saved answer Find opens with.
 *
 *   npm run test:find
 *
 * The state is a fresh one in a temp folder; the collection is tone WAVs written there (durations from
 * ffprobe: the checks are skipped without it). Nothing is fetched: globalThis.fetch is a stand-in that
 * answers SoundCloud's search from made-up results (and refuses anything else); the client_id is "test". */
const assert = require("assert");
const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");

let failed = 0, passed = 0;
const pending = [];
const test = (name, fn) => pending.push([name, fn]);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-find-"));
core.init(tmp, false);
const HAS_FFPROBE = (() => { try { return cp.spawnSync(core.FFPROBE, ["-version"], { stdio: "ignore" }).status === 0; } catch { return false; } })();

/** a mono 16-bit PCM WAV of a tone, 44.1 kHz */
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

// ---------------- the made-up SoundCloud ----------------

/** query (as the app sends it) -> the tracks api-v2 answers; a query not listed gets none; `boom`: an error */
const SC = { answers: {}, calls: [], boom: new Set(), hold: null };
const apiTrack = (id, user, title, secs) => ({ kind: "track", id, title, full_duration: secs * 1000, permalink_url: `https://soundcloud.com/${user.toLowerCase().replace(/\W+/g, "-")}/t${id}`, user: { username: user } });
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = new URL(url);
  if (u.hostname !== "api-v2.soundcloud.com") throw new Error("a test must not reach " + u.hostname);
  const q = u.searchParams.get("q") || "";
  SC.calls.push(q);
  if (SC.hold) await SC.hold(q);
  if (SC.boom.has(q)) return new Response("{}", { status: 500 });
  return new Response(JSON.stringify({ collection: SC.answers[q] || [] }), { status: 200, headers: { "content-type": "application/json" } });
};

/** two uploads of one track with the same name: neither is a sure hit */
const twins = (id, user, title, secs) => [apiTrack(id, user, title, secs), apiTrack(id + 1000, user + " Fans", `${user} - ${title}`, secs + 1)];
const pltrack = (id, title, user, secs) => core.trackFromApi({ id, title, full_duration: secs * 1000, permalink_url: `https://soundcloud.com/${user.toLowerCase().replace(/\W+/g, "-")}/p${id}`, user: { username: user } }, 0);

// ---------------- the world ----------------

const COLL = path.join(tmp, "music");
const st = core.STATE;
st.client_id = "test";
st.settings = { ...(st.settings || {}), bandcamp: false };
const LANTERN = pltrack(1, "Lantern Hill", "Kest Roe", 31);
const GLASS_DUB = pltrack(2, "Glasshouse (Dub Collective Version)", "Mira Vale", 200);
st.libraries = [
  { id: "lib1", uid: "a1b2c3d4e5f60718", dir: "", url: "https://soundcloud.com/test/sets/one", playlist: { title: "One", url: "", tracks: [LANTERN, GLASS_DUB] } },
  { id: "lib2", uid: "b1b2c3d4e5f60719", dir: "", url: "https://soundcloud.com/test/sets/two", playlist: { title: "Two", url: "", tracks: [pltrack(9, "Nobody - Nothing Here", "Nobody", 99)] } },
];
st.active = "lib1";

const F = {
  sure: "Mira Vale - Glasshouse.wav",       // a sure SoundCloud hit; a weak playlist track is listed above it
  pick: "Orla Finch - Tidepool.wav",        // plausible, but not the right length: the user picks
  list: "Kest Roe - Lantern Hill.wav",      // the playlist has it (the user said "not this file" once, so it is not matched)
  none: "Zed Quarry - Brick Dust.wav",      // SoundCloud has nothing
  boom: "Boom Bap - Dead Channel.wav",      // the search fails
};
const P = (k) => path.join(COLL, F[k]);
const row = async (k) => (await core.collectionView()).files.find((f) => f.path === P(k));
const rowAt = async (p) => (await core.collectionView()).files.find((f) => f.path === p);

async function world() {
  for (const k of Object.keys(F)) wav(P(k), 30, 300 + Object.keys(F).indexOf(k) * 40);
  await core.collectionOp({ op: "add_root", dir: COLL, subfolders: true });
  core.collDirty();
  st.rejected["1"] = [P("list")];
  SC.answers = {
    "Mira Vale Glasshouse": [apiTrack(101, "Mira Vale", "Glasshouse", 30)],
    "Orla Finch Tidepool": twins(102, "Orla Finch", "Tidepool", 95),
  };
  SC.boom = new Set(["Boom Bap Dead Channel"]);
  core.saveState();
}
const skipNoProbe = () => HAS_FFPROBE ? null : "no ffprobe here";

test("the world: the made-up files are in no playlist, and the weak playlist track is a candidate", async () => {
  await world();
  const rows = (await core.collectionView()).files;
  for (const k of Object.keys(F)) assert.ok(rows.some((r) => r.path === P(k) && r.unmatched && r.look === null), k);
});

test("Find all: a sure SoundCloud hit below a weak playlist candidate is found; the others are kept for their rows", async () => {
  const r = (await core.findAll()).find_report;
  assert.deepStrictEqual([r.found, r.in_playlist, r.unsure, r.none, r.left], [1, 1, 1, 1, 1], JSON.stringify(r));
  assert.strictEqual(r.errors.length, 1);
  assert.ok(st.found["x:" + P("sure")] && st.found["x:" + P("sure")].id === "101", JSON.stringify(st.found));
  assert.strictEqual(st.found["x:" + P("pick")], undefined);
  // the weak playlist track was really in the list, above the SoundCloud one (the old order)
  const ids = st.sc_look["x:" + P("sure")].c.map((c) => c.id);
  assert.ok(ids.includes("2") && ids.includes("101"), ids.join());
});

test("what each file is left with: kind, count, best; none for an error", async () => {
  const look = async (k) => (await row(k)).look;
  assert.strictEqual(await look("sure"), null, "found: no look");
  assert.deepStrictEqual(await look("pick"), { kind: "pick", n: 2, best: "Orla Finch - Tidepool" });
  const l = await look("list");
  assert.ok(l && l.kind === "playlist" && l.n >= 1 && l.best === "Kest Roe - Lantern Hill", JSON.stringify(l));
  assert.deepStrictEqual(await look("none"), { kind: "none", n: 0, best: "" });
  assert.strictEqual(await look("boom"), null, "an error leaves no record");
  assert.strictEqual(st.sc_look["x:" + P("boom")], undefined);
  assert.ok(st.sc_look["x:" + P("pick")].c.length <= core.LOOK_KEEP);
  assert.ok(st.sc_look["x:" + P("pick")].c.every((c) => !("in_playlist" in c)), "the place in the playlist is worked out when read");
});

test("a file marked as not on SoundCloud, or in a playlist, has no look", async () => {
  await core.setNoSc({ file: P("none"), on: true });
  assert.strictEqual((await row("none")).look, null);
  await core.setNoSc({ file: P("none"), on: false });
  assert.strictEqual((await row("none")).look.kind, "none");
});

test("saved candidates of another active playlist are not in-playlist ones", async () => {
  st.active = "lib2";
  try {
    const l = (await row("list")).look;
    assert.strictEqual(l.kind, "pick", JSON.stringify(l));
    const r = await core.findTrack({ file: P("list") });
    assert.ok(r.saved && r.candidates.every((c) => c.in_playlist === null), JSON.stringify(r.candidates));
  } finally { st.active = "lib1"; }
  assert.strictEqual((await row("list")).look.kind, "playlist");
});

test("Find opens with the saved answer, with the place in the playlist worked out now; Search asks SoundCloud", async () => {
  const before = SC.calls.length;
  const r = await core.findTrack({ file: P("pick") });
  assert.strictEqual(SC.calls.length, before, "no request for a saved answer");
  assert.ok(r.saved && r.sc_searched === true);
  assert.deepStrictEqual(r.candidates.map((c) => c.id).sort(), ["102", "1102"]);
  assert.ok(r.candidates.every((c) => c.in_playlist === null));
  // the track is in the playlist now: the saved answer says so
  st.libraries[0].playlist.tracks.push(pltrack(102, "Tidepool", "Orla Finch", 95));
  try {
    const again = await core.findTrack({ file: P("pick") });
    assert.strictEqual(again.candidates.find((c) => c.id === "102").in_playlist, 3);
  } finally { st.libraries[0].playlist.tracks.pop(); }
  // the dialog sends the artist and the title as typed in the row: the same query
  assert.ok((await core.findTrack({ file: P("pick"), q: "Orla Finch Tidepool" })).saved);
  // Search (broad) and another query go to SoundCloud
  const live = await core.findTrack({ file: P("pick"), broad: true });
  assert.ok(!live.saved && SC.calls.length > before);
  const other = SC.calls.length;
  assert.ok(!(await core.findTrack({ file: P("pick"), q: "Orla Finch Something Else" })).saved && SC.calls.length > other);
  // nothing plausible saved: the dialog searches
  const n = SC.calls.length;
  assert.ok(!(await core.findTrack({ file: P("none") })).saved && SC.calls.length > n);
});

test("an edited name invalidates the record, and Find searches live", async () => {
  const key = "x:" + P("pick");
  st.edits[key] = { artist: "Orla Finch", title: "Tidepool Reprise" };
  try {
    assert.strictEqual((await row("pick")).look, null);
    const n = SC.calls.length;
    assert.ok(!(await core.findTrack({ file: P("pick") })).saved && SC.calls.length > n);
  } finally { delete st.edits[key]; }
  assert.strictEqual((await row("pick")).look.kind, "pick");
});

test("the record follows a moved file, and goes with a deleted one", async () => {
  const from = P("pick"), to = path.join(COLL, "Sorted", F.pick);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  core.collDirty();
  const r = await rowAt(to);
  assert.ok(r && r.look && r.look.kind === "pick", JSON.stringify(r && r.look));
  assert.ok(st.sc_look["x:" + to] && !st.sc_look["x:" + from]);
  // a deleted file: the record goes, and Undo of the delete brings it back
  const snapBefore = JSON.stringify(st.sc_look["x:" + to]);
  const v = await core.deleteFiles({ files: [to] });
  assert.strictEqual(v.delete_report.done, 1, JSON.stringify(v.delete_report));
  assert.strictEqual(st.sc_look["x:" + to], undefined);
  await core.historyUndo({ refs: v.delete_report.undo });
  assert.strictEqual(JSON.stringify(st.sc_look["x:" + to]), snapBefore);
  fs.renameSync(to, from);
  core.collDirty();
  assert.strictEqual((await row("pick")).look.kind, "pick");
});

test("a record of a file that is gone is pruned by the next view", async () => {
  const ghost = path.join(COLL, "Ghost - Gone.wav");
  st.sc_look["x:" + ghost] = { at: 1, q: "Ghost Gone", c: [] };
  await core.collectionView();
  await core.buildView();
  assert.strictEqual(st.sc_look["x:" + ghost], undefined);
});

test("a damaged record is ignored, never thrown at", async () => {
  const key = "x:" + P("none");
  const was = st.sc_look[key];
  st.sc_look[key] = { at: 1, q: was.q, c: [null, { id: "x" }, 5] };
  try { assert.strictEqual((await row("none")).look.kind, "none"); }
  finally { st.sc_look[key] = was; }
});

test("a run over more files than it takes looks up the files without a record first, then the oldest", async () => {
  const cap = core.matchInternals.FIND_ALL;
  await core.setNoSc({ file: P("boom"), on: true });   // its search fails: it would be first in line every time
  // a fresh world: five files, every one with a made-up answer so each ends as "pick"
  const dir = path.join(tmp, "cap");
  const names = ["Ana Rowe - One", "Ben Rowe - Two", "Cy Rowe - Three", "Dee Rowe - Four", "Eli Rowe - Five"];
  for (const n of names) {
    wav(path.join(dir, n + ".wav"), 30, 500);
    const [a, t] = n.split(" - ");
    SC.answers[`${a} ${t}`] = twins(200 + names.indexOf(n), a, t, 90);
  }
  await core.collectionOp({ op: "add_root", dir, subfolders: true });
  core.collDirty();
  const mine = (names_) => names_.map((n) => path.join(dir, n + ".wav"));
  const at = (n) => st.sc_look["x:" + path.join(dir, n + ".wav")]?.at;
  // the others are looked up already (a past run), so only the five have no record; two of them run
  await core.findAll();
  const all = mine(names);
  assert.ok(all.every((p) => st.sc_look["x:" + p]));
  // age them: One oldest ... Five newest; two files are renamed in the query's eyes (no valid record)
  names.forEach((n, i) => { st.sc_look["x:" + path.join(dir, n + ".wav")].at = 1000 + i; });
  st.edits["x:" + path.join(dir, names[3] + ".wav")] = { artist: "Dee Rowe", title: "Four (Edit)" };
  SC.answers["Dee Rowe Four (Edit)"] = twins(300, "Dee Rowe", "Four (Edit)", 90);
  const outside = Object.entries(st.sc_look).filter(([k]) => !k.startsWith("x:" + dir)).map(([k, v]) => [k, v.at]);
  for (const [k] of outside) st.sc_look[k].at = 5000;   // the first world's files are the newest
  cap.cap = 2;
  try {
    SC.calls.length = 0;
    const r = (await core.findAll()).find_report;
    // Four has no valid record: first. Then the oldest of the rest: One
    assert.deepStrictEqual(SC.calls, ["Dee Rowe Four", "Dee Rowe Four (Edit)", "Ana Rowe One"], JSON.stringify(SC.calls));   // (a bracket makes two queries)
    assert.strictEqual(r.left, 0, "every file has a record again");
    // the next run takes the oldest again: Two, Three
    SC.calls.length = 0;
    await core.findAll();
    assert.deepStrictEqual(SC.calls.sort(), ["Ben Rowe Two", "Cy Rowe Three"].sort(), JSON.stringify(SC.calls));
    assert.ok(at(names[0]) > 1000 && at(names[1]) > 1000);
  } finally { cap.cap = 300; }
});

test("left counts the files that still have no record after the run", async () => {
  const cap = core.matchInternals.FIND_ALL;
  const dir = path.join(tmp, "left");
  for (const n of ["Fay Lane - Alpha", "Gus Lane - Beta", "Hal Lane - Gamma"]) wav(path.join(dir, n + ".wav"), 30, 520);
  await core.collectionOp({ op: "add_root", dir, subfolders: true });
  core.collDirty();
  cap.cap = 1;
  try {
    // the older files are looked up already, so the three new ones come first
    for (const k of Object.keys(st.sc_look)) if (!k.startsWith("x:" + dir)) st.sc_look[k].at = 9000;
    const r = (await core.findAll()).find_report;
    assert.strictEqual(r.left, 2, JSON.stringify(r));
  } finally { cap.cap = 300; }
});

test("Find all works in the whole collection: no playlist is open, and the file's sure hit is kept", async () => {
  const dir = path.join(tmp, "whole");
  const name = "Ima Whole - Everything Here.wav";
  wav(path.join(dir, name), 30, 610);
  await core.collectionOp({ op: "add_root", dir, subfolders: true });
  core.collDirty();
  SC.answers["Ima Whole Everything Here"] = [apiTrack(777, "Ima Whole", "Everything Here", 30)];
  const was = st.active;
  st.active = core.ALL_ID;   // the whole collection chosen in the sidebar
  try {
    assert.strictEqual(core.activeLib(), null);
    const r = (await core.findAll()).find_report;
    assert.ok(r.found >= 1, JSON.stringify(r));
    assert.strictEqual(st.found["x:" + path.join(dir, name)].id, "777");
  } finally { st.active = was; }
});

/** `n` files of their own folder, the only open ones: every other file is marked as not on SoundCloud */
async function onlyOpen(folder, n, secs = 30) {
  const dir = path.join(tmp, folder);
  const files = Array.from({ length: n }, (_, i) => wav(path.join(dir, `${folder} Artist - Song ${String(i + 1).padStart(3, "0")}.wav`), secs, 700));
  await core.collectionOp({ op: "add_root", dir, subfolders: true });
  core.collDirty();
  for (const r of (await core.collectionView()).files)
    if (!r.path.startsWith(dir + path.sep)) (st.no_sc || (st.no_sc = {}))["x:" + r.path] = 1;
  SC.calls = [];
  return files;
}
const queries = (files) => files.map((p) => path.basename(p, ".wav").replace(" -", ""));

test("Find all with named files asks for exactly the open ones of them, in that order, without the cap", async () => {
  const files = await onlyOpen("named", 400, 1);
  const cap = core.matchInternals.FIND_ALL;
  cap.cap = 2;
  try {
    const picked = [files[7], files[3], files[250], files[11], files[399]];
    st.found = { ...st.found, ["x:" + files[3]]: { id: "5", url: "u", title: "t", user: "u", dur: 1 } };
    const r = (await core.findAll({ files: [...picked, path.join(tmp, "nowhere.wav")] })).find_report;
    const want = queries([picked[0], picked[2], picked[3], picked[4]]);
    assert.deepStrictEqual(SC.calls, want);
    assert.deepStrictEqual([r.total, r.looked, r.stopped], [4, 4, null], JSON.stringify(r));
  } finally { cap.cap = 300; }
});

test("Stop ends the run after the file it is on; what was found so far stays", async () => {
  const files = await onlyOpen("stop", 5);
  SC.hold = async () => { if (SC.calls.length === 2) core.stopFindAll(); };
  try {
    const r = (await core.findAll({ files })).find_report;
    assert.deepStrictEqual([r.total, r.looked, r.stopped, r.none, SC.calls.length], [5, 2, "user", 2, 2], JSON.stringify(r));
    assert.ok(st.sc_look["x:" + files[0]] && st.sc_look["x:" + files[1]] && !st.sc_look["x:" + files[2]]);
  } finally { SC.hold = null; }
});

test("three network failures in a row end the run", async () => {
  const files = await onlyOpen("offline", 6);
  SC.boom = new Set(queries(files.slice(1)));
  try {
    const r = (await core.findAll({ files })).find_report;
    assert.deepStrictEqual([r.total, r.looked, r.stopped, r.errors.length], [6, 1, "offline", 3], JSON.stringify(r));
  } finally { SC.boom = new Set(); }
});

test("a second search is refused while one runs, the queue is free while SoundCloud answers, and a settled file's answer is dropped", async () => {
  const files = await onlyOpen("queue", 2);
  let release, queued = 0, inTurn = false;
  const gate = new Promise((r) => { release = r; });
  SC.answers[queries(files)[0]] = [apiTrack(900, "queue Artist", "Song 001", 30)];
  SC.hold = () => gate;
  let queue = Promise.resolve();
  const enqueue = (fn) => { const r = queue.then(async () => { queued++; inTurn = true; try { return await fn(); } finally { inTurn = false; } }); queue = r.catch(() => {}); return r; };
  try {
    const run = core.findAll({ files }, enqueue);
    while (!SC.calls.length) await new Promise((r) => setTimeout(r, 10));
    await assert.rejects(core.findAll({ files }), (e) => e.code === "find_running");
    // another request gets its turn while the search waits, and settles the file
    await enqueue(async () => { assert.ok(core.FIND_RUN.running); st.no_sc["x:" + files[0]] = 1; });
    release();
    const r = (await run).find_report;
    assert.deepStrictEqual([r.found, r.looked], [0, 2], JSON.stringify(r));
    assert.ok(!st.found["x:" + files[0]] && !st.sc_look["x:" + files[0]], "the answer for a settled file is dropped");
    assert.ok(queued >= 4 && !inTurn && !core.FIND_RUN.running);
  } finally { SC.hold = null; release(); }
});

test("the saved records are local: state sync and the configuration file carry none", () => {
  const sync = fs.readFileSync(path.join(__dirname, "..", "src", "syncdocs.ts"), "utf8");
  assert.ok(!/sc_look/.test(sync));
  assert.ok(!/sc_look/.test(fs.readFileSync(path.join(__dirname, "..", "src", "config.ts"), "utf8")));
});

(async () => {
  for (const [name, fn] of pending) {
    const skip = skipNoProbe();
    if (skip) { console.log("skip " + name + " (" + skip + ")"); continue; }
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  globalThis.fetch = realFetch;
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
