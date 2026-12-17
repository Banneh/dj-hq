// Set builder: the sound of the two decks, one AudioWorklet with one clock for both. pages/setdeck.js loads it with
// audioWorklet.addModule (it is no page script, web/index.html does not list it). The logic is the class SbDecks,
// which a test runs in node; the processor at the end only hands it the frames.
//
// What plays is a timeline (SbwLine): one plan of both decks (where each starts, by its beats at the set tempo or by
// its rate), the loop and B's gate, and a clock in output frames that drives both decks, so start, seek, pause,
// resume and loop reach both at the same frame. Each deck of a timeline is rendered by a reader, which is told for
// every run of frames exactly where in the track they are:
//   new Reader(sampleRate)
//   reader.setTrack([L, R])
//   reader.reset(srcPos)                       start afresh at that frame of the track, with nothing to wait for
//   reader.read(outL, outR, n, srcPos, rate)   n frames from index 0: frame k of them is the track at srcPos + k * rate
//   reader.at (optional)                       the frame of the track its output stands at now, when that is not
//                                              where it was told (the drift is read from it)
// Two readers: SbwVari, key lock off, plays the track faster or slower as a turntable does (the key follows the tempo)
// through a windowed sinc interpolator; key lock on is the reader sbwKeyLockReader makes,
// SbPvReader (web/pages/setdeck-pv.js, a phase vocoder that keeps the key and reads every frame where the clock says).
//
// A new plan, a seek, a change of key lock, a resume and every turn of a loop never cut the sound: a second timeline
// starts SBW.fade s early with readers of its own and the two cross with equal power, the new one at full level
// exactly on its first frame. B's gate opens the same way, ending on the frame it was asked for. Pause fades out in
// the same time; Play or a new plan during that fade start once it has ended (a fade turned round would bend). The levels of the decks (volume times crossfader) glide to a new value instead of jumping; then the
// fixed headroom (two mastered tracks sum to twice a deck on the crossfader's middle) and a lookahead peak limiter
// (SbwLimiter) that never lets a sample past SBW.ceiling and does nothing below it. process() allocates nothing:
// every buffer is made up front.
//
// A deck's nudge shifts it against the clock: it is heard at where its plan says for the clock less the nudge (a nudge
// of +10 ms is what the plan said 10 ms ago, so it sounds 10 ms later). A change is never a jump: while sounding the
// shift moves toward its new value at no more than SBW.bend of the speed (a pitch bend, 4 % at most), starting and
// ending without a kink (SBW.ramp s), through the deck's own reader, so key lock stays what it is, and no second
// timeline or crossfade is made. The shift is a state of the engine, one per deck, which every timeline of the deck
// follows; each deck of a plan remembers the shift its start already holds (`off0`).
//
// In: {type: 'track', path, ch: [Float32Array, Float32Array], keep} (at most 3 are kept, the one used longest ago goes
//   first, never one of `keep`: the pair's; answered by {type: 'held', paths}), {type: 'ask', ask, paths} (which tracks
//   are there now, those of `paths` counting as used; answered by {type: 'held', paths, ask}),
//   {type: 'plan', id, decks: [{path, src0, beats | null, tbpf | rate, nudge} | null, …], gate: {deck: 1, from} | null,
//   loop: {from, len} | null, play}, {type: 'pause'}, {type: 'play'}, {type: 'drop'},
//   {type: 'levels', gains: [a, b]} (each deck's volume times the crossfader), {type: 'lock', on} (key lock),
//   {type: 'nudge', k: 0 | 1, ms} (the deck's new total nudge).
//   Frames are those of the tracks (the context's sample rate); `tbpf` is beats of the track per output frame, `from`
//   a frame of deck A, `len` output frames. `nudge` (ms, 0 when absent): how much later the deck sounds than its
//   plan's clock says; `src0` is where the deck is heard at the plan's first frame, the nudge already in it, so a plan
//   never shifts a deck. A later `nudge` message moves the deck from there: while sounding the deck's place is bent
//   to the new nudge (below), when nothing sounds it simply stands where it is.
// Out: {type: 'pos', id, clock, time, src: [a, b] (ms), rate: [a, b], drift (ms) | null, playing} about 30 times a
//   second: where the decks are heard at `time` (rate 0 until a new plan is heard), and how far B's beats sound after
//   A's by the frames the readers read (null without both grids); {type: 'ended', id}.

/** tracks kept; s between
 *  positions told; s of every crossfade and fade; s of each of the levels' two glides (time constant); the headroom; the limiter's
 *  ceiling, lookahead s, hold s after a peak, release s (time constant); the sinc interpolator's taps, phases, cutoff
 *  (of Nyquist) and Kaiser beta; a nudge's bend: the most it changes a deck's speed (a fraction), s it takes to reach
 *  that and to come to rest, and the largest nudge, ms */
const SBW = {
  tracks: 3, post: 1 / 30, fade: .02, level: .005,
  headroom: .5, ceiling: Math.pow(10, -1 / 20), look: .005, hold: .1, release: .3,
  taps: 32, phases: 256, cutoff: .9, beta: 8,
  bend: .04, ramp: .01, nudge: 250,
};

/** the place of a source frame in beats from the first one; outside, the first and last beat length go on */
function sbwBeatPos(beats, f) {
  const n = beats.length;
  if (f <= beats[0]) return (f - beats[0]) / (beats[1] - beats[0]);
  if (f >= beats[n - 1]) return n - 1 + (f - beats[n - 1]) / (beats[n - 1] - beats[n - 2]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (beats[mid] <= f) lo = mid; else hi = mid; }
  return lo + (f - beats[lo]) / (beats[hi] - beats[lo]);
}
function sbwBeatAt(beats, pos) {
  const n = beats.length;
  if (pos <= 0) return beats[0] + pos * (beats[1] - beats[0]);
  if (pos >= n - 1) return beats[n - 1] + (pos - (n - 1)) * (beats[n - 1] - beats[n - 2]);
  const i = Math.floor(pos);
  return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
}
/** the source frame a deck plays at a frame of its clock, and the reverse; `shift`: how far (frames of the clock) the
 *  deck is nudged beyond what its plan already holds */
function sbwSrcAt(d, clock, shift = 0) {
  return d.beats ? sbwBeatAt(d.beats, d.pos0 + (clock - shift) * d.tbpf) : d.src0 + (clock - shift) * d.rate;
}
function sbwClockAt(d, frame) {
  return d.beats ? (sbwBeatPos(d.beats, frame) - d.pos0) / d.tbpf : (frame - d.src0) / d.rate;
}
/** the angle of an equal-power crossfade at `u` (0 to 1) of it: sin is the one coming in, cos the one going out;
 *  both start and end without a kink */
const sbwAngle = u => Math.PI / 4 * (1 - Math.cos(Math.PI * u));
/** the level of what comes in at frame `c` of a fade that ends at `at` and takes `len` frames, and of what goes */
function sbwIn(c, at, len) {
  return c >= at ? 1 : c < at - len ? 0 : Math.sin(sbwAngle((c - at + len) / len));
}
function sbwOut(c, at, len) {
  return c >= at ? 0 : c < at - len ? 1 : Math.cos(sbwAngle((c - at + len) / len));
}

/* ---------- key lock off: the track faster or slower, as a turntable ---------- */
/** the sinc kernel by phase: SBW.phases + 1 rows of SBW.taps, each summing to 1 */
function sbwKernel() {
  const T = SBW.taps, P = SBW.phases, H = T / 2, fc = SBW.cutoff, beta = SBW.beta;
  const i0 = x => { let s = 1, term = 1; for (let k = 1; k < 40; k++) { term *= (x / 2 / k) * (x / 2 / k); s += term; } return s; };
  const tab = new Float32Array((P + 1) * T);
  for (let p = 0; p <= P; p++) {
    let sum = 0;
    for (let t = 0; t < T; t++) {
      const x = t - (H - 1) - p / P, r = x / H;
      const w = Math.abs(r) < 1 ? i0(beta * Math.sqrt(1 - r * r)) / i0(beta) : 0;
      const v = fc * (x === 0 ? 1 : Math.sin(Math.PI * fc * x) / (Math.PI * fc * x)) * w;
      tab[p * T + t] = v;
      sum += v;
    }
    for (let t = 0; t < T; t++) tab[p * T + t] /= sum;
  }
  return tab;
}
let SBW_KERNEL = null;
class SbwVari {
  constructor() {
    this.tab = SBW_KERNEL || (SBW_KERNEL = sbwKernel());
    this.X = null; this.Y = null; this.len = 0;
  }
  setTrack(ch) { this.X = ch[0]; this.Y = ch[1] || ch[0]; this.len = this.X.length; }
  reset() {}
  read(outL, outR, n, srcPos, rate) {
    const tab = this.tab, T = SBW.taps, P = SBW.phases, back = T / 2 - 1, X = this.X, Y = this.Y, len = this.len;
    for (let j = 0; j < n; j++) {
      const pos = srcPos + j * rate, i = Math.floor(pos), ph = (pos - i) * P, p = Math.floor(ph), w = ph - p;
      const a = p * T, b = a + T, from = i - back;
      let l = 0, r = 0;
      if (from >= 0 && from + T <= len) {
        for (let t = 0; t < T; t++) {
          const k = tab[a + t] + (tab[b + t] - tab[a + t]) * w;
          l += k * X[from + t]; r += k * Y[from + t];
        }
      } else if (from + T > 0 && from < len) {
        for (let t = 0; t < T; t++) {
          const s = from + t;
          if (s < 0 || s >= len) continue;
          const k = tab[a + t] + (tab[b + t] - tab[a + t]) * w;
          l += k * X[s]; r += k * Y[s];
        }
      }
      outL[j] = l; outR[j] = r;
    }
  }
}

/** the reader of key lock on: the phase vocoder of setdeck-pv.js (loaded first, it sets globalThis.SbPvReader) */
function sbwKeyLockReader(sr) { return new SbPvReader(sr); }

/* ---------- the master: a lookahead peak limiter ---------- */
// The signal is delayed by the lookahead; the gain every sample needs (ceiling / peak, at most 1) is held at its
// lowest over the lookahead and the hold after it, then averaged over the lookahead, so it is down before a peak
// arrives, never above what any sample in reach needs, and moves in ramps; it comes back up slowly (release).
class SbwLimiter {
  constructor(sr) {
    this.ceil = SBW.ceiling;
    this.W = Math.max(1, Math.round(SBW.look * sr));
    this.N = this.W + Math.round(SBW.hold * sr) + 1;
    this.rel = 1 - Math.exp(-1 / (SBW.release * sr));
    this.dl = [new Float32Array(this.W), new Float32Array(this.W)];
    this.qv = new Float64Array(this.N + 1); this.qi = new Float64Array(this.N + 1);
    this.box = new Float64Array(this.W);
    this.reset();
  }
  reset() {
    this.dl[0].fill(0); this.dl[1].fill(0); this.di = 0;
    this.qh = 0; this.qn = 0;
    this.box.fill(1); this.bi = 0; this.sum = this.W;
    this.g = 1; this.n = 0; this.least = 1;
  }
  /** in place */
  process(L, R, len) {
    const W = this.W, N = this.N, cap = N + 1, qv = this.qv, qi = this.qi, box = this.box, dl0 = this.dl[0], dl1 = this.dl[1];
    for (let i = 0; i < len; i++) {
      const x0 = L[i], x1 = R[i], peak = Math.max(Math.abs(x0), Math.abs(x1)), need = peak > this.ceil ? this.ceil / peak : 1;
      // the lowest need of the last N samples: a queue that rises from its head
      while (this.qn > 0) { const last = (this.qh + this.qn - 1) % cap; if (qv[last] < need) break; this.qn--; }
      const tail = (this.qh + this.qn) % cap;
      qv[tail] = need; qi[tail] = this.n; this.qn++;
      if (qi[this.qh] <= this.n - N) { this.qh = (this.qh + 1) % cap; this.qn--; }
      const held = qv[this.qh];
      this.sum += held - box[this.bi]; box[this.bi] = held;
      if (++this.bi === W) {   // the running sum is made again, so no rounding piles up
        this.bi = 0;
        let s = 0;
        for (let k = 0; k < W; k++) s += box[k];
        this.sum = s;
      }
      const a = Math.min(1, this.sum / W);
      this.g = a < this.g ? a : this.g + (a - this.g) * this.rel;
      if (this.g < this.least) this.least = this.g;
      const y0 = dl0[this.di], y1 = dl1[this.di];
      dl0[this.di] = x0; dl1[this.di] = x1;
      if (++this.di === W) this.di = 0;
      const o0 = y0 * this.g, o1 = y1 * this.g;
      L[i] = o0 > 1 ? 1 : o0 < -1 ? -1 : o0;
      R[i] = o1 > 1 ? 1 : o1 < -1 ? -1 : o1;
      this.n++;
    }
  }
}

/* ---------- the engine ---------- */
/** one plan as it plays: its own clock and a reader per deck */
class SbwLine {
  constructor() { this.readers = [null, null]; this.at = new Float64Array(2); this.clear(); }
  clear() {
    this.id = 0; this.decks = null; this.loop = null; this.gate = null; this.lock = true;
    this.clock = 0; this.fadeAt = 0; this.readers[0] = this.readers[1] = null; this.cold = false; this.used = false;
  }
}

class SbDecks {
  constructor(sr, post) {
    this.sr = sr;
    this.post = post;
    this.tracks = new Map();   // path -> {ch: [L, R], len}, the last used last
    this.F = Math.round(SBW.fade * sr);
    this.step = 1 / this.F;
    // two readers of each kind per deck: what is heard and what comes next
    this.pool = [0, 1].map(() => ({ off: [new SbwVari(sr), new SbwVari(sr)], on: [sbwKeyLockReader(sr), sbwKeyLockReader(sr)] }));
    this.busy = new Map();   // reader -> in a timeline
    this.lines = [new SbwLine(), new SbwLine(), new SbwLine()];
    this.mix = [0, 1].map(() => [new Float32Array(128), new Float32Array(128)]);   // each deck before its level
    this.tmp = [new Float32Array(128), new Float32Array(128)];
    this.fades = new Float32Array(128);
    this.limiter = new SbwLimiter(sr);
    this.gains = [1, 1]; this.levels = [1, 1]; this.toward = [1, 1];
    this.glide = 1 - Math.exp(-1 / (SBW.level * sr));
    this.lock = true;
    // each deck's nudge: `off` frames now, moving at speed `v` (frames per frame) toward `want`
    this.nz = [0, 1].map(() => ({ off: 0, want: 0, v: 0 }));
    this.accel = SBW.bend / (SBW.ramp * sr);
    this.sh = [new Float64Array(2), new Float64Array(2)];   // the shift of each deck at the start and the end of a run of frames
    this.pos = { type: 'pos', id: 0, clock: 0, time: 0, playing: false, drift: null, src: [null, null], rate: [null, null] };
    this.cur = this.next = null;
    this.reset();
  }
  reset() {
    for (const line of this.lines) this.free(line);
    this.cur = null; this.next = null; this.queued = null; this.after = null;
    this.playing = false; this.fade = 0; this.id = 0; this.since = Infinity;
    for (const z of this.nz) { z.off = z.want = z.v = 0; }
    this.limiter.reset();
  }
  /** the decks of the newest plan */
  get decks() { const t = this.next || this.cur; return t ? t.decks : [null, null]; }

  /* ---------- the messages ---------- */
  message(m) {
    if (m.type === 'track') this.take(m.path, m.ch, m.keep);
    else if (m.type === 'ask') this.ask(m.paths, m.ask);
    else if (m.type === 'plan') this.plan(m);
    else if (m.type === 'pause') { this.playing = false; this.after = null; }
    else if (m.type === 'play') this.play();
    else if (m.type === 'drop') { this.tracks.clear(); this.reset(); }
    else if (m.type === 'levels') for (let k = 0; k < 2; k++) this.gains[k] = Math.max(0, Number(m.gains[k]) || 0);
    else if (m.type === 'lock') this.relock(!!m.on);
    else if (m.type === 'nudge') this.nudge(m.k === 1 ? 1 : 0, m.ms);
  }
  /** a deck's nudge, ms, as a number of frames of the clock (held to its limit) */
  frames(ms) { return Math.max(-SBW.nudge, Math.min(SBW.nudge, Number(ms) || 0)) * this.sr / 1000; }
  /** deck `k`'s new total nudge: while something sounds the deck is bent to it; else it is there at once and the
   *  decks of the timelines are kept where they are (the page moves the play head by the change) */
  nudge(k, ms) {
    const z = this.nz[k], to = this.frames(ms);
    z.want = to;
    if (this.playing || this.fade > 0) return;
    const delta = to - z.off;
    z.off = to; z.v = 0;
    const seen = new Set();
    for (const line of this.lines) for (const d of line.used && line.decks ? [line.decks[k]] : []) if (d && !seen.has(d)) { seen.add(d); d.off0 += delta; }
  }
  take(path, ch, keep = []) {
    this.tracks.delete(path);
    this.tracks.set(path, { ch: [ch[0], ch[1] || ch[0]], len: ch[0].length });
    for (const old of [...this.tracks.keys()]) {
      if (this.tracks.size <= SBW.tracks) break;
      if (old !== path && !keep.includes(old)) this.tracks.delete(old);
    }
    this.post({ type: 'held', paths: [...this.tracks.keys()] });
  }
  /** the track as the one used last */
  touch(path) {
    const track = this.tracks.get(path) || null;
    if (track) { this.tracks.delete(path); this.tracks.set(path, track); }
    return track;
  }
  ask(paths, ask) {
    for (const path of paths) this.touch(path);
    this.post({ type: 'held', paths: [...this.tracks.keys()], ask });
  }
  /** a plan as the engine keeps it, {id, decks, loop, gate}, in frames of its clock */
  spec(m) {
    const decks = [0, 1].map(i => {
      const p = m.decks[i];
      if (!p) return null;
      const d = { track: this.touch(p.path), src0: p.src0, beats: p.beats || null, tbpf: p.tbpf, rate: p.rate == null ? 1 : p.rate, pos0: 0, off0: this.frames(p.nudge) };
      if (d.beats) d.pos0 = sbwBeatPos(d.beats, d.src0);
      return d;
    });
    // the plan says what the deck's nudge is: with nothing sounding it is that at once, else the deck bends to it
    decks.forEach((d, k) => { if (d) this.nudge(k, d.off0 * 1000 / this.sr); });
    const a = decks[0];
    let loop = null;
    if (m.loop && a && m.loop.len > 0) {
      const from = sbwClockAt(a, m.loop.from);
      loop = { from, len: m.loop.len, end: from + m.loop.len };
    }
    return { id: m.id, decks, loop, gate: m.gate && a ? { at: sbwClockAt(a, m.gate.from) } : null };
  }
  /** both decks from a new place: faded in when nothing sounds, else across a crossfade */
  plan(m) {
    const spec = this.spec(m);
    this.id = spec.id;
    this.since = Infinity;
    if (!m.play) {
      this.stop();
      this.cur = this.line(spec, 0, 0, false);
    } else if (this.fading()) this.after = spec;   // once the pause has faded out
    else if (!this.sounding()) {
      this.stop();
      this.next = this.line(spec, -this.F, 0, true);
      this.playing = true; this.fade = 1;
    } else if (this.next && this.crossing()) {
      this.queued = spec;   // after the crossfade under way
      this.playing = true;
    } else {
      this.free(this.next);
      this.next = this.line(spec, -this.F, 0, true);
      this.queued = null;
      this.playing = true;
    }
  }
  /** nothing is heard nor going to be: every timeline goes */
  stop() {
    this.free(this.cur); this.free(this.next);
    this.cur = this.next = this.queued = this.after = null;
    this.playing = false; this.fade = 0;
    this.limiter.reset();
  }
  play() {
    if (this.playing) return;
    if (this.fading()) { this.after = 'play'; return; }   // a fade turned round would bend: it ends first
    const base = this.cur;
    if (!base) return;
    this.cur = null;
    this.next = this.line(base, base.clock - this.F, base.clock, true);
    this.free(base);
    this.playing = true; this.fade = 1;
    this.since = Infinity;
  }
  /** key lock on or off: what plays goes on with the other reader, across a crossfade */
  relock(on) {
    this.lock = on;
    if (!this.sounding()) {
      const t = this.next;
      if (t && t.lock !== on) { this.next = this.line(t, t.clock, Math.max(t.fadeAt, t.clock + this.F), true); this.free(t); }
      return;
    }
    if (this.next && this.crossing()) { this.queued = 'lock'; return; }
    const t = this.next || this.cur;
    if (t.lock === on) return;
    const was = this.next;
    this.next = this.line(t, t.clock, Math.max(t.fadeAt, t.clock + this.F), true);
    if (was) this.free(was);
  }
  /** whether something plays now, and whether a pause is fading it out */
  sounding() { return this.playing && !!this.cur && !this.cur.cold; }
  fading() { return !this.playing && this.fade > 0; }
  /** whether the coming timeline is already being heard */
  crossing() { return this.next.clock >= this.next.fadeAt - this.F; }

  /** a timeline of `spec` from frame `clock` of its clock, fully heard at `fadeAt`; with readers when `warm` */
  line(spec, clock, fadeAt, warm) {
    let t = this.lines[0];
    for (let i = 1; t.used && i < this.lines.length; i++) t = this.lines[i];
    t.used = true;
    t.id = spec.id; t.decks = spec.decks; t.loop = spec.loop; t.gate = spec.gate;
    t.lock = this.lock; t.clock = clock; t.fadeAt = fadeAt; t.cold = !warm;
    for (let k = 0; k < 2; k++) {
      const d = t.decks[k];
      t.readers[k] = null;
      if (!d) continue;
      t.at[k] = sbwSrcAt(d, clock, this.nz[k].off - d.off0);
      if (!warm || !d.track) continue;
      const pool = this.pool[k], kind = t.lock ? pool.on : pool.off;
      const r = this.busy.get(kind[0]) ? kind[1] : kind[0];
      this.busy.set(r, true);
      r.setTrack(d.track.ch);
      r.reset(t.at[k]);
      t.readers[k] = r;
    }
    return t;
  }
  free(t) {
    if (!t || !t.used) return;
    for (let k = 0; k < 2; k++) if (t.readers[k]) this.busy.set(t.readers[k], false);
    t.clear();
  }

  /* ---------- the frames ---------- */
  /** fill out[channel] (the master, stereo); `time`: the context's time after these frames */
  process(out, time) {
    const L = out[0], R = out[1] || this.tmp[1], n = L.length, mix = this.mix;
    for (let k = 0; k < 2; k++) { mix[k][0].fill(0, 0, n); mix[k][1].fill(0, 0, n); }
    let i = 0;
    while (i < n) {
      this.events();
      if (!(this.playing || this.fade > 0) || !(this.cur || this.next)) { this.fades.fill(0, i, n); break; }
      const m = Math.min(n - i, this.until());
      this.chunk(i, m);
      i += m;
    }
    this.events();
    // the levels glide; the pause fade; the headroom; the limiter
    const g = this.glide, head = SBW.headroom, fades = this.fades, lv = this.levels, tw = this.toward, gains = this.gains;
    const a0 = mix[0][0], a1 = mix[0][1], b0 = mix[1][0], b1 = mix[1][1];
    for (let j = 0; j < n; j++) {
      // two glides in a row: the level leaves and reaches a new value without a kink
      tw[0] += (gains[0] - tw[0]) * g; lv[0] += (tw[0] - lv[0]) * g;
      tw[1] += (gains[1] - tw[1]) * g; lv[1] += (tw[1] - lv[1]) * g;
      const f = fades[j];
      a0[j] *= f; a1[j] *= f; b0[j] *= f; b1[j] *= f;
      L[j] = head * (a0[j] * lv[0] + b0[j] * lv[1]);
      R[j] = head * (a1[j] * lv[0] + b1[j] * lv[1]);
    }
    this.limiter.process(L, R, n);
    if (this.playing && this.over()) {
      this.playing = false; this.fade = 0;
      this.tell(time);
      this.cur.cold = true;
      this.post({ type: 'ended', id: this.cur.id });
      return;
    }
    this.since += n;
    if ((this.playing && this.since >= SBW.post * this.sr) || this.since === Infinity) this.tell(time);
  }
  /** frames until the next thing that changes how the timelines play */
  until() {
    let m = Infinity;
    const next = this.next, cur = this.cur;
    if (next && next.clock < next.fadeAt) m = Math.ceil(next.fadeAt - next.clock);
    if (cur && cur.loop && !next && this.playing) {
      const at = cur.loop.end - this.F - cur.clock;
      if (at > 0) m = Math.min(m, Math.ceil(at));
    }
    if (!this.playing) m = Math.min(m, Math.ceil(this.fade / this.step - 1e-9));
    return Math.max(1, m);
  }
  /** what happens at a frame: a crossfade ends, a loop's next turn starts, a pause has faded out */
  events() {
    const next = this.next;
    if (next && next.clock >= next.fadeAt && !next.cold) {
      this.free(this.cur);
      this.cur = next; this.next = null;
      const q = this.queued;
      this.queued = null;
      if (q === 'lock') this.relock(this.lock);
      else if (q) this.next = this.line(q, -this.F, 0, true);
    }
    const cur = this.cur;
    if (cur && cur.loop && !this.next && this.playing && cur.clock >= cur.loop.end - this.F) {
      // the loop's next turn: the same plan a loop earlier, heard in full from the loop's start
      const clock = cur.clock - cur.loop.len;
      this.next = this.line(cur, clock, Math.max(cur.loop.from, clock + this.F), true);
    }
    if (!this.playing && this.fade <= 0 && (this.next || (this.cur && !this.cur.cold))) {
      // paused: what is heard now stays where it is, and the next Play starts it again from there
      const q = this.queued;
      if (q && q !== 'lock') {
        this.free(this.cur); this.free(this.next);
        this.next = null;
        this.cur = this.line(q, 0, 0, false);
      } else if (this.next) {
        const t = this.next;
        if (t.clock < t.fadeAt) t.clock = t.fadeAt;
        this.free(this.cur);
        this.cur = t; this.next = null;
      }
      this.queued = null;
      this.cur.cold = true;
      this.since = Infinity;   // where it stopped is told at once
      const after = this.after;
      this.after = null;
      if (after === 'play') this.play();
      else if (after) {
        this.stop();
        this.next = this.line(after, -this.F, 0, true);
        this.playing = true; this.fade = 1;
      }
    }
  }
  /** `m` frames from `off` of both timelines */
  chunk(off, m) {
    this.bend(m);
    this.render(this.cur, off, m, false);
    this.render(this.next, off, m, true);
    const fades = this.fades;
    for (let j = 0; j < m; j++) {
      this.fade = this.playing ? Math.min(1, this.fade + this.step) : Math.max(0, this.fade - this.step);
      fades[off + j] = .5 - .5 * Math.cos(Math.PI * this.fade);
    }
  }
  /** the decks' shifts over the next `m` frames: where each is now (sh[k][0]) and where it is after them (sh[k][1]). A
   *  deck that is not at its nudge speeds up at SBW.ramp s to SBW.bend of the speed and slows so as to come to rest on it */
  bend(m) {
    const acc = this.accel, top = SBW.bend;
    for (let k = 0; k < 2; k++) {
      const z = this.nz[k], sh = this.sh[k];
      sh[0] = z.off;
      for (let i = 0; i < m && (z.off !== z.want || z.v !== 0); i++) {
        const r = z.want - z.off, goal = r > 0 ? Math.min(top, Math.sqrt(2 * acc * r)) : r < 0 ? -Math.min(top, Math.sqrt(-2 * acc * r)) : 0;
        z.v += Math.max(-acc, Math.min(acc, goal - z.v));
        z.off += z.v;
        if ((r > 0 && z.off >= z.want) || (r < 0 && z.off <= z.want) || (r === 0 && Math.abs(z.v) < 1e-12)) { z.off = z.want; z.v = 0; }
      }
      sh[1] = z.off;
    }
  }
  render(t, off, m, coming) {
    if (!t) return;
    if (!t.cold) {
      const next = this.next, F = this.F, tl = this.tmp[0], tr = this.tmp[1];
      for (let k = 0; k < 2; k++) {
        const r = t.readers[k], d = t.decks[k];
        if (!r) continue;
        // the run of frames as a straight line through the deck's places, ending where the next run starts
        const from = sbwSrcAt(d, t.clock, this.sh[k][0] - d.off0), rate = (sbwSrcAt(d, t.clock + m, this.sh[k][1] - d.off0) - from) / m;
        r.read(tl, tr, m, from, rate);
        t.at[k] = from + (m - 1) * rate;
        const ml = this.mix[k][0], mr = this.mix[k][1], gate = k === 1 ? t.gate : null;
        for (let j = 0; j < m; j++) {
          const c = t.clock + j;
          let g = coming ? sbwIn(c, t.fadeAt, F) : next && !next.cold ? sbwOut(next.clock + j, next.fadeAt, F) : 1;
          if (gate) g *= sbwIn(c, gate.at, F);
          ml[off + j] += tl[j] * g; mr[off + j] += tr[j] * g;
        }
      }
    }
    t.clock += m;
  }
  /** both decks are past the end of their tracks */
  over() {
    const t = this.cur;
    if (!t || this.next || t.loop) return false;
    for (let k = 0; k < 2; k++) {
      const d = t.decks[k];
      if (d && d.track && sbwSrcAt(d, t.clock, this.nz[k].off - d.off0) < d.track.len + 4096) return false;
    }
    return true;
  }
  /** the frame of the track a deck of a timeline is heard at: where its reader says it reads, else where it was told */
  readAt(t, k) {
    const r = t.readers[k];
    return r && r.at !== undefined ? r.at : t.at[k];
  }
  /** how far B's beats sound after A's, ms, by the frames the readers of what is heard read now; null without both
   *  grids */
  drift() {
    const t = this.cur;
    if (!t || t.cold) return null;
    const a = t.decks[0], b = t.decks[1];
    if (!a || !b || !a.beats || !b.beats || !t.readers[0] || !t.readers[1]) return null;
    // the frames since the last beat on each deck, against the shorter beat of the two
    const la = 1 / a.tbpf, lb = 1 / b.tbpf, len = Math.min(la, lb);
    const pa = sbwBeatPos(a.beats, this.readAt(t, 0)), pb = sbwBeatPos(b.beats, this.readAt(t, 1));
    let d = ((pa - Math.floor(pa)) * la - (pb - Math.floor(pb)) * lb) % len;
    if (d >= len / 2) d -= len;
    if (d < -len / 2) d += len;
    return d / this.sr * 1000;
  }
  /** where the decks are heard: those of the newest plan (at its start until it is heard) */
  tell(time) {
    const t = this.next && (!this.cur || this.next.id !== this.cur.id) ? this.next : this.cur || this.next;
    if (!t) return;
    this.since = 0;
    const m = this.pos, heard = t.clock - (t.cold ? 0 : this.limiter.W), before = t === this.next && heard < t.fadeAt;
    const clock = before ? t.fadeAt : heard, moving = this.playing && !before && !t.cold;
    m.id = t.id; m.clock = clock; m.time = time; m.playing = this.playing; m.drift = this.drift();
    for (let k = 0; k < 2; k++) {
      const d = t.decks[k];
      const z = this.nz[k], shift = d ? z.off - d.off0 : 0;
      m.src[k] = d ? sbwSrcAt(d, clock, shift) / this.sr * 1000 : null;
      m.rate[k] = d ? (moving ? sbwSrcAt(d, clock + 1, shift + z.v) - sbwSrcAt(d, clock, shift) : 0) : null;
    }
    this.post(m);
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('sb-decks', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.decks = new SbDecks(sampleRate, m => this.port.postMessage(m));
      this.port.onmessage = e => this.decks.message(e.data);
    }
    process(_inputs, outputs) {
      this.decks.process(outputs[0], currentTime + outputs[0][0].length / sampleRate);
      return true;
    }
  });
}
