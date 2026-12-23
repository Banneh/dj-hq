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
const { suggest, phraseFixes, applyTemplate, templateProblem, phraseName, DEFAULT_TEMPLATE } = require("../dist/cuesuggest");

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
function track(sections, { first = FIRST, from = first, sound = SOUND, beat = BEAT, whole = false } = {}) {
  const bar = 4 * beat, durMs = first + barKinds(sections).length * bar + 1000;
  const bands = new Uint8Array(COLS * 3);
  for (let c = 0; c < COLS; c++) {
    const x = soundAt(sections, ((c + 0.5) / COLS * durMs - first) / bar);
    if (x) bands.set(sound[x.kind].map((v) => Math.round(v * Math.sqrt(x.gain))), c * 3);
  }
  const beats = [], drums = [], bass = [];
  // `whole`: the times of the beats are whole ms, as rekordbox's grid has them (a beat of 128 BPM is 468 or 469 ms)
  for (let k = 0, t = from; t <= durMs; k++, t = from + k * beat) {
    const x = soundAt(sections, (t - first) / bar + 1e-6);
    beats.push(whole ? Math.round(t) : t);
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

/** a loop of `n` beats of the grid `beats` from `ms` (a beat's time as it is in the grid, rounded) to `out` */
const beatsOf = (beats, ms, out) => {
  const at = (t) => beats.findIndex((b) => Math.abs(b - t) <= 0.5);
  assert.ok(at(ms) >= 0 && at(out) >= 0, `${ms} and ${out} are each on a beat of the grid`);
  return at(out) - at(ms);
};

/** the end loop is 32 beats (8 bars): the latest steady 8 bars that start and end on a phrase place */
const WANT1 = { intro: [28, 32], in: [32], out: [136, 144] };

test("1. intro, everything, break, everything, outro: loop before the entry, the entry, the last 8 bars", () => {
  same(suggest(track(CASE1)), WANT1);
});

test("2. a quiet end: the end loop does not run into it", () => {
  same(suggest(track([["KICK", 32], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 16], ["QUIET", 16]])),
    { intro: [28, 32], in: [32], out: [120, 128] });
});

test("2. more than 2 quiet bars inside the last 8, none at their end: the end loop is an earlier one", () => {
  const sections = [["KICK", 32], ["FULL", 64], ["KICK", 40], ["KICK", 2], ["QUIET", 3], ["KICK", 3]];
  same(suggest({ ...track(sections), phrases: phrasesAt([0, 32, 72, 104]) }), { intro: [28, 32], in: [32], out: [128, 136] });
});

test("3. the bass leaves before the entry: the intro loop comes before that", () => {
  const got = suggest(track([["KICK", 28], ["HATS", 4], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]));
  same(got.filter((s) => s.id !== "out"), { intro: [24, 28], in: [32] });
});

const CASE4 = [["KICK", 20], ["FULL", 30], ["BREAK", 14], ["FULL", 32], ["KICK", 36]];
const phrases4 = (fill = null) => [0, 20, 50, 64, 96].map((b, i) => ({ ms: at(b), intro: i === 0, fill: i === 0 ? fill : null }));

test("4. the given phrases lead: the intro ends where its phrase ends", () => {
  same(suggest({ ...track(CASE4), phrases: phrases4() }), { intro: [16, 20], in: [20], out: [120, 128] });
});

test("4. a fill does not move the loop", () => {
  same(suggest({ ...track(CASE4), phrases: phrases4(at(19)) }), { intro: [16, 20], in: [20], out: [120, 128] });
});

test("4. an intro phrase that ends before everything plays: the intro loop ends with the phrase", () => {
  const phrases = [0, 16, 32, 64, 80, 112].map((b, i) => ({ ms: at(b), intro: i === 0, fill: null }));
  same(suggest({ ...track(CASE1), phrases }), { intro: [12, 16], in: [32], out: [136, 144] });
});

test("5. a grid that does not know the \"one\": the phrases are found to the beat", () => {
  same(suggest({ ...track(CASE1, { first: 630, from: 630 - BEAT }), by: 1 }), WANT1, { first: 630 });
});

test("6. a silent file: nothing", () => {
  const nothing = Object.fromEntries(Object.keys(SOUND).map((k) => [k, [0, 0, 0]]));
  assert.deepStrictEqual(suggest(track(CASE1, { sound: nothing })), []);
});

test("7. a short loud track: only where everything plays", () => {
  same(suggest(track([["FULL", 20]])), { in: [0], out: [8, 16] });
});

test("7. the end loop is 32 beats: out is start + 32 beats", () => {
  const got = suggest(track(CASE1)).find((x) => x.id === "out");
  assert.ok(Math.abs(got.out - got.ms - 32 * BEAT) <= 1, "out = ms + 32 beats");
  assert.deepStrictEqual(DEFAULT_TEMPLATE.rules.find((x) => x.id === "out").loop, 32);
});

/** the suggestions of `sections`, without phrases and with them starting at `bars` */
const bothWays = (sections, bars) => [suggest(track(sections)), suggest({ ...track(sections), phrases: phrasesAt(bars) })];

for (const [bpm, whole] of [[126, false], [128, false], [174, false], [126, true], [128, true], [174, true], [130.03, true]]) {
  test(`9. every loop is exactly its beats of the grid: ${bpm} BPM, ${whole ? "whole-ms beats like rekordbox's" : "a hand grid's beats"}`, () => {
    const beat = 60000 / bpm, t = track(CASE1, { beat, whole });
    const got = suggest(t).filter((x) => x.out != null);
    assert.deepStrictEqual(got.map((x) => x.id), ["intro", "out"], "the intro loop and the end loop");
    for (const x of got) {
      const n = x.id === "intro" ? 16 : 32;
      // both ends are their beats' times rounded to the ms, not a start plus a length: the loop is n beats to a ms
      assert.strictEqual(beatsOf(t.beats, x.ms, x.out), n, `${x.id}: ${n} beats`);
      assert.ok(Math.abs(x.out - x.ms - n * beat) <= 1.01, `${x.id}: ${x.out - x.ms} ms for ${n} beats of ${beat}`);
      assert.ok(Math.abs(x.ms - t.beats[t.beats.findIndex((b) => Math.abs(b - x.ms) <= 0.5)]) <= 0.5, `${x.id} starts on a beat`);
    }
  });
}

test("9. a grid with uneven beats (a tempo that drifts, as rekordbox's can): a loop is n beats of it, not n times the first beat's length", () => {
  // 128 BPM that slows to 120 at the half: the beats are whole ms and their lengths differ by 20 ms between the ends
  const t = track(CASE1), n = t.beats.length;
  const uneven = t.beats.map((b, i) => Math.round(b + 20 * Math.min(i, n / 2) * Math.min(i, n / 2) / n * 0.5 + Math.max(0, i - n / 2) * 1.5));
  assert.ok(uneven.every((b, i) => i === 0 || b > uneven[i - 1]), "the beats rise");
  const lens = new Set(uneven.slice(1).map((b, i) => b - uneven[i]));
  assert.ok(lens.size >= 4, "the beats' lengths differ: " + [...lens].join());
  const loops = suggest({ ...t, beats: uneven }).filter((y) => y.out != null);
  assert.deepStrictEqual(loops.map((y) => y.id), ["intro", "out"]);
  for (const x of loops) {
    const n = x.id === "intro" ? 16 : 32;
    assert.strictEqual(beatsOf(uneven, x.ms, x.out), n, x.id);
    assert.notStrictEqual(x.out - x.ms, Math.round(n * (uneven[uneven.indexOf(x.ms) + 1] - x.ms)), "not n times one beat: " + x.id + " " + (x.out - x.ms));
  }
});

test("8. a full 8-bar intro with a fill: the loop is its last 4 bars, not its first", () => {
  const sections = [["KICK", 7], ["HATS", 1], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["KICK", 32]];
  for (const got of bothWays(sections, [0, 8, 40, 56, 96])) same(got, { intro: [4, 8], in: [8], out: [120, 128] });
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
  for (const got of bothWays(sections, [0, 16, 48, 64, 112])) same(got.filter((s) => s.id === "out"), { out: [104, 112] });
});

test("11. a slow fade over 16 bars, never quiet: the end loop ends before it", () => {
  const sections = [["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["FULL", 16, [1, 0.3]]];
  for (const got of bothWays(sections, [0, 16, 48, 64, 104])) same(got.filter((s) => s.id === "out"), { out: [96, 104] });
});

test("12. the drums leave for the last 8 bars: the end loop ends before that; a steady drums-only tail is a loop of its own", () => {
  const tail = (kind) => suggest(track([["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 40], [kind, 8]])).filter((s) => s.id === "out");
  same(tail("BASS"), { out: [96, 104] });
  same(tail("KICK"), { out: [104, 112] });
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
  same(got, { intro: [12, 16], in: [16], out: [120, 128] });
});

test("14. a really silent lead-in: no intro loop, the others stay", () => {
  const got = suggest(track([["SILENT", 16], ...REST]));
  same(got, { in: [16], out: [120, 128] });
});

test("14. the entry on the first beat: no room for an intro loop", () => {
  same(suggest(track(REST)), { in: [0], out: [104, 112] });
});

test("14. quiet bars first and a soft intro after them: the loop is the last 4 bars before the entry", () => {
  same(suggest(track([["SILENT", 8], ["AMBIENT", 8], ...REST])), { intro: [12, 16], in: [16], out: [120, 128] });
});

test("15. an Intro phrase that ends before 4 bars, the entry later: the loop is before the entry", () => {
  const phrases = [0, 2, 16, 48, 64, 96].map((b, i) => ({ ms: at(b), intro: b < 2 }));
  same(suggest({ ...track([["KICK", 16], ...REST]), phrases }), { intro: [12, 16], in: [16], out: [120, 128] });
});

test("15. a 3-bar Intro phrase over a silent lead-in leaves no loop: the entry has one", () => {
  const phrases = introsTo([0, 3, 16, 48, 64, 96], 3);
  same(suggest({ ...track([["SILENT", 3], ["KICK", 13], ...REST]), phrases }), { intro: [12, 16], in: [16], out: [120, 128] });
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
    { intro: [28, 32], in: [32], out: [136, 144], alt: 16 });
});

test("17. nothing after the loop but earlier places: the earlier one is the cue, with no alternative", () => {
  const phrases = [0, 8, 28].map((b) => ({ ms: at(b), intro: b < 28 }));
  same(suggest({ ...track([["KICK", 8], ["FULL", 24]]), phrases }), { intro: [24, 28], in: [8], out: [16, 24] });
});

test("17. without an intro loop the first place is the cue, with no alternative", () => {
  same(suggest(track([["KICK", 8], ["FULL", 24]])), { intro: [4, 8], in: [8], out: [24, 32] });
});

// ---------------- cue templates ----------------

/** a rule of a template, with the fields a test does not care about filled in */
const rule = (id, place, extra = {}) => ({ id, place, bars: 0, loop: 0, hot: null, memory: true, auto: false, color: null, name: "", ...extra });
const tpl = (...rules) => ({ id: "mine", name: "Mine", rules });
/** the suggestions of one rule on `input` */
const one = (input, r) => applyTemplate(input, tpl(r));
const bar = (ms) => Math.round((ms - FIRST) / BAR * 100) / 100;

test("T1. the built-in template gives exactly what suggest gives, on every case above", () => {
  const rest = [["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]];
  /** the inputs of `bothWays`: without phrases and with them starting at `bars` */
  const both = (sections, bars) => [track(sections), { ...track(sections), phrases: phrasesAt(bars) }];
  const phrases17 = [0, 16, 32, 64, 80, 112].map((b) => ({ ms: at(b), intro: b < 32 }));
  const nothing = Object.fromEntries(Object.keys(SOUND).map((k) => [k, [0, 0, 0]]));
  const cases = [
    track(CASE1), track([["KICK", 32], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 16], ["QUIET", 16]]),
    { ...track([["KICK", 32], ["FULL", 64], ["KICK", 12], ["QUIET", 9], ["KICK", 27]]), phrases: phrasesAt([0, 32, 72, 104]) },
    track([["KICK", 28], ["HATS", 4], ["FULL", 32], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]),
    { ...track(CASE4), phrases: phrases4() }, { ...track(CASE4), phrases: phrases4(at(19)) },
    { ...track(CASE1), phrases: [0, 16, 32, 64, 80, 112].map((b, i) => ({ ms: at(b), intro: i === 0, fill: null })) },
    { ...track(CASE1, { first: 630, from: 630 - BEAT }), by: 1 }, track(CASE1, { sound: nothing }), track([["FULL", 20]]),
    ...both([["KICK", 7], ["HATS", 1], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["KICK", 32]], [0, 8, 40, 56, 96]),
    ...both([["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 48], ["FULL", 8, [1, 0]]], [0, 16, 48, 64, 112]),
    ...both([["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["FULL", 16, [1, 0.3]]], [0, 16, 48, 64, 104]),
    track([["KICK", 16], ["BASS", 16], ...rest]), track([["PAD", 16], ...rest]),
    track([["KICK", 16], ["FULL", 32], ["BREAK", 16], ["FULL", 40], ["BASS", 8]]),
    track([["AMBIENT", 16], ...rest]), track([["SILENT", 16], ...rest]), track(rest), track([["SILENT", 8], ["AMBIENT", 8], ...rest]),
    { ...track([["KICK", 16], ...rest]), phrases: [0, 2, 16, 48, 64, 96].map((b) => ({ ms: at(b), intro: b < 2 })) },
    { ...track([["SILENT", 3], ["KICK", 13], ...rest]), phrases: introsTo([0, 3, 16, 48, 64, 96], 3) },
    track([["KICK", 8], ["THIN", 16], ["FULL", 24], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]),
    track([["KICK", 8], ["THIN", 40], ["BREAK", 16], ["THIN", 32], ["KICK", 32]]),
    { ...track([["KICK", 16], ["FULL", 48], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]), phrases: phrases17 },
    { ...track([["KICK", 8], ["FULL", 24]]), phrases: [0, 8, 28].map((b) => ({ ms: at(b), intro: b < 28 })) },
    track([["KICK", 8], ["FULL", 24]]),
  ];
  let alts = 0;
  for (const [i, c] of cases.entries()) {
    const got = applyTemplate(c, DEFAULT_TEMPLATE), want = suggest(c);
    assert.deepStrictEqual(got.map(({ rule: r, ...x }) => x), want, "case " + i);
    assert.ok(got.every((x) => DEFAULT_TEMPLATE.rules.includes(x.rule)), "each suggestion names its rule");
    alts += want.filter((x) => x.alt !== undefined).length;
  }
  assert.ok(alts >= 1, "a case with an alternative is among them");
});

/** CASE1 with phrases of rekordbox's kinds: bar 0 Intro, 32 and 80 Chorus (kind 5), 48 Down, 112 Outro, mood 1 */
const phr = (mood, list) => ({ ...track(CASE1), mood, phrases: list.map(([b, kind]) => ({ ms: at(b), intro: kind === 1, kind })) });
const chorus = (nth, extra = {}) => rule("c", { at: "phrase", phrase: "chorus", nth }, extra);
const CHORUS = chorus(1);

test("T2. phrase places: the first, second and last section of a name", () => {
  const input = phr(1, [[0, 1], [32, 5], [48, 3], [80, 5], [112, 6]]);
  const at_ = (nth, name = "chorus") => one(input, rule("c", { at: "phrase", phrase: name, nth })).map((x) => bar(x.ms));
  assert.deepStrictEqual(at_(1), [32]);
  assert.deepStrictEqual(at_(2), [80]);
  assert.deepStrictEqual(at_(-1), [80]);
  assert.deepStrictEqual(at_(1, "outro"), [112]);
  assert.deepStrictEqual(at_(3), [], "no third Chorus");
  assert.deepStrictEqual(at_(1, "verse"), [], "mood 1 has no Verse");
  assert.deepStrictEqual(at_(1, "bridge"), []);
});

test("T2. phrase places: consecutive phrases of one name are one section; mood 2 names Verse and Bridge", () => {
  const input = phr(2, [[0, 1], [32, 2], [48, 3], [64, 9], [80, 4], [96, 8], [112, 10]]);
  const at_ = (name, nth) => one(input, rule("c", { at: "phrase", phrase: name, nth })).map((x) => bar(x.ms));
  assert.deepStrictEqual(at_("verse", 1), [32]);
  assert.deepStrictEqual(at_("verse", 2), [80], "the Verses at 32 and 48 are one section");
  assert.deepStrictEqual(at_("verse", 3), []);
  assert.deepStrictEqual(at_("chorus", 1), [64]);
  assert.deepStrictEqual(at_("bridge", -1), [96]);
  assert.deepStrictEqual(at_("up", 1), [], "mood 2 has no Up");
});

test("T2. phrase places: no phrases, no mood or no kind means no suggestion", () => {
  assert.deepStrictEqual(one(track(CASE1), CHORUS), []);
  assert.deepStrictEqual(one({ ...track(CASE1), mood: 1, phrases: [] }, CHORUS), []);
  assert.deepStrictEqual(one({ ...phr(1, [[0, 1], [32, 5]]), mood: null }, CHORUS), []);
  assert.deepStrictEqual(one({ ...track(CASE1), mood: 1, phrases: phrasesAt([0, 32]) }, CHORUS), [], "phrases without a kind");
  assert.strictEqual(phraseName(1, 4), null);
  assert.strictEqual(phraseName(3, 5), "verse");
  assert.strictEqual(phraseName(2, 11), null);
});

test("T3. offsets: bars from the place, a loop of beats; outside the track there is none", () => {
  const input = phr(1, [[0, 1], [32, 5], [48, 3], [80, 5], [112, 6]]);
  const go = (r) => one(input, r);
  const [a] = go({ ...CHORUS, bars: 2, loop: 8 });
  assert.deepStrictEqual([bar(a.ms), bar(a.out)], [34, 36]);
  const [b] = go({ ...CHORUS, bars: -8 });
  assert.deepStrictEqual([bar(b.ms), b.out], [24, null]);
  assert.strictEqual(a.rule.loop, 8);
  assert.deepStrictEqual(go({ ...CHORUS, bars: -64 }), [], "before the track");
  assert.strictEqual(go({ ...CHORUS, bars: 64 }).length, 1, "bar 96 is inside");
  assert.strictEqual(go(chorus(2, { bars: 64 })).length, 1, "bar 144 is the last bar start");
  assert.deepStrictEqual(go(chorus(2, { bars: 64, loop: 8 })), [], "its loop ends past the last beat");
  assert.deepStrictEqual(go(chorus(2, { bars: 63, loop: 8 })), [], "so does this one");
  assert.strictEqual(go(chorus(2, { bars: 62, loop: 8 })).length, 1, "this one ends on bar 144");
  assert.deepStrictEqual(go(chorus(2, { bars: 4, loop: 0 })).map((x) => bar(x.ms)), [84]);
  const end = one(track(CASE1), rule("e", { at: "end_loop" }, { bars: 8, loop: 128 }));
  assert.deepStrictEqual(end, [], "the end loop moved 8 bars on runs past the end");
  assert.deepStrictEqual(one(track(CASE1), rule("e", { at: "end_loop" }, { bars: -8, loop: 128 })).map((x) => [bar(x.ms), bar(x.out)]), [[104, 136]]);
});

test("T3. an end loop rule of 32, 64 or 128 beats (older saved templates have 128) searches a steady stretch of that length", () => {
  const got = (loop) => one(track(CASE1), rule("e", { at: "end_loop" }, { loop })).map((x) => [bar(x.ms), bar(x.out)]);
  assert.deepStrictEqual(got(32), [[136, 144]]);
  assert.deepStrictEqual(got(8), [[136, 138]], "a shorter loop sits at the start of the 8-bar place");
  assert.deepStrictEqual(got(64), [[128, 144]]);
  assert.deepStrictEqual(got(128), [[112, 144]], "the 32-bar loop of an older template is found where it always was");
});

test("T3. rules answer in order, a missing place only drops its own rule; alt only with no offset", () => {
  const phrases = [0, 16, 32, 64, 80, 112].map((b) => ({ ms: at(b), intro: b < 32 }));
  const input = { ...track([["KICK", 16], ["FULL", 48], ["BREAK", 16], ["FULL", 32], ["KICK", 32]]), phrases };
  const t = tpl(rule("z", { at: "phrase", phrase: "chorus", nth: 1 }), rule("in", { at: "entry" }, { hot: 3 }),
    rule("in2", { at: "entry" }, { bars: 4 }), rule("lp", { at: "intro_loop" }, { loop: 4 }));
  const got = applyTemplate(input, t);
  assert.deepStrictEqual(got.map((x) => x.id), ["in", "in2", "lp"]);
  assert.strictEqual(bar(got[0].alt), 16, "the entry keeps its alternative");
  assert.strictEqual(got[1].alt, undefined, "an offset entry has none");
  assert.strictEqual(bar(got[1].ms), 36);
  assert.deepStrictEqual([bar(got[2].ms), bar(got[2].out)], [28, 29]);
});

test("T3. a rule's auto (the memory loop turns on by itself) rides on its suggestion and is valid only on a memory loop", () => {
  const input = track(CASE1);
  const t = tpl(rule("a", { at: "intro_loop" }, { loop: 16, hot: 0, auto: true }), rule("b", { at: "end_loop" }, { loop: 128, hot: 1 }));
  const got = applyTemplate(input, t);
  assert.deepStrictEqual(got.map((x) => [x.id, x.rule.auto]), [["a", true], ["b", false]], "each suggestion carries its rule's auto");
  assert.ok(DEFAULT_TEMPLATE.rules.filter((x) => x.auto).map((x) => x.id).join() === "out", "only the built-in end loop is auto");
  assert.strictEqual(templateProblem(t), null);
  const bad = (why, rules) => assert.match(String(templateProblem(tpl(...rules))), /auto loop/, why);
  bad("a loop on a pad alone cannot be auto", [rule("a", { at: "intro_loop" }, { loop: 16, hot: 0, memory: false, auto: true })]);
  bad("a point cannot be auto", [rule("a", { at: "entry" }, { hot: 0, auto: true })]);
  bad("one auto per template", [rule("a", { at: "intro_loop" }, { loop: 16, auto: true }), rule("b", { at: "end_loop" }, { loop: 128, auto: true })]);
});

test("T4. templateProblem: the built-in is valid, every limit is checked", () => {
  assert.strictEqual(templateProblem(DEFAULT_TEMPLATE), null);
  const r = DEFAULT_TEMPLATE.rules, copy = (o) => JSON.parse(JSON.stringify({ ...DEFAULT_TEMPLATE, name: "Mine", id: "mine", ...o }));
  const bad = (why, t) => assert.ok(templateProblem(t), "refused: " + why);
  assert.strictEqual(templateProblem(copy({})), null);
  bad("not an object", null); bad("an array", []); bad("id with capitals", copy({ id: "Mine" })); bad("id too long", copy({ id: "a".repeat(17) }));
  bad("no name", copy({ name: "" })); bad("name over 40", copy({ name: "x".repeat(41) }));
  bad("no rules", copy({ rules: [] })); bad("17 rules", copy({ rules: Array.from({ length: 17 }, (_, i) => ({ ...r[0], id: "r" + i, hot: null })) }));
  const edit = (f) => { const t = copy({}); f(t.rules); return t; };
  bad("duplicate id", edit((l) => { l[1].id = "intro"; }));
  bad("duplicate pad", edit((l) => { l[1].hot = 0; }));
  bad("pad 8", edit((l) => { l[1].hot = 8; }));
  bad("unknown place", edit((l) => { l[1].place = { at: "start" }; }));
  bad("phrase without a name", edit((l) => { l[1].place = { at: "phrase", phrase: "other", nth: 1 }; }));
  bad("nth 0", edit((l) => { l[1].place = { at: "phrase", phrase: "chorus", nth: 0 }; }));
  bad("nth 9", edit((l) => { l[1].place = { at: "phrase", phrase: "chorus", nth: 9 }; }));
  assert.strictEqual(templateProblem(edit((l) => { l[1].place = { at: "phrase", phrase: "chorus", nth: -1 }; })), null);
  bad("bars 65", edit((l) => { l[1].bars = 65; })); bad("bars 1.5", edit((l) => { l[1].bars = 1.5; }));
  bad("loop 3", edit((l) => { l[1].loop = 3; })); bad("loop 256", edit((l) => { l[1].loop = 256; }));
  bad("no pad and no memory", edit((l) => { l[1].hot = null; l[1].memory = false; }));
  bad("auto without memory", edit((l) => { l[0].auto = true; }));
  bad("auto on a point", edit((l) => { l[1].memory = true; l[1].auto = true; }));
  bad("two autos", edit((l) => { l[0].memory = true; l[0].auto = true; }));
  bad("colour", edit((l) => { l[1].color = "red"; }));
  bad("rule name over 40", edit((l) => { l[1].name = "x".repeat(41); }));
  assert.strictEqual(templateProblem(edit((l) => { l[1].color = "#A0b1C2"; l[1].name = "x".repeat(40); })), null);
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
  const RB_WANT = { intro: [28, 32], in: [32], out: [136, 144] };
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

  /** a library with a playlist of the tracks `ids` (the shape test-rekordbox.js uses) */
  const lib = (id, ids) => ({ id, uid: id.padEnd(16, "0"), dir: "", url: "https://soundcloud.com/dj/sets/" + id, snap_at: 1,
    playlist: { title: "List " + id, url: "https://soundcloud.com/dj/sets/" + id,
      tracks: ids.map((n) => ({ id: String(n), title: "T" + n, user: "U", pub_artist: null, dur: 1, url: "https://soundcloud.com/u/t" + n, art: "" })) } });
  const mine = (id, ...rules) => ({ id, name: "Template " + id, rules });
  const ONLY_CHORUS = (id) => mine(id, rule("a", { at: "intro_loop" }, { hot: 5, loop: 4, memory: false }));
  const ids = (got) => got.suggestions.map((x) => x.id);

  test("core.suggestCues: with no templates the answer is the built-in template's", async () => {
    core.setTrackGrid({ path: long, grid: { bpm: 128, ms: FIRST } });
    const got = await core.suggestCues({ path: long });
    assert.deepStrictEqual(ids(got), ["intro", "in", "out"]);
    assert.deepStrictEqual(got.template, { id: "default", name: "", rules: DEFAULT_TEMPLATE.rules, lib: null });
    assert.deepStrictEqual(got.suggestions.map((x) => x.rule), DEFAULT_TEMPLATE.rules);
    const s = core.getSettings();
    assert.deepStrictEqual([s.cue_templates, s.cue_template, s.cue_template_libs, s.cue_template_default], [[], "default", {}, DEFAULT_TEMPLATE]);
  });

  test("core.suggestCues: the active custom template, then a playlist's own one for a file pinned in it", async () => {
    core.STATE.libraries = [lib("lib1", [1]), lib("lib2", [2])];
    core.STATE.active = "lib1";
    core.STATE.assigned[1] = long; core.STATE.assigned[2] = long;
    const a = ONLY_CHORUS("one"), b = mine("two", rule("b", { at: "end_loop" }, { hot: 1, memory: false }), rule("c", { at: "entry" }, { hot: 2 }));
    await core.setSettings({ cue_templates: [a, b], cue_template: "one" });
    let got = await core.suggestCues({ path: long });
    assert.deepStrictEqual([ids(got), got.template.id, got.template.lib], [["a"], "one", null]);
    // lib2's own template: the file is pinned there too, but the active playlist comes first and has none
    await core.setSettings({ cue_template_libs: { [core.STATE.libraries[1].uid]: "two" } });
    got = await core.suggestCues({ path: long });
    assert.deepStrictEqual([ids(got), got.template.id, got.template.lib], [["b", "c"], "two", { uid: core.STATE.libraries[1].uid, name: "List lib2" }]);
    // both have one: the active playlist's wins; the built-in can be chosen for a playlist too
    await core.setSettings({ cue_template_libs: { [core.STATE.libraries[0].uid]: "default", [core.STATE.libraries[1].uid]: "two" } });
    got = await core.suggestCues({ path: long });
    assert.deepStrictEqual([got.template.id, got.template.lib.name], ["default", "List lib1"]);
    core.STATE.active = "lib2";
    assert.strictEqual((await core.suggestCues({ path: long })).template.lib.name, "List lib2");
    // a file no playlist with a template holds follows the active template
    core.STATE.assigned[1] = path.join(music, "x.wav"); core.STATE.assigned[2] = path.join(music, "y.wav");
    got = await core.suggestCues({ path: long });
    assert.deepStrictEqual([ids(got), got.template.lib], [["a"], null]);
  });

  test("core.setSettings: bad templates are refused; a removed template leaves no reference behind", async () => {
    const [u1, u2] = core.STATE.libraries.map((l) => l.uid);
    const refused = (data) => assert.rejects(core.setSettings(data), { code: "bad_request" });
    await refused({ cue_templates: [{ ...ONLY_CHORUS("x"), rules: [] }] });
    await refused({ cue_templates: [ONLY_CHORUS("x"), ONLY_CHORUS("x")] });
    await refused({ cue_templates: [ONLY_CHORUS("default")] });
    await refused({ cue_templates: "no" });
    await refused({ cue_template: "nosuch" });
    await refused({ cue_template_libs: { [u1]: "nosuch" } });
    await core.setSettings({ cue_template_libs: { [u1]: "two", [u2]: "one" } });
    assert.strictEqual(core.getSettings().cue_templates.length, 2, "refused saves changed nothing");
    await core.setSettings({ cue_template: "two" });
    await core.setSettings({ cue_templates: [ONLY_CHORUS("one")] });
    const s = core.getSettings();
    assert.deepStrictEqual([s.cue_template, s.cue_template_libs], ["default", { [u2]: "one" }]);
    assert.strictEqual(core.STATE.settings.cue_template, "default");
    await core.setSettings({ cue_templates: [] });
    assert.deepStrictEqual([core.getSettings().cue_template_libs, (await core.suggestCues({ path: long })).template.id], [{}, "default"]);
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

  test("core.setTrackPhraseBar: a file's phrase start bar is kept, bar 1 is none, a no-op makes no Undo, a grid reset leaves it, a rename carries it", async () => {
    const snap = () => JSON.stringify([core.STATE.history || {}, core.STATE.phrase_bar || {}]);
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 1);
    const hist = JSON.stringify(core.STATE.history || {});
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 1 }), { phrase_bar: 1, unchanged: true }, "bar 1 is the default: nothing to keep");
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 3 }), { phrase_bar: 3 });
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 3);
    assert.deepStrictEqual(core.STATE.phrase_bar, { [long]: 3 });
    const before = snap();
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 3 }), { phrase_bar: 3, unchanged: true }, "the same bar again changes nothing");
    assert.strictEqual(snap(), before);
    assert.strictEqual(JSON.stringify(core.STATE.history || {}), hist, "no Undo line for it, as for the hand grid");
    // a hand grid and its reset do not touch it
    core.setTrackGrid({ path: long, grid: { bpm: 128, ms: FIRST } });
    core.setTrackGrid({ path: long, grid: null });
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 3, "the grid reset keeps the phrase start");
    // another file has its own
    assert.strictEqual(core.trackOf({ path: short }).phrase_bar, 1);
    // refused: not a whole bar from -31 up (0 and below: a start before the track's first bar)
    for (const bad of [-32, 2.5, "x", "", "0", false, [], NaN, 100000]) assert.throws(() => core.setTrackPhraseBar({ path: long, bar: bad }), { code: "bad_request" });
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 3);
    // 0 and -31 are kept, bar 1 is none again
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 0 }), { phrase_bar: 0 });
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 0, "0 is a bar, not 'none'");
    assert.deepStrictEqual(core.STATE.phrase_bar, { [long]: 0 });
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 0 }), { phrase_bar: 0, unchanged: true });
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: -31 }), { phrase_bar: -31 });
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, -31);
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 1 }), { phrase_bar: 1 });
    assert.deepStrictEqual(core.STATE.phrase_bar, {}, "bar 1 stores none");
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: 3 }), { phrase_bar: 3 });
    // a rename carries it (never over the record the new name has)
    const moved = path.join(music, "moved.wav");
    fs.renameSync(long, moved);
    try {
      core.recordsFollow(long, moved);
      assert.deepStrictEqual(core.STATE.phrase_bar, { [moved]: 3 });
      assert.strictEqual(core.trackOf({ path: moved }).phrase_bar, 3);
    } finally { fs.renameSync(moved, long); core.recordsFollow(moved, long); }
    assert.deepStrictEqual(core.STATE.phrase_bar, { [long]: 3 });
    // back to the first bar: the record goes
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: null }), { phrase_bar: 1 });
    assert.deepStrictEqual(core.STATE.phrase_bar, {});
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 1);
    await assert.rejects(async () => core.setTrackPhraseBar({ path: path.join(music, "gone.wav"), bar: 2 }), { code: "key_file_gone" });
  });

  test("core.setTrackPhraseBar: a file's phrase length (4, 8, 16, 32) is kept beside the start bar, none is the Settings', a no-op makes no Undo, a rename carries it", async () => {
    const hist = JSON.stringify(core.STATE.history || {});
    assert.strictEqual(core.trackOf({ path: long }).phrase_len, null);
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, len: null }), { phrase_len: null, unchanged: true }, "none is the default");
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, len: 16 }), { phrase_len: 16 }, "only the length: the start bar is not touched or answered");
    assert.strictEqual(core.trackOf({ path: long }).phrase_len, 16);
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 1);
    assert.deepStrictEqual(core.STATE.phrase_len, { [long]: 16 });
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, len: 16 }), { phrase_len: 16, unchanged: true });
    assert.strictEqual(JSON.stringify(core.STATE.history || {}), hist, "no Undo line");
    assert.strictEqual(core.trackOf({ path: short }).phrase_len, null, "another file has its own");
    for (const bad of [0, 2, 12, 64, -8, 8.5, "8", "", NaN, false]) assert.throws(() => core.setTrackPhraseBar({ path: long, len: bad }), { code: "bad_request" }, String(bad));
    assert.strictEqual(core.trackOf({ path: long }).phrase_len, 16);
    // both at once: checked first (nothing set when one is wrong), then both kept; one unchanged and one changed saves
    assert.throws(() => core.setTrackPhraseBar({ path: long, bar: -3, len: 12 }), { code: "bad_request" });
    assert.strictEqual(core.trackOf({ path: long }).phrase_bar, 1, "a bad length keeps the bar from being set");
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: -3, len: 4 }), { phrase_bar: -3, phrase_len: 4 });
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: -3, len: 4 }), { phrase_bar: -3, phrase_len: 4, unchanged: true });
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, bar: -3, len: 8 }), { phrase_bar: -3, phrase_len: 8 });
    // a rename carries both
    const moved = path.join(music, "moved.wav");
    fs.renameSync(long, moved);
    try {
      core.recordsFollow(long, moved);
      assert.deepStrictEqual(core.STATE.phrase_len, { [moved]: 8 });
      assert.deepStrictEqual(core.STATE.phrase_bar, { [moved]: -3 });
      assert.deepStrictEqual([core.trackOf({ path: moved }).phrase_len, core.trackOf({ path: moved }).phrase_bar], [8, -3]);
    } finally { fs.renameSync(moved, long); core.recordsFollow(moved, long); }
    assert.deepStrictEqual(core.STATE.phrase_len, { [long]: 8 });
    // back to the Settings' length and the first bar: both records go
    assert.deepStrictEqual(core.setTrackPhraseBar({ path: long, len: null, bar: null }), { phrase_len: null, phrase_bar: 1 });
    assert.deepStrictEqual([core.STATE.phrase_len, core.STATE.phrase_bar], [{}, {}]);
    assert.strictEqual(JSON.stringify(core.STATE.history || {}), hist);
  });
} else {
  console.log("skip core.suggestCues: ffmpeg does not run here");
}

test("core.setSettings: the bar markers are on and every 8th bar highlighted until set; a bad highlight is refused", async () => {
  const get = () => { const s = core.getSettings(); return [s.bar_marks, s.bar_phrase]; };
  assert.deepStrictEqual(get(), [true, 8]);
  await core.setSettings({ bar_marks: false, bar_phrase: 16 });
  assert.deepStrictEqual(get(), [false, 16]);
  await core.setSettings({ bar_phrase: 0 });
  assert.deepStrictEqual(get(), [false, 0], "0 is a choice: no highlight");
  for (const bad of [5, "8", -4, null]) await assert.rejects(core.setSettings({ bar_phrase: bad }), { code: "bad_request" });
  assert.deepStrictEqual(get(), [false, 0], "refused saves changed nothing");
  await core.setSettings({ bar_marks: true, bar_phrase: 8 });
  assert.deepStrictEqual(get(), [true, 8]);
});

(async () => {
  for (const run of pending) await run();
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
