/* The Set builder's two decks in Chromium's own audio engine (npm run test:set-sound; not in CI).
 *
 * A hidden, muted Electron serves web/ from 127.0.0.1 and loads pages/setdeck-worklet.js into an OfflineAudioContext,
 * as the page does (one stereo output: both decks at their levels, the headroom, the limiter). Two click tracks of 124
 * and 130 BPM play at a set tempo of 131.4, rendered once with only deck A heard and once with only B: every click of
 * one must have its click on the other within 0.2 ms with key lock off (each deck read exactly where the clock says)
 * and within 1.5 ms with key lock on (the phase vocoder keeps each onset where the clock says). Then full-scale tracks
 * on both decks, volumes at 1 and the crossfader in the middle: no sample past the limiter's ceiling (-1 dBFS); one deck
 * at a moderate level comes out as that level less the 6 dB of headroom, untouched. Then a deck's nudge, sent while the
 * decks play at a stretched tempo (key lock off and on): the deck bends to it with no click, ends exactly its ms later
 * (within 0.1 ms with key lock off, 1.5 ms on), its speed never changes by more than 4 %, the other deck comes out
 * sample for sample as without it. Nothing plays aloud, nothing goes to the network. Exit 1 on a failure. */
"use strict";
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { app, BrowserWindow } = require("electron");

const WEB = path.resolve(__dirname, "..", "web");
const LIMIT_MS = { off: .2, on: 1.5 };
const CEILING = Math.pow(10, -1 / 20);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-set-sound-"));
for (const k of Object.keys(process.env)) if (/^(DJ_HQ_|DJHQ_)/.test(k)) delete process.env[k];
process.env.DJHQ_DATA_DIR = path.join(tmp, "data");
app.setPath("userData", path.join(tmp, "profile"));
app.commandLine.appendSwitch("mute-audio");
if (app.dock) { app.setActivationPolicy("prohibited"); app.dock.hide(); }
const watchdog = setTimeout(() => { console.error("FAIL the run did not finish in 2 minutes"); app.exit(1); }, 120000);

/** web/ and one empty page, on this computer alone */
function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>sound</title>");
    const file = path.join(WEB, path.normalize(url.pathname));
    if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "application/octet-stream" }).end(fs.readFileSync(file));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

/** an engine in an OfflineAudioContext of `seconds`, as the page makes it; `setup(post)` sends it what it plays. Messages
 *  arrive in order: once it has answered the `ask` sent last, everything before is there and rendering starts.
 *  `during` is a list of [second, message]: the rendering stops there, the message is sent and answered, and goes on */
async function render(seconds, sr, setup, during = []) {
  const ac = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
  await ac.audioWorklet.addModule("pages/setdeck-pv.js");
  await ac.audioWorklet.addModule("pages/setdeck-worklet.js");
  const node = new AudioWorkletNode(ac, "sb-decks", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  node.connect(ac.destination);
  const told = new Map();
  node.port.onmessage = (e) => { if (e.data.type === "held" && told.has(e.data.ask)) told.get(e.data.ask)(); };
  const answered = (ask) => new Promise((done) => { told.set(ask, done); node.port.postMessage({ type: "ask", ask, paths: [] }); });
  const first = new Promise((done) => told.set(99, done));
  setup((m) => node.port.postMessage(m));
  node.port.postMessage({ type: "ask", ask: 99, paths: [] });
  await first;
  during.forEach(([at, message], i) => ac.suspend(at).then(async () => { node.port.postMessage(message); await answered(100 + i); ac.resume(); }));
  return (await ac.startRendering()).getChannelData(0);
}

/** runs in the page: the click tracks, one plan, one rendering per deck heard, and how far apart the clicks are (ms) */
async function measure(lock) {
  const sr = 44100, setBpm = 131.4, seconds = 32 * 240 / setBpm + 1;
  const clicks = (bpm, at) => {
    const x = new Float32Array(90 * sr), beats = [], len = Math.round(.004 * sr);
    for (let i = 0; ; i++) {
      const from = Math.round((at + i * 60 / bpm) * sr);
      if (from + len >= x.length) break;
      beats.push((at + i * 60 / bpm) * sr);
      for (let j = 0; j < len; j++) x[from + j] = .8 * Math.sin(2 * Math.PI * 3000 * j / sr);
    }
    return { x, beats: Float64Array.from(beats) };
  };
  const onsets = (x, gap) => {
    const out = [];
    let last = -Infinity, armed = false;
    for (let i = 0; i < x.length; i++) {
      const v = Math.abs(x[i]);
      if (v < .02) continue;
      if (i - last >= gap) armed = true;
      last = i;
      if (armed && v > .1) { const p = Math.abs(x[i - 1]); out.push((i - 1 + (.1 - p) / (v - p)) / sr); armed = false; }
    }
    return out;
  };
  const tracks = [clicks(124, .5), clicks(130, .3)];
  // both from three quarters into their eighth beat: the same place of the bar
  const deck = (t, k) => ({ path: "t" + k, src0: t.beats[7] + .75 * (t.beats[8] - t.beats[7]), beats: t.beats, tbpf: setBpm / 60 / sr });
  const heard = [];
  for (const levels of [[1, 0], [0, 1]]) {
    heard.push(await render(seconds, sr, (post) => {
      post({ type: "lock", on: lock });
      post({ type: "levels", gains: levels });
      tracks.forEach((t, k) => post({ type: "track", path: "t" + k, ch: [t.x.slice(), t.x.slice()] }));
      post({ type: "plan", id: 1, decks: tracks.map(deck), gate: null, loop: null, play: true });
    }));
  }
  const gap = Math.floor(.5 * 60 / setBpm * sr);
  const [a, b] = heard.map((x) => onsets(x, gap));
  const offs = [];
  for (const [one, other] of [[a, b], [b, a]]) {
    for (const t of one.filter((v) => v >= .1 && v < seconds - 1)) offs.push(Math.min(...other.map((u) => Math.abs(u - t))) * 1000);
  }
  return { a: a.length, b: b.length, compared: offs.length, max: Math.max(...offs), mean: offs.reduce((s, v) => s + v, 0) / offs.length };
}

/** runs in the page: deck B nudged by `ms` at 2 s while both decks play 120 BPM tracks at 131.4 (stretched by 1.095).
 *  Deck B alone is rendered without and with the nudge, deck A alone likewise. Answers how much later B's clicks come
 *  (ms, the worst of those after the bend), whether A is the same sample for sample, B's peak second difference of a
 *  sine through the bend against the same without the nudge (a click shows there), and, with key lock off, on a ramp
 *  (whose slope is the track's speed): the largest change of B's speed and how late it ends (ms) */
async function nudging(lock, ms) {
  const sr = 44100, setBpm = 131.4, seconds = 9, at = 2;
  const clicks = (bpm, from) => {
    const x = new Float32Array(30 * sr), beats = [], len = Math.round(.004 * sr);
    for (let i = 0; ; i++) {
      const start = Math.round((from + i * 60 / bpm) * sr);
      if (start + len >= x.length) break;
      beats.push((from + i * 60 / bpm) * sr);
      for (let j = 0; j < len; j++) x[start + j] = .8 * Math.sin(2 * Math.PI * 3000 * j / sr);
    }
    return { x, beats: Float64Array.from(beats) };
  };
  const onsets = (x, gap) => {
    const out = [];
    let last = -Infinity, armed = false;
    for (let i = 0; i < x.length; i++) {
      const v = Math.abs(x[i]);
      if (v < .02) continue;
      if (i - last >= gap) armed = true;
      last = i;
      if (armed && v > .1) { const p = Math.abs(x[i - 1]); out.push((i - 1 + (.1 - p) / (v - p)) / sr); armed = false; }
    }
    return out;
  };
  const gridded = (t) => ({ path: "t", src0: t.beats[3], beats: t.beats, tbpf: setBpm / 60 / sr });
  // both decks play the same track at the same place (a plan needs both to start); which one is heard is the levels
  const play = (track, deck, levels, nudge) => render(seconds, sr, (post) => {
    post({ type: "lock", on: lock });
    post({ type: "levels", gains: levels });
    post({ type: "track", path: "t", ch: [track.x.slice(), track.x.slice()] });
    post({ type: "plan", id: 1, decks: [deck, { ...deck }], gate: null, loop: null, play: true });
  }, nudge ? [[at, { type: "nudge", k: 1, ms }]] : []);
  const t = clicks(120, .3), gap = Math.floor(.5 * 60 / setBpm * sr);
  const out = {};
  const [b0, b1, a0, a1] = [await play(t, gridded(t), [0, 1], false), await play(t, gridded(t), [0, 1], true), await play(t, gridded(t), [1, 0], false), await play(t, gridded(t), [1, 0], true)];
  const [c0, c1] = [b0, b1].map((x) => onsets(x, gap).filter((v) => v > at + 1.5));
  out.clicks = c0.length;
  out.late = c1.length === c0.length ? Math.max(...c1.map((v, i) => Math.abs((v - c0[i]) * 1000 - ms))) : Infinity;
  out.aSame = a0.every((v, i) => v === a1[i]);
  // a sine through the bend: the largest second difference with the nudge against without
  const sine = { x: Float32Array.from({ length: 30 * sr }, (_, i) => .8 * Math.sin(2 * Math.PI * 440 * i / sr)), beats: new Float64Array(0) };
  const raw = { path: "t", src0: sr, beats: null, rate: setBpm / 120 };
  const [s0, s1] = [await play(sine, raw, [0, 1], false), await play(sine, raw, [0, 1], true)];
  const peak = (x) => { let m = 0; for (let i = Math.round(at * sr); i < Math.round((at + .6) * sr); i++) m = Math.max(m, Math.abs(x[i + 1] - 2 * x[i] + x[i - 1])); return m; };
  out.peak0 = peak(s0); out.peak1 = peak(s1);
  if (!lock) {
    // a ramp read at rate 1.095: the output's slope is the speed; a later deck is lower by the slope times its ms
    const ramp = { x: Float32Array.from({ length: 30 * sr }, (_, i) => .02 * i / sr), beats: new Float64Array(0) };
    const [r0, r1] = [await play(ramp, raw, [0, 1], false), await play(ramp, raw, [0, 1], true)];
    const w = 441, from = Math.round((at - .1) * sr);
    let fastest = 0;
    for (let i = from; i < Math.round(seconds * sr) - 2 * w; i += 32) fastest = Math.max(fastest, Math.abs((r1[i + w] - r1[i]) / (r0[i + w] - r0[i]) - 1));
    out.fastest = fastest;
    const i = Math.round((seconds - 1) * sr), slope = .5 * .02 * raw.rate;   // headroom .5, track seconds per second
    out.end = (r0[i] - r1[i]) / slope * 1000;
  }
  return out;
}

/** runs in the page: two tracks of `kind` at `amps` (null: no track on that deck), both decks' levels as the page
 *  makes them (volume 1 times the crossfader at `xfade`); the peak of the output and its level against the input's */
async function bus(kind, amps, xfade) {
  const sr = 44100, seconds = 3;
  const code = (await Promise.all(["pages/setmath.js"].map((f) => fetch(f).then((r) => r.text())))).join("\n");
  const page = new Function(code + "\n;return { sbXfade };")();
  let seed = 1;
  const track = (amp) => {
    const x = new Float32Array(seconds * sr);
    for (let i = 0; i < x.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const t = 2 * Math.PI * i / sr;
      x[i] = amp * (kind === "noise" ? (seed / 2147483648 - 1)
        : kind === "tones" ? .5 * Math.sin(110 * t) + .3 * Math.sin(440 * t) + .2 * Math.sin(2500 * t) : Math.sin(440 * t));
    }
    return x;
  };
  const inputs = amps.map((a) => (a == null ? null : track(a)));
  const o = await render(seconds, sr, (post) => {
    post({ type: "lock", on: false });
    post({ type: "levels", gains: page.sbXfade(xfade) });
    inputs.forEach((x, k) => { if (x) post({ type: "track", path: "t" + k, ch: [x.slice(), x.slice()] }); });
    post({ type: "plan", id: 1, decks: inputs.map((x, k) => (x ? { path: "t" + k, src0: 0, beats: null, rate: 1 } : null)), gate: null, loop: null, play: true });
  });
  // the first and last 0.3 s hold the engine's fades and the levels' glide; the level is read on the rest
  let peak = 0, sum = 0, n = 0;
  for (let i = 0; i < o.length; i++) peak = Math.max(peak, Math.abs(o[i]));
  for (let i = Math.round(.3 * sr); i < o.length - Math.round(.3 * sr); i++) { sum += o[i] * o[i]; n++; }
  const ref = inputs.find(Boolean), rms = Math.sqrt(sum / n);
  let rsum = 0;
  for (let i = Math.round(.3 * sr); i < ref.length - Math.round(.3 * sr); i++) rsum += ref[i] * ref[i];
  return { peak, ratio: rms / Math.sqrt(rsum / n) };
}

app.whenReady().then(async () => {
  let code = 1, server = null;
  try {
    server = await serve();
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, sandbox: true } });
    win.webContents.setAudioMuted(true);
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    code = 0;
    const page = (fn, ...args) => win.webContents.executeJavaScript(`${render};(${fn})(${args.map((x) => JSON.stringify(x)).join(", ")})`);
    for (const lock of ["off", "on"]) {
      const r = await page(measure, lock === "on");
      console.log(`key lock ${lock}: ${r.compared} clicks compared (deck A ${r.a}, deck B ${r.b}): max ${r.max.toFixed(3)} ms apart, mean ${r.mean.toFixed(3)} ms`);
      // 32 bars of two decks, less the few at the ends
      if (r.compared >= 2 * 4 * 32 - 8 && r.max <= LIMIT_MS[lock]) console.log("ok   the decks stay within " + LIMIT_MS[lock] + " ms");
      else { code = 1; console.log("FAIL the decks are further apart than " + LIMIT_MS[lock] + " ms, or clicks are missing"); }
    }
    // a nudge while they play: a bend of at most 4 % of the speed, the deck ends its ms later, no click, the other deck untouched
    for (const lock of ["off", "on"]) {
      for (const ms of [10, -10]) {
        const r = await page(nudging, lock === "on", ms);
        const limit = lock === "on" ? 1.5 : .1, ratio = r.peak1 / r.peak0;
        console.log(`key lock ${lock}, nudge ${ms} ms: ${r.clicks} clicks, the worst ${r.late.toFixed(3)} ms from ${ms} ms later; deck A ${r.aSame ? "the same" : "CHANGED"}; second difference ${r.peak1.toExponential(3)} against ${r.peak0.toExponential(3)} (x${ratio.toFixed(3)})`
          + (r.fastest === undefined ? "" : `; speed changed by up to ${(r.fastest * 100).toFixed(3)} %, ends ${r.end.toFixed(4)} ms later`));
        const bad = [];
        if (r.clicks < 10) bad.push("clicks are missing");
        if (!(r.late <= limit)) bad.push(`B's clicks are not ${ms} ms later within ${limit} ms`);
        if (!r.aSame) bad.push("deck A is not untouched");
        if (!(ratio <= (lock === "on" ? 1.3 : 1.1))) bad.push("the bend clicks");
        if (r.fastest !== undefined && !(r.fastest <= .04 + .002)) bad.push("the deck's speed changes by more than 4 %");
        if (r.end !== undefined && !(Math.abs(r.end - ms) <= .1)) bad.push(`the deck does not end ${ms} ms later within 0.1 ms`);
        if (bad.length) { code = 1; console.log("FAIL a nudge: " + bad.join("; ")); }
      }
    }
    if (code === 0) console.log("ok   a nudge while they play bends the deck, no click, exactly its ms later, the other deck untouched");
    // both decks at full scale, and past it (a decoded file may have overs of its own), the crossfader in the middle
    for (const [kind, amps] of [["sine", [1, 1]], ["noise", [1, 1]], ["sine", [1.5, 1.5]], ["noise", [2, 2]]]) {
      const r = await page(bus, kind, amps, .5);
      console.log(`${kind} x ${amps.join(" + ")}: peak ${r.peak.toFixed(4)}`);
      if (!(r.peak <= CEILING + 1e-6 && r.peak > .3)) { code = 1; console.log("FAIL the output passes the limiter's ceiling, or is silent"); }
    }
    // one deck at a moderate level: the headroom only, 6 dB (a ratio of .5). Tones, not noise: the reader's
    // interpolator keeps nothing above 0.9 of the Nyquist frequency, which would lower the noise's own level
    for (const kind of ["sine", "tones"]) {
      const r = await page(bus, kind, [.3, null], 0);
      console.log(`${kind} x one deck at .3: level ${r.ratio.toFixed(4)} of the input, peak ${r.peak.toFixed(4)}`);
      if (!(Math.abs(r.ratio - .5) < .005)) { code = 1; console.log("FAIL one deck does not come out at the headroom's level alone"); }
    }
    if (code === 0) console.log("ok   nothing past the ceiling on the master, one deck passes at -6 dB");
  } catch (e) {
    console.log("FAIL " + ((e && e.stack) || e));
  }
  clearTimeout(watchdog);
  if (server) server.close();
  // the profile is still open: what can not be removed now stays in the temp folder
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(code);
});
