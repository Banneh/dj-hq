#!/usr/bin/env node
/* With SoundCloud turned off the app sends it nothing: starts the app hidden and muted on a temp data
 * folder (one playlist, its artwork on SoundCloud's image host, `sc_enabled: false`), lets it run for
 * 20 s, quits it and reads the request log (DJHQ_NET_LOG, src/main.ts). A request stopped before it
 * left is written as "blocked <url>" and is fine; any other line that names a SoundCloud host fails.
 *
 * Nothing leaves the computer either way (a dead proxy for the pages, no fetch to another host), the
 * SoundCloud partition is the temp profile's, never the real one. Run: npm run build && node
 * scripts/check-sc-off.js. KEEP=1 keeps the temp folder; SC_ON=1 is the check of the check: with the
 * switch on, the same run has to fail. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const RUN_MS = 20000;
const SC_HOST = /(^|\.)(soundcloud\.com|sndcdn\.com|soundcloud\.cloud)\.?$/i;   // (a final dot is the same host)
const isLocal = (host) => host === "127.0.0.1" || host === "localhost";

// ---------------- inside Electron ----------------

function appSide() {
  const Module = require("module");
  const electron = require("electron");
  const { app } = electron;
  const T = process.env.SC_CHECK_DIR;
  if (process.platform === "darwin") { app.setActivationPolicy("prohibited"); if (app.dock) app.dock.hide(); }
  app.commandLine.appendSwitch("mute-audio");
  app.commandLine.appendSwitch("use-mock-keychain");
  app.commandLine.appendSwitch("password-store", "basic");
  app.commandLine.appendSwitch("proxy-server", "127.0.0.1:9");
  app.commandLine.appendSwitch("proxy-bypass-list", "127.0.0.1;localhost");
  for (const [name, dir] of [["userData", "profile"], ["sessionData", "profile"], ["downloads", "downloads"], ["music", "music"]]) {
    fs.mkdirSync(path.join(T, dir), { recursive: true });
    app.setPath(name, path.join(T, dir));
  }
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!isLocal(url.hostname)) throw new Error("offline check: " + url.hostname);
    return real(input, init);
  };
  app.on("web-contents-created", (_e, wc) => wc.setAudioMuted(true));
  // the app's windows are made hidden (the class keeps its name: Electron knows its windows by it)
  const Hidden = class BrowserWindow extends electron.BrowserWindow {
    constructor(o) { super({ ...o, show: false }); }
  };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    const m = load.call(this, request, ...rest);
    if (request !== "electron") return m;
    const out = {};
    for (const k of Object.getOwnPropertyNames(m))
      Object.defineProperty(out, k, { enumerable: true, get: () => (k === "BrowserWindow" ? Hidden : m[k]) });
    return out;
  };
  app.whenReady().then(() => setTimeout(() => app.quit(), RUN_MS));
  require(path.join(ROOT, "dist", "main.js"));
}

// ---------------- the run ----------------

async function run() {
  const cp = require("child_process");
  const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sc-off-")));
  const data = path.join(T, "data"), music = path.join(T, "music"), downloads = path.join(T, "downloads"), home = path.join(T, "home");
  for (const d of [data, music, downloads, home]) fs.mkdirSync(d, { recursive: true });
  const r = cp.spawnSync(require("ffmpeg-static"), ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=2",
                                                     "-y", path.join(music, "Glass Lantern - Amber Tide.mp3")]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  const url = "https://soundcloud.com/example/sets/one";
  const tracks = [101, 102].map((id) => ({ id, title: "Track " + id, user: "Glass Lantern", pub_artist: "Glass Lantern", dur: 2000,
    url: "https://soundcloud.com/example/t" + id, art: `https://i1.sndcdn.com/artworks-example${id}-large.jpg`, added: 0 }));
  fs.writeFileSync(path.join(data, "state.json"), JSON.stringify({
    collection: { roots: [{ id: "r1", path: music, subfolders: true }] },
    libraries: [{ id: "lib1", dir: "", url, playlist: { title: "one", url, tracks } }], active: "lib1",
    inbox_dir: downloads,
    settings: { bandcamp: false, ...(process.env.SC_ON ? {} : { sc_enabled: false }) },
  }));
  const log = path.join(T, "net.log");
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(DJ_HQ_|DJHQ_)/.test(k)) delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, {
    HOME: home, USERPROFILE: home, SC_CHECK_DIR: T,
    DJHQ_DATA_DIR: data, DJHQ_NET_LOG: log, DJHQ_ADDONS: "off", DJHQ_CLOUD_ROOTS: "[]",
    DJHQ_RB_DB: path.join(T, "no-rekordbox", "master.db"),   // never the real rekordbox library
  });
  let out = "";
  const code = await new Promise((done) => {
    const child = cp.spawn(require("electron"), [__filename, "--mute-audio"], { env, stdio: ["ignore", "pipe", "pipe"] });
    const watchdog = setTimeout(() => { out += "\n(killed by the watchdog)"; child.kill("SIGKILL"); }, RUN_MS + 60000);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (c) => { clearTimeout(watchdog); done(c); });
  });
  const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  const hostOf = (line) => { try { return new URL(line.replace(/^blocked /, "")).hostname; } catch { return ""; } };
  const sent = lines.filter((l) => !l.startsWith("blocked ") && SC_HOST.test(hostOf(l)));
  const blocked = lines.filter((l) => l.startsWith("blocked "));
  if (process.env.KEEP) console.log("kept: " + T);
  else fs.rmSync(T, { recursive: true, force: true });

  const problems = [];
  if (code !== 0) problems.push(`the app ended with ${code}:\n${out.slice(-2000)}`);
  if (!lines.some((l) => isLocal(hostOf(l)))) problems.push("the log has not even the app's own page: the app did not load\n" + out.slice(-2000));
  if (sent.length) problems.push(`${sent.length} SoundCloud request(s):\n  ${[...new Set(sent)].slice(0, 20).join("\n  ")}`);
  console.log(`${lines.length} requests logged, ${blocked.length} to SoundCloud stopped before leaving`);
  if (problems.length) { console.log("FAIL " + problems.join("\n")); process.exit(1); }
  console.log("no SoundCloud request");
}

if (process.versions.electron) appSide();
else run().catch((e) => { console.log("FAIL " + (e.stack || e)); process.exit(1); });
