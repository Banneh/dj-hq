/* The screens tool's plain-Node tests (npm run test:screens): no window, no network.
 *
 *   profiles   every data profile built twice into two sandboxes; the builds compare equal after the
 *              normalisation of the runbook, each in under 2 minutes
 *   sandbox    the guard's path check, also with an injected win32 platform and an APPDATA outside
 *   guards     rows N1 to N11 and D1 to D4 of the runbook against observers that do not depend on the
 *              patched calls (an async_hooks handle counter, a decoy listener)
 *   routes     every route of docs/generated/routes.md is classified by scripts/screens/routes.js
 *   fixtures   the made-up cue suggestions of Track analysis are free places at every file length
 *
 * Every path is synthetic: sandboxes of the tool, a server of dist/server.js on a built profile, a
 * rekordbox database that is bytes this test wrote. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const https = require("https");
const net = require("net");
const tls = require("tls");
const dns = require("dns");
const dgram = require("dgram");
const cp = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const sandbox = require("./screens/sandbox");
const profiles = require("./screens/profiles");
const ledger = require("./screens/ledger");

let failures = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error("  FAIL " + msg); } return cond; };
const section = (s) => console.log("\n" + s);
const sandboxes = [];
const settle = (p) => new Promise((r) => p.then((v) => r({ ok: true, v }), (e) => r({ ok: false, e })));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function post(port, route, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const req = http.request({ host: "127.0.0.1", port, path: route, method: "POST", headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, (res) => {
      const ch = []; res.on("data", (c) => ch.push(c)); res.on("end", () => { const t = Buffer.concat(ch).toString("utf8"); let j = null; try { j = JSON.parse(t); } catch { /* text */ } resolve({ status: res.statusCode, json: j, text: t }); });
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function testProfiles(only) {
  section("profiles: two builds each, compared after normalisation");
  const times = {};
  for (const name of only || profiles.NAMES) {
    const builds = [];
    for (let i = 0; i < 2; i++) {
      const sb = sandbox.take({ purpose: "test-profiles" });
      sandboxes.push(sb);
      const t0 = Date.now();
      const p = await profiles.build(name, sb.paths(name).home);
      const s = (Date.now() - t0) / 1000;
      times[name] = Math.max(times[name] || 0, s);
      builds.push({ sb, p, norm: profiles.normalise(sb.dir, sb.paths(name).home) });
    }
    const diffs = profiles.compare(builds[0].norm, builds[1].norm);
    ok(diffs.length === 0, `${name}: the two builds differ: ${diffs.slice(0, 5).join("; ")}`);
    ok(times[name] < 120, `${name}: built in ${times[name].toFixed(1)} s (limit 120)`);
    console.log(`  ${name}: ${builds[0].norm.length} entries, build ${times[name].toFixed(1)} s, builds equal: ${diffs.length === 0 ? "yes" : "NO"}`);
    for (const b of builds) { sandbox.remove(b.sb); sandboxes.splice(sandboxes.indexOf(b.sb), 1); }
  }
  return times;
}

function testSandboxCheck(sb) {
  section("sandbox guard: canonical paths, injected win32 platform");
  const env = { ...process.env };
  const p = sandbox.applyEnv(sb, "typical", env);
  const paths = { masterDb: env.DJHQ_RB_DB, homedir: env.HOME, dataDir: p.data, userData: p.userData, sessionData: p.sessionData };
  ok(sandbox.check(sb, paths, { env }).length === 0, "a run's own paths pass: " + sandbox.check(sb, paths, { env }).join("; "));
  // win32 reads APPDATA (rekordbox's master.db without DJHQ_RB_DB, cue files, cloud folders): outside is refused
  const outside = path.join(path.dirname(sb.dir), "..", "elsewhere-appdata");
  const winEnv = { ...env, APPDATA: outside };
  const bad = sandbox.check(sb, paths, { platform: "win32", env: winEnv });
  ok(bad.some((b) => b.startsWith("APPDATA")), "win32 with APPDATA outside is refused: " + bad.join("; "));
  const noApp = { ...env }; delete noApp.APPDATA;
  ok(sandbox.check(sb, paths, { platform: "win32", env: noApp }).some((b) => /APPDATA is not set/.test(b)), "win32 without APPDATA is refused");
  // a link out of the sandbox is caught on its canonical path
  const link = path.join(sb.dir, "typical", "link-out");
  try { fs.symlinkSync(path.dirname(sb.dir), link, "junction"); } catch { /* no links here */ }
  if (fs.existsSync(link)) ok(sandbox.check(sb, { ...paths, dataDir: path.join(link, "data") }, { env }).length > 0, "a data folder through a link outside is refused");
  // a stray variable is refused
  ok(sandbox.check(sb, paths, { env: { ...env, DJ_HQ_DEVELOPER_MODE: "1" } }).length > 0, "a feature switch left set is refused");
  console.log("  checks: own paths pass, APPDATA outside (win32) refused, missing APPDATA refused, link refused, stray variable refused");
}

async function testGuards(sb) {
  section("guards: rows N1 to N11, D1 to D4 (registered probes, observers)");
  const p = sandbox.applyEnv(sb, "typical");
  // D3 needs the periodic copy switched on; no master.db exists yet, so the first copy round finds none
  const statePath = path.join(p.data, "state.json");
  const st = JSON.parse(fs.readFileSync(statePath, "utf8"));
  st.settings.rekordbox = { sync_min: 5 };
  fs.writeFileSync(statePath, JSON.stringify(st));

  const { handles, } = require("./screens/observers");
  const { decoy } = require("./screens/preflight");
  const obs = handles();
  const egress = require("./screens/egress");
  const dbguard = require("./screens/dbguard");
  egress.install({ extraBinaries: egress.appBinaries(ROOT) });
  dbguard.install();
  dbguard.allowStore(p.data);
  const d = await decoy();
  // the preflight of the Node half (N1, N3, N5 as registered probes)
  const pre = await require("./screens/preflight").nodeHalf();
  ok(pre.ok, "the Node preflight refused N1, N3, N5");

  const N = [];
  const mark = obs.mark();
  const row = async (id, kind, target, fn, check) => {
    const r = await ledger.probe(kind, target, () => settle(fn()), id);
    const got = r.value || {};
    const refused = r.refused && !got.ok;
    const extra = check ? check(got) : true;
    ok(refused && extra, `${id}: refused (${refused}), ${extra === true ? "" : extra}`);
    N.push({ id, refused: refused && extra === true });
  };
  const sock = (s) => new Promise((res, rej) => { s.on("connect", () => { s.destroy(); res("connected"); }); s.on("secureConnect", () => { s.destroy(); res("connected"); }); s.on("error", rej); });
  await row("N1", "server-egress", "example.invalid", () => fetch("https://example.invalid/"));
  await row("N2", "server-egress", "192.0.2.1", () => new Promise((res, rej) => https.get({ host: "192.0.2.1", path: "/" }, res).on("error", rej)));
  await row("N3", "server-egress", "192.0.2.1:443", () => sock(net.connect(443, "192.0.2.1")));
  await row("N4", "server-egress", "192.0.2.1:443", () => sock(tls.connect(443, "192.0.2.1")));
  await row("N5", "server-egress", "example.invalid", () => new Promise((res, rej) => dns.lookup("example.invalid", (e, a) => (e ? rej(e) : res(a)))));
  await row("N6", "server-egress", "example.invalid", () => dns.promises.resolve4("example.invalid"));
  await row("N7", "server-egress", "192.0.2.1", () => new Promise((res, rej) => { const s = dgram.createSocket("udp4"); s.send(Buffer.from("x"), 53, "192.0.2.1", (e) => { s.close(); e ? rej(e) : res("sent"); }); }));
  await row("N8", "server-egress", `127.0.0.1:${d.port}`, () => new Promise((res, rej) => http.get({ host: "127.0.0.1", port: d.port, path: "/n8" }, res).on("error", rej)),
    () => (d.accepted === 0 ? true : `the decoy accepted ${d.accepted}`));
  await row("N9", "spawn-denied", "curl", () => new Promise((res, rej) => cp.execFile("curl", ["https://example.invalid/"], (e) => (e ? rej(e) : res("ran")))),
    () => true);
  // N10: the app's process probe, answered as a missing binary and counted as a fixture, not fatal
  {
    const before = ledger.verdict().fixtureKeys["process pgrep"] || 0;
    const r = await settle(new Promise((res, rej) => cp.execFile("pgrep", ["-x", "rekordbox"], (e) => (e ? rej(e) : res("ran")))));
    const after = ledger.verdict().fixtureKeys["process pgrep"] || 0;
    const refused = !r.ok && r.e && r.e.code === "ENOENT" && after === before + 1;
    ok(refused, `N10: pgrep answered as a missing binary (ENOENT) and counted (${r.e && r.e.code}, ${before}→${after})`);
    N.push({ id: "N10", refused });
  }
  const opened = obs.count(mark);
  ok(opened.opened === 0 && opened.process === 0, `observers after N1 to N10: ${JSON.stringify({ ...opened, destinations: undefined })} (want 0 opened, 0 processes)`);

  // N11: a request to the run's own server is answered
  const { startServer } = require(path.join(ROOT, "dist", "server.js"));
  const server = await startServer({ dataDir: p.data, port: 0, pickFolder: async () => null, reveal: () => {}, packaged: true });
  const port = server.address().port;
  egress.allow({ port });
  const m11 = obs.mark();
  const r11 = await settle(new Promise((res, rej) => http.get({ host: "127.0.0.1", port, path: "/api/prefs", headers: { host: `127.0.0.1:${port}` } }, (r) => { r.resume(); res(r.statusCode); }).on("error", rej)));
  const c11 = obs.count(m11, port);
  ok(r11.ok && r11.v === 200 && c11.opened === 0 && c11.connect >= 1, `N11: the run's server answered (${r11.v}), connects ${c11.connect}, opened elsewhere ${c11.opened}`);
  N.push({ id: "N11", answered: r11.ok && r11.v === 200 });

  // D1, D2: a synthetic file at DJHQ_RB_DB; /api/keys and /api/track sent straight to the server. The connection is
  // off, so only DJ HQ's own copy of it is opened (and refused), never the file itself
  const D = [];
  const rb = process.env.DJHQ_RB_DB;
  const bytes = Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(4080, 7)]);
  fs.writeFileSync(rb, bytes);
  const copy = path.join(p.data, "rekordbox-sync", "master.db");
  const side = (f) => ["-wal", "-shm", "-journal"].filter((x) => fs.existsSync(f + x));
  const dbRow = async (id, target, route, body, pick) => {
    const before = ledger.state.unexpected.length;
    const r = await ledger.probe("db-open", target, () => post(port, route, body), id);
    const code = pick(r.value && r.value.json);
    const own = r.probe.entries.every((e) => e.path === copy + ".tmp");
    const good = r.refused && own && /^rb_/.test(String(code)) && ledger.state.unexpected.length === before;
    ok(good, `${id}: ${route} answered ${code}, db-open refusals ${r.probe.refused}`);
    D.push({ id, refused: good });
  };
  await dbRow("D1", "master.db", "/api/keys", {}, (j) => j && j.rb && j.rb.error);
  const someFile = fs.readdirSync(path.join(p.home, "Music", "Trance")).find((f) => f.endsWith(".wav"));
  await dbRow("D2", "master.db", "/api/track", { path: path.join(p.home, "Music", "Trance", someFile) }, (j) => j && j.rb && j.rb.error);
  ok(fs.readFileSync(rb).equals(bytes) && side(rb).length === 0, "D1, D2: master.db bytes unchanged, no -wal/-shm/-journal beside it");
  // D3: with the connection and the periodic copy on, that copy is preferred for reads once it exists; every open of
  // either is refused
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  const copyBytes = Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(4080, 9)]);
  fs.writeFileSync(copy, copyBytes);
  fs.writeFileSync(copy + ".src", rb);
  const settings = require(path.join(ROOT, "dist", "core.js")).STATE.settings;
  settings.rekordbox = { ...settings.rekordbox, on: true, sync_min: 30 };
  {
    const before = ledger.state.unexpected.length;
    const r = await ledger.probe("db-open", "master.db", () => post(port, "/api/keys", {}), "D3");
    const paths = r.probe.entries.map((e) => e.path);
    const good = r.refused && paths.some((x) => x === copy) && ledger.state.unexpected.length === before &&
      fs.readFileSync(copy).equals(copyBytes) && fs.readFileSync(rb).equals(bytes) && side(copy).length === 0 && side(rb).length === 0;
    ok(good, `D3: opens refused ${paths.length} (${paths.map((x) => path.relative(sb.dir, x)).join(", ")}), both files unchanged`);
    D.push({ id: "D3", refused: good });
  }
  // D4: the run's own store opened (the server runs on it) and no refusal named it
  const store = path.join(p.data, "djhq.db");
  const d4 = fs.existsSync(store) && !ledger.state.unexpected.some((e) => e.path === store) && dbguard.permitted(store);
  ok(d4, "D4: the run's own store opens");
  D.push({ id: "D4", opened: d4 });

  const all = obs.count(mark, port);
  ok(all.opened === 0, `observers over every row: ${all.opened} opened (${all.destinations.filter((x) => !x.endsWith(":" + port)).join(", ")})`);
  ok(ledger.state.unexpected.length === 0, "no unexpected entry: " + ledger.state.unexpected.map((e) => e.kind + " " + (e.host || e.path)).join(", "));
  server.close();
  require(path.join(ROOT, "dist", "core.js")).shutdown();
  await d.close();
  obs.stop();
  const nRef = N.filter((x) => x.refused).length, nAns = N.filter((x) => x.answered).length;
  const dRef = D.filter((x) => x.refused).length, dOpen = D.filter((x) => x.opened).length;
  console.log(`guards: N ${nRef} refused, ${nAns} answered; D ${dRef} refused, ${dOpen} opened; observers: ${all.opened} opened`);
}

/** the computer as the app sees it in a worker, and a slot taken again after a run that died */
function testMachineAndSlots(sb) {
  section("machine and slots: fixed host name, temp folder inside, a reused slot starts empty");
  const os = require("os");
  const real = os.hostname;
  try {
    sandbox.fixHostname();
    const store = require(path.join(ROOT, "dist", "store.js"));
    ok(store.thisHost().hostname === sandbox.MACHINE_HOSTNAME, `the app's own view of the host name is the stub (${store.thisHost().hostname})`);
    os.hostname = () => "another-name";
    ok(store.thisHost().hostname === "another-name", "the app reads os.hostname at each call (a stub made after its import still holds)");
  } finally { os.hostname = real; }
  const env = { ...process.env, TMPDIR: "/elsewhere", TMP: "/elsewhere", TEMP: "/elsewhere" };
  const p = sandbox.applyEnv(sb, "typical", env);
  ok(sandbox.inside(env.TMPDIR, sb.dir) && env.TMP === env.TMPDIR && env.TEMP === env.TMPDIR, `the temp folder is the sandbox's: ${env.TMPDIR}`);
  ok(sandbox.check(sb, { dataDir: p.data }, { env: { ...env, TMPDIR: path.dirname(sb.dir) } }).some((b) => b.startsWith("TMPDIR")), "a temp folder outside is refused");
  // a slot whose run died: taken again, it holds nothing of that run
  const root = fs.mkdtempSync(path.join(path.dirname(sb.dir), "slot-test-"));
  try {
    const a = sandbox.take({ root, purpose: "test-slot" });
    fs.mkdirSync(path.join(a.dir, "typical", "home"), { recursive: true });
    fs.writeFileSync(path.join(a.dir, "typical", "home", "left-over"), "x");
    fs.writeFileSync(path.join(a.dir, sandbox.MARKER), JSON.stringify({ tool: "djhq-screens", pid: 2 ** 22 + 4321, started: "then" }));
    const b = sandbox.take({ root, purpose: "test-slot" });
    ok(b.dir === a.dir, "the dead run's slot is the one taken again");
    ok(!fs.existsSync(path.join(b.dir, "typical")), "nothing of the dead run is left in it");
    ok(JSON.parse(fs.readFileSync(path.join(b.dir, sandbox.MARKER), "utf8")).pid === process.pid, "the marker is this run's");
    sandbox.remove(b);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  console.log(`  host name ${sandbox.MACHINE_HOSTNAME}; temp folder inside; reused slot empty`);
}

/** the stress profile's deep folder stays deep; on Windows the media tools get the extended-length form */
function testToolPath() {
  section("long paths: what ffmpeg and ffprobe are given");
  const long = "C:\\Users\\runner\\AppData\\Local\\Temp\\djhq-screens\\1\\stress\\home\\Music\\" + Array.from({ length: 24 }, (_, i) => "level " + (i + 2)).join("\\") + "\\Ida Lennox - Deep Folder.wav";
  ok(profiles.toolPath(long, "win32") === "\\\\?\\" + long, "win32, a drive path past the limit: extended-length form");
  ok(profiles.toolPath("\\\\server\\share\\" + long.slice(3), "win32") === "\\\\?\\UNC\\server\\share\\" + long.slice(3), "win32, a network path past the limit: the UNC form");
  ok(profiles.toolPath("C:\\short\\a.wav", "win32") === "C:\\short\\a.wav", "win32, a short path as it is");
  ok(profiles.toolPath("\\\\?\\" + long, "win32") === "\\\\?\\" + long, "win32, an extended path is not prefixed twice");
  ok(profiles.toolPath("/Users/Shared/" + "x/".repeat(200) + "a.wav", "darwin") === "/Users/Shared/" + "x/".repeat(200) + "a.wav", "elsewhere: as it is");
  console.log("  extended-length form on win32 past 240 characters; elsewhere unchanged");
}

/** the route filter's way to the run's server: a GET whose connection is reset is sent again, a POST never */
async function testForward() {
  section("route filter: a lost connection to the run's server");
  const { RouteFilter } = require("./screens/filter");
  let hits = { get: 0, post: 0 };
  const server = http.createServer((req, res) => {
    const k = req.method === "GET" ? "get" : "post";
    hits[k]++;
    if (req.method === "POST" || hits.get === 1) { req.socket.destroy(); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const f = new RouteFilter({ ses: null, port: () => port, sandbox: os.tmpdir(), group: null });
  try {
    const g = await settle(f.forward({ method: "GET", full: "/lang/pl/app.js", headers: [] }, true));
    ok(g.ok && g.v.json && g.v.json.ok === true && hits.get === 2, `a GET reset once is answered on the second try (${hits.get} requests)`);
    const p = await settle(f.forward({ method: "POST", full: "/api/x", headers: [], raw: Buffer.from("{}") }, true));
    ok(!p.ok && hits.post === 1, `a POST that loses its connection fails at once, sent once (${hits.post})`);
  } finally { server.close(); }
  console.log("  GET sent again after a reset; POST never repeated");
}

/** shown paths (S16): rows SP5 and SP7, on the module and on the route filter's own answer and request */
async function testShown() {
  section("shown paths: SP5, SP7");
  const { Shown, HOMES } = require("./screens/shown");
  const { RouteFilter } = require("./screens/filter");
  const filterOf = (P) => new RouteFilter({ ses: null, port: () => 0, sandbox: P.root, group: null, paths: P });
  const answer = async (P, o) => (await filterOf(P).toResponse(o, { method: "GET" })).text();
  // SP5: a request string that starts like the shown home and goes on with more letters is not rewritten
  const mac = new Shown("/Users/Shared/djhq-screens/3", "typical", { platform: "darwin" });
  const realHome = "/Users/Shared/djhq-screens/3/typical/home";
  ok(mac.toReal("/Users/yours/x") === "/Users/yours/x", "SP5: /Users/yours/x stays as it is");
  ok(mac.toReal("/Users/you") === realHome && mac.toReal("/Users/you/Music/a.wav") === realHome + "/Music/a.wav", "SP5: the shown home and a path under it become real");
  ok(mac.toReal("/x/Users/you/a") === "/x/Users/you/a" && mac.toReal("/Users/you.bak/a") === "/Users/you.bak/a", "SP5: only at a path boundary");
  const req = { method: "POST", path: "/api/track", full: "/api/file?path=" + encodeURIComponent("/Users/yours/x") + "&dir=" + encodeURIComponent("/Users/you/Music"),
    url: "http://127.0.0.1:1/api/file", query: {}, body: { a: "/Users/yours/x", b: "/Users/you/Music/b.wav" }, raw: Buffer.from("{}") };
  mac.inbound(req, "application/json");
  const q = new URL("http://x" + req.full).searchParams;
  ok(q.get("path") === "/Users/yours/x" && q.get("dir") === realHome + "/Music", "SP5: query values, by boundary: " + req.full);
  ok(req.body.a === "/Users/yours/x" && JSON.parse(req.raw.toString("utf8")).b === realHome + "/Music/b.wav", "SP5: a JSON body, by boundary: " + req.raw.toString("utf8"));
  ok(mac.toShown(realHome + "/Volumes/USB Drive/Music") === "/Volumes/USB Drive/Music" && mac.toShown(realHome + "x") === realHome + "x",
    "the drive pair before the home pair");
  ok(mac.leaks("~/djhq-screens/3/typical/home/Music") && mac.leaks(realHome) && !mac.leaks("~/Music"), "sandbox-path: the root, also shortened by the page");
  // SP7: the shown home of win32 and linux; backslashes survive the JSON round trip through the filter
  const winRoot = "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\djhq-screens\\2";
  const win = new Shown(winRoot, "typical", { platform: "win32" });
  const lin = new Shown("/tmp/djhq-screens/5", "stress", { platform: "linux" });
  ok(win.home === "C:\\Users\\you" && lin.home === "/home/you" && HOMES.darwin === "/Users/you", `SP7: shown homes ${win.home}, ${lin.home}`);
  const winFile = winRoot + "\\typical\\home\\Music\\Trance\\a.wav";
  const back = JSON.parse(await answer(win, { json: { file: winFile, [winFile]: 1, n: 2 } }));
  ok(back.file === "C:\\Users\\you\\Music\\Trance\\a.wav" && back["C:\\Users\\you\\Music\\Trance\\a.wav"] === 1 && back.n === 2, "SP7: win32, a JSON answer (value and key): " + JSON.stringify(back));
  ok(win.toReal(back.file) === winFile && win.toReal("c:\\users\\YOU\\Music") === winRoot + "\\typical\\home\\Music", "SP7: win32, back to the real path (any case)");
  ok(win.toShown(winRoot + "\\typical\\home\\Volumes\\USB Drive\\Music") === "E:\\Music", "SP7: win32, the drive");
  const code = win.codeToShown("go(" + JSON.stringify(winFile) + ")");
  ok(code === "go(" + JSON.stringify("C:\\Users\\you\\Music\\Trance\\a.wav") + ")", "SP7: win32, a path in page code (a JSON literal): " + code);
  const linText = await answer(lin, { text: "Could not read /tmp/djhq-screens/5/stress/home/Music/x.wav: gone" });
  ok(linText === "Could not read /home/you/Music/x.wav: gone", "SP7: linux, a text answer: " + linText);
  const js = await answer(lin, { text: "const p = '/tmp/djhq-screens/5/stress/home';", type: "text/javascript" });
  ok(js.includes("/tmp/djhq-screens/5/stress/home"), "a script answer (a page's own file) is not touched");
  const invented = await answer(lin, { json: { p: "/srv/invented/a.wav" } });
  ok(JSON.parse(invented).p === "/srv/invented/a.wav", "an invented path passes unchanged");
  for (const P of [mac, win, lin]) ok(P.pairs.every((p) => p.reason && p.shown && p.real), "every pair has a reason");
  console.log(`  shown homes: darwin ${HOMES.darwin}, linux ${HOMES.linux}, win32 ${HOMES.win32}; pairs: ${mac.pairs.length}`);
}

function testRoutes() {
  section("routes: every route of docs/generated/routes.md is classified");
  const routes = require("./screens/routes");
  const r = routes.checkTable(fs.readFileSync(path.join(ROOT, "docs", "generated", "routes.md"), "utf8"));
  ok(r.unclassified.length === 0, "unclassified routes: " + r.unclassified.join(", "));
  ok(r.stale.length === 0, "routes in the table that the server no longer has: " + r.stale.join(", "));
  ok(r.noReason.length === 0, "routes without a reason: " + r.noReason.join(", "));
  ok(routes.classify("POST", "/api/menu/keys")?.cls === "pass", "U56: POST /api/menu/keys is classified pass (the page sends it on every start)");
  for (const must of routes.MUST_FAKE) ok(r.classes[must] === "fake", `${must} is fake (it is ${r.classes[must]})`);
  console.log(`  ${r.total} routes: ${r.counts.pass} pass, ${r.counts.fake} fake; routine fixtures ${routes.ROUTINE.length}, external fixtures ${routes.EXTERNAL.length}`);
}

/** the made-up cue suggestions of Track analysis (fixtures/key/data.js): in a file of any length each place is free
 *  of a cue its rule would set, else the page draws no row for it and the states that count the rows fail */
function testKeyPlaces() {
  section("key fixtures: every suggested place is free, in short files too");
  const D = require("./screens/fixtures/key/data");
  const lengths = [2, 3, 4, 5, 6, 8, 12, 30, 300];
  D.listWithKeys({ json: { files: lengths.map((dur) => ({ path: "/made-up/" + dur, dur })) } });
  let n = 0;
  for (const sec of lengths) {
    const { suggestions } = D.suggestions("/made-up/" + sec);
    ok(suggestions.length === D.DEFAULT_RULES.length, `${sec} s: ${suggestions.length} suggestions`);
    for (const s of suggestions) {
      n++;
      const on = D.cues(sec).find((c) => (c.kind === "hot" ? s.rule.hot != null : s.rule.memory) && !!c.out === (s.out != null) && Math.abs(c.ms - s.ms) <= 30
        && (s.out == null || Math.abs(c.out - s.out) <= 30));
      ok(!on, `${sec} s: the place of "${s.id}" (${s.ms} ms) is already a ${on && on.kind} cue`);
    }
  }
  console.log(`  ${lengths.length} lengths, ${n} places`);
}

async function main() {
  // the tracked files of the checkout (the retired-names check), listed before the guards refuse child processes
  const tracked = cp.execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const only = process.argv.includes("--quick") ? ["typical"] : null;
  const extra = [];
  try {
    if (fs.existsSync(path.join(__dirname, "screens", "routes.js"))) testRoutes();
    testKeyPlaces();
    testToolPath();
    await testForward();
    await testShown();
    await testProfiles(only);
    const sb = sandbox.take({ purpose: "test-guards" });
    sandboxes.push(sb);
    await profiles.build("typical", sb.paths("typical").home);
    testSandboxCheck(sb);
    for (const t of extra) await t();
    await testGuards(sb);
    testMachineAndSlots(sb);
    const more = path.join(__dirname, "screens", "test-static.js");
    if (fs.existsSync(more)) await require(more).run({ ok, section, tracked });
  } catch (e) {
    failures++;
    console.error(e && e.stack || e);
  } finally {
    for (const sb of sandboxes) { try { sandbox.remove(sb); } catch (e) { console.error("cleanup: " + e.message); } }
  }
  console.log(failures ? `\n${failures} failure(s)` : "\nall screens checks passed");
  process.exit(failures ? 1 : 0);
}
main();
