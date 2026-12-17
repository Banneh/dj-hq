/* The Set builder's two decks in Chromium's own audio engine (npm run test:set-sound; not in CI).
 *
 * A hidden, muted Electron serves web/ from 127.0.0.1, loads pages/setdeck-worklet.js into an OfflineAudioContext
 * and renders two click tracks of 124 and 130 BPM at a set tempo of 131.4, deck A into channel 0 and deck B into
 * channel 1. Every click of one must have its click on the other within 10 ms. Then the real master bus of
 * pages/setdeck.js (sbMasterBus: headroom, limiter, soft clip) takes full-scale tracks on both decks, volumes at 1
 * and the crossfader in the middle: the output must never pass full scale, and one deck at a moderate level must
 * come out as that level less the 6 dB of headroom. Nothing plays aloud, nothing goes to the network. Exit 1 on a
 * failure. */
"use strict";
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { app, BrowserWindow } = require("electron");

const WEB = path.resolve(__dirname, "..", "web");
const LIMIT_MS = 10;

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

/** runs in the page: the click tracks, one plan, the rendering, and how far apart the clicks are (ms) */
async function measure() {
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
      if (v < .05) continue;
      if (i - last >= gap) armed = true;
      last = i;
      if (armed && v > .25) { out.push(i / sr); armed = false; }
    }
    return out;
  };
  const tracks = [clicks(124, .5), clicks(130, .3)];
  const ac = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
  await ac.audioWorklet.addModule("pages/setdeck-worklet.js");
  const node = new AudioWorkletNode(ac, "sb-decks", { numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 2] });
  const merger = ac.createChannelMerger(2);
  [0, 1].forEach((k) => {
    const gain = ac.createGain();
    gain.channelCount = 1;
    gain.channelCountMode = "explicit";
    node.connect(gain, k);
    gain.connect(merger, 0, k);
  });
  merger.connect(ac.destination);
  let held = 0, told = () => {};
  node.port.onmessage = (e) => { if (e.data.type === "held") { held++; told(); } };
  const take = (k) => node.port.postMessage({ type: "track", path: "t" + k, ch: [tracks[k].x.slice(), tracks[k].x.slice()] });
  // both from just before their ninth beat, so both are in the same place of the bar
  const deck = (t, k) => ({ path: "t" + k, src0: t.beats[8] - .1 * sr, beats: t.beats, tbpf: setBpm / 60 / sr });
  take(0);
  take(1);
  node.port.postMessage({ type: "plan", id: 1, decks: tracks.map(deck), gate: null, loop: null, play: true });
  take(1);
  // messages arrive in order: the third answer says the plan is there, so rendering can start
  while (held < 3) await new Promise((done) => { told = done; });
  const rendered = await ac.startRendering();
  const gap = Math.floor(.5 * 60 / setBpm * sr);
  const [a, b] = [0, 1].map((k) => onsets(rendered.getChannelData(k), gap));
  const offs = [];
  for (const [one, other] of [[a, b], [b, a]]) {
    for (const t of one.filter((v) => v >= .1 && v < seconds - 1)) offs.push(Math.min(...other.map((u) => Math.abs(u - t))) * 1000);
  }
  return { a: a.length, b: b.length, compared: offs.length, max: Math.max(...offs), mean: offs.reduce((s, v) => s + v, 0) / offs.length };
}

/** runs in the page: the real master bus (pages/setdeck.js) after the engine, two tracks of `kind` at `amps` (null:
 *  no track on that deck), both decks' levels as the page makes them (volume 1 times the crossfader's middle); the
 *  peak of the output and the level it has against the input's */
async function bus(kind, amps, xfade) {
  const sr = 44100, seconds = 3;
  const code = (await Promise.all(["pages/setmath.js", "pages/setdeck.js"].map((f) => fetch(f).then((r) => r.text())))).join("\n");
  const page = new Function(code + "\n;return { sbMasterBus, sbXfade };")();
  let seed = 1;
  const track = (amp) => {
    const x = new Float32Array(seconds * sr);
    for (let i = 0; i < x.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      x[i] = amp * (kind === "noise" ? (seed / 2147483648 - 1) : Math.sin(2 * Math.PI * 440 * i / sr));
    }
    return x;
  };
  const ac = new OfflineAudioContext(2, seconds * sr, sr);
  await ac.audioWorklet.addModule("pages/setdeck-worklet.js");
  const node = new AudioWorkletNode(ac, "sb-decks", { numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 2] });
  const levels = page.sbXfade(xfade).map((x) => 1 * x);
  const gains = [0, 1].map(() => ac.createGain());
  const out = page.sbMasterBus(ac, ac.destination);
  gains.forEach((g, k) => { g.gain.value = levels[k]; node.connect(g, k); g.connect(out.in); });
  let held = 0, told = () => {};
  node.port.onmessage = (e) => { if (e.data.type === "held") { held++; told(); } };
  const inputs = amps.map((a) => (a == null ? null : track(a)));
  inputs.forEach((x, k) => { if (x) node.port.postMessage({ type: "track", path: "t" + k, ch: [x.slice(), x.slice()] }); });
  node.port.postMessage({ type: "plan", id: 1, decks: inputs.map((x, k) => (x ? { path: "t" + k, src0: 0, beats: null, rate: 1 } : null)), gate: null, loop: null, play: true });
  node.port.postMessage({ type: "ask", ask: 1, paths: [] });
  while (held < inputs.filter(Boolean).length + 1) await new Promise((done) => { told = done; });
  const o = (await ac.startRendering()).getChannelData(0);
  // the first and last 0.3 s hold the engine's fades; the level is read on the rest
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
    const r = await win.webContents.executeJavaScript(`(${measure})()`);
    console.log(`${r.compared} clicks compared (deck A ${r.a}, deck B ${r.b}): max ${r.max.toFixed(2)} ms apart, mean ${r.mean.toFixed(2)} ms`);
    // 32 bars of two decks, less the few at the ends
    if (r.compared >= 2 * 4 * 32 - 8 && r.max <= LIMIT_MS) { code = 0; console.log("ok   the decks stay within " + LIMIT_MS + " ms"); }
    else { code = 1; console.log("FAIL the decks are further apart than " + LIMIT_MS + " ms, or clicks are missing"); }
    if (code === 0) {
      // both decks at full scale, and past it (a decoded file may have overs of its own), the crossfader in the middle
      for (const [kind, amps] of [["sine", [1, 1]], ["noise", [1, 1]], ["sine", [1.5, 1.5]], ["noise", [2, 2]]]) {
        const r = await win.webContents.executeJavaScript(`(${bus})(${JSON.stringify(kind)}, ${JSON.stringify(amps)}, .5)`);
        console.log(`${kind} x ${amps.join(" + ")}: peak ${r.peak.toFixed(4)}`);
        if (!(r.peak <= 1 && r.peak > .3)) { code = 1; console.log("FAIL the output passes full scale, or is silent"); }
      }
      // one deck at a moderate level: the headroom only, 6 dB (a ratio of .5)
      for (const kind of ["sine", "noise"]) {
        const r = await win.webContents.executeJavaScript(`(${bus})(${JSON.stringify(kind)}, [.3, null], 0)`);
        console.log(`${kind} x one deck at .3: level ${r.ratio.toFixed(4)} of the input, peak ${r.peak.toFixed(4)}`);
        if (!(Math.abs(r.ratio - .5) < .005)) { code = 1; console.log("FAIL one deck does not come out at the headroom's level alone"); }
      }
      if (code === 0) console.log("ok   no overs on the master bus, one deck passes at -6 dB");
    }
  } catch (e) {
    console.log("FAIL " + ((e && e.stack) || e));
  }
  clearTimeout(watchdog);
  if (server) server.close();
  // the profile is still open: what can not be removed now stays in the temp folder
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  app.exit(code);
});
