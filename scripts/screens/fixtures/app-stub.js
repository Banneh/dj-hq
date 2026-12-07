/* A stub entry for the launcher checks (rows L1 to L8 of the screens runbook): it repeats the start
 * order of src/main.ts (in app.whenReady(): the cookies of the app's partition first, then startServer
 * of dist/server.js on the sandbox) and opens no window. It writes what it saw to the marker file: the
 * five paths, the partition's storage path and cookie count, the launcher events. Modes (--stub-mode):
 *   keys    sends POST /api/keys to its server with a synthetic file at DJHQ_RB_DB (one db-open)
 *   online  fetches the online probe from the default session and from the partition */
"use strict";
const { app, session, net } = require("electron");
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const L = global.__screensLauncher || {};

app.whenReady().then(async () => {
  const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
  const cookies = await session.fromPartition(SC_PARTITION).cookies.get({}).catch(() => []);
  const { startServer } = require(path.join(ROOT, "dist", "server.js"));
  const port = Number(process.env.DJHQ_PORT);
  const server = await startServer({ dataDir: process.env.DJHQ_DATA_DIR, port, pickFolder: async () => null, reveal: () => {} });
  const marker = { sandbox: L.sandbox, paths: L.paths, partitionStorage: L.partitionStorage, cookies: cookies.length, events: L.events, port: server.address().port, results: {} };
  if (L.stubMode === "keys") {
    fs.writeFileSync(process.env.DJHQ_RB_DB, Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(4080, 7)]));
    marker.results.keys = await new Promise((res) => {
      const q = http.request({ host: "127.0.0.1", port, path: "/api/keys", method: "POST", headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": 2 } }, (r) => {
        const ch = []; r.on("data", (c) => ch.push(c)); r.on("end", () => { try { res(JSON.parse(Buffer.concat(ch).toString("utf8")).rb); } catch { res(null); } });
      });
      q.on("error", (e) => res({ error: e.message }));
      q.end("{}");
    });
  }
  if (L.stubMode === "online" && L.onlineProbe) {
    const url = `http://${L.onlineProbe}/stub`;
    const settle = (p) => p.then((r) => ({ ok: true, status: r.status }), (e) => ({ ok: false, error: String(e.message || e) }));
    // the default session stays offline: a registered probe, refused as network
    const p = await L.ledger.probe("network", L.onlineProbe, () => settle(net.fetch(url)), "L8 default session");
    marker.results.defaultSession = { ...p.value, refused: p.refused };
    marker.results.partition = await settle(session.fromPartition(SC_PARTITION).fetch(url));
  }
  if (L.marker) fs.writeFileSync(L.marker, JSON.stringify(marker, null, 1));
  server.close();
  setTimeout(() => app.quit(), 100);
});
