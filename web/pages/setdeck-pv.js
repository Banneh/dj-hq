// Set builder: key-locked time stretch for one deck, read from the clock (SbPvReader). A phase vocoder whose frames
// are taken exactly where the caller's clock says the deck is, so no search moves the sound off its place: output
// frame k of a read() carries the track at srcPos + k * rate, and the pitch stays the track's own.
//
// The track is all in memory, so the reader looks ahead and behind freely:
// * Two resolutions. Below a crossover (SBPV.split) frames of SBPV.low frames give the frequency detail bass and
//   pads need; above it frames of SBPV.high frames keep hats, snares and noise short. Each band keeps only its
//   bins (raised-cosine masks that sum to one), so at the start of a band and on transients the two add up to the
//   track itself.
// * Phase locking (identity, Laroche and Dolson): each spectral peak advances its phase by its measured frequency
//   over the output hop, and every bin around the peak turns with it, so tones stay pure and stereo stays as it is
//   (one rotation per bin for both channels, measured on their sum).
// * Transients anchored on the clock. A look-ahead detector (a low and a high band envelope over the track) finds
//   onsets before any frame reaches them. Every frame whose window holds an onset is read at the track's own speed
//   around it (anchored so the onset lands exactly where the clock maps it), and the bins the onset brings take
//   the track's phases unchanged: the frames covering a kick or a hat add up to the hit itself, with no smear and no
//   flam, at its exact time. Other bins go on turning, so a pad under a kick is not disturbed.
// * A start costs nothing at once: the first SBPV.direct frames are read straight from the track (cubic
//   interpolation at the rate) and cross into the vocoder, whose first frames are computed over those quanta.
//   The frame work is spread so each 128-frame quantum does at most about one frame of each band, and each reader
//   puts its frames on another phase of the quantum grid, so decks do not compute in the same quantum.
// * rate === 1 exactly is a copy of the track (bit for bit); going back to it from a stretch crosses over
//   SBPV.pass frames.
// read() allocates nothing. A srcPos more than SBPV.jump frames away from where the last read() left off starts
// afresh, as reset() does; a caller that wants a seek without a cut runs a second reader and crosses over.
//
// Loaded in the AudioWorklet scope before the worklet that uses it (audioWorklet.addModule of this file first; it
// sets globalThis.SbPvReader), and in node by require() for the tests (scripts/test-set-pv.js).

const SBPV = {
  low: 4096, high: 1024,     // frame sizes of the two bands up to 48 kHz (doubled above)
  over: 4,                   // frames overlap four times: hop = size / 4
  split: [1400, 2800],       // Hz: the low band alone below, the crossover between, the high band alone above
  direct: 1024,              // output frames after a start read straight from the track (doubled above 48 kHz)
  blend: 256,                // output frames of the crossover from that straight read into the vocoder
  pass: 512,                 // output frames of the crossover from the vocoder into the bit-exact copy at rate 1
  jump: 256,                 // a srcPos this many frames off where the reader expects it starts afresh
  rise: 4,                   // power over what sounded just before an onset that marks a bin as the onset's
  soft: 1.5,                 // from this ratio on, a bin leans towards the onset's phase by the share that is new
  before: .003,              // s: that look ends this long before the onset (the detector finds it in the rise)
  fresh: 100,                // power over the frame before that marks a new partial (its phase starts again)
  block: 32,                 // frames of the onset detector's blocks (doubled above 48 kHz)
  // onset detector bands: low-pass corner (Hz), rise over the envelope `look` s before, envelope release (s),
  // least gap between onsets (s), absolute floor
  lf: { cut: 300, theta: 2, look: .008, tau: .04, gap: .04, floor: 1e-3 },
  hf: { theta: 2.5, look: .003, tau: .03, gap: .015, floor: 1e-3 },
};

/** iterative radix-2 complex FFT of one size, tables made once and shared by every reader */
class SbPvFft {
  constructor(n) {
    this.n = n;
    let bits = 0;
    while ((1 << bits) < n) bits++;
    this.stages = bits;
    this.rev = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) { this.cos[k] = Math.cos(2 * Math.PI * k / n); this.sin[k] = Math.sin(2 * Math.PI * k / n); }
  }
  static of(n) {
    const all = SbPvFft.all || (SbPvFft.all = {});
    return all[n] || (all[n] = new SbPvFft(n));
  }
  /** in place; forward with e^-i, inverse with e^+i and without the 1/n. Stages `from` to `to` (exclusive) of
   *  `stages` (stage 0: the bit reversal and the 2-point butterflies), so a transform can be done in parts */
  run(re, im, inverse, from = 0, to = this.stages) {
    const n = this.n, rev = this.rev, C = this.cos, S = this.sin, sg = inverse ? -1 : 1;
    if (from === 0) {
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
      }
      for (let i = 0; i < n; i += 2) {
        const ar = re[i], ai = im[i], br = re[i + 1], bi = im[i + 1];
        re[i] = ar + br; im[i] = ai + bi; re[i + 1] = ar - br; im[i + 1] = ai - bi;
      }
    }
    for (let size = 4 << Math.max(0, from - 1), end = 2 << (to - 1); size <= end; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let k = 0; k < half; k++) {
        const wr = C[k * step], wi = sg * S[k * step];
        for (let i = k; i < n; i += size) {
          const l = i + half, xr = re[l] * wr + im[l] * wi, xi = im[l] * wr - re[l] * wi;
          re[l] = re[i] - xr; im[l] = im[i] - xi; re[i] += xr; im[i] += xi;
        }
      }
    }
  }
}

/** onsets found by the detector, as track frames in rising order (the last 32) */
class SbPvOnsets {
  constructor() { this.at = new Float64Array(32); this.n = 0; this.w = 0; }
  clear() { this.n = 0; this.w = 0; }
  push(a) { this.at[this.w] = a; this.w = (this.w + 1) & 31; if (this.n < 32) this.n++; }
  /** the onset nearest to `c` closer than `reach`, or NaN */
  near(c, reach) {
    let best = NaN, d = reach;
    for (let i = 0; i < this.n; i++) {
      const a = this.at[(this.w - 1 - i) & 31], e = Math.abs(a - c);
      if (e < d) { d = e; best = a; }
      if (a < c - reach) break;
    }
    return best;
  }
}

/** one resolution of the vocoder: its frames, its bins (`kind` 0 the low band, 1 the high band) and its output ring */
class SbPvBand {
  constructor(reader, N, kind, slot, onsets) {
    const sr = reader.sr, B = N / 2 + 1;
    this.r = reader;
    this.N = N; this.half = N / 2; this.H = N / SBPV.over; this.B = B;
    this.fft = SbPvFft.of(N);
    // a frame is 2 * parts jobs (analysis, synthesis, each transform in `parts` pieces)
    this.parts = kind ? 1 : 2;
    this.cut = Math.ceil(this.fft.stages / 2);
    this.onsets = onsets;
    this.offset = slot * this.H / (kind ? 2 : 4);   // this reader's frames on another phase of the quantum grid
    this.win = new Float64Array(N);
    for (let i = 0; i < N; i++) this.win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / N);
    let sum = 0;
    for (let i = 0; i < N; i++) sum += this.win[i] * this.win[i];
    this.scale = 1 / (N * sum / this.H);
    // the band's bins: a raised-cosine crossover between split[0] and split[1]; onsets reset only bins it has alone
    const [lo, hi] = SBPV.split;
    this.mask = new Float64Array(B);
    this.own = new Uint8Array(B);
    this.k0 = B; this.k1 = -1;
    for (let k = 0; k < B; k++) {
      const f = k * sr / N, m = f <= lo ? 1 : f >= hi ? 0 : .5 + .5 * Math.cos(Math.PI * (f - lo) / (hi - lo));
      this.mask[k] = kind ? 1 - m : m;
      this.own[k] = this.mask[k] === 1 ? 1 : 0;
      if (this.mask[k] > 0) { this.k0 = Math.min(this.k0, k); this.k1 = k; }
    }
    this.re = new Float64Array(N); this.im = new Float64Array(N);
    // the analysed frame: both channels, the sum's complex value and the power per bin
    this.xlr = new Float64Array(B); this.xli = new Float64Array(B); this.xrr = new Float64Array(B); this.xri = new Float64Array(B);
    this.mr = new Float64Array(B); this.mi = new Float64Array(B); this.p = new Float64Array(B);
    // the frame before: its sum and power, the rotation each bin got; the power before the current onset
    this.pmr = new Float64Array(B); this.pmi = new Float64Array(B); this.pp = new Float64Array(B);
    this.rotR = new Float64Array(B); this.rotI = new Float64Array(B); this.ref = new Float64Array(B);
    this.peaks = new Int32Array(B); this.pkR = new Float64Array(B); this.pkI = new Float64Array(B);
    // what sounded just before an onset: frames of a quarter and an eighth of the size, ending a little before it
    this.looks = [N / 4, N / 8].map(n => {
      const w = new Float64Array(n);
      for (let i = 0; i < n; i++) w[i] = .5 - .5 * Math.cos(2 * Math.PI * i / n);
      return { n, fft: SbPvFft.of(n), re: new Float64Array(n), im: new Float64Array(n), win: w, pre: new Float64Array(n / 2 + 1) };
    });
    this.gap = Math.round(SBPV.before * sr);
    let R = 1;
    while (R < N + 2 * SBPV.direct * (N > SBPV.low ? 2 : 1) + this.H + 1024) R <<= 1;
    this.R = R;
    this.ringL = new Float64Array(R); this.ringR = new Float64Array(R);
    this.start(0);
  }
  /** a new start at output frame 0: the first frame is the earliest whose window reaches past the straight read */
  start(direct) {
    this.ringL.fill(0); this.ringR.fill(0);
    this.j = Math.floor((direct - this.half - this.offset) / this.H) + 1;
    this.phase = 0;          // the next job of frame j: analysis parts, then synthesis parts
    this.hasPrev = false;
    this.ci = 0; this.prevCi = 0;
    this.anchor = NaN; this.prevAnchor = NaN;
  }
  at(j) { return j * this.H + this.offset; }
  /** output frame by which frame j must be in the ring */
  due(j) { return Math.max(this.at(j) - this.half, this.r.direct); }

  /** do the jobs this quantum needs (output frames t … t+n-1): one a quantum while one is due within a hop; when
   *  the jobs due by some frame are as many as the quanta left until then, that share of them, evenly */
  work(t, n) {
    let need = 0;
    const per = 2 * this.parts;
    for (let q = this.phase, i = 1; i <= 32; q++, i++) {
      const d = this.due(this.j + Math.floor(q / per));
      const calls = d < t ? 1 : Math.floor((d - t) / n) + 1;
      if (i >= calls) { const even = Math.ceil(i / calls); if (even > need) need = even; }   // the jobs before d, evenly
      if (calls > 16) break;
    }
    if (need === 0 && this.due(this.j) < t + n + this.H) need = 1;
    for (let k = 0; k < need; k++) {
      const P = this.parts, ph = this.phase, last = ph % P === P - 1;
      const from = ph % P === 0 ? 0 : this.cut, to = last ? this.fft.stages : this.cut;
      if (ph < P) this.analyse(t, ph === 0, from, to, last);
      else this.synth(t, ph === P, from, to, last);
      this.phase = ph + 1 === 2 * P ? 0 : ph + 1;
    }
  }

  /** read, window and transform frame j, at the place the clock gives it (or anchored on an onset): the first part
   *  reads, the last unpacks, each runs stages `from` to `to` of the transform */
  analyse(t, first, from, to, last) {
    if (first) this.read();
    this.fft.run(this.re, this.im, false, from, to);
    if (last) this.unpack();
  }
  read() {
    const r = this.r, T = this.at(this.j), half = this.half, N = this.N;
    let c = r.src + (T - r.t) * r.rate;
    r.detect(c + half + 2 * r.block);
    const a = this.onsets.near(c, half);
    if (a === a) {
      c = a + (c - a) / r.rate;   // read at the track's speed around the onset, which lands on the clock
      if (a !== this.anchor) this.before(a);
    }
    this.anchor = a;
    const ci = Math.round(c), L = r.ch[0], Rc = r.ch[1], len = r.len, re = this.re, im = this.im, w = this.win;
    const i0 = ci - half;
    if (i0 >= 0 && i0 + N <= len) {
      for (let i = 0; i < N; i++) { re[i] = L[i0 + i] * w[i]; im[i] = Rc[i0 + i] * w[i]; }
    } else {
      for (let i = 0; i < N; i++) {
        const s = i0 + i, on = s >= 0 && s < len;
        re[i] = on ? L[s] * w[i] : 0; im[i] = on ? Rc[s] * w[i] : 0;
      }
    }
    this.ci = ci;
  }
  unpack() {
    const N = this.N, re = this.re, im = this.im, k0 = this.k0, k1 = this.k1, mask = N - 1;
    for (let k = k0; k <= k1; k++) {
      const ar = re[k], ai = im[k], br = re[(N - k) & mask], bi = im[(N - k) & mask];
      const lr = .5 * (ar + br), li = .5 * (ai - bi), rr = .5 * (ai + bi), ri = .5 * (br - ar);
      this.xlr[k] = lr; this.xli[k] = li; this.xrr[k] = rr; this.xri[k] = ri;
      this.mr[k] = lr + rr; this.mi[k] = li + ri;
      this.p[k] = lr * lr + li * li + rr * rr + ri * ri;
    }
  }

  /** the power per bin just before onset `a`, on the scale of a full frame's peaks: the least of what a quarter- and
   *  an eighth-size frame ending a little before it hold (the short one tells a note that has just ended) */
  before(a) {
    const r = this.r, L = r.ch[0], Rc = r.ch[1], len = r.len, ref = this.ref, k0 = this.k0, k1 = this.k1;
    for (let k = k0; k <= k1; k++) ref[k] = Infinity;
    for (let v = 0; v < this.looks.length; v++) {
      const lk = this.looks[v], Ns = lk.n, re = lk.re, im = lk.im, w = lk.win, pre = lk.pre;
      const i0 = Math.round(a) - this.gap - Ns;
      for (let i = 0; i < Ns; i++) {
        const s = i0 + i, on = s >= 0 && s < len;
        re[i] = on ? L[s] * w[i] : 0; im[i] = on ? Rc[s] * w[i] : 0;
      }
      lk.fft.run(re, im, false);
      const m = Ns - 1, q = this.N / Ns, g = q * q;
      for (let k = 0; k <= Ns / 2; k++) {
        const ar = re[k], ai = im[k], br = re[(Ns - k) & m], bi = im[(Ns - k) & m];
        const lr = ar + br, li = ai - bi, rr = ai + bi, ri = br - ar;
        pre[k] = .25 * (lr * lr + li * li + rr * rr + ri * ri) * g;
      }
      for (let k = k0; k <= k1; k++) {
        const f = Math.floor(k / q), c = Math.min(Ns / 2, f + 1), x = pre[f] > pre[c] ? pre[f] : pre[c];
        if (x < ref[k]) ref[k] = x;
      }
    }
  }

  /** turn the bins of the analysed frame, transform back and add it into the ring (in parts as analyse) */
  synth(t, first, from, to, last) {
    if (first) this.turn();
    this.fft.run(this.re, this.im, true, from, to);
    if (last) this.add(t);
  }
  turn() {
    const N = this.N, half = this.half, H = this.H, k0 = this.k0, k1 = this.k1;
    const p = this.p, pp = this.pp, rotR = this.rotR, rotI = this.rotI, own = this.own;
    const Ha = this.ci - this.prevCi;
    if (!this.hasPrev || Ha <= 0 || Ha >= .9 * half) {
      for (let k = k0; k <= k1; k++) { rotR[k] = 1; rotI[k] = 0; }
    } else {
      const anchored = this.anchor === this.anchor;
      // peaks of the power (local maxima), each with its new rotation
      let top = 0;
      for (let k = k0; k <= k1; k++) if (p[k] > top) top = p[k];
      const floor = top * 1e-12, peaks = this.peaks;
      let np = 0;
      for (let k = k0; k <= k1; k++) {
        const v = p[k];
        if (v > floor && (k === k0 || v > p[k - 1]) && (k === k1 || v >= p[k + 1])) peaks[np++] = k;
      }
      const w0 = 2 * Math.PI / N, ref = this.ref, mr = this.mr, mi = this.mi, pmr = this.pmr, pmi = this.pmi;
      const rise = SBPV.rise, fresh = SBPV.fresh;
      for (let i = 0; i < np; i++) {
        const k = peaks[i];
        if (own[k] && ((anchored && p[k] > rise * ref[k]) || p[k] > fresh * pp[k])) { this.pkR[i] = 1; this.pkI[i] = 0; continue; }
        // the advance of the sum's phase over the analysis hop, unwrapped about the bin's own frequency
        const ar = mr[k] * pmr[k] + mi[k] * pmi[k], ai = mi[k] * pmr[k] - mr[k] * pmi[k];
        const dphi = Math.atan2(ai, ar), om = w0 * k;
        let dev = dphi - om * Ha;
        dev -= 2 * Math.PI * Math.round(dev / (2 * Math.PI));
        const th = (om + dev / Ha) * H - dphi, c = Math.cos(th), s = Math.sin(th);
        let xr = rotR[k] * c - rotI[k] * s, xi = rotR[k] * s + rotI[k] * c;
        if (anchored && own[k] && p[k] > SBPV.soft * ref[k]) {
          // partly the onset's: lean towards the track's phase by the share of the power that is new
          const nw = 1 - ref[k] / p[k];
          xr = xr * (1 - nw) + nw; xi *= 1 - nw;
        }
        const g = 1 / Math.sqrt(xr * xr + xi * xi + 1e-300);
        this.pkR[i] = xr * g; this.pkI[i] = xi * g;
      }
      // every bin turns with its peak; regions part at the lowest bin between two peaks
      if (np > 0) {
        let i = 0;
        for (let k = k0; k <= k1; k++) {
          while (i + 1 < np && k > peaks[i]) {
            let m = peaks[i];
            for (let b = peaks[i] + 1; b < peaks[i + 1]; b++) if (p[b] < p[m]) m = b;
            if (k > m) i++; else break;
          }
          rotR[k] = this.pkR[i]; rotI[k] = this.pkI[i];
        }
      }
    }
    // both channels turned by the same rotation, packed into one inverse transform (left real, right imaginary)
    const re = this.re, im = this.im, msk = this.mask;
    re.fill(0); im.fill(0);
    for (let k = Math.max(k0, 1); k <= Math.min(k1, half - 1); k++) {
      const m = msk[k], cr = rotR[k] * m, ci = rotI[k] * m;
      const lr = this.xlr[k] * cr - this.xli[k] * ci, li = this.xlr[k] * ci + this.xli[k] * cr;
      const rr = this.xrr[k] * cr - this.xri[k] * ci, ri = this.xrr[k] * ci + this.xri[k] * cr;
      re[k] = lr - ri; im[k] = li + rr;
      re[N - k] = lr + ri; im[N - k] = rr - li;
    }
    // DC and Nyquist are real in a real signal: they keep the real part of their turned value
    if (k0 === 0) { re[0] = (this.xlr[0] * rotR[0] - this.xli[0] * rotI[0]) * msk[0]; im[0] = (this.xrr[0] * rotR[0] - this.xri[0] * rotI[0]) * msk[0]; }
    if (k1 === half) { re[half] = (this.xlr[half] * rotR[half] - this.xli[half] * rotI[half]) * msk[half]; im[half] = (this.xrr[half] * rotR[half] - this.xri[half] * rotI[half]) * msk[half]; }
  }
  add(t) {
    const N = this.N, half = this.half, re = this.re, im = this.im;
    // overlap-add from the first output frame still to come (and none of the straight read before `direct`)
    const T = this.at(this.j), from = Math.max(T - half, t, this.r.direct), w = this.win, sc = this.scale;
    const ringL = this.ringL, ringR = this.ringR, R = this.R;
    let pos = from % R;
    for (let u = from, i = from - (T - half); i < N; u++, i++) {
      const g = w[i] * sc;
      ringL[pos] += re[i] * g; ringR[pos] += im[i] * g;
      if (++pos === R) pos = 0;
    }
    // this frame becomes the one before
    let x = this.pmr; this.pmr = this.mr; this.mr = x;
    x = this.pmi; this.pmi = this.mi; this.mi = x;
    x = this.pp; this.pp = this.p; this.p = x;
    this.prevCi = this.ci; this.prevAnchor = this.anchor; this.hasPrev = true;
    this.j++;
  }
}

let sbPvCount = 0;

class SbPvReader {
  constructor(sampleRate) {
    const sr = this.sr = sampleRate, big = sr > 48000 ? 2 : 1, id = sbPvCount++;
    this.direct = SBPV.direct * big;
    this.blend = SBPV.blend * big;
    this.block = SBPV.block * big;
    this.lf = new SbPvOnsets(); this.hf = new SbPvOnsets();
    this.low = new SbPvBand(this, SBPV.low * big, 0, id % 4, this.lf);
    this.high = new SbPvBand(this, SBPV.high * big, 1, id % 2, this.hf);
    // the onset detector
    this.dA = 1 - Math.exp(-2 * Math.PI * SBPV.lf.cut / sr);
    this.dDecL = Math.exp(-this.block / (SBPV.lf.tau * sr)); this.dDecH = Math.exp(-this.block / (SBPV.hf.tau * sr));
    this.dLookL = Math.max(1, Math.round(SBPV.lf.look * sr / this.block)); this.dLookH = Math.max(1, Math.round(SBPV.hf.look * sr / this.block));
    this.dGapL = SBPV.lf.gap * sr; this.dGapH = SBPV.hf.gap * sr;
    this.envL = new Float64Array(64); this.envH = new Float64Array(64);
    this.sL = new Float64Array(this.block); this.sH = new Float64Array(this.block);
    this.ch = null; this.len = 0;
    this.mode = 0;            // 0 must start, 1 vocoder, 2 bit-exact copy
    this.t = 0; this.src = 0; this.rate = 1; this.start0 = 0;
    this.expect = NaN;        // the srcPos the next read() should bring
    this.fade = 0;            // frames left of the crossover into the copy
    this.want = NaN;
  }

  setTrack(ch) {
    this.ch = [ch[0], ch[1] || ch[0]];
    this.len = ch[0].length;
    this.mode = 0;
  }
  /** a new start at `srcPos` (the next read() should bring the same place) */
  reset(srcPos) { this.mode = 0; this.want = srcPos; }

  /** output frames 0 … n-1 carry the track from srcPos on, `rate` track frames per output frame */
  read(outL, outR, n, srcPos, rate) {
    if (!this.ch) { outL.fill(0, 0, n); if (outR) outR.fill(0, 0, n); return; }
    if (this.mode !== 0 && !(Math.abs(srcPos - this.expect) <= SBPV.jump)) this.mode = 0;
    this.expect = srcPos + n * rate;
    if (rate === 1 && (this.mode === 0 || this.mode === 2)) {
      this.mode = 2;
      this.copy(outL, outR, n, srcPos, 0);
      return;
    }
    if (this.mode !== 1) this.begin(srcPos);
    if (rate !== 1) this.fade = 0;
    else if (this.fade === 0) this.fade = SBPV.pass;
    this.src = srcPos; this.rate = rate;
    const t = this.t, low = this.low, high = this.high;
    low.work(t, n); high.work(t, n);
    const lL = low.ringL, lR = low.ringR, hL = high.ringL, hR = high.ringR, lm = low.R - 1, hm = high.R - 1;
    const L = this.ch[0], Rc = this.ch[1], direct = this.direct, end = direct + this.blend;
    for (let k = 0; k < n; k++) {
      const u = t + k, a = u & lm, b = u & hm;
      let l = lL[a] + hL[b], r = lR[a] + hR[b];
      lL[a] = 0; lR[a] = 0; hL[b] = 0; hR[b] = 0;
      if (u < end) {
        // right after a start: the track read straight at the rate (cubic), crossing into the vocoder
        const s = srcPos + k * rate, i = Math.floor(s), f = s - i;
        const dl = this.cubic(L, i, f), dr = this.cubic(Rc, i, f);
        const g = u < direct ? 0 : .5 - .5 * Math.cos(Math.PI * (u - direct) / this.blend);
        l = dl + (l - dl) * g; r = dr + (r - dr) * g;
      }
      outL[k] = l;
      if (outR) outR[k] = r;
    }
    this.t = t + n;
    if (this.fade > 0) {
      // rate 1 again: cross into the bit-exact copy, then stay there
      const F = SBPV.pass, done = F - this.fade;
      for (let k = 0; k < n; k++) {
        const g = Math.min(1, (done + k) / F), i = Math.round(srcPos) + k, on = i >= 0 && i < this.len;
        const x = .5 - .5 * Math.cos(Math.PI * g);
        outL[k] += ((on ? L[i] : 0) - outL[k]) * x;
        if (outR) outR[k] += ((on ? Rc[i] : 0) - outR[k]) * x;
      }
      this.fade = Math.max(0, this.fade - n);
      if (this.fade === 0) this.mode = 2;
      else if (this.fade < 0) this.fade = 0;
    }
  }

  /** the track as it is from round(srcPos), output frames from `k0` on */
  copy(outL, outR, n, srcPos, k0) {
    const L = this.ch[0], R = this.ch[1], len = this.len, i0 = Math.round(srcPos);
    for (let k = k0; k < n; k++) {
      const i = i0 + k, on = i >= 0 && i < len;
      outL[k] = on ? L[i] : 0;
      if (outR) outR[k] = on ? R[i] : 0;
    }
  }
  sample(x, i) { return i >= 0 && i < this.len ? x[i] : 0; }
  /** 4-point, 3rd-order Hermite between x[i] and x[i+1] */
  cubic(x, i, f) {
    const a = this.sample(x, i - 1), b = this.sample(x, i), c = this.sample(x, i + 1), d = this.sample(x, i + 2);
    const c1 = .5 * (c - a), c2 = a - 2.5 * b + 2 * c - .5 * d, c3 = .5 * (d - a) + 1.5 * (b - c);
    return ((c3 * f + c2) * f + c1) * f + b;
  }

  /** start the vocoder at srcPos: output frame 0 of this read is the new start */
  begin(srcPos) {
    this.mode = 1; this.t = 0; this.fade = 0; this.start0 = srcPos;
    this.detStart(srcPos - 2 * this.low.N);
    this.low.start(this.direct); this.high.start(this.direct);
  }

  /* ---------- the onset detector, running ahead of the frames ---------- */
  detStart(from) {
    this.dPos = Math.floor(from); this.dLp = 0; this.dPrev = 0; this.dB = 0;
    this.dLastL = -Infinity; this.dLastH = -Infinity;
    this.envL.fill(0); this.envH.fill(0);
    this.lf.clear(); this.hf.clear();
  }
  /** look at the track up to frame `upTo` */
  detect(upTo) {
    const Bd = this.block, L = this.ch[0], R = this.ch[1], len = this.len, sL = this.sL, sH = this.sH, A = this.dA;
    const lf = SBPV.lf, hf = SBPV.hf;
    while (this.dPos + Bd <= upTo) {
      let pkL = 0, pkH = 0, lp = this.dLp, prev = this.dPrev;
      const p0 = this.dPos;
      for (let j = 0; j < Bd; j++) {
        const i = p0 + j, x = i >= 0 && i < len ? .5 * (L[i] + R[i]) : 0;
        lp += A * (x - lp);
        const v = lp < 0 ? -lp : lp, d = x - prev, u = d < 0 ? -d : d;
        prev = x;
        sL[j] = v; sH[j] = u;
        if (v > pkL) pkL = v;
        if (u > pkH) pkH = u;
      }
      this.dLp = lp; this.dPrev = prev;
      const b = this.dB;
      const refL = b >= this.dLookL ? this.envL[(b - this.dLookL) & 63] : 0, refH = b >= this.dLookH ? this.envH[(b - this.dLookH) & 63] : 0;
      const thL = lf.theta * refL + lf.floor, thH = hf.theta * refH + hf.floor;
      if (pkL > thL && p0 - this.dLastL > this.dGapL) {
        let j = 0;
        while (sL[j] <= thL) j++;
        this.lf.push(p0 + j); this.dLastL = p0 + j;
      }
      if (pkH > thH && p0 - this.dLastH > this.dGapH) {
        let j = 0;
        while (sH[j] <= thH) j++;
        this.hf.push(p0 + j); this.dLastH = p0 + j;
      }
      const eL = b > 0 ? this.envL[(b - 1) & 63] * this.dDecL : 0, eH = b > 0 ? this.envH[(b - 1) & 63] * this.dDecH : 0;
      this.envL[b & 63] = pkL > eL ? pkL : eL;
      this.envH[b & 63] = pkH > eH ? pkH : eH;
      this.dB = b + 1; this.dPos = p0 + Bd;
    }
  }
}

if (typeof globalThis !== 'undefined') { globalThis.SbPvReader = SbPvReader; globalThis.SBPV = SBPV; }
if (typeof module === 'object' && module && module.exports) module.exports = { SbPvReader, SBPV, SbPvFft };
