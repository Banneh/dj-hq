/* The visible app on a sandbox (`npm run screens:ux -- --app [--online]`, S7.6 of the screens runbook),
 * for the native elements the owner pictures by hand. The runner builds a fresh `typical` sandbox and
 * starts `electron scripts/screens/app-launcher.js` as a child. src/main.ts opens the app's persistent
 * partition first thing in app.whenReady(), before its server starts, so every check runs in this child
 * before the entry point loads. The child prints each step as a numbered event, in this order:
 *
 *   1 sandbox    refuse a packaged app; the sandbox guard here, plus app.setPath for home, documents,
 *                downloads, desktop and music; a session folder this launch created, empty
 *   2 guards     the Node side of the egress guard, the database guard, the Chromium switches, the
 *                shell.openExternal recorder; the Node probes of the preflight
 *   3 paths      userData, sessionData, the data folder, os.homedir() and app.getPath("home") inside
 *   4 partition  in this launcher's own ready handler: the session hooks; the app's partition opened,
 *                its storage inside the sandbox session folder, no cookie; the Chromium probes
 *   5 filter     the routine and external fixtures on the default session (the app's window); every
 *                other request to the app's own server passes (the native pickers stay usable); the
 *                server's port is chosen here and passed as DJHQ_PORT
 *   6 entry      dist/main.js (the host loader off: DJHQ_ADDONS=off), or a stub (--entry, for checks)
 * A failure before step 6 prints the step and the path and exits 3; the entry point never loads. On quit:
 * the verdict line, then the runner removes the sandbox. Offline: an unexpected entry is exit 1.
 * `--online` opens the network for the app's SoundCloud partition alone (a direct proxy on that session,
 * any host in its request hook; every host listed on quit); the default session, every other partition
 * and the whole Node side stay offline. With a stub, `--online-probe <host:port>` stands for the outside. */
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const EVENTS = ["sandbox", "guards", "paths", "partition", "filter", "entry"];

// ---------------- the runner's side ----------------

/** test hooks: break one path of the sandbox before the launch (rows L2 to L6) */
function breakSandbox(sb, P, what) {
  if (!what) return;
  const outside = fs.mkdtempSync(path.join(require("os").tmpdir(), "djhq-app-outside-"));
  const link = (p) => { fs.rmSync(p, { recursive: true, force: true }); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.symlinkSync(outside, p, "junction"); };
  if (what === "userData") link(P.userData);
  else if (what === "sessionData") link(P.sessionData);
  else if (what === "data") { const moved = P.data + "-real"; fs.renameSync(P.data, moved); fs.symlinkSync(outside, P.data, "junction"); }
  else if (what === "home") { fs.renameSync(P.home, P.home + "-real"); fs.symlinkSync(outside, P.home, "junction"); }
  else if (what === "session-not-empty") { fs.mkdirSync(P.sessionData, { recursive: true }); fs.writeFileSync(path.join(P.sessionData, "left-over"), "x"); }
  else throw Object.assign(new Error("unknown --app-break " + what), { exit: 2 });
  return outside;
}

async function launch(a, electron) {
  const sandbox = require("./sandbox");
  const profiles = require("./profiles");
  const sb = sandbox.take({ purpose: "app" });
  let code = 3, outside = null;
  try {
    const P = sb.paths("typical");
    await profiles.build("typical", P.home);
    fs.writeFileSync(path.join(sb.profileDir("typical"), "profile.json"), JSON.stringify({ name: "typical", clock: profiles.CLOCK.typical }));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    sandbox.applyEnv(sb, "typical", env);
    // userData and sessionData are made by the child (it requires a fresh, empty session folder)
    fs.rmSync(P.userData, { recursive: true, force: true });
    fs.rmSync(P.sessionData, { recursive: true, force: true });
    outside = breakSandbox(sb, P, a["app-break"]);
    const port = await freePort();
    const args = [path.join(__dirname, "app-launcher.js"), "--sandbox", sb.dir, "--profile", "typical", "--port", String(port)];
    for (const k of ["entry", "online-probe", "quit-after", "marker", "stub-mode"]) if (a[k]) args.push("--" + k, String(a[k]));
    if (a.online) args.push("--online");
    if (a.online && a.entry && !a["online-probe"]) throw Object.assign(new Error("--online with --entry needs --online-probe <host:port>"), { exit: 2 });
    if (a.online && !a.entry) console.log("app: --online opens the network for the app's SoundCloud partition only, for pictures made by hand");
    code = await new Promise((resolve) => {
      const child = cp.spawn(process.execPath, args, { env, stdio: ["ignore", "inherit", "inherit"] });
      child.on("close", (c) => resolve(c == null ? 1 : c));
    });
  } finally {
    try { sandbox.remove(sb); console.log("app: sandbox removed"); } catch (e) { console.error("app: sandbox: " + e.message); }
    if (outside) fs.rmSync(outside, { recursive: true, force: true });
  }
  return code;
}

// ---------------- the child ----------------

function child() {
  const argv = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < argv.length; i++) { const k = argv[i].replace(/^--/, ""); if (k === "online") opt.online = true; else opt[k] = argv[++i]; }
  const electron = require("electron");
  const { app, session } = electron;
  let step = 0;
  const event = (name, text) => { step = EVENTS.indexOf(name) + 1; console.log(`app event ${step} ${name}: ${text}`); };
  const fail = (name, text) => { console.log(`app event ${EVENTS.indexOf(name) + 1} ${name} FAILED: ${text}`); app.exit(3); throw Object.assign(new Error(text), { stop: true }); };
  const ledger = require("./ledger");
  const seen = [];
  const stub = !!opt.entry;
  if (stub && process.platform === "darwin") { app.setActivationPolicy("prohibited"); if (app.dock) app.dock.hide(); }
  try {
    // 1 sandbox
    if (app.isPackaged) fail("sandbox", "refused: a packaged app");
    const sandbox = require("./sandbox");
    const sb = sandbox.open(opt.sandbox);
    // the session folder: made by this launch, so it is new and empty
    const P0 = sb.paths(opt.profile || "typical");
    if (fs.existsSync(P0.sessionData)) fail("sandbox", `the session folder ${P0.sessionData} exists already${fs.readdirSync(P0.sessionData).length ? " and is not empty" : ""}`);
    fs.mkdirSync(P0.sessionData, { recursive: true });
    const created = true;
    const P = sandbox.applyEnv(sb, opt.profile || "typical");
    sandbox.fixHostname();
    fs.mkdirSync(P.userData, { recursive: true });
    sandbox.applyElectron(app, P);
    const dirs = { home: P.home, documents: path.join(P.home, "Documents"), downloads: path.join(P.home, "Downloads"), desktop: path.join(P.home, "Desktop"), music: path.join(P.home, "Music") };
    for (const [n, d] of Object.entries(dirs)) { fs.mkdirSync(d, { recursive: true }); app.setPath(n, d); }
    event("sandbox", `${sb.dir}; session folder ${created ? "made by this launch" : "already there, empty"}`);
    seen.push("sandbox");
    // 2 guards
    const chromium = require("./chromium");
    const ready = chromium.install(electron, {});
    const egress = require("./egress");
    egress.install({ extraBinaries: egress.appBinaries(ROOT) });
    const dbguard = require("./dbguard");
    dbguard.install();
    dbguard.allowStore(P.data);
    // the port of the app's server, chosen by the runner (src/main.ts reads DJHQ_PORT)
    const port = Number(opt.port);
    if (!port) fail("guards", "no port for the app's server");
    process.env.DJHQ_PORT = String(port);
    process.env.DJHQ_ADDONS = "off";
    egress.allow({ port });
    chromium.allow({ port });
    ready.then(async () => {
      const pre = require("./preflight");
      const n = await pre.nodeHalf();
      if (!n.ok) return fail("guards", pre.line(n));
      event("guards", `egress, database, Chromium switches, openExternal recorder; ${pre.line(n)}`);
      seen.push("guards");
      // 3 paths
      const rb = require(path.join(ROOT, "dist", "rekordbox.js"));
      const paths = { userData: app.getPath("userData"), sessionData: app.getPath("sessionData"), dataDir: P.data, homedir: require("os").homedir(), home: app.getPath("home"), masterDb: rb.masterDbPath() };
      const bad = sandbox.check(sb, paths);
      if (bad.length) return fail("paths", bad.join("; "));
      event("paths", Object.entries(paths).map(([k, v]) => `${k} ${sandbox.canonical(v)}`).join(", "));
      seen.push("paths");
    }).catch((e) => { if (!e.stop) { console.log("app: " + e.message); app.exit(3); } });

    // 4 partition, 5 filter, 6 entry: in this launcher's ready handler, registered before the entry exists
    app.whenReady().then(async () => {
      await ready;
      if (seen.length < 3) await new Promise((r) => { const t = setInterval(() => { if (seen.length >= 3) { clearInterval(t); r(); } }, 20); });
      chromium.afterReady(electron);
      const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
      const sc = session.fromPartition(SC_PARTITION);
      const storage = sc.storagePath;
      if (!storage || !sandbox.inside(storage, P.sessionData)) return fail("partition", `the partition's storage ${storage} is outside ${P.sessionData}`);
      const cookies = await sc.cookies.get({});
      if (cookies.length) return fail("partition", `the partition holds ${cookies.length} cookie(s)`);
      const pre = require("./preflight");
      const c = await pre.chromiumHalf(electron, SC_PARTITION);
      if (!c.ok) return fail("partition", pre.line(null, c));
      if (opt.online) {
        await sc.setProxy({ mode: "direct" });
        chromium.onlineFor([sc], opt["online-probe"] ? [opt["online-probe"]] : null);
      }
      event("partition", `${SC_PARTITION} storage ${storage}, cookies 0; ${pre.line(null, c)}${opt.online ? "; online for this partition" : ""}`);
      seen.push("partition");
      // 5: the fixtures on the default session; everything else to the app's own server passes
      const { RouteFilter } = require("./filter");
      const filter = new RouteFilter({ ses: session.defaultSession, port: () => port, sandbox: sb.dir, group: null, passAll: true });
      filter.install();
      event("filter", `routine and external fixtures on the default session; the app's server on 127.0.0.1:${port}`);
      seen.push("filter");
      // the verdict on quit
      let verdict = null;
      app.on("will-quit", () => {
        verdict = ledger.verdict();
        console.log(ledger.verdictText(verdict));
        if (chromium.state.online) console.log("online hosts: " + ([...chromium.state.online.hosts].join(", ") || "none"));
      });
      app.on("quit", () => { process.exit(verdict && verdict.unexpected ? 1 : 0); });
      if (opt["quit-after"]) setTimeout(() => app.quit(), Number(opt["quit-after"]) * 1000);
      // 6 entry
      const entry = opt.entry ? path.resolve(opt.entry) : path.join(ROOT, "dist", "main.js");
      if (!fs.existsSync(entry)) return fail("entry", `no entry point at ${entry}`);
      global.__screensLauncher = { events: seen.concat("entry"), marker: opt.marker || null, sandbox: sb.dir, paths: { userData: app.getPath("userData"), sessionData: app.getPath("sessionData"), dataDir: P.data, home: P.home, appHome: app.getPath("home") },
        partitionStorage: storage, onlineProbe: opt["online-probe"] || null, stubMode: opt["stub-mode"] || null, ledger };
      event("entry", stub ? `stub ${entry}` : "dist/main.js");
      require(entry);
    }).catch((e) => { if (!e.stop) { console.log("app: " + (e.stack || e.message)); app.exit(3); } });
  } catch (e) {
    if (!e.stop) { console.log(`app event ${step + 1} ${EVENTS[step]} FAILED: ${e.message}`); app.exit(3); }
  }
}

/** a free loopback port (taken and released before the app's server binds it) */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = require("net").createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

// started as `electron app-launcher.js …` (under Electron require.main is not this module)
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) child();

module.exports = { launch, EVENTS };
