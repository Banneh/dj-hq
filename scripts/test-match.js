/* Offline checks of the library auto-matcher and its Check file doubts (matchFiles in src/core.ts).
 *
 *   npm run test:match
 *
 * The state is a fresh one in a temp folder; the files are made-up records (no folder is
 * scanned, nothing is moved or tagged). */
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

// the database stays open (and locked) until shutdown: Windows can't delete it before
core.shutdown();
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
catch { console.log("(temp folder left: " + tmp + ")"); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
