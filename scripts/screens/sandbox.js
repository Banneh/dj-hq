/* The sandbox guard (S7.1 of the screens runbook). One sandbox per run, taken with an exclusive
 * mkdir in one of eight slots and carrying this tool's marker file; only a folder with the marker is
 * ever removed. Before any dist/ module loads, `applyEnv` points every home and data variable into
 * the sandbox, fixes the machine values, clears every other DJHQ_* / DJ_HQ_* variable, and (in
 * Electron) sets userData and sessionData with app.setPath. `check` then compares canonical paths
 * (links resolved on the nearest existing ancestor); one outside the sandbox is exit 3.
 *
 * Layout of a sandbox:
 *   <sb>/.djhq-screens-sandbox      the marker (tool, pid, start)
 *   <sb>/<profile>/home/…           a profile's home (Music, Downloads, Library/Application Support/DJ HQ)
 *   <sb>/<profile>/electron/{userData,session}
 *   <sb>/rekordbox/master.db        DJHQ_RB_DB: a path where no file is ever made
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const MARKER = ".djhq-screens-sandbox";
const SLOTS = 8;
const MACHINE_HW = "djhq-screens-synthetic-hw";
const MACHINE_NAME = "Screens Mac";
/** the host name every capture worker reports (os.hostname): the app notes it on its first look at
 *  this computer and asks "is this a different computer?" when it changes, which a real host name may
 *  do while a long run goes on (a busy network, a second computer of the same name) */
const MACHINE_HOSTNAME = "djhq-screens";

class GuardError extends Error {
  constructor(msg, code = "guard") { super(msg); this.code = code; this.exit = 3; }
}

/** where the slots live: /Users/Shared/djhq-screens on a Mac (outside the reserved Music, Downloads
 *  and Library of `npm run screens`), the system temp folder elsewhere */
function slotRoot() {
  if (process.platform === "darwin") {
    try { fs.accessSync("/Users/Shared", fs.constants.W_OK); return "/Users/Shared/djhq-screens"; } catch { /* fall through */ }
  }
  return path.join(os.tmpdir(), "djhq-screens");
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
function readMarker(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, MARKER), "utf8")); } catch { return null; }
}

/** take a free slot; returns the sandbox { dir, rb, profileDir(name), marker } */
function take({ root = slotRoot(), purpose = "run" } = {}) {
  fs.mkdirSync(root, { recursive: true });
  for (let n = 1; n <= SLOTS; n++) {
    const dir = path.join(root, String(n));
    try {
      fs.mkdirSync(dir);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const m = readMarker(dir);
      if (!m) {
        let entries = [];
        try { entries = fs.readdirSync(dir); } catch { /* unreadable */ }
        throw new GuardError(`${dir} exists without this tool's marker (${entries.length} entries): not touching it`, "unmarked");
      }
      if (m.pid && alive(m.pid)) continue;   // a live run holds it
      removeDir(dir);                          // a run that died: its marker says it is ours
      try { fs.mkdirSync(dir); } catch { continue; }
    }
    fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ tool: "djhq-screens", purpose, pid: process.pid, started: new Date().toISOString() }));
    fs.mkdirSync(path.join(dir, "rekordbox"));
    return open(dir);
  }
  throw new GuardError(`all ${SLOTS} sandbox slots under ${root} are in use`, "busy");
}

/** an existing sandbox (a worker gets its path from the runner); refused without the marker */
function open(dir) {
  if (!readMarker(dir)) throw new GuardError(`${dir} has no sandbox marker`, "unmarked");
  return {
    dir,
    rb: path.join(dir, "rekordbox", "master.db"),
    profileDir: (name) => path.join(dir, name),
    paths: (name) => profilePaths(dir, name),
  };
}

function profilePaths(dir, name) {
  const base = path.join(dir, name);
  const home = path.join(base, "home");
  return {
    base, home,
    data: path.join(home, "Library", "Application Support", "DJ HQ"),
    userData: path.join(base, "electron", "userData"),
    sessionData: path.join(base, "electron", "session"),
    appData: path.join(home, "AppData", "Roaming"),
    localAppData: path.join(home, "AppData", "Local"),
    // the temp folder too (os.tmpdir): a preview cache kept there would outlive the run and reach the next one
    tmp: path.join(base, "tmp"),
    xdg: { XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local", "share"),
           XDG_CACHE_HOME: path.join(home, ".cache"), XDG_STATE_HOME: path.join(home, ".local", "state") },
  };
}

/** chmod back what a profile made unreadable, then remove; only a folder carrying the marker */
function removeDir(dir) {
  if (!readMarker(dir)) throw new GuardError(`refusing to remove ${dir}: no sandbox marker`, "unmarked");
  const open = (d) => {
    try { fs.chmodSync(d, 0o700); } catch { /* not ours to change */ }
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) if (e.isDirectory() && !e.isSymbolicLink()) open(path.join(d, e.name));
  };
  open(dir);
  for (let i = 0; i < 3; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); return; } catch (e) { if (i === 2) throw e; }
  }
}
function remove(sb) { removeDir(sb.dir); }

/** every variable a run sets or clears; `env` is changed in place (process.env by default) */
function applyEnv(sb, profile, env = process.env) {
  const p = sb.paths(profile);
  for (const d of [p.home, p.data, p.userData, p.sessionData, p.appData, p.localAppData, ...Object.values(p.xdg)]) fs.mkdirSync(d, { recursive: true });
  for (const k of Object.keys(env)) if (/^(djhq_|dj_hq_)/i.test(k)) delete env[k];
  fs.mkdirSync(p.tmp, { recursive: true });
  Object.assign(env, {
    HOME: p.home, USERPROFILE: p.home, APPDATA: p.appData, LOCALAPPDATA: p.localAppData, ...p.xdg,
    TMPDIR: p.tmp, TMP: p.tmp, TEMP: p.tmp,
    DJHQ_RB_DB: sb.rb, DJHQ_DATA_DIR: p.data, DJHQ_MACHINE_HW: MACHINE_HW, DJHQ_SYNC_MACHINE_NAME: MACHINE_NAME,
  });
  return p;
}

/** a worker: the fixed host name, before any dist/ module looks at this computer (os is one object for
 *  every module and TypeScript's import binds through a getter, so the app sees the stub) */
function fixHostname(osMod = os) {
  osMod.hostname = () => MACHINE_HOSTNAME;
  return MACHINE_HOSTNAME;
}

/** Electron: userData and sessionData into the sandbox, before `ready` */
function applyElectron(app, p) {
  app.setPath("userData", p.userData);
  app.setPath("sessionData", p.sessionData);
}

/** the real path of `p`, resolving links on its nearest existing ancestor */
function canonical(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch { /* not there yet */ }
    const up = path.dirname(cur);
    if (up === cur) return path.join(cur, ...rest);
    rest.unshift(path.basename(cur));
    cur = up;
  }
}
function inside(child, parent) {
  const c = canonical(child), r = canonical(parent);
  const rel = path.relative(r, c);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** the paths of S7.1 that must lie inside the sandbox; returns the violations ([] when all hold).
 *  `paths`: { masterDb, homedir, dataDir, userData, sessionData, appData, localAppData, home(app.getPath) } */
function check(sb, paths, { platform = process.platform, env = process.env } = {}) {
  const bad = [];
  const want = { ...paths, APPDATA: env.APPDATA, LOCALAPPDATA: env.LOCALAPPDATA, HOME: env.HOME, USERPROFILE: env.USERPROFILE, TMPDIR: env.TMPDIR, TMP: env.TMP, TEMP: env.TEMP };
  if (platform === "win32" && !env.APPDATA) bad.push("APPDATA is not set (win32 reads it)");
  for (const [k, v] of Object.entries(want)) {
    if (v == null || v === "") continue;
    if (!inside(v, sb.dir)) bad.push(`${k} ${canonical(v)} is outside the sandbox ${canonical(sb.dir)}`);
  }
  for (const k of Object.keys(env)) if (/^(djhq_|dj_hq_)/i.test(k) && !["DJHQ_RB_DB", "DJHQ_DATA_DIR", "DJHQ_MACHINE_HW", "DJHQ_SYNC_MACHINE_NAME", "DJHQ_PORT", "DJHQ_ADDONS"].includes(k))
    bad.push(`${k} is set`);
  return bad;
}

module.exports = { MARKER, SLOTS, MACHINE_HOSTNAME, fixHostname, GuardError, slotRoot, take, open, remove, removeDir, applyEnv, applyElectron, canonical, inside, check, profilePaths, readMarker };
