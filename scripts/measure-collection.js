/* How DJ HQ does with a large collection (docs/runbooks/headless-testing.md, "Large synthetic collection"):
 *
 *   npm run build
 *   node scripts/measure-collection.js --music <dir>/Music [--electron]
 *
 * <dir>/Music comes from scripts/gen-big-collection.js, which leaves .djhq-synthetic-collection.json in it, with
 * the list of every file it made. Any other folder, and a generated one that holds any file not on that list
 * (a copy merged into another folder, an old temp-named file), and a path with any folder name that starts or
 * ends with a space (the server trims the path it gets, so it could scan a neighbouring folder), is refused
 * (exit 2) before anything starts:
 * DJ HQ's scan removes old temp-named files, so it must never run over a real folder. A headless server on a free port, with a temp
 * data folder, adds it as a collection folder (the first scan); a second server process on the same data
 * answers /api/state and /api/collection/view twice each. With --electron a hidden, muted window then
 * opens the app on that data and times the Collection page: the first visit, drawing the list, a redraw
 * after a search, and whether rows cover the view while scrolling.
 *
 * Nothing of this computer is read or written but the music folder given: HOME (Downloads, rekordbox)
 * and every data folder lie in one temp folder that is removed at the end, and the server and the window
 * can reach nothing but that server. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const cp = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const PLAYLIST_TRACKS = 500;
const MARKER = ".djhq-synthetic-collection.json";
const AUDIO = /\.(mp3|wav|flac|aiff?|m4a)$/i;

function arg(name) {
  const i = process.argv.indexOf("--" + name);
  return i < 0 ? undefined : process.argv[i + 1];
}

// ---------------------------------------------------------------- a child process that runs the app

/** the app's server on the temp data, in this process; it may connect to nothing but itself */
async function startServer(tmp) {
  const egress = require("./screens/egress");
  egress.install({ extraBinaries: egress.appBinaries(ROOT) });
  const server = await require(path.join(ROOT, "dist", "server.js")).startServer({ dataDir: path.join(tmp, "data"), port: 0 });
  const port = server.address().port;
  egress.allow({ port });
  return { server, port };
}
/** close the server and the database (its lock) */
function stopServer(server) {
  server.close();
  require(path.join(ROOT, "dist", "core.js")).shutdown();
}

/** --role server: tells the parent its port, answers "memory", stops on "stop" */
async function serverRole(tmp) {
  const { server, port } = await startServer(tmp);
  process.on("message", (m) => {
    if (m === "memory") process.send({ memory: { rss: process.memoryUsage().rss, peak: process.resourceUsage().maxRSS * 1024 } });
    if (m === "stop") { stopServer(server); process.exit(0); }
  });
  process.send({ port });
}

/** --role window (Electron): the page's own timings, sent to the parent */
function windowRole(tmp) {
  const { app, BrowserWindow, session } = require("electron");
  app.commandLine.appendSwitch("mute-audio");
  app.commandLine.appendSwitch("use-mock-keychain");
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
  if (process.platform === "darwin") { app.setActivationPolicy("prohibited"); app.dock.hide(); }
  app.setPath("userData", path.join(tmp, "userData"));
  app.setPath("sessionData", path.join(tmp, "session"));
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const { server, port } = await startServer(tmp);
    const base = `http://127.0.0.1:${port}/`;
    session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !(d.url.startsWith(base) || /^(data|blob|devtools):/.test(d.url)) }));
    const win = new BrowserWindow({ show: false, width: 1280, height: 800, useContentSize: true, webPreferences: { backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    await win.loadURL(base + "?syslang=en-US");
    await win.webContents.capturePage().catch(() => {});   // a hidden window then gets animation frames at the normal rate
    const page = await win.webContents.executeJavaScript(`(${measurePage})()`);
    const memory = app.getAppMetrics().filter((m) => m.type === "Tab").reduce((n, m) => n + m.memory.workingSetSize * 1024, 0);
    stopServer(server);
    process.send({ page, memory }, () => app.exit(0));
  }).catch((e) => { console.error(e && e.stack || e); app.exit(1); });
}

/** runs in the page (its own globals: DATA, PAGES, COLL, go, renderTop …) */
async function measurePage() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (ok, what) => {
    for (const end = Date.now() + 600000; !ok(); await sleep(50)) if (Date.now() > end) throw new Error("the page never got to: " + what);
  };
  await until(() => typeof DATA !== "undefined" && DATA && DATA.ready, "the view");
  await sleep(1000);
  await until(() => !freshOf(DATA.active).busy, "the start-up refresh");

  const body = document.getElementById("page-body");
  let drawn = 0;
  const page = PAGES.collection, after = page.after;
  page.after = function () {
    if (after) after.apply(this, arguments);
    void body.scrollHeight;   // the layout is part of drawing
    drawn = performance.now();
  };
  const timed = (fn) => { const t0 = performance.now(); fn(); return drawn - t0; };
  const quiet = async () => { await until(() => COLL && !COLL_BUSY, "the collection"); clearTimeout(COLL_DUPS_T); };

  // the first visit: the read of the collection and the draw
  COLL = null;
  const t0 = performance.now();
  go("collection");
  await quiet();
  if (COLL.error) throw new Error("the collection did not load: " + COLL.error);
  const first = drawn - t0;

  // the list already read: what go() takes until the page's after() is the drawing alone
  const draws = [];
  for (let k = 0; k < 3; k++) {
    go("all");
    draws.push(timed(() => go("collection")));
    await quiet();
  }
  const rows = () => body.querySelectorAll(".ex-row").length;
  const size = { files: COLL.files.length, rows: rows(), elements: body.querySelectorAll("*").length, dupsPending: COLL.dups_pending };

  const q = document.getElementById("q");
  const search = (text) => timed(() => { Q = q.value = text; renderTop(); });
  const searched = search("artist 1");
  const searchedRows = rows();
  const cleared = search("");

  // the "Show" menu, a header's sort and the header's check box over the whole list
  const lists = {};
  if (typeof CO_SHOW !== "undefined") {
    lists.filtered = timed(() => { CO_SHOW.set(["unmatched"]); renderTop(); });
    CO_SHOW.set([]); renderTop();
    lists.sorted = timed(() => { CO_SORT.click("title"); });
    CO_SORT.set("");
    const t0 = performance.now();
    CO_PICK.all();
    void body.scrollHeight;
    lists.all = performance.now() - t0;
    lists.picked = CO_PICK.size;
    CO_PICK.clear();
  }

  // scrolling: at each place the rows in the DOM cover the part of the list that shows
  const frame = () => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); setTimeout(resolve, 3000); });
  const gaps = [];
  const places = [0, 0.013, 0.25, 0.5, 0.51, 0.77, 0.999, 1, 0.3, 0];
  for (const p of places) {
    body.scrollTop = p * (body.scrollHeight - body.clientHeight);
    await frame();
    const view = body.getBoundingClientRect(), table = body.querySelector(".table").getBoundingClientRect(), head = body.querySelector(".thead").getBoundingClientRect();
    const bottom = Math.min(view.bottom, table.bottom - 1);
    let y = Math.max(view.top, head.bottom);
    for (const row of body.querySelectorAll(".ex-row")) {
      const r = row.getBoundingClientRect();
      if (r.bottom <= y) continue;
      if (r.top > y + 1) break;
      y = r.bottom;
    }
    if (y < bottom - 1) gaps.push({ at: p, px: Math.round(bottom - y) });
  }
  page.after = after;
  draws.sort((a, b) => a - b);
  return { first, draw: draws[1], draws, searched, searchedRows, cleared, lists, size, gaps, places: places.length };
}

// ---------------------------------------------------------------- the run

/** every audio file under `dir` */
function audioFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) audioFiles(p, out);
    else if (AUDIO.test(e.name)) out.push(p);
  }
  return out;
}

/** the data a user with one playlist starts with: without a playlist the app shows its welcome screen.
 *  Its tracks are named as some of the files, so the scan has matching to do. */
function writeData(tmp, files) {
  const count = Math.min(PLAYLIST_TRACKS, Math.ceil(files.length / 4));
  const step = Math.floor(files.length / count);
  const tracks = Array.from({ length: count }, (_, i) => {
    const [user, ...title] = path.basename(files[i * step]).replace(AUDIO, "").split(" - ");
    return { id: 700000 + i, title: title.join(" - ") || user, user, pub_artist: null, dur: 4, url: `https://soundcloud.com/measure/t${i}`,
             art: "", buy_url: null, buy_title: null, sc_dl: false, desc_links: [], added: 0 };
  });
  const url = "https://soundcloud.com/measure/sets/measure";
  fs.writeFileSync(path.join(tmp, "data", "state.json"), JSON.stringify({
    libraries: [{ id: "lib1", dir: "", url, playlist: { title: "Measure", url, tracks }, acq_init: true }],
    active: "lib1", collection: { roots: [] }, client_id: null, device: "xdj-700",
    settings: { auto_move: false, refresh_min: 15, bandcamp: false },
  }));
  fs.writeFileSync(path.join(tmp, "data", "prefs.json"), JSON.stringify({ tourDone: true, theme: "light", newsSeen: require(path.join(ROOT, "package.json")).version }));
  return count;
}

/** this file again as another process (Node, or Electron for the window), with a home of its own */
function child(tmp, role) {
  const home = path.join(tmp, "home");
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(djhq|dj_hq)_/i.test(k)) delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config") });
  const bin = role === "window" ? require("electron") : process.execPath;
  const proc = cp.spawn(bin, [__filename, "--role", role, "--tmp", tmp], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const exited = new Promise((resolve) => proc.on("exit", resolve));
  /** the next message, or an error when the process ends first */
  const next = () => new Promise((resolve, reject) => {
    const got = (m) => { proc.off("exit", gone); resolve(m); };
    const gone = (code) => { proc.off("message", got); reject(new Error(`the ${role} process ended (${code})`)); };
    proc.once("message", got);
    proc.once("exit", gone);
  });
  return { proc, next, exited };
}

/** one request: how long the whole answer took, its size and its JSON */
function request(port, method, route, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const t0 = performance.now();
    const req = http.request({ host: "127.0.0.1", port, path: route, method, headers: data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {} }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const ms = performance.now() - t0, raw = Buffer.concat(chunks);
        const json = JSON.parse(raw.toString("utf8"));
        if (res.statusCode !== 200 || json.error) return reject(new Error(`${method} ${route}: ${res.statusCode} ${json.error}`));
        resolve({ ms, bytes: raw.length, json });
      });
    });
    req.on("error", reject);
    req.end(data);
  });
}

const sec = (ms) => (ms / 1000).toFixed(2) + " s";
const msec = (ms) => Math.round(ms) + " ms";
const mb = (bytes) => (bytes / 1e6).toFixed(1) + " MB";
const line = (name, value) => console.log(`  ${name.padEnd(44)}${value}`);

async function run(tmp, music, electron) {
  for (const d of ["data", "home", "userData", "session"]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  const files = audioFiles(music);
  if (!files.length) throw new Error("no audio files under " + music);
  const tracks = writeData(tmp, files);
  console.log(`${files.length} audio files, a playlist of ${tracks} tracks`);

  let s = child(tmp, "server");
  let { port } = await s.next();
  const scan = await request(port, "POST", "/api/collection", { op: "add_root", dir: music, subfolders: true });
  s.proc.send("stop");
  await s.exited;

  // a second process on the same data: what an app start on this collection does
  s = child(tmp, "server");
  ({ port } = await s.next());
  const state = [await request(port, "GET", "/api/state"), await request(port, "GET", "/api/state")];
  const view = [await request(port, "POST", "/api/collection/view", {}), await request(port, "POST", "/api/collection/view", {})];
  s.proc.send("memory");
  const { memory } = await s.next();
  s.proc.send("stop");
  await s.exited;

  console.log("server");
  line("add_root, the first scan", sec(scan.ms));
  line("/api/state, cold / warm", `${sec(state[0].ms)} / ${sec(state[1].ms)} (${mb(state[1].bytes)})`);
  line("/api/collection/view, first / again", `${sec(view[0].ms)} / ${sec(view[1].ms)} (${mb(view[1].bytes)}, ${view[1].json.total} files)`);
  line("memory of the server process, now / peak", `${mb(memory.rss)} / ${mb(memory.peak)}`);

  if (!electron) return;
  const w = child(tmp, "window");
  const got = await w.next();
  await w.exited;
  const p = got.page;
  console.log("page (hidden window, 1280×800)");
  line("first visit: read and draw", sec(p.first));
  line("draw, the list already read (median of 3)", `${msec(p.draw)} (${p.draws.map(Math.round).join(", ")})`);
  line("rows / elements in the page", `${p.size.rows} of ${p.size.files} / ${p.size.elements}`);
  line('redraw after a search ("artist 1")', `${msec(p.searched)} (${p.searchedRows} rows drawn)`);
  line("redraw after the search is cleared", msec(p.cleared));
  if (p.lists.filtered !== undefined) {
    line('redraw after "Show: in no playlist"', msec(p.lists.filtered));
    line("redraw after a sort by title", msec(p.lists.sorted));
    line("select all visible files", `${msec(p.lists.all)} (${p.lists.picked} picked)`);
  }
  line(`blank gaps at ${p.places} scroll positions`, p.gaps.length ? JSON.stringify(p.gaps) : "none");
  line("files still being compared for duplicates", String(p.size.dupsPending || 0));
  line("memory of the window's process", mb(got.memory));
}

/** why the folder is not one the generator made alone, or "" when it is: its marker is there and every file in the
 *  folder (the marker aside) is on the marker's list */
function notGenerated(dir) {
  let marker;
  try { marker = JSON.parse(fs.readFileSync(path.join(dir, MARKER), "utf8")); } catch { marker = null; }
  if (!marker || marker.generator !== "scripts/gen-big-collection.js" || !Array.isArray(marker.list)) return `no valid ${MARKER}`;
  const made = new Set(marker.list);
  const stray = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const name = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), name);
      else if (name !== MARKER && !made.has(name)) stray.push(name);
    }
  };
  walk(dir, "");
  return stray.length ? `${stray.length} file(s) the generator did not make, such as ${stray[0]}` : "";
}

/** the folder the app's server would use for this input: src/core.ts userDir trims, expands a leading ~ and resolves */
function appDir(raw) { return path.resolve(String(raw).trim().replace(/^~(?=$|\/)/, os.homedir())); }

async function main() {
  const music = arg("music");
  const usage = () => { console.error("usage: node scripts/measure-collection.js --music <dir>/Music [--electron]"); process.exit(2); };
  if (!music) usage();
  // the one string used from here on, and the one add_root gets: the guard checks exactly what the server will be sent
  const dir = path.resolve(music);
  if (appDir(dir) !== dir || dir.split(/[\\/]/).some((seg) => seg !== seg.trim())) {
    console.error(`${JSON.stringify(dir)} is not the folder DJ HQ would scan (${JSON.stringify(appDir(dir))}): DJ HQ trims spaces at both ends of the folder path, so pass a path with no folder name that starts or ends with a space`);
    process.exit(2);
  }
  if (!fs.existsSync(dir)) usage();
  const why = notGenerated(dir);
  if (why) {
    console.error(`${dir} is not a folder scripts/gen-big-collection.js made alone (${why}; marker ${MARKER}): measure only a generated collection`);
    process.exit(2);
  }
  if (!fs.existsSync(path.join(ROOT, "dist", "server.js"))) { console.error("dist/ is missing: run npm run build first"); process.exit(2); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-measure-"));
  try { await run(tmp, dir, process.argv.includes("--electron")); }
  finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
}

const role = arg("role");
if (role === "window") windowRole(arg("tmp"));
else if (role === "server") serverRole(arg("tmp")).catch((e) => { console.error(e && e.stack || e); process.exit(1); });
else main().catch((e) => { console.error(e && e.message || e); process.exit(1); });
