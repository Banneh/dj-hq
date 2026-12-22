// The energy of a track as it is heard, not as loud as it was mastered. Dance music lives in its drops: how hard a
// drop hits after its build-up or breakdown, how much goes on in it, how bright it is, and how far the arrangement
// swings between its quiet and its full parts. From mono 16-bit PCM, every 4-second part of the track gets its own
// number 1 to 10 (how full it is against the track's fullest parts, how much changes in it, how bright it is), and
// the track gets one 1 to 10 out of its drops. Every feature is a ratio or a difference within the track, so a trim
// or Auto Gain changes none of it. The ranges come from a sample of club tracks (house, trance, hard groove): about
// their 10th to 90th percentiles. Pure: no I/O.

/** the sample rate the PCM is read at */
export const ENERGY_SR = 22050;
const N = 2048, HOP = 1024;
/** a part, s */
const PART_S = 4;
/** the band the change is measured in, Hz; what is above BRIGHT_HZ counts as bright */
const FLUX_LO = 100, FLUX_HI = 8000, BRIGHT_HZ = 800;
/** a drop: a part within this many dB of the track's fullest parts (their 90th percentile) */
const DROP_DB = 2;
/** how far back a drop's build-up or breakdown is looked for, parts (4 of 4 s: 16 s) */
const BEFORE = 4;
/** the track's number: what each feature adds (they sum to 1) and its range, the value that gives 0 and the one that gives 1 */
const TRACK = {
  impact: { w: .35, lo: 3.5, hi: 13 },    // dB a drop rises over the quietest of the 16 s before it (95th percentile)
  swing: { w: .20, lo: 4, hi: 13 },       // dB between the full parts and the quiet ones (90th against 10th percentile)
  change: { w: .25, lo: .16, hi: .21 },   // the drops' spectral change a frame, on a log scale against the track's own level
  bright: { w: .20, lo: -14, hi: -9.5 },  // dB of the drops' power above BRIGHT_HZ against all of it
} as const;
/** a part's number: what each feature adds (they sum to 1) and its range */
const PART = {
  full: { w: .45, lo: -15, hi: 0 },       // dB against the track's fullest parts
  change: { w: .30, lo: .12, hi: .21 },
  bright: { w: .25, lo: -16, hi: -9.5 },
} as const;
/** a part quieter than this (dB of full scale) is silence */
const SILENCE_DB = -60;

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

/** one frame of N samples: its mean square, its magnitudes in the change band, its power and the power above BRIGHT_HZ */
interface Frame { ms: number; mag: Float32Array; power: number; bright: number; }

function frames(pcm: Int16Array, sr: number): Frame[] {
  const out: Frame[] = [], hz = sr / N, k0 = Math.max(1, Math.round(FLUX_LO / hz)), k1 = Math.min(N / 2, Math.round(FLUX_HI / hz)), kb = Math.round(BRIGHT_HZ / hz);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (N - 1));
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let at = 0; at + N <= pcm.length; at += HOP) {
    let sq = 0;
    for (let i = 0; i < N; i++) { const x = pcm[at + i] / 32768; re[i] = x * win[i]; im[i] = 0; sq += x * x; }
    fft(re, im);
    const mag = new Float32Array(k1 - k0 + 1);
    let power = 0, bright = 0;
    for (let k = 1; k <= N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      power += p;
      if (k >= kb) bright += p;
      if (k >= k0 && k <= k1) mag[k - k0] = Math.sqrt(p);
    }
    out.push({ ms: sq / N, mag, power, bright });
  }
  return out;
}

const clamp01 = (x: number): number => x < 0 ? 0 : x > 1 ? 1 : x;
const scale = (v: number, f: { lo: number; hi: number }): number => clamp01((v - f.lo) / (f.hi - f.lo));
const db = (x: number): number => 10 * Math.log10(x + 1e-12);
function percentile(sorted: number[], q: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] : 0;
}
const mean = (a: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0; };
const round1 = (x: number): number => Math.round(x * 10) / 10;

/** the energy of a track and of its parts, from mono signed 16-bit little-endian PCM at `sr` (ENERGY_SR) */
export function energyOf(raw: Buffer, sr = ENERGY_SR): EnergyResult {
  const n = Math.floor(raw.length / 2), pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = raw.readInt16LE(i * 2);
  const fr = frames(pcm, sr), step = PART_S * 1000, none: EnergyResult = { e: null, parts: { step, e: [] } };
  if (!fr.length) return none;
  // the change of a frame: the rise of each magnitude on a log scale against the track's own median level, so a trim moves nothing
  const ref = Math.max(percentile(fr.map((f) => mean(f.mag)).sort((a, b) => a - b), .5), 1e-9);
  const change = new Float64Array(fr.length);
  for (let i = 1; i < fr.length; i++) {
    const a = fr[i].mag, b = fr[i - 1].mag;
    let s = 0;
    for (let k = 0; k < a.length; k++) { const d = Math.log1p(a[k] / ref) - Math.log1p(b[k] / ref); if (d > 0) s += d; }
    change[i] = s / a.length;
  }
  const per = Math.max(1, Math.round(PART_S * sr / HOP));
  const parts: { level: number; change: number; bright: number; heard: boolean }[] = [];
  for (let at = 0; at === 0 || at + per / 2 <= fr.length; at += per) {   // (a last part shorter than half is left)
    const end = Math.min(fr.length, at + per);
    let ms = 0, ch = 0, power = 0, bright = 0;
    for (let i = at; i < end; i++) { ms += fr[i].ms; ch += change[i]; power += fr[i].power; bright += fr[i].bright; }
    const level = db(ms / (end - at));
    parts.push({ level, change: ch / (end - at), bright: power > 0 ? db(bright / power) : -99, heard: level > SILENCE_DB });
  }
  const heard = parts.filter((p) => p.heard);
  if (!heard.length) return none;
  const lv = heard.map((p) => p.level).sort((a, b) => a - b), top = percentile(lv, .9);
  // each part on its own: how full, how much changes, how bright
  const partE = parts.map((p) => !p.heard ? 1 : round1(1 + 9 * (PART.full.w * scale(p.level - top, PART.full)
    + PART.change.w * scale(p.change, PART.change) + PART.bright.w * scale(p.bright, PART.bright))));
  // the track: its drops, and how hard they come after what was before them
  const drops = parts.map((p, i) => ({ p, i })).filter((x) => x.p.heard && x.p.level >= top - DROP_DB);
  const impacts = drops.map(({ i }) => {
    const before = parts.slice(Math.max(0, i - BEFORE), i).filter((q) => q.heard).map((q) => q.level);
    return before.length ? parts[i].level - Math.min(...before) : 0;
  }).sort((a, b) => a - b);
  const f = {
    impact: percentile(impacts, .95),
    swing: top - percentile(lv, .1),
    change: mean(drops.map((x) => x.p.change)),
    bright: mean(drops.map((x) => x.p.bright)),
  };
  let s = 0;
  for (const k of Object.keys(TRACK) as (keyof typeof TRACK)[]) s += TRACK[k].w * scale(f[k], TRACK[k]);
  return { e: round1(1 + 9 * s), parts: { step, e: partE } };
}
