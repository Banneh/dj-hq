/** Suggested cues for one track (Track analysis): a 4-bar loop before the end of the intro, the first
 *  place where nearly everything plays, and a 32-bar loop near the end. Pure: from the waveform's three
 *  bands, the time of every beat and, where rekordbox has them, its phrases. Places are indexes into
 *  `beats`; a bar is 4 of them. */

/** one suggestion in whole ms; `out` is the end of a loop, null for a point */
export interface Suggestion { id: "intro" | "in" | "out"; ms: number; out: number | null }
/** a phrase of the track: where it starts, whether it is an Intro, where its fill-in starts */
export interface SuggestPhrase { ms: number; intro: boolean; fill: number | null }
export interface SuggestInput {
  /** the waveform: `n` columns over `durMs`, three bytes each (low, mid, high), as core.peaks gives them */
  n: number; bands: Uint8Array; durMs: number;
  /** the time of every beat, rising, inside the track */
  beats: number[];
  /** the index in `beats` of the first "one" */
  first: number;
  /** the step the phrase offset is searched in: 4 when the grid knows the "one", else 1 */
  by: 1 | 4;
  phrases?: SuggestPhrase[] | null;
}

/** beats in a bar */
const BAR = 4;
/** beats in the intro loop (4 bars), also the step it moves back by */
const INTRO_LOOP = 16;
/** beats between phrase starts when there are no phrases (8 bars) */
const PHRASE = 32;
/** beats the entry is judged over (8 bars) */
const ENTRY = 32;
/** beats in the loop near the end (32 bars) */
const OUT_LOOP = 128;
/** the track's start and end are not phrase changes: this many beats at each are left out */
const EDGE = 16;
/** two sums of changes this close are a tie (rounding of the prefix sums) */
const TIE = 1e-9;
/** the percentile of the bars taken as the track's loud level */
const REF_PCT = 0.8;
/** a loud level under this: the track is silent */
const SILENT = 1e-9;
/** a bar under this part of the loud level is quiet (about -14 dB) */
const QUIET = 0.04;
/** a band whose loud level is under this does not count towards "everything plays" */
const BAND_MIN = 1e-6;
/** "nearly everything plays": this part of the fullest candidate */
const NEARLY_FULL = 0.6;
/** a bar of the intro's ending: its low band under this part of the intro's median */
const LOW_DROP = 0.25;
/** how many times at most the intro loop steps back to get before the ending */
const MAX_STEPS = 4;
/** the end loop: none of this many bars at its end is quiet */
const OUT_TAIL_BARS = 8;
/** the end loop: at most this many of its bars are quiet */
const OUT_QUIET_BARS = 8;

const sum = (v: number[]) => v[0] + v[1] + v[2];
const sorted = (l: number[]) => [...l].sort((a, b) => a - b);
const percentile = (l: number[]) => sorted(l)[Math.floor(REF_PCT * (l.length - 1))];
const median = (l: number[]) => { const s = sorted(l), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function suggest(input: SuggestInput): Suggestion[] {
  const { n, bands, durMs, beats: T, first, by } = input, N = T.length;
  if (!(n > 0) || !(durMs > 0)) return [];
  // prefix sums of each band's power: a byte is 255 * sqrt(rms / max), so the power is (byte / 255) ** 4
  const pre = new Float64Array((n + 1) * 3);
  for (let c = 0; c < n * 3; c++) pre[c + 3] = pre[c] + (bands[c] / 255) ** 4;
  const col = (ms: number) => Math.round(ms / durMs * n);
  /** the mean power per band from beat i to beat i + k */
  const pw = (i: number, k: number) => {
    const a = Math.max(0, Math.min(n - 1, col(T[i]))), z = Math.max(a + 1, Math.min(n, col(i + k < N ? T[i + k] : durMs)));
    return [0, 1, 2].map((b) => (pre[z * 3 + b] - pre[a * 3 + b]) / (z - a));
  };
  const bar = (i: number) => pw(i, BAR);
  const nearest = (ms: number) => {
    let lo = 0, hi = N - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (T[m] < ms) lo = m + 1; else hi = m; }
    return lo > 0 && ms - T[lo - 1] <= T[lo] - ms ? lo - 1 : lo;
  };

  const bars: number[][] = [];
  for (let i = first; i + BAR <= N; i += BAR) bars.push(bar(i));
  if (!bars.length) return [];
  const ref = [0, 1, 2].map((b) => percentile(bars.map((v) => v[b]))), refT = percentile(bars.map(sum));
  if (refT < SILENT) return [];
  const quiet = (i: number) => sum(bar(i)) < QUIET * refT;

  // the phrase starts: the given phrases', else every 8 bars from where the sound changes most
  const given = input.phrases || [];
  let starts: number[], introEnd = -1;
  if (given.length >= 2) {
    starts = sorted([...new Set(given.map((x) => nearest(x.ms)))]);
    const after = given.findIndex((x) => !x.intro);
    if (after > 0) introEnd = nearest(given[after].ms);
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

  // the entry: the first phrase where nearly everything plays
  const fullness = (s: number) => {
    let total = 0;
    for (let i = s; i < s + ENTRY; i += BAR) {
      const parts = bar(i).flatMap((v, b) => ref[b] > BAND_MIN ? [Math.min(1, v / ref[b])] : []);
      total += parts.length ? Math.min(...parts) : 0;
    }
    return total / (ENTRY / BAR);
  };
  const cands = starts.filter((s) => s >= Math.max(0, introEnd) && s + ENTRY < N).map((s) => ({ s, full: fullness(s) }));
  const most = Math.max(0, ...cands.map((c) => c.full));
  const entry = most > 0 ? cands.find((c) => c.full >= NEARLY_FULL * most)!.s : -1;

  const out: Suggestion[] = [];
  const add = (id: Suggestion["id"], s: number, len: number | null) =>
    out.push({ id, ms: Math.round(T[s]), out: len == null ? null : Math.round(T[s + len]) });

  // the intro loop: the last 4 bars before the intro's end, before its ending (bass gone, a fill-in)
  const E = introEnd >= 0 ? introEnd : entry;
  if (E >= INTRO_LOOP) {
    let a = E % BAR;
    while (a < E && quiet(a)) a += BAR;
    const lows: number[] = [];
    for (let i = a; i < E; i += BAR) lows.push(bar(i)[0]);
    const med = median(lows);
    const fills = given.flatMap((x) => x.fill == null ? [] : [nearest(x.fill)]);
    const ending = (s: number) => {
      for (let i = s; i < s + INTRO_LOOP; i += BAR) if (bar(i)[0] < LOW_DROP * med) return true;
      return fills.some((f) => f >= s && f < s + INTRO_LOOP);
    };
    let s = E - INTRO_LOOP;
    for (let step = 0; step < MAX_STEPS && s - INTRO_LOOP >= a && ending(s); step++) s -= INTRO_LOOP;
    if (s >= a) add("intro", s, INTRO_LOOP);
  }

  if (entry >= 0) add("in", entry, null);

  // the end loop: the latest phrase start 32 bars fit after, that does not run into silence
  const fits = (s: number) => {
    if (s < Math.max(0, entry) || s + OUT_LOOP >= N || quiet(s)) return false;
    let silent = 0;
    for (let k = 0; k < OUT_LOOP / BAR; k++) {
      if (!quiet(s + k * BAR)) continue;
      if (k >= OUT_LOOP / BAR - OUT_TAIL_BARS) return false;
      silent++;
    }
    return silent <= OUT_QUIET_BARS;
  };
  const end = [...starts].reverse().find(fits);
  if (end !== undefined) add("out", end, OUT_LOOP);
  return out;
}
