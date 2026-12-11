/* Offline checks of the suggested cues (src/cuesuggest.ts and core.suggestCues).
 *
 *   npm run test:cues
 *
 * The tracks are made up: waveform bands per column and drums and bass per beat, built from sections of bars
 * (kick, bass, everything, a break, a quiet or fading end), at 128 BPM. One synthetic WAV of the first of them
 * goes through core.suggestCues in a temp folder, with a stand-in for the rekordbox side (skipped when ffmpeg does not run). */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const core = require("../dist/core");
const { suggest, phraseFixes } = require("../dist/cuesuggest");

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  });
}

const BEAT = 60000 / 128, BAR = 4 * BEAT, FIRST = 130, COLS = 2400;
/** the three bytes (low, mid, high) of a column in each kind of section */
const SOUND = { FULL: [230, 180, 120], KICK: [220, 40, 110], HATS: [0, 0, 110], BREAK: [20, 170, 60], QUIET: [6, 10, 4],
  BASS: [200, 120, 20], PAD: [230, 180, 120],
  // a soft ambient intro (about -27 dB, under the 4 % a bar needs to count), digital silence, and bass and drums with
  // hardly any mids or highs above them (one band's power at 0.2 % of its loud level)
  AMBIENT: [48, 40, 20], SILENT: [0, 0, 0], THIN: [220, 40, 20] };
/** the drums and bass of a beat in each kind of section, 1 = the track's loud level */
const LEVELS = { FULL: [1, 1], KICK: [1, 0.1], HATS: [0, 0], BREAK: [0, 0.05], QUIET: [0, 0], BASS: [0, 1],
  PAD: [0, 1], AMBIENT: [0, 0], SILENT: [0, 0], THIN: [1, 1] };
const CASE1 = [["KICK", 32], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]];
/** a section is [kind, bars, [gain at its start, at its end]?] */
const barKinds = (sections) => sections.flatMap(([kind, n]) => Array(n).fill(kind));
/** the time of a bar's first beat */
const at = (bar, first = FIRST) => first + bar * BAR;
/** what plays `bar` bars (with a fraction) after the first section's start: its kind and gain, or null */
function soundAt(sections, bar) {
  let a = 0;
  for (const [kind, n, [g0, g1] = [1, 1]] of sections) {
    if (bar >= a && bar < a + n) return { kind, gain: g0 + (g1 - g0) * (bar - a) / n };
    a += n;
  }
  return null;
}

/** a made-up track: its first section starts at `first`, one second of nothing follows the last one;
 *  the beats start at `from` */
function track(sections, { first = FIRST, from = first, sound = SOUND } = {}) {
  const durMs = at(barKinds(sections).length, first) + 1000;
  const bands = new Uint8Array(COLS * 3);
  for (let c = 0; c < COLS; c++) {
    const x = soundAt(sections, ((c + 0.5) / COLS * durMs - first) / BAR);
    if (x) bands.set(sound[x.kind].map((v) => Math.round(v * Math.sqrt(x.gain))), c * 3);
  }
  const beats = [], drums = [], bass = [];
  for (let t = from; t <= durMs; t += BEAT) {
    const x = soundAt(sections, (t - first) / BAR + 1e-6);
    beats.push(t);
    drums.push(x ? LEVELS[x.kind][0] * x.gain : 0);
    bass.push(x ? LEVELS[x.kind][1] * x.gain : 0);
  }
  return { n: COLS, bands, durMs, beats, drums, bass, first: 0, by: 4 };
}
/** phrases starting at these bars, the first one an Intro */
const phrasesAt = (bars) => bars.map((b, i) => ({ ms: at(b), intro: i === 0 }));

/** `got` holds exactly the wanted suggestions, given in bars from the first beat: {id: [from, to?]} */
function same(got, want, { first = FIRST, within = 2 } = {}) {
  const say = JSON.stringify(got.map((s) => [s.id, (s.ms - first) / BAR, s.out == null ? null : (s.out - first) / BAR]));
  assert.deepStrictEqual(got.map((s) => s.id), ["intro", "in", "out"].filter((id) => want[id]), say);
  for (const s of got) {
    const [from, to] = want[s.id];
    assert.ok(Number.isInteger(s.ms) && Math.abs(s.ms - at(from, first)) <= within, s.id + " starts elsewhere: " + say);
    if (to == null) assert.strictEqual(s.out, null, s.id + " is a point: " + say);
    else assert.ok(Number.isInteger(s.out) && Math.abs(s.out - at(to, first)) <= within, s.id + " ends elsewhere: " + say);
    if (want.alt && s.id === "in") assert.ok(Number.isInteger(s.alt) && Math.abs(s.alt - at(want.alt, first)) <= within, "the alternative is elsewhere: " + say);
    else assert.strictEqual(s.alt, undefined, s.id + " has an alternative: " + say);
  }
}

const WANT1 = { intro: [28, 32], in: [32], out: [112, 144] };

test("1. intro, everything, break, everything, outro: loop before the entry, the entry, the last 32 bars", () => {
  same(suggest(track(CASE1)), WANT1);
});

test("2. a quiet end: the end loop does not run into it", () => {
  same(suggest(track([["KICK", 32], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 16], ["QUIET", 16]])),
    { intro: [28, 32], in: [32], out: [80, 112] });
});

test("2. more than 8 quiet bars inside the last 32, none at their end: the end loop is an earlier one", () => {
  const sections = [["KICK", 32], ["FULL", 64], ["KICK", 12], ["QUIET", 9], ["KICK", 27]];
  same(suggest({ ...track(sections), phrases: phrasesAt([0, 32, 72, 104]) }), { intro: [28, 32], in: [32], out: [64, 96] });
});

test("3. the bass leaves before the entry: the intro loop comes before that", () => {
  const got = suggest(track([["KICK", 28], ["HATS", 4], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]));
  same(got.filter((s) => s.id !== "out"), { intro: [24, 28], in: [32] });
});

const CASE4 = [["KICK", 20], ["FULL", 30], ["BREAK", 14], ["FULL", 32], ["KICK", 36]];
const phrases4 = (fill = null) => [0, 20, 50, 64, 96].map((b, i) => ({ ms: at(b), intro: i === 0, fill: i === 0 ? fill : null }));

test("4. the given phrases lead: the intro ends where its phrase ends", () => {
  same(suggest({ ...track(CASE4), phrases: phrases4() }), { intro: [16, 20], in: [20], out: [96, 128] });
});

test("4. a fill does not move the loop", () => {
  same(suggest({ ...track(CASE4), phrases: phrases4(at(19)) }), { intro: [16, 20], in: [20], out: [96, 128] });
});

test("4. an intro phrase that ends before everything plays: the intro loop ends with the phrase", () => {
  const phrases = [0, 16, 32, 64, 80, 112].map((b, i) => ({ ms: at(b), intro: i === 0, fill: null }));
  same(suggest({ ...track(CASE1), phrases }), { intro: [12, 16], in: [32], out: [112, 144] });
});

test("5. a grid that does not know the \"one\": the phrases are found to the beat", () => {
  same(suggest({ ...track(CASE1, { first: 630, from: 630 - BEAT }), by: 1 }), WANT1, { first: 630 });
});

test("6. a silent file: nothing", () => {
  const nothing = Object.fromEntries(Object.keys(SOUND).map((k) => [k, [0, 0, 0]]));
  assert.deepStrictEqual(suggest(track(CASE1, { sound: nothing })), []);
});

test("7. a short loud track: only where everything plays", () => {
  same(suggest(track([["FULL", 20]])), { in: [0] });
});

/** the suggestions of `sections`, without phrases and with them starting at `bars` */
const bothWays = (sections, bars) => [suggest(track(sections)), suggest({ ...track(sections), phrases: phrasesAt(bars) })];

test("8. a full 8-bar intro with a fill: the loop is its last 4 bars, not its first", () => {
  const sections = [["KICK", 7], ["HATS", 1], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["KICK", 32]];
  for (const got of bothWays(sections, [0, 8, 40, 56, 96])) same(got, { intro: [4, 8], in: [8], out: [96, 128] });
});

test("9. the second cue is where bass and drums first play together, not one of them alone", () => {
  const rest = [["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]];
  const entry = (sections) => (suggest(track(sections)).find((s) => s.id === "in").ms - FIRST) / BAR;
  assert.ok(Math.abs(entry([["BASS", 16], ...rest]) - 16) < 0.01, "the drums come to the bass");
  assert.ok(Math.abs(entry([["KICK", 16], ["BASS", 16], ...rest]) - 32) < 0.01, "kick, then bass, then both");
  // PAD fills all three bands like everything does, but nothing beats in it: how full it is says nothing
  assert.ok(Math.abs(entry([["PAD", 16], ...rest]) - 16) < 0.01, "as full as everything, without drums");
});

test("10. the last 8 bars fade out: the end loop ends before them", () => {
  const sections = [["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 48], ["FULL", 8, [1, 0]]];
  for (const got of bothWays(sections, [0, 16, 48, 64, 112])) same(got.filter((s) => s.id === "out"), { out: [80, 112] });
});

test("11. a slow fade over 16 bars, never quiet: the end loop ends before it", () => {
  const sections = [["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["FULL", 16, [1, 0.3]]];
  for (const got of bothWays(sections, [0, 16, 48, 64, 104])) same(got.filter((s) => s.id === "out"), { out: [72, 104] });
});

test("12. the bass or the drums leave for the last 8 bars: the end loop ends before that", () => {
  for (const tail of ["KICK", "BASS"]) {
    const got = suggest(track([["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 40], [tail, 8]]));
    same(got.filter((s) => s.id === "out"), { out: [72, 104] });
  }
});

test("13. phrase corrections: only the start the sound contradicts, by whole bars", () => {
  const t = track([["KICK", 8], ["FULL", 40], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]);
  const fixes = (bars) => phraseFixes(t, bars.map((b) => b * 4), 128 * 4);
  assert.deepStrictEqual(fixes([0, 16, 48, 64, 96]), [{ i: 1, bars: -8 }]);
  assert.deepStrictEqual(fixes([0, 8, 48, 64, 96]), []);
});

/** phrases at these bars, the ones before `ends` Intro phrases */
const introsTo = (bars, ends) => bars.map((b) => ({ ms: at(b), intro: b < ends }));
const REST = [["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]];

test("14. a soft ambient intro, under 4 % of the loud level the whole way: the loop is still its last 4 bars", () => {
  const got = suggest(track([["AMBIENT", 16], ...REST]));
  same(got, { intro: [12, 16], in: [16], out: [96, 128] });
});

test("14. a really silent lead-in: no intro loop, the others stay", () => {
  const got = suggest(track([["SILENT", 16], ...REST]));
  same(got, { in: [16], out: [96, 128] });
});

test("14. the entry on the first beat: no room for an intro loop", () => {
  same(suggest(track(REST)), { in: [0], out: [80, 112] });
});

test("14. quiet bars first and a soft intro after them: the loop is the last 4 bars before the entry", () => {
  same(suggest(track([["SILENT", 8], ["AMBIENT", 8], ...REST])), { intro: [12, 16], in: [16], out: [96, 128] });
});

test("15. an Intro phrase that ends before 4 bars, the entry later: the loop is before the entry", () => {
  const phrases = [0, 2, 16, 48, 64, 96].map((b, i) => ({ ms: at(b), intro: b < 2 }));
  same(suggest({ ...track([["KICK", 16], ...REST]), phrases }), { intro: [12, 16], in: [16], out: [96, 128] });
});

test("15. a 3-bar Intro phrase over a silent lead-in leaves no loop: the entry has one", () => {
  const phrases = introsTo([0, 3, 16, 48, 64, 96], 3);
  same(suggest({ ...track([["SILENT", 3], ["KICK", 13], ...REST]), phrases }), { intro: [12, 16], in: [16], out: [96, 128] });
});

test("16. the second cue is where the mids and the highs play too, not only bass and drums", () => {
  const got = suggest(track([["KICK", 8], ["THIN", 16], ["FULL", 24], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]));
  const inn = got.find((x) => x.id === "in");
  assert.ok(Math.abs((inn.ms - FIRST) / BAR - 24) < 0.01, JSON.stringify(got));
});

test("16. no place where everything plays: the first place where bass and drums play does", () => {
  const got = suggest(track([["KICK", 8], ["THIN", 40], ["BREAK", 16], ["THIN", 32], ["KICK", 32]]));
  const inn = got.find((x) => x.id === "in");
  assert.ok(inn && Math.abs((inn.ms - FIRST) / BAR - 8) < 0.01 && inn.alt === undefined, JSON.stringify(got));
});

test("17. an Intro phrase that ends after the entry: the second cue is after the loop, the earlier place is its alternative", () => {
  const phrases = [0, 16, 32, 64, 80, 112].map((b) => ({ ms: at(b), intro: b < 32 }));
  same(suggest({ ...track([["KICK", 16], ["FULL", 48], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]), phrases }),
    { intro: [28, 32], in: [32], out: [112, 144], alt: 16 });
});

test("17. nothing after the loop but earlier places: the earlier one is the cue, with no alternative", () => {
  const phrases = [0, 8, 28].map((b) => ({ ms: at(b), intro: b < 28 }));
  same(suggest({ ...track([["KICK", 8], ["FULL", 24]]), phrases }), { intro: [24, 28], in: [8] });
});

test("17. without an intro loop the first place is the cue, with no alternative", () => {
  same(suggest(track([["KICK", 8], ["FULL", 24]])), { intro: [4, 8], in: [8] });
});

// ---------------- through core.suggestCues, on a synthetic WAV ----------------

const SR = 8000;
/** a mono 16-bit WAV of the sections: the kick a 55 Hz sine decaying on each beat, the bass a steady 80 Hz
 *  sine, the middle a steady 620 Hz tone, the hats noise between the beats (seeded, so every run makes the same
 *  file) */
function wav(file, seconds, sections) {
  const bars = barKinds(sections), n = Math.round(seconds * SR);
  const data = Buffer.alloc(44 + n * 2);
  data.write("RIFF", 0); data.writeUInt32LE(36 + n * 2, 4); data.write("WAVEfmt ", 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(SR, 24); data.writeUInt32LE(SR * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write("data", 36); data.writeUInt32LE(n * 2, 40);
  let seed = 1;
  const noise = () => (seed = (seed * 48271) % 2147483647) / 2147483647 * 2 - 1;
  for (let i = 0; i < n; i++) {
    const ms = i / SR * 1000 - FIRST, kind = ms < 0 ? null : bars[Math.floor(ms / BAR)], x = noise();
    if (!kind) continue;
    const inBeat = ms % BEAT;
    let v = 0;
    if (kind === "KICK" || kind === "FULL") v += 0.5 * Math.sin(2 * Math.PI * 55 * inBeat / 1000) * Math.exp(-inBeat / 100);
    if (kind === "FULL" || kind === "BASS") v += 0.2 * Math.sin(2 * Math.PI * 80 * i / SR);
    if (kind === "FULL" || kind === "BREAK") v += 0.25 * Math.sin(2 * Math.PI * 620 * i / SR);
    if (kind !== "BASS" && inBeat > BEAT / 2) v += 0.1 * x;
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, data);
}

const runs = () => { try { execFileSync(core.FFMPEG, ["-version"], { stdio: "ignore" }); return true; } catch { return false; } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-cues-"));
if (runs()) {
  const music = path.join(tmp, "music"), long = path.join(music, "long.wav"), short = path.join(music, "short.wav");
  fs.mkdirSync(music);
  core.init(path.join(tmp, "data"), false);
  core.STATE.collection.roots = [{ id: "r1", path: music }];
  wav(long, at(barKinds(CASE1).length) / 1000 + 1, CASE1);
  wav(short, 5, [["FULL", 3]]);
  /** what the stand-in rekordbox has for the long file: a grid that stops at beat 400 (DJ HQ goes on at its
   *  last tempo) and phrases of its own, with a fill-in at the intro's end */
  const rbTrack = {
    info: (p) => p !== long ? { in_rb: false, cues: [], grid: null } : {
      in_rb: true, cues: [],
      grid: Array.from({ length: 400 }, (_, k) => ({ ms: FIRST + k * BEAT, n: k % 4 + 1, bpm: 128 })),
      phrases: { mood: 1, end_beat: 144 * 4 + 1, list: [[0, 1], [24, 1], [32, 2], [64, 3], [80, 2], [104, 6]].map(([bar, kind]) =>
        ({ beat: bar * 4 + 1, kind, fill: bar === 24, beat_fill: bar === 24 ? 31 * 4 + 1 : 0 })) },
    },
    write: async () => { throw new Error("suggestions write nothing"); },
    undo: async () => { throw new Error("suggestions write nothing"); },
  };
  const RB_WANT = { intro: [28, 32], in: [32], out: [112, 144] };
  /** its last phrase starts 8 bars before the outro does */
  const RB_FIXES = [{ from: 6, beat: 112 * 4 + 1 }];

  test("core.suggestCues: a hand grid and the file's own loudness", async () => {
    core.setTrackGrid({ path: long, grid: { bpm: 128, ms: FIRST } });
    const got = await core.suggestCues({ path: long });
    same(got.suggestions, WANT1, { within: 5 });
    assert.deepStrictEqual(got.fixes, [], "no phrases, nothing to correct");
  });

  test("core.suggestCues: rekordbox's grid and phrases, also its phrases under a hand grid", async () => {
    core.setRbTrack(rbTrack);
    try {
      const hand = await core.suggestCues({ path: long });
      same(hand.suggestions, RB_WANT, { within: 5 });
      assert.deepStrictEqual(hand.fixes, RB_FIXES);
      core.setTrackGrid({ path: long, grid: null });
      const own = await core.suggestCues({ path: long });
      same(own.suggestions, RB_WANT, { within: 5 });
      assert.deepStrictEqual(own.fixes, RB_FIXES);
      assert.strictEqual(core.trackOf({ path: long }).cues, null, "nothing is kept as the file's cues");
    } finally { core.setRbTrack(null); }
  });

  test("core.suggestCues: a file with no grid says so", async () => {
    await assert.rejects(core.suggestCues({ path: short }), { code: "suggest_no_grid" });
  });

  test("core.suggestCues: a file over 20 minutes is refused", async () => {
    const st = fs.statSync(short);
    core.STATE.dur_cache[short] = [st.size, Math.floor(st.mtimeMs / 1000), 1300];
    try { await assert.rejects(core.suggestCues({ path: short }), { code: "suggest_too_long" }); }
    finally { delete core.STATE.dur_cache[short]; }
  });
} else {
  console.log("skip core.suggestCues: ffmpeg does not run here");
}

(async () => {
  for (const run of pending) await run();
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
