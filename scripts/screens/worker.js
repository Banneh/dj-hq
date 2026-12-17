/* A capture worker: one Electron process per data profile, started by the runner (run.js) with the
 * sandbox's environment already in place. It installs the guards, makes the preflight, starts the
 * app's own server of dist/server.js on the profile, and runs the planned frames in up to four hidden
 * windows, each with its own session, in the order of S9 of the screens runbook. It reports to the
 * runner one JSON line per event on stdout ("@@screens {…}"). */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("http");

const ROOT = path.resolve(__dirname, "..", "..");
const say = (o) => process.stdout.write("@@screens " + JSON.stringify(o) + "\n");
const log = (text) => say({ type: "log", text });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** a promise that fails after `ms` (the watchdog of one hook) */
function watchdog(p, ms, what) {
  let t;
  return Promise.race([Promise.resolve(p).finally(() => clearTimeout(t)), new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} outlived its watchdog (${ms / 1000} s)`)), ms); })]);
}

/** the Node clock of this process starts at the profile's instant (server-side dates match the page) */
function anchorClock(instant) {
  const Real = Date, t0 = Real.now();
  function D(...a) {
    if (!new.target) return new Real(instant + (Real.now() - t0)).toString();
    return a.length ? new Real(...a) : new Real(instant + (Real.now() - t0));
  }
  D.now = () => instant + (Real.now() - t0);
  D.parse = Real.parse; D.UTC = Real.UTC; D.prototype = Real.prototype;
  global.Date = D;
}

function sha256(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

/** the colour of a capture window before the page paints: no page of the app uses it */
const UNPAINTED = "#ff00ff";
/** true when the image is one colour and that colour is the window's own (a capture that did not
 *  paint); a page that painted one colour (the app's empty first frame) is not blank */
function blank(img) {
  const b = img.toBitmap();
  if (!b.length) return true;
  const step = 4 * 97;
  for (let i = step; i < b.length; i += step) if (b[i] !== b[0] || b[i + 1] !== b[1] || b[i + 2] !== b[2]) return false;
  return b[3] === 0 || (b[0] === 255 && b[1] === 0 && b[2] === 255);   // BGRA: transparent, or the unpainted magenta
}

async function main(cfgPath) {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  const electron = require("electron");
  const { app, BrowserWindow, session, nativeTheme, ipcMain } = electron;
  if (process.platform === "darwin") { app.setActivationPolicy("prohibited"); if (app.dock) app.dock.hide(); }
  app.commandLine.appendSwitch("force-device-scale-factor", String(cfg.scale || 2));
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
  app.commandLine.appendSwitch("mute-audio");
  // hidden windows are not "occluded" (Windows computes that natively and then stops their frames)
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  if (process.platform === "darwin") app.commandLine.appendSwitch("hide-scrollbars");
  app.on("window-all-closed", () => {});

  const sandbox = require("./sandbox");
  const ledger = require("./ledger");
  const sb = sandbox.open(cfg.sandbox);
  const P = sandbox.applyEnv(sb, cfg.profile);
  sandbox.fixHostname();
  for (const d of [P.userData, P.sessionData]) fs.mkdirSync(d, { recursive: true });
  sandbox.applyElectron(app, P);
  for (const n of ["home", "documents", "downloads", "desktop", "music"]) {
    const d = n === "home" ? P.home : path.join(P.home, { documents: "Documents", downloads: "Downloads", desktop: "Desktop", music: "Music" }[n]);
    fs.mkdirSync(d, { recursive: true });
    try { app.setPath(n, d); } catch { /* not accepted here */ }
  }
  // the guards, before ready and before any dist/ module
  const chromium = require("./chromium");
  const sinkReady = chromium.install(electron, { netLog: cfg.netLog || null });
  const egress = require("./egress");
  egress.install({ extraBinaries: egress.appBinaries(ROOT) });
  const dbguard = require("./dbguard");
  dbguard.install();
  dbguard.allowStore(P.data);
  await sinkReady;
  const preflight = require("./preflight");
  const pre = await preflight.nodeHalf();
  await app.whenReady();
  chromium.afterReady(electron);
  nativeTheme.themeSource = "light";
  const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
  const preC = await preflight.chromiumHalf(electron, SC_PARTITION);
  say({ type: "preflight", line: preflight.line(pre, preC), ok: pre.ok && preC.ok });
  if (!pre.ok || !preC.ok) { say({ type: "fatal", exit: 3, text: preflight.line(pre, preC) }); return app.exit(3); }

  // the paths of the sandbox guard, on canonical paths
  const rekordbox = require(path.join(ROOT, "dist", "rekordbox.js"));
  const bad = sandbox.check(sb, { masterDb: rekordbox.masterDbPath(), homedir: require("os").homedir(), dataDir: P.data,
    userData: app.getPath("userData"), sessionData: app.getPath("sessionData"), home: app.getPath("home") });
  if (bad.length) { say({ type: "fatal", exit: 3, text: "sandbox guard: " + bad.join("; ") }); return app.exit(3); }

  const built = JSON.parse(fs.readFileSync(path.join(sb.profileDir(cfg.profile), "profile.json"), "utf8"));
  anchorClock(built.clock);
  const { startServer } = require(path.join(ROOT, "dist", "server.js"));
  const server = await startServer({ dataDir: P.data, port: 0, pickFolder: async () => null, reveal: () => {}, packaged: true });
  const port = server.address().port;
  egress.allow({ port });
  chromium.allow({ port });
  const api = (route, body) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const req = http.request({ host: "127.0.0.1", port, path: route, method: "POST", headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, (res) => {
      const ch = []; res.on("data", (c) => ch.push(c)); res.on("end", () => { try { resolve(JSON.parse(Buffer.concat(ch).toString("utf8"))); } catch (e) { reject(e); } });
    });
    req.on("error", reject); req.end(data);
  });
  const profiles = require("./profiles");
  const after = { typical: async () => api("/api/override", { id: profiles.NA_ID, status: "na" }) }[cfg.profile];
  if (after) await after();

  // scenario groups: loaded after the guards
  const plan = require("./plan");
  const groups = new Map();
  for (const g of cfg.groups) {
    const lg = plan.loadFile(g.file, g.kind);
    lg.ownDir = g.kind === "extra" ? null : path.join(__dirname, "fixtures", lg.id);
    lg.ownFiles = g.kind === "extra" ? (g.inputs || []) : [];
    lg.prelude = lg.module.prelude ? fs.readFileSync(g.kind === "extra" ? g.preludePath : path.join(__dirname, lg.module.prelude), "utf8") : null;
    groups.set(lg.id, lg);
  }
  const used = [...new Set(cfg.frames.map((f) => f.group))];
  const runCtx = (g) => ({ sandbox: { root: sb.dir, home: P.home, data: P.data, music: path.join(P.home, "Music"), downloads: path.join(P.home, "Downloads"), cases: built.cases },
    commit: cfg.commit, profile: cfg.profile, port, api, log: (t) => log(`[${g.id}] ${t}`) });
  const failures = [];
  for (const id of used) {
    const g = groups.get(id);
    if (g.module.setupRun) {
      try { await watchdog(g.module.setupRun(runCtx(g)), 120000, `${id} setupRun`); }
      catch (e) { failures.push(id); say({ type: "group-failed", group: id, reason: "setupRun: " + e.message }); }
    }
  }

  // ---------------- windows ----------------
  const { RouteFilter } = require("./filter");
  const { Win } = require("./window");
  // shown paths (S16): the page sees a user's paths, the server and the handlers the sandbox's
  const shown = require("./shown").forSandbox(sb.dir, cfg.profile);
  const checks = require("./checks");
  const configs = new Map();
  ipcMain.on("screens:config", (e) => { e.returnValue = configs.get(e.sender.id) || {}; });
  const preload = path.join(__dirname, "page", "preload.js");
  const [W0, H0] = [1440, 900];
  const buckets = new Map();   // webContents id → unexpected entries of the current state
  ledger.onEntry((e) => {
    if (e.cls !== "unexpected" && e.cls !== "finding") return;
    for (const [id, b] of buckets) if (!e.webContentsId || e.webContentsId === id) b.push(e);
  });

  const frames = cfg.frames.filter((f) => !failures.includes(f.group));
  for (const f of cfg.frames) if (failures.includes(f.group)) say({ type: "frame", id: f.id, ok: false, fatal: ["setup"], reason: "the group's setupRun failed" });
  // batches: the frames of one group and one variant, in plan order
  const batches = [];
  for (const f of frames) {
    const key = [f.group, f.layer, f.window, f.palette, f.mode, f.lang, f.titlebar].join("|");
    let b = batches.find((x) => x.key === key);
    if (!b) batches.push(b = { key, frames: [] });
    b.frames.push(f);
  }
  const nWin = Math.max(1, Math.min(cfg.windows || 4, batches.length));
  let next = 0;
  const t0 = Date.now();

  async function windowLoop(index) {
    const ses = session.fromPartition(`screens-${process.pid}-${index}`);
    chromium.hookSession(ses);
    const filter = new RouteFilter({ ses, port: () => port, sandbox: sb.dir, group: null, paths: shown, onFatal: (e) => log("fatal handler: " + e.message) });
    filter.install();
    const bw = new BrowserWindow({ show: false, width: W0, height: H0, useContentSize: true, paintWhenInitiallyHidden: true, backgroundColor: UNPAINTED,
      webPreferences: { session: ses, preload, contextIsolation: false, sandbox: true, backgroundThrottling: false, spellcheck: false } });
    const wc = bw.webContents;
    wc.setAudioMuted(true);
    buckets.set(wc.id, []);
    const win = new Win({ browserWindow: bw, filter, index });
    let group = null, docKey = null, discard = true;
    const wakeFrames = async () => { try { await wc.capturePage({ x: 0, y: 0, width: 1, height: 1 }); } catch { /* the frame's own capture wakes it later */ } };

    const openDocument = async (g, s, f) => {
      const bootName = s.boot || "default";
      const boot = (g.boots && g.boots[bootName]) || {};
      filter.ctx.group = { routes: g.module.routes, ownFiles: g.ownFiles, ownDir: g.ownDir };
      filter.setGroup(g.module.routes);
      const theme = f.mode === "system" ? "system" : f.mode;
      filter.setVariant({ "GET /api/prefs": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), theme, palette: f.palette, lang: f.lang } }) } });
      filter.newDocument({ bootRoutes: boot.routes, bootHolds: boot.hold, stateRoutes: s.routes, stateHolds: s.hold });
      configs.set(wc.id, { instant: built.clock, attribution: !!f.attribution, prelude: g.prelude });
      const [w, h] = f.window.split("x").map(Number);
      const [cw, ch] = bw.getContentSize();
      if (cw !== w || ch !== h) bw.setContentSize(w, h);
      const url = `http://127.0.0.1:${port}/?${f.titlebar === "inset" ? "titlebar=inset&" : ""}lang=${f.lang}`;
      let done = false;
      wc.loadURL(url).then(() => { done = true; }, () => { done = true; });
      const declared = () => filter.holds.some((x) => x.declared && x.count() > 0);
      for (let i = 0; !done && !declared(); i++) { if (i > 1500) throw new Error("the document did not load in 30 s"); await sleep(20); }
      // A hidden window's new document gets animation frames at 1 per second until something captures
      // it (only the window's first document paints at full rate): every idle() would wait 2 s for its
      // two frames. A capture of one pixel puts the document on the full frame rate; nothing is kept.
      await wakeFrames();
      await win.idle();
      if (!declared()) { await win.tick(boot.settle != null ? boot.settle : 15000); }
      if (g.module.setupDocument) await watchdog(g.module.setupDocument(win), 60000, "setupDocument");
      docKey = `${bootName}`;
      discard = false;
    };
    win._reload = async () => {
      if (!win._current) throw new Error("reload outside a state");
      const { g, s, f } = win._current;
      await openDocument(g, s, f);
    };

    const runFrame = async (g, s, f) => {
      const bucket = buckets.get(wc.id);
      bucket.length = 0;
      Object.assign(win, { lang: f.lang, mode: f.mode, palette: f.palette, profile: f.profile, window: f.window, titlebar: f.titlebar, layer: f.layer });
      win._current = { g, s, f };
      // every state starts in a new document: the page clock of a document that earlier states moved (a
      // wait in page time lasts as long as real work does) would differ from run to run ("checked 7:31 PM"
      // or "7:32 PM"); a new document costs about half a second
      const need = true;
      const rec = { type: "frame", id: f.id, group: f.group, state: f.state, layer: f.layer, ok: false, fatal: [], checks: {}, invocation: cfg.invocation };
      let errFrom = 0, pickFrom = 0, seenText = null;
      // where the time of a frame goes (ms per phase), for the run's pace
      const T = {}; let tp = Date.now();
      const lap = (k) => { const n = Date.now(); T[k] = (T[k] || 0) + n - tp; tp = n; };
      rec.timing = T; win.waits = {}; rec.waits = win.waits;
      try {
        if (need) { await openDocument(g, s, f); win._variant = f.variantKey; }
        else { filter.setStateRoutes(s.routes); errFrom = await win.raw("window.__screens.errorCount()"); pickFrom = await win.raw("window.__screens.pickedCount()"); }
        lap("document");
        if (s.enter) await watchdog(s.enter(win), 60000, `${s.id} enter`);
        await win.idle();
        lap("enter");
        const a = await watchdog(s.assert(win), 30000, `${s.id} assert`);
        lap("assert");
        if (a !== true) { rec.fatal.push("assert"); rec.reason = "assert: " + (a === false || a == null ? "did not hold" : String(a)); }
        else {
          // the capture
          let rect = null;
          if (s.crop) {
            rect = await win.raw(`(() => { const e = document.querySelector(${JSON.stringify(s.crop)}); if (!e) return null; const r = e.getBoundingClientRect();
              const x = Math.max(0, Math.floor(r.left)), y = Math.max(0, Math.floor(r.top));
              return { x, y, width: Math.max(1, Math.min(innerWidth - x, Math.ceil(r.width))), height: Math.max(1, Math.min(innerHeight - y, Math.ceil(r.height))) }; })()`);
            if (!rect) throw new Error(`crop: nothing matches ${s.crop}`);
          }
          // the focus layer: Tab through the page first (the frame then shows the focus ring)
          if (f.layer === "focus") rec.focus = await checks.focus(win);
          // findings, metrics, the visible text and the keys behind it
          const c = await checks.collect(win, { rect, lang: f.lang });
          lap("checks");
          Object.assign(rec.checks, c.findings);
          // a sandbox path the page shows came past the filter (typed into the view by a scenario)
          const leaks = c.text.filter((t) => shown.leaks(t));
          if (leaks.length) rec.checks["sandbox-path"] = leaks.slice(0, 10).map((t) => t.slice(0, 160));
          if (Object.keys(c.boxes).length) rec.boxes = c.boxes;
          rec.metrics = c.metrics;
          if (c.uncomputed.length) rec.uncomputed = c.uncomputed;
          rec.strings = await checks.strings(win, pickFrom, c.text);
          const sheet = await win.raw(`[...document.querySelectorAll('[data-sheet-key]')].filter(e => e.getClientRects().length).map(e => e.getAttribute('data-sheet-key'))`);
          if (sheet.length) rec.sheet = [...new Set(sheet)].sort();
          const added = await win.raw(`window.__screens.adds().filter(a => !a.script.startsWith('/lang/')).map(a => ({ script: a.script, lang: a.lang, keys: a.keys }))`);
          if (added.length) rec.added = added;
          seenText = { text: c.text, layout: c.layout, rect };
          const shots = [];
          const img = rect ? await wc.capturePage(rect) : await wc.capturePage();
          shots.push({ suffix: "", img });
          if (s.kind === "page" && !rect) {
            const [hgt, view] = await win.raw(`(() => { const b = document.getElementById('page-body'); if (!b) return [0, 0]; b.scrollTop = 0; return [b.scrollHeight, b.clientHeight]; })()`);
            for (let i = 2, top = view; view > 0 && top < hgt - 8 && i <= 6; i++, top += view - 40) {
              await win.raw(`document.getElementById('page-body').scrollTop = ${top}`);
              // the part scrolled into view is painted in full before it is taken: what the scroll starts settles
              // (idle), then frames go by and a throwaway capture makes the compositor raster the new tiles (a large
              // band, the piano, came out blank after two frames alone)
              await win.idle();
              await win.raw("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
              await new Promise((r) => setTimeout(r, 120));
              await wc.capturePage();
              await win.raw("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
              shots.push({ suffix: "__p" + i, img: await wc.capturePage() });
            }
            if (shots.length > 1) await win.raw(`document.getElementById('page-body').scrollTop = 0`);
          }
          lap("capture");
          if (blank(img)) rec.fatal.push("blank");
          rec.files = [];
          for (const sh of shots) {
            const png = sh.img.toPNG();
            const rel = f.file.replace(/\.png$/, sh.suffix + ".png");
            const out = path.join(cfg.outDir, rel);
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, png);
            rec.files.push({ file: rel, size: png.length, sha256: sha256(png), part: sh.suffix ? Number(sh.suffix.slice(3)) : 1 });
          }
          const sz = img.getSize();
          rec.pixels = `${sz.width}x${sz.height}`;
          rec.assert = true;
        }
        lap("write");
        if (s.leave) await watchdog(s.leave(win), 60000, `${s.id} leave`);
        lap("leave");
      } catch (e) {
        rec.fatal.push("state");
        rec.reason = (rec.reason ? rec.reason + "; " : "") + (e && e.message || String(e));
        discard = true;
      }
      try {
        const errs = await win.raw(`window.__screens ? window.__screens.errors(${errFrom}) : []`);
        if (errs.length) { rec.fatal.push("console-error"); rec.errors = errs.slice(0, 20); }
      } catch { /* the document is gone */ }
      if (filter.settleHolds() > 0) discard = true;
      filter.setStateRoutes({});
      const unexpected = bucket.filter((e) => e.cls === "unexpected");
      for (const k of new Set(unexpected.map((e) => e.kind))) rec.fatal.push(k);
      if (unexpected.length) rec.traffic = unexpected.map((e) => ({ kind: e.kind, host: e.host || e.path || e.url, route: e.route, ...(e.detail ? { detail: String(e.detail).slice(0, 200) } : {}) }));
      const findings = bucket.filter((e) => e.cls === "finding");
      if (findings.length) rec.checks["window-open"] = findings.map((e) => e.url || e.host);
      rec.requests = filter.requests().length;
      rec.ok = rec.fatal.length === 0;
      if (s.volatile) rec.volatile = s.volatile;
      // the attribution render: the same state once more, its texts marked with their keys, no picture
      if (f.attribution && rec.ok && seenText) {
        tp = Date.now();
        try { rec.attribution = await attribute(g, s, f, seenText); }
        catch (e) { rec.attribution = { ok: false, reason: e && e.message || String(e) }; }
        lap("attribution");
        discard = true;
        if (rec.attribution.ok) rec.strings.proven = rec.attribution.proven;
        delete rec.attribution.proven;
      }
      win._current = null;
      say(rec);
    };

    /** the attribution render (S10): marks of no width around each looked-up text; proven keys are
     *  those whose marked text is drawn inside the captured rectangle, when the visible text and its
     *  layout equal those of the capture render */
    const attribute = async (g, s, f, seen) => {
      const fa = { ...f, attribution: true };
      win._current = { g, s, f: fa };
      await openDocument(g, s, fa);
      win._variant = null;
      try {
        if (s.enter) await watchdog(s.enter(win), 60000, `${s.id} enter (attribution)`);
        await win.idle();
        const a = await watchdog(s.assert(win), 30000, `${s.id} assert (attribution)`);
        if (a !== true) return { ok: false, reason: "assert failed in the attribution render: " + a };
        const c = await checks.collect(win, { rect: seen.rect, lang: f.lang, textOnly: true });
        if (JSON.stringify(c.text) !== JSON.stringify(seen.text)) {
          const i = c.text.findIndex((x, k) => x !== seen.text[k]);
          return { ok: false, reason: `the visible text differs at ${i}: "${(seen.text[i] || "").slice(0, 60)}" / "${(c.text[i] || "").slice(0, 60)}"` };
        }
        if (JSON.stringify(c.layout) !== JSON.stringify(seen.layout)) {
          const i = c.layout.findIndex((x, k) => JSON.stringify(x) !== JSON.stringify(seen.layout[k]));
          return { ok: false, reason: `the layout differs at ${i}: ${JSON.stringify(seen.layout[i])} / ${JSON.stringify(c.layout[i])}` };
        }
        return { ok: true, proven: c.proven };
      } finally {
        try { if (s.leave) await watchdog(s.leave(win), 60000, `${s.id} leave (attribution)`); } catch { /* the document is discarded */ }
        filter.settleHolds();
        filter.setStateRoutes({});
      }
    };

    for (;;) {
      const b = batches[next++];
      if (!b) break;
      for (const f of b.frames) {
        const g = groups.get(f.group);
        if (group !== g) {
          if (group && group.module.teardownWindow) { try { await watchdog(group.module.teardownWindow(win), 60000, "teardownWindow"); } catch (e) { log(e.message); } }
          group = g; discard = true;
          if (g.module.setupWindow) { try { await watchdog(g.module.setupWindow(win), 60000, "setupWindow"); } catch (e) { log("setupWindow: " + e.message); } }
        }
        f.variantKey = b.key;
        const s = g.states.find((x) => x.id === f.state);
        await runFrame(g, s, f);
      }
    }
    if (group && group.module.teardownWindow) { try { await watchdog(group.module.teardownWindow(win), 60000, "teardownWindow"); } catch (e) { log(e.message); } }
    bw.destroy();
  }

  await Promise.all(Array.from({ length: nWin }, (_, i) => windowLoop(i)));
  for (const id of used) {
    const g = groups.get(id);
    if (g.module.teardownRun) { try { await watchdog(g.module.teardownRun(runCtx(g)), 120000, `${id} teardownRun`); } catch (e) { log(`${id} teardownRun: ${e.message}`); } }
  }
  say({ type: "timing", seconds: (Date.now() - t0) / 1000 });
  // every frame is reported: from here an app timer that fires against the closed store (a pending save)
  // is the app shutting down under it, not a failure of the run (run.js reads this flag)
  global.__screensClosing = true;
  server.close();
  try { require(path.join(ROOT, "dist", "core.js")).shutdown(); } catch { /* closing */ }
  say({ type: "verdict", verdict: ledger.verdict(), sink: chromium.state.sinkLog.slice(0, 50) });
  setTimeout(() => app.exit(0), 50);
}

module.exports = { main };
