/* Offline checks of the library auto-matcher and its Check file doubts (matchFiles in src/core.ts),
 * of a Free DL's file in the downloads folder (noteDownload, inboxView, the auto-move), and of the id an
 * every-file run carries for its report (claimTagRun).
 *
 *   npm run test:match
 *
 * The state is a fresh one in a temp folder. The matcher checks use made-up records; the
 * downloads checks write tone WAVs into temp folders (durations from ffprobe; skipped without it). */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");

let failed = 0, passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-match-"));
core.init(tmp, false);
const { matchFiles, trackMatchNames, MATCH_DOUBT } = core.matchInternals;

const track = (id, title, user, dur, pub_artist = null) => ({ id, title, user, pub_artist, dur, url: "https://soundcloud.com/x/" + id, art: "" });
const file = (p, dur) => ({ name: p, base: path.basename(p), path: p, dur, fmt: ["pcm_s16le", 44100, 16], tags: ["", "", ""] });
const run = (files, tracks, origin = new Map()) => matchFiles(files, tracks, new Map(), new Map(), trackMatchNames(tracks), origin);

// the case that started it: a label uploaded the track, the row shows the artist's name
const kick = track(1, "Kick It (Extended Mix)", "Some Label Records", 300, "Linds");
const kickFile = file("/m/Linds - Kick It (Extended Mix).wav", 301);

test("the shown artist - title is a name the file is compared with", () => {
  const names = trackMatchNames([kick]).get(1);
  assert.ok(names.includes("Linds - Kick It (Extended Mix)"), names.join(" | "));
});
test("a file named like the shown name matches without a name doubt", () => {
  const r = run([kickFile], [kick]);
  assert.deepStrictEqual(r.matched.get(1), [kickFile.name, 1.15]);
  assert.ok(!r.doubt.has(1), JSON.stringify(r.doubt.get(1)));
});
test("a file whose words are only the shown artist's is still a candidate", () => {
  const t = track(2, "Untitled 7", "Label Uploads", 200, "Kroy Dexter");
  const r = run([file("/m/Kroy Dexter - Untitled 7.wav", 200)], [t]);
  assert.ok(r.matched.has(2));
});
test("a Check names edit is what the file is compared with", () => {
  const t = track(3, "ID 4 (Free)", "Repost Channel", 250);
  core.STATE.edits["3"] = { artist: "Mira Vale", title: "Glasshouse" };
  try {
    const r = run([file("/m/Mira Vale - Glasshouse.wav", 250)], [t]);
    assert.ok(r.matched.has(3) && !r.doubt.has(3), JSON.stringify([...r.matched]));
  } finally { delete core.STATE.edits["3"]; }
});
test("an exact name may be up to 60 s off before the length is doubted", () => {
  const near = run([file("/m/Linds - Kick It (Extended Mix).wav", 300 + 45)], [kick]);
  assert.ok(!near.doubt.has(1), JSON.stringify(near.doubt.get(1)));
  const far = run([file("/m/Linds - Kick It (Extended Mix).wav", 300 + MATCH_DOUBT.durExact + 5)], [kick]);
  assert.strictEqual(far.doubt.get(1)?.why, "longer");
});
test("a name that is only close keeps the 10 s rule", () => {
  const t = track(4, "Kick It Back", "Linds", 300);
  const r = run([file("/m/Linds - Kick It Back VIP.wav", 300 + 20)], [t]);
  assert.ok(r.matched.has(4));
  assert.strictEqual(r.doubt.get(4)?.why, "longer");
});
test("a file the track's own Free DL brought is never doubted for its length", () => {
  const t = track(5, "Night Drive", "Sola", 240);
  const f = file("/m/Sola - Night Drive (Final Master).wav", 240 + 30);
  const plain = run([f], [t]);
  assert.ok(plain.matched.has(5));
  assert.strictEqual(plain.doubt.get(5)?.why, "longer");
  const r = run([f], [t], new Map([[f.name, 5]]));
  assert.ok(r.matched.has(5) && !["longer", "shorter"].includes(r.doubt.get(5)?.why), JSON.stringify(r.doubt.get(5)));
  // a record of another track changes nothing
  assert.strictEqual(run([f], [t], new Map([[f.name, 99]])).doubt.get(5)?.why, "longer");
});
test("a different version still loses to the right one", () => {
  const ext = track(6, "Kick It (Extended Mix)", "Some Label Records", 300, "Linds");
  const radio = track(7, "Kick It (Radio Edit)", "Some Label Records", 180, "Linds");
  const r = run([file("/m/Linds - Kick It (Radio Edit).wav", 180)], [ext, radio]);
  assert.strictEqual(r.matched.get(7)?.[0], "/m/Linds - Kick It (Radio Edit).wav");
  assert.ok(!r.matched.has(6));
});

test("a WAV and an AIFF of one exact name under other file names: no file doubt, the AIFF with AIFF on", () => {
  const t = track(8, "Get Funky [FREE DOWNLOAD]", "Ric Rodrigues", 358);
  const wav = file("/m/a/Ric Rodrigues - Get Funky.wav", 359.2);
  const aif = { ...file("/m/b/Get Funky.aif", 358.6), fmt: ["pcm_s16be", 44100, 16] };
  const runC = (files, current) => matchFiles(files, [t], new Map(), new Map(), trackMatchNames([t]), new Map(), current);
  core.STATE.settings = { ...(core.STATE.settings || {}), aiff_auto: true };
  try {
    for (const order of [[wav, aif], [aif, wav]]) {
      const r = runC(order, new Map());
      assert.strictEqual(r.matched.get(8)?.[0], aif.name, order.map((f) => f.base).join(" + "));
      assert.ok(!r.doubt.has(8), JSON.stringify(r.doubt.get(8)));
    }
    // the file the track is matched to now stays
    assert.strictEqual(runC([aif, wav], new Map([[8, wav.name]])).matched.get(8)?.[0], wav.name);
    core.STATE.settings.aiff_auto = false;
    assert.strictEqual(runC([wav, aif], new Map()).matched.get(8)?.[0], wav.name);   // the first, as before
    // lengths more than 1 s apart: two different files, the doubt stays
    const longer = { ...aif, dur: 360.5 };
    assert.strictEqual(runC([wav, longer], new Map()).doubt.get(8)?.why, "file");
  } finally { core.STATE.settings.aiff_auto = false; }
});

test("a name with a letter a download link spells as _ and a curly apostrophe still matches", () => {
  const t = track(9, "FLØW STATE - Beat Rockin'", "FLØW STATE", 307);
  const r = run([file("/m/FL_W STATE - Beat Rockin’.wav", 307.8)], [t]);
  assert.strictEqual(r.matched.get(9)?.[0], "/m/FL_W STATE - Beat Rockin’.wav");
  assert.ok(!r.doubt.has(9), JSON.stringify(r.doubt.get(9)));
});

// ---------- the Playlists screen's data (core.librariesInfo) ----------
const stest = [];   // async checks that need no ffprobe
stest.push(["librariesInfo: counts, and the libraries that are one playlist again, by link or by their tracks", async () => {
  const st = core.STATE, was = { libraries: st.libraries, active: st.active, inbox: st.inbox_dir };
  const lib = (id, url, ids, snap_at) => ({ id, dir: "", url, ...(snap_at ? { snap_at } : {}),
    playlist: ids ? { title: id, url, tracks: ids.map((n) => track(n, "Made Up " + n, "Nobody", 100 + n)) } : null });
  const SET = "https://soundcloud.com/me/sets/";
  st.inbox_dir = path.join(tmp, "info-downloads");   // never this computer's downloads
  st.libraries = [lib("a", SET + "warm", [901, 902], 1700000000000), lib("b", SET + "warm/s-AbC123", [901]),
                  lib("c", SET + "copy", [902, 901]), lib("d", SET + "later", null), lib("e", SET + "empty", [])];
  st.active = "a";
  try {
    const { libraries } = await core.librariesInfo();
    assert.deepStrictEqual(libraries, [
      { id: "a", tracks: 2, have: 0, missing: 2, snap_at: 1700000000000, same: [{ id: "b", how: "link" }, { id: "c", how: "tracks" }] },
      { id: "b", tracks: 1, have: 0, missing: 1, snap_at: null, same: [{ id: "a", how: "link" }] },
      { id: "c", tracks: 2, have: 0, missing: 2, snap_at: null, same: [{ id: "a", how: "tracks" }] },
      { id: "d", tracks: null, have: null, missing: null, snap_at: null, same: [] },
      { id: "e", tracks: 0, have: 0, missing: 0, snap_at: null, same: [] },
    ]);
  } finally { st.libraries = was.libraries; st.active = was.active; st.inbox_dir = was.inbox; }
}]);

// ---------- the downloads folder: a track's own Free DL (core.noteDownload, inboxView) ----------
// Real files in temp folders (tones written here); the durations come from ffprobe.

const cp = require("child_process");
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
const atest = [];
const testAsync = (name, fn) => atest.push([name, fn]);

testAsync("a Free DL named like another track's file is that track's download, and moves in under a free name", async () => {
  const COLL = path.join(tmp, "coll"), DL = path.join(tmp, "dl");
  const free = (slug) => ({ buy_url: "https://www.mediafire.com/file/" + slug, buy_title: "Free Download", desc_links: [] });
  // A: the library has its file "Let The Music Pay.wav". B: its uploader's file has the same (misspelt) name.
  const A = { ...track(11, "Let the music pay", "JackedRipper", 12), ...free("a") };
  const B = { ...track(12, "Let The Music Play - OZZWALD x BLAYDE", "OZZWALD", 14), ...free("b") };
  // C: the link's file name has "_" for "Ø" and a curly apostrophe. D: a name that fits no track, in the other Unicode form
  const C = { ...track(13, "FLØW STATE - Beat Rockin'", "FLØW STATE", 9), ...free("c") };
  const D = { ...track(14, "Night Drive", "Sola", 11), ...free("d") };
  // E: a plain download (no Free DL) of a file the library has: already there, as before
  const E = { ...track(15, "Old Tune", "Someone", 8), ...free("e") };
  const st = core.STATE;
  st.inbox_dir = DL;
  st.libraries.push({ id: "lib1", uid: "a1b2c3d4e5f60718", dir: "", url: "https://soundcloud.com/test/sets/dl", acq_init: true,
                      playlist: { title: "DL test", url: "https://soundcloud.com/test/sets/dl", tracks: [A, B, C, D, E] } });
  st.active = "lib1";
  st.settings = { ...(st.settings || {}), auto_move: false, aiff_auto: false, bandcamp: false };
  const aFile = wav(path.join(COLL, "Let The Music Pay.wav"), 12, 300);
  const eFile = wav(path.join(COLL, "Old Tune.wav"), 8, 350);
  await core.collectionOp({ op: "add_root", dir: COLL, subfolders: true });
  st.assigned["11"] = aFile; st.assigned["15"] = eFile;
  core.collDirty(); core.saveState();

  const bDl = wav(path.join(DL, "Let The Music Pay.wav"), 14, 500);
  const cDl = wav(path.join(DL, "FL_W STATE - Beat Rockin’.wav"), 9, 550);
  const dName = "Ström Bounce Máster.wav";   // NFD on disk
  wav(path.join(DL, dName), 11, 600);
  wav(path.join(DL, "Old Tune.wav"), 8, 650);
  // the downloads report their paths in other forms: through "./", in NFC
  core.noteDownload(12, B.buy_url, { file: path.join(DL, ".", "Let The Music Pay.wav") });
  core.noteDownload(13, C.buy_url, { file: cDl });
  core.noteDownload(14, D.buy_url, { file: path.join(DL, dName.normalize("NFC")) });
  assert.ok(st.dl_origin[bDl] && st.dl_origin[bDl].track === 12, JSON.stringify(st.dl_origin));
  // a link the track doesn't have is not remembered
  core.noteDownload(14, "https://www.mediafire.com/file/zzz", { file: path.join(DL, "Old Tune.wav") });
  assert.ok(!st.dl_origin[path.join(DL, "Old Tune.wav")]);

  let v = await core.inboxView();
  const ids = v.items.map((it) => it.id).sort();
  assert.deepStrictEqual(ids, [12, 13, 14], JSON.stringify(v.items.map((it) => [it.name, it.id])) + " already " + v.already);
  assert.ok(v.items.every((it) => it.from_dl && it.action === "move"));
  assert.strictEqual(v.already, 1);   // Old Tune.wav: no Free DL, the library has it

  // auto-move: every one goes in; B under a free name next to A's file, which stays A's
  st.settings.auto_move = true;
  v = await core.inboxView();
  assert.deepStrictEqual(v.move_errors, []);
  assert.strictEqual(v.moved.length, 3, JSON.stringify(v.moved));
  assert.strictEqual(st.assigned["12"], path.join(COLL, "Let The Music Pay (2).wav"));
  assert.strictEqual(st.assigned["11"], aFile);
  assert.ok(fs.existsSync(aFile) && !fs.existsSync(bDl));
  const view = await core.buildView();
  const have = new Map(view.tracks.map((r) => [r.id, r.have]));
  assert.deepStrictEqual([11, 12, 13, 14, 15].map((id) => have.get(id)), [true, true, true, true, true], JSON.stringify([...have]));
  // the records followed the files into the collection; none is left for the downloads folder
  assert.ok(!Object.keys(st.dl_origin).some((k) => k.startsWith(DL + path.sep)), JSON.stringify(Object.keys(st.dl_origin)));
});

const HAS_FFMPEG = (() => { try { return cp.spawnSync(core.FFMPEG, ["-version"], { stdio: "ignore" }).status === 0; } catch { return false; } })();
testAsync("with AIFF instead of WAV: a Free DL WAV whose name another track's AIFF has goes in as an AIFF under a free name", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const COLL = path.join(tmp, "coll"), DL = path.join(tmp, "dl");
  const st = core.STATE, tracks = st.libraries.find((l) => l.id === "lib1").playlist.tracks;
  const F = { ...track(21, "Pay Day", "Crew One", 10), buy_url: "https://www.mediafire.com/file/f", buy_title: "Free Download", desc_links: [] };
  const G = { ...track(22, "Play Day (Club Mix)", "Crew Two", 13), buy_url: "https://www.mediafire.com/file/g", buy_title: "Free Download", desc_links: [] };
  tracks.push(F, G);
  const fWav = wav(path.join(tmp, "src", "Pay Day.wav"), 10, 700), fAif = path.join(COLL, "Pay Day.aif");
  assert.strictEqual(cp.spawnSync(core.FFMPEG, ["-nostdin", "-v", "error", "-i", fWav, "-c:a", "pcm_s16be", fAif]).status, 0);
  st.assigned["21"] = fAif;
  st.settings = { ...st.settings, auto_move: false, aiff_auto: true };
  core.collDirty(); core.saveState();
  const gDl = wav(path.join(DL, "Pay Day.wav"), 13, 750);
  core.noteDownload(22, G.buy_url, { file: gDl });
  let v = await core.inboxView();
  assert.ok(v.items.some((it) => it.id === 22 && it.from_dl), JSON.stringify(v.items) + " already " + v.already);
  st.settings.auto_move = true;
  v = await core.inboxView();
  assert.deepStrictEqual([v.moved, v.move_errors], [["Pay Day.wav"], []]);
  assert.strictEqual(st.assigned["22"], path.join(COLL, "Pay Day (2).aif"));
  assert.strictEqual(st.assigned["21"], fAif);
  assert.ok(fs.existsSync(fAif) && !fs.existsSync(gDl));
});

// ---------- every-file runs: which attempt a report belongs to (core.claimTagRun, GET /api/tag/progress) ----------
test("a run keeps the page's id; a refused claim leaves the last run's id and report", () => {
  const R = core.TAG_RUN;
  assert.strictEqual(core.claimTagRun("convert", "conv-a.1"), "conv-a.1");
  assert.ok(R.running && R.kind === "convert" && R.run === "conv-a.1" && R.started > 0 && R.report === null);
  const started = R.started;
  R.report = { done: 4, aiff: 4 }; R.running = false;   // A converted four files
  // B is refused before it starts (another run works on the files): A's id and report stay, B's id is nowhere
  R.running = true; R.kind = "tags";
  assert.throws(() => core.claimTagRun("convert", "conv-b.2"), (e) => e.code === "tag_running");
  R.running = false; R.kind = "convert";
  assert.deepStrictEqual([R.run, R.started, R.report.done], ["conv-a.1", started, 4]);
  // an id that is not one (too long, odd characters, not a string) is replaced by one made here
  for (const bad of ["x".repeat(65), "a b", "<x>", 7, null, undefined]) {
    const id = core.claimTagRun("convert", bad);
    assert.ok(/^run-[0-9a-z]+-\d+$/.test(id) && R.run === id && R.report === null, `${String(bad)} gave ${id}`);
    R.running = false;
  }
  const a = core.claimTagRun("tags"); R.running = false;
  const b = core.claimTagRun("tags"); R.running = false;
  assert.notStrictEqual(a, b);
});

(async () => {
  for (const [name, fn] of stest) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  for (const [name, fn] of atest) {
    if (!HAS_FFPROBE) { console.log("skip " + name + " (no ffprobe here)"); continue; }
    try { const skip = await fn(); if (skip) { console.log("skip " + name + " (" + skip + ")"); continue; } passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
