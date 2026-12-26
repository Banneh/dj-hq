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

const track = (id, title, user, dur, pub_artist = null) => ({ id: String(id), title, user, pub_artist, dur, url: "https://soundcloud.com/x/" + id, art: "" });
const file = (p, dur) => ({ name: p, base: path.basename(p), path: p, dur, fmt: ["pcm_s16le", 44100, 16], tags: ["", "", ""] });
const run = (files, tracks, origin = new Map()) => matchFiles(files, tracks, new Map(), new Map(), trackMatchNames(tracks), origin);

// the case that started it: a label uploaded the track, the row shows the artist's name
const kick = track(1, "Kick It (Extended Mix)", "Some Label Records", 300, "Linds");
const kickFile = file("/m/Linds - Kick It (Extended Mix).wav", 301);

test("the shown artist - title is a name the file is compared with", () => {
  const names = trackMatchNames([kick]).get("1");
  assert.ok(names.includes("Linds - Kick It (Extended Mix)"), names.join(" | "));
});
test("a file named like the shown name matches without a name doubt", () => {
  const r = run([kickFile], [kick]);
  assert.deepStrictEqual(r.matched.get("1"), [kickFile.name, 1.15]);
  assert.ok(!r.doubt.has("1"), JSON.stringify(r.doubt.get("1")));
});
test("a file whose words are only the shown artist's is still a candidate", () => {
  const t = track(2, "Untitled 7", "Label Uploads", 200, "Kroy Dexter");
  const r = run([file("/m/Kroy Dexter - Untitled 7.wav", 200)], [t]);
  assert.ok(r.matched.has("2"));
});
test("a Check names edit is what the file is compared with", () => {
  const t = track(3, "ID 4 (Free)", "Repost Channel", 250);
  core.STATE.edits["3"] = { artist: "Mira Vale", title: "Glasshouse" };
  try {
    const r = run([file("/m/Mira Vale - Glasshouse.wav", 250)], [t]);
    assert.ok(r.matched.has("3") && !r.doubt.has("3"), JSON.stringify([...r.matched]));
  } finally { delete core.STATE.edits["3"]; }
});
test("an exact name may be up to 60 s off before the length is doubted", () => {
  const near = run([file("/m/Linds - Kick It (Extended Mix).wav", 300 + 45)], [kick]);
  assert.ok(!near.doubt.has("1"), JSON.stringify(near.doubt.get("1")));
  const far = run([file("/m/Linds - Kick It (Extended Mix).wav", 300 + MATCH_DOUBT.durExact + 5)], [kick]);
  assert.strictEqual(far.doubt.get("1")?.why, "longer");
});
test("a name that is only close keeps the 10 s rule", () => {
  const t = track(4, "Kick It Back", "Linds", 300);
  const r = run([file("/m/Linds - Kick It Back VIP.wav", 300 + 20)], [t]);
  assert.ok(r.matched.has("4"));
  assert.strictEqual(r.doubt.get("4")?.why, "longer");
});
test("a file the track's own Free DL brought is never doubted for its length", () => {
  const t = track(5, "Night Drive", "Sola", 240);
  const f = file("/m/Sola - Night Drive (Final Master).wav", 240 + 30);
  const plain = run([f], [t]);
  assert.ok(plain.matched.has("5"));
  assert.strictEqual(plain.doubt.get("5")?.why, "longer");
  const r = run([f], [t], new Map([[f.name, "5"]]));
  assert.ok(r.matched.has("5") && !["longer", "shorter"].includes(r.doubt.get("5")?.why), JSON.stringify(r.doubt.get("5")));
  // a record of another track changes nothing
  assert.strictEqual(run([f], [t], new Map([[f.name, "99"]])).doubt.get("5")?.why, "longer");
});
test("a different version still loses to the right one", () => {
  const ext = track(6, "Kick It (Extended Mix)", "Some Label Records", 300, "Linds");
  const radio = track(7, "Kick It (Radio Edit)", "Some Label Records", 180, "Linds");
  const r = run([file("/m/Linds - Kick It (Radio Edit).wav", 180)], [ext, radio]);
  assert.strictEqual(r.matched.get("7")?.[0], "/m/Linds - Kick It (Radio Edit).wav");
  assert.ok(!r.matched.has("6"));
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
      assert.strictEqual(r.matched.get("8")?.[0], aif.name, order.map((f) => f.base).join(" + "));
      assert.ok(!r.doubt.has("8"), JSON.stringify(r.doubt.get("8")));
    }
    // the file the track is matched to now stays
    assert.strictEqual(runC([aif, wav], new Map([["8", wav.name]])).matched.get("8")?.[0], wav.name);
    core.STATE.settings.aiff_auto = false;
    assert.strictEqual(runC([wav, aif], new Map()).matched.get("8")?.[0], wav.name);   // the first, as before
    // lengths more than 1 s apart: two different files, the doubt stays
    const longer = { ...aif, dur: 360.5 };
    assert.strictEqual(runC([wav, longer], new Map()).doubt.get("8")?.why, "file");
  } finally { core.STATE.settings.aiff_auto = false; }
});

test("a name with a letter a download link spells as _ and a curly apostrophe still matches", () => {
  const t = track(9, "FLØW STATE - Beat Rockin'", "FLØW STATE", 307);
  const r = run([file("/m/FL_W STATE - Beat Rockin’.wav", 307.8)], [t]);
  assert.strictEqual(r.matched.get("9")?.[0], "/m/FL_W STATE - Beat Rockin’.wav");
  assert.ok(!r.doubt.has("9"), JSON.stringify(r.doubt.get("9")));
});

test("a path is compared with rekordbox's in NFC on a Mac, as it is elsewhere", () => {
  const p = path.join(tmp, "Żółć.wav");
  assert.notStrictEqual(p.normalize("NFD"), p.normalize("NFC"));
  assert.strictEqual(core.rbPathKey(p.normalize("NFD")) === core.rbPathKey(p.normalize("NFC")), process.platform === "darwin");
});

// matchFiles leaves out the costly part of a comparison that can't reach its 0.6 bar: what a pair gets (or that it
// gets nothing) stays what nameSim (the full comparison) and the length say
test("a file and a track score as nameSim and the length say, whichever comparisons are left out", () => {
  const WORDS = ["night", "love", "sun", "deep", "lost", "kora", "lind", "glass", "house", "drive", "pay", "play", "vip", "2", "the", "mix", "id"];
  let seed = 3, over = 0, under = 0;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const words = (max) => Array.from({ length: 1 + rnd(max) }, () => WORDS[rnd(WORDS.length)]).join(" ");
  for (let i = 0; i < 4000; i++) {
    const t = track(100000 + i, words(rnd(10) ? 5 : 20), words(2), 200);
    const f = file(`/m/${rnd(3) ? words(5) : t.title + " " + words(2)}.wav`, 200 + [0, 2, 3, 8, 10, 40][rnd(6)]);
    const off = Math.abs(f.dur - t.dur);
    const bonus = off < 3 ? 0.15 : off < 10 ? 0.07 : 0;
    const want = Math.max(...trackMatchNames([t]).get(t.id).map((n) => core.nameSim(f.base, n))) + bonus;
    const got = run([f], [t]).matched.get(t.id);
    if (want >= 0.6) { over++; assert.deepStrictEqual(got, [f.name, Math.round(want * 100) / 100], `${f.base} | ${t.title}`); }
    else { under++; assert.strictEqual(got, undefined, `${f.base} | ${t.title}: ${want}`); }
  }
  assert.ok(over > 500 && under > 500, `${over} over the bar, ${under} under`);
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
  core.noteDownload(core.knownLink("12", B.buy_url), { file: path.join(DL, ".", "Let The Music Pay.wav") });
  core.noteDownload(core.knownLink("13", C.buy_url), { file: cDl });
  core.noteDownload(core.knownLink("14", D.buy_url), { file: path.join(DL, dName.normalize("NFC")) });
  assert.ok(st.dl_origin[bDl] && st.dl_origin[bDl].track === "12", JSON.stringify(st.dl_origin));
  // a link the track doesn't have is not remembered
  core.noteDownload(core.knownLink("14", "https://www.mediafire.com/file/zzz"), { file: path.join(DL, "Old Tune.wav") });
  assert.ok(!st.dl_origin[path.join(DL, "Old Tune.wav")]);

  let v = await core.inboxView();
  const ids = v.items.map((it) => it.id).sort();
  assert.deepStrictEqual(ids, ["12", "13", "14"], JSON.stringify(v.items.map((it) => [it.name, it.id])) + " already " + v.already);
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
  assert.deepStrictEqual(["11", "12", "13", "14", "15"].map((id) => have.get(id)), [true, true, true, true, true], JSON.stringify([...have]));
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
  core.noteDownload(core.knownLink("22", G.buy_url), { file: gDl });
  let v = await core.inboxView();
  assert.ok(v.items.some((it) => it.id === "22" && it.from_dl), JSON.stringify(v.items) + " already " + v.already);
  st.settings.auto_move = true;
  v = await core.inboxView();
  assert.deepStrictEqual([v.moved, v.move_errors], [["Pay Day.wav"], []]);
  assert.strictEqual(st.assigned["22"], path.join(COLL, "Pay Day (2).aif"));
  assert.strictEqual(st.assigned["21"], fAif);
  assert.ok(fs.existsSync(fAif) && !fs.existsSync(gDl));
});

// a download put in under a numbered name ("<name> (2)") is held from the background reads like the name asked for: before
// it is placed and through its conversion, when the WAV is moved aside (Windows refuses to move a file being read)
testAsync("a download moved in under a numbered name is held while it is placed and converted", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const COLL = path.join(tmp, "coll"), DL = path.join(tmp, "dl");
  const st = core.STATE, tracks = st.libraries.find((l) => l.id === "lib1").playlist.tracks;
  const H = { ...track(91, "Mist Walk", "Crew Three", 6), buy_url: "https://www.mediafire.com/file/h", buy_title: "Free Download", desc_links: [] };
  const J = { ...track(92, "Mist Walk (Other)", "Crew Four", 7), buy_url: "https://www.mediafire.com/file/j", buy_title: "Free Download", desc_links: [] };
  tracks.push(H, J);
  const there = wav(path.join(COLL, "Mist Walk.wav"), 6, 410);
  st.assigned["91"] = there;
  st.settings = { ...st.settings, auto_move: false, aiff_auto: true };
  core.collDirty(); core.saveState();
  const dl = wav(path.join(DL, "Mist Walk.wav"), 7, 820), numbered = path.join(COLL, "Mist Walk (2).wav");
  core.noteDownload(core.knownLink("92", J.buy_url), { file: dl });
  // a file is placed and moved aside by a link (or a rename where the volume takes none)
  const seen = [], real = { renameSync: fs.renameSync, linkSync: fs.linkSync };
  for (const k of Object.keys(real)) fs[k] = function (from, to) {
    if (from === numbered || to === numbered) seen.push([path.basename(String(from)) + " -> " + path.basename(String(to)), core.matchInternals.isHeld(numbered)]);
    return real[k].apply(this, arguments);
  };
  try {
    let r;
    try { r = await core.inboxMoveOne({ file: "Mist Walk.wav", id: "92" }); } finally { Object.assign(fs, real); }
    assert.deepStrictEqual(r.aiff, { ok: true }, JSON.stringify(r.aiff));
    assert.ok(seen.length >= 2, JSON.stringify(seen));   // placed there, and set aside once converted
    assert.ok(seen.every(([, held]) => held), JSON.stringify(seen));
    assert.strictEqual(core.matchInternals.isHeld(numbered), false);   // let go again
    assert.ok(fs.existsSync(there));
  } finally {
    // the later checks start from the collection as it was
    tracks.splice(tracks.indexOf(H), 1); tracks.splice(tracks.indexOf(J), 1);
    delete st.assigned["91"]; delete st.assigned["92"]; st.settings.aiff_auto = false;
    for (const f of fs.readdirSync(COLL)) if (f.startsWith("Mist Walk")) fs.rmSync(path.join(COLL, f), { force: true });
    core.collDirty();
  }
});

// ---------- files in no playlist (view.loose): names, Write tags, Rename files ----------
// A folder of their own next to the library of the checks above (lib1, which stays the active one).

const LOOSE = path.join(tmp, "loose");
const fold = (name, secs, freq) => wav(path.join(LOOSE, name), secs, freq);
const genreOf = (p) => cp.spawnSync(core.FFPROBE, ["-v", "error", "-show_entries", "format_tags=genre", "-of", "default=nw=1:nk=1", p]).stdout.toString().trim();
const looseOf = (view, p) => view.loose.find((r) => r.name === p);
async function looseSetup() {
  const st = core.STATE;
  st.settings = { ...st.settings, auto_move: false, aiff_auto: false };
  if (!st.collection?.roots?.some((r) => r.path === LOOSE)) {
    fs.mkdirSync(LOOSE, { recursive: true });
    await core.collectionOp({ op: "add_root", dir: LOOSE, subfolders: true });
  }
  core.collDirty();
  return core.buildView();
}

testAsync("an untagged file in no playlist: listed, written and renamed only when asked for", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("my demo take.wav", 21, 400);
  await looseSetup();
  await core.setEdit({ file: p, artist: "Kora Lind", title: "Paper Moon" });
  let v = await core.buildView();
  let row = looseOf(v, p);
  assert.ok(row, JSON.stringify(v.loose.map((r) => r.base)));
  assert.deepStrictEqual([row.id, row.artist, row.title, row.tagged, row.rename], [null, "Kora Lind", "Paper Moon", false, "Kora Lind - Paper Moon.wav"]);
  assert.ok(v.loose_untagged >= 1 && v.loose_renames >= 1);
  assert.ok(!v.tracks.some((r) => r.file === p));
  // the playlist's counts and a plain Write tags are the playlist's alone
  assert.strictEqual(v.untagged, v.tracks.filter((r) => r.tagged === false).length);
  assert.strictEqual((await core.tagAll({ preview: true })).writes, v.untagged);
  assert.strictEqual((await core.tagAll({ preview: true, loose: true })).writes, v.untagged + v.loose_untagged);
  v = await core.tagAll({ loose: true });
  assert.deepStrictEqual(v.tag_report.errors, []);
  row = looseOf(v, p);
  assert.strictEqual(row.tagged, true, JSON.stringify(row));
  assert.strictEqual(genreOf(p), "");
  // a plain Rename files leaves it
  assert.ok(!(await core.renameFiles({ pattern: "at", preview: true })).items.some((it) => it.key === p));
  v = await core.renameFiles({ pattern: "at", loose: true });
  const to = path.join(LOOSE, "Kora Lind - Paper Moon.wav");
  assert.ok(fs.existsSync(to) && !fs.existsSync(p), JSON.stringify(v.rename_report));
  assert.deepStrictEqual(core.STATE.edits["x:" + to], { artist: "Kora Lind", title: "Paper Moon" });
  assert.ok(!core.STATE.edits["x:" + p]);
  assert.strictEqual(looseOf(v, to).rename, undefined);
});

testAsync("a file name without an artist takes the file's tags; a number in front is left out", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("track_07.wav", 22, 420), n = fold("03 - Vela Ro - Slow Tide.wav", 23, 430);
  await looseSetup();
  await core.matchInternals.writeTags(p, "Ana Fell", "Low Sun", "");
  const v = await core.buildView();
  const row = looseOf(v, p);
  assert.deepStrictEqual([row.artist, row.title, row.name_why, row.tagged, row.check_name], ["Ana Fell", "Low Sun", "file-tags", true, false]);
  assert.strictEqual(row.rename, "Ana Fell - Low Sun.wav");
  const num = looseOf(v, n);
  assert.deepStrictEqual([num.artist, num.title], ["Vela Ro", "Slow Tide"]);
});

testAsync("a file nobody knows the artist of asks for its name and is left alone", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("mystery.wav", 24, 440);
  await looseSetup();
  const before = fs.readFileSync(p);
  let v = await core.buildView();
  const row = looseOf(v, p);
  assert.deepStrictEqual([row.no_name, row.check_name, row.tagged, row.tag_plan], [true, true, null, undefined]);
  assert.ok(v.loose_names >= 1);
  v = await core.tagAll({ loose: true });
  assert.ok(before.equals(fs.readFileSync(p)), "the file was rewritten");
  const plan = await core.renameFiles({ pattern: "at", loose: true, preview: true });
  assert.strictEqual(plan.skipped.find((x) => x.key === p)?.why, "no_artist", JSON.stringify(plan.skipped));
  assert.ok(!plan.items.some((it) => it.key === p));
  // the SoundCloud track found for it names it
  core.STATE.found["x:" + p] = { id: "4001", url: "https://soundcloud.com/test/found", title: "Nox Arden - Blue Hour", user: "Nox Arden", dur: 24 };
  const named = looseOf(await core.buildView(), p);
  assert.deepStrictEqual([named.artist, named.title, named.name_why, named.check_name, named.no_name], ["Nox Arden", "Blue Hour", "found-sc", true, undefined]);
  delete core.STATE.found["x:" + p];
});

testAsync("Title - Artist keeps the names of a file in no playlist, and Undo takes that back", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Iris Vane - Cold Harbour.wav", 25, 450);
  await looseSetup();
  let v = await core.renameFiles({ pattern: "ta", keys: [p] });
  delete core.STATE.settings.rename_pattern;
  const to = path.join(LOOSE, "Cold Harbour - Iris Vane.wav");
  assert.ok(fs.existsSync(to), JSON.stringify(v.rename_report));
  let row = looseOf(v, to);
  assert.deepStrictEqual([row.artist, row.title], ["Iris Vane", "Cold Harbour"]);
  v = await core.historyUndo({ refs: v.rename_report.undo });
  assert.deepStrictEqual(v.undo_report.errors, []);
  assert.ok(fs.existsSync(p) && !fs.existsSync(to));
  assert.ok(!core.STATE.edits["x:" + p] && !core.STATE.edits["x:" + to], JSON.stringify(core.STATE.edits));
  row = looseOf(v, p);
  assert.deepStrictEqual([row.artist, row.title, row.edited], ["Iris Vane", "Cold Harbour", false]);
});

testAsync("a file of another playlist is not in no playlist; Keep stops the Check name of a loose one", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const other = fold("Zed Nine - Far Shore.wav", 26, 460), p = fold("Mara Quint - Open Door.wav", 27, 470);
  await looseSetup();
  assert.ok(looseOf(await core.buildView(), other));
  core.STATE.libraries.push({ id: "lib2", uid: "b1b2c3d4e5f60718", dir: "", url: "https://soundcloud.com/test/sets/two", acq_init: true,
    playlist: { title: "Second", url: "https://soundcloud.com/test/sets/two", tracks: [track(31, "Zed Nine - Far Shore", "Zed Nine", 26)] } });
  await core.matchInternals.writeTags(p, "Somebody Else", "Another Song", "");
  core.collDirty();
  let v = await core.buildView();
  assert.ok(!looseOf(v, other) && !v.tracks.some((r) => r.file === other));
  assert.strictEqual(core.STATE.active, "lib1");
  let row = looseOf(v, p);
  assert.deepStrictEqual([row.check_name, row.name_why, row.file_artist], [true, "file-differs", "Somebody Else"]);
  v = await core.setEdit({ file: p, confirm: true });
  row = looseOf(v, p);
  assert.deepStrictEqual([row.check_name, row.name_ok, row.edited], [false, true, false], JSON.stringify(row));
  // the name on screen saved as it is changes nothing
  assert.strictEqual((await core.setEdit({ file: p, artist: "Mara Quint", title: "Open Door" })).unchanged, true);
});

test("a number in front of a file name is cut only when it is a track number, not the start of the artist", () => {
  const artist = (name) => core.matchInternals.extraName({ base: name + ".wav" }).artist;
  for (const [name, want] of [
    ["24-7 Crew - Song", "24-7 Crew"], ["2-4 Grooves - Song", "2-4 Grooves"], ["3.14 Crew - Song", "3.14 Crew"], ["8-Bit Crew - Song", "8-Bit Crew"],
    ["01-Artist - Song", "Artist"], ["07 - Artist - Song", "Artist"], ["7. Artist - Song", "Artist"], ["07_Artist - Song", "Artist"],
    ["07-2 Unlimited - Song", "2 Unlimited"], ["8A - Artist - Song", "Artist"], ["12 - 2 Unlimited - Song", "2 Unlimited"],
  ]) assert.strictEqual(artist(name), want, name);
});

test("one or two digits joined to a word stay in the artist and ask for a look; a track number is still cut", () => {
  const read = (name, tags) => {
    const n = core.matchInternals.extraName({ base: name + ".wav", ...(tags ? { tags } : {}) });
    return [n.artist, n.why];
  };
  for (const [name, want] of [
    ["10-FEET - Skyline", "10-FEET"], ["88-Keys - Song", "88-Keys"], ["16-Bit - Song", "16-Bit"], ["12-Artist - Song", "12-Artist"],
    ["8-Bit Crew - Song", "8-Bit Crew"],
  ]) {
    assert.deepStrictEqual(read(name), [want, "lead-number"], name);
    // the file's own artist says the same, number included: nothing to ask. Without the number it does not
    assert.deepStrictEqual(read(name, [want.toUpperCase(), "Song", ""]), [want, "file-name"], name);
    assert.deepStrictEqual(read(name, [want.replace(/^\d+-/, ""), "Song", ""]), [want, "lead-number"], name);
  }
  for (const name of ["24-7 Crew - Song", "2-4 Grooves - Song", "3.14 Crew - Song"]) assert.strictEqual(read(name)[1], "file-name", name);
  // a number that was cut leaves nothing to ask, also in front of an artist that starts with one
  for (const [name, want] of [
    ["07 - A - B", "A"], ["12 - A - B", "A"], ["7. A - B", "A"], ["12. A - B", "A"], ["07_A - B", "A"], ["01-Artist - Song", "Artist"],
    ["8A - A - B", "A"], ["07 - 10-FEET - Song", "10-FEET"],
  ]) assert.deepStrictEqual(read(name), [want, "file-name"], name);
});

test("a performer credited only in the file's tags, in any alphabet, keeps the Check name of 10-FEET", () => {
  const why = (tags, id3) => core.matchInternals.extraName({ base: "10-FEET - Song.wav", tags, ...(id3 ? { id3 } : {}) }).why;
  const both = "10-FEET & 東京スカパラダイスオーケストラ";
  assert.strictEqual(why([both, "Song", ""]), "lead-number");
  // a WAV's second set of tags counts too
  assert.strictEqual(why(["10-FEET", "Song", ""], [both, "Song"]), "lead-number");
  // the same credit in other capitals, spacing or Unicode form (full-width digits) is the same
  for (const same of ["10-feet", "  10-FEET ", "１０-FEET"]) assert.strictEqual(why([same, "Song", ""]), "file-name", same);
});

testAsync("Write tags keeps the number of 10-FEET; Keep and a hand edit settle its Check name", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("10-FEET - Skyline.wav", 34, 531), kept = fold("88-Keys - Song.wav", 35, 532), typed = fold("12-Artist - Song.wav", 36, 533);
  await looseSetup();
  let v = await core.buildView();
  let row = looseOf(v, p);
  assert.deepStrictEqual([row.artist, row.title, row.name_why, row.check_name, row.tagged], ["10-FEET", "Skyline", "lead-number", true, false]);
  v = await core.setEdit({ file: kept, confirm: true });
  assert.deepStrictEqual([looseOf(v, kept).check_name, looseOf(v, kept).artist], [false, "88-Keys"]);
  v = await core.setEdit({ file: typed, artist: "Artist", title: "Song" });
  assert.deepStrictEqual([looseOf(v, typed).check_name, looseOf(v, typed).artist], [false, "Artist"]);
  v = await core.tagAll({ only: p });
  assert.strictEqual(v.tag_report.done, 1, JSON.stringify(v.tag_report));
  const artist = cp.spawnSync(core.FFPROBE, ["-v", "error", "-show_entries", "format_tags=artist", "-of", "default=nw=1:nk=1", p]).stdout.toString().trim();
  assert.strictEqual(artist, "10-FEET");
  row = looseOf(v, p);
  assert.deepStrictEqual([row.artist, row.name_why, row.check_name, row.tagged], ["10-FEET", "file-name", false, true]);
});

// does this volume keep "a.wav" and "A.wav" apart (a case-sensitive one does; macOS and Windows as installed don't)
const caseCounts = () => {
  const p = path.join(tmp, "Case.probe");
  fs.writeFileSync(p, "");
  const apart = !fs.existsSync(path.join(tmp, "case.probe"));
  fs.rmSync(p);
  return apart;
};

testAsync("a change of letter case alone renames the file, and never writes over another recording", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("synth - dawn.wav", 28, 480), to = path.join(LOOSE, "Synth - Dawn.wav");
  await looseSetup();
  await core.setEdit({ file: p, artist: "Synth", title: "Dawn" });
  let v = await core.renameFiles({ pattern: "at", keys: [p] });
  const names = () => fs.readdirSync(LOOSE).filter((n) => /^synth - /i.test(n)).sort();
  assert.deepStrictEqual(names(), ["Synth - Dawn.wav"], JSON.stringify(v.rename_report));
  if (!caseCounts()) return;   // the rest needs two files whose names differ by case alone
  // Undo: another recording has the old name by now
  fold("synth - dawn.wav", 29, 490);
  const other = fs.readFileSync(p), mine = fs.readFileSync(to);
  v = await core.historyUndo({ refs: v.rename_report.undo });
  assert.strictEqual(v.undo_report.errors.length, 1, JSON.stringify(v.undo_report));
  assert.ok(other.equals(fs.readFileSync(p)) && mine.equals(fs.readFileSync(to)), "a recording was written over");
  // Rename files: the preview names the conflict and the run leaves both
  core.collDirty();
  await core.setEdit({ file: p, artist: "Synth", title: "Dawn" });
  const plan = await core.renameFiles({ pattern: "at", keys: [p], preview: true });
  assert.strictEqual(plan.items.find((it) => it.key === p)?.conflict, "exists", JSON.stringify(plan.items));
  await core.renameFiles({ pattern: "at", keys: [p] });
  assert.deepStrictEqual(names(), ["Synth - Dawn.wav", "synth - dawn.wav"]);
  assert.ok(other.equals(fs.readFileSync(p)) && mine.equals(fs.readFileSync(to)), "a recording was written over");
});

testAsync("a change of capitals leaves what a cut-off rename left behind, and keeps the file when it fails", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("pale - ridge.wav", 37, 534), to = path.join(LOOSE, "Pale - Ridge.wav"), left = p + ".djhq-rename";
  fs.writeFileSync(left, "a recording an earlier rename left here");
  await looseSetup();
  await core.setEdit({ file: p, artist: "Pale", title: "Ridge" });
  const mine = fs.readFileSync(p);
  const names = () => fs.readdirSync(LOOSE).filter((n) => /^pale - /i.test(n)).sort();
  const asIs = ["pale - ridge.wav", "pale - ridge.wav.djhq-rename"];
  // the second step fails: the file has its old name again
  const real = { renameSync: fs.renameSync, linkSync: fs.linkSync, copyFileSync: fs.copyFileSync };
  let v;
  for (const k of Object.keys(real)) fs[k] = (a, b, ...rest) => { if (b === to) throw new Error("disk says no"); return real[k](a, b, ...rest); };
  try { v = await core.renameFiles({ pattern: "at", keys: [p] }); } finally { Object.assign(fs, real); }
  assert.deepStrictEqual([v.rename_report.done, v.rename_report.errors.length], [0, 1], JSON.stringify(v.rename_report));
  assert.deepStrictEqual(names(), asIs);
  v = await core.renameFiles({ pattern: "at", keys: [p] });
  assert.strictEqual(v.rename_report.done, 1, JSON.stringify(v.rename_report));
  assert.deepStrictEqual(names(), ["Pale - Ridge.wav", "pale - ridge.wav.djhq-rename"]);
  assert.ok(mine.equals(fs.readFileSync(to)));
  assert.strictEqual(fs.readFileSync(left, "utf8"), "a recording an earlier rename left here");
});

testAsync("a change of capitals works on a file whose path is as long as the volume takes", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("mellow harbour - undertow.wav", 38, 535), to = path.join(LOOSE, "Mellow Harbour - Undertow.wav");
  await looseSetup();
  await core.setEdit({ file: p, artist: "Mellow Harbour", title: "Undertow" });
  // the volume's limit, made the same on every system: no path longer than the file's own
  const rename = fs.renameSync;
  let v;
  fs.renameSync = (a, b) => {
    if (String(b).length > p.length) throw Object.assign(new Error("ENAMETOOLONG: name too long"), { code: "ENAMETOOLONG" });
    return rename(a, b);
  };
  try { v = await core.renameFiles({ pattern: "at", keys: [p] }); } finally { fs.renameSync = rename; }
  assert.deepStrictEqual([v.rename_report.done, v.rename_report.errors], [1, []]);
  assert.deepStrictEqual(fs.readdirSync(LOOSE).filter((n) => /^mellow harbour/i.test(n)), [path.basename(to)]);
});

testAsync("Undo of Write tags puts a file in no playlist back as it was", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Lune Ardo - Soft Static.wav", 31, 500);
  await looseSetup();
  const before = fs.readFileSync(p);
  let v = await core.tagAll({ only: p });
  assert.strictEqual(v.tag_report.done, 1, JSON.stringify(v.tag_report));
  assert.ok(!before.equals(fs.readFileSync(p)));
  v = await core.historyUndo({ refs: v.tag_report.undo });
  assert.deepStrictEqual(v.undo_report.errors, []);
  assert.ok(before.equals(fs.readFileSync(p)), "the file is not as it was");
  assert.strictEqual(looseOf(v, p).tagged, false);
});

testAsync("Undo of Write tags removes its own copy and nothing else from the backups", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Aya Moss - Night Bus.wav", 31, 505), q = fold("Aya Moss - Day Bus.wav", 32, 506);
  await looseSetup();
  const undo = async (file, beside) => {
    const refs = (await core.tagAll({ only: file })).tag_report.undo;
    const copy = core.STATE.history[refs[0].key].find((e) => e.at === refs[0].at).undo.before;
    if (beside) wav(path.join(path.dirname(copy), beside), 5, 700);
    const v = await core.historyUndo({ refs });
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [1, []]);
    assert.ok(!fs.existsSync(copy));
    return path.dirname(copy);
  };
  // another recording somebody put beside the copy stays; a folder with nothing else goes
  const dir = await undo(p, "My only take.wav");
  assert.deepStrictEqual(fs.readdirSync(dir), ["My only take.wav"]);
  assert.ok(!fs.existsSync(await undo(q)));
});

testAsync("names kept from the files in Write tags can be undone, with the tag write and without one", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Own Name - Own Song.wav", 33, 515);
  const t = fold("Lark Veil - Old Pier.wav", 44, 516);
  await looseSetup();
  const st = core.STATE;
  st.libraries.find((l) => l.id === "lib1").playlist.tracks.push(track(91, "Old Pier", "Lark Veil", 44));
  st.assigned["91"] = t;
  // the files carry other names: in full (nothing left to write), and only the artist (the tags are still written)
  await core.matchInternals.writeTags(p, "Tag Artist", "Tag Song", "DL test");   // (the playlist's genre: the file lies with its files)
  await core.matchInternals.writeTags(t, "Tag Lark", "Tag Pier", "Trance");
  core.collDirty();
  const kept = async (file, id) => {
    const key = id ? String(id) : "x:" + file, was = JSON.stringify(st.edits[key] || null);
    const pv = await core.tagAll({ preview: true, only: file });
    const seen = pv.replaces.map((x) => x.sig);
    assert.strictEqual(seen.length, 1, JSON.stringify(pv));
    const v = await core.tagAll({ only: file, keep_file: true, seen });
    assert.strictEqual(v.tag_report.kept_own, 1, JSON.stringify(v.tag_report));
    assert.notStrictEqual(JSON.stringify(st.edits[key] || null), was);
    return { report: v.tag_report, key, was };
  };
  const undone = async (k) => {
    const v = await core.historyUndo({ refs: k.report.undo.filter((r) => !r.original) });
    assert.deepStrictEqual(v.undo_report.errors, []);
    assert.strictEqual(JSON.stringify(st.edits[k.key] || null), k.was);
    return v;
  };
  // a file in no playlist that has no edit: nothing is written, the Undo is there
  let k = await kept(p);
  assert.deepStrictEqual([k.report.done, k.report.undo.map((r) => r.key)], [0, ["f:" + p]], JSON.stringify(k.report));
  assert.deepStrictEqual(st.edits["x:" + p], { artist: "Tag Artist", title: "Tag Song" });
  let row = looseOf(await undone(k), p);
  assert.deepStrictEqual([row.artist, row.title], ["Own Name", "Own Song"]);
  // a playlist's file: the line is its track's
  k = await kept(t, 91);
  assert.ok(k.report.undo.some((r) => r.key === "t:91"), JSON.stringify(k.report));
  assert.deepStrictEqual(st.edits["91"], { artist: "Tag Lark", title: "Tag Pier" });
  row = (await undone(k)).tracks.find((r) => r.id === "91");
  assert.deepStrictEqual([row.artist, row.title], ["Lark Veil", "Old Pier"]);
  // a playlist's file that carries only another artist: its tags are written too, and one Undo takes back both
  const bare = t + ".bare.wav";
  assert.strictEqual(cp.spawnSync(core.FFMPEG, ["-nostdin", "-v", "error", "-y", "-i", t, "-map_metadata", "-1", "-c", "copy", "-metadata", "artist=Tag Lark", bare]).status, 0);
  fs.renameSync(bare, t);
  core.collDirty();
  const whole = fs.readFileSync(t);
  k = await kept(t, 91);
  assert.deepStrictEqual([k.report.done, k.report.undo.map((r) => [r.key, !!r.original])], [1, [["t:91", false], ["f:" + t, false]]], JSON.stringify(k.report));
  assert.deepStrictEqual(st.edits["91"], { artist: "Tag Lark", title: "" });
  assert.ok(!whole.equals(fs.readFileSync(t)));
  await undone(k);
  assert.ok(whole.equals(fs.readFileSync(t)), "the playlist's file is not as it was");
  // an edit typed in one field stays the user's and comes back as it was; the tags are written as well, and one
  // Undo takes back both
  await core.setEdit({ file: p, artist: "Typed Artist", title: "" });
  const bytes = fs.readFileSync(p);
  k = await kept(p);
  assert.deepStrictEqual([k.report.done, k.report.undo.length], [1, 2], JSON.stringify(k.report));
  assert.deepStrictEqual(st.edits["x:" + p], { artist: "Typed Artist", title: "Tag Song" });
  await undone(k);
  assert.ok(bytes.equals(fs.readFileSync(p)), "the file is not as it was");
  // the every-file run answers no Undo, but its name changes are in the history
  await core.setEdit({ file: p, artist: "", title: "" });
  const lines = () => (st.history["t:91"] || []).filter((e) => e.kind === "name" && !e.undone).length, before = lines();
  const seen = (await core.tagAll({ preview: true, all: true })).replaces.filter((x) => x.key === t).map((x) => x.sig);
  core.claimTagRun("tags");
  const rep = (await core.tagAll({ all: true, keep_file: true, seen })).tag_report;
  assert.deepStrictEqual([rep.kept_own, rep.undo, lines() - before], [1, undefined, 1], JSON.stringify(rep));
});

testAsync("a SoundCloud track found for a file makes it its playlist's, before that playlist is viewed", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("take_0042.wav", 32, 510), second = fold("take_0043.wav", 33, 520);
  await looseSetup();
  const lib2 = core.STATE.libraries.find((l) => l.id === "lib2");
  lib2.playlist.tracks.push(track(41, "Orla Finch - Night Ferry", "Orla Finch", 32));
  const found = { id: "41", url: "https://soundcloud.com/test/ferry", title: "Orla Finch - Night Ferry", user: "Orla Finch", dur: 32 };
  core.STATE.found["x:" + p] = { ...found };
  const before = fs.readFileSync(p);
  let v = await core.buildView();
  assert.strictEqual(core.STATE.active, "lib1");
  assert.ok(!looseOf(v, p), "listed as a file in no playlist");
  await core.tagAll({ loose: true });
  assert.ok(before.equals(fs.readFileSync(p)), "the file was rewritten");
  // the track has a file already: a second one found for it stays in no playlist, as its view has it
  core.STATE.assigned["41"] = p;
  core.STATE.found["x:" + second] = { ...found };
  core.collDirty();
  v = await core.buildView();
  assert.ok(looseOf(v, second) && !looseOf(v, p));
  delete core.STATE.found["x:" + p];
  delete core.STATE.found["x:" + second];
});

testAsync("a file of two playlists reads in Collection as the active one has it", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Quill - Harbor Lights.wav", 34, 530);
  await looseSetup();
  const [lib1, lib2] = ["lib1", "lib2"].map((id) => core.STATE.libraries.find((l) => l.id === id));
  lib1.playlist.tracks.push(track(51, "Harbor Lights", "Quill", 34));
  lib2.playlist.tracks.push(track(52, "Harbor Lights", "Quill", 34));
  core.STATE.edits["51"] = { artist: "Quill", title: "Harbor Lights One" };
  core.STATE.edits["52"] = { artist: "Quill", title: "Harbor Lights Two" };
  core.STATE.assigned["51"] = p;
  core.STATE.assigned["52"] = p;
  core.STATE.active = "lib2";
  try {
    core.collDirty();
    const row = (await core.collectionView()).files.find((f) => f.name === p);
    assert.deepStrictEqual([row.title, row.in[0].lib, row.in[0].id, row.in.length], ["Harbor Lights Two", "lib2", "52", 2]);
  } finally { core.STATE.active = "lib1"; }
});

testAsync("a file on two playlists, tagged with either one's genre, is tagged in both; a genre of a playlist it is not on is not", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Rook Ames - Tall Grass.wav", 36, 550), q = fold("Rook Ames - Low Sun.wav", 37, 560);
  await looseSetup();
  const [lib1, lib2] = ["lib1", "lib2"].map((id) => core.STATE.libraries.find((l) => l.id === id));
  lib1.playlist.tracks.push(track(61, "Tall Grass", "Rook Ames", 36), track(63, "Low Sun", "Rook Ames", 37));
  lib2.playlist.tracks.push(track(62, "Tall Grass", "Rook Ames", 36));
  Object.assign(core.STATE.assigned, { 61: p, 62: p, 63: q });
  await core.matchInternals.writeTags(p, "Rook Ames", "Tall Grass", lib1.playlist.title);
  await core.matchInternals.writeTags(q, "Rook Ames", "Low Sun", lib2.playlist.title);
  core.collDirty();
  const tagged = (v, id) => v.tracks.find((r) => r.id === String(id)).tagged;
  try {
    let v = await core.buildView();
    assert.deepStrictEqual([tagged(v, 61), tagged(v, 63)], [true, false], "q carries the genre of a playlist it is not on");
    core.STATE.active = "lib2";
    core.collDirty();
    v = await core.buildView();
    assert.strictEqual(tagged(v, 62), true, "the other playlist's genre is in the file: nothing to write here");
  } finally { core.STATE.active = "lib1"; }
});

testAsync("Undo of Write tags asks before it takes a later change by another app with it", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Pia Roth - Late Note.wav", 35, 540);
  await looseSetup();
  const before = fs.readFileSync(p);
  const ref = (await core.tagAll({ only: p })).tag_report.undo;
  // a comment typed in a tag editor afterwards: the same audio
  const other = p + ".other.wav";
  cp.spawnSync(core.FFMPEG, ["-v", "error", "-y", "-i", p, "-c", "copy", "-metadata", "comment=cue at bar 33", other]);
  fs.renameSync(other, p);
  const edited = fs.readFileSync(p);
  let v = await core.historyUndo({ refs: ref });
  assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors, v.undo_report.changed?.length], [0, [], 1], JSON.stringify(v.undo_report));
  assert.ok(edited.equals(fs.readFileSync(p)), "the comment is gone");
  v = await core.historyUndo({ refs: ref, confirm_changed: true });
  assert.strictEqual(v.undo_report.done, 1, JSON.stringify(v.undo_report));
  assert.ok(before.equals(fs.readFileSync(p)));
});

testAsync("a file renamed on disk is its other playlist's before that playlist is viewed", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const old = fold("pier take.wav", 36, 550), p = path.join(LOOSE, "Ivo Stern - Glass Pier.wav");
  await looseSetup();
  core.STATE.libraries.find((l) => l.id === "lib2").playlist.tracks.push(track(71, "Glass Pier", "Ivo Stern", 36));
  core.STATE.assigned["71"] = old;
  fs.renameSync(old, p);
  core.collDirty();
  const before = fs.readFileSync(p);
  const v = await core.buildView();
  assert.ok(!looseOf(v, p), "listed as a file in no playlist");
  await core.tagAll({ loose: true });
  assert.ok(before.equals(fs.readFileSync(p)), "the file was rewritten");
});

testAsync("a file pinned to an old upload is its new upload's in another playlist, not in no playlist", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("untitled bounce 4.wav", 33, 640);
  await looseSetup();
  const st = core.STATE, rows = st.libraries.find((l) => l.id === "lib2").playlist.tracks, had = rows.length;
  rows.push({ ...track(82, "Salt Road", "Nia Holt", 200), was: [{ id: "81", at: 1, names: ["Nia Holt - Salt Road"] }] });
  st.assigned["81"] = p;
  core.collDirty();
  assert.ok(!looseOf(await core.buildView(), p), "listed as a file in no playlist");
  rows.length = had;
  delete st.assigned["81"];
  core.collDirty();
  assert.ok(looseOf(await core.buildView(), p));
});

testAsync("Clean up backups takes the Undo of a tag write with its copy; the change before it can be undone", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Rho Mint - Paper Kite.wav", 37, 560);
  await looseSetup();
  const named = (await core.setEdit({ file: p, artist: "Rho Mint", title: "Paper Kite II" })).undo_ref;
  const write = async () => {
    const ref = (await core.tagAll({ only: p })).tag_report.undo[0];
    return core.STATE.history[ref.key].find((e) => e.at === ref.at).undo.before;
  };
  const first = await write();
  await core.cleanBackups();
  const lines = core.historyOf({ file: p }).entries.map((e) => [e.kind, e.undoable, e.can_undo]);
  assert.deepStrictEqual(lines, [["tags", false, false], ["name", true, true]]);
  const v = await core.historyUndo({ refs: [named] });
  assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [1, []]);
  // a later copy gets a path no earlier Undo line names
  await core.setEdit({ file: p, artist: "Rho Mint", title: "Paper Kite III" });
  assert.notStrictEqual(await write(), first);
});

testAsync("the name of another playlist's file saved as Collection shows it changes nothing", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const p = fold("Dusk - Summer Bells.wav", 38, 570);
  await looseSetup();
  core.STATE.libraries.find((l) => l.id === "lib2").playlist.tracks.push(track(81, "Summer Bells", "Dusk", 38));
  core.collDirty();
  const row = (await core.collectionView()).files.find((f) => f.name === p);
  assert.deepStrictEqual([row.in[0].lib, row.in[0].id], ["lib2", "81"]);
  const v = await core.setEdit({ id: "81", lib: "lib2", artist: row.artist, title: row.title });
  assert.deepStrictEqual([v.unchanged, v.undo_ref, core.STATE.edits["81"]], [true, undefined, undefined]);
  await core.setEdit({ id: "81", lib: "lib2", artist: "Dusk", title: "Winter Bells" });
  assert.deepStrictEqual(core.STATE.edits["81"], { artist: "Dusk", title: "Winter Bells" });
});

test("the Guide says that Prepare's list holds names, tags, file names, conversions and files in no playlist", () => {
  for (const [lang, words] of [["en", ["a name to check", "tags", "file name", "conversion", "files in no playlist"]],
    ["pl", ["sprawdzenia nazwy", "tagów", "zmiany nazwy pliku", "konwersji", "pliki bez playlisty"]]]) {
    const guide = fs.readFileSync(path.join(__dirname, "..", "web", "lang", lang, "guide.js"), "utf8");
    const text = /i9: \{ name: '(?:Files needing attention|Pliki wymagające uwagi)', text: '([^']*)'/.exec(guide)[1];
    for (const w of words) assert.ok(text.includes(w), `${lang}: "${w}" is not in: ${text}`);
  }
});

test("Delete backups says which tag writes lose their Undo: files in no playlist, and playlist files that kept their names", () => {
  for (const [lang, ...words] of [["en", "files in no playlist", "playlist files"], ["pl", "plikach bez playlisty", "plikach z playlisty"]]) {
    const s = {};
    for (const area of ["settings", "tags"])
      new Function("I18N", fs.readFileSync(path.join(__dirname, "..", "web", "lang", lang, area + ".js"), "utf8"))({ add: (_l, a, v) => { s[a] = v; } });
    for (const body of [s.settings.cleanBackups.body1, s.settings.cleanBackups.body2])
      for (const w of [...words, `<b>${s.tags.replaceAsk.keep}</b>`]) assert.ok(body.includes(w), `${lang}: "${w}" is not in: ${body}`);
  }
});

test("the Guide's tips on files in no playlist name Write tags and Rename files, in both languages", () => {
  for (const lang of ["en", "pl"]) {
    const s = {};
    for (const area of ["guide", "tags", "prepare"])
      new Function("I18N", fs.readFileSync(path.join(__dirname, "..", "web", "lang", lang, area + ".js"), "utf8"))({ add: (_l, a, v) => { s[a] = v; } });
    for (const tip of [s.guide.extras.s2.t1, s.guide.prepare.s2.t2])
      for (const step of [s.tags.writeTags, s.prepare.rename.button]) assert.ok(tip.includes(`<b>${step}</b>`), `${lang}: "${step}" is not in: ${tip}`);
  }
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

testAsync("Track analysis finds rekordbox's row of a file whose name is decomposed on disk, on a Mac", async () => {
  const dir = path.join(tmp, "nfd"), name = "Żółć.wav";
  wav(path.join(dir, name.normalize("NFD")), 1);
  await core.collectionOp({ op: "add_root", dir, subfolders: true });
  core.collDirty();
  const p = (await core.collectionFiles()).find((f) => f.base.normalize("NFC") === name.normalize("NFC")).path;
  const list = await core.keysList(new Map([[core.rbPathKey(p.normalize("NFC")), { key: "Am", bpm: 128 }]]), null);
  const f = list.files.find((x) => x.path === p);
  assert.strictEqual(f.key, null);
  assert.deepStrictEqual(f.rb, process.platform === "darwin" ? { key: "Am", cam: "8A", bpm: 128, cues: 0 } : null);
});

testAsync("a run over more files than the history holds keeps every line its Undo needs; older lines go", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const names = ["Uma Reed - One.wav", "Uma Reed - Two.wav", "Uma Reed - Three.wav"], ps = names.map((n, i) => fold(n, 45 + i, 600 + i));
  const other = fold("Uma Reed - Apart.wav", 49, 610);
  await looseSetup();
  const st = core.STATE, limit = core.matchInternals.HISTORY, full = limit.keys;
  for (const p of ps) await core.matchInternals.writeTags(p, "Tag Reed", "Tag " + path.basename(p, ".wav"), "DL test");   // (the playlist's genre: they lie with its files)
  core.collDirty();
  const mine = () => Object.keys(st.history).filter((k) => ps.some((p) => k === "f:" + p));
  try {
    limit.keys = 1;
    const seen = (await core.tagAll({ preview: true, loose: true })).replaces.filter((x) => ps.includes(x.key)).map((x) => x.sig);
    assert.strictEqual(seen.length, 3);
    let v = await core.tagAll({ loose: true, keep_file: true, seen });
    assert.deepStrictEqual([v.tag_report.kept_own, mine().length], [3, 3], JSON.stringify(v.tag_report));
    // a change made after the run has its Undo too, and takes none of the run's lines
    const later = (await core.setEdit({ file: other, artist: "Else", title: "Where" })).undo_ref;
    assert.strictEqual(mine().length, 3);
    const back = await core.historyUndo({ refs: [later] });
    assert.deepStrictEqual([back.undo_report.done, back.undo_report.errors], [1, []]);
    v = await core.historyUndo({ refs: v.tag_report.undo.filter((r) => ps.some((p) => r.key === "f:" + p)) });
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [3, []]);
    for (const p of ps) assert.strictEqual(st.edits["x:" + p], undefined);
    // Rename files and Delete, the other runs: each keeps its own, and the lines of the run before go
    for (const p of ps) { st.edits["x:" + p] = { artist: "Uma Reed", title: path.basename(p, ".wav").slice(11) + " More" }; }
    v = await core.renameFiles({ pattern: "at", keys: ps });
    assert.deepStrictEqual([v.rename_report.done, Object.keys(st.history).length <= 3 + limit.keys], [3, true], JSON.stringify(v.rename_report));
    v = await core.historyUndo({ refs: v.rename_report.undo });
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [3, []]);
    core.collDirty();
    v = await core.deleteFiles({ files: ps });
    assert.deepStrictEqual([v.delete_report.done, mine().length], [3, 3], JSON.stringify(v.delete_report));
    v = await core.historyUndo({ refs: v.delete_report.undo });
    assert.deepStrictEqual([v.undo_report.done, v.undo_report.errors], [3, []]);
    assert.ok(ps.every((p) => fs.existsSync(p)));
  } finally { limit.keys = full; }
});

// ffmpeg opens a file without letting others delete it: on Windows a rename, replace or delete of a file the duplicate
// fingerprints are reading fails (EBUSY), so a run's lease stops those reads first and starts none until it lets go
testAsync("a run's files are held from the duplicate fingerprints: their reads stop before it changes them", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const a = fold("Vera Lind - Held.wav", 70, 700), b = fold("Vera Lind - Held Too.wav", 70, 701);
  const { READING: reading, readUnheld } = core.matchInternals, keyOf = (p) => path.resolve(p).normalize("NFC");
  const busy = () => [a, b].filter((p) => reading.has(keyOf(p)));
  const until = async (ok, what) => {
    for (const end = Date.now() + 60000; !ok(); await new Promise((r) => setTimeout(r, 20)))
      if (Date.now() > end) throw new Error("timed out waiting for " + what);
  };
  const pending = async () => { core.collDirty(); return (await core.collectionView()).dups_pending; };
  await until(() => !core.DUP_JOB.running, "the fingerprints of earlier tests");
  // a read in flight (at the file's own pace: it lasts its 70 s) is stopped by the lease, and has ended when it is given
  const slow = readUnheld(a, ["-v", "error", "-nostdin", "-re", "-i", a, "-f", "s16le", "-"], 120000);
  assert.deepStrictEqual(busy(), [a]);
  const started = Date.now();
  let lease = await core.fileLease([a, b], "test");
  try {
    assert.deepStrictEqual(busy(), []);
    assert.strictEqual(await slow, null);
    assert.ok(Date.now() - started < 30000);
    const moved = a.replace(/\.wav$/, " (moved).wav");
    fs.renameSync(a, moved); fs.renameSync(moved, a);
    // held: the view queues them (one length) but the job reads neither, and keeps no fingerprint of them
    await looseSetup();
    await until(() => !core.DUP_JOB.running, "the fingerprints while held");
    assert.deepStrictEqual(busy(), []);
    assert.ok(await pending() > 0);
    assert.strictEqual(await readUnheld(b, ["-v", "error", "-nostdin", "-i", b, "-f", "s16le", "-"], 60000), null);
  } finally { lease.release(); }
  lease.release();   // a second release lets go of nothing more
  // two runs holding one file: it stays held until both let go
  lease = await core.fileLease([a], "test");
  const other = await core.fileLease([a], "test");
  lease.release();
  assert.strictEqual(await readUnheld(a, ["-v", "error", "-nostdin", "-t", "1", "-i", a, "-f", "s16le", "-"], 60000), null);
  other.release();
  assert.ok((await readUnheld(a, ["-v", "error", "-nostdin", "-t", "1", "-i", a, "-f", "s16le", "-"], 60000)).length > 0);
  // once let go, the next view fingerprints them
  for (let i = 0; i < 5 && await pending(); i++) await until(() => !core.DUP_JOB.running, "the fingerprints after the release");
  assert.strictEqual(await pending(), 0);
});

// the waveform, the grid and the close zoom read a file for someone who waits for them: while a run holds the file they
// wait for it (a read it stopped starts again once it has let go, and keeps what the file is then)
testAsync("the waveform, the grid and the close zoom wait for a run that holds the file, and stop for one that comes", async () => {
  if (!HAS_FFMPEG) return "no ffmpeg here";
  const a = fold("Vera Lind - Waiting.wav", 70, 710);
  const { READING: reading } = core.matchInternals, keyOf = (p) => path.resolve(p).normalize("NFC");
  const settled = (p) => { let done = false; p.then(() => { done = true; }, () => { done = true; }); return new Promise((r) => setTimeout(() => r(done), 400)); };
  // held first: none of them starts a read
  let lease = await core.fileLease([a], "test");
  try {
    const asked = [core.peaks(a), core.rawOf(a), core.detectGrid(a, 0)];
    assert.deepStrictEqual(await Promise.all(asked.map(settled)), [false, false, false]);
    assert.strictEqual(reading.has(keyOf(a)), false);
    lease.release(); lease = null;
    const [wave, raw, grid] = await Promise.all(asked);
    assert.ok(wave.n > 0 && raw.length > 0 && (grid === null || grid.bpm > 0));
  } finally { lease?.release(); }
  // a read in flight (at the file's own pace) is stopped by a run that comes: it has ended when the lease is given, and
  // its answer is that of the file after the run's change
  const slow = core.readWhenFree(a, ["-v", "error", "-nostdin", "-re", "-t", "30", "-i", a, "-f", "s16le", "-"], 120000);
  assert.strictEqual(reading.get(keyOf(a)).size, 1);
  lease = await core.fileLease([a], "test");
  assert.strictEqual(reading.has(keyOf(a)), false);
  assert.strictEqual(await settled(slow), false);
  const before = fs.statSync(a);
  fs.appendFileSync(a, Buffer.alloc(2));   // what the run did to it
  lease.release();
  const got = await slow;
  const after = fs.statSync(a);
  assert.deepStrictEqual([got.size, got.mtime], [after.size, Math.floor(after.mtimeMs)]);
  assert.notStrictEqual(got.size, before.size);
  assert.ok(got.raw.length > 0);
  // two reads of one file at once are both stopped (neither hides the other)
  const two = [1, 2].map(() => core.readWhenFree(a, ["-v", "error", "-nostdin", "-re", "-t", "30", "-i", a, "-f", "s16le", "-"], 120000));
  assert.strictEqual(reading.get(keyOf(a)).size, 2);
  lease = await core.fileLease([a], "test");
  assert.strictEqual(reading.has(keyOf(a)), false);
  lease.release();
  assert.ok((await Promise.all(two)).every((r) => r.raw.length > 0));
});

// Rename compares the sounds of a file and its backup, each read by an ffmpeg: it answers once both have ended, also when
// one fails while the other waits for its next part (a stand-in for a read of slow storage; never real-time luck)
testAsync("soundsAlike stops both reads at once when one fails while the other waits, and answers", async () => {
  const { EventEmitter } = require("events"), { PassThrough } = require("stream");
  const size = 2000, second = 4000, chunk = Buffer.alloc(size);
  const child = () => {
    const c = new EventEmitter();
    c.stdout = new PassThrough(); c.killed = false;
    // as a process's: it closes once its output has ended and been read (or dropped)
    const closes = (code) => {
      if (c.stdout.closed) return c.emit("close", code);
      c.stdout.once("close", () => c.emit("close", code));
      if (!c.stdout.destroyed) c.stdout.end();
    };
    c.kill = () => { c.killed = true; setImmediate(() => closes(null)); return true; };
    c.finish = (code) => setImmediate(() => closes(code));
    return c;
  };
  const answer = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("no answer while the other read waits")), 5000))]);
  const { soundsAlike, soundRead } = core.matchInternals;
  // one read has its first part and then nothing; the other's decoder fails
  let waits = child(), fails = child();
  waits.stdout.write(chunk); fails.stdout.write(chunk);
  setTimeout(() => fails.finish(1), 50);
  assert.strictEqual(await answer(soundsAlike([soundRead(waits, size), soundRead(fails, size)], [1, 1], second)), false);
  assert.strictEqual(waits.killed, true);   // killed, not waited for
  // the same with the failing read first
  waits = child(); fails = child();
  waits.stdout.write(chunk); fails.stdout.write(chunk);
  setTimeout(() => fails.finish(1), 50);
  assert.strictEqual(await answer(soundsAlike([soundRead(fails, size), soundRead(waits, size)], [1, 1], second)), false);
  assert.strictEqual(waits.killed, true);
  // sounds that differ: both reads are stopped
  const one = child(), other = child();
  one.stdout.write(Buffer.alloc(size, 0)); other.stdout.write(Buffer.alloc(size, 100));
  assert.strictEqual(await answer(soundsAlike([soundRead(one, size), soundRead(other, size)], [1, 1], second)), false);
  assert.deepStrictEqual([one.killed, other.killed], [true, true]);
  // the same sound, read to its end by both: alike
  const x = child(), y = child();
  for (const c of [x, y]) { c.stdout.write(chunk); c.stdout.write(chunk); c.finish(0); }
  assert.strictEqual(await answer(soundsAlike([soundRead(x, size), soundRead(y, size)], [1, 1], second)), true);
  // one shorter than the file is long: not alike
  const s1 = child(), s2 = child();
  for (const c of [s1, s2]) { c.stdout.write(chunk); c.finish(0); }
  assert.strictEqual(await answer(soundsAlike([soundRead(s1, size), soundRead(s2, size)], [1, 1], second)), false);
});

// every moved file looks its row up in the playlist it goes into; matching all the others for that made Move all
// several times slower with many playlists
testAsync("moving a download in matches the active playlist only", async () => {
  const COLL = path.join(tmp, "coll"), DL = path.join(tmp, "dl");
  await looseSetup();
  const st = core.STATE, cache = core.matchInternals.MATCH_CACHE;
  st.libraries.find((l) => l.id === "lib1").playlist.tracks.push(track(41, "Moss Arden - Slow River", "Moss Arden", 16));
  st.libraries.push({ id: "lib3", uid: "c1b2c3d4e5f60718", dir: "", url: "https://soundcloud.com/test/sets/three", acq_init: true,
    playlist: { title: "Third", url: "https://soundcloud.com/test/sets/three", tracks: [track(42, "Nobody - Nothing Here", "Nobody", 99)] } });
  const dl = wav(path.join(DL, "Moss Arden - Slow River.wav"), 16, 480);
  assert.strictEqual(st.active, "lib1");
  cache.clear();
  // the track has a file already (guessed by its length): the move names it
  const has = (await core.buildView(st.libraries.find((l) => l.id === "lib1"))).tracks.find((t) => String(t.id) === "41").file;
  cache.clear();
  const hasNow = fs.statSync(has);
  const r = await core.inboxMoveOne({ file: path.basename(dl), id: 41, replace: has, replace_stamp: hasNow.size + ":" + hasNow.mtimeMs });
  assert.strictEqual(st.assigned["41"], path.join(COLL, "Moss Arden - Slow River.wav"));
  assert.strictEqual(r.track_id, 41);
  assert.deepStrictEqual([...cache.keys()], ["lib1"]);
  // the page's own view does ask every playlist: it lists the files in none
  await core.buildView();
  assert.ok(cache.has("lib3"), [...cache.keys()].join());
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
