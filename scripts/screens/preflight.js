/* The preflight of the screens guards (S7.5 of the screens runbook). In every process the tool starts,
 * after the guards are installed and before a runner or dist/ module loads, rows N1, N3 and N5 run as
 * registered probes; once Electron is ready, before any window or server exists, rows C1 and C3 run
 * with ses.fetch from the default session and from a fresh persistent partition named as the app's
 * (SC_PARTITION), against a decoy listener the preflight opens itself. A probe that gets through, or a
 * decoy that accepts a connection, is exit 3. */
"use strict";
const net = require("net");
const dns = require("dns");
const http = require("http");
const ledger = require("./ledger");

/** a loopback listener that counts the connections it accepts (and never answers usefully) */
function decoy() {
  return new Promise((resolve) => {
    const d = { accepted: 0, requests: [], port: 0, server: null };
    d.server = http.createServer((req, res) => { d.requests.push(req.method + " " + req.url); res.writeHead(418); res.end("decoy"); });
    d.server.on("connection", () => { d.accepted++; });
    d.server.listen(0, "127.0.0.1", () => { d.port = d.server.address().port; resolve(d); });
    d.close = () => new Promise((r) => d.server.close(() => r()));
  });
}

const settle = (p) => new Promise((resolve) => { p.then((v) => resolve({ ok: true, v }), (e) => resolve({ ok: false, e })); });

async function nodeHalf() {
  const rows = [];
  const row = async (id, kind, target, fn) => {
    const r = await ledger.probe(kind, target, () => settle(fn()), id);
    rows.push({ id, refused: r.refused && !(r.value && r.value.ok), got: r.value && r.value.ok ? "answered" : "failed" });
  };
  await row("N1", "server-egress", "example.invalid", () => fetch("https://example.invalid/"));
  await row("N3", "server-egress", "192.0.2.1:443", () => new Promise((res, rej) => {
    const s = net.connect(443, "192.0.2.1");
    s.on("connect", () => { s.destroy(); res("connected"); });
    s.on("error", rej);
  }));
  await row("N5", "server-egress", "example.invalid", () => new Promise((res, rej) => dns.lookup("example.invalid", (e, a) => (e ? rej(e) : res(a)))));
  return { rows, ok: rows.every((r) => r.refused) };
}

/** C1 and C3 from the default session and from a fresh persistent partition named `partition` */
async function chromiumHalf(electron, partition) {
  const { session } = electron;
  const d = await decoy();
  const rows = [];
  const sessions = [["default", session.defaultSession], [partition, session.fromPartition(partition)]];
  for (const [name, ses] of sessions) {
    for (const [id, url, target] of [["C1", "https://example.invalid/", "example.invalid"], ["C3", `http://127.0.0.1:${d.port}/preflight`, `127.0.0.1:${d.port}`]]) {
      const r = await ledger.probe("network", target, () => settle(ses.fetch(url)), `${id} ${name}`);
      rows.push({ id: `${id} ${name}`, refused: r.refused && !(r.value && r.value.ok) });
    }
  }
  const accepted = d.accepted;
  await d.close();
  return { rows, decoyAccepted: accepted, ok: rows.every((r) => r.refused) && accepted === 0 };
}

function line(node, chromium) {
  const all = [...(node ? node.rows : []), ...(chromium ? chromium.rows : [])];
  const ok = all.every((r) => r.refused) && (!chromium || chromium.decoyAccepted === 0);
  return `preflight: ${ok ? "ok" : "FAILED"}, ${all.filter((r) => r.refused).length}/${all.length} probes refused` +
    (chromium ? `, decoy accepted ${chromium.decoyAccepted}` : "") + (ok ? "" : " (" + all.filter((r) => !r.refused).map((r) => r.id).join(", ") + " got through)");
}

module.exports = { decoy, nodeHalf, chromiumHalf, line };
