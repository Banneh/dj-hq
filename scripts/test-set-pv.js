/* Offline checks of the Set builder's key-locked time stretch (web/pages/setdeck-pv.js, SbPvReader).
 *
 *   npm run test:set-pv
 *
 * Synthetic music only (kick, off-beat bass, hats and a pad; a trance-like one with rolling bass and a supersaw),
 * made here: two decks on whole-millisecond beat grids, as rekordbox stores them, played at the set tempo against
 * the same music made at that tempo. Checked: the kicks of two decks land together (onsets within 1 ms), tones
 * stay pure, hats and the pad stay as the ideal has them, rate 1 is a bit-exact copy, the changes of rate and
 * small nudges make no click, nothing is allocated while reading, and four readers (two decks during a crossfade)
 * cost well under a quantum. The file also loads as the AudioWorklet does (no module, a global class). */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const FILE = path.join(__dirname, "..", "web", "pages", "setdeck-pv.js");
const { SbPvReader, SbPvFft } = require(FILE);

let failed = 0, passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

/* ---------------- material ---------------- */

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2147483648 - 1; }; }

/** house-like: kick on the beat, 55 + 110 Hz bass on the off-beat, 16th hats, a held four-note pad */
function house(sr, bpm, secs, seed, first) {
  const n = Math.round(secs * sr), beat = 60 / bpm, r = rng(seed), beats = [];
  const st = { kick: new Float32Array(n), bass: new Float32Array(n), hats: new Float32Array(n), pad: new Float32Array(n) };
  for (let i = 0; ; i++) {
    const t0 = first + i * beat, f0 = Math.round(t0 * sr);
    if (f0 >= n) break;
    beats.push(t0 * sr);
    let ph = 0;
    for (let j = 0; j < .3 * sr && f0 + j < n; j++) {
      const t = j / sr;
      ph += 2 * Math.PI * (45 + 105 * Math.exp(-t / .03)) / sr;
      st.kick[f0 + j] += .9 * Math.exp(-t / .12) * Math.sin(ph) * Math.min(1, j / 8);
    }
    const b0 = Math.round((t0 + beat / 2) * sr), bl = Math.round(beat * .45 * sr);
    for (let j = 0; j < bl && b0 + j < n; j++) {
      const env = Math.min(1, j / (.005 * sr), (bl - j) / (.005 * sr)), t = (b0 + j) / sr;
      st.bass[b0 + j] += .45 * env * (Math.sin(2 * Math.PI * 55 * t) + .3 * Math.sin(2 * Math.PI * 110 * t));
    }
    for (let q = 0; q < 4; q++) {
      const h0 = Math.round((t0 + q * beat / 4) * sr);
      let prev = 0;
      for (let j = 0; j < .025 * sr && h0 + j < n; j++) {
        const v = r(); st.hats[h0 + j] += (q === 2 ? .22 : .1) * Math.exp(-j / (.008 * sr)) * (v - prev); prev = v;
      }
    }
  }
  const PAD = [220, 277.18, 329.63, 440];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    st.pad[i] = .06 * PAD.reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t + k), 0);
  }
  return mixOf(st, beats, n);
}

/** trance-like: kick with a click, rolling 16th saw bass, closed hats and an open hat, a supersaw chord */
function trance(sr, bpm, secs, seed, first) {
  const n = Math.round(secs * sr), beat = 60 / bpm, r = rng(seed), beats = [];
  const st = { kick: new Float32Array(n), bass: new Float32Array(n), hats: new Float32Array(n), pad: new Float32Array(n) };
  for (let i = 0; ; i++) {
    const t0 = first + i * beat, f0 = Math.round(t0 * sr);
    if (f0 >= n) break;
    beats.push(t0 * sr);
    let ph = 0;
    for (let j = 0; j < .25 * sr && f0 + j < n; j++) {
      const t = j / sr;
      ph += 2 * Math.PI * (48 + 160 * Math.exp(-t / .025)) / sr;
      st.kick[f0 + j] += .9 * Math.exp(-t / .09) * Math.sin(ph) * Math.min(1, j / 4) + (j < 40 ? .25 * r() * (1 - j / 40) : 0);
    }
    for (let q = 1; q < 4; q++) {
      const b0 = Math.round((t0 + q * beat / 4) * sr), bl = Math.round(beat / 4 * .85 * sr);
      let lp = 0;
      for (let j = 0; j < bl && b0 + j < n; j++) {
        const env = Math.min(1, j / (.003 * sr), (bl - j) / (.003 * sr)), t = (b0 + j) / sr;
        lp += .12 * (2 * ((55 * t) % 1) - 1 - lp);
        st.bass[b0 + j] += .5 * env * lp;
      }
    }
    for (let q = 0; q < 4; q++) {
      const h0 = Math.round((t0 + q * beat / 4) * sr), open = q === 2, dl = open ? .09 : .02;
      let prev = 0;
      for (let j = 0; j < dl * 3 * sr && h0 + j < n; j++) {
        const v = r(); st.hats[h0 + j] += (open ? .16 : .08) * Math.exp(-j / (dl / 2 * sr)) * (v - prev); prev = v;
      }
    }
  }
  const DET = [-.011, -.0065, -.002, 0, .0025, .0068, .0105];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let s = 0;
    for (const f of [220, 261.63, 329.63]) for (let d = 0; d < DET.length; d++) s += 2 * ((f * (1 + DET[d]) * t + d * .137) % 1) - 1;
    st.pad[i] = .012 * s;
  }
  return mixOf(st, beats, n);
}

function mixOf(stems, beats, n) {
  const mix = new Float32Array(n);
  for (const s of Object.values(stems)) for (let i = 0; i < n; i++) mix[i] += s[i];
  return { mix, stems, beats: Float64Array.from(beats) };
}

/* ---------------- driving a reader as the worklet will ---------------- */

/** a beat grid as rekordbox stores it: whole ms */
const wholeMs = (beats, sr) => Float64Array.from(beats, (f) => Math.round(f / sr * 1000) * sr / 1000);
const beatAt = (beats, pos) => {
  const n = beats.length;
  if (pos <= 0) return beats[0] + pos * (beats[1] - beats[0]);
  if (pos >= n - 1) return beats[n - 1] + (pos - n + 1) * (beats[n - 1] - beats[n - 2]);
  const i = Math.floor(pos);
  return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
};

/** `frames` output frames of track x (mono, both channels) where output frame c is the track at srcAt(c) */
function render(sr, x, srcAt, frames, reader) {
  const rd = reader || new SbPvReader(sr);
  rd.setTrack([x, x]);
  rd.reset(srcAt(0));
  const y = new Float32Array(frames), l = new Float32Array(128), r = new Float32Array(128);
  for (let c = 0; c < frames; c += 128) {
    const at = srcAt(c);
    rd.read(l, r, 128, at, (srcAt(c + 128) - at) / 128);
    y.set(l.subarray(0, Math.min(128, frames - c)), c);
  }
  return y;
}

/* ---------------- measures ---------------- */

function fft(re, im) { SbPvFft.of(re.length).run(re, im, false); }
/** power of a Blackman-Harris windowed stretch, per bin */
function spectrum(x) {
  let n = 1;
  while (n * 2 <= x.length) n *= 2;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / (n - 1);
    re[i] = x[i] * (.35875 - .48829 * Math.cos(a) + .14128 * Math.cos(2 * a) - .01168 * Math.cos(3 * a));
  }
  fft(re, im);
  const p = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return { p, hz: n };
}
/** dB of the power within 3 Hz of `freqs` against the rest of [f0, f1] */
function toneSnr(x, sr, freqs, f0 = 1, f1 = sr / 2) {
  const { p, hz: n } = spectrum(x), hz = sr / n;
  let sig = 0, rest = 0;
  for (let i = Math.max(1, Math.floor(f0 / hz)); i < Math.min(p.length, f1 / hz); i++) {
    if (freqs.some((g) => Math.abs(i * hz - g) <= 3)) sig += p[i]; else rest += p[i];
  }
  return 10 * Math.log10(sig / rest);
}
/** mean log-spectral distance (dB) of y to z over [f0, f1], 2048-frame Hann blocks */
function lsd(y, z, sr, f0, f1) {
  const N = 2048;
  let sum = 0, cnt = 0;
  for (let s = 0; s + N < Math.min(y.length, z.length); s += N) {
    const a = new Float64Array(N), ai = new Float64Array(N), b = new Float64Array(N), bi = new Float64Array(N);
    for (let i = 0; i < N; i++) { const w = .5 - .5 * Math.cos(2 * Math.PI * i / N); a[i] = y[s + i] * w; b[i] = z[s + i] * w; }
    fft(a, ai); fft(b, bi);
    for (let k = Math.round(f0 * N / sr); k < Math.round(f1 * N / sr); k++) {
      sum += Math.abs(10 * Math.log10(a[k] * a[k] + ai[k] * ai[k] + 1e-8) - 10 * Math.log10(b[k] * b[k] + bi[k] * bi[k] + 1e-8));
      cnt++;
    }
  }
  return sum / cnt;
}
/** onset of every beat of the set (ms): half the peak of a 0.5 ms RMS envelope in -pre .. +60 ms; low-passed at 200 Hz
 *  first when `lp` (the trance material has hats and a click on the beat and bass just before it) */
function onsets(x, sr, beatLen, count, pre, lp) {
  let y = x;
  if (lp) {
    const a = 1 - Math.exp(-2 * Math.PI * 200 / sr);
    y = new Float32Array(x.length);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < x.length; i++) { s1 += a * (x[i] - s1); s2 += a * (s1 - s2); y[i] = s2; }
  }
  const h = Math.round(.0005 * sr), e = new Float64Array(y.length);
  let acc = 0;
  for (let i = 0; i < y.length; i++) { acc += y[i] * y[i]; if (i >= h) acc -= y[i - h] * y[i - h]; e[i] = Math.sqrt(Math.max(0, acc) / h); }
  const o = [];
  for (let j = 2; j < count; j++) {
    const b = Math.round(j * beatLen), a = b - Math.round(pre * sr), z = b + Math.round(.06 * sr);
    let pk = 0;
    for (let i = a; i < z; i++) pk = Math.max(pk, e[i]);
    let i = a;
    while (i < z && e[i] < pk / 2) i++;
    o.push((i - 1 + (pk / 2 - e[i - 1]) / (e[i] - e[i - 1] + 1e-12)) / sr * 1000);
  }
  return o;
}
const stats = (a) => {
  const v = [...a].sort((x, y) => x - y), n = v.length, mean = v.reduce((s, x) => s + x, 0) / n;
  const q = (p) => v[Math.min(n - 1, Math.floor(p * n))];
  return { mean, p05: q(.05), p95: q(.95), min: v[0], max: v[n - 1] };
};
const f2 = (x) => x.toFixed(2);

/** two decks at the set tempo, onsets of B minus those of A (ms), each against the music made at the set tempo */
function twoDecks(make, sr, set, bpms, secs, pre, lp) {
  const tbpf = set / 60 / sr, beatLen = 1 / tbpf, count = Math.floor(secs * set / 60) - 2;
  const err = bpms.map((bpm, k) => {
    const t = make(sr, bpm, secs * set / bpm + 12, 3 + k, .3 + .2 * k), ideal = make(sr, set, secs + 12, 3 + k, .3 + .2 * k);
    const grid = wholeMs(t.beats, sr), off = Math.round(ideal.beats[8]);
    const y = render(sr, t.mix, (c) => beatAt(grid, 8 + c * tbpf), secs * sr);
    const a = onsets(y, sr, beatLen, count, pre, lp), b = onsets(ideal.mix.subarray(off), sr, beatLen, count, pre, lp);
    return a.map((v, j) => v - b[j]);
  });
  return stats(err[1].map((v, j) => v - err[0][j]));
}

/* ---------------- the checks ---------------- */

test("loads in a scope without modules, as the AudioWorklet does, and defines the global class", () => {
  const ctx = vm.createContext({ Math, Float64Array, Float32Array, Int32Array, Uint8Array, Infinity, NaN });
  vm.runInContext(fs.readFileSync(FILE, "utf8"), ctx);
  assert.strictEqual(typeof ctx.SbPvReader, "function");
  const rd = new ctx.SbPvReader(48000);
  rd.setTrack([new Float32Array(48000), new Float32Array(48000)]);
  rd.reset(100);
  rd.read(new Float32Array(128), new Float32Array(128), 128, 100, 1.05);
});

test("rate 1 is the track bit for bit (both channels), also after a stretch has crossed back into it", () => {
  const sr = 44100, L = new Float32Array(5 * sr), R = new Float32Array(5 * sr), r = rng(5);
  for (let i = 0; i < L.length; i++) { L[i] = .5 * r(); R[i] = .5 * r(); }
  const rd = new SbPvReader(sr), l = new Float32Array(128), rr = new Float32Array(128);
  rd.setTrack([L, R]);
  rd.reset(1000);
  let p = 1000, bad = 0;
  for (let c = 0; c < sr; c += 128, p += 128) {
    rd.read(l, rr, 128, p, 1);
    for (let i = 0; i < 128; i++) if (l[i] !== L[p + i] || rr[i] !== R[p + i]) bad++;
  }
  assert.strictEqual(bad, 0, "frames differing at rate 1");
  for (let c = 0; c < sr; c += 128, p += 128 * 1.03) rd.read(l, rr, 128, p, 1.03);
  p = Math.round(p);
  for (let c = 0; c < sr; c += 128, p += 128) rd.read(l, rr, 128, p, 1);   // the crossover back
  for (let c = 0; c < sr; c += 128, p += 128) {
    rd.read(l, rr, 128, p, 1);
    for (let i = 0; i < 128; i++) if (l[i] !== L[p + i] || rr[i] !== R[p + i]) bad++;
  }
  assert.strictEqual(bad, 0, "frames differing at rate 1 after a stretch");
});

test("a start is right at once: output frame 0 is the track at srcPos", () => {
  const sr = 48000, x = house(sr, 124, 10, 1, .3).mix;
  for (const rate of [.92, 1.0667]) {
    const y = render(sr, x, (c) => 3 * sr + c * rate, 1024);
    assert.strictEqual(y[0], x[3 * sr], `rate ${rate}`);
  }
});

test("tones 45 Hz to 1 kHz stay pure at rates 0.96 to 1.067 (SNR >= 60 dB), 44.1 and 48 kHz", () => {
  for (const sr of [44100, 48000]) for (const f of [45, 110, 440, 1000]) {
    const x = new Float32Array(9 * sr);
    for (let i = 0; i < x.length; i++) x[i] = .5 * Math.sin(2 * Math.PI * f * i / sr);
    for (const rate of [.96, 1.04, 1.0667]) {
      const y = render(sr, x, (c) => sr + c * rate, 6 * sr);
      const snr = toneSnr(y.subarray(2 * sr, 6 * sr), sr, [f]);
      assert.ok(snr >= 60, `${sr} Hz, ${f} Hz at ${rate}: ${f2(snr)} dB`);
    }
  }
});

test("two decks on opposite sides of the set tempo: kicks within 1 ms (124 and 131 BPM at 128, 90 s)", () => {
  const s = twoDecks(house, 44100, 128, [124, 131], 90, .02, false);
  console.log(`     onset B-A ms: mean ${f2(s.mean)} p05 ${f2(s.p05)} p95 ${f2(s.p95)} min ${f2(s.min)} max ${f2(s.max)}`);
  assert.ok(Math.abs(s.mean) <= .3 && s.p05 >= -1 && s.p95 <= 1 && s.min >= -2 && s.max <= 2, JSON.stringify(s));
});

test("both decks sped up, one by 6.7 % (trance at 150 and 155 BPM played at 160, 48 kHz, 60 s): kicks within 1 ms", () => {
  const s = twoDecks(trance, 48000, 160, [150, 155], 60, .005, true);
  console.log(`     onset B-A ms: mean ${f2(s.mean)} p05 ${f2(s.p05)} p95 ${f2(s.p95)} min ${f2(s.min)} max ${f2(s.max)}`);
  assert.ok(Math.abs(s.mean) <= .3 && s.p05 >= -1 && s.p95 <= 1 && s.min >= -2 && s.max <= 2, JSON.stringify(s));
});

test("hats, the pad under the kicks and the whole mix stay as the music made at the set tempo has them", () => {
  const sr = 44100, secs = 20, tbpf = 128 / 60 / sr;
  const t = house(sr, 124, secs * 1.1 + 4, 4, .5), ideal = house(sr, 128, secs * 1.1 + 4, 4, .5), off = Math.round(ideal.beats[2]);
  const run = (x) => render(sr, x, (c) => beatAt(t.beats, 2 + c * tbpf), secs * sr).subarray(2 * sr);
  const ref = (x) => x.subarray(off + 2 * sr, off + secs * sr);
  const mix = run(t.mix), hats = run(t.stems.hats), PAD = [220, 277.18, 329.63, 440];
  const lsdMix = lsd(mix, ref(ideal.mix), sr, 40, 16000), lsdHats = lsd(hats, ref(ideal.stems.hats), sr, 2000, 16000);
  // the pad's partials against the rest of 190-480 Hz in the mix, against the same in the ideal mix
  const pad = toneSnr(mix, sr, PAD, 190, 480) - toneSnr(ref(ideal.mix), sr, PAD, 190, 480);
  const padAlone = toneSnr(run(t.stems.pad), sr, PAD);
  console.log(`     LSD mix ${f2(lsdMix)} dB, hats ${f2(lsdHats)} dB; pad in the mix ${f2(pad)} dB from the ideal, pad alone ${f2(padAlone)} dB`);
  assert.ok(lsdMix <= 4, `mix ${lsdMix}`);
  assert.ok(lsdHats <= 2, `hats ${lsdHats}`);
  assert.ok(pad >= -3, `pad in the mix ${pad}`);
  assert.ok(padAlone >= 48, `pad alone ${padAlone}`);
});

test("no click: into a stretch from rate 1, back to rate 1, a change of rate, nudges of the position", () => {
  const sr = 44100, x = new Float32Array(20 * sr);
  for (let i = 0; i < x.length; i++) x[i] = .4 * Math.sin(2 * Math.PI * 55 * i / sr) + .1 * Math.sin(2 * Math.PI * 440 * i / sr);
  const d2 = (y, a, b) => { let m = 0; for (let i = Math.max(2, a); i < b; i++) m = Math.max(m, Math.abs(y[i] - 2 * y[i - 1] + y[i - 2])); return m; };
  const ev = 2 * sr - (2 * sr) % 128;
  const cases = {
    "rate 1 to 1.032": (c) => [c < ev ? 1 : 1.032, 0],
    "1.032 to rate 1": (c) => [c < ev ? 1.032 : 1, 0],
    "1.032 to 0.97": (c) => [c < ev ? 1.032 : .97, 0],
    "nudge of +100 frames": (c) => [1.032, c === ev ? 100 : 0],
    "nudge of -200 frames": (c) => [1.0667, c === ev ? -200 : 0],
  };
  for (const [name, plan] of Object.entries(cases)) {
    const rd = new SbPvReader(sr), l = new Float32Array(128), r = new Float32Array(128), y = new Float32Array(Math.ceil(5 * sr / 128) * 128);
    rd.setTrack([x, x]);
    let pos = sr;
    rd.reset(pos);
    for (let c = 0; c < y.length; c += 128) {
      const [rate, jump] = plan(c);
      pos += jump;
      rd.read(l, r, 128, pos, rate);
      y.set(l, c);
      pos += 128 * rate;
    }
    const db = 20 * Math.log10(d2(y, ev - 256, ev + 6000) / d2(y, Math.round(2.6 * sr), Math.round(4.8 * sr)));
    assert.ok(db <= 3, `${name}: ${f2(db)} dB over steady play`);
  }
});

test("read() allocates nothing; four readers (two decks crossfading) cost well under a quantum", () => {
  const out = [];
  for (const sr of [44100, 48000]) {
    const bpms = [124, 131, 124, 131], rd = bpms.map((b, k) => {
      const r = new SbPvReader(sr);
      r.setTrack([house(sr, b, 40, k + 1, .3).mix, house(sr, b, 40, k + 5, .3).mix]);
      return r;
    });
    const pos = [1, 2, 3, 4].map((k) => k * sr), rate = bpms.map((b) => 128 / b), o = rd.map(() => [new Float32Array(128), new Float32Array(128)]);
    rd.forEach((r, k) => r.reset(pos[k]));
    const step = () => { for (let k = 0; k < 4; k++) { rd[k].read(o[k][0], o[k][1], 128, pos[k], rate[k]); pos[k] += 128 * rate[k]; } };
    for (let i = 0; i < 2 * sr / 128; i++) step();
    // allocation: what the heap grows by per read() (median of 7 runs of 2000 quanta, a restart every 250), far
    // below one buffer (128 floats are 512 bytes); the few bytes left are the numbers passed in from this loop
    if (global.gc) {
      const per = [];
      for (let run = 0; run < 7; run++) {
        global.gc();
        const h0 = process.memoryUsage().heapUsed;
        for (let i = 0; i < 2000; i++) { if (i % 250 === 0) rd[i / 250 % 4].reset(pos[i / 250 % 4] += sr / 3); step(); }
        per.push((process.memoryUsage().heapUsed - h0) / 8000);
      }
      per.sort((a, b) => a - b);
      assert.ok(per[3] < 64, `bytes per read: ${per.map((b) => b.toFixed(0)).join(" ")}`);
    }
    const cost = [];
    for (let i = 0; i < 15 * sr / 128; i++) {
      if (i % 1000 === 0) rd[i / 1000 % 4].reset(pos[i / 1000 % 4] += sr / 3);
      const t0 = process.hrtime.bigint();
      step();
      cost.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    cost.sort((a, b) => b - a);
    const mean = cost.reduce((a, b) => a + b, 0) / cost.length, p99 = cost[Math.floor(cost.length * .01)], budget = 128 / sr * 1000;
    out.push(`${sr} Hz: mean ${mean.toFixed(3)} p99 ${p99.toFixed(3)} max ${cost[0].toFixed(3)} ms of ${budget.toFixed(2)}`);
    // margins for slow shared CI runners: on a desktop the mean is about 0.12 ms and p99 0.15 to 0.3 ms
    assert.ok(mean < budget / 3 && p99 < 2 * budget / 3, out[out.length - 1]);
  }
  console.log("     " + out.join("; "));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + ((e && e.stack) || e)); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
