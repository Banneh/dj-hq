/** Suggested cues for one track (Track analysis): a 4-bar loop at the end of the intro, the first place
 *  where everything plays (bass, drums, mids and highs) after it, and a 32-bar loop near the end; also the phrase starts the sound
 *  contradicts. Pure: from the waveform's three bands, the time of every beat, how much drums and bass
 *  each beat has (`beatLevels`) and, where rekordbox has them, its phrases. Places are indexes into
 *  `beats`; a bar is 4 of them. */

/** one suggestion in whole ms; `out` is the end of a loop, null for a point. `alt` (the `in` cue only): the
 *  earlier place where everything plays, before the intro loop's end, when `ms` is the first one after it */
export interface Suggestion { id: "intro" | "in" | "out"; ms: number; out: number | null; alt?: number }
/** a phrase of the track: where it starts and whether it is an Intro */
export interface SuggestPhrase { ms: number; intro: boolean }
/** what a search reads of a track */
export interface SuggestTrack {
  /** the waveform: `n` columns over `durMs`, three bytes each (low, mid, high), as core.peaks gives them */
  n: number; bands: Uint8Array; durMs: number;
  /** the time of every beat, rising, inside the track */
  beats: number[];
  /** the index in `beats` of the first "one" */
  first: number;
  /** drums and bass per beat, 1 = the track's loud level (`beatLevels`) */
  drums: number[]; bass: number[];
}
export interface SuggestInput extends SuggestTrack {
  /** the step the phrase offset is searched in: 4 when the grid knows the "one", else 1 */
  by: 1 | 4;
  phrases?: SuggestPhrase[] | null;
  /** where the last phrase ends */
  endMs?: number | null;
}

/** beats in a bar */
const BAR = 4;
/** beats in the intro loop (4 bars), also the step it moves back by */
const INTRO_LOOP = 16;
/** beats between phrase starts when there are no phrases (8 bars), also the step inside a phrase */
const PHRASE = 32;
/** beats the entry is judged over (8 bars) */
const ENTRY = 32;
/** how many of those bars have drums and bass together */
const ENTRY_BARS = 6;
/** beats in the loop near the end (32 bars) */
const OUT_LOOP = 128;
/** the track's start and end are not phrase changes: this many beats at each are left out */
const EDGE = 16;
/** two sums of changes this close are a tie (rounding of the prefix sums) */
const TIE = 1e-9;
/** the percentile of the bars (of the beats) taken as the track's loud level */
const REF_PCT = 0.8;
/** a loud level under this: the track is silent */
const SILENT = 1e-9;
/** a bar under this part of the loud level is quiet (about -14 dB) */
const QUIET = 0.04;
/** the intro loop's second try, when the quiet bars before it leave less than 4 bars: a soft, ambient intro counts
 *  (down to about -34 dB), digital silence does not */
const QUIET_SOFT = QUIET / 100;
/** the second cue: over its 8 bars the mids and the highs each have at least this part of their loud level */
const FULL_BAND = 0.3;
/** a band whose loud level is under this does not count when two bars are compared */
const BAND_MIN = 1e-6;
/** a bar with at least this much of the loud level has drums (has bass) */
const HAS = 0.35;
/** a bar of the intro's ending: its low band under this part of the intro's median */
const LOW_DROP = 0.25;
/** how many times at most the intro loop steps back to get before the ending */
const MAX_STEPS = 4;
/** the end loop: at most this many of its bars are quiet */
const OUT_QUIET_BARS = 8;
/** the end loop: its first half is at least this loud next to the track's loud bars. Under half of it, as a
 *  stripped outro (drums alone, no bass or melody) can be: fades are caught by the rules below */
const OUT_LEVEL = 0.4;
/** the end loop: at least this many of its bars have drums, when the track has drums at all */
const OUT_DRUM_BARS = 24;
/** the end loop: bars 17 to 24 keep this part of the first half's loudness */
const OUT_BODY = 0.7;
/** the end loop: its last 8 bars keep this part of it, first the stricter one */
const OUT_KEEP = [0.9, 0.75];
/** the end loop: its last 8 bars keep this part of the first half's drums and bass */
const OUT_PART = 0.6;

// the drums and the bass of a beat
/** the low band: two one-pole low-passes at this many Hz in a row; the high band: above this one */
const LOW_HZ = 150, HIGH_HZ = 2000;
/** the kick sits in this part of a beat's start, the bass is read between these parts of it */
const ON_END = 0.25, OFF_FROM = 0.5, OFF_END = 0.95;
/** the click of a beat: the loudest of this many frames of this many ms, against the ms before it */
const CLICKS = 5, CLICK_MS = 10, BEFORE_MS = 50;
/** a low band that moves (a punch), or that holds between the kicks, is at least this part of it on them */
const LOW_PART = 0.1;
/** clicks count when they are at least this part of the high band */
const CLICK_PART = 0.5;

// a phrase start the sound contradicts
/** bars compared on each side of a place */
const SIDE = 4;
/** how many bars away from where it is a phrase start is looked for */
const FIX_REACH = 8;
/** the parts of a bar's vector are cut off here */
const VEC_MAX = 1.5;
/** the change at the new place: at least this much */
const FIX_MIN = 1;
/** the change at the old place: at most this part of it */
const FIX_OLD = 0.8;
/** the step from bar to bar: at least this part of the change at the new place */
const FIX_SHARP = 0.6;
/** the step at the old place: at most this part of the step at the new one */
const FIX_OLD_STEP = 0.4;

const sum = (v: number[]) => v[0] + v[1] + v[2];
const sorted = (l: number[]) => [...l].sort((a, b) => a - b);
const percentile = (l: number[]) => sorted(l)[Math.floor(REF_PCT * (l.length - 1))];
const median = (l: number[]) => { const s = sorted(l), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** the mean of the 4 beats of the bar at i */
const barMean = (l: number[], i: number) => (l[i] + l[i + 1] + l[i + 2] + l[i + 3]) / BAR;

/** the index of the beat nearest `ms` */
export function nearestBeat(beats: number[], ms: number): number {
  let lo = 0, hi = beats.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (beats[m] < ms) lo = m + 1; else hi = m; }
  return lo > 0 && ms - beats[lo - 1] <= beats[lo] - ms ? lo - 1 : lo;
}

/** How much drums and bass every beat has, 1 = the track's loud level. `raw` is the file's audio, mono
 *  16-bit at `sr`. The bass holds between the kicks; the drums are the punch of the low band at the beat,
 *  or its click high up. */
export function beatLevels(raw: Buffer, sr: number, beats: number[], durMs: number): { drums: number[]; bass: number[] } {
  const n = Math.floor(raw.length / 2);
  if (!n || !beats.length) return { drums: beats.map(() => 0), bass: beats.map(() => 0) };
  const a1 = 1 - Math.exp(-2 * Math.PI * LOW_HZ / sr), a2 = 1 - Math.exp(-2 * Math.PI * HIGH_HZ / sr);
  const low = new Float32Array(n), high = new Float32Array(n);
  let l1 = 0, l2 = 0, h = 0;
  for (let i = 0; i < n; i++) {
    const x = raw.readInt16LE(i * 2);
    l1 += a1 * (x - l1); l2 += a1 * (l1 - l2); h += a2 * (x - h);
    low[i] = l2; high[i] = x - h;
  }
  const rms = (v: Float32Array, from: number, to: number) => {
    const a = Math.max(0, Math.min(n - 1, Math.round(from / 1000 * sr))), z = Math.max(a + 1, Math.min(n, Math.round(to / 1000 * sr)));
    let s = 0;
    for (let i = a; i < z; i++) s += v[i] * v[i];
    return Math.sqrt(s / (z - a));
  };
  const on: number[] = [], off: number[] = [], click: number[] = [], highs: number[] = [];
  beats.forEach((t, i) => {
    const end = i + 1 < beats.length ? beats[i + 1] : durMs, d = end - t;
    on.push(rms(low, t, t + ON_END * d));
    off.push(rms(low, t + OFF_FROM * d, t + OFF_END * d));
    let top = 0;
    for (let k = 0; k < CLICKS; k++) top = Math.max(top, rms(high, t + k * CLICK_MS, t + (k + 1) * CLICK_MS));
    click.push(Math.max(0, top - rms(high, t - BEFORE_MS, t - CLICK_MS)));
    highs.push(rms(high, t, end));
  });
  const punch = on.map((v, i) => Math.max(0, v - off[i]));
  const onRef = percentile(on);
  /** the loud level of `l` when it is at least `least`, else 0: then it counts for nothing */
  const loud = (l: number[], least: number) => { const r = percentile(l); return r > 0 && r >= least ? r : 0; };
  const punchRef = loud(punch, LOW_PART * onRef), clickRef = loud(click, CLICK_PART * percentile(highs)), offRef = loud(off, LOW_PART * onRef);
  return {
    drums: beats.map((_, i) => Math.max(punchRef ? punch[i] / punchRef : 0, clickRef ? click[i] / clickRef : 0)),
    bass: off.map((v) => offRef ? v / offRef : 0),
  };
}

/** the waveform of a track read by beats: the bar at i and the loud level of the bars; null with no bar */
function reader({ n, bands, durMs, beats: T, first }: SuggestTrack) {
  const N = T.length;
  if (!(n > 0) || !(durMs > 0)) return null;
  // prefix sums of each band's power: a byte is 255 * sqrt(rms / max), so the power is (byte / 255) ** 4
  const pre = new Float64Array((n + 1) * 3);
  for (let c = 0; c < n * 3; c++) pre[c + 3] = pre[c] + (bands[c] / 255) ** 4;
  const col = (ms: number) => Math.round(ms / durMs * n);
  /** the mean power per band of the bar at beat i */
  const bar = (i: number) => {
    const a = Math.max(0, Math.min(n - 1, col(T[i]))), z = Math.max(a + 1, Math.min(n, col(i + BAR < N ? T[i + BAR] : durMs)));
    return [0, 1, 2].map((b) => (pre[z * 3 + b] - pre[a * 3 + b]) / (z - a));
  };
  const bars: number[][] = [], at: number[] = [];
  for (let i = first; i + BAR <= N; i += BAR) { bars.push(bar(i)); at.push(i); }
  if (!bars.length) return null;
  const ref = [0, 1, 2].map((b) => percentile(bars.map((v) => v[b]))), refT = percentile(bars.map(sum));
  return { bar, at, ref, refT };
}

export function suggest(input: SuggestInput): Suggestion[] {
  const { durMs, beats: T, first, by } = input, N = T.length;
  const wave = reader(input);
  if (!wave || wave.refT < SILENT) return [];
  const { bar, refT, ref } = wave;
  const quiet = (i: number) => sum(bar(i)) < QUIET * refT;
  const drums = (i: number) => barMean(input.drums, i), bass = (i: number) => barMean(input.bass, i);

  // the phrase starts: the given phrases', else every 8 bars from where the sound changes most
  const given = input.phrases || [];
  let starts: number[], introEnd = -1, end = -1;
  if (given.length >= 2) {
    starts = sorted([...new Set(given.map((x) => nearestBeat(T, x.ms)))]);
    const after = given.findIndex((x) => !x.intro);
    if (after > 0) introEnd = nearestBeat(T, given[after].ms);
    if (input.endMs != null) end = nearestBeat(T, input.endMs);
  } else {
    const change = (i: number) => {
      if (i < EDGE || i + EDGE > N) return 0;
      const a = bar(i - BAR), b = bar(i);
      return sum(a.map((v, k) => Math.abs(Math.sqrt(v) - Math.sqrt(b[k])))) ** 2;
    };
    let offset = 0, top = -1;
    for (let o = 0; o < PHRASE; o += by) {
      let s = 0;
      for (let i = first + o; i < N; i += PHRASE) s += change(i);
      if (s > top + TIE) { top = s; offset = o; }
    }
    starts = [];
    for (let i = (first + offset) % PHRASE; i < N; i += PHRASE) starts.push(i);
  }

  // the entry: the first phrase from which bass and drums play together
  const both = (i: number) => drums(i) >= HAS && bass(i) >= HAS;
  const plain = (s: number) => s + ENTRY <= N && both(s) && both(s + BAR)
    && Array.from({ length: ENTRY / BAR }, (_, k) => s + k * BAR).filter(both).length >= ENTRY_BARS;
  const entry = starts.find(plain) ?? -1;
  // the second cue: where everything plays, the mids and the highs too (a band the track hardly has is ignored)
  const fuller = (s: number) => plain(s) && [1, 2].every((b) => {
    if (ref[b] < BAND_MIN) return true;
    let m = 0;
    for (let k = 0; k < ENTRY / BAR; k++) m += bar(s + k * BAR)[b];
    return m / (ENTRY / BAR) >= FULL_BAND * ref[b];
  });

  const out: Suggestion[] = [];
  const add = (id: Suggestion["id"], s: number, len: number | null) =>
    out.push({ id, ms: Math.round(T[s]), out: len == null ? null : Math.round(T[s + len]) });

  // the intro loop: the last 4 bars before the intro's end, earlier only when the low band is gone in them. The
  // end is where rekordbox's Intro phrase ends, else (or when that gives no loop) the entry. Quiet bars at the start
  // are left out; when that leaves less than 4 bars, again with a much lower limit, so a soft ambient intro counts
  const loopBefore = (E: number, limit: number): number => {
    if (E < INTRO_LOOP) return -1;
    let a = E % BAR;
    while (a < E && sum(bar(a)) < limit * refT) a += BAR;
    if (E - a < INTRO_LOOP) return -1;
    const lows: number[] = [];
    for (let i = a; i < E; i += BAR) lows.push(bar(i)[0]);
    const med = median(lows);
    const ending = (s: number) => [0, 1, 2, 3].filter((k) => bar(s + k * BAR)[0] < LOW_DROP * med).length >= 3;
    let s = E - INTRO_LOOP;
    // never back onto the first 4 bars
    for (let step = 0; step < MAX_STEPS && s - INTRO_LOOP > a && ending(s); step++) s -= INTRO_LOOP;
    return s >= a ? s : -1;
  };
  let loop = -1;
  for (const E of [...new Set([introEnd, entry].filter((e) => e >= 0))]) {
    for (const limit of [QUIET, QUIET_SOFT]) { loop = loopBefore(E, limit); if (loop >= 0) break; }
    if (loop >= 0) break;
  }
  if (loop >= 0) add("intro", loop, INTRO_LOOP);

  // the second cue: the first place where everything plays, after the intro loop. One before the loop's end (the
  // first of them) is the alternative; with none after it, the earlier one is the cue
  const fullAt = starts.filter(fuller), plainAt = starts.filter(plain);
  const second = fullAt.length ? fullAt : plainAt;
  if (second.length) {
    const first = second[0];
    if (loop < 0) add("in", first, null);
    else {
      const to = loop + INTRO_LOOP;
      const after = second.find((c) => c >= to) ?? (second === fullAt ? plainAt.find((c) => c >= to) : undefined);
      if (after === undefined) add("in", first, null);
      else {
        add("in", after, null);
        if (first < to) out[out.length - 1].alt = Math.round(T[first]);
      }
    }
  }

  // the end loop: from a phrase start (or 8 bars into a phrase) to one, before any fade or loss of drums or bass
  const places = new Set<number>();
  starts.forEach((v, j) => {
    places.add(v);
    const next = j + 1 < starts.length ? starts[j + 1] : end >= 0 ? end : N;
    for (let i = v + PHRASE; i < next; i += PHRASE) places.add(i);
  });
  if (end >= 0) places.add(end);
  const drummed = wave.at.some((i) => drums(i) >= HAS);
  const fits = (s: number, keep: number) => {
    const at = Array.from({ length: OUT_LOOP / BAR }, (_, k) => s + k * BAR);
    const silent = at.filter(quiet).length;
    if (quiet(s) || silent > OUT_QUIET_BARS) return false;
    const A = at.map((i) => Math.sqrt(sum(bar(i)))), D = at.map(drums), B = at.map(bass);
    /** the median of the bars from a to before z */
    const m = (x: number[], a: number, z: number) => median(x.slice(a, z));
    const A1 = m(A, 0, 16);
    if (A1 < OUT_LEVEL * Math.sqrt(refT)) return false;
    if (drummed && D.filter((v) => v >= HAS).length < OUT_DRUM_BARS) return false;
    if ([16, 20].some((a) => m(A, a, a + 4) < OUT_BODY * A1)) return false;
    if ([24, 28].some((a) => m(A, a, a + 4) < keep * A1)) return false;
    return [D, B].every((x) => {
      const r = m(x, 0, 16);
      return r < HAS || [24, 28].every((a) => m(x, a, a + 4) >= OUT_PART * Math.min(1, r));
    });
  };
  const cands = [...places].filter((s) => places.has(s + OUT_LOOP) && s >= Math.max(0, entry) && s + OUT_LOOP < N).sort((a, b) => b - a);
  for (const keep of OUT_KEEP) {
    const s = cands.find((c) => fits(c, keep));
    if (s !== undefined) { add("out", s, OUT_LOOP); break; }
  }
  return out;
}

/** The phrase starts the sound contradicts: it changes clearly a whole number of bars away. `starts` and
 *  `end` (where the last phrase ends) are indexes into `beats`; `i` is a phrase's index in `starts` and
 *  `bars` how far its start moves. The first phrase is never moved. */
export function phraseFixes(track: SuggestTrack, starts: number[], end: number): { i: number; bars: number }[] {
  const wave = reader(track), N = track.beats.length;
  if (!wave) return [];
  const { bar, ref } = wave;
  /** what the bar at i sounds like: its bands next to their loud level, its drums and its bass */
  const vec = (i: number) => [
    ...bar(i).flatMap((v, b) => ref[b] > BAND_MIN ? [Math.min(VEC_MAX, Math.sqrt(v / ref[b]))] : []),
    Math.min(VEC_MAX, barMean(track.drums, i)), Math.min(VEC_MAX, barMean(track.bass, i)),
  ];
  const mean = (l: number[][]) => l[0].map((_, d) => l.reduce((s, v) => s + v[d], 0) / l.length);
  const dist = (a: number[], b: number[]) => a.reduce((s, v, d) => s + Math.abs(v - b[d]), 0);
  /** how much the sound changes at beat i: over the bars on each side, and from bar to bar; null where those
   *  bars leave the track */
  const changeAt = (i: number) => {
    if (i - SIDE * BAR < 0 || i + SIDE * BAR > N) return null;
    const around = (from: number) => mean(Array.from({ length: SIDE }, (_, k) => vec(i + (from + k) * BAR)));
    return { D: dist(around(0), around(-SIDE)), step: dist(vec(i), vec(i - BAR)) };
  };
  /** how regular a phrase of this many beats is: of 8 bars, of 4, neither */
  const regular = (beats: number) => beats % (8 * BAR) === 0 ? 2 : beats % (4 * BAR) === 0 ? 1 : 0;

  const out: { i: number; bars: number }[] = [];
  for (let j = 1; j < starts.length; j++) {
    const s = starts[j], prev = starts[j - 1], next = j + 1 < starts.length ? starts[j + 1] : end;
    const own = changeAt(s);
    if (!own) continue;
    let best = { ...own, bars: 0 };
    for (let k = -FIX_REACH; k <= FIX_REACH; k++) {
      const i = s + k * BAR;
      if (!k || i < prev + SIDE * BAR || i > next - SIDE * BAR) continue;
      const c = changeAt(i);
      if (c && c.D > best.D + TIE) best = { ...c, bars: k };
    }
    const to = s + best.bars * BAR;
    if (best.bars && best.D >= FIX_MIN && own.D <= FIX_OLD * best.D && best.step >= FIX_SHARP * best.D
      && own.step <= FIX_OLD_STEP * best.step && regular(to - prev) + regular(next - to) >= regular(s - prev) + regular(next - s))
      out.push({ i: j, bars: best.bars });
  }
  return out;
}
