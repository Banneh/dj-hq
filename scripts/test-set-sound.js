/* The Set builder's two decks in Chromium's own audio engine (npm run test:set-sound; not in CI).
 *
 * A hidden, muted Electron serves web/ from 127.0.0.1 and loads pages/setdeck-worklet.js into an OfflineAudioContext,
 * as the page does (one stereo output: both decks at their levels, the headroom, the limiter). Two click tracks of 124
 * and 130 BPM play at a set tempo of 131.4, rendered once with only deck A heard and once with only B: every click of
 * one must have its click on the other within 0.2 ms with key lock off (each deck read exactly where the clock says)
 * and within 1.5 ms with key lock on (the phase vocoder keeps each onset where the clock says). Then full-scale tracks
 * on both decks, volumes at 1 and the crossfader in the middle: no sample past the limiter's ceiling (-1 dBFS); one deck
 * at a moderate level comes out as that level less the 6 dB of headroom, untouched. Nothing plays aloud, nothing goes
 * to the network. Exit 1 on a failure. */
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
 *  arrive in order: once it has answered the `ask` sent last, everything before is there and rendering starts */
async function render(seconds, sr, setup) {
  const ac = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
  await ac.audioWorklet.addModule("pages/setdeck-pv.js");
  await ac.audioWorklet.addModule("pages/setdeck-worklet.js");
  const node = new AudioWorkletNode(ac, "sb-decks", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
  node.connect(ac.destination);
  let told = null;
  node.port.onmessage = (e) => { if (e.data.type === "held" && e.data.ask === 99 && told) told(); };
  const asked = new Promise((done) => { told = done; });
  setup((m) => node.port.postMessage(m));
  node.port.postMessage({ type: "ask", ask: 99, paths: [] });
  await asked;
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
