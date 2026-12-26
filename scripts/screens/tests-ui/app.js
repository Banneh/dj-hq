/* npm run test:screens-ui, the launcher of the visible app (rows L1 to L8 of the screens runbook),
 * always with the stub entry (fixtures/app-stub.js), never the real app: no window opens, no native
 * dialog, no installed application is looked for. */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");

function run({ ok, section, runner, OUT, ROOT }) {
  section("launcher: L1 to L8 (stub entry)");
  const stub = path.join(ROOT, "scripts", "screens", "fixtures", "app-stub.js");
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const launch = (name, extra = []) => {
    const marker = path.join(OUT, `marker-${name}.json`);
    const r = runner(["--app", "--entry", stub, "--marker", marker, ...extra]);
    const m = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, "utf8")) : null;
    const events = [...r.out.matchAll(/^app event (\d) (\w+)/gm)].map((x) => x[2]);
    return { ...r, m, events };
  };
  // L1
  const l1 = launch("l1");
  const sb = l1.m && l1.m.sandbox && real(l1.m.sandbox);
  const inside = (p) => !!(p && sb && real(path.dirname(p)).startsWith(sb));
  ok(l1.code === 0 && l1.m, `L1: the stub ran (exit ${l1.code})\n${l1.out.slice(-1500)}`);
  if (l1.m) {
    const five = ["userData", "sessionData", "dataDir", "home", "appHome"].map((k) => l1.m.paths[k]);
    ok(five.every(inside) && inside(l1.m.partitionStorage) && l1.m.cookies === 0, `L1: five paths and the partition storage inside the sandbox, 0 cookies: ${JSON.stringify({ paths: l1.m.paths, storage: l1.m.partitionStorage, cookies: l1.m.cookies })}`);
    ok(JSON.stringify(l1.m.events) === JSON.stringify(["sandbox", "guards", "paths", "partition", "filter", "entry"]), "L1: the marker's events in order: " + JSON.stringify(l1.m.events));
    ok(JSON.stringify(l1.events) === JSON.stringify(["sandbox", "guards", "paths", "partition", "filter", "entry"]), "L1: the printed events in order: " + JSON.stringify(l1.events));
    ok(/unexpected 0/.test(l1.out) && /app: sandbox removed/.test(l1.out) && !fs.existsSync(l1.m.sandbox), "L1: verdict unexpected 0 and the sandbox removed");
  }
  // L2 to L6
  for (const [id, what] of [["L2", "userData"], ["L3", "sessionData"], ["L4", "data"], ["L5", "home"], ["L6", "session-not-empty"]]) {
    const r = launch(id.toLowerCase(), ["--app-break", what]);
    ok(r.code === 3 && !r.m, `${id}: ${what} ${what === "session-not-empty" ? "" : "linked outside "}is exit 3 with no marker (exit ${r.code}, marker ${!!r.m}): ${(/FAILED: (.*)$/m.exec(r.out) || [])[1] || r.out.slice(-400)}`);
  }
  // L7
  const l7 = launch("l7", ["--stub-mode", "keys"]);
  const dbOpen = [...l7.out.matchAll(/unexpected db-open: (\S.*?)(?: route | frame | \(|$)/gm)].map((m) => m[1]);
  ok(l7.code === 1 && dbOpen.length > 0 && dbOpen.every((f) => /rekordbox-sync[\\/]master\.db\.tmp$/.test(f)), `L7: db-open, only of the own copy, and exit 1 (exit ${l7.code}, db-open ${dbOpen.join(", ")}): ${JSON.stringify(l7.m && l7.m.results)}`);
  // L8: a decoy stands for the outside; only the partition reaches it
  const decoy = { accepted: 0 };
  const server = http.createServer((q, s) => { s.end("decoy"); });
  server.on("connection", () => { decoy.accepted++; });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    // the runner waits synchronously, so the decoy runs in a child of its own
    server.close();
    const cp = require("child_process");
    const d = cp.spawn(process.execPath, ["-e", `let n=0;const s=require('http').createServer((q,r)=>r.end('decoy'));s.on('connection',()=>{n++;});s.listen(${port},'127.0.0.1');process.on('message',()=>{process.send(n);});`], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
    setTimeout(() => {
      const l8 = launch("l8", ["--online", "--online-probe", `127.0.0.1:${port}`, "--stub-mode", "online"]);
      d.once("message", (n) => {
        d.kill();
        const res = l8.m && l8.m.results;
        ok(res && res.partition && res.partition.ok && res.defaultSession && !res.defaultSession.ok && n === 1 && /unexpected 0/.test(l8.out) && /probes \d+ refused/.test(l8.out),
          `L8: the decoy accepted ${n} (want 1, from the partition); default session ${JSON.stringify(res && res.defaultSession)}; partition ${JSON.stringify(res && res.partition)}`);
        console.log(`  L1 events ${l1.events.join(" → ")}; L2–L6 exit 3; L7 exit ${l7.code}; L8 decoy accepted ${n}`);
        resolve();
      });
      d.send("count");
    }, 300);
  }));
}

module.exports = { run };
