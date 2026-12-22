// The energy of a track as it is heard, not as loud as it was mastered: from mono 16-bit PCM, each part of
// the track (windows of WIN_S seconds, every HOP_S seconds) gets a number 1 to 10 out of features that a trim
// or Auto Gain does not change: how bright it sounds (spectral centroid), how many attacks it has (onsets a
// second, from the spectral flux), how noisy or distorted it is (spectral flatness), how much of it is bass,
// how squeezed it is (crest factor) and how full this part is against the track's own fullest one. The
// track's number is the mean of its full parts (the groove, not intros and breaks). One fixed scale for every
// track, so a number means the same in any set. Pure: no I/O.

/** the sample rate the PCM is read at */
export const ENERGY_SR = 22050;
const N = 2048, HOP = 1024;
/** a part: its length and the step between parts, s */
const WIN_S = 8, HOP_S = 4;
/** the bass band, Hz */
const BASS_HZ = 150;
/** the band flatness is measured in, Hz */
const FLAT_LO = 100, FLAT_HI = 8000;
/** what each feature adds (they sum to 1) and its range: the value that gives 0 and the one that gives 1 */
const FEAT = {
  bright: { w: .25, lo: 900, hi: 3800 },     // spectral centroid, Hz
  attacks: { w: .25, lo: 1.5, hi: 9 },       // onsets a second
  noise: { w: .15, lo: .03, hi: .35 },       // spectral flatness
  bass: { w: .10, lo: .12, hi: .5 },         // the bass part of the power
  squeeze: { w: .10, lo: 20, hi: 9 },        // crest factor, dB: lower is more squeezed
  full: { w: .15, lo: -14, hi: 0 },          // dB against the track's fullest part
} as const;
/** a part is full when it is within this many dB of the track's fullest parts (their 90th percentile) */
const FULL_DB = 3;
const SILENT = 1e-10;
/** the least spectral flux (against the frame's whole spectrum) an onset has: a steady tone's wobble stays below */
const ONSET_MIN = .1;

export interface EnergyResult {
  /** the track's energy, 1 to 10 with one decimal; null when nothing could be heard */
  e: number | null;
  /** each part's energy, 1 to 10 with one decimal, a part every `step` ms from 0 */
  parts: { step: number; e: number[] };
}

/** in-place radix-2 FFT of re/im (length a power of two) */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** what one frame of N samples holds */
interface Frame { power: number; low: number; centroid: number; flat: number; flux: number; peak: number; ms: number; }

export function frames(pcm: Int16Array, sr: number): Frame[] {
  const out: Frame[] = [], half = N / 2, hz = sr / N;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (N - 1));
  const re = new Float64Array(N), im = new Float64Array(N);
  let prev = new Float64Array(half + 1), mag = new Float64Array(half + 1);
  const lowBin = Math.round(BASS_HZ / hz), flo = Math.max(1, Math.round(FLAT_LO / hz)), fhi = Math.min(half, Math.round(FLAT_HI / hz));
  for (let at = 0; at + N <= pcm.length; at += HOP) {
    let peak = 0, sq = 0;
    for (let i = 0; i < N; i++) { const x = pcm[at + i] / 32768; re[i] = x * win[i]; im[i] = 0; sq += x * x; const a = Math.abs(x); if (a > peak) peak = a; }
    fft(re, im);
    let power = 0, low = 0, wsum = 0, msum = 0, flux = 0, logSum = 0, pSum = 0;
    for (let k = 0; k <= half; k++) {
      const p = re[k] * re[k] + im[k] * im[k], m = Math.sqrt(p);
      mag[k] = m;
      power += p;
      if (k <= lowBin) low += p;
      wsum += k * hz * m; msum += m;
      const d = m - prev[k]; if (d > 0) flux += d;
      if (k >= flo && k <= fhi) { logSum += Math.log(p + SILENT); pSum += p; }
    }
    const nb = fhi - flo + 1, mean = pSum / nb;
    out.push({ power, low, centroid: msum > SILENT ? wsum / msum : 0, flat: mean > SILENT ? Math.exp(logSum / nb) / mean : 0,
      flux: msum > SILENT ? flux / msum : 0, peak, ms: sq / N });
    [prev, mag] = [mag, prev];
  }
  return out;
}

const clamp01 = (x: number): number => x < 0 ? 0 : x > 1 ? 1 : x;
const scale = (v: number, f: { lo: number; hi: number }): number => clamp01((v - f.lo) / (f.hi - f.lo));
const db = (p: number): number => 10 * Math.log10(p + SILENT);
function percentile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))] : 0;
}

/** the energy of a track and of its parts, from mono signed 16-bit little-endian PCM at `sr` (ENERGY_SR) */
export function energyOf(raw: Buffer, sr = ENERGY_SR): EnergyResult {
  const n = Math.floor(raw.length / 2), pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = raw.readInt16LE(i * 2);
  const fr = frames(pcm, sr), perS = sr / HOP;
  const step = HOP_S * 1000, none: EnergyResult = { e: null, parts: { step, e: [] } };
  if (!fr.length) return none;
  // the onsets: a frame whose flux stands out from its neighbourhood (local mean + a part of the spread) and is a peak
  const flux = fr.map((f) => f.flux), around = Math.round(perS / 2);
  const onset = new Uint8Array(fr.length);
  for (let i = 1; i < fr.length - 1; i++) {
    let s = 0, s2 = 0, c = 0;
    for (let j = Math.max(0, i - around); j <= Math.min(fr.length - 1, i + around); j++) { s += flux[j]; s2 += flux[j] * flux[j]; c++; }
    const mean = s / c, sd = Math.sqrt(Math.max(0, s2 / c - mean * mean));
    if (flux[i] > ONSET_MIN && flux[i] > mean + .5 * sd && flux[i] >= flux[i - 1] && flux[i] > flux[i + 1] && fr[i].power > SILENT * N) onset[i] = 1;
  }
  const winF = Math.max(1, Math.round(WIN_S * perS)), hopF = Math.max(1, Math.round(HOP_S * perS));
  const parts: { level: number; feats: Record<keyof typeof FEAT, number> | null }[] = [];
  for (let at = 0; at === 0 || at + winF / 2 <= fr.length; at += hopF) {   // (a last part shorter than half a window is left)
    const end = Math.min(fr.length, at + winF);
    let power = 0, low = 0, cw = 0, fl = 0, peak = 0, ons = 0, sq = 0;
    for (let i = at; i < end; i++) {
      const f = fr[i];
      power += f.power; low += f.low; sq += f.ms; cw += f.centroid * f.power; fl += f.flat * f.power; ons += onset[i];
      if (f.peak > peak) peak = f.peak;
    }
    const ms = sq / (end - at), level = db(ms);
    if (ms < 1e-6) { parts.push({ level, feats: null }); continue; }   // -60 dB: silence
    parts.push({ level, feats: {
      bright: cw / power, attacks: ons / ((end - at) / perS), noise: fl / power, bass: low / power,
      squeeze: 20 * Math.log10(Math.max(peak, 1e-6) / Math.sqrt(Math.max(ms, SILENT))), full: 0 } });
  }
  const heard = parts.filter((p) => p.feats);
  if (!heard.length) return none;
  const top = percentile(heard.map((p) => p.level), .9);
  const score = (p: typeof parts[number]): number | null => {
    if (!p.feats) return null;
    p.feats.full = p.level - top;
    let s = 0;
    for (const k of Object.keys(FEAT) as (keyof typeof FEAT)[]) s += FEAT[k].w * scale(p.feats[k], FEAT[k]);
    return 1 + 9 * s;
  };
  const scores = parts.map(score);
  const full = parts.map((p, i) => ({ p, s: scores[i] })).filter((x) => x.s != null && x.p.level >= top - FULL_DB);
  const e = full.length ? full.reduce((a, x) => a + (x.s as number), 0) / full.length : null;
  return { e: e == null ? null : Math.round(e * 10) / 10, parts: { step, e: scores.map((s) => s == null ? 1 : Math.round(s * 10) / 10) } };
}
