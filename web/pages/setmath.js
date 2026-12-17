// Set builder: the numbers. Scores for the hints, energy ranks, snapping to bars and phrases, where the second
// deck has to be, and the default mix points. Pure: no DOM and no other global at the top level, so the tests
// run this file in a node vm. Times are ms; a grid is {beats, first}: the time of every beat and the index of
// a bar's first one. A track here is {key: Camelot "8A" | null, bpm, energy 1 to 10 | null, title, path}.

/** the weights of a match */
const SB_W = { key: .45, bpm: .35, energy: .2 };
/** how well a key follows a key */
const SB_KEY = { same: 1, near: .9, mode: .9, boost: .7, far: .25 };
/** a tempo difference in percent: `atGood` is the score at `good`, 0 at `zero` */
const SB_BPM = { good: 6, atGood: .8, zero: 16 };
/** an energy difference: 1 up to `flat`, 0 at `zero` */
const SB_EN = { flat: 1, zero: 7 };
/** what energy is made of */
const SB_EN_W = { rms: .6, bass: .4 };
/** bars in a phrase */
const SB_PHRASE = 16;
/** bars of A heard before the exit */
const SB_LEAD = 16;
/** beats of deck B per beat of A that are tried */
const SB_RATIOS = [1, .5, 2];
/** the tempo around a point is the mean of this many beats */
const SB_TEMPO_BEATS = 32;
/** deck B against where it should be: nothing under `none` ms, a rate change up to `seek` ms, then a seek */
const SB_NUDGE = { none: 5, seek: 80, max: .02 };
/** the default exit: bars before the end, how far a memory cue may be from there, the part of the track a last
 *  cue has to be past, and the seconds before the end without a grid */
const SB_OUT = { bars: 32, near: 16, last: .6, noGridMs: 60000 };
/** the default entry: hot cue A counts in the first `half`, any cue in the first `quarter` */
const SB_IN = { half: .5, quarter: .25 };
/** hot cues A and E */
const SB_HOT_A = 0, SB_HOT_E = 4;
const SB_OUT_NAME = /\b(out|outro)\b/i, SB_OUT_AGAINST = /\b(in|intro|groove|break|drop|return)\b/i;
const SB_IN_NAME = /\b(in|intro|start)\b/i, SB_IN_AGAINST = /\b(out|outro|end|break|drop|return)\b/i;

function sbCam(s) {
  const m = /^(\d{1,2})\s*([AB])$/i.exec(String(s || '').trim()), n = m ? +m[1] : 0;
  return n >= 1 && n <= 12 ? { n, l: m[2].toUpperCase() } : null;
}
/** from key a to key b (Camelot texts); null when either is not one */
function sbKeyRel(a, b) {
  const x = sbCam(a), y = sbCam(b);
  if (!x || !y) return null;
  const step = (y.n - x.n + 12) % 12;
  let kind = 'far';
  if (x.l === y.l) {
    if (step === 0) kind = 'same';
    else if (step === 1 || step === 11) kind = 'near';
    else if (step === 2 || step === 7) kind = 'boost';
  } else if (step === 0) kind = 'mode';
  return { kind, step, score: SB_KEY[kind] };
}
/** from tempo a to tempo b, b taken at its own, double or half tempo, whichever is nearest */
function sbBpmRel(a, b) {
  if (!(a > 0) || !(b > 0)) return null;
  let mult = 1;
  for (const m of [2, .5]) if (Math.abs(b * m - a) < Math.abs(b * mult - a)) mult = m;
  const pct = (b * mult - a) / a * 100, d = Math.abs(pct);
  const score = d <= SB_BPM.good ? 1 - (1 - SB_BPM.atGood) * d / SB_BPM.good
    : d >= SB_BPM.zero ? 0 : SB_BPM.atGood * (SB_BPM.zero - d) / (SB_BPM.zero - SB_BPM.good);
  return { pct, mult, score };
}
/** from energy a to energy b; null when either is unknown */
function sbEnergyRel(a, b) {
  if (a == null || b == null) return null;
  const diff = b - a, d = Math.abs(diff);
  return { diff, score: d <= SB_EN.flat ? 1 : d >= SB_EN.zero ? 0 : (SB_EN.zero - d) / (SB_EN.zero - SB_EN.flat) };
}
/** how `to` follows `from`: the weighted mean of the parts that are known */
function sbFit(from, to) {
  const parts = { key: sbKeyRel(from.key, to.key), bpm: sbBpmRel(from.bpm, to.bpm), energy: sbEnergyRel(from.energy, to.energy) };
  let sum = 0, weight = 0;
  for (const k of Object.keys(parts)) if (parts[k]) { sum += SB_W[k] * parts[k].score; weight += SB_W[k]; }
  return { score: weight ? sum / weight : null, ...parts };
}
/** a candidate between its neighbours, 0 to 100, with the parts of each */
function sbScore(c, prev, next) {
  const p = prev ? sbFit(prev, c) : null, n = next ? sbFit(c, next) : null;
  const known = [p, n].filter(f => f && f.score != null);
  return { score: known.length ? Math.round(100 * known.reduce((s, f) => s + f.score, 0) / known.length) : null, prev: p, next: n };
}
/** the candidates that can be compared (with a key and a BPM), best first */
function sbRank(list, prev, next) {
  return list.filter(t => sbCam(t.key) && t.bpm > 0)
    .map(t => ({ track: t, ...sbScore(t, prev, next) }))
    .filter(x => x.score != null)
    .sort((a, b) => b.score - a.score || String(a.track.title || '').localeCompare(String(b.track.title || '')));
}

/** the percentile rank (0 to 1) of each value; equal values share their mean rank */
function sbRanks(values) {
  const n = values.length, order = values.map((v, i) => i).sort((a, b) => values[a] - values[b]), out = new Array(n);
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && values[order[j + 1]] === values[order[i]]) j++;
    for (let k = i; k <= j; k++) out[order[k]] = n > 1 ? (i + j) / 2 / (n - 1) : .5;
    i = j + 1;
  }
  return out;
}
/** energy 1 to 10 of each of `items` ({path, rms, bass}), ranked among them: the lowest is 1, the highest 10 */
function sbEnergyScale(items) {
  const known = items.filter(x => x && Number.isFinite(x.rms) && Number.isFinite(x.bass)), out = {};
  if (!known.length) return out;
  const rms = sbRanks(known.map(x => x.rms)), bass = sbRanks(known.map(x => x.bass));
  // (rounded, so that equal mixes of ranks are equal numbers)
  const rank = sbRanks(known.map((x, i) => Math.round((SB_EN_W.rms * rms[i] + SB_EN_W.bass * bass[i]) * 1e9)));
  const lo = Math.min(...rank), hi = Math.max(...rank);
  known.forEach((x, i) => { out[x.path] = hi > lo ? Math.round(1 + 9 * (rank[i] - lo) / (hi - lo)) : 5; });
  return out;
}

// ---------------- the grid ----------------

const sbHasGrid = g => !!g && !!g.beats && g.beats.length > 1;
/** the bars of the track: {ms, n}, n = 1 at the bar at `first` */
function sbBars(grid) {
  const out = [];
  if (!grid || !grid.beats) return out;
  for (let i = ((grid.first % 4) + 4) % 4; i < grid.beats.length; i += 4) out.push({ ms: grid.beats[i], n: (i - grid.first) / 4 + 1 });
  return out;
}
const sbNearest = (list, ms) => list.reduce((a, b) => Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a);
/** the nearest bar of the track; without a grid the time itself */
function sbSnapBar(grid, ms) {
  const bars = sbBars(grid);
  return bars.length ? sbNearest(bars, ms).ms : ms;
}
/** the starts of the 16-bar phrases (the bars `phraseBar` + 16k); a track with none: every bar */
function sbPhrases(grid, phraseBar) {
  const all = sbBars(grid);
  const bars = all.filter(b => (((b.n - (phraseBar == null ? 1 : phraseBar)) % SB_PHRASE) + SB_PHRASE) % SB_PHRASE === 0);
  return bars.length ? bars : all;
}
/** the nearest start of a 16-bar phrase (sbPhrases); without a grid the time itself */
function sbSnapPhrase(grid, ms, phraseBar) {
  const bars = sbPhrases(grid, phraseBar);
  return bars.length ? sbNearest(bars, ms).ms : ms;
}
/** the first of `bars` past `at` (whole ms) the way `dir` goes (1 later, -1 earlier), in whole ms; null without one */
function sbNextBar(bars, at, dir) {
  const past = bars.map(b => Math.round(b.ms)).filter(ms => (ms - at) * dir > 0);
  return past.length ? (dir > 0 ? Math.min(...past) : Math.max(...past)) : null;
}
/** the place of a time in beats from the first one; outside, the first and last beat length go on */
function sbBeatPos(beats, ms) {
  const n = beats.length;
  if (n < 2) return 0;
  if (ms <= beats[0]) return (ms - beats[0]) / (beats[1] - beats[0]);
  if (ms >= beats[n - 1]) return n - 1 + (ms - beats[n - 1]) / (beats[n - 1] - beats[n - 2]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (beats[mid] <= ms) lo = mid; else hi = mid; }
  return lo + (ms - beats[lo]) / (beats[hi] - beats[lo]);
}
function sbBeatMs(beats, pos) {
  const n = beats.length;
  if (n < 2) return beats[0] || 0;
  if (pos <= 0) return beats[0] + pos * (beats[1] - beats[0]);
  if (pos >= n - 1) return beats[n - 1] + (pos - (n - 1)) * (beats[n - 1] - beats[n - 2]);
  const i = Math.floor(pos);
  return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
}
/** the beat length around a time: the mean of the beats around it */
function sbBeatLen(beats, ms) {
  const n = beats.length, at = Math.round(sbBeatPos(beats, ms));
  const a = Math.max(0, Math.min(n - 1 - SB_TEMPO_BEATS, at - SB_TEMPO_BEATS / 2)), z = Math.min(n - 1, a + SB_TEMPO_BEATS);
  return (beats[z] - beats[a]) / (z - a);
}
/** Where deck B has to be, and how fast it plays, while A is at `tA` (`out`: A's exit, `inn`: B's entry).
 *  B advances k of its beats per beat of A, k being 0.5, 1 or 2, whichever gives the rate nearest to 1.
 *  Without both grids: rate 1, as much after the entry as A is after the exit, and `matched` false. */
function sbFollow(gridA, gridB, out, inn, tA) {
  if (!sbHasGrid(gridA) || !sbHasGrid(gridB)) return { t: inn + (tA - out), rate: 1, matched: false };
  const la = sbBeatLen(gridA.beats, out), lb = sbBeatLen(gridB.beats, inn);
  let k = SB_RATIOS[0];
  for (const m of SB_RATIOS) if (Math.abs(m * lb / la - 1) < Math.abs(k * lb / la - 1)) k = m;
  const pos = sbBeatPos(gridB.beats, inn) + k * (sbBeatPos(gridA.beats, tA) - sbBeatPos(gridA.beats, out));
  return { t: sbBeatMs(gridB.beats, pos), rate: k * lb / la, matched: true, k };
}
/** what to do about B being `errMs` ahead of its place: nothing, a slight rate factor, or a seek */
function sbNudge(errMs) {
  const d = Math.abs(errMs);
  if (d < SB_NUDGE.none) return null;
  if (d > SB_NUDGE.seek) return { seek: true };
  return { factor: 1 - Math.max(-SB_NUDGE.max, Math.min(SB_NUDGE.max, errMs / 1000)) };
}

// ---------------- the default mix points ----------------

const sbName = c => String(c.comment || '');
const sbEarliest = cues => cues.length ? cues.reduce((a, b) => b.ms < a.ms ? b : a) : null;
/** where to leave a track: the first of these that exists */
function sbDefaultOut(cues, grid, points, durMs) {
  const all = cues || [], hot = all.filter(c => c.kind === 'hot');
  const named = sbEarliest(hot.filter(c => SB_OUT_NAME.test(sbName(c))));
  if (named) return named.ms;
  const e = hot.find(c => c.slot === SB_HOT_E);
  if (e && e.ms > durMs / 2 && !SB_OUT_AGAINST.test(sbName(e))) return e.ms;
  const gridded = sbHasGrid(grid);
  const bar = gridded ? 4 * sbBeatLen(grid.beats, durMs) : 0, place = durMs - SB_OUT.bars * bar;
  if (gridded) {
    const near = all.filter(c => c.kind === 'memory' && Math.abs(c.ms - place) <= SB_OUT.near * bar);
    if (near.length) return sbNearest(near, place).ms;
  }
  const late = all.filter(c => c.ms > SB_OUT.last * durMs);
  if (late.length) return late.reduce((a, b) => b.ms > a.ms ? b : a).ms;
  const outro = (points || []).find(p => p.kind === 'outro');
  if (outro) return outro.ms;
  return gridded ? sbSnapBar(grid, place) : Math.max(0, durMs - SB_OUT.noGridMs);
}
/** where to enter a track: the first of these that exists */
function sbDefaultIn(cues, grid, points, durMs) {
  const all = cues || [], hot = all.filter(c => c.kind === 'hot');
  const named = sbEarliest(hot.filter(c => SB_IN_NAME.test(sbName(c))));
  if (named) return named.ms;
  const a = hot.find(c => c.slot === SB_HOT_A);
  if (a && a.ms < SB_IN.half * durMs && !SB_IN_AGAINST.test(sbName(a))) return a.ms;
  const early = sbEarliest(all.filter(c => c.ms < SB_IN.quarter * durMs));
  if (early) return early.ms;
  const bars = sbBars(grid);
  return bars.length ? bars[0].ms : 0;
}
