// Set builder: the sound of the two decks, one AudioWorklet with one clock for both. pages/setdeck.js loads it with
// audioWorklet.addModule (it is no page script, web/index.html does not list it). Each deck is rendered from its
// decoded track: where it is comes from the one frame counter alone (by its beats at the tempo it plays at, or by
// its rate), so start, seek, pause, resume and loop reach both decks at the same frame. The pitch stays as the track
// has it: overlapping grains (Hann windows, half a grain apart) read the track at its own speed from where the clock
// says they are, and when the speed differs a short search (WSOLA) moves each one so that it joins the one before.
// The logic is the class SbDecks, which a test runs in node; the processor at the end only hands it the frames.
//
// In: {type: 'track', path, ch: [Float32Array, Float32Array], keep} (at most 3 are kept, the one used longest ago goes
//   first, never one of `keep`: the pair's; answered by {type: 'held', paths}), {type: 'ask', ask, paths} (which tracks
//   are there now, those of `paths` counting as used; answered by {type: 'held', paths, ask}),
//   {type: 'plan', id, decks: [{path, src0, beats | null, tbpf | rate} | null, …], gate: {deck: 1, from} | null,
//   loop: {from, len} | null, play}, {type: 'pause'}, {type: 'play'}, {type: 'drop'}. Frames are those of the tracks
//   (the context's sample rate); `tbpf` is beats of the track per output frame, `from` a frame of deck A, `len`
//   output frames.
// Out: {type: 'pos', id, clock, time, src: [a, b] (ms), rate: [a, b], drift (ms), playing} about 30 times a second,
//   {type: 'ended', id}.

/** tracks kept, frames of a grain up to 48 kHz (twice that above), seconds searched each way, positions posted each
 *  this many seconds, seconds of a fade (pause, resume, B's entry), frames of the fade in at a loop's start */
const SBW = { tracks: 3, grain: 2048, search: .0025, post: 1 / 30, fade: .005, join: 64 };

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

class SbDecks {
  constructor(sr, post) {
    this.sr = sr;
    this.post = post;
    this.tracks = new Map();   // path -> {ch: [L, R], len}, the last used last
    this.size = sr <= 48000 ? SBW.grain : SBW.grain * 2;
    this.hop = this.size / 2;
    this.win = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) this.win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / this.size);
    this.search = Math.round(SBW.search * sr);
    this.step = 1 / (SBW.fade * sr);
    this.ref = new Float64Array(this.hop / 4);
    this.reset();
  }
  reset() {
    this.decks = [null, null];
    this.gate = null; this.gateGain = 1; this.loop = null;
    this.clock = 0; this.playing = false; this.fade = 0; this.id = 0; this.since = Infinity;
  }

  /* ---------- the messages ---------- */
  message(m) {
    if (m.type === 'track') this.take(m.path, m.ch, m.keep);
    else if (m.type === 'ask') this.ask(m.paths, m.ask);
    else if (m.type === 'plan') this.plan(m);
    else if (m.type === 'pause') this.playing = false;
    else if (m.type === 'play') { if (this.decks[0] || this.decks[1]) this.playing = true; }
    else if (m.type === 'drop') { this.tracks.clear(); this.reset(); }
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
  /** both decks from a new place, at the next frame: what sounded fades out under the new grains */
  plan(m) {
    const audible = this.fade > 0;
    this.decks = [0, 1].map(i => {
      const p = m.decks[i], old = this.decks[i];
      if (!p) return null;
      const track = this.touch(p.path);
      const d = { track, src0: p.src0, beats: p.beats || null, tbpf: p.tbpf, rate: p.rate == null ? 1 : p.rate,
        ring: [new Float64Array(this.size), new Float64Array(this.size)], r: 0, phase: 0, join: 'plan',
        start: null, before: null, tail: null };
      if (d.beats) d.pos0 = sbwBeatPos(d.beats, d.src0);
      const heard = audible && !(i === 1 && this.gateGain === 0);
      if (heard && old && old.track && old.start != null) d.tail = { track: old.track, at: this.readAt(old) };
      return d;
    });
    this.clock = 0;
    this.id = m.id;
    const a = this.decks[0];
    this.loop = null;
    if (m.loop && a && m.loop.len > 0) {
      const from = this.clockAt(a, m.loop.from);
      this.loop = { from, len: m.loop.len, end: from + m.loop.len };
    }
    this.gate = m.gate && a ? { at: this.clockAt(a, m.gate.from) } : null;
    if (!audible) this.gateGain = this.open();   // while it sounds, B goes to its new level in a ramp
    this.playing = !!m.play;
    this.fade = this.playing ? 1 : 0;
    this.since = Infinity;
  }

  /** 1 where B is heard, 0 while the gate holds it back */
  open() { return this.gate && this.clock < this.gate.at ? 0 : 1; }

  /* ---------- where a deck is ---------- */
  srcAt(d, clock) {
    return d.beats ? sbwBeatAt(d.beats, d.pos0 + clock * d.tbpf) : d.src0 + clock * d.rate;
  }
  clockAt(d, frame) {
    return d.beats ? (sbwBeatPos(d.beats, frame) - d.pos0) / d.tbpf : (frame - d.src0) / d.rate;
  }
  /** the source frame the deck reads next, by the grain that weighs most now (`phase` frames into the newest) */
  readAt(d) {
    const phase = d.phase === 0 && d.join === null ? this.hop : d.phase;
    return d.before != null && phase < this.hop / 2 ? d.before + this.hop + phase : d.start + phase;
  }

  /* ---------- the grains ---------- */
  sample(track, c, i) { return i >= 0 && i < track.len ? track.ch[c][i] : 0; }
  /** add the track from `start` into the deck's ring, weighed by `weight(j)` over `n` frames from now */
  add(d, track, start, n, weight) {
    const size = this.size;
    for (let c = 0; c < 2; c++) {
      const ring = d.ring[c], src = track.ch[c];
      for (let j = 0; j < n; j++) {
        const i = start + j;
        if (i < 0 || i >= track.len) continue;
        ring[(d.r + j) % size] += src[i] * weight(j);
      }
    }
  }
  /** the offset from `target` (up to `search` frames) whose grain goes on best from the one that started at `prev` */
  best(track, prev, target) {
    const L = track.ch[0], R = track.ch[1], len = track.len, n = this.ref.length, at = prev + this.hop, ref = this.ref;
    for (let k = 0; k < n; k++) { const i = at + k * 4; ref[k] = i >= 0 && i < len ? L[i] + R[i] : 0; }
    let best = 0, score = -Infinity;
    for (let s = 0; s <= 2 * this.search; s++) {
      const off = s % 2 ? (s + 1) / 2 : -s / 2;   // 0, 1, -1, 2, -2 … : of equal ones the nearest
      let dot = 0, sq = 0;
      for (let k = 0; k < n; k++) {
        const i = target + off + k * 4;
        if (i < 0 || i >= len) continue;
        const v = L[i] + R[i];
        dot += v * ref[k]; sq += v * v;
      }
      const got = sq > 0 ? dot / Math.sqrt(sq) : 0;
      if (got > score + 1e-9) { score = got; best = off; }
    }
    return best;
  }
  /** a grain starts at this frame of the clock */
  grain(d) {
    const w = this.win, hop = this.hop, join = d.join, size = this.size, R = SBW.join;
    const want = this.srcAt(d, this.clock);
    let start = Math.round(want);
    if (join === null && d.track && d.start != null) {
      const rate = (this.srcAt(d, this.clock + hop) - want) / hop;
      if (Math.abs(rate - 1) > 1e-4) start += this.best(d.track, d.start, start);
    }
    // a new plan fades in as any grain does; at a loop's start the first beat is heard at once
    const rise = join === 'wrap' ? j => j < R ? j / R : j < hop ? 1 : w[j] : j => w[j];
    if (d.tail) {
      this.add(d, d.tail.track, Math.round(d.tail.at), join === 'wrap' ? R : hop, j => 1 - rise(j));
      d.tail = null;
    }
    if (d.track) this.add(d, d.track, start, size, rise);
    d.before = join === null ? d.start : null;
    d.start = start;
    d.join = null;
  }
  /** the loop goes round: the deck goes on from the start of it, and what sounded fades out */
  wrap(d) {
    const at = d.track && d.start != null ? this.readAt(d) : null;
    for (const ring of d.ring) ring.fill(0);
    d.phase = 0;
    d.join = 'wrap';
    d.tail = at == null ? null : { track: d.track, at };
  }

  /* ---------- the frames ---------- */
  /** fill outs[deck][channel]; `time`: the context's time after these frames */
  process(outs, time) {
    const n = outs[0][0].length;
    for (let i = 0; i < n; i++) {
      const on = this.playing || this.fade > 0;
      if (on && this.loop && this.clock >= this.loop.end) {
        while (this.clock >= this.loop.end) this.clock -= this.loop.len;
        for (const d of this.decks) if (d) this.wrap(d);
      }
      if (on) {
        this.fade = this.playing ? Math.min(1, this.fade + this.step) : Math.max(0, this.fade - this.step);
        if (!this.playing && this.fade === 0) this.since = Infinity;   // where it stopped is told at once
        this.gateGain = this.open() ? Math.min(1, this.gateGain + this.step) : Math.max(0, this.gateGain - this.step);
      }
      for (let k = 0; k < 2; k++) {
        const d = this.decks[k], out = outs[k];
        let l = 0, r = 0;
        if (on && d) {
          if (d.phase === 0 || d.join !== null) this.grain(d);
          const gain = this.fade * (k === 1 ? this.gateGain : 1);
          l = d.ring[0][d.r] * gain; r = d.ring[1][d.r] * gain;
          d.ring[0][d.r] = 0; d.ring[1][d.r] = 0;
          d.r = (d.r + 1) % this.size;
          d.phase = (d.phase + 1) % this.hop;
        }
        out[0][i] = l;
        if (out[1]) out[1][i] = r;
      }
      if (on) this.clock++;
    }
    if (this.playing && this.over()) {
      this.playing = false; this.fade = 0;
      this.tell(time);
      this.post({ type: 'ended', id: this.id });
      return;
    }
    this.since += n;
    if ((this.playing && this.since >= SBW.post * this.sr) || this.since === Infinity) this.tell(time);
  }
  /** both decks are past the end of their tracks */
  over() {
    return !this.loop && this.decks.every(d => !d || !d.track || this.srcAt(d, this.clock) >= d.track.len + this.size);
  }
  /** how far B's beats are from A's, in ms, by the frames the grains read, against the plan's first frame */
  drift() {
    const off = d => {
      if (!d || !d.track || d.start == null) return null;
      const at = this.readAt(d);
      return at >= 0 && at < d.track.len ? this.clockAt(d, at) - this.clock : null;
    };
    const a = off(this.decks[0]), b = off(this.decks[1]);
    return a == null || b == null ? 0 : (b - a) / this.sr * 1000;
  }
  tell(time) {
    if (!this.decks[0] && !this.decks[1]) return;
    this.since = 0;
    this.post({
      type: 'pos', id: this.id, clock: this.clock, time, playing: this.playing, drift: this.drift(),
      src: this.decks.map(d => d ? this.srcAt(d, this.clock) / this.sr * 1000 : null),
      rate: this.decks.map(d => d ? this.srcAt(d, this.clock + 1) - this.srcAt(d, this.clock) : null),
    });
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
      this.decks.process(outputs, currentTime + outputs[0][0].length / sampleRate);
      return true;
    }
  });
}
