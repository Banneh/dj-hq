// Set builder: the numbers. Scores for the hints, energy ranks, snapping to bars and phrases, the set tempo and
// the two decks on it (where each one is, how they line up, the loop, the crossfader, the zoom and the grid
// lines), and the default mix points. Pure: no DOM and no other global at the top level, so the tests run this
// file in a node vm. Times are ms; a grid is {beats, first}: the time of every beat and the index of a bar's
// first one. A deck's tempo (sbDeckTempo) is what the set tempo makes of the track: a set beat is one of the
// set's tempo, `mult` of them make one beat of the track (half and double as in the hints). A track here is {key: Camelot "8A" | null, bpm, energy 1 to 10 | null, title, path}.

/** the weights of a match: key and energy carry it, the tempo less, as the set tempo evens it out */
const SB_W = { key: .4, bpm: .2, energy: .4 };
/** how well a key follows a key */
const SB_KEY = { same: 1, near: .9, mode: .9, boost: .7, diag: .6, far: .1 };
/** the traffic light of a key change: green fits, yellow is a joker (it can work, on purpose), red does not fit */
const SB_KEY_LIGHT = { same: 'fit', near: 'fit', mode: 'fit', boost: 'joker', diag: 'joker', far: 'far' };
/** a tempo difference in percent: `atGood` is the score at `good`, 0 at `zero` */
const SB_BPM = { good: 6, atGood: .8, zero: 16 };
/** an energy difference: 1 up to `flat`, 0 at `zero` (each step of the 1 to 10 scale costs a quarter) */
const SB_EN = { flat: 0, zero: 4 };
/** what energy is made of */
const SB_EN_W = { rms: .6, bass: .4 };
/** bars in a phrase */
const SB_PHRASE = 16;
/** bars of A heard before the exit */
const SB_LEAD = 16;
/** the set tempo: its limits and step, BPM; past `far` percent of change a deck is marked */
const SB_TEMPO = { min: 60, max: 200, step: .5, far: 8 };
/** how many set beats a close-up shows: the least, the most and at first */
const SB_ZOOM = { min: 8, max: 1024, def: 64 };
/** beat and bar lines are drawn when they are at least this many pixels apart */
const SB_LINE_PX = 8;
/** the tempo around a point is the mean of this many beats */
const SB_TEMPO_BEATS = 32;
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
  else if ((x.l === 'A' && step === 1) || (x.l === 'B' && step === 11)) kind = 'diag';   // 8A to 9B, 8B to 7A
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
/* ---------- the hint algorithms (a beta choice, the preference setBuilderHintAlgo) ----------
 * weighted: sbScore above. strict: key, energy and tempo multiply. mix: also the energy where the tracks meet, the
 * score set by the weakest part. arc: the energy the set is heading for, sorted by traffic lights first.
 * Each keeps sbScore's answer ({score, prev, next} with key, bpm and energy of each side), so the filters and tags
 * work the same, and adds `tie` (compared after the score) and the extras its tags show. `ctx`: {algo, range (the
 * set scale's, or null), trans(a, b) → {out_ms, in_ms} | null, arc: {before, after} (energies of up to 3 main
 * tracks further out, nearest last / nearest first)}. A track may carry `e` (the heard energy) and `parts`. */
const SB_ALGOS = ['weighted', 'strict', 'mix', 'arc'];
/** how well a key follows a key, for the three new ones */
const SB_K = { same: 1, near: .95, mode: .9, boost: .7, diag: .6, far: .2 };
/** tempo: free up to `free` percent, then `per` a percent, never under `least`. With a set tempo (`ctx.setBpm`) it is the
 *  candidate's change to it, as the decks play every track at the set tempo with key lock; else the step from the neighbour */
const SB_T = { free: 6, per: .04, least: .6 };
/** the mix windows: without a saved transition the last `bars` before the earlier track's end (its outro) against the
 *  first `bars` of the later one (its intro), as the decks' default points stand; `win` ms with a saved one; how much
 *  a window's level against the track's own drops moves its energy */
const SB_SEAM = { win: 64000, pull: .6, bars: 32 };
const sbK = fit => fit && fit.key ? SB_K[fit.key.kind] : null;
const sbTPct = p => p <= SB_T.free ? 1 : Math.max(SB_T.least, 1 - SB_T.per * (p - SB_T.free));
const sbT = fit => fit && fit.bpm ? sbTPct(Math.abs(fit.bpm.pct)) : null;
/** the tempo factor of candidate `c` against the set tempo, or null without one */
const sbTSet = (c, ctx) => { const r = ctx && ctx.setBpm > 0 ? sbBpmRel(ctx.setBpm, c.bpm) : null; return r ? sbTPct(Math.abs(r.pct)) : null; };
const sbClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sbPctl = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.round(q * (s.length - 1))] : null; };
/** the energy of a stretch of a track [from, to) ms on the scale in use, unrounded: the track's heard energy moved by
 *  how its parts there (their 80th percentile) stand against its own drops (the 90th of its heard parts); null without */
function sbSeam(t, from, to, range) {
  const pr = t && t.parts;
  if (!t || !Number.isFinite(t.e) || !pr || !Array.isArray(pr.e) || !pr.e.length || !(pr.step > 0)) return null;
  const heard = pr.e.filter(v => v > 1), win = pr.e.filter((v, i) => i * pr.step >= from - pr.step / 2 && i * pr.step < to);
  if (!heard.length || !win.length) return null;
  const v = sbClamp(t.e + SB_SEAM.pull * (sbPctl(win, .8) - sbPctl(heard, .9)), 1, 10);
  return range ? sbClamp(1 + 9 * (v - range.lo) / (range.hi - range.lo), 1, 10) : v;
}
/** where the mix from `a` into `b` is heard: the pair's saved transition ({out, inn, wa, wb} ms; its overlap and loops
 *  count, sbTransSpan), else a's outro, the last
 *  SB_SEAM.bars before its last heard part, against b's intro, the first bars from its first heard part */
function sbSeamPoints(a, b, ctx) {
  const tr = ctx && ctx.trans ? ctx.trans(a.path, b.path) : null;
  if (tr) {
    // with an overlap or A's loop the stretch heard together: A from where B comes in to the end of its loop, B from its
    // entry as far as it gets in the same time (at the set tempo); a plain cut keeps the fixed window either side
    const bpm = ctx.setBpm > 0 ? ctx.setBpm : a.bpm, deck = t => ({ grid: null, tempo: sbDeckTempo(t.bpm, bpm) });
    const s = sbTransSpan(tr, deck(a), deck(b), bpm);
    if (!(s.end > 0)) return { out: tr.out_ms, inn: tr.in_ms, wa: SB_SEAM.win, wb: SB_SEAM.win };
    const outA = s.a ? s.a.to : s.out;
    return { out: outA, inn: tr.in_ms, wa: outA - s.enter, wb: sbTransHeard(s, deck(b)) - tr.in_ms };
  }
  const pa = a.parts, pb = b.parts;
  if (!pa || !pb || !pa.e || !pb.e) return null;
  const bars = (t, p) => SB_SEAM.bars * 4 * 60000 / (t.bpm > 0 ? t.bpm : 128) + p.step / 2;
  let last = pa.e.length - 1;
  while (last > 0 && !(pa.e[last] > 1)) last--;
  const first = Math.max(0, pb.e.findIndex(v => v > 1));
  return { out: (last + 1) * pa.step, inn: first * pb.step, wa: bars(a, pa), wb: bars(b, pb) };
}
/** the energy step at the mix from `a` into `b`: {a, b, diff}, or null */
function sbSeamRel(a, b, ctx) {
  const at = sbSeamPoints(a, b, ctx);
  if (!at) return null;
  const range = ctx && ctx.range || null;
  const ea = sbSeam(a, at.out - at.wa, at.out, range), eb = sbSeam(b, at.inn, at.inn + at.wb, range);
  return ea == null || eb == null ? null : { a: ea, b: eb, diff: Math.round((eb - ea) * 10) / 10 };
}
/** strict: key times energy times tempo, both sides as a geometric mean */
function sbScoreStrict(c, prev, next, ctx) {
  const ts = sbTSet(c, ctx);
  const side = f => {
    if (!f) return null;
    const d = f.energy ? Math.min(4, Math.abs(f.energy.diff)) : null, E = d == null ? .75 : Math.max(0, 1 - Math.pow(d / 4, 1.5));
    const K = sbK(f) ?? 1, T = ts ?? sbT(f) ?? 1;
    return { F: K * E * T, E, K, T };
  };
  const p = prev ? sbFit(prev, c) : null, n = next ? sbFit(c, next) : null, sp = side(p), sn = side(n);
  const sides = [sp, sn].filter(Boolean);
  if (!sides.length) return { score: null, prev: p, next: n };
  const score = Math.round(100 * (sides.length === 2 ? Math.sqrt(sp.F * sn.F) : sides[0].F));
  const min = k => Math.min(...sides.map(x => x[k]));
  return { score, prev: p, next: n, tie: [min('E'), min('K'), min('T')] };
}
/** mix: key, the whole tracks' energy and the energy at the mix, the weakest of them weighing most */
function sbScoreMix(c, prev, next, ctx) {
  const ts = sbTSet(c, ctx);
  const side = (f, a, b) => {
    if (!f) return null;
    const K = sbK(f) ?? 1, T = ts ?? sbT(f) ?? 1, parts = [K];
    if (f.energy) parts.push(Math.max(0, 1 - Math.max(0, Math.abs(f.energy.diff) - 1) / 3));
    const m = sbSeamRel(a, b, ctx);
    if (m) { f.mix = m; parts.push(Math.max(0, 1 - Math.max(0, Math.abs(m.diff) - 1.5) / 3)); }
    const lo = Math.min(...parts), mean = parts.reduce((s, x) => s + x, 0) / parts.length;
    return { S: T * (.7 * lo + .3 * mean), lo };
  };
  const p = prev ? sbFit(prev, c) : null, n = next ? sbFit(c, next) : null;
  const sides = [p && side(p, prev, c), n && side(n, c, next)].filter(Boolean);
  if (!sides.length) return { score: null, prev: p, next: n };
  return { score: Math.round(100 * sides.reduce((s, x) => s + x.S, 0) / sides.length), prev: p, next: n, tie: [Math.min(...sides.map(x => x.lo))] };
}
/** the energy the set asks for at the slot, {lo, hi, from}: the slot's band when it has one (`ctx.aim` {lo, hi}: its own
 *  target, else its phase of the set plan: from 'plan'); else one level (lo and hi the same), from the energy filter's
 *  direction when one is chosen (`ctx.want` 1, 0 or -1, against the track before, else the one after: from 'filter'),
 *  else guessed ('guess'): between both neighbours their middle, else the neighbour's moved by the set's mean step over
 *  up to 3 more main tracks (held to one step either way); null without a band and a known neighbour */
function sbArcAim(prev, next, ctx) {
  const band = (lo, hi, from) => ({ lo: sbClamp(lo, 1, 10), hi: sbClamp(hi, 1, 10), from });
  if (ctx && ctx.aim) return band(ctx.aim.lo, ctx.aim.hi, 'plan');
  const pe = prev && prev.energy, ne = next && next.energy, want = ctx && ctx.want;
  if (want != null && (pe || ne)) return band((pe || ne) + want, (pe || ne) + want, 'filter');
  const v = sbArcGuess(pe, ne, ctx && ctx.arc || {});
  return v == null ? null : band(v, v, 'guess');
}
function sbArcGuess(pe, ne, arc) {
  if (pe && ne) return (pe + ne) / 2;
  const drift = (vals) => {
    const v = vals.filter(Number.isFinite);
    if (v.length < 2) return 0;
    return sbClamp((v[v.length - 1] - v[0]) / (v.length - 1), -1, 1);
  };
  if (pe) return pe + drift([...(arc.before || []), pe]);
  if (ne) return ne - drift([ne, ...(arc.after || [])]);   // the set goes on from `next` by the same step, so before it one step less
  return null;
}
/** arc: green key and energy first, then yellow, then red; within a light energy, key and tempo. A band of the set
 *  plan is green inside, yellow one step outside and red from two; a filter's or a guessed level, which is less sure,
 *  stays green within a step. Of equal candidates inside a band the one closer to the track before goes first */
function sbScoreArc(c, prev, next, ctx) {
  const p = prev ? sbFit(prev, c) : null, n = next ? sbFit(c, next) : null, fits = [p, n].filter(Boolean);
  if (!fits.length) return { score: null, prev: p, next: n };
  const target = sbArcAim(prev, next, ctx), dist = target && c.energy ? sbBandDist(c.energy, target.lo, target.hi) : null;
  const planned = !!target && target.from === 'plan';
  const lights = fits.filter(f => f.key).map(f => SB_KEY_LIGHT[f.key.kind]);
  const rank = { fit: 0, joker: 1, far: 2 }, keyTier = lights.length ? Math.max(...lights.map(l => rank[l])) : 0;
  const enTier = !dist ? 0 : planned ? (dist <= 1 ? 1 : 2) : dist <= 1 ? 0 : dist <= 2 ? 1 : 2, tier = Math.max(keyTier, enTier);
  const Ea = dist == null ? .5 : Math.max(0, 1 - dist / 3);
  const smooth = planned && dist === 0 && prev && prev.energy ? -Math.abs(c.energy - prev.energy) : 0;
  const Ks = fits.map(sbK).filter(v => v != null), K = Ks.length ? Math.min(...Ks) : 1;
  const ts = sbTSet(c, ctx), Ts = fits.map(sbT).filter(v => v != null), T = ts ?? (Ts.length ? Math.min(...Ts) : 1);
  const q = .55 * Ea + .3 * K + .15 * T;
  const score = Math.round([70 + 30 * q, 40 + 29 * q, 39 * q][tier]);
  const round = v => Math.round(v * 10) / 10;
  if (target) (p || n).aim = { lo: round(target.lo), hi: round(target.hi), from: target.from, light: ['ok', 'warn', 'bad'][enTier],
    ...(planned && ctx.aim.name ? { name: ctx.aim.name } : {}) };
  return { score, prev: p, next: n, tie: [Ea, smooth, K, T], tier };
}
/** a candidate's score by the algorithm `ctx.algo` (weighted without one) */
function sbScoreBy(c, prev, next, ctx) {
  const algo = ctx && ctx.algo;
  return algo === 'strict' ? sbScoreStrict(c, prev, next, ctx) : algo === 'mix' ? sbScoreMix(c, prev, next, ctx)
    : algo === 'arc' ? sbScoreArc(c, prev, next, ctx) : sbScore(c, prev, next);
}
/** the candidates that can be compared (with a key and a BPM), best first: the score, then its `tie`, then the title */
function sbRank(list, prev, next, ctx) {
  const tie = (a, b) => { const x = a.tie || [], y = b.tie || []; for (let i = 0; i < Math.max(x.length, y.length); i++) if ((y[i] ?? 0) !== (x[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0); return 0; };
  return list.filter(t => sbCam(t.key) && t.bpm > 0)
    .map(t => ({ track: t, ...sbScoreBy(t, prev, next, ctx) }))
    .filter(x => x.score != null)
    .sort((a, b) => b.score - a.score || tie(a, b) || String(a.track.title || '').localeCompare(String(b.track.title || '')));
}

// ---------------- the set plan ----------------

/** the limits of a set plan (src/sets.ts checks the same) and `len`, the length a new one starts with. `empty`: the
 *  minutes a slot without a track is read as, so that the plan has a band for it too. `base`: the base level when
 *  there is nothing to guess it from; `rel`: how far a band relative to it reaches either way */
const SB_PLAN = { lenMin: 10, lenMax: 600, len: 60, nameMax: 40, minMax: 600, phases: 20, empty: 5, base: 6, rel: 9 };
/** the built-in templates: the length and the phases as [name key, minutes, low, high], the band against the set's base level */
const SB_PLAN_TPL = {
  club: { len: 60, phases: [['runup', 10, -3, -2], ['warmup', 10, -2, -1], ['plateau', 8, -1, -1], ['bangers', 20, 1, 2], ['brake', 6, -1, -1], ['anthems', 6, 0, 1]] },
  peak: { len: 60, phases: [['entry', 8, -1, 0], ['bangers', 18, 1, 2], ['breather', 6, -1, -1], ['peak', 20, 2, 3], ['anthems', 8, 0, 1]] },
  closing: { len: 90, phases: [['takeover', 10, 0, 1], ['bangers', 20, 1, 2], ['breather', 10, -1, -1], ['finale', 25, 0, 2], ['brake', 15, -2, -1], ['anthems', 10, -1, 0]] },
};
/** the phases of a plan with where each one starts and ends, minutes, back to back from 0 */
function sbPlanPhases(plan) {
  let at = 0;
  return ((plan && plan.phases) || []).map(p => ({ ...p, start: at, end: at += p.min }));
}
/** the base level guessed from the energies (scale in use) of the Bank: their median, whole; SB_PLAN.base without any */
function sbGuessBase(energies) {
  const s = energies.filter(Number.isFinite).sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return !s.length ? SB_PLAN.base : Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}
/** the band [low, high] (1 to 10) of a phase: its fixed one (`abs`), else its `rel` against the base level: the
 *  plan's own, else `base` (the guessed one) */
function sbPlanBand(plan, phase, base) {
  if (phase.abs) return [phase.abs[0], phase.abs[1]];
  const b = plan && plan.base != null ? plan.base : base != null ? base : SB_PLAN.base;
  return [sbClamp(b + phase.rel[0], 1, 10), sbClamp(b + phase.rel[1], 1, 10)];
}
/** how far the energy `e` lies outside the band `lo` to `hi`: 0 inside it */
function sbBandDist(e, lo, hi) { return e < lo ? lo - e : e > hi ? e - hi : 0; }
/** how the slots lie on the plan. `times`: per slot [start, end] of its main track in minutes of the set, both the
 *  same for a slot without one; `base`: the guessed base level (sbPlanBand). Answers { slots: per slot {phase (the
 *  index of the one it plays longer in; past the last, the last), band (that phase's [low, high])}, both null without
 *  phases; phases: per phase {start, end, band, n (its tracks), over (minutes its tracks run past its end)}; over:
 *  minutes the set runs past the plan's length } */
function sbPlanSlots(plan, times, base) {
  const phases = sbPlanPhases(plan).map(p => ({ start: p.start, end: p.end, band: sbPlanBand(plan, p, base), n: 0, over: 0 }));
  let end = 0;
  const slots = times.map(([from, to]) => {
    const empty = !(to > from), middle = empty ? from + SB_PLAN.empty / 2 : (from + to) / 2;
    end = Math.max(end, to);
    if (!phases.length) return { phase: null, band: null };
    let at = -1, most = 0;
    if (!empty) phases.forEach((p, i) => {
      const share = Math.min(to, p.end) - Math.max(from, p.start);
      if (share > most + 1e-9) { most = share; at = i; }
    });
    if (at < 0) at = phases.findIndex(p => middle < p.end);
    if (at < 0) at = phases.length - 1;
    if (!empty) { phases[at].n++; phases[at].over = Math.max(phases[at].over, to - phases[at].end); }
    return { phase: at, band: phases[at].band };
  });
  return { slots, phases, over: plan ? Math.max(0, end - plan.len) : 0 };
}
/** the phases' minutes scaled to add up to `len`: whole, one at least, the last takes what rounding leaves */
function sbPlanFit(phases, len) {
  const sum = phases.reduce((a, p) => a + p.min, 0);
  if (!(sum > 0)) return [];
  let left = len;
  return phases.map((p, i) => {
    const after = phases.length - 1 - i, fit = after ? Math.min(Math.round(p.min * len / sum), left - after) : left;
    const min = sbClamp(fit, 1, SB_PLAN.minMax);
    left -= min;
    return { ...p, min };
  });
}
/** whether a track of energy `e` is far from the band `aim` {lo, hi}: 2 steps or more outside; false when either is
 *  unknown */
function sbAimFar(e, aim) { return e != null && !!aim && sbBandDist(e, aim.lo, aim.hi) >= 2; }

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
/** the set scale: below this many measured tracks, or a spread narrower than `flat`, the fixed scale stands */
const SB_EN_SET = { least: 3, lo: .05, hi: .95, flat: .3 };
/** the range the set scale stretches over 1 to 10: the 5th to the 95th percentile of the heard energies (`e`) of
 *  `items`, so that one track far off does not squeeze the rest; null when the set is too small or too even */
function sbEnergyRange(items) {
  const es = items.filter(x => x && Number.isFinite(x.e)).map(x => x.e).sort((a, b) => a - b);
  if (es.length < SB_EN_SET.least) return null;
  const at = q => es[Math.round(q * (es.length - 1))], lo = at(SB_EN_SET.lo), hi = at(SB_EN_SET.hi);
  return hi - lo >= SB_EN_SET.flat ? { lo, hi } : null;
}
/** a heard energy as the scale in use shows it, 1 to 10 whole: stretched over `range` (the set scale), else as heard */
function sbEnergyNum(e, range) {
  if (!Number.isFinite(e)) return null;
  const v = range ? 1 + 9 * (e - range.lo) / (range.hi - range.lo) : e;
  return Math.max(1, Math.min(10, Math.round(v)));
}
/** energy 1 to 10 of each of `items`: the number the server heard (`e`, src/energy.ts) on the fixed scale, or
 *  stretched over the items themselves when `inSet` (the set scale: the set's weakest near 1, its strongest near 10,
 *  so a set of like tracks is not flattened); items with only {rms, bass} (a loudness of before) are ranked among
 *  themselves, the lowest 1, the highest 10 */
function sbEnergyScale(items, inSet = false) {
  const out = {}, range = inSet ? sbEnergyRange(items) : null;
  for (const x of items) if (x && Number.isFinite(x.e)) out[x.path] = sbEnergyNum(x.e, range);
  const known = items.filter(x => x && !Number.isFinite(x.e) && Number.isFinite(x.rms) && Number.isFinite(x.bass));
  if (!known.length) return out;
  const rms = sbRanks(known.map(x => x.rms)), bass = sbRanks(known.map(x => x.bass));
  // (rounded, so that equal mixes of ranks are equal numbers)
  const rank = sbRanks(known.map((x, i) => Math.round((SB_EN_W.rms * rms[i] + SB_EN_W.bass * bass[i]) * 1e9)));
  const lo = Math.min(...rank), hi = Math.max(...rank);
  known.forEach((x, i) => { out[x.path] = hi > lo ? Math.round(1 + 9 * (rank[i] - lo) / (hi - lo)) : 5; });
  return out;
}

/** the energy (1 to 10) of the part of a track that plays at `ms`: `parts` is {step, e} of the server; null without */
function sbEnergyAt(parts, ms) {
  if (!parts || !Array.isArray(parts.e) || !parts.e.length || !(parts.step > 0) || !Number.isFinite(ms)) return null;
  return parts.e[Math.max(0, Math.min(parts.e.length - 1, Math.floor(ms / parts.step)))];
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
// ---------------- the set tempo and the two decks ----------------

/** the median of the BPMs that are known; null without one */
function sbMedianBpm(bpms) {
  const v = bpms.filter(b => b > 0).sort((a, b) => a - b), n = v.length;
  return n ? (v[(n - 1) >> 1] + v[n >> 1]) / 2 : null;
}
/** the set's tempo: the stored one, else the median BPM of its main tracks rounded to the step and kept inside the
 *  limits; null when neither is there. `bpmOf(path)`: the BPM of a track, or nothing */
function sbSetTempo(set, bpmOf) {
  if (set.bpm > 0) return set.bpm;
  const m = sbMedianBpm(set.slots.map(s => s.main ? bpmOf(s.main) : 0));
  return m == null ? null : Math.max(SB_TEMPO.min, Math.min(SB_TEMPO.max, Math.round(m / SB_TEMPO.step) * SB_TEMPO.step));
}
/** how a track of `trackBpm` plays in a set of `setBpm`: `to` the BPM it plays at (the set's, its half or its
 *  double), `rate` the change of speed, `pct` the same in percent; null when either tempo is unknown */
function sbDeckTempo(trackBpm, setBpm) {
  const rel = sbBpmRel(setBpm, trackBpm);
  if (!rel) return null;
  const to = setBpm / rel.mult, rate = to / trackBpm, pct = Math.round((rate - 1) * 1e8) / 1e6;
  return { mult: rel.mult, rate, pct, far: Math.abs(pct) > SB_TEMPO.far, to };
}
/** the place of a time of the track in set beats from the first bar */
function sbSetBeat(grid, tempo, ms) {
  return (sbBeatPos(grid.beats, ms) - grid.first) * (tempo ? tempo.mult : 1);
}
/** where a deck that was at `src0` is after `dtMs` of the clock: with a grid its beats go by at the tempo it plays
 *  at, without one the time goes by at its rate; without a tempo it plays as it is */
function sbSrcAt(grid, tempo, src0, dtMs) {
  if (!tempo) return src0 + dtMs;
  if (!sbHasGrid(grid)) return src0 + dtMs * tempo.rate;
  return sbBeatMs(grid.beats, sbBeatPos(grid.beats, src0) + dtMs * tempo.to / 60000);
}
/** where B goes so that it is in A's place of the bar (in set beats): the nearest such place to `msB`, at most two
 *  set beats away; without both grids B stays */
function sbAlign(gridB, tempoB, msB, gridA, tempoA, msA) {
  if (!sbHasGrid(gridA) || !sbHasGrid(gridB)) return msB;
  const at = sbSetBeat(gridB, tempoB, msB);
  let d = (((sbSetBeat(gridA, tempoA, msA) - at) % 4) + 4) % 4;
  if (d > 2) d -= 4;
  return sbBeatMs(gridB.beats, (at + d) / (tempoB ? tempoB.mult : 1) + gridB.first);
}
/** `ms`, moved on by whole bars of the set until it lies past `from` the way `dir` goes (1 later, -1 earlier), kept
 *  inside the track: lining a deck up with the other one never takes it against an arrow */
function sbPastBar(grid, tempo, ms, from, dir, durMs) {
  let pos = sbBeatPos(grid.beats, ms), at = ms;
  while ((Math.round(at) - Math.round(from)) * dir <= 0) at = sbBeatMs(grid.beats, pos += dir * 4 / (tempo ? tempo.mult : 1));
  return Math.max(0, Math.min(durMs, at));
}
/** a 16-bar phrase of set beats on (`dir` 1) or back (-1), without a grid 30 s; near an end of the track by as
 *  many whole bars as there are, so that the deck keeps its place in the bar */
function sbPhraseStep(grid, tempo, ms, dir, durMs) {
  if (!sbHasGrid(grid)) return Math.max(0, Math.min(durMs, ms + dir * 30000));
  const mult = tempo ? tempo.mult : 1, pos = sbBeatPos(grid.beats, ms);
  for (let beats = SB_PHRASE * 4; beats > 0; beats -= 4) {
    const to = sbBeatMs(grid.beats, pos + dir * beats / mult);
    if (to >= -.5 && to <= durMs + .5) return Math.max(0, Math.min(durMs, to));
  }
  return ms;
}
/** a loop of `bars` bars: it starts at the bar of the track at or before `ms` (`from`, a time of the track) and lasts
 *  that many bars of the set's tempo (`len`, ms of the clock) */
function sbLoopSpan(grid, tempo, ms, bars, setBpm) {
  const len = bars * 4 * 60000 / (setBpm || (tempo && tempo.to) || (grid && grid.bpm) || 120);
  if (!sbHasGrid(grid)) return { from: Math.max(0, ms), len };
  let pos = grid.first + Math.floor((sbBeatPos(grid.beats, ms) - grid.first) / 4 + 1e-6) * 4;
  if (sbBeatMs(grid.beats, pos) < -.5) pos += 4;
  return { from: Math.max(0, sbBeatMs(grid.beats, pos)), len };
}
// ---------------- a transition as a stretch ----------------

/** a bar of the clock when neither a grid nor a set tempo says how long it is, ms (16 bars are 30 s) */
const SB_BAR_MS = 1875;
/** a transition's overlap, whole bars of A before its exit at which B comes in: the most, the buttons on offer and the
 *  one a new transition starts with (a saved one without it reads as 0) */
const SB_LAP = { max: 64, presets: [0, 4, 8, 16, 32, 64], def: 16 };
/** a loop at a marker: the lengths on offer (bars of the set), the most times it plays, and how many a new one plays */
const SB_LOOP = { bars: [1, 2, 4, 8, 16], most: 8, n: 2 };
/** a loop as it is kept, {bars, n}, or null when `v` is none or not one */
function sbLoopOf(v) {
  return v && SB_LOOP.bars.includes(v.bars) && Number.isInteger(v.n) && v.n >= 1 && v.n <= SB_LOOP.most ? { bars: v.bars, n: v.n } : null;
}
/** the overlap and loops of a saved transition (or a deck's draft with the same fields): an older record reads as
 *  no overlap and no loops */
function sbTransOf(tr) {
  const lap = Number(tr && tr.lap);
  return { lap: Number.isInteger(lap) && lap > 0 ? Math.min(SB_LAP.max, lap) : 0, loopA: sbLoopOf(tr && tr.loop_a), loopB: sbLoopOf(tr && tr.loop_b) };
}
/** how long `to` comes after `from` on the clock, ms: the inverse of sbSrcAt */
function sbClockBetween(grid, tempo, from, to) {
  if (!tempo) return to - from;
  if (!sbHasGrid(grid)) return (to - from) / tempo.rate;
  return (sbBeatPos(grid.beats, to) - sbBeatPos(grid.beats, from)) * 60000 / tempo.to;
}
/** a transition `tr` ({out_ms, in_ms, lap, loop_a, loop_b}) as a stretch of the shared clock, its ms counted from the
 *  moment B comes in. `A` and `B` are the decks, {grid, tempo} (sbDeckTempo; null plays a track as it is); `bpm` the
 *  set tempo: a bar of the clock is 4 of its beats (without one SB_BAR_MS). Answers `bar` (ms of the clock), `bars`
 *  and `lap` (the overlap in bars and ms), `enter` (the place on A where B comes in: `lap` before A's exit by A's own
 *  beats), `out` and `inn`, each deck's loop `a` / `b` ({from, to: ms of its track; len: ms of the clock of one pass;
 *  n; at: ms of the clock where it starts}, or null), `end` (where A stops: its exit and all its loop's passes),
 *  `hold` (how much later B's loop makes the rest of B) and `closes` (whether A stops at `end`: with an overlap or a
 *  loop on A; a plain cut leaves A playing on as before) */
function sbTransSpan(tr, A, B, bpm) {
  const bar = bpm > 0 ? 240000 / bpm : SB_BAR_MS, t = sbTransOf(tr), lap = t.lap * bar;
  const loop = (deck, from, l, at) => l ? { from, to: sbSrcAt(deck.grid, deck.tempo, from, l.bars * bar), len: l.bars * bar, n: l.n, at } : null;
  const a = loop(A, tr.out_ms, t.loopA, lap), b = loop(B, tr.in_ms, t.loopB, 0);
  return { bar, bars: t.lap, lap, enter: sbSrcAt(A.grid, A.tempo, tr.out_ms, -lap), out: tr.out_ms, inn: tr.in_ms, a, b,
    end: lap + (a ? a.n * a.len : 0), hold: b ? (b.n - 1) * b.len : 0, closes: t.lap > 0 || !!a };
}
/** a loop seen `v` ms of the clock after its start (before it, negative): `u`, how far past its start the deck plays
 *  (the passes it went round taken off), and `left`, what is left of it: {at (ms of the clock until it starts; inside it
 *  negative, more than one pass back never), n (the passes from the one it is in)}, null once it is over or with no loop */
function sbLoopLeft(l, v) {
  if (!l || v < 0) return { u: v, left: l ? { at: -v, n: l.n } : null };
  const p = Math.min(l.n - 1, Math.floor(v / l.len)), u = v - p * l.len;
  return { u, left: u < l.len ? { at: -u, n: l.n - p } : null };
}
/** where deck `k` (0 A, 1 B) of a stretch is `v` ms of the clock after its marker (A's exit, B's entry), through its loop */
function sbTransPos(s, k, deck, v) {
  return sbSrcAt(deck.grid, deck.tempo, k ? s.inn : s.out, sbLoopLeft(k ? s.b : s.a, v).u);
}
/** the furthest place of B's track heard while A still sounds (a loop gone round once has been heard whole) */
function sbTransHeard(s, B) {
  const at = sbTransPos(s, 1, B, s.end);
  return s.b && s.end >= s.b.len ? Math.max(at, s.b.to) : at;
}
/** a transition at each track's own speed, for the set's length: the place on A where B comes in (`enter`, ms of A) and
 *  how much later B's loop makes the rest of B (`hold`, ms of B); `bpmA`, `bpmB` the tracks' own BPM */
function sbTransOwn(tr, bpmA, bpmB) {
  const bar = bpm => bpm > 0 ? 240000 / bpm : SB_BAR_MS, t = sbTransOf(tr);
  return { enter: tr.out_ms - t.lap * bar(bpmA), hold: t.loopB ? (t.loopB.n - 1) * t.loopB.bars * bar(bpmB) : 0 };
}

/** the levels of A and B with the crossfader at `x` (0 left to 1 right): both full in the middle */
function sbXfade(x) {
  return [Math.max(0, Math.min(1, 2 * (1 - x))), Math.max(0, Math.min(1, 2 * x))];
}
/** where a track starts to be heard with another one: a hot cue named groove, else hot cue B, else the first full
 *  phrase (mix.groove), else a third of the track; on a bar. `mix` is the answer of /api/sets/mix */
function sbGrooveAt(mix) {
  const hot = (mix.cues || []).filter(c => c.kind === 'hot'), durMs = mix.dur * 1000;
  const cue = sbEarliest(hot.filter(c => /\bgroove\b/i.test(sbName(c)))) || hot.find(c => c.slot === 1);
  const at = cue ? cue.ms : mix.groove != null ? mix.groove : durMs / 3;
  return Math.max(0, Math.min(durMs, sbSnapBar(mix.grid, at)));
}

// ---------------- the close-up ----------------

/** half of what a close-up of `beats` set beats shows: beats of the track with a grid, ms without one */
function sbViewHalf(beats, setBpm, tempo, grid) {
  return sbHasGrid(grid) ? beats / 2 / (tempo ? tempo.mult : 1) : beats / 2 * 60000 / (setBpm || 120) * (tempo ? tempo.rate : 1);
}
/** the share of a close-up that always shows the track */
const SB_VIEW_KEEP = .25;
/** the most set beats a close-up of a track `durMs` long shows: what it shows is no wider than durMs / SB_VIEW_KEEP,
 *  also where the grid's beats are longest, so that the track can fill its share of it */
function sbViewMost(setBpm, tempo, grid, durMs) {
  const one = sbViewHalf(2, setBpm, tempo, grid);   // one set beat: beats of the track with a grid, ms without one
  const longest = sbHasGrid(grid) ? grid.beats.reduce((most, ms, i) => i ? Math.max(most, ms - grid.beats[i - 1]) : 0, 0) : 1;
  return durMs > 0 ? durMs / SB_VIEW_KEEP / (one * longest) : Infinity;
}
/** where `over` turns from false (at `lo`) to true (at `hi`): [the last false, the first true] */
function sbTurn(lo, hi, over) {
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (over(mid)) hi = mid; else lo = mid; }
  return [lo, hi];
}
/** the middle a close-up takes when asked for `centerMs`: it may lie past an end of the track, with an empty margin
 *  beside it, but no further than where a share SB_VIEW_KEEP of the view still shows the track. The share is of what
 *  is drawn, which is even in time: with a grid the view's ends are counted in beats, so across a change of tempo the
 *  furthest middle is searched for */
function sbViewCentre(centerMs, beats, setBpm, tempo, grid, durMs) {
  const half = sbViewHalf(Math.min(beats, sbViewMost(setBpm, tempo, grid, durMs)), setBpm, tempo, grid);
  if (!sbHasGrid(grid)) {
    const out = half - 2 * half * SB_VIEW_KEEP;   // the middle's room past an end
    return Math.max(-out, Math.min(durMs + out, centerMs));
  }
  const at = p => sbBeatMs(grid.beats, p), share = (p, k) => (1 - k) * at(p - half) + k * at(p + half);
  const early = p => share(p, 1 - SB_VIEW_KEEP) < 0, late = p => share(p, SB_VIEW_KEEP) > durMs;
  const pos = sbBeatPos(grid.beats, centerMs);
  if (early(pos)) return at(sbTurn(pos, sbBeatPos(grid.beats, 0) + half, p => !early(p))[1]);
  if (late(pos)) return at(sbTurn(sbBeatPos(grid.beats, durMs) - half, pos, late)[0]);
  return centerMs;
}
/** the part of the track a close-up shows, [from, to] in ms: what lasts `beats` set beats around `centerMs`, at most
 *  sbViewMost of them */
function sbViewSpan(centerMs, beats, setBpm, tempo, grid, durMs) {
  const center = sbViewCentre(centerMs, beats, setBpm, tempo, grid, durMs);
  const half = sbViewHalf(Math.min(beats, sbViewMost(setBpm, tempo, grid, durMs)), setBpm, tempo, grid);
  if (!sbHasGrid(grid)) return [center - half, center + half];
  const pos = sbBeatPos(grid.beats, center);
  return [sbBeatMs(grid.beats, pos - half), sbBeatMs(grid.beats, pos + half)];
}
/** the middle of the close-up that has `ms` at the fraction `at` of its width. A close-up is drawn evenly in time
 *  from one end to the other while its ends are counted in beats, so across a change of tempo the middle is searched
 *  for: the place of `ms` in the view only moves one way as the view moves on */
function sbViewAnchor(ms, at, beats, setBpm, tempo, grid) {
  const half = sbViewHalf(beats, setBpm, tempo, grid);
  if (!sbHasGrid(grid)) return ms + half * (1 - 2 * at);
  const q = sbBeatPos(grid.beats, ms);
  let lo = q - half, hi = q + half;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if ((1 - at) * sbBeatMs(grid.beats, mid - half) + at * sbBeatMs(grid.beats, mid + half) < ms) lo = mid; else hi = mid;
  }
  return sbBeatMs(grid.beats, (lo + hi) / 2);
}
/** a time of the track to a place across a picture `width` wide that shows `span`, and back */
function sbViewX(ms, span, width) { return (ms - span[0]) / (span[1] - span[0]) * width; }
function sbViewMs(x, span, width) { return span[0] + x / width * (span[1] - span[0]); }
/** the lines of the grid inside `span` on a picture `widthPx` wide: {ms, kind: 'beat' | 'bar' | 'phrase'}. A phrase
 *  of 16 bars counted from the bar `phraseBar` is always drawn, bars and beats only when they have room */
function sbGridLines(grid, tempo, span, widthPx, phraseBar) {
  if (!sbHasGrid(grid) || !(span[1] > span[0])) return [];
  const from = sbBeatPos(grid.beats, span[0]), to = sbBeatPos(grid.beats, span[1]), px = widthPx / (to - from);
  const bar0 = phraseBar == null ? 1 : phraseBar, out = [];
  for (let i = Math.max(0, Math.ceil(from - 1e-6)); i < grid.beats.length && i <= to + 1e-6; i++) {
    const k = i - grid.first, isBar = ((k % 4) + 4) % 4 === 0;
    const phrase = isBar && (((k / 4 + 1 - bar0) % SB_PHRASE) + SB_PHRASE) % SB_PHRASE === 0;
    const kind = phrase ? 'phrase' : isBar && px * 4 >= SB_LINE_PX ? 'bar' : px >= SB_LINE_PX ? 'beat' : null;
    if (kind) out.push({ ms: grid.beats[i], kind });
  }
  return out;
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
