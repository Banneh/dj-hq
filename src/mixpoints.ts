/** What the Set builder reads of a track's sound (pure): its beat grid, its loudness and the places where a
 *  mix could start or end. The drums and bass of each beat come from cuesuggest.beatLevels. */

/** a beat with drums at least this loud (next to the track's loud beats) is a kick */
const KICK = 0.5;
/** the cut of the bass level, Hz */
const BASS_HZ = 150;
/** the loudness of digital silence, dBFS */
const SILENCE_DB = -120;
/** bars of a phrase: borders are looked at every this many */
const PHRASE = 16;
/** bars compared before and after a border */
const AROUND = 8;
/** what a bar's level is made of */
const BASS_PART = 0.7, DRUMS_PART = 0.3;
/** a break or a drop: the louder side is at least this, the other at most half of it */
const LOUD = 0.5, FALL = 0.5;
/** a bar at this level or above still counts as the track going on */
const ALIVE = 0.2;
/** without a break: the outro is the phrase border nearest to this many bars before the last live bar */
const OUTRO_BARS = 32;

export type GridSource = "hand" | "rb" | "auto";
export interface BeatGrid {
  src: GridSource; bpm: number;
  /** the time of every beat inside the track, rising */
  beats: number[];
  /** the index in `beats` of the first beat of a bar */
  first: number;
  /** 4 when the grid knows the bar, 1 when it only has a beat (DJ HQ's guess) */
  by: 1 | 4;
  /** DJ HQ's guess only: the whole BPM the guess has near, for the "round the tempo" setting. It is only shown;
   *  `bpm` and `beats` are the guess as found, which is what plays */
  round?: number;
}
export interface GridInput {
  /** the grid set by hand: `ms` is a bar's first beat */
  hand?: { bpm: number; ms: number } | null;
  /** rekordbox's beats */
  rb?: { ms: number; n: number; bpm: number }[] | null;
  /** DJ HQ's guess: `ms` is just some beat */
  auto?: { bpm: number; ms: number } | null;
  durMs: number;
}

/** The beats of a track, by the same rule as the grid inside core.suggestCues: the hand grid, else
 *  rekordbox's beats (continued at the last tempo), else DJ HQ's guess; null with none. */
export function beatsOf({ hand, rb, auto, durMs }: GridInput): BeatGrid | null {
  /** every beat of one tempo inside the track; `one`: `ms` is a bar's first beat */
  const flat = (g: { bpm: number; ms: number }, one: boolean) => {
    const len = 60000 / g.bpm, k0 = Math.ceil(-g.ms / len), k1 = Math.floor((durMs - g.ms) / len), beats: number[] = [];
    for (let k = k0; k <= k1; k++) beats.push(Math.max(0, g.ms + k * len));
    return { beats, first: one ? Math.ceil(k0 / 4) * 4 - k0 : 0, by: (one ? 4 : 1) as 1 | 4 };
  };
  if (hand) return { src: "hand", bpm: hand.bpm, ...flat(hand, true) };
  if (rb && rb.length >= 2) {
    const inside = rb.filter((b) => b.ms >= 0 && b.ms <= durMs), beats = inside.map((b) => b.ms);
    const last = rb[rb.length - 1], len = 60000 / last.bpm;
    if (len > 0) for (let t = last.ms + len; t <= durMs; t += len) beats.push(t);
    const tempos = (inside.length ? inside : rb).map((b) => b.bpm).sort((a, b) => a - b);
    return { src: "rb", bpm: tempos[Math.floor(tempos.length / 2)], beats, first: Math.max(0, inside.findIndex((b) => b.n === 1)), by: 4 };
  }
  return auto ? { src: "auto", bpm: auto.bpm, ...flat(auto, false) } : null;
}

/** the first beat with drums; -1 without one */
export const firstKick = (drums: number[]): number => drums.findIndex((d) => d >= KICK);

/** the RMS and the bass RMS, in dBFS, of mono 16-bit audio */
export function loudness(raw: Buffer, sr: number): { rms: number; bass: number } {
  const n = Math.floor(raw.length / 2);
  const a = 1 - Math.exp(-2 * Math.PI * BASS_HZ / sr);
  let all = 0, low = 0, l1 = 0, l2 = 0;
  for (let i = 0; i < n; i++) {
    const x = raw.readInt16LE(i * 2) / 32768;
    l1 += a * (x - l1); l2 += a * (l1 - l2);
    all += x * x; low += l2 * l2;
  }
  const db = (sum: number) => n && sum > 0 ? Math.max(SILENCE_DB, 10 * Math.log10(sum / n)) : SILENCE_DB;
  return { rms: db(all), bass: db(low) };
}

export interface MixPoint { kind: "break" | "drop" | "outro"; ms: number; bar: number; }
export interface PhraseInput {
  beats: number[]; first: number;
  drums: number[]; bass: number[];
  /** the bar (1 = the bar at `first`) the 16-bar phrases are counted from */
  phraseBar?: number;
}

/** how loud each whole bar is (its bass and drums, 0 to 1), from the bar at `first` on */
function barLevels({ beats, first, drums, bass }: PhraseInput): number[] {
  const levels: number[] = [];
  for (let i = first; i + 4 <= beats.length; i += 4) {
    let sum = 0;
    for (let k = i; k < i + 4; k++) sum += BASS_PART * Math.min(1, bass[k] || 0) + DRUMS_PART * Math.min(1, drums[k] || 0);
    levels.push(sum / 4);
  }
  return levels;
}
/** the mean level of the AROUND bars from index `from` */
const meanLevel = (levels: number[], from: number): number => levels.slice(from, from + AROUND).reduce((s, v) => s + v, 0) / AROUND;
/** a 16-bar phrase starts at this bar number */
const isPhraseBar = (bar: number, phraseBar: number): boolean => (((bar - phraseBar) % PHRASE) + PHRASE) % PHRASE === 0;

/** where a track is heard in full: the start of the first 16-bar phrase whose next 8 bars are loud; null without one */
export function grooveBar(input: PhraseInput): number | null {
  const levels = barLevels(input), phraseBar = input.phraseBar ?? 1;
  for (let bar = 1; bar + AROUND - 1 <= levels.length; bar++)
    if (isPhraseBar(bar, phraseBar) && meanLevel(levels, bar - 1) >= LOUD) return input.beats[input.first + (bar - 1) * 4];
  return null;
}

/** Where the bass leaves (break), comes back (drop) and the track starts to end (outro), at 16-bar phrase
 *  borders, by time. */
export function phrasePoints(input: PhraseInput): MixPoint[] {
  const { beats, first, phraseBar = 1 } = input, levels = barLevels(input);
  const mean = (from: number) => meanLevel(levels, from);
  const border = (bar: number) => isPhraseBar(bar, phraseBar);
  const found: MixPoint[] = [];
  const point = (kind: MixPoint["kind"], bar: number): MixPoint => ({ kind, bar, ms: beats[first + (bar - 1) * 4] });
  // bar numbers count from 1; `at` bars before a border and AROUND after it must be in the track
  for (let bar = AROUND + 1; bar + AROUND - 1 <= levels.length; bar++) {
    if (!border(bar)) continue;
    const before = mean(bar - 1 - AROUND), after = mean(bar - 1);
    if (before >= LOUD && after <= before * FALL) found.push(point("break", bar));
    else if (after >= LOUD && before <= after * FALL) found.push(point("drop", bar));
  }
  const last = found.map((p) => p.kind).lastIndexOf("break");
  if (last >= 0 && !found.slice(last + 1).some((p) => p.kind === "drop")) found[last].kind = "outro";
  else {
    let alive = levels.length;
    while (alive > 0 && levels[alive - 1] < ALIVE) alive--;
    const want = alive - OUTRO_BARS;
    let at = 0;
    for (let bar = 1; bar <= levels.length; bar++) if (border(bar) && (!at || Math.abs(bar - want) < Math.abs(at - want))) at = bar;
    if (alive && at > levels.length / 2) found.push(point("outro", at));
  }
  return found.sort((a, b) => a.ms - b.ms);
}
